'use strict'
const { app, BrowserWindow, WebContentsView, Menu, clipboard, dialog, net, shell, session, nativeTheme, Notification } = require('electron')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { Settings } = require('./settings')
const { PageStore, Playlists, Stats } = require('./stores')
const { Tab, PAGE_PREFS } = require('./tab')
const { Shields, siteOf, sameParty, hostOf } = require('./shields')
const S = require('./shields/scripts')
const { DownloadManager } = require('./downloads/manager')
const { NetTransport } = require('./downloads/transport')
const { Catcher } = require('./downloads/catcher')
const { refusesVideo } = require('./downloads/refused')
const { CATEGORIES } = require('./downloads/filename')
const { VpnWatch } = require('./vpn')
const { openVoiceTyping, makeSparse } = require('./voice')
const { HOME, toUrl, queryUrl } = require('./search')
const { serveUi } = require('./protocol')

const TABS_H = 42, BAR_H = 52, FIND_H = 46
const PRIVATE = 'private'
const YOUTUBE = 'https://www.youtube.com/'
const uiPrefs = { preload: path.join(__dirname, '../preload/ui.js'), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false }

class Browser {
  constructor({ dataDir, startUrl }) {
    const f = (n) => path.join(dataDir, 'quantum', n)
    this.settings = new Settings(f('settings.json'))
    this.stateFile = new Settings(f('window.json'))          // window place and open tabs
    this.history = new PageStore(f('history.json'), 10000)
    this.bookmarks = new PageStore(f('bookmarks.json'), 5000)
    this.playlists = new Playlists(f('playlists.json'))
    this.stats = new Stats(f('stats.json'))
    this.seed = crypto.randomInt(1, 1e6)
    this.httpOnly = new Set()           // hosts without working HTTPS, for this session
    this.upgraded = new Map()           // host -> time of our own http→https step
    this.postedUrls = new Set()
    this.tabs = []
    this.current = null
    this.closed = []                    // recently closed normal tabs
    this.dialogs = []
    this.startUrl = startUrl

    const ua = session.defaultSession.getUserAgent()
    this.userAgent = ua.replace(/\s(Electron|quantum-browser|Quantum ?Browser)\/\S+/gi, '')
    app.userAgentFallback = this.userAgent

    this.normal = session.fromPartition('persist:quantum')
    this.hidden = session.fromPartition(PRIVATE)             // in memory: gone when the app closes
    this.shields = new Shields({
      dir: path.join(dataDir, 'quantum', 'shields'), settings: this.settings,
      download: async (u) => { const r = await net.fetch(u, { signal: AbortSignal.timeout(60000), credentials: 'omit' }); if (!r.ok) throw new Error(r.status); return r.text() },
    })
    this.downloads = new DownloadManager({
      file: f('downloads.json'), settings: this.settings, baseDir: path.join(app.getPath('downloads')),
      transport: new NetTransport({ cookiesFor: (u, item) => this.cookieHeader(u, item), userAgent: () => this.userAgent }),
      prepareFile: makeSparse, markDownloaded,
    })
    this.catcher = new Catcher({
      manager: this.downloads, settings: this.settings, postedUrls: this.postedUrls,
      onAdded: (item) => this.downloadAdded(item), onRefused: (msg) => this.toast(msg),
    })
    this.vpn = new VpnWatch()
    serveUi(session.defaultSession)                          // toolbar and menu
    for (const [ses, isPrivate] of [[this.normal, false], [this.hidden, true]]) this.setupSession(ses, isPrivate)
  }

  sessionFor(isPrivate) { return isPrivate ? this.hidden : this.normal }

  // ── Sessions: Shields, HTTPS, cookies, permissions ─────────────────────────────────────────
  setupSession(ses, isPrivate) {
    ses.setUserAgent(this.userAgent)
    serveUi(ses)
    const wr = ses.webRequest
    wr.onBeforeRequest((d, done) => done(this.beforeRequest(d) || {}))
    wr.onBeforeSendHeaders((d, done) => {
      const h = d.requestHeaders
      if (this.settings.get('sendGpc')) { h['Sec-GPC'] = '1'; h.DNT = '1' }
      if (this.crossSiteCookie(d)) for (const k of Object.keys(h)) if (k.toLowerCase() === 'cookie') delete h[k]
      done({ requestHeaders: h })
    })
    wr.onHeadersReceived((d, done) => {
      const noScript = d.resourceType === 'mainFrame' && this.settings.get('sitesNoScript')[siteOf(hostOf(d.url))]
      if (noScript && this.shields.up(d.url)) return done({ responseHeaders: { ...d.responseHeaders, 'content-security-policy': ["script-src 'none'"] } })
      if (!this.crossSiteCookie(d)) return done({})
      const h = { ...d.responseHeaders }
      for (const k of Object.keys(h)) if (k.toLowerCase() === 'set-cookie') delete h[k]
      done({ responseHeaders: h })
    })
    wr.onResponseStarted((d) => this.sniffMedia(d))

    ses.setPermissionCheckHandler((_wc, perm) => ['fullscreen', 'pointerLock', 'clipboard-sanitized-write', 'accessibility-events'].includes(perm))
    ses.setPermissionRequestHandler((wc, perm, done, details) => this.permission(wc, perm, done, details))
    this.catcher.attach(ses, isPrivate)
  }

  tabOf(wcId) { return this.tabs.find((t) => t.alive && t.wc.id === wcId) }

  beforeRequest(d) {
    if (d.method === 'POST' && (d.resourceType === 'mainFrame' || d.resourceType === 'subFrame')) {
      this.postedUrls.add(d.url)
      if (this.postedUrls.size > 200) this.postedUrls.delete(this.postedUrls.values().next().value)
    }
    const tab = this.tabOf(d.webContentsId)
    if (!tab) return null
    if (d.resourceType === 'mainFrame') { tab.coming = d.url; return this.upgradeHttps(d.url) }
    const page = this.pageOf(tab, d)
    if (!/^https?:/.test(page) || !this.shields.blocks(d.url, page, d.resourceType)) return null
    tab.countBlocked()
    return { cancel: true }
  }

