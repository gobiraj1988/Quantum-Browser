'use strict'
const q = window.quantum
const box = h('div'), find = h('input.field', { placeholder: 'Search history', 'aria-label': 'Search history', oninput: () => draw() })
fill($('#main'), h('div.head', null, h('h1', null, 'History'), find, h('button.btn', { onclick: async () => { await q.call('history-clear'); draw() } }, icon('trash', 17), 'Delete all')), box)
async function draw() {
  const list = await q.call('history', find.value, 1000)
  if (!list.length) return fill(box, h('div.empty', null, icon('clock', 52), h('b', null, find.value ? 'Nothing found' : 'No history yet'), find.value ? 'Try fewer or other words.' : 'Pages you open show up here. Private tabs never do.'))
  const days = new Map()
  for (const i of list) { const d = dayName(i.ts); days.has(d) ? days.get(d).push(i) : days.set(d, [i]) }
  fill(box, [...days].map(([d, items]) => [h('h2', null, d), h('div.card', null, items.map((i) => h('div.item', null, letter(i.t, i.u), h('button.open', { onclick: () => q.call('open', i.u), onauxclick: () => q.call('open', i.u, true) }, h('div.t.cut', null, i.t), h('div.s.cut', null, hostOf(i.u))), h('span.muted', null, timeOfDay(i.ts)),
    h('div.acts', null, h('button.ib', { title: 'Open in new tab', onclick: () => q.call('open', i.u, true) }, icon('plus', 17)), h('button.ib', { title: 'Add to playlist', onclick: () => q.call('playlist-add', i.t, i.u) }, icon('music', 17)), h('button.ib', { title: 'Copy link', onclick: () => q.call('copy', i.u) }, icon('copy', 17)), h('button.ib', { title: 'Delete', onclick: async (e) => { await q.call('history-remove', i.u); e.target.closest('.item').remove() } }, icon('trash', 17))))))]))
}
draw(); q.on('changed', draw); find.focus()
