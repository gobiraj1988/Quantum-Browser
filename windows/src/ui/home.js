'use strict'
const q = window.quantum
const TILES = [
  ['YouTube', 'https://www.youtube.com/', '▶', '#ff4b4b,#c4161c'], ['Instagram', 'https://www.instagram.com/', 'IG', '#f9a03f,#d62976 55%,#962fbf'], ['Facebook', 'https://www.facebook.com/', 'f', '#3ea0ff,#1863e6'],
  ['Telegram', 'https://web.telegram.org/', '✈', '#5ad1ff,#229ed9'], ['X', 'https://x.com/', 'X', '#2a2a2e,#050505'], ['Reddit', 'https://www.reddit.com/', 'r', '#ff8a3d,#ff4500'],
  ['GitHub', 'https://github.com/', 'GH', '#3b3f47,#1b1f24'], ['Wikipedia', 'https://en.wikipedia.org/', 'W', '#6b7280,#374151'],
]
const tile = (name, url, glyph, bg) => h('a.tile', { href: url, title: name }, h('span.ic', { style: `background:linear-gradient(145deg,${bg})` }, glyph), h('span.lb.cut', null, name))

fill($('#mic'), icon('mic', 21)); fill($('#go'), icon('search', 21))
const input = $('#q')
$('#form').onsubmit = (e) => { e.preventDefault(); if (input.value.trim()) q.call('search', input.value) }
$('#mic').onmousedown = (e) => e.preventDefault()
$('#mic').onclick = () => { input.focus(); setTimeout(() => q.call('voice'), 120) }
fill($('#acts'), [['clock', 'History', 'history'], ['music', 'Playlists', 'playlists'], ['bookmark', 'Bookmarks', 'bookmarks'], ['download', 'Downloads', 'downloads']].map(([i, t, a]) => h('button', { onclick: () => q.call('go-page', a) }, icon(i, 20), t)))

async function draw() {
  const d = await q.call('home')
  document.body.classList.toggle('private', d.private)
  input.placeholder = `Search ${d.engine} or type a link`
  fill($('#note'), d.private
    ? h('div.glass.priv', null, h('b', null, 'Private tab'), h('br'), 'Pages here are not saved to history. Cookies and site data stay apart from normal tabs and are wiped when you close the last private tab.')
    : h('div.chips', null, h('span', null, icon('shield', 14), `${d.stats.blocked.toLocaleString('en')} blocked`), h('span', null, `${bytes(d.stats.bytes)} saved`), h('span', null, `${duration(d.stats.seconds) || '0s'} faster`)))
  const known = TILES.map((t) => t[1])
  const own = d.bookmarks.filter((b) => !known.includes(b.u)).slice(0, 8)
  fill($('#tiles'), TILES.map((t) => tile(...t)), own.map((b) => tile(b.t, b.u, (hostOf(b.u)[0] || '?').toUpperCase(), '#4a3c99,#241c54')))
  const recent = d.recent.length ? h('div.recent', null, h('div.sec', null, 'Continue'), d.recent.slice(0, 5).map((r) => h('a', { href: r.u }, letter(r.t, r.u, 32), h('span.grow', null, h('span.cut', { style: 'display:block' }, r.t), h('i.cut', null, hostOf(r.u)))))) : null
  const lists = d.playlists.length ? h('div.recent', null, h('div.sec', null, 'Playlists'), d.playlists.slice(0, 5).map((p) => h('a', { href: '#', onclick: (e) => { e.preventDefault(); p.count ? q.call('playlist-play', p.name, 0) : q.call('go-page', 'playlists') } }, letter(p.name, '', 32), h('span.grow', null, h('span.cut', { style: 'display:block' }, p.name), h('i', null, `${p.count} ${p.count === 1 ? 'video' : 'videos'}`)), icon('play', 17)))) : null
  fill($('#more'), recent, lists)
  $('#foot').textContent = `Shields on, ${d.stats.rules.toLocaleString('en')} filter rules`
}
draw()
q.on('lists', draw); q.on('changed', draw)

function tick() {
  const d = new Date(), n = d.getHours()
  $('#clock').textContent = String(n).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  $('#date').textContent = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  $('#hello').textContent = n < 5 ? 'Good night' : n < 12 ? 'Good morning' : n < 17 ? 'Good afternoon' : n < 21 ? 'Good evening' : 'Good night'
}
tick(); setInterval(tick, 5000)

// Star map, as on the phone
const c = $('#sky'), x = c.getContext('2d')
function sky() {
  const s = devicePixelRatio || 1, w = (c.width = innerWidth * s), t = (c.height = innerHeight * s)
  let seed = 7
  const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280
  const p = Array.from({ length: 90 }, () => [rnd() * w, rnd() * t]), lim = 150 * s
  x.lineWidth = s * 0.6
  p.forEach((a, i) => p.slice(i + 1).forEach((b) => { const d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (d < lim) { x.strokeStyle = `rgba(124,92,255,${0.2 * (1 - d / lim)})`; x.beginPath(); x.moveTo(...a); x.lineTo(...b); x.stroke() } }))
  x.fillStyle = 'rgba(160,150,255,.5)'
  p.forEach((a, k) => { x.beginPath(); x.arc(a[0], a[1], (0.9 + (k % 3) * 0.7) * s, 0, 6.3); x.fill() })
}
sky(); addEventListener('resize', sky)