  /**
   * The page a request belongs to. The first requests of a new page can arrive before the app hears that the page
   * has changed, so the page that is on its way counts when the request names it, or when nothing else is open.
   */
  pageOf(tab, d) {
    const now = tab.wc.getURL()
    if (!tab.coming || tab.coming === now) return now
    return !hostOf(now) || (d.referrer && hostOf(d.referrer) === hostOf(tab.coming)) ? tab.coming : now
  }

  upgradeHttps(url) {
    if (!this.settings.get('httpsUpgrade') || !url.startsWith('http://')) return null
    const host = hostOf(url)
    if (!host || this.httpOnly.has(host) || !host.includes('.') || /^[\d.]+$/.test(host) || /\.(local|lan|internal|corp|home)$/.test(host) || new URL(url).port) return null
    // The site sent our secure request back to http: it has no working HTTPS.
    if (Date.now() - (this.upgraded.get(host) || 0) < 15000) { this.httpOnly.add(host); return null }
    this.upgraded.set(host, Date.now())
    this.stats.addHttps()
    return { redirectURL: 'https://' + url.slice(7) }
  }

  /** True when the failure came from our own HTTPS step; the page is then opened over http as it was asked. */
  httpsFailed(tab, url) {
    const host = hostOf(url)
    if (!url.startsWith('https://') || Date.now() - (this.upgraded.get(host) || 0) > 60000 || this.httpOnly.has(host)) return false
    this.httpOnly.add(host)
    tab.load('http://' + url.slice(8))
    return true
  }

  crossSiteCookie(d) {
    if (!this.settings.get('blockThirdPartyCookies') || d.resourceType === 'mainFrame') return false
    const tab = this.tabOf(d.webContentsId)
    if (!tab) return false
    const url = this.pageOf(tab, d), page = hostOf(url), host = hostOf(d.url)
    return !!page && !!host && this.shields.up(url) && !sameParty(page, host)
  }

  async cookieHeader(url, item) {
    const list = await this.sessionFor(item?.private).cookies.get({ url }).catch(() => [])
    return list.map((c) => `${c.name}=${c.value}`).join('; ')
  }

  /** Styles and scripts for a web page that is starting. */
  docFor(wc, url) {
    const tab = this.tabOf(wc.id)
    if (!tab || !hostOf(url)) return null
    const s = this.settings, scripts = []
    let css = ''
    if (this.shields.up(url)) {
      if (s.get('fingerprintProtection')) scripts.push(S.fingerprint(this.seed))
      if (s.get('sendGpc')) scripts.push(S.GPC)
      if (s.get('cosmeticFiltering')) css += S.COSMETIC_CSS + '\n' + this.shields.css(url)
      if (s.get('hideCookieBanners')) css += '\n' + S.COOKIE_BANNER_CSS
      if (siteOf(hostOf(url)) === 'youtube.com') { scripts.push(S.YOUTUBE); css += '\n' + S.YOUTUBE_CSS }
    }
    return { css, scripts, dom: !!css && s.get('cosmeticFiltering') }
  }

  async permission(wc, perm, done, details) {
    if (['fullscreen', 'pointerLock', 'clipboard-sanitized-write'].includes(perm)) return done(true)
    const tab = wc && this.tabOf(wc.id)
    const host = hostOf(details?.requestingUrl || wc?.getURL())
    const what = {
      media: (details?.mediaTypes || []).map((m) => (m === 'video' ? 'camera' : 'microphone')).join(' and ') || 'microphone',
      geolocation: 'location', notifications: null, 'clipboard-read': 'clipboard',
    }[perm]
    if (perm === 'openExternal') {
      const url = details?.externalURL || ''
      const scheme = url.split(':')[0].toLowerCase()
      // These can run commands or open files on the computer, so a web page never gets them.
      if (!tab?.recentInput(5000) || /^(file|javascript|data|vbscript|search-ms|search|ms-msdt|shell|ms-officecmd|mk|res|quantum)$/.test(scheme)) return done(false)
      const ok = await this.ask({ kind: 'confirm', title: `Open another app?`, text: `${host || 'This page'} wants to open the app for ${scheme}: links.`, yes: 'Open app', no: 'Cancel' })
      return done(!!ok)
    }
    if (!what || !tab || !host) return done(false)
    const ok = await this.ask({ kind: 'confirm', title: `Let ${host} use your ${what}?`, text: 'You can choose again the next time the site asks.', yes: 'Allow', no: 'Block' })
    done(!!ok)
  }

  // ── Window ─────────────────────────────────────────────────────────────────────────────────
  open() {
    nativeTheme.themeSource = 'dark'
    Menu.setApplicationMenu(null)
    const b = this.stateFile.get('bounds') || {}
    const visible = b.width && require('electron').screen.getAllDisplays().some(({ workArea: a }) =>
      b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 80)
    const room = require('electron').screen.getPrimaryDisplay().workAreaSize
    this.win = new BrowserWindow({
      width: visible ? b.width : Math.min(1280, room.width), height: visible ? b.height : Math.min(820, room.height), x: visible ? b.x : undefined, y: visible ? b.y : undefined,
      minWidth: 720, minHeight: 480, show: false, backgroundColor: '#0e0b22', title: 'Quantum Browser', icon: path.join(__dirname, '../ui/icon.png'),
      titleBarStyle: 'hidden', titleBarOverlay: { color: '#0e0b22', symbolColor: '#cfcaf7', height: TABS_H - 1 }, webPreferences: uiPrefs,
    })
    this.bar = this.win.webContents
    this.layer = this.floating('layer')        // menu, panels, questions
    this.pill = this.floating('pill')          // "Download this video"
    this.note = this.floating('note')          // short messages
    for (const wc of [this.bar, this.layer.webContents, this.pill.webContents, this.note.webContents]) {
      wc.on('before-input-event', (e, input) => { if (this.shortcutKey(input)) e.preventDefault() })
      wc.setWindowOpenHandler(() => ({ action: 'deny' }))
      wc.on('will-navigate', (e) => e.preventDefault())
    }
    this.win.loadURL('quantum://ui/toolbar.html')
    this.win.once('ready-to-show', () => { if (b.maximized) this.win.maximize(); this.win.show() })
    for (const ev of ['resize', 'maximize', 'unmaximize', 'enter-full-screen', 'leave-full-screen']) this.win.on(ev, () => this.layout())
    this.win.on('minimize', () => this.lockPrivate())
    this.win.on('close', () => { this.saveState(); this.closing = true })
    this.win.on('closed', () => { this.closing = true })
    this.bar.on('destroyed', () => { this.closing = true })
    this.win.on('leave-full-screen', () => { if (this.pageFull) this.current?.wc.executeJavaScript('document.exitFullscreen&&document.exitFullscreen()').catch(() => {}) })

    this.downloads.on('change', () => this.downloadsSoon())
    this.downloads.on('completed', (i) => this.downloadDone(i))
    this.downloads.on('failed', (i) => this.toast(`${i.filename}: ${i.error}`, { label: 'Show', call: 'open', arg: 'quantum://downloads/' }))
    this.vpn.on('change', (s) => this.broadcast('vpn', s))

    this.restoreTabs()
    this.downloads.start()
    this.vpn.start()
    this.shields.updateIfOld().then(() => this.broadcast('lists', this.shields.rules))
    this.listTimer = setInterval(() => this.shields.updateIfOld(), 60 * 60 * 1000)
  }

