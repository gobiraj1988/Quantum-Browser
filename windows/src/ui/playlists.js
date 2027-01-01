'use strict'
const q = window.quantum
const box = h('div')
fill($('#main'), h('div.head', null, h('h1', null, 'Playlists'), h('button.btn.main', { style: 'margin-left:auto', onclick: async () => { await q.call('playlist-create'); draw() } }, icon('plus', 17), 'New playlist')), box)
async function draw() {
  const all = await q.call('playlists')
  if (!all.length) return fill(box, h('div.empty', null, icon('music', 52), h('b', null, 'No playlists yet'), 'Make one, then open a video and choose Add page to playlist in the menu.', h('br'), 'Videos play on their own site, one after the other.'))
  fill(box, all.map((l) => h('section', { style: 'margin-bottom:26px' },
    h('div.row', { style: 'margin:0 4px 10px' }, letter(l.name, '', 40), h('div.grow', null, h('div.cut', { style: 'font-size:18px;font-weight:650' }, l.name), h('div.muted', null, `${l.items.length} ${l.items.length === 1 ? 'video' : 'videos'}`)),
      h('button.btn.main.small', { disabled: !l.items.length, onclick: () => q.call('playlist-play', l.name, 0) }, icon('play', 15, true), 'Play all'), h('button.ib', { title: 'Delete playlist', onclick: async () => { await q.call('playlist-delete', l.name); draw() } }, icon('trash', 17))),
    l.items.length ? h('div.card', null, l.items.map((i, n) => h('div.item', null, h('span.muted', { style: 'width:20px;text-align:right' }, String(n + 1)), letter(i.t, i.u), h('button.open', { onclick: () => q.call('playlist-play', l.name, n) }, h('div.t.cut', null, i.t), h('div.s.cut', null, hostOf(i.u))),
      h('div.acts', null, h('button.ib', { title: 'Move up', onclick: async () => { await q.call('playlist-move', l.name, i.u, -1); draw() } }, icon('up', 17)), h('button.ib', { title: 'Move down', onclick: async () => { await q.call('playlist-move', l.name, i.u, 1); draw() } }, icon('down', 17)), h('button.ib', { title: 'Remove', onclick: async () => { await q.call('playlist-remove', l.name, i.u); draw() } }, icon('close', 17)))))) : h('div.card', null, h('div.item.muted', null, 'Empty. Open a video and choose Add page to playlist in the menu.')))))
}
draw(); q.on('changed', draw)
