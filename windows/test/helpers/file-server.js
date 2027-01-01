'use strict'
const http = require('http')
const crypto = require('crypto')

/** Repeatable pseudo-random bytes, so a misplaced piece changes the checksum. */
function makeBytes(size, seed = 1) {
  const key = crypto.createHash('sha256').update('q' + seed).digest()
  return crypto.createCipheriv('aes-256-ctr', key, Buffer.alloc(16)).update(Buffer.alloc(size))
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex')

/**
 * Test file server. Options per path: body, ranges, etag, disposition, type, bps (bytes per second per connection),
 * maxConns (more get 503), dropAfter (bytes after which the first N connections break), gzip-free.
 */
function startServer(routes) {
  const stats = {}
  const server = http.createServer((req, res) => {
    const p = new URL(req.url, 'http://x').pathname
    const r = routes[p]
    const st = (stats[p] ??= { requests: 0, active: 0, peak: 0, ranges: [], headers: [] })
    st.requests++
    st.headers.push(req.headers)
    if (!r) { res.writeHead(404); return res.end('no') }
    if (r.handler) return r.handler(req, res, st)
    if (r.maxConns && st.active >= r.maxConns) { res.writeHead(503); return res.end() }
    st.active++
    st.peak = Math.max(st.peak, st.active)
    res.on('close', () => { st.active-- })
    const body = r.body
    const h = { 'content-type': r.type || 'application/octet-stream' }
    if (r.etag) h.etag = r.etag
    if (r.disposition) h['content-disposition'] = r.disposition
    let from = 0, to = body.length - 1, status = 200
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
    const valid = !req.headers['if-range'] || req.headers['if-range'] === r.etag
    if (r.ranges !== false && m && valid) {
      from = +m[1]
      if (m[2]) to = Math.min(to, +m[2])
      st.ranges.push([from, to])
      if (from >= body.length) { res.writeHead(416, { 'content-range': `bytes */${body.length}` }); return res.end() }
      status = 206
      h['content-range'] = `bytes ${from}-${to}/${body.length}`
    }
    if (!r.noLength) h['content-length'] = to - from + 1
    res.writeHead(status, h)
    let at = from
    const drop = r.drops > 0 ? (r.drops--, r.dropAfter) : Infinity
    const step = r.bps ? Math.max(1024, Math.floor(r.bps / 50)) : 256 * 1024
    const pump = () => {
      if (res.destroyed) return
      if (at - from >= drop) return res.destroy()
      const n = Math.min(step, to - at + 1)
      if (n <= 0) return res.end()
      const ok = res.write(body.subarray(at, at + n))
      at += n
      if (r.bps) setTimeout(pump, 20)
      else if (ok) setImmediate(pump)
      else res.once('drain', pump)
    }
    pump()
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ url: `http://127.0.0.1:${server.address().port}`, stats, routes, close: () => { server.closeAllConnections(); server.close() } })
  }))
}

/** Plain Node transport with the same shape as the one the app uses. */
const nodeTransport = {
  request({ url, headers, signal }) {
    return new Promise((resolve, reject) => {
      const req = http.get(url, { headers, agent: false }, (res) => {
        resolve({ status: res.statusCode, headers: res.headers, url, body: res, abort: () => req.destroy() })
      })
      req.on('error', reject)
      signal?.addEventListener('abort', () => req.destroy(), { once: true })
    })
  },
}

module.exports = { makeBytes, sha, startServer, nodeTransport }