  floating(mode) {
    const v = new WebContentsView({ webPreferences: uiPrefs })
    v.setBackgroundColor('#00000000')
    v.webContents.loadURL(`quantum://ui/${mode}.html`)
    return v
  }

  get topHeight() { return this.pageFull ? 0 : TABS_H + BAR_H + (this.finding ? FIND_H : 0) }

  layout() {
    if (!this.win || this.win.isDestroyed()) return
    const [w, h] = this.win.getContentSize()
    const top = this.topHeight
    this.current?.view.setBounds({ x: 0, y: top, width: w, height: Math.max(0, h - top) })
    if (this.layerBox) this.layer.setBounds(this.layerBox === 'full' ? { x: 0, y: TABS_H + BAR_H, width: w, height: h - TABS_H - BAR_H } : this.layerBox)
    if (this.pillSize) this.pill.setBounds({ x: w - this.pillSize[0] - 24, y: top + 12, width: this.pillSize[0], height: this.pillSize[1] })
    if (this.noteSize) this.note.setBounds({ x: Math.round((w - this.noteSize[0]) / 2), y: h - this.noteSize[1] - 18, width: this.noteSize[0], height: this.noteSize[1] })
  }

  /** Puts the views in order: page, video button, message, then the menu layer on top. */
  stack() {
    const c = this.win.contentView
    const want = [this.current?.view, this.pillSize && !this.pageFull && this.pill, this.noteSize && this.note, this.layerBox && this.layer].filter(Boolean)
    for (const v of [...c.children]) if (!want.includes(v)) c.removeChildView(v)
    // Putting a view in again can take the cursor away from the address bar, so it is done only when the order changes.
    if (want.some((v, i) => c.children[i] !== v)) for (const v of want) c.addChildView(v)
    this.layout()
  }

  send(wc, name, data) { if (wc && !wc.isDestroyed()) wc.send('q:event', name, data) }
  ui(name, data) { this.send(this.bar, name, data) }
  /** To the toolbar, the menu layer and every open Quantum screen. */
  broadcast(name, data) {
    this.ui(name, data)
    this.send(this.layer.webContents, name, data)
    for (const t of this.tabs) if (t.alive && t.wc.getURL().startsWith('quantum://')) this.send(t.wc, name, data)
  }

  toolbarState() {
    const t = this.current
    return {
      tabs: this.tabs.map((x) => x.info()), current: t?.id, bookmarked: !!t && !t.isInternal && this.bookmarks.has(t.url),
      queue: this.queue ? { name: this.queue.name, index: this.queue.index, count: this.queue.items.length } : null,
      downloads: this.downloads.summary(), vpn: this.vpn.state, locked: !!this.privateLocked, finding: !!this.finding,
    }
  }
  refresh() {
    this.refreshTimer ??= setTimeout(() => {
      this.refreshTimer = null
      if (this.closing || this.win.isDestroyed()) return
      this.stateTimer ??= setTimeout(() => { this.stateTimer = null; this.saveState() }, 1000)
      const s = this.toolbarState()
      this.ui('state', s)
      const p = this.current?.private
      this.win.setTitleBarOverlay?.({ color: p ? '#2c1163' : '#0e0b22', symbolColor: '#cfcaf7', height: TABS_H - 1 })
      this.win.setContentProtection(!!p)        // private pages stay out of screenshots
      this.win.setTitle(this.current && !p ? `${this.current.title} - Quantum Browser` : 'Quantum Browser')
    }, 30)
  }

  // ── Tabs ───────────────────────────────────────────────────────────────────────────────────
  tabChanged() { this.refresh() }
  blockedSoon(tab) { if (tab === this.current) this.blockTimer ??= setTimeout(() => { this.blockTimer = null; this.refresh() }, 400) }

  newTab(url, { isPrivate = false, background = false, options, after } = {}) {
    const tab = new Tab(this, { isPrivate, options })
    tab.from = this.current
    const at = after ? this.tabs.indexOf(after) + 1 : this.tabs.length
    this.tabs.splice(at, 0, tab)
    if (!options) tab.load(url || HOME)
    if (background) this.refresh()
    else this.show(tab)
    if (!url && !options) this.focusAddress()
    return tab
  }

  show(tab) {
    if (!tab || !tab.alive) return
    if (this.current && this.current !== tab) { this.current.takeThumb(); if (this.finding) this.closeFind() }
    this.current = tab
    if (tab.private && this.privateLocked) this.showLock()
    else if (this.layerKind === 'lock') this.closeLayer()
    tab.wake()
    this.pillFor(tab)
    this.stack()
    if (!this.layerBox) tab.wc.focus()
    this.refresh()
  }

