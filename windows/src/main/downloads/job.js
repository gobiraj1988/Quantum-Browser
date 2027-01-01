'use strict'
const fs = require('fs')
const { guessName } = require('./filename')

const MIN_SPLIT = 512 * 1024      // a piece smaller than this isn't worth another connection
const MAX_RETRIES = 8
const MB = 1024 * 1024

class DownloadError extends Error {
  constructor(message, code) { super(message); this.code = code }
}

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(new DownloadError('stopped', 'ABORTED'))
  const done = () => { clearTimeout(t); reject(new DownloadError('stopped', 'ABORTED')) }
  const t = setTimeout(() => { signal.removeEventListener('abort', done); resolve() }, ms)
  signal.addEventListener('abort', done, { once: true })
})

/** One speed limit shared by every connection. A rate of 0 means no limit. */
class Limiter {
  constructor() { this.rate = 0; this.next = 0 }
  setRate(bytesPerSecond) { this.rate = Math.max(0, bytesPerSecond || 0); this.next = 0 }
  async take(n, signal) {
    if (!this.rate) return
    const now = Date.now()
    this.next = Math.max(now, this.next) + (n / this.rate) * 1000
    const wait = this.next - now
    if (wait > 5) await sleep(wait, signal)
  }
}

function parseContentRange(h) {
  const m = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(h || '').trim())
  return m ? { start: +m[1], end: +m[2], total: m[3] === '*' ? null : +m[3] } : null
}

/**
 * Downloads one file over several connections.
 *
 * The first request asks for the whole file as a range. If the server answers with a range, the file
 * is split while it runs: each free connection takes half of the largest piece still missing, so every
 * connection stays busy to the end. If the server doesn't support ranges, one connection is used.
 *
 * [item] is the plain object that is saved to disk: pieces keep the position already written, so a
 * paused download goes on from there after a restart.
 */
class Job {
  constructor(item, { transport, limiter, maxConnections, prepareFile, onName }) {
    Object.assign(this, { item, transport, limiter, prepareFile, onName })
    this.maxConnections = Math.max(1, maxConnections || 8)
    this.connLimit = this.maxConnections
    this.workers = new Map()     // piece -> worker promise
    this.controller = new AbortController()
    this.restarts = 0
    this.fd = null
  }

  /** Resolves when the file is complete; rejects with a DownloadError (code ABORTED when paused). */
  async run() {
    try {
      for (;;) {
        try { await this.attempt(); return } catch (e) {
          if (e.code === 'CHANGED' && this.restarts++ < 3 && !this.stopped) {
            this.reset()
            this.controller = new AbortController()
            continue
          }
          throw e
        }
      }
    } finally { await this.closeFile() }
  }

  stop() { this.stopped = true; this.controller.abort() }

  reset() {
    Object.assign(this.item, { segments: null, size: null, received: 0, etag: null, lastModified: null, resumable: null })
  }

  get activeConnections() { return this.workers.size }

  async attempt() {
    if (this.stopped) throw new DownloadError('stopped', 'ABORTED')
    const { item } = this
    if (item.segments && !item.resumable) this.reset()           // can't go on from the middle: start again
    if (item.segments && !fs.existsSync(item.tempPath)) this.reset()
    this.failure = null
    const settled = new Promise((resolve) => { this.settle = resolve })
    if (!item.segments) item.segments = [{ start: 0, pos: 0, end: null }]
    item.segments.forEach((s) => { s.claimed = s.pos; s.retries = 0 })
    this.fill()
    if (!this.workers.size) this.settle()                       // everything was already there
    await settled
    await Promise.allSettled([...this.workers.values()])
    if (this.failure) throw this.failure
    if (this.stopped) throw new DownloadError('stopped', 'ABORTED')
    this.count()
    if (item.size != null && item.received !== item.size) throw new DownloadError('The file came out incomplete', 'INCOMPLETE')
    item.size = item.received
  }

  missing(s) { return s.end == null ? Infinity : s.end - s.claimed + 1 }

