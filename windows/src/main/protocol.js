'use strict'
const fs = require('fs')
const path = require('path')

const UI = path.join(__dirname, '../ui')
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', png: 'image/png', svg: 'image/svg+xml' }
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'"

/** quantum://home/ is home.html; quantum://ui/toolbar.html and quantum://home/common.css are files of the same folder. */
function serveUi(ses) {
  ses.protocol.handle('quantum', async (req) => {
    const u = new URL(req.url)
    const name = u.pathname === '/' || !u.pathname ? u.hostname + '.html' : u.pathname.slice(1)
    if (!/^[a-z][a-z0-9-]*\.(html|css|js|png|svg)$/.test(name)) return new Response('Not found', { status: 404 })
    try {
      const data = await fs.promises.readFile(path.join(UI, name))
      return new Response(data, { headers: { 'content-type': TYPES[name.split('.').pop()], 'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' } })
    } catch { return new Response('Not found', { status: 404 }) }
  })
}

module.exports = { serveUi }
