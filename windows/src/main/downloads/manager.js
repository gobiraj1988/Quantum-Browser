'use strict'
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { EventEmitter } = require('events')
const { Job, Limiter } = require('./job')
const { categoryOf, sanitize, uniquePath, guessName } = require('./filename')
const { refusedDownload } = require('./refused')

/**
 * The download list: queue, schedule, speed limit and saving to disk. Each entry is a plain object.
 *
 * state: queued → connecting → downloading → completed
 *        paused (by the person), scheduled (waits for the start time), error
 */
class DownloadManager extends EventEmitter {
  constructor({ file, settings, transport, baseDir, prepareFile, markDownloaded }) {
    super()
    Object.assign(this, { file, settings, transport, baseDir, prepareFile, markDownloaded })
    this.items = []
    this.jobs = new Map()       // id -> Job
    this.natives = new Map()    // id -> handle of a download that the browser engine itself runs
    this.fallbacks = new Map()  // id -> function that hands the file to the browser engine instead
    this.limiter = new Limiter()
    this.load()
    this.applySettings()
  }

  // ── Saving ─────────────────────────────────────────────────────────────────────────────────
  load() {
    try { this.items = JSON.parse(fs.readFileSync(this.file, 'utf8')) } catch { this.items = [] }
    if (!Array.isArray(this.items)) this.items = []
    for (const i of this.items) {
      if (i.state === 'connecting' || i.state === 'downloading') i.state = 'queued'
      if (i.native && i.state !== 'completed') {
        Object.assign(i, { native: false, state: 'error', error: 'This download stopped when the browser closed, and this site can\'t continue it' })
      }
      i.ask = false
      if (i.state === 'queued' && this.settings.get('resumeOnStart') === false) i.state = 'paused'
      i.speed = 0
    }
  }