  /** Starts connections until the limit is reached or nothing is left to split. */
  fill() {
    if (this.failure || this.stopped) return
    const segs = this.item.segments
    while (this.workers.size < this.connLimit) {
      let seg = segs.find((s) => !this.workers.has(s) && !s.done && this.missing(s) > 0)
      if (!seg) {
        if (!this.item.resumable || this.item.size == null) return   // size or ranges not known yet
        const big = segs.filter((s) => this.workers.has(s)).sort((a, b) => this.missing(b) - this.missing(a))[0]
        if (!big || this.missing(big) < MIN_SPLIT * 2) return
        const mid = big.claimed + Math.ceil(this.missing(big) / 2)
        seg = { start: mid, pos: mid, claimed: mid, end: big.end, retries: 0 }
        big.end = mid - 1
        segs.splice(segs.indexOf(big) + 1, 0, seg)
      }
      this.spawn(seg)
    }
  }

  spawn(seg) {
    const slot = this.freeSlot()
    seg.slot = slot
    const p = this.work(seg, slot).then(
      () => { this.workers.delete(seg) },
      (e) => { this.workers.delete(seg); if (e.code !== 'YIELD') this.fail(e) },
    ).then(() => {
      if (this.failure || this.stopped) { if (!this.workers.size) this.settle(); return }
      this.fill()
      if (!this.workers.size) this.settle()
    })
    this.workers.set(seg, p)
  }

  freeSlot() {
    const used = new Set([...this.workers.keys()].map((s) => s.slot))
    let i = 0
    while (used.has(i)) i++
    return i
  }

  fail(e) {
    if (!this.failure) this.failure = e instanceof DownloadError ? e : new DownloadError(e.message || String(e), e.code)
    this.controller.abort()
  }

  /** Downloads one piece, trying again after network trouble. */
  async work(seg, slot) {
    for (;;) {
      const before = seg.pos
      try { await this.stream(seg, slot); return } catch (e) {
        if (this.controller.signal.aborted) throw new DownloadError('stopped', 'ABORTED')
        if (e.fatal || e.code === 'CHANGED' || e.code === 'DISK') throw e
        if (/^(ENOSPC|EACCES|EPERM|EBUSY|EIO|EROFS|ENOENT)$/.test(e.code || '')) {
          throw new DownloadError(e.code === 'ENOSPC' ? 'The disk is full' : `Can't write the file (${e.code})`, 'DISK')
        }
        const others = this.workers.size - 1
        const refused = e.status === 429 || e.status === 503 || e.status === 403
        // The server doesn't want this many connections: go on with the ones it accepted.
        if (refused && others > 0) { this.connLimit = Math.max(1, others); throw new DownloadError('fewer connections', 'YIELD') }
        if (e.status && e.status < 500 && e.status !== 429 && e.status !== 408) throw e
        if (e.code === 'BADCERT') throw e
        if (seg.pos > before) seg.retries = 0
        if (++seg.retries > MAX_RETRIES) throw e
        if (!this.item.resumable && seg.pos > 0) throw new DownloadError('The connection dropped and this server can\'t continue a file', 'CHANGED')
        await sleep(e.retryAfter || Math.min(30000, 500 * 2 ** seg.retries), this.controller.signal)
      }
    }
  }

