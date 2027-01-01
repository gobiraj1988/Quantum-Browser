'use strict'
const q = window.quantum
const box = h('div'), find = h('input.field', { placeholder: 'Search bookmarks', 'aria-label': 'Search bookmarks', oninput: () => draw() })
fill($('#main'), h('div.head', null, h('h1', null, 'Bookmarks'), find), box)
async function draw() {
  const list = await q.call('bookmarks', find.value)
  if (!list.length) return fill(box, h('div.empty', null, icon('bookmark', 52), h('b', null, find.value ? 'Nothing found' : 'No bookmarks yet'), find.value ? 'Try other words.' : 'Open a page and press the star in the address bar.'))
  fill(box, h('div.card', null, list.map((i) => h('div.item', null, letter(i.t, i.u), h('button.open', { onclick: () => q.call('open', i.u), onauxclick: () => q.call('open', i.u, true) }, h('div.t.cut', null, i.t), h('div.s.cut', null, hostOf(i.u))),
    h('div.acts', null, h('button.ib', { title: 'Open in new tab', onclick: () => q.call('open', i.u, true) }, icon('plus', 17)), h('button.ib', { title: 'Add to playlist', onclick: () => q.call('playlist-add', i.t, i.u) }, icon('music', 17)), h('button.ib', { title: 'Copy link', onclick: () => q.call('copy', i.u) }, icon('copy', 17)), h('button.ib', { title: 'Remove', onclick: async () => { await q.call('bookmark-remove', i.u); draw() } }, icon('trash', 17)))))))
}
draw(); q.on('changed', draw)
