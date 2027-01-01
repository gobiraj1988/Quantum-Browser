'use strict'
const q = window.quantum
let data = { items: [], summary: {}, settings: {} }, view = 'All', showSchedule = false
const LIVE = ['queued', 'connecting', 'downloading', 'paused', 'scheduled', 'error']
const VIEW = { All: ['download', () => true], Unfinished: ['pause', (i) => LIVE.includes(i.state)], Finished: ['check', (i) => i.state === 'completed'] }
for (const c of Object.keys(CATEGORY_ICON)) VIEW[c] = [CATEGORY_ICON[c], (i) => i.category === c]
const side = h('div.side'), tools = h('div.tools'), opt = h('div'), list = h('div')
fill($('#main'), h('div.head', null, h('h1', null, 'Downloads'), h('button.btn.main', { style: 'margin-left:auto', onclick: () => q.call('download-links') }, icon('link', 17), 'Add links')), h('div.lay', null, side, h('div', null, tools, opt, list)))

const call = (name, ...a) => async () => { await q.call(name, ...a); load() }
function status(i) {
  if (i.state === 'error') return i.error
  if (i.state === 'completed') return [bytes(i.size), i.missing ? 'not in its folder any more' : new Date(i.completedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }), hostOf(i.url)].filter(Boolean).join(' · ')
  const part = i.size ? `${bytes(i.received)} of ${bytes(i.size)} (${Math.floor((i.received / i.size) * 100)}%)` : i.received ? bytes(i.received) : ''
  const how = { queued: 'Waiting its turn', scheduled: 'For the scheduled time', paused: 'Paused', connecting: 'Connecting…' }[i.state]
  const live = i.state === 'downloading' ? [`${bytes(i.speed)}/s`, i.size && i.speed > 1 ? `${duration((i.size - i.received) / i.speed)} left` : '', `${i.connections} ${i.connections === 1 ? 'connection' : 'connections'}`] : []
  return [how, part, ...live].filter(Boolean).join(' · ')
}
/** Every piece of the file where it lies, so you can see the connections working side by side. */
function map(i) {
  if (!LIVE.includes(i.state) || (i.state === 'queued' && !i.received)) return null
  if (!i.size) return i.state === 'downloading' || i.state === 'connecting' ? h('div.map.wait', null, h('i')) : null
  const parts = i.segments || [[0, i.received, null]]
  return h('div.map', null, parts.map(([a, p]) => h('i', { style: `left:${(a / i.size) * 100}%;width:${((p - a) / i.size) * 100}%` })))
}
function buttons(i) {
  const b = (name, title, fn) => h('button.ib', { title, onclick: fn }, icon(name, 18)), out = []
  if (['queued', 'connecting', 'downloading'].includes(i.state)) out.push(b('pause', 'Pause', call('download-pause', i.id)))
  if (['paused', 'scheduled'].includes(i.state)) out.push(b('play', i.state === 'scheduled' ? 'Start now' : 'Go on', call('download-resume', i.id)))
  if (i.state === 'error') out.push(b('refresh', 'Try again', call('download-resume', i.id)))
  if (['error', 'paused'].includes(i.state) && !i.native) out.push(b('link', 'New link for this file', call('download-new-link', i.id)))
  if (['paused', 'queued'].includes(i.state) && !i.native) out.push(b('clock', 'Leave for the scheduled time', call('download-later', i.id)))
  if (i.state === 'completed' && !i.missing) out.push(b('folder', 'Show in folder', call('download-folder', i.id)))
  if (i.state === 'completed' && i.missing) out.push(b('refresh', 'Download again', call('download-again', i.id)))
  out.push(b('copy', 'Copy link', call('download-copy', i.id)), b('trash', 'Remove', call('download-remove', i.id)))
  return h('div.row', { style: 'gap:2px' }, out)
}
function row(i) {
  const open = i.state === 'completed' && !i.missing
  return h('div.dl', { class: [i.state === 'error' && 'err', open && 'ok', ['paused', 'scheduled', 'queued'].includes(i.state) && 'paused'].filter(Boolean).join(' '), ondblclick: open ? call('download-open', i.id) : null },
    h('div.r', null, icon(CATEGORY_ICON[i.category] || 'file', 22)), h('div.grow', null, h('div.t.cut', { title: `${i.filename}\n${i.url}` }, i.filename), map(i), h('div.s.cut', { class: i.state === 'error' ? 'bad' : '' }, status(i))), open && h('button.btn.small', { onclick: call('download-open', i.id) }, 'Open'), buttons(i))
}
function draw() {
  const { items, summary: s, settings: c } = data
  fill(side, Object.entries(VIEW).map(([name, [ic, f]], n) => [n === 3 && h('div.gap'), h('button', { class: view === name ? 'on' : '', onclick: () => { view = name; draw() } }, icon(ic, 18), name, h('span.n', null, String(items.filter(f).length || '')))]))
  const shown = items.filter(VIEW[view][1]), waiting = items.some((i) => ['paused', 'error'].includes(i.state))
  fill(tools, h('button.btn.small', { disabled: !waiting, onclick: call('download-resume-all') }, icon('play', 15), 'Start all'), h('button.btn.small', { disabled: !s.active && !s.waiting, onclick: call('download-pause-all') }, icon('pause', 15), 'Pause all'),
    h('button.btn.small', { onclick: () => { showSchedule = !showSchedule; options() } }, icon('clock', 15), 'Speed and schedule'), h('button.btn.small', { disabled: !items.some((i) => i.state === 'completed'), onclick: call('download-clear') }, icon('broom', 15), 'Clear finished'), s.active ? h('span.speed', null, `${bytes(s.speed)}/s`) : null)
  fill(list, shown.length ? h('div.card', null, shown.map(row)) : h('div.empty', null, icon('download', 52), h('b', null, 'Nothing here yet'), 'Files you download from pages come here. You can also paste links with Add links.', h('br'), h('span', null, `Folder: ${data.folder || ''}`)))
}
function options() {
  if (!showSchedule) return fill(opt)
  const c = data.settings, set = async (k, v) => { await q.call('set', k, v); load() }
  const num = (k, list) => h('select.field', { onchange: (e) => set(k, +e.target.value) }, list.map(([v, t]) => h('option', { value: String(v), selected: c[k] === v }, t)))
  const time = (k) => h('input.field', { type: 'time', value: c.schedule[k], onchange: (e) => e.target.value && set('schedule', { ...c.schedule, [k]: e.target.value }) })
  const KB = [0, 128, 256, 512, 1024, 2048, 5120, 10240, 20480]
  fill(opt, h('div.opt', null, h('label', null, 'Speed limit', num('speedLimitKB', KB.map((v) => [v, v ? bytes(v * 1024) + '/s' : 'No limit']))), h('label', null, 'Connections for one file', num('maxConnections', [1, 2, 4, 8, 16, 24, 32].map((v) => [v, String(v)]))), h('label', null, 'Files at once', num('maxActive', [1, 2, 3, 4, 5, 8].map((v) => [v, String(v)])))),
    h('div.opt', null, h('label', null, h('input', { type: 'checkbox', checked: c.schedule.enabled, style: 'width:17px;height:17px;accent-color:var(--accent)', onchange: (e) => set('schedule', { ...c.schedule, enabled: e.target.checked }) }), 'Start files marked Later at'), time('start'), h('span', null, 'and stop at'), time('stop'), h('span.muted', null, 'Quantum has to be open at that time.')))
}
async function load() { data = await q.call('downloads'); draw(); options() }
let busy = false
q.on('downloads', async () => { if (busy) return; busy = true; const gone = new Map(data.items.map((i) => [i.id, i.missing])); const d = await q.call('downloads-live'); d.items.forEach((i) => { i.missing = gone.get(i.id) || false }); Object.assign(data, d); draw(); busy = false })
load()