  async stream(seg, slot) {
    const { item } = this
    const signal = this.controller.signal
    const first = item.size == null && item.resumable == null
    const headers = { 'accept-encoding': 'identity', accept: '*/*' }
    if (!item.noRange) {
      headers.range = `bytes=${seg.pos}-${seg.end == null ? '' : seg.end}`
      const validator = item.etag && !item.etag.startsWith('W/') ? item.etag : item.lastModified
      if (!first && validator) headers['if-range'] = validator
    }
    const res = await this.transport.request({ url: item.url, headers, slot, signal, item })
    try {
      if (res.status === 416 && first) { item.noRange = true; throw new DownloadError('range refused', 'RANGE') }
      if (res.status !== 200 && res.status !== 206) {
        const e = new DownloadError(statusText(res.status), 'HTTP')
        e.status = res.status
        const ra = parseInt(res.headers['retry-after'], 10)
        if (ra > 0) e.retryAfter = Math.min(ra, 120) * 1000
        throw e
      }
      const range = res.status === 206 ? parseContentRange(res.headers['content-range']) : null
      const plain = !res.headers['content-encoding'] || res.headers['content-encoding'] === 'identity'
      if (first) this.firstAnswer(res, range, plain, seg)
      else if (item.resumable) {
        if (!range || range.start !== seg.pos || (range.total != null && item.size != null && range.total !== item.size)) {
          throw new DownloadError('The file changed on the server', 'CHANGED')
        }
      }
      if (this.fd == null) await this.openFile()
      this.fill()
      for await (const chunk of res.body) {
        if (signal.aborted) throw new DownloadError('stopped', 'ABORTED')
        let buf = chunk
        // Another connection may have taken the second half of this piece meanwhile.
        const room = seg.end == null ? Infinity : seg.end - seg.pos + 1
        if (room <= 0) break
        if (buf.length > room) buf = buf.subarray(0, room)
        const at = seg.pos
        seg.claimed = at + buf.length
        await this.write(buf, at)
        seg.pos = at + buf.length
        this.count()
        if (seg.end != null && seg.pos > seg.end) break
        await this.limiter.take(buf.length, signal)
      }
      if (seg.end == null) { seg.done = true; return }          // size unknown: the end of the stream is the end
      if (seg.pos <= seg.end) throw new DownloadError('The connection dropped', 'DROPPED')
      seg.done = true
    } finally { res.abort() }
  }

  /** Learns the size, the name and whether the server can continue a file, from the first answer. */
  firstAnswer(res, range, plain, seg) {
    const { item } = this
    const h = res.headers
    item.mime = String(h['content-type'] || item.mime || '').split(';')[0].trim()
    item.etag = h.etag || null
    item.lastModified = h['last-modified'] || null
    item.finalUrl = res.url || item.url
    if (range && plain && range.total != null) {
      item.resumable = true
      item.size = range.total
      seg.end = range.total - 1
    } else {
      item.resumable = false
      const len = parseInt(h['content-length'], 10)
      item.size = plain && len >= 0 ? len : null
      seg.end = item.size ? item.size - 1 : null
    }
    if (!item.nameLocked) item.filename = guessName({ disposition: h['content-disposition'], url: item.finalUrl, mime: item.mime, suggested: item.suggested })
    this.onName?.(item)
  }

  async openFile() {
    if (this.opening) return this.opening
    this.opening = (async () => {
      const { item } = this
      await fs.promises.mkdir(require('path').dirname(item.tempPath), { recursive: true })
      const fd = await fs.promises.open(item.tempPath, fs.existsSync(item.tempPath) ? 'r+' : 'w+')
      if (!item.received) await fd.truncate(0)                  // a fresh start never keeps old bytes
      if (item.size) {
        if (item.size > 32 * MB) await this.prepareFile?.(item.tempPath).catch(() => {})
        await fd.truncate(item.size)
      }
      this.fd = fd
    })()
    return this.opening
  }

  async write(buf, at) {
    let off = 0
    while (off < buf.length) {
      const { bytesWritten } = await this.fd.write(buf, off, buf.length - off, at + off)
      off += bytesWritten
    }
  }

  async closeFile() {
    const fd = this.fd
    this.fd = null
    this.opening = null
    await fd?.close().catch(() => {})
  }

  count() { this.item.received = this.item.segments.reduce((n, s) => n + (s.pos - s.start), 0) }
}

function statusText(s) {
  return {
    401: 'This file needs a sign-in (401)', 403: 'The site refused this link (403). It may have expired',
    404: 'The file is not there any more (404)', 410: 'The file is not there any more (410)', 429: 'Too many requests to this site (429)',
  }[s] || `The server answered with an error (${s})`
}

module.exports = { Job, Limiter, DownloadError, parseContentRange, MIN_SPLIT }