  closeTab(tab) {
    if (!tab || tab.closing) return
    tab.closing = true
    const i = this.tabs.indexOf(tab)
    this.tabs = this.tabs.filter((t) => t !== tab)
    if (!tab.private && !tab.isInternal) { this.closed.push({ u: tab.url, t: tab.title }); this.closed = this.closed.slice(-25) }
    if (this.queue?.tab === tab) this.stopQueue()
    if (this.current === tab) {
      if (this.pageFull) this.pageFullscreen(tab, false)
      this.current = null
      // Back to the tab this one was opened from, as people expect; otherwise its neighbour.
      const next = this.tabs.includes(tab.from) ? tab.from : this.tabs[Math.min(i, this.tabs.length - 1)]
      if (next) this.show(next)
      else this.newTab(null)
    }
    tab.close()
    if (tab.private && !this.tabs.some((t) => t.private)) {
      this.privateLocked = false
      this.hidden.clearStorageData().catch(() => {})
      this.hidden.clearCache().catch(() => {})
      this.hidden.clearAuthCache().catch(() => {})
      this.toast('Private tabs closed. Their cookies and site data are gone')
    }
    this.refresh()
  }
  /** The page closed itself. */
  tabGone(tab) { setTimeout(() => { if (!this.closing && this.tabs.includes(tab)) this.closeTab(tab) }, 60) }

  reopen() { const c = this.closed.pop(); if (c) this.newTab(c.u) }
  step(dir) { if (this.tabs.length > 1) this.show(this.tabs[(this.tabs.indexOf(this.current) + dir + this.tabs.length) % this.tabs.length]) }

  goHome() {
    const p = !!this.current?.private
    if (this.current?.isHome) return
    const home = this.tabs.findLast((t) => t.isHome && t.private === p)
    if (home) this.show(home)
    else this.current ? this.current.load(HOME) : this.newTab(HOME, { isPrivate: p })
  }

  /** Shows one of Quantum's screens, in the tab that already has it, in an empty home tab or in a new one. */
  openPage(url) {
    const open = this.tabs.find((t) => !t.private && t.url.startsWith(url))
    if (open) return this.show(open)
    if (this.current?.isHome && !this.current.private) return this.current.load(url)
    this.newTab(url)
  }

  /** A tile on the home screen goes back to the site's open tab, as an app would. */
  openFromHome(tab, url) {
    const u = new URL(url)
    if (u.pathname !== '/' || u.search) return false
    const open = this.tabs.findLast((t) => t !== tab && t.private === tab.private && !t.isInternal && siteOf(t.host) === siteOf(u.hostname))
    if (!open) return false
    this.show(open)
    return true
  }

  windowOpen(tab, { url, disposition, features, postBody }) {
    if (url.startsWith('quantum://')) return { action: 'deny' }
    const blockAds = this.settings.get('blockPopups') && this.shields.up(tab.url)
    if (blockAds && (!tab.recentInput() || this.shields.blocks(url, tab.url, 'mainFrame'))) { tab.countBlocked(); return { action: 'deny' } }
    if (url && !/^(https?:|about:blank|blob:)/.test(url)) return { action: 'deny' }
    tab.lastInput = 0             // one click opens one window
    return {
      action: 'allow', outlivesOpener: true,
      createWindow: (options) => {
        options.webPreferences = { ...options.webPreferences, ...PAGE_PREFS, session: this.sessionFor(tab.private) }
        const t = this.newTab(url, { isPrivate: tab.private, background: disposition === 'background-tab', options, after: tab })
        if (!options.webContents) t.load(url)
        return t.wc
      },
    }
  }

  visited(tab) {
    if (tab.private || tab.isInternal) return
    clearTimeout(tab.visitTimer)
    tab.visitTimer = setTimeout(() => { if (tab.alive && !tab.isInternal && !tab.loading) this.history.add(tab.title, tab.url) }, 1200)
  }

  async loadFavicon(tab, urls) {
    const url = urls.find((u) => /^(https?|data):/.test(u))
    if (!url || tab.isInternal) return
    try {
      if (url.startsWith('data:image/')) tab.favicon = url.length < 60000 ? url : ''
      else {
        const r = await this.sessionFor(tab.private).fetch(url, { signal: AbortSignal.timeout(8000) })
        const type = (r.headers.get('content-type') || 'image/x-icon').split(';')[0]
        const buf = Buffer.from(await r.arrayBuffer())
        if (r.ok && /^image\//.test(type) && buf.length < 100000) tab.favicon = `data:${type};base64,${buf.toString('base64')}`
      }
      this.refresh()
    } catch { /* the page keeps the plain letter */ }
  }

  restoreTabs() {
    const saved = this.settings.get('restoreTabs') ? this.stateFile.get('tabs') || [] : []
    for (const s of saved.slice(0, 60)) { const t = new Tab(this, {}); t.defer(s.u, s.t); this.tabs.push(t) }
    if (this.startUrl) return void this.newTab(this.startUrl)
    // A fresh start lands on the Quantum home screen; saved tabs wait and load when opened.
    if (this.settings.get('startWithYouTube')) {
      const yt = this.tabs.findLast((t) => siteOf(t.host) === 'youtube.com')
      return void (yt ? this.show(yt) : this.newTab(YOUTUBE))
    }
    this.newTab(null)
  }

  saveState() {
    if (this.closing || this.win.isDestroyed()) return
    this.stateFile.set('bounds', { ...this.win.getNormalBounds(), maximized: this.win.isMaximized() })
    this.stateFile.set('tabs', this.tabs.filter((t) => !t.private && /^https?:/.test(t.url)).map((t) => ({ u: t.url, t: t.title })))
  }

  async quit() {
    clearInterval(this.listTimer)
    await this.downloads.shutdown()
    this.stats.flush(); this.history.flush(); this.bookmarks.flush()
    if (this.settings.get('clearOnExit')) await this.clearData()
    await this.normal.cookies.flushStore().catch(() => {})
  }

  async clearData() {
    this.history.clear()
    this.stateFile.set('tabs', [])
    await Promise.allSettled([this.normal.clearStorageData(), this.normal.clearCache(), this.normal.clearAuthCache(), this.hidden.clearStorageData(), this.hidden.clearCache()])
  }

  // ── Navigation ─────────────────────────────────────────────────────────────────────────────
  go(input, { newTab = false } = {}) {
    const url = toUrl(input, this.settings.get('searchEngine'))
    if (newTab || !this.current) this.newTab(url, { isPrivate: this.current?.private })
    else { this.current.load(url); this.current.wc.focus() }
  }
  focusAddress() { this.bar.focus(); this.ui('focus-address') }

  suggest(q) {
    const s = String(q || '').trim()
    if (!s) return []
    const out = [], seen = new Set()
    for (const [kind, store] of [['bookmark', this.bookmarks], ['history', this.history]]) {
      for (const i of store.search(s, 6)) if (!seen.has(i.u)) { seen.add(i.u); out.push({ kind, title: i.t, url: i.u }) }
    }
    return out.slice(0, 7)
  }

  zoom(dir) {
    const wc = this.current?.wc
    if (!wc) return
    const steps = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]
    const now = wc.getZoomFactor()
    const next = dir === 0 ? 1 : dir > 0 ? steps.find((z) => z > now + 0.01) : steps.findLast((z) => z < now - 0.01)
    if (next) { wc.setZoomFactor(next); this.toast(`Zoom ${Math.round(next * 100)}%`); this.refresh() }
  }

