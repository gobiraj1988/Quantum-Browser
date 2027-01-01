'use strict'
const q = window.quantum
let st = { tabs: [], current: null, downloads: {}, vpn: {} }
let marked = -1, suggestions = [], typed = ''
const set = (id, name, size) => fill($('#' + id), icon(name, size))
for (const [id, name] of [['back', 'back'], ['forward', 'forward'], ['reload', 'reload'], ['home', 'home'], ['mic', 'mic'], ['menu', 'more'], ['vpn', 'vpn'], ['prev', 'up'], ['next', 'down'], ['findclose', 'close']]) set(id, name)

const url = $('#url'), tabs = $('#tabs')
const cur = () => st.tabs.find((t) => t.id === st.current)

const OWN = { history: 'clock', bookmarks: 'bookmark', playlists: 'music', downloads: 'download', settings: 'gear' }
const ownIcon = (u) => OWN[(/^quantum:\/\/(\w+)/.exec(u) || [])[1]] || 'home'

function drawTabs() {
  const room = (tabs.clientWidth - 200) / Math.max(1, st.tabs.length)
  const els = st.tabs.map((t) => {
    const el = h('div.tab', {
      class: [t.id === st.current && 'on', t.private && 'priv', room < 74 && 'tiny'].filter(Boolean).join(' '), role: 'tab', title: t.title + (t.url ? '\n' + t.url : ''),
      draggable: true, 'aria-selected': String(t.id === st.current),
      onmousedown: (e) => { if (e.button === 0 && !e.target.closest('.x')) q.call('tab', 'show', t.id); if (e.button === 1) { e.preventDefault(); q.call('tab', 'close', t.id) } },
      ondragstart: (e) => { e.dataTransfer.setData('text/plain', String(t.id)); el.classList.add('drag') },
      ondragover: (e) => e.preventDefault(),
      ondrop: (e) => { e.preventDefault(); q.call('tab-move', +e.dataTransfer.getData('text/plain'), st.tabs.indexOf(t)) },
      ondragend: () => el.classList.remove('drag'),
    },
    t.loading ? h('span.spin') : t.private && t.internal ? h('span.ic', null, icon('mask', 16)) : t.internal ? h('span.ic', null, icon(ownIcon(t.url), 16))
      : t.favicon ? h('img', { src: t.favicon, alt: '' }) : letter(t.title, t.url, 17),
    h('span.title.grow.cut', null, t.title),
    (t.audible || t.muted) && h('button.x', { style: 'opacity:1', title: t.muted ? 'Turn sound on' : 'Turn sound off', onclick: () => q.call('tab', 'mute', t.id) }, icon(t.muted ? 'mute' : 'volume', 14)),
    h('button.x', { title: 'Close tab (Ctrl+W)', onclick: () => q.call('tab', 'close', t.id) }, icon('close', 14)))
    return el
  })
  const focused = document.activeElement === url
  fill(tabs, els, h('button.ib', { id: 'plus', title: 'New tab (Ctrl+T)', onclick: () => q.call('action', 'new-tab') }, icon('plus', 18)))
  if (focused) url.focus()
}

function draw(s) {
  const before = st.current
  st = s
  drawTabs()
  const t = cur()
  if (!t) return
  document.body.classList.toggle('private', t.private)
  if (document.activeElement !== url || before !== st.current) { url.value = t.url; typed = '' }
  url.placeholder = t.private ? 'Search or type an address. This tab keeps no history' : 'Search or type an address'
  $('#back').disabled = !t.canBack; $('#forward').disabled = !t.canForward
  set('reload', t.loading ? 'stop' : 'reload')
  const site = $('#site')
  const safe = t.url.startsWith('https://')
  fill(site, icon(t.internal ? (t.private ? 'mask' : 'search') : safe ? 'lock' : 'warn', 17))
  site.classList.toggle('bad', !t.internal && !safe)
  const star = $('#star')
  fill(star, icon('star', 18, s.bookmarked)); star.classList.toggle('on', s.bookmarked); star.disabled = t.internal
  const sh = $('#shields')
  fill(sh, icon('shield', 17), t.blocked ? String(t.blocked) : ''); sh.classList.toggle('off', !t.shields)
  sh.title = t.shields ? `Shields are on. ${t.blocked} blocked on this page` : 'Shields are off for this site'
  fill($('#grid'), h('b', null, st.tabs.length > 99 ? '99' : String(st.tabs.length)))
  drawDownloads(s.downloads); drawVpn(s.vpn)
  const f = $('#find')
  if (f.hidden === s.finding) f.hidden = !s.finding
}

