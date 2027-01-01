'use strict'
const q = window.quantum, root = $('#root')
let state = {}, settings = {}, shown = null
const close = () => q.call('close-layer')
const act = (name) => () => q.call('action', name)
const dim = () => h('div.dim', { onmousedown: close })
const sw = (on, change, label) => { const b = h('button.switch', { role: 'switch', 'aria-checked': String(!!on), 'aria-label': label, onclick: () => { const v = b.getAttribute('aria-checked') !== 'true'; b.setAttribute('aria-checked', String(v)); change(v) } }); return b }
const setRow = (t, s, on, change) => h('div.set', null, h('div.grow', null, h('div', null, t), s && h('div.s', null, s)), sw(on, change, t))

const VIEWS = {
  none: () => null,

  menu(d) {
    const main = [['home', 'Home', 'home'], ['plus', 'New tab', 'new-tab'], ['mask', 'Private tab', 'private-tab'], ['clock', 'History', 'history'], ['music', 'Playlists', 'playlists'], ['video', 'Download video', 'download-video', !d.page]]
    const more = [
      ['star', state.bookmarked ? 'Remove bookmark' : 'Bookmark this page', 'bookmark', 'Ctrl+D', !d.page], ['bookmark', 'Bookmarks', 'bookmarks'], ['plus', 'Add page to playlist', 'add-playlist', '', !d.page],
      ['download', 'Downloads', 'downloads', 'Ctrl+J'], ['link', 'Download from links', 'download-link'], null,
      ['search', 'Find in page', 'find', 'Ctrl+F', !d.page], ['book', d.reader ? 'Leave the reader' : 'Reader', 'reader', '', !d.page], ['moon', settings.nightMode ? 'Night mode off' : 'Night mode on', 'night'],
      ['print', 'Print', 'print', 'Ctrl+P', !d.page], ['copy', 'Copy page link', 'copy-link', '', !d.page], null,
      ['spark', 'AI summary', 'ai-summary', '', !d.page], ['spark', 'AI summary in Tamil', 'ai-tamil', '', !d.page], ['translate', 'Translate to Tamil', 'ai-translate', '', !d.page], ['chat', 'Ask AI about this page', 'ai-ask', '', !d.page], null,
      ['refresh', 'Open closed tab again', 'reopen', 'Ctrl+Shift+T'], ['expand', 'Full screen', 'fullscreen', 'F11'], ['keyboard', 'Shortcuts and search words', 'shortcuts'], ['broom', 'Clear browsing data', 'clear-data', 'Ctrl+Shift+Del'], ['gear', 'Settings', 'settings'],
    ]
    const list = h('div.list', null, more.map((m) => (m ? h('button', { disabled: !!m[4], onclick: act(m[2]) }, icon(m[0], 18), m[1], m[3] && h('kbd', null, m[3])) : h('div.gap'))))
    // The six used most come first, as on the phone; everything else is one press away under More.
    const moreBtn = h('button', { onclick: () => { moreBtn.parentElement.replaceWith(list) } }, icon('more', 18), 'More')
    const play = state.queue && h('div.list', { style: 'margin:0 0 10px;border:0;padding:0' }, h('button', { onclick: act('queue-next') }, icon('next', 18), `Next in ${state.queue.name}`, h('kbd', null, `${state.queue.index + 1} of ${state.queue.count}`)), h('button', { onclick: act('queue-stop') }, icon('stop', 18), 'Stop the playlist'))
    return [h('div', { style: 'position:fixed;inset:0', onmousedown: close }), h('div.sheet.menu', null,
      d.page && h('div.who', null, h('div.cut', { style: 'font-weight:650' }, d.title), h('div.muted.cut', { style: 'font-size:12.5px' }, d.host)), play,
      h('div.six', null, main.map(([i, t, a, off]) => h('button', { disabled: !!off, onclick: act(a) }, h('span.r', null, icon(i, 23)), t))), h('div.list', null, moreBtn))]
  },

  tabs(d) {
    const cards = state.tabs.map((t) => {
      const locked = t.private && state.locked, pic = !t.private && d.thumbs[t.id]
      const c = h('div.cardt', { class: [t.id === state.current && 'on', t.private && 'priv'].filter(Boolean).join(' '), tabindex: '0', role: 'button', onclick: () => { close(); q.call('tab', 'show', t.id) }, onkeydown: (e) => { if (e.key === 'Enter') c.click() } },
        h('div.pic', null, pic ? null : locked ? icon('lock', 40) : t.private ? icon('mask', 44) : t.internal ? icon('home', 40) : letter(t.title, t.url, 62)),
        h('div.n', null, t.favicon && !locked ? h('img', { src: t.favicon, alt: '' }) : null, h('span.grow.cut', null, locked ? 'Private tab' : t.title)),
        h('button.x', { title: 'Close tab', onclick: (e) => { e.stopPropagation(); c.remove(); state.tabs = state.tabs.filter((x) => x.id !== t.id); q.call('tab', 'close', t.id) } }, icon('close', 15)))
      if (pic) c.firstChild.style.backgroundImage = `url("${pic}")`
      return c
    })
    return h('div.tabsview', { onmousedown: (e) => { if (e.target.classList.contains('tabsview')) close() } },
      h('div.top', null, h('h3', null, state.tabs.length === 1 ? '1 tab' : `${state.tabs.length} tabs`), h('button.btn.main', { onclick: act('new-tab') }, icon('plus', 17), 'New tab'), h('button.btn', { onclick: act('private-tab') }, icon('mask', 17), 'Private tab'), h('button.ib', { title: 'Close', onclick: close }, icon('close'))),
      h('div.cards', null, cards))
  },

  shields(d) {
    const s = settings, set = (k) => (v) => q.call('set', k, v)
    return [h('div', { style: 'position:fixed;inset:0', onmousedown: close }), h('div.sheet.panel', { style: 'right:120px' },
      h('div.big', null, h('div.o', { class: d.up ? 'on' : '' }, icon('shield', 27)), h('div', null, h('h3', { style: 'margin:0' }, d.site || 'Shields'), h('div.muted', null, d.site ? `${d.blocked} ads and trackers blocked on this page` : `${Number(d.rules).toLocaleString('en')} filter rules on`))),
      d.site && setRow('Shields for this site', d.up ? 'Ads and trackers are blocked' : 'Off. The site may track you', d.up, (v) => q.call('site-shields', v)),
      d.site && setRow('Block scripts on this site', 'Strongest, but pages may stop working', d.noScript, (v) => q.call('site-scripts', v)),
      h('div', { style: 'margin:16px 0 4px;font-weight:650;color:#cfcaf7' }, 'For every site'),
      setRow('Upgrade to HTTPS', null, s.httpsUpgrade, set('httpsUpgrade')), setRow('Hide from fingerprinting', null, s.fingerprintProtection, set('fingerprintProtection')),
      setRow('Block cross-site cookies', null, s.blockThirdPartyCookies, set('blockThirdPartyCookies')), setRow('Hide cookie banners', null, s.hideCookieBanners, set('hideCookieBanners')), setRow('Block pop-ups', null, s.blockPopups, set('blockPopups')))]
  },

  site(d) {
    return [h('div', { style: 'position:fixed;inset:0', onmousedown: close }), h('div.sheet.panel', { style: 'left:150px' },
      h('div.big', null, h('div.o', { class: d.internal || d.secure ? 'on' : '' }, icon(d.internal || d.secure ? 'lock' : 'warn', 25)), h('h3', { style: 'margin:0' }, d.internal ? 'Quantum' : d.host)),
      h('p', { style: 'margin:0' }, d.internal ? 'This is one of Quantum\'s own screens. It is stored on this computer.' : d.secure ? 'The connection is encrypted (HTTPS), so others on the network can\'t read what you send.' : 'This connection is not encrypted. Don\'t type passwords or card details here.'))]
  },

  vpn() {
    const v = state.vpn || {}
    const status = !v.supported ? 'Works on Windows only' : !v.checked ? (v.failed ? 'Windows gave no answer' : 'Asking Windows…') : v.connected ? 'VPN is on' : 'VPN is off'
    return [h('div', { style: 'position:fixed;inset:0', onmousedown: close }), h('div.sheet.panel', { style: 'right:60px' },
      h('div.big', null, h('div.o', { class: v.connected ? 'on' : '' }, icon('vpn', 27)), h('div', null, h('h3', { style: 'margin:0' }, status), v.connected && h('div.muted', null, v.names.join(', ')))),
      h('p', null, v.connected ? 'Pages and downloads in Quantum go through this VPN, because Quantum uses the connection Windows has.' : 'Connect a VPN you are allowed to use, such as your office VPN, in Windows. Quantum then uses it for pages and downloads.'),
      v.profiles?.length ? h('div', { style: 'margin-bottom:14px' }, v.profiles.map((p) => h('div.set', null, h('div.grow.cut', null, p.name), h('span', { style: `color:${p.on ? 'var(--good)' : 'var(--muted)'}` }, p.on ? 'Connected' : 'Not connected')))) : null,
      h('div.row', null, h('button.btn.main.grow', { onclick: () => { q.call('vpn-settings'); close() } }, 'Open Windows VPN settings'), h('button.btn', { title: 'Check again', onclick: () => q.call('vpn') }, icon('refresh', 17))),
      h('p', { style: 'margin:14px 0 0;font-size:12.5px;color:var(--muted)' }, 'Quantum has no VPN service of its own.'))]
  },

  suggest(d) {
    return h('div.suggest', null, d.items.map((i) => h('button', { onmousedown: (e) => { e.preventDefault(); q.call('go', i.url) } }, letter(i.title, i.url, 28), h('div.grow', null, h('div.cut', null, i.title), h('div.s.cut', null, i.url.replace(/^https?:\/\/(www\.)?/, ''))), h('span.muted', null, icon(i.kind === 'bookmark' ? 'bookmark' : 'clock', 15)))))
  },

  shortcuts() {
    const keys = [['New tab', 'Ctrl+T'], ['Private tab', 'Ctrl+Shift+N'], ['Close tab', 'Ctrl+W'], ['Open closed tab', 'Ctrl+Shift+T'], ['Next tab', 'Ctrl+Tab'], ['All tabs', 'Ctrl+Shift+A'], ['Address bar', 'Ctrl+L'], ['Find in page', 'Ctrl+F'], ['Downloads', 'Ctrl+J'], ['History', 'Ctrl+H'], ['Bookmark', 'Ctrl+D'], ['Reload', 'F5'], ['Zoom', 'Ctrl + and -'], ['Full screen', 'F11']]
    const words = h('div.keys')
    q.call('shortcuts').then((l) => fill(words, l.map(([k, n]) => h('div', null, n, h('kbd', null, (k === 'yt' ? 'yt' : '!' + k) + ' words')))))
    return [dim(), h('div.sheet.ask', { style: 'width:min(640px,calc(100vw - 40px))' }, h('h3', null, 'Search words'), h('p', null, 'Type one of these in the address bar, then what you want to find.'), words, h('h3', { style: 'margin-top:20px' }, 'Keys'), h('div.keys', null, keys.map(([n, k]) => h('div', null, n, h('kbd', null, k)))), h('div.foot', null, h('button.btn.main', { onclick: close }, 'Close')))]
  },

  ai(d) {
    return [h('div', { style: 'position:fixed;inset:0', onmousedown: close }), h('div.sheet.ai', null,
      h('div.row', { style: 'margin-bottom:14px' }, h('span', { style: 'color:#b9b0ff;display:flex' }, icon('spark', 22)), h('div.grow', null, h('div', { style: 'font-weight:650' }, 'Quantum AI'), h('div.muted.cut', { style: 'font-size:12.5px' }, d.title)), h('button.ib', { title: 'Close', onclick: close }, icon('close', 18))),
      d.busy ? h('div.loading', null, h('i'), 'Reading the page…') : h('div.text', null, d.answer || d.error),
      d.answer && h('div.row', { style: 'margin-top:14px' }, h('button.btn.small', { onclick: () => q.call('copy', d.answer) }, icon('copy', 15), 'Copy'), h('button.btn.small', { onclick: act('ai-ask') }, icon('chat', 15), 'Ask more')))]
  },

  lock() {
    const msg = h('div', { style: 'min-height:20px;color:#fecdd3' })
    const pin = h('input.field', { type: 'password', placeholder: 'PIN', 'aria-label': 'PIN', onkeydown: (e) => { if (e.key === 'Enter') go() } })
    const go = async () => { const r = await q.call('unlock', pin.value); if (!r.ok) { msg.textContent = r.text; pin.value = ''; pin.focus() } }
    setTimeout(() => pin.focus(), 60)
    return h('div.lock', null, icon('lock', 46), h('h3', { style: 'margin:0;font-size:21px' }, 'Private tabs are locked'), pin, msg, h('button.btn.main', { onclick: go }, 'Unlock'), h('button.btn', { onclick: () => q.call('forget-private') }, 'Close the private tabs instead'))
  },

  ask: (d) => [dim(), ASK[d.kind](d, (v) => q.call('answer', d.id, v))],
}

