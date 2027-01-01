'use strict'
const { app, shell, clipboard } = require('electron')
const { ENGINES, SHORTCUTS } = require('./search')
const { hashPin, checkPin } = require('./browser')
const { siteOf, hostOf } = require('./shields')

const str = (v, max = 4000) => String(v ?? '').slice(0, max)

/** What Quantum's screens can ask the app to do. [pages] is for every screen, [ui] only for the toolbar and menu. */
function createApi(b) {
  const dl = b.downloads
  const setting = (key, value) => {
    const ok = b.settings.edit(str(key, 60), value)
    if (!ok) return false
    if (key === 'speedLimitKB') dl.applySettings()
    if (key === 'blockWebRtcLeak') b.tabs.forEach((t) => t.alive && t.wc.setWebRTCIPHandlingPolicy(value ? 'default_public_interface_only' : 'default'))
    if (key === 'nightMode') b.tabs.forEach((t) => t.night(value))
    b.refresh()
    return true
  }
  const openUrl = (tab, url, newTab) => {
    if (!/^(https?|quantum):\/\//.test(str(url))) return
    if (newTab || !tab) b.newTab(url, { background: !!newTab, after: tab, isPrivate: tab?.private })
    else tab.load(url)
  }

  const pages = {
    // Home
    'home': (tab) => ({
      private: !!tab?.private, engine: ENGINES[b.settings.get('searchEngine')].label,
      stats: { blocked: b.stats.blocked, bytes: b.stats.bytesSaved, seconds: b.stats.secondsSaved, https: b.stats.httpsUpgrades, rules: b.shields.rules },
      bookmarks: b.bookmarks.all().slice(0, 12), recent: tab?.private ? [] : b.history.all().slice(0, 6),
      playlists: b.playlists.all().map((l) => ({ name: l.name, count: l.items.length })).slice(0, 6), downloads: dl.summary(),
    }),
    'search': (tab, q, newTab) => { b.show(tab || b.current); b.go(str(q), { newTab }) },
    'open': (tab, url, newTab) => openUrl(tab, url, newTab),
    'go-page': (_t, name) => { b.action(str(name, 30)) },
    'voice': () => b.voice(),
    'shortcuts': () => Object.entries(SHORTCUTS).map(([k, v]) => [k, v[0]]),

    // History, bookmarks, playlists
    'history': (_t, q, limit = 300) => (str(q).trim() ? b.history.search(str(q), 500) : b.history.all().slice(0, Math.min(5000, limit | 0))),
    'history-remove': (_t, url) => b.history.remove(str(url)),
    'history-clear': async () => { if (await b.ask({ kind: 'confirm', title: 'Delete all history?', text: 'Sites stay signed in. Only the list of visited pages is deleted.', yes: 'Delete', no: 'Cancel', danger: true })) b.history.clear() },
    'bookmarks': (_t, q) => (str(q).trim() ? b.bookmarks.search(str(q), 500) : b.bookmarks.all()),
    'bookmark-remove': (_t, url) => { b.bookmarks.remove(str(url)); b.refresh() },
    'playlists': () => b.playlists.all(),
    'playlist-create': async () => { const n = await b.ask({ kind: 'text', title: 'New playlist', placeholder: 'Name, like Tamil songs', yes: 'Create' }); return n ? b.playlists.create(n)?.name : null },
    'playlist-delete': async (_t, name) => { if (await b.ask({ kind: 'confirm', title: `Delete ${str(name, 80)}?`, text: 'The videos stay on their sites. Only the list is deleted.', yes: 'Delete', no: 'Cancel', danger: true })) b.playlists.delete(str(name)) },
    'playlist-remove': (_t, name, url) => b.playlists.removeItem(str(name), str(url)),
    'playlist-move': (_t, name, url, dir) => b.playlists.moveItem(str(name), str(url), dir < 0 ? -1 : 1),
    'playlist-play': (_t, name, index) => b.play(str(name), index | 0),
    'playlist-add': async (_t, title, url) => { await b.addToPlaylist(str(title), str(url)) },
    'copy': (_t, text) => clipboard.writeText(str(text)),

    // Downloads
    'downloads': () => ({ items: dl.list(true), summary: dl.summary(), settings: b.settings.forUi(), folder: b.settings.get('downloadFolder') || dl.baseDir }),
    'downloads-live': () => ({ items: dl.list(), summary: dl.summary() }),
    'download-links': async () => { await b.action('download-link') },
    'download-pause': (_t, id) => dl.pause(str(id)),
    'download-resume': (_t, id) => dl.resume(str(id)),
    'download-later': (_t, id) => dl.later(str(id)),
    'download-move': (_t, id, dir) => dl.move(str(id), dir < 0 ? -1 : 1),
    'download-pause-all': () => dl.pauseAll(),
    'download-resume-all': () => dl.resumeAll(),
    'download-clear': () => dl.clearCompleted(),
    'download-open': (_t, id) => b.openFile(dl.get(str(id))),
    'download-folder': (_t, id) => { const i = dl.get(str(id)); if (i?.path) shell.showItemInFolder(i.path) },
    'download-copy': (_t, id) => { const i = dl.get(str(id)); if (i) { clipboard.writeText(i.url); b.toast('Link copied') } },
    'download-new-link': async (_t, id) => {
      const u = await b.ask({ kind: 'text', title: 'New link for this file', text: 'Use this when a site\'s link has expired. Copy a fresh link for the same file; what you already have is kept.', placeholder: 'https://', yes: 'Continue' })
      if (u) try { dl.setUrl(str(id), u) } catch (e) { b.toast(e.message) }
    },
    'download-again': (_t, id) => { const i = dl.get(str(id)); if (i) { const { url, referrer } = i; dl.remove(i.id); b.download({ url, referrer, ask: false }) } },
    'download-remove': async (_t, id) => {
      const i = dl.get(str(id))
      if (!i) return
      if (i.state !== 'completed') {
        if (i.received > 1024 * 1024 && !await b.ask({ kind: 'confirm', title: `Remove ${i.filename}?`, text: 'The part that came in so far is deleted.', yes: 'Remove', no: 'Cancel', danger: true })) return
        return dl.remove(i.id)
      }
      const r = await b.ask({ kind: 'choice', title: `Remove ${i.filename}?`, text: 'Take it off the list, or delete the file as well.', options: [{ id: 'list', label: 'Off the list' }, { id: 'file', label: 'Delete the file', danger: true }] })
      if (r === 'list') dl.remove(i.id)
      if (r === 'file') { const p = i.path; await dl.remove(i.id); await shell.trashItem(p).catch(() => b.toast('The file could not be deleted')) }
    },

    // Settings
    'settings': () => ({
      values: b.settings.forUi(), engines: Object.entries(ENGINES).map(([id, e]) => ({ id, label: e.label })), rules: b.shields.rules, listsUpdated: b.settings.get('listsUpdated'),
      folder: b.settings.get('downloadFolder') || dl.baseDir, version: app.getVersion(), chromium: process.versions.chrome, vpn: b.vpn.state,
    }),
    'set': (_t, key, value) => setting(key, value),
    'choose-folder': async () => { const d = await b.chooseFolder(b.settings.get('downloadFolder')); if (d) b.settings.set('downloadFolder', d); return d },
    'set-key': (_t, k) => b.saveKey(str(k, 300)),
    'set-pin': async () => {
      const old = b.settings.get('privatePin')
      if (old) {
        const now = await b.ask({ kind: 'text', title: 'Your PIN now', secret: true, yes: 'Next' })
        if (now == null) return b.settings.forUi()
        if (!checkPin(now, old)) { b.toast('That PIN is not right'); return b.settings.forUi() }
      }
      const pin = await b.ask({ kind: 'text', title: 'New PIN for private tabs', text: 'At least 4 characters. If you forget it, close the private tabs and they are gone.', secret: true, yes: 'Save' })
      if (pin && pin.length >= 4) { b.settings.set('privatePin', hashPin(pin)); b.settings.set('lockPrivateTabs', true); b.toast('PIN saved') } else if (pin) b.toast('The PIN needs at least 4 characters')
      return b.settings.forUi()
    },
    'update-lists': async () => { const text = await b.shields.update(); b.broadcast('lists', b.shields.rules); return text },
    'clear-data': async () => { await b.action('clear-data') },
    'default-browser': () => shell.openExternal('ms-settings:defaultapps'),
    'vpn': () => b.vpn.check(),
    'vpn-settings': () => shell.openExternal('ms-settings:network-vpn'),
  }

  const ui = {
    'state': () => b.toolbarState(),
    'go': (_t, text, opts) => { if (b.layerKind === 'suggest') b.hideLayer(); b.go(str(text), { newTab: !!opts?.newTab }) },
    'tab': (_t, what, id) => {
      const t = b.tabs.find((x) => x.id === id)
      if (what === 'show') b.show(t)
      if (what === 'close') b.closeTab(t)
      if (what === 'mute' && t) { t.wc.setAudioMuted(!t.wc.isAudioMuted()); b.refresh() }
      if (what === 'close-others') [...b.tabs].filter((x) => x !== t && x.private === t?.private).forEach((x) => b.closeTab(x))
    },
    'tab-move': (_t, id, to) => { const i = b.tabs.findIndex((t) => t.id === id); if (i >= 0) { b.tabs.splice(Math.max(0, Math.min(b.tabs.length - 1, to | 0)), 0, b.tabs.splice(i, 1)[0]); b.refresh() } },
    'back': () => b.current?.wc.navigationHistory.goBack(),
    'forward': () => b.current?.wc.navigationHistory.goForward(),
    'reload': () => (b.current?.loading ? b.current.wc.stop() : b.current?.wc.reload()),
    'action': async (_t, name, arg) => { b.closeLayer(); await b.action(str(name, 40), arg) },
    'panel': async (_t, kind) => {
      if (b.layerKind === kind) return b.closeLayer()
      const t = b.current
      if (kind === 'menu') return b.openLayer('menu', { page: !!t && !t.isInternal, title: t?.title, host: t?.host, reader: !!t?.reader })
      if (kind === 'tabs') { await t?.takeThumb(); return b.openLayer('tabs', { thumbs: Object.fromEntries(b.tabs.map((x) => [x.id, x.thumb])) }) }
      if (kind === 'shields') {
        const site = t && !t.isInternal ? siteOf(t.host) : ''
        return b.openLayer('shields', { site, up: !site || b.shields.up(t.url), noScript: !!b.settings.get('sitesNoScript')[site], blocked: t?.blocked || 0, rules: b.shields.rules })
      }
      if (kind === 'site') return b.openLayer('site', { host: t?.host, secure: !!t?.url.startsWith('https://'), internal: !!t?.isInternal })
      if (kind === 'vpn') { b.openLayer('vpn'); return b.vpn.check() }
    },
    'close-layer': () => b.closeLayer(),
    'answer': (_t, id, value) => b.answer(id, value),
    'unlock': (_t, pin) => b.unlock(str(pin, 100)),
    'forget-private': () => { b.privateLocked = false; b.hideLayer(); b.tabs.filter((t) => t.private).forEach((t) => b.closeTab(t)) },
    'suggest': (_t, text, box) => {
      const items = b.suggest(text)
      if (!items.length || !box) { if (b.layerKind === 'suggest') b.hideLayer(); return [] }
      if (b.layerKind && b.layerKind !== 'suggest') return []
      b.openLayer('suggest', { items }, { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: 14 + items.length * 48 })
      return items
    },
    'suggest-mark': (_t, index) => { if (b.layerKind === 'suggest') b.send(b.layer.webContents, 'mark', index | 0) },
    'suggest-close': () => { if (b.layerKind === 'suggest') b.hideLayer() },
    'site-scripts': (_t, block) => {
      const t = b.current, site = t && siteOf(hostOf(t.url))
      if (!site) return
      const list = { ...b.settings.get('sitesNoScript') }
      if (block) list[site] = 1; else delete list[site]
      b.settings.set('sitesNoScript', list)
      t.wc.reload()
    },
    'site-shields': (_t, up) => {
      const t = b.current, site = t && siteOf(hostOf(t.url))
      if (!site) return
      const down = { ...b.settings.get('sitesDown') }
      if (up) delete down[site]; else down[site] = 1
      b.settings.set('sitesDown', down)
      t.wc.reload()
    },
    'find': (_t, text, opts) => b.find(str(text, 500), { forward: opts?.forward !== false, next: !!opts?.next }),
    'find-close': () => b.closeFind(),
    'pill': (_t, what) => { if (what === 'close') { if (b.current) { b.current.pillClosed = true; b.pillFor(b.current) } } else b.downloadVideo() },
    'pill-size': (_t, w, h) => { b.pillSize = [Math.min(600, w | 0), Math.min(200, h | 0)]; b.stack() },
    'note-size': (_t, w, h) => { b.noteSize = [Math.min(900, w | 0), Math.min(300, h | 0)]; b.stack() },
    'note-button': () => { const n = b.noteButton; b.hideNote(); if (n?.call === 'open') b.openPage(n.arg); if (n?.call === 'download-folder') pages['download-folder'](null, n.arg) },
    'folder': (_t, current) => b.chooseFolder(str(current, 1000)),
    'download-state': (_t, id) => dl.list().find((i) => i.id === id) || null,
  }
  return { pages, ui }
}

module.exports = { createApi }