  save() {
    const out = this.items.filter((i) => !i.private).map(({ speed, connections, ask, ...rest }) => ({
      ...rest, segments: rest.segments?.map(({ start, pos, end, done }) => ({ start, pos, end, done })) ?? null,
    }))
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(out))
      fs.renameSync(this.file + '.tmp', this.file)
    } catch (e) { console.warn('[downloads] save failed:', e.message) }
  }

  changed(now = false) {
    this.emit('change')
    if (now) { clearTimeout(this.saveTimer); this.saveTimer = null; this.save(); return }
    this.saveTimer ??= setTimeout(() => { this.saveTimer = null; this.save() }, 1000)
  }

  applySettings() {
    this.limiter.setRate((this.settings.get('speedLimitKB') || 0) * 1024)
  }

  start() {
    this.timer = setInterval(() => this.tick(), 500)
    this.timer.unref?.()
    this.tick()
  }

  /** Stops every connection and keeps the positions, for closing the app. */
  async shutdown() {
    clearInterval(this.timer)
    this.closing = true
    const running = [...this.jobs.values()]
    running.forEach((j) => j.stop())
    await Promise.allSettled(running.map((j) => j.done))
    clearTimeout(this.saveTimer)
    this.save()
  }

  // ── List operations ────────────────────────────────────────────────────────────────────────
  get(id) { return this.items.find((i) => i.id === id) }

  folderFor(name) {
    const base = this.settings.get('downloadFolder') || this.baseDir
    return this.settings.get('foldersByType') ? path.join(base, categoryOf(name)) : base
  }

  /** True when another download uses this path or its part file. */
  pathTaken(p, self) {
    const key = p.toLowerCase()
    return this.items.some((i) => i !== self && i.state !== 'completed' && (i.path?.toLowerCase() === key || i.tempPath?.toLowerCase() === key)) ||
      (self?.tempPath !== p + '.qdownload' && fs.existsSync(p + '.qdownload'))
  }

  place(item, dir) {
    item.dir = dir || item.dir || this.folderFor(item.filename)
    item.category = categoryOf(item.filename)
    item.path = uniquePath(item.dir, item.filename, (p) => this.pathTaken(p, item))
  }

  /** Adds a file. Returns the entry, or throws with a message that can be shown as it is. */
  add(opts) {
    let url
    try { url = new URL(String(opts.url).trim()) } catch { throw new Error('That is not a link') }
    if (!/^https?:$/.test(url.protocol)) throw new Error('Only http and https links can be downloaded')
    const refused = refusedDownload(url.href, opts.mime)
    if (refused) throw new Error(refused)
    const suggested = opts.filename || null
    const item = {
      id: crypto.randomUUID(), url: url.href, referrer: opts.referrer || '', mime: opts.mime || '', expectMime: opts.mime || '',
      private: !!opts.private, suggested, nameLocked: !!opts.nameLocked,
      filename: guessName({ url: url.href, mime: opts.mime, suggested }),
      size: null, sizeHint: opts.size || null, received: 0, segments: null, resumable: null, etag: null, lastModified: null,
      state: opts.later ? 'scheduled' : opts.paused ? 'paused' : 'queued', ask: !!opts.ask, error: '', addedAt: Date.now(),
    }
    this.place(item, opts.dir)
    item.tempPath = item.path + '.qdownload'
    this.items.unshift(item)
    if (opts.fallback) this.fallbacks.set(item.id, opts.fallback)
    this.changed(true)
    this.tick()
    return item
  }

  pause(id) {
    const i = this.get(id)
    if (!i || ['completed', 'error'].includes(i.state)) return
    i.state = 'paused'
    this.natives.get(id)?.pause()
    this.jobs.get(id)?.stop()
    this.changed(true)
  }

  resume(id) {
    const i = this.get(id)
    if (!i || i.state === 'completed' || this.isRunning(i)) return
    i.error = ''
    if (this.natives.has(id)) { this.natives.get(id).resume(); i.state = 'downloading'; this.changed(true); return }
    i.state = 'queued'
    this.changed(true)
    this.tick()
  }

  /** Leaves the file for the scheduled time. */
  later(id) {
    const i = this.get(id)
    if (!i || i.state === 'completed' || this.natives.has(id)) return
    i.state = 'scheduled'
    this.jobs.get(id)?.stop()
    this.changed(true)
  }

  pauseAll() { this.items.filter((i) => ['queued', 'connecting', 'downloading'].includes(i.state)).forEach((i) => this.pause(i.id)) }
  resumeAll() { this.items.filter((i) => ['paused', 'error'].includes(i.state)).reverse().forEach((i) => this.resume(i.id)) }

  /** Takes the entry off the list. Unfinished parts are always deleted; a finished file only when asked. */
  async remove(id, withFile = false) {
    const i = this.get(id)
    if (!i) return
    const job = this.jobs.get(id)
    i.state = 'removed'
    this.natives.get(id)?.cancel()
    this.natives.delete(id)
    this.fallbacks.get(id)?.(i, null)      // lets go of the copy held in the browser engine
    this.fallbacks.delete(id)
    job?.stop()
    await job?.done
    this.items = this.items.filter((x) => x !== i)
    await fs.promises.rm(i.tempPath, { force: true }).catch(() => {})
    if (withFile && i.completedAt && i.path) await fs.promises.rm(i.path, { force: true }).catch(() => {})
    this.changed(true)
  }

  clearCompleted() {
    this.items = this.items.filter((i) => i.state !== 'completed')
    this.changed(true)
  }

  move(id, dir) {
    const from = this.items.findIndex((i) => i.id === id)
    const to = from + dir
    if (from < 0 || to < 0 || to >= this.items.length) return
    const [i] = this.items.splice(from, 1)
    this.items.splice(to, 0, i)
    this.changed(true)
  }

  /** New link for the same file, for sites whose links expire. What's downloaded so far is kept when the file matches. */
  setUrl(id, link) {
    const i = this.get(id)
    if (!i || this.isRunning(i) || i.state === 'completed') return
    let u
    try { u = new URL(link) } catch { throw new Error('That is not a link') }
    const refused = refusedDownload(u.href)
    if (!/^https?:$/.test(u.protocol) || refused) throw new Error(refused || 'Only http and https links can be downloaded')
    i.url = u.href
    this.resume(id)
  }

  /** New name or folder, used when the file is finished. */
  rename(id, filename, dir) {
    const i = this.get(id)
    if (!i || i.state === 'completed') return
    if (filename) { i.filename = sanitize(filename); i.nameLocked = true }
    if (dir) i.dirLocked = true
    i.path = null
    this.place(i, dir || (i.dirLocked ? i.dir : this.folderFor(i.filename)))
    this.changed(true)
  }

  isRunning(i) { return i.state === 'connecting' || i.state === 'downloading' }

  // ── Queue ──────────────────────────────────────────────────────────────────────────────────
  inWindow(now = new Date()) {
    const s = this.settings.get('schedule') || {}
    if (!s.enabled) return false
    const mins = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + m }
    const n = now.getHours() * 60 + now.getMinutes()
    const a = mins(s.start), b = mins(s.stop)
    return a === b ? true : a < b ? n >= a && n < b : n >= a || n < b
  }

  tick() {
    if (this.closing) return
    const open = this.inWindow()
    for (const i of this.items) {
      if (open && i.state === 'scheduled') { i.state = 'queued'; i.fromSchedule = true }
      // The stop time: unfinished scheduled files wait for the next start time.
      if (!open && this.wasOpen && i.fromSchedule && ['queued', 'connecting', 'downloading'].includes(i.state)) {
        i.state = 'scheduled'
        this.jobs.get(i.id)?.stop()
      }
    }
    this.wasOpen = open

    const max = this.settings.get('maxActive') || 3
    let running = this.items.filter((i) => this.isRunning(i)).length
    for (const i of [...this.items].reverse()) {
      if (running >= max) break
      if (i.state !== 'queued' || this.jobs.has(i.id)) continue
      this.launch(i)
      running++
    }
    this.measure()
  }

  measure() {
    const now = Date.now()
    let any = false
    for (const i of this.items) {
      if (!this.isRunning(i)) { i.speed = 0; i.connections = 0; i.mark = null; continue }
      any = true
      i.connections = this.jobs.get(i.id)?.activeConnections || (this.natives.has(i.id) ? 1 : 0)
      if (i.mark && now > i.mark.t) {
        const v = Math.max(0, (i.received - i.mark.n) / ((now - i.mark.t) / 1000))
        i.speed = i.speed ? i.speed * 0.7 + v * 0.3 : v
      }
      i.mark = { t: now, n: i.received }
    }
    if (any) this.changed()
  }

  launch(item) {
    const job = new Job(item, {
      transport: this.transport, limiter: this.limiter, prepareFile: this.prepareFile,
      maxConnections: this.settings.get('maxConnections') || 8,
      onName: (i) => this.onFirstAnswer(i),
    })
    this.jobs.set(item.id, job)
    item.state = 'connecting'
    job.done = job.run().then(() => this.finish(item), (e) => e).then((e) => {
      this.jobs.delete(item.id)
      if (!e || item.state === 'removed') return
      if (e.code === 'ABORTED') {
        if (this.isRunning(item)) item.state = this.closing ? 'queued' : 'paused'
      } else if (this.fallbacks.has(item.id)) {
        const take = this.fallbacks.get(item.id)
        this.fallbacks.delete(item.id)
        if (take(item, e)) { this.changed(true); return }
        Object.assign(item, { state: 'error', error: e.message })
      } else Object.assign(item, { state: 'error', error: e.message })
      this.changed(true)
      if (item.state === 'error') this.emit('failed', item)
    }).finally(() => this.tick())
  }

  onFirstAnswer(item) {
    // A link that worked once in the page can give a web page to our own request: let the browser engine have it.
    if (this.fallbacks.has(item.id)) {
      const wrongSize = item.sizeHint && item.size && item.sizeHint !== item.size
      const html = item.mime === 'text/html' && !/html/.test(item.expectMime || '')
      if (wrongSize || html) { const e = new Error('one-time link'); Object.assign(e, { code: 'ONETIME', fatal: true }); throw e }
      this.fallbacks.get(item.id)(item, null)
      this.fallbacks.delete(item.id)
    }
    item.state = 'downloading'
    const dir = item.dirLocked ? item.dir : this.folderFor(item.filename)
    item.path = null
    this.place(item, dir)
    this.emit('named', item)
    this.changed()
  }

  async finish(item) {
    await this.moveIntoPlace(item, item.tempPath)
    item.state = 'completed'
    item.completedAt = Date.now()
    item.segments = null
    this.emit('completed', item)
    this.changed(true)
  }

  async moveIntoPlace(item, from) {
    await fs.promises.mkdir(item.dir, { recursive: true })
    const own = item.path
    if (!own || fs.existsSync(own)) { item.path = null; item.path = uniquePath(item.dir, item.filename, (p) => this.pathTaken(p, item)) }
    for (let n = 0; ; n++) {
      try { await fs.promises.rename(from, item.path); break } catch (e) {
        if (e.code === 'EXDEV') { await fs.promises.copyFile(from, item.path); await fs.promises.rm(from, { force: true }); break }
        // Windows virus scanners can hold a new file for a moment.
        if (n < 10 && /^(EBUSY|EPERM|EACCES)$/.test(e.code)) { await new Promise((r) => setTimeout(r, 300)); continue }
        throw e
      }
    }
    item.filename = path.basename(item.path)
    await this.markDownloaded?.(item.path).catch(() => {})
  }

  // ── Files that the browser engine downloads itself (made inside a page, or sent by a form) ───
  /** [handle] has pause(), resume(), cancel(). The caller then reports with nativeProgress and nativeDone. */
  addNative(opts, handle) {
    let item = opts.item
    if (!item) {
      item = {
        id: crypto.randomUUID(), url: opts.url, referrer: opts.referrer || '', mime: opts.mime || '', private: !!opts.private,
        filename: guessName({ url: opts.url, mime: opts.mime, suggested: opts.filename }), received: 0, segments: null, error: '',
        addedAt: Date.now(), ask: !!opts.ask,
      }
      this.place(item, opts.dir)
      this.items.unshift(item)
    }
    Object.assign(item, { native: true, resumable: false, size: opts.size || null, segments: null, tempPath: opts.tempPath, state: 'downloading', error: '', received: 0 })
    this.natives.set(item.id, handle)
    this.changed(true)
    return item
  }

  nativeProgress(item, received, size) { item.received = received; if (size) item.size = size }

  async nativeDone(item, ok, message) {
    this.natives.delete(item.id)
    if (!this.items.includes(item)) return
    if (ok) {
      item.size = item.received = item.received || item.size
      try { await this.moveIntoPlace(item, item.tempPath) } catch (e) { Object.assign(item, { state: 'error', error: e.message }); this.changed(true); return }
      Object.assign(item, { state: 'completed', completedAt: Date.now() })
      this.emit('completed', item)
    } else if (item.state !== 'removed') {
      Object.assign(item, { native: false, state: 'error', error: message || 'The download stopped' })
      this.emit('failed', item)
    }
    this.changed(true)
  }

  summary() {
    const active = this.items.filter((i) => this.isRunning(i))
    const sized = active.filter((i) => i.size)
    const total = sized.reduce((n, i) => n + i.size, 0)
    return {
      active: active.length,
      waiting: this.items.filter((i) => i.state === 'queued').length,
      speed: active.reduce((n, i) => n + (i.speed || 0), 0),
      progress: total ? sized.reduce((n, i) => n + i.received, 0) / total : active.length ? -1 : 0,
    }
  }

  /** Plain copies for the screens. [check] also looks whether finished files are still in their folder. */
  list(check = false) {
    return this.items.map((i) => ({
      id: i.id, url: i.url, filename: i.filename, dir: i.dir, path: i.path, category: i.category, size: i.size ?? i.sizeHint ?? null,
      received: i.received, state: i.state, error: i.error, speed: i.speed || 0, connections: i.connections || 0, resumable: i.resumable,
      addedAt: i.addedAt, completedAt: i.completedAt || null, private: i.private, native: !!i.native,
      segments: i.segments?.map(({ start, pos, end }) => [start, pos, end]) ?? null,
      missing: check && i.state === 'completed' && !fs.existsSync(i.path),
    }))
  }
}

module.exports = { DownloadManager }