const focus = (el) => { setTimeout(() => { el.focus(); el.select?.() }, 60); return el }
const ASK = {
  confirm: (d, done) => h('div.sheet.ask', null, h('h3', null, d.title), d.text && h('p', null, d.text), h('div.foot', null, h('button.btn', { onclick: () => done(false) }, d.no || 'Cancel'), focus(h('button.btn', { class: d.danger ? 'danger' : 'main', onclick: () => done(true) }, d.yes || 'OK')))),
  choice: (d, done) => h('div.sheet.ask', null, h('h3', null, d.title), d.text && h('p', null, d.text), h('div.foot', null, h('button.btn', { onclick: () => done(null) }, 'Cancel'), d.options.map((o) => h('button.btn', { class: o.danger ? 'danger' : 'main', onclick: () => done(o.id) }, o.label)))),
  text(d, done) {
    const i = focus(h('input.field', { type: d.secret ? 'password' : 'text', placeholder: d.placeholder || '', 'aria-label': d.title, value: d.value || '', onkeydown: (e) => { if (e.key === 'Enter') ok() } }))
    const ok = () => { const v = d.secret ? i.value : i.value.trim(); if (v) done(v) }
    return h('div.sheet.ask', null, h('h3', null, d.title), d.text && h('p', null, d.text), i, h('div.foot', null, h('button.btn', { onclick: () => done(null) }, 'Cancel'), h('button.btn.main', { onclick: ok }, d.yes || 'OK')))
  },
  login(d, done) {
    const u = focus(h('input.field', { 'aria-label': 'User name' })), p = h('input.field', { type: 'password', 'aria-label': 'Password', onkeydown: (e) => { if (e.key === 'Enter') done({ user: u.value, password: p.value }) } })
    return h('div.sheet.ask', null, h('h3', null, d.title), d.realm && h('p', null, `The site says: ${d.realm}`), h('label', null, 'User name'), u, h('label', null, 'Password'), p, h('div.foot', null, h('button.btn', { onclick: () => done(null) }, 'Cancel'), h('button.btn.main', { onclick: () => done({ user: u.value, password: p.value }) }, 'Sign in')))
  },
  playlist(d, done) {
    const name = h('input.field', { placeholder: 'New playlist, like Tamil songs', 'aria-label': 'New playlist name', onkeydown: (e) => { if (e.key === 'Enter' && name.value.trim()) done(name.value.trim()) } })
    if (!d.names.length) focus(name)
    return h('div.sheet.ask', null, h('h3', null, d.title), h('p.cut', null, d.page), d.names.map((n) => h('button.pick', { onclick: () => done(n) }, icon('music', 18), h('span.cut', null, n))), h('div.row', { style: 'margin-top:12px' }, name, h('button.btn.main', { onclick: () => name.value.trim() && done(name.value.trim()) }, 'Create')), h('div.foot', null, h('button.btn', { onclick: () => done(null) }, 'Cancel')))
  },
  'choose-media'(d, done) {
    const boxes = d.items.map((m, i) => { const c = h('input', { type: 'checkbox', checked: i === 0 }); return [c, h('label.pick', { style: 'margin:0;font-size:14px;color:inherit' }, c, icon(m.kind === 'audio' ? 'music' : 'video', 18), h('span.grow.cut', null, m.name), h('span.muted', null, m.size ? bytes(m.size) : ''))] })
    return h('div.sheet.ask', null, h('h3', null, d.title), h('div', { style: 'max-height:46vh;overflow:auto' }, boxes.map((b) => b[1])), h('div.foot', null, h('button.btn', { onclick: () => done(null) }, 'Cancel'), h('button.btn.main', { onclick: () => { const r = boxes.flatMap(([c], i) => (c.checked ? [i] : [])); if (r.length) done(r) } }, 'Download')))
  },
  links(d, done) {
    const t = focus(h('textarea.field', { placeholder: 'Paste one link on each line', 'aria-label': 'Links', value: d.value || '' }))
    t.value = d.value || ''
    const get = (later) => { const links = t.value.split(/\s+/).filter((x) => /^https?:\/\//i.test(x)); if (links.length) done({ links, later }) }
    return h('div.sheet.ask', null, h('h3', null, d.title), h('p', null, 'Paste direct links to files, one on each line. They join the queue.'), t, h('div.foot', null, h('button.btn', { onclick: () => done(null) }, 'Cancel'), h('button.btn', { onclick: () => get(true) }, 'Download later'), h('button.btn.main', { onclick: () => get(false) }, 'Download')))
  },
  download(d, done) {
    const name = focus(h('input.field', { value: d.filename, 'aria-label': 'File name' }))
    setTimeout(() => name.setSelectionRange(0, Math.max(0, d.filename.lastIndexOf('.'))), 80)
    const dir = h('input.field', { value: d.dir, readOnly: true, 'aria-label': 'Folder' }), info = h('div.muted', null, d.size ? bytes(d.size) : 'Finding the size…'), dont = h('input', { type: 'checkbox', style: 'accent-color:var(--accent)' })
    let edited = false
    name.oninput = () => { edited = true }
    const out = (action) => done({ action, filename: name.value.trim() || d.filename, dir: dir.value, dontAsk: dont.checked })
    name.onkeydown = (e) => { if (e.key === 'Enter') out('start') }
    // The file already comes in while this is open.
    const timer = setInterval(async () => {
      if (shown?.id !== d.id) return clearInterval(timer)
      const s = await q.call('download-state', d.item)
      if (!s) return
      if (!edited && s.filename !== name.value && s.state !== 'connecting') { name.value = s.filename; if (dir.value === d.dir) { dir.value = d.dir = s.dir } d.filename = s.filename }
      info.textContent = s.state === 'error' ? s.error : [s.size ? bytes(s.size) : '', s.state === 'completed' ? 'already here' : s.received ? `${bytes(s.received)} in` : '', s.speed ? `${bytes(s.speed)}/s` : ''].filter(Boolean).join(', ') || 'Finding the size…'
    }, 400)
    return h('div.sheet.ask', null, h('div.file', null, h('div.r', null, icon(CATEGORY_ICON[d.category] || 'file', 24)), h('div.grow', null, h('h3', { style: 'margin:0' }, 'Download this file?'), h('div.muted.cut', null, hostOf(d.url)))),
      h('label', null, 'Name'), name, h('label', null, 'Folder'), h('div.row', null, dir, h('button.btn', { onclick: async () => { const p = await q.call('folder', dir.value); if (p) dir.value = p } }, 'Change')), h('div', { style: 'margin-top:12px' }, info),
      h('label', { style: 'display:flex;gap:9px;align-items:center;cursor:pointer' }, dont, 'Download at once from now on, without this question'),
      h('div.foot', null, h('button.btn', { onclick: () => out('cancel') }, 'Cancel'), d.later && h('button.btn', { onclick: () => out('later') }, icon('clock', 16), 'Later'), h('button.btn.main', { onclick: () => out('start') }, icon('download', 16), 'Download')))
  },
}

q.on('show', (m) => {
  if (m.state) { state = m.state; settings = m.settings }
  shown = { kind: m.kind, id: m.data?.id }
  fill(root, VIEWS[m.kind]?.(m.data || {}))
  if (m.kind !== 'suggest' && m.kind !== 'ask') root.querySelector('button')?.focus({ focusVisible: false, preventScroll: true })
})
q.on('vpn', (v) => { state.vpn = v; if (shown?.kind === 'vpn') fill(root, VIEWS.vpn()) })
q.on('mark', (n) => root.querySelectorAll('.suggest button').forEach((b, i) => b.classList.toggle('on', i === n)))