  pageFullscreen(tab, on) {
    if (on && tab !== this.current) return
    this.pageFull = on
    if (this.win.isFullScreen() !== on) this.win.setFullScreen(on)
    this.stack()
  }

  openFind() { this.finding = true; this.layout(); this.refresh(); this.bar.focus(); this.ui('find-open') }
  closeFind() { this.finding = false; this.current?.wc.stopFindInPage('clearSelection'); this.layout(); this.refresh(); this.current?.wc.focus() }
  find(text, { forward = true, next = false } = {}) {
    if (!text) { this.current?.wc.stopFindInPage('clearSelection'); return this.ui('find', { active: 0, total: 0 }) }
    this.current?.wc.findInPage(text, { forward, findNext: !next })
  }

  /** Keyboard shortcuts, the same in pages and in the toolbar. Returns true when the key was used. */
  shortcutKey(i) {
    if (i.type !== 'keyDown' || this.layerKind === 'lock') return false
    const ctrl = i.control || i.meta, k = i.key.toLowerCase(), t = this.current
    const run = (f) => { f(); return true }
    if (ctrl && !i.alt) {
      if (k === 'tab') return run(() => this.step(i.shift ? -1 : 1))
      if (i.shift) {
        if (k === 't') return run(() => this.reopen())
        if (k === 'n') return run(() => this.newTab(null, { isPrivate: true }))
        if (k === 'i') return run(() => t?.wc.toggleDevTools())
        if (k === 'delete') return run(() => this.action('clear-data'))
        if (k === 'r') return run(() => t?.wc.reloadIgnoringCache())
        if (k === 'a') return run(() => this.openLayer('tabs'))
        return k === '+' ? run(() => this.zoom(1)) : false
      }
      if (/^[1-9]$/.test(k)) return run(() => this.show(k === '9' ? this.tabs.at(-1) : this.tabs[+k - 1]))
      const map = {
        t: () => this.newTab(null, { isPrivate: false }), w: () => this.closeTab(t), l: () => this.focusAddress(), r: () => t?.wc.reload(), f: () => this.openFind(),
        h: () => this.openPage('quantum://history/'), j: () => this.openPage('quantum://downloads/'), d: () => this.action('bookmark'), p: () => this.print(),
        '=': () => this.zoom(1), '+': () => this.zoom(1), '-': () => this.zoom(-1), 0: () => this.zoom(0),
      }
      return map[k] ? run(map[k]) : false
    }
    if (i.alt && !ctrl) {
      if (k === 'arrowleft') return run(() => t?.wc.navigationHistory.goBack())
      if (k === 'arrowright') return run(() => t?.wc.navigationHistory.goForward())
      if (k === 'home') return run(() => this.goHome())
      if (k === 'd') return run(() => this.focusAddress())
      return false
    }
    if (k === 'f5') return run(() => t?.wc.reload())
    if (k === 'f11') return run(() => this.win.setFullScreen(!this.win.isFullScreen()))
    if (k === 'f12') return run(() => t?.wc.toggleDevTools())
    if (k === 'escape') {
      if (this.layerBox) return run(() => this.closeLayer())
      if (this.finding) return run(() => this.closeFind())
    }
    return false
  }

  print() { const wc = this.current?.wc; if (wc && !this.current.isInternal) wc.print({}, () => {}) }

  // ── Menu layer, questions, messages ────────────────────────────────────────────────────────
  /** Shows a panel. [box] is 'full', or the exact place for the list under the address bar. */
  openLayer(kind, data = {}, box = 'full') {
    if (this.layerKind === 'lock' && kind !== 'lock') return
    if (this.layerKind === 'ask' && kind !== 'ask') return            // an open question is answered first
    this.layerKind = kind
    this.layerBox = box
    this.send(this.layer.webContents, 'show', { kind, data, state: this.toolbarState(), settings: this.settings.forUi() })
    this.stack()
    if (box === 'full') this.layer.webContents.focus()
    this.ui('layer', kind)
  }
  closeLayer() {
    if (!this.layerBox || this.layerKind === 'lock') return
    if (this.layerKind === 'ask') { const d = this.dialogs.shift(); d?.resolve(null) }
    this.hideLayer()
    this.nextDialog()
  }
  hideLayer() {
    const typing = this.layerKind === 'suggest'
    this.layerKind = this.layerBox = null
    this.send(this.layer.webContents, 'show', { kind: 'none' })
    this.stack()
    this.ui('layer', null)
    if (!typing) this.current?.wc.focus()
  }

  /** Asks the person something; gives their answer, or null when they closed it. One question at a time. */
  ask(data) {
    return new Promise((resolve) => { this.dialogs.push({ id: crypto.randomUUID(), data, resolve }); if (this.layerKind !== 'ask') this.nextDialog() })
  }
  nextDialog() {
    if (!this.dialogs.length || this.layerKind === 'lock') return
    this.layerKind = null
    this.openLayer('ask', { id: this.dialogs[0].id, ...this.dialogs[0].data })
  }
  answer(id, value) {
    if (this.dialogs[0]?.id !== id) return
    const d = this.dialogs.shift()
    this.hideLayer()
    d.resolve(value)
    this.nextDialog()
  }

  toast(text, button) {
    this.noteButton = button || null
    this.send(this.note.webContents, 'note', { text, button: button?.label })
    clearTimeout(this.noteTimer)
    this.noteTimer = setTimeout(() => this.hideNote(), button ? 9000 : 4500)
  }
  hideNote() { if (this.closing) return; this.noteSize = null; this.stack() }