function drawDownloads(d) {
  const b = $('#dl')
  b.classList.toggle('busy', d.active > 0)
  const r = 15.5, len = 2 * Math.PI * r
  const ring = h('span.ring')
  if (d.active) { const t = document.createElement('template'); t.innerHTML = `<svg width="36" height="36"><circle cx="18" cy="18" r="${r}" fill="none" stroke="#ffffff22" stroke-width="2"/><circle cx="18" cy="18" r="${r}" fill="none" stroke="#22d3ee" stroke-width="2" stroke-linecap="round" stroke-dasharray="${len}" stroke-dashoffset="${len * (1 - Math.max(0.04, d.progress))}"/></svg>`; ring.append(t.content) }
  fill(b, icon('download', 19), d.active ? ring : null, d.active ? h('b', null, String(d.active + d.waiting)) : null)
  b.title = d.active ? `${d.active} downloading, ${bytes(d.speed)}/s` : 'Downloads (Ctrl+J)'
}
function drawVpn(v) {
  $('#vpn').classList.toggle('on', !!v.connected)
  $('#vpn').title = v.connected ? `VPN on: ${v.names.join(', ')}` : v.checked ? 'VPN off' : 'VPN'
}

// Address bar and the list under it
const box = () => { const r = $('#address').getBoundingClientRect(); return { x: r.left, y: r.bottom + 2, width: r.width } }
async function suggest() { typed = url.value; marked = -1; suggestions = await q.call('suggest', typed, box()) }
const leave = () => { suggestions = []; marked = -1; q.call('suggest-close') }
// The first click marks the whole address, so typing replaces it; a second click puts the cursor in.
url.addEventListener('mousedown', (e) => { if (e.button === 0 && document.activeElement !== url) { e.preventDefault(); url.focus() } })
url.addEventListener('focus', () => url.select())
url.addEventListener('input', suggest)
url.addEventListener('blur', () => { setTimeout(() => { if (document.activeElement !== url || !document.hasFocus()) leave() }, 150); const t = cur(); if (t) url.value = t.url })
url.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { leave(); url.value = cur()?.url || ''; url.select() }
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && suggestions.length) {
    e.preventDefault()
    marked = (marked + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length + 1 + (marked === -1 && e.key === 'ArrowUp' ? 1 : 0)) % (suggestions.length + 1)
    if (marked === suggestions.length) marked = -1
    url.value = marked < 0 ? typed : suggestions[marked].url
    q.call('suggest-mark', marked)
  }
  if (e.key === 'Enter') { e.preventDefault(); const v = url.value; leave(); url.blur(); q.call('go', v, { newTab: e.altKey }) }
})
$('#address').addEventListener('submit', (e) => e.preventDefault())
$('#mic').onmousedown = (e) => e.preventDefault()
$('#mic').onclick = () => { url.focus(); url.select(); setTimeout(() => q.call('voice'), 120) }

$('#back').onclick = () => q.call('back'); $('#forward').onclick = () => q.call('forward'); $('#reload').onclick = () => q.call('reload'); $('#home').onclick = () => q.call('action', 'home')
$('#star').onclick = () => q.call('action', 'bookmark'); $('#dl').onclick = () => q.call('action', 'downloads')
for (const [id, kind] of [['site', 'site'], ['shields', 'shields'], ['vpn', 'vpn'], ['grid', 'tabs'], ['menu', 'menu']]) $('#' + id).onclick = () => q.call('panel', kind)

// Find in page
const ft = $('#findtext')
ft.oninput = () => q.call('find', ft.value)
ft.onkeydown = (e) => { if (e.key === 'Enter') q.call('find', ft.value, { next: true, forward: !e.shiftKey }); if (e.key === 'Escape') q.call('find-close') }
$('#prev').onclick = () => q.call('find', ft.value, { next: true, forward: false }); $('#next').onclick = () => q.call('find', ft.value, { next: true }); $('#findclose').onclick = () => q.call('find-close')

q.on('state', draw); q.on('downloads', (d) => { st.downloads = d; drawDownloads(d) }); q.on('vpn', (v) => { st.vpn = v; drawVpn(v) })
q.on('focus-address', () => { url.focus(); url.select() })
q.on('find-open', () => { $('#find').hidden = false; ft.focus(); ft.select(); if (ft.value) q.call('find', ft.value) })
q.on('find', (r) => { $('#count').textContent = r.total ? `${r.active} of ${r.total}` : ft.value ? 'Not found' : '' })
q.on('layer', (kind) => { for (const [id, k] of [['vpn', 'vpn'], ['grid', 'tabs'], ['menu', 'menu']]) $('#' + id).classList.toggle('open', kind === k) })
addEventListener('resize', drawTabs)
q.call('state').then(draw)
