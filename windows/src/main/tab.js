'use strict'
const { WebContentsView } = require('electron')
const path = require('path')
const { HOME } = require('./search')
const { hostOf, siteOf } = require('./shields')
const S = require('./shields/scripts')

let nextId = 1
const PAGE_PREFS = {
  preload: path.join(__dirname, '../preload/page.js'), sandbox: true, contextIsolation: true, nodeIntegration: false,
  webSecurity: true, plugins: true, spellcheck: false, autoplayPolicy: 'no-user-gesture-required', navigateOnDragDrop: false, safeDialogs: true,
}
const NAMES = { home: 'Home', history: 'History', bookmarks: 'Bookmarks', playlists: 'Playlists', downloads: 'Downloads', settings: 'Settings' }

/** One tab: a page view plus what the toolbar shows about it. */
class Tab {
  constructor(browser, { isPrivate = false, options } = {}) {
    this.browser = browser
    this.id = nextId++
    this.private = isPrivate
    this.title = isPrivate ? 'Private tab' : 'Home'
    this.url = HOME
    this.favicon = ''
    this.loading = false
    this.blocked = 0
    this.media = new Map()      // address -> { url, kind, size, name }
    this.lastInput = 0
    this.thumb = ''
    // A window opened by a page arrives with its own web contents; it keeps the link to the page that opened it.
    this.view = new WebContentsView(options ?? { webPreferences: { ...PAGE_PREFS, session: browser.sessionFor(isPrivate) } })
    this.view.setBackgroundColor('#0e0b22')
    this.wc = this.view.webContents
    this.wire()
  }

  get isInternal() { return this.url.startsWith('quantum://') }
  get isHome() { return this.url.startsWith(HOME) }
  get host() { return hostOf(this.url) }

  info() {
    return {
      id: this.id, title: this.title, url: this.isHome ? '' : this.url, favicon: this.favicon, loading: this.loading, private: this.private,
      internal: this.isInternal, blocked: this.blocked, audible: this.alive && this.wc.isCurrentlyAudible(), muted: this.alive && this.wc.isAudioMuted(),
      canBack: this.alive && this.wc.navigationHistory.canGoBack(), canForward: this.alive && this.wc.navigationHistory.canGoForward(),
      shields: this.isInternal || this.browser.shields.up(this.url), media: this.media.size, reader: !!this.reader, zoom: this.alive ? Math.round(this.wc.getZoomFactor() * 100) : 100,
    }
  }
  get alive() { return !this.wc.isDestroyed() }

  load(url) {
    this.deferred = null
    this.wc.loadURL(url).catch(() => {})   // failures arrive in did-fail-load
  }

  /** A tab restored at start keeps its address and loads when it is first shown, so the app opens fast. */
  defer(url, title) { Object.assign(this, { deferred: url, url, title: title || siteOf(hostOf(url)) }) }
  wake() { if (this.deferred) this.load(this.deferred) }

  recentInput(ms = 1200) { return Date.now() - this.lastInput < ms }