  lockPrivate() {
    if (!this.settings.get('lockPrivateTabs') || !this.settings.get('privatePin') || !this.tabs.some((t) => t.private)) return
    this.privateLocked = true
    if (this.current?.private) this.showLock()
    this.refresh()
  }
  showLock() { this.layerKind = null; this.openLayer('lock') ; this.ui('layer', 'lock') }
  unlock(pin) {
    if (Date.now() < (this.pinWait || 0)) return { ok: false, text: 'Too many tries. Wait a little' }
    if (!checkPin(pin, this.settings.get('privatePin'))) {
      this.pinTries = (this.pinTries || 0) + 1
      if (this.pinTries >= 5) { this.pinWait = Date.now() + 30000; this.pinTries = 0 }
      return { ok: false, text: 'That PIN is not right' }
    }
    this.pinTries = 0
    this.privateLocked = false
    this.hideLayer()
    this.refresh()
    this.nextDialog()
    return { ok: true }
  }

  // ── Downloads ──────────────────────────────────────────────────────────────────────────────
  async download(opts) {
    try {
      const item = this.downloads.add({ referrer: this.current?.isInternal ? '' : this.current?.url, private: this.current?.private, ask: this.settings.get('askBeforeDownload'), ...opts })
      this.downloadAdded(item)
      return item
    } catch (e) { this.toast(e.message); return null }
  }

  /** As in IDM, the file already comes in while the question is open, so no time is lost. */
  async downloadAdded(item) {
    this.downloadsSoon()
    if (!item.ask) return this.toast(`Downloading ${item.filename}`, { label: 'Show', call: 'open', arg: 'quantum://downloads/' })
    const a = await this.ask({ kind: 'download', item: item.id, filename: item.filename, dir: item.dir, size: item.size || item.sizeHint, url: item.url, category: item.category, later: !item.native })
    if (!this.downloads.get(item.id)) return
    item.ask = false
    if (!a || a.action === 'cancel') return this.downloads.remove(item.id, true)
    if (a.dontAsk) this.settings.set('askBeforeDownload', false)
    if (item.state !== 'completed' && (a.filename !== item.filename || a.dir !== item.dir)) this.downloads.rename(item.id, a.filename, a.dir !== item.dir ? a.dir : undefined)
    if (a.action === 'later') this.downloads.later(item.id)
  }

  downloadsSoon() {
    this.dlTimer ??= setTimeout(() => {
      this.dlTimer = null
      if (this.closing) return
      const s = this.downloads.summary()
      this.win.setProgressBar(s.active ? (s.progress < 0 ? 2 : Math.max(0.01, s.progress)) : -1)
      this.broadcast('downloads', s)
    }, 250)
  }

  downloadDone(item) {
    this.toast(`${item.filename} is ready`, { label: 'Open folder', call: 'download-folder', arg: item.id })
    if (!this.win.isFocused() && Notification.isSupported() && !item.private) {
      const n = new Notification({ title: 'Download ready', body: item.filename, icon: path.join(__dirname, '../ui/icon.png') })
      n.on('click', () => { this.win.show(); this.openPage('quantum://downloads/') })
      n.show()
    }
  }

