'use strict'
const { app, ipcMain, protocol } = require('electron')
const { Browser } = require('./browser')
const { createApi } = require('./api')

protocol.registerSchemesAsPrivileged([{ scheme: 'quantum', privileges: { standard: true, secure: true } }])
if (process.platform === 'win32') app.setAppUserModelId('com.quantum.browser.windows')

/** A web address given on the command line, as Windows does when a link is opened from another program. */
const linkIn = (argv) => argv.slice(1).find((a) => /^https?:\/\/\S+$/i.test(a))

let browser = null

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_e, argv) => {
    if (!browser?.win) return
    if (browser.win.isMinimized()) browser.win.restore()
    browser.win.focus()
    const link = linkIn(argv)
    if (link) browser.newTab(link)
  })

  app.whenReady().then(() => {
    browser = new Browser({ dataDir: app.getPath('userData'), startUrl: linkIn(process.argv) })
    const api = createApi(browser)

    // Only Quantum's own screens may call the app. Web pages have no bridge, and this check doesn't rely on that.
    ipcMain.handle('q:call', (e, name, args) => {
      const f = e.senderFrame
      if (!f || f.parent || !f.url.startsWith('quantum://')) throw new Error('not allowed')
      const ui = f.url.startsWith('quantum://ui/')
      const fn = Object.hasOwn(api.pages, name) ? api.pages[name] : ui && Object.hasOwn(api.ui, name) ? api.ui[name] : null
      if (!fn) throw new Error('unknown call ' + name)
      return fn(browser.tabs.find((t) => t.alive && t.wc === e.sender), ...(Array.isArray(args) ? args : []))
    })
    ipcMain.on('q:doc', (e, url) => { try { e.returnValue = e.senderFrame?.parent ? null : browser.docFor(e.sender, String(url)) } catch (err) { console.warn('[doc]', err.message); e.returnValue = null } })
    ipcMain.handle('q:dom', (e, url, dom) => {
      const list = (x) => (Array.isArray(x) ? x.filter((v) => typeof v === 'string' && v.length < 200).slice(0, 8000) : [])
      if (typeof url !== 'string' || !browser.tabOf(e.sender.id) || !/^https?:/.test(url) || !browser.shields.up(url)) return ''
      return browser.shields.css(url, { classes: list(dom?.classes), ids: list(dom?.ids) })
    })

    browser.open()
  })

  // Sign-in boxes of office sites and proxies.
  app.on('login', (event, _wc, _details, info, done) => {
    event.preventDefault()
    browser.login(info.host, info.realm).then((r) => (r ? done(r.user, r.password) : done()))
  })

  // No page may create a view of its own with other rights.
  app.on('web-contents-created', (_e, wc) => { wc.on('will-attach-webview', (ev) => ev.preventDefault()) })

  let saved = false
  app.on('before-quit', (e) => {
    if (saved || !browser) return
    e.preventDefault()
    if (browser.quitting) return
    browser.quitting = true
    Promise.race([browser.quit(), new Promise((r) => setTimeout(r, 6000))]).catch((err) => console.warn('[quit]', err)).finally(() => { saved = true; app.quit() })
  })
  app.on('window-all-closed', () => app.quit())
}