  wire() {
    const { wc, browser } = this
    const changed = () => browser.tabChanged(this)

    wc.setWebRTCIPHandlingPolicy(browser.settings.get('blockWebRtcLeak') ? 'default_public_interface_only' : 'default')
    wc.on('input-event', (_e, i) => { if (/^(mouseDown|rawKeyDown|keyDown|touchStart|gestureTap)$/.test(i.type)) this.lastInput = Date.now() })
    wc.on('before-input-event', (e, input) => { if (browser.shortcutKey(input)) e.preventDefault() })

    wc.on('page-title-updated', (_e, title) => { if (!this.isInternal && title) { this.title = title; changed() } })
    wc.on('page-favicon-updated', (_e, urls) => browser.loadFavicon(this, urls))
    wc.on('did-start-loading', () => { this.loading = true; changed() })
    wc.on('did-stop-loading', () => { this.loading = false; changed() })
    wc.on('audio-state-changed', changed)

    wc.on('did-start-navigation', (d) => {
      if (!d.isMainFrame || d.isSameDocument) return
      Object.assign(this, { blocked: 0, reader: false, nightKey: null, pillClosed: false })
      this.media.clear()
      browser.mediaChanged(this)
    })
    const arrived = (url) => {
      // Pages that set no colour of their own expect white paper behind black text.
      this.view.setBackgroundColor(url.startsWith('quantum://') ? '#0e0b22' : '#ffffff')
      if (url.startsWith('quantum://error/')) {
        const q = new URL(url).searchParams
        this.url = q.get('u') || HOME
        this.title = 'Page not opened'
        changed()
        return
      }
      const site = siteOf(hostOf(url)) !== siteOf(hostOf(this.url))
      this.url = url
      if (site) this.favicon = ''
      if (this.isInternal) this.title = this.private && this.isHome ? 'Private tab' : NAMES[new URL(url).hostname] || 'Quantum'
      changed()
      browser.visited(this)
    }
    wc.on('did-navigate', (_e, url) => {
      this.coming = null
      arrived(url)
      if (browser.settings.get('nightMode')) this.night(true)
    })
    wc.on('did-navigate-in-page', (_e, url, main) => { if (main) arrived(url) })
    wc.on('did-finish-load', () => browser.visited(this))

    wc.on('did-fail-load', (_e, code, desc, url, main) => {
      if (!main || code === -3 || url.startsWith('quantum://error/')) return
      if (browser.httpsFailed(this, url)) return
      const q = new URLSearchParams({ u: url, c: String(code), d: desc })
      this.load('quantum://error/?' + q)
    })
    wc.on('render-process-gone', (_e, d) => {
      if (d.reason === 'clean-exit' || !this.alive) return
      this.load('quantum://error/?' + new URLSearchParams({ u: this.url, c: 'crash', d: d.reason }))
    })
    wc.on('unresponsive', () => browser.toast('This page isn\'t answering. You can reload it or close the tab'))
    wc.on('will-prevent-unload', (e) => e.preventDefault())

    // Web pages can't open Quantum's own screens, and a page that sends you to an ad site by itself stays where it is.
    wc.on('will-frame-navigate', (e) => {
      const from = wc.getURL()
      if (e.url.startsWith('quantum://') && !(e.isMainFrame && from.startsWith('quantum://'))) { e.preventDefault(); return }
      if (!/^(https?|quantum|about|blob|data):/.test(e.url)) return   // other apps: asked about in the permission handler
      if (!e.isMainFrame) return
      if (from.startsWith(HOME) && browser.openFromHome(this, e.url)) { e.preventDefault(); return }
      if (!this.recentInput() && browser.shields.blocks(e.url, from, 'mainFrame')) { e.preventDefault(); this.countBlocked() }
    })
    wc.setWindowOpenHandler((d) => browser.windowOpen(this, d))

    wc.on('context-menu', (_e, p) => browser.contextMenu(this, p))
    wc.on('found-in-page', (_e, r) => browser.ui('find', { active: r.activeMatchOrdinal, total: r.matches }))
    wc.on('enter-html-full-screen', () => browser.pageFullscreen(this, true))
    wc.on('leave-html-full-screen', () => browser.pageFullscreen(this, false))
    wc.on('zoom-changed', (_e, dir) => browser.zoom(dir === 'in' ? 1 : -1))
    wc.on('destroyed', () => browser.tabGone(this))
  }

  countBlocked() { this.blocked++; this.browser.stats.addBlocked(); this.browser.blockedSoon(this) }

  async night(on) {
    if (this.isInternal || !this.alive) return
    const old = this.nightKey
    this.nightKey = null
    if (old) await this.wc.removeInsertedCSS(old).catch(() => {})
    if (on) this.nightKey = await this.wc.insertCSS(S.NIGHT_CSS, { cssOrigin: 'user' }).catch(() => null)
  }

  async takeThumb() {
    if (this.private || this.deferred || !this.alive) return
    try {
      const img = await this.wc.capturePage()
      if (!img.isEmpty()) this.thumb = 'data:image/jpeg;base64,' + img.resize({ width: 420, quality: 'good' }).toJPEG(72).toString('base64')
    } catch { /* the tab closed meanwhile */ }
  }

  close() { if (this.alive) this.wc.close() }
}

module.exports = { Tab, PAGE_PREFS }