  /** Notes direct video and audio files as the page plays them. */
  sniffMedia(d) {
    if (d.resourceType !== 'media' || !/^https?:/.test(d.url) || d.statusCode >= 400) return
    const tab = this.tabOf(d.webContentsId)
    if (!tab || refusesVideo(tab.url)) return
    const h = (n) => { const k = Object.keys(d.responseHeaders || {}).find((x) => x.toLowerCase() === n); return k ? String(d.responseHeaders[k][0]) : '' }
    const type = h('content-type')
    if (/mpegurl|dash\+xml|mp2t/i.test(type) || /\.(m3u8|mpd|ts|m4s)(\?|$)/i.test(d.url)) return
    const size = +(/\/(\d+)$/.exec(h('content-range'))?.[1] || h('content-length')) || 0
    if (size && size < 150 * 1024) return          // clicks and beeps
    if (!/^(video|audio)\//.test(type) && !/octet-stream/.test(type)) return
    tab.media.set(d.url, { url: d.url, kind: type.startsWith('audio') ? 'audio' : 'video', size, title: tab.title })
    this.mediaChanged(tab)
  }
  mediaChanged(tab) { if (tab === this.current) { this.pillFor(tab); this.refresh() } }
  pillFor(tab) {
    const on = tab.media.size && !tab.pillClosed && this.settings.get('showVideoButton')
    if (!on) { if (this.pillSize) { this.pillSize = null; this.stack() } return }
    const list = [...tab.media.values()]
    this.send(this.pill.webContents, 'pill', { count: list.length, kind: list.every((m) => m.kind === 'audio') ? 'audio' : 'video' })
  }

  async downloadVideo() {
    const tab = this.current
    if (!tab || tab.isInternal) return
    if (refusesVideo(tab.url)) return this.toast('This site\'s terms don\'t allow downloading its videos. Add to playlist keeps it one tap away')
    const found = await tab.wc.executeJavaScript(S.MEDIA_LINKS).catch(() => [])
    const all = new Map(tab.media)
    for (const m of Array.isArray(found) ? found : []) if (m?.url && !all.has(m.url)) all.set(m.url, { url: String(m.url), kind: m.kind, title: tab.title })
    const list = [...all.values()]
    if (!list.length) return this.toast('No video file on this page. Many sites send videos in small pieces that can\'t be saved')
    let pick = [list[0]]
    if (list.length > 1) {
      const ids = await this.ask({ kind: 'choose-media', title: 'Choose what to download', items: list.map((m) => ({ name: nameOf(m), size: m.size, kind: m.kind })) })
      if (!ids) return
      pick = ids.map((i) => list[i]).filter(Boolean)
    }
    for (const m of pick) await this.download({ url: m.url, referrer: tab.url, private: tab.private, filename: betterName(m, tab.title), ask: pick.length === 1 && this.settings.get('askBeforeDownload') })
  }

  // ── Playlists that play one after the other ────────────────────────────────────────────────
  play(name, index = 0) {
    const l = this.playlists.get(name)
    if (!l?.items.length) return
    this.stopQueue()
    const items = [...l.items]
    const tab = this.current && !this.current.private ? this.current : this.newTab(HOME)
    this.queue = { name, items, index: Math.max(0, Math.min(index, items.length - 1)), tab, since: Date.now() }
    this.playNow()
    this.queue.timer = setInterval(() => this.checkQueue(), 1500)
  }
  playNow() { const q = this.queue; q.since = Date.now(); q.tab.load(q.items[q.index].u); this.show(q.tab); this.toast(`${q.name}: ${q.index + 1} of ${q.items.length}`) }
  async checkQueue() {
    const q = this.queue
    if (!q || !q.tab.alive || Date.now() - q.since < 5000) return
    const ended = await q.tab.wc.executeJavaScript(S.VIDEO_ENDED).catch(() => false)
    if (ended && this.queue === q) this.playNext()
  }
  playNext() {
    const q = this.queue
    if (!q) return
    if (q.index + 1 >= q.items.length) { this.stopQueue(); return this.toast(`${q.name} is finished`) }
    q.index++
    this.playNow()
  }
  stopQueue() { clearInterval(this.queue?.timer); this.queue = null; this.refresh() }

  async addToPlaylist(title, url) {
    if (!/^https?:/.test(url)) return
    const names = this.playlists.all().map((l) => l.name)
    const name = await this.ask({ kind: 'playlist', title: 'Add to playlist', names, page: title })
    if (!name) return
    this.toast(this.playlists.add(name, title, url) ? `Added to ${name}` : `It is already in ${name}`)
    this.broadcast('changed', 'playlists')
  }

  // ── Right-click menu ───────────────────────────────────────────────────────────────────────
  contextMenu(tab, p) {
    const m = [], sep = () => { if (m.length && m.at(-1).type !== 'separator') m.push({ type: 'separator' }) }
    const wc = tab.wc, web = !tab.isInternal, link = /^https?:/.test(p.linkURL) ? p.linkURL : ''
    if (link) {
      m.push({ label: 'Open link in new tab', click: () => this.newTab(link, { isPrivate: tab.private, background: true, after: tab }) },
        { label: 'Open link in private tab', click: () => this.newTab(link, { isPrivate: true }) },
        { label: 'Copy link', click: () => clipboard.writeText(link) },
        { label: 'Add link to playlist', click: () => this.addToPlaylist(p.linkText || link, link) },
        { label: 'Download link', click: () => this.download({ url: link, referrer: tab.url, private: tab.private }) })
      sep()
    }
    if (p.mediaType === 'image' && /^https?:/.test(p.srcURL)) {
      m.push({ label: 'Save picture', click: () => this.download({ url: p.srcURL, referrer: tab.url, private: tab.private }) },
        { label: 'Copy picture', click: () => wc.copyImageAt(p.x, p.y) },
        { label: 'Open picture in new tab', click: () => this.newTab(p.srcURL, { isPrivate: tab.private, after: tab }) })
      sep()
    }
    if ((p.mediaType === 'video' || p.mediaType === 'audio') && web) { m.push({ label: `Download ${p.mediaType}`, click: () => this.downloadVideo() }); sep() }
    if (p.isEditable) {
      m.push({ role: 'undo', label: 'Undo' }, { role: 'cut', label: 'Cut' }, { role: 'copy', label: 'Copy' }, { role: 'paste', label: 'Paste' }, { role: 'selectAll', label: 'Select all' },
        { label: 'Type with your voice', click: () => this.voice() })
      sep()
    } else if (p.selectionText.trim()) {
      const q = p.selectionText.trim().replace(/\s+/g, ' ')
      m.push({ role: 'copy', label: 'Copy' }, { label: `Search for "${q.length > 28 ? q.slice(0, 28) + '…' : q}"`, click: () => this.newTab(queryUrl(this.settings.get('searchEngine'), q.slice(0, 500)), { isPrivate: tab.private, after: tab }) })
      sep()
    }
    if (web && !link && p.mediaType === 'none' && !p.isEditable) {
      const h = wc.navigationHistory
      m.push({ label: 'Back', enabled: h.canGoBack(), click: () => h.goBack() }, { label: 'Forward', enabled: h.canGoForward(), click: () => h.goForward() },
        { label: 'Reload', click: () => wc.reload() }, { type: 'separator' }, { label: 'Add page to playlist', click: () => this.addToPlaylist(tab.title, tab.url) },
        { label: 'Download video', click: () => this.downloadVideo() }, { label: 'Print…', click: () => this.print() })
      sep()
    }
    if (web) m.push({ label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) })
    if (m.at(-1)?.type === 'separator') m.pop()
    if (m.length) Menu.buildFromTemplate(m).popup({ window: this.win })
  }

  voice() {
    if (!openVoiceTyping()) this.toast('Press Windows key + H to type with your voice')
  }

