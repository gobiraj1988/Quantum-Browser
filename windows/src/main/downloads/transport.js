'use strict'
const { net, session } = require('electron')
const { DownloadError } = require('./job')

const POOL = 8

/**
 * Requests for the downloader through Chromium's network, so that the Windows proxy, VPN and certificates
 * apply just as they do for pages. Chromium opens at most six connections to a site per session, and only one
 * with HTTP/2, so the pieces of a file are spread over a few sessions kept in memory.
 */
class NetTransport {
  /** [cookiesFor] is (url, item) => Promise<string>, [userAgent] the browser's own. */
  constructor({ cookiesFor, userAgent }) { Object.assign(this, { cookiesFor, userAgent }) }

  async request({ url, headers, slot = 0, signal, item }) {
    const ses = session.fromPartition('downloads-' + (slot % POOL), { cache: false })
    let current = url
    for (let hop = 0; hop < 15; hop++) {
      const res = await this.once(ses, current, headers, signal, item)
      if (!res.redirect) return { ...res, url: current }
      const next = new URL(res.redirect, current)
      if (!/^https?:$/.test(next.protocol)) throw new DownloadError('The link leads to something that is not a file', 'HTTP')
      if (current.startsWith('https:') && next.protocol === 'http:') throw new DownloadError('The link leads to an unsafe (http) address', 'HTTP')
      current = next.href
    }
    throw new DownloadError('The link goes round in circles', 'HTTP')
  }

  async once(ses, url, headers, signal, item) {
    const cookie = await this.cookiesFor(url, item)
    if (signal.aborted) throw new DownloadError('stopped', 'ABORTED')
    return new Promise((resolve, reject) => {
      const req = net.request({ url, session: ses, redirect: 'manual', useSessionCookies: false, cache: 'no-store', referrerPolicy: 'unsafe-url' })
      req.setHeader('User-Agent', this.userAgent())
      for (const [k, v] of Object.entries(headers)) req.setHeader(k, v)
      if (cookie) req.setHeader('Cookie', cookie)
      // Only the site's address goes to another site, as a browser does.
      const ref = refererFor(item?.referrer, url)
      if (ref) req.setHeader('Referer', ref)
      const abort = () => { signal.removeEventListener('abort', abort); req.abort() }
      signal.addEventListener('abort', abort, { once: true })
      const timer = setTimeout(() => { req.abort(); reject(new DownloadError('The server didn\'t answer', 'TIMEOUT')) }, 45000)
      req.on('redirect', (status, _method, to) => { clearTimeout(timer); abort(); resolve({ redirect: to, status }) })
      req.on('response', (res) => {
        clearTimeout(timer)
        const h = {}
        for (const [k, v] of Object.entries(res.headers)) h[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : v
        resolve({ status: res.statusCode, headers: h, body: body(res, req, signal), abort })
      })
      req.on('abort', () => { clearTimeout(timer); reject(new DownloadError('stopped', 'ABORTED')) })
      req.on('error', (e) => { clearTimeout(timer); reject(netError(e)) })
      req.end()
    })
  }
}

/** The answer's bytes. A connection that goes silent for a minute counts as dropped. */
async function* body(res, req, signal) {
  const queue = []
  let wake = null, ended = false, failed = null
  const poke = () => { wake?.(); wake = null }
  res.on('data', (c) => { queue.push(c); if (queue.length > 16) res.pause?.(); poke() })
  res.on('end', () => { ended = true; poke() })
  res.on('aborted', () => { failed ??= new DownloadError('The connection dropped', 'DROPPED'); poke() })
  res.on('error', (e) => { failed ??= netError(e); poke() })
  req.on('error', (e) => { failed ??= netError(e); poke() })
  const stop = () => { failed ??= new DownloadError('stopped', 'ABORTED'); poke() }
  signal.addEventListener('abort', stop, { once: true })
  try {
    for (;;) {
      if (queue.length) { const c = queue.shift(); if (queue.length < 4) res.resume?.(); yield c; continue }
      if (failed) throw failed
      if (ended) return
      await new Promise((r) => {
        const t = setTimeout(() => { failed ??= new DownloadError('The connection went silent', 'DROPPED'); poke() }, 60000)
        wake = () => { clearTimeout(t); r() }
      })
    }
  } finally { signal.removeEventListener('abort', stop) }
}

function netError(e) {
  if (e instanceof DownloadError) return e
  const m = String(e?.message || e)
  if (/ERR_CERT|ERR_SSL/.test(m)) return new DownloadError('This site\'s certificate is not valid, so the download was stopped', 'BADCERT')
  const text = {
    ERR_INTERNET_DISCONNECTED: 'No internet connection', ERR_NAME_NOT_RESOLVED: 'The site\'s address could not be found',
    ERR_CONNECTION_REFUSED: 'The site refused the connection', ERR_CONNECTION_TIMED_OUT: 'The site didn\'t answer',
  }
  for (const [k, v] of Object.entries(text)) if (m.includes(k)) return new DownloadError(v, 'NET')
  return new DownloadError(m.replace(/^net::/, 'Network problem: '), 'NET')
}

function refererFor(ref, url) {
  try {
    const r = new URL(ref), u = new URL(url)
    if (!/^https?:$/.test(r.protocol) || (r.protocol === 'https:' && u.protocol === 'http:')) return ''
    return r.origin === u.origin ? r.origin + r.pathname + r.search : r.origin + '/'
  } catch { return '' }
}

module.exports = { NetTransport, refererFor }