  // ── Actions from the menu and the buttons ──────────────────────────────────────────────────
  async action(name, arg) {
    const tab = this.current, web = tab && !tab.isInternal
    switch (name) {
      case 'home': return this.goHome()
      case 'new-tab': return this.newTab(null)
      case 'private-tab': return this.newTab(null, { isPrivate: true })
      case 'history': case 'bookmarks': case 'playlists': case 'downloads': case 'settings': return this.openPage(`quantum://${name}/`)
      case 'download-video': return this.downloadVideo()
      case 'download-link': {
        const clip = String(await clipboard.readText()).trim()
        const r = await this.ask({ kind: 'links', title: 'Download from links', value: /^https?:\/\/\S+$/.test(clip) ? clip : '' })
        if (!r?.links?.length) return
        for (const url of r.links.slice(0, 200)) await this.download({ url, referrer: '', later: r.later, ask: false })
        return this.openPage('quantum://downloads/')
      }
      case 'bookmark':
        if (!web) return
        if (this.bookmarks.has(tab.url)) { this.bookmarks.remove(tab.url); this.toast('Bookmark removed') } else { this.bookmarks.add(tab.title, tab.url); this.toast('Bookmark saved') }
        this.broadcast('changed', 'bookmarks')
        return this.refresh()
      case 'add-playlist': return web && this.addToPlaylist(tab.title, tab.url)
      case 'find': return web && this.openFind()
      case 'print': return this.print()
      case 'reader': {
        if (!web) return
        if (tab.reader) { tab.reader = false; return tab.wc.reload() }
        const ok = await tab.wc.executeJavaScript(S.READER).catch(() => false)
        if (!ok) return this.toast('This page has no article to show in the reader')
        tab.reader = true
        if (tab.nightKey) await tab.night(false)
        await tab.wc.insertCSS(S.READER_CSS)
        return this.refresh()
      }
      case 'night': {
        const on = !this.settings.get('nightMode')
        this.settings.set('nightMode', on)
        this.tabs.forEach((t) => t.night(on))
        return this.toast(on ? 'Night mode on for every page' : 'Night mode off')
      }
      case 'ai-summary': return this.askAi('Summarize this page.')
      case 'ai-tamil': return this.askAi('Summarize this page in Tamil (தமிழ்). Use short, simple bullet points.')
      case 'ai-translate': return this.askAi('Translate the main content of this page into natural, simple Tamil (தமிழ்). Keep names, numbers and links as they are. Skip menus, ads and footers.')
      case 'ai-ask': {
        const q = await this.ask({ kind: 'text', title: 'Ask about this page', placeholder: 'Your question, in English or Tamil', yes: 'Ask' })
        return q && this.askAi(q)
      }
      case 'copy-link': if (web) { clipboard.writeText(tab.url); this.toast('Link copied') } return
      case 'reload': return tab?.wc.reload()
      case 'queue-next': return this.playNext()
      case 'queue-stop': return this.stopQueue()
      case 'reopen': return this.reopen()
      case 'fullscreen': return this.win.setFullScreen(!this.win.isFullScreen())
      case 'shortcuts': return this.openLayer('shortcuts')
      case 'clear-data': {
        const ok = await this.ask({ kind: 'confirm', title: 'Clear browsing data?', text: 'This deletes history, cookies, site data and cache, and signs you out of sites. Bookmarks, playlists and downloaded files stay.', yes: 'Clear', no: 'Cancel', danger: true })
        if (ok) { await this.clearData(); this.broadcast('changed', 'history'); this.toast('Browsing data cleared') }
      }
    }
  }

  async askAi(question) {
    const tab = this.current
    if (!tab || tab.isInternal) return
    const key = this.readKey()
    if (!key) {
      const ok = await this.ask({ kind: 'confirm', title: 'Quantum AI needs your key', text: 'Add your own Anthropic API key in Settings. Page text is sent to Anthropic only when you ask something.', yes: 'Open Settings', no: 'Not now' })
      return ok && this.openPage('quantum://settings/')
    }
    const text = await tab.wc.executeJavaScript(S.PAGE_TEXT).catch(() => '')
    const id = (this.aiId = crypto.randomUUID())
    this.openLayer('ai', { id, question, title: tab.title, busy: true })
    try {
      const answer = await require('./ai').ask({ fetch: (u, o) => net.fetch(u, o), key, pageText: String(text), question })
      if (this.aiId === id && this.layerKind === 'ai') this.openLayer('ai', { id, question, title: tab.title, answer })
    } catch (e) { if (this.aiId === id && this.layerKind === 'ai') this.openLayer('ai', { id, question, title: tab.title, error: e.message }) }
  }
  readKey() {
    const v = this.settings.get('aiKey')
    if (!v) return ''
    try { return require('electron').safeStorage.decryptString(Buffer.from(v, 'base64')) } catch { return '' }
  }
  saveKey(k) {
    const { safeStorage } = require('electron')
    const key = String(k || '').trim()
    if (!key) { this.settings.set('aiKey', ''); return true }
    if (!safeStorage.isEncryptionAvailable()) return false
    this.settings.set('aiKey', safeStorage.encryptString(key).toString('base64'))
    return true
  }

  async chooseFolder(current) {
    const r = await dialog.showOpenDialog(this.win, { defaultPath: current || this.downloads.baseDir, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  }

  openFile(item) {
    if (item?.state !== 'completed' || !fs.existsSync(item.path)) return this.toast('The file is not in its folder any more')
    const go = () => shell.openPath(item.path).then((e) => { if (e) this.toast(e) })
    const ext = path.extname(item.path).slice(1).toLowerCase()
    if (!CATEGORIES.Programs.includes(ext) && !/^(scr|com|vbs|js|jse|wsf|hta|lnk|reg|pif|cpl|msc|chm|iso|img|vhd)$/.test(ext)) return go()
    this.ask({ kind: 'confirm', title: `Run ${item.filename}?`, text: `It came from ${hostOf(item.url) || 'the web'}. A program can change anything on this computer, so run it only if you trust the site.`, yes: 'Run', no: 'Cancel', danger: true }).then((ok) => ok && go())
  }

  async login(host, realm) { return this.ask({ kind: 'login', title: `Sign in to ${host}`, realm }) }
}

function nameOf(m) { try { const n = decodeURIComponent(new URL(m.url).pathname.split('/').pop()); return n || m.title } catch { return m.title || m.url } }

/** A page's own file name says little when it is "videoplayback" or an id; the page title is better then. */
function betterName(m, title) {
  const n = nameOf(m), dot = n.lastIndexOf('.'), stem = dot > 0 ? n.slice(0, dot) : n
  const poor = stem.length < 4 || /^[\da-f-]{12,}$/i.test(stem) || /^(video|index|play|file|media|master|source)\w{0,3}$/i.test(stem)
  return poor && title ? title.slice(0, 120) + (dot > 0 ? n.slice(dot) : '') : undefined
}

/** Windows then treats the file as one from the internet, so SmartScreen and Office protect the person. */
async function markDownloaded(file) {
  if (process.platform === 'win32') await fs.promises.writeFile(file + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n')
}

function hashPin(pin, salt = crypto.randomBytes(16)) { return salt.toString('hex') + ':' + crypto.scryptSync(String(pin), salt, 32).toString('hex') }
function checkPin(pin, saved) {
  const [salt, hash] = String(saved).split(':')
  return !!hash && crypto.timingSafeEqual(Buffer.from(hash, 'hex'), crypto.scryptSync(String(pin), Buffer.from(salt, 'hex'), 32))
}

module.exports = { Browser, hashPin, checkPin }
