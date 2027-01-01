'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { DownloadManager } = require('../../src/main/downloads/manager')
const { makeBytes, sha, startServer, nodeTransport } = require('../helpers/file-server')

const MB = 1024 * 1024
const big = makeBytes(12 * MB)

function setup(t, settings = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qdl-'))
  const values = { maxConnections: 8, maxActive: 3, foldersByType: true, resumeOnStart: true, ...settings }
  const make = () => {
    const m = new DownloadManager({ file: path.join(dir, 'state.json'), baseDir: path.join(dir, 'Downloads'), transport: nodeTransport, settings: { get: (k) => values[k] } })
    m.start()
    return m
  }
  const live = []
  t.after(async () => { for (const m of live) await m.shutdown(); fs.rmSync(dir, { recursive: true, force: true }) })
  return { dir, values, make: () => { const m = make(); live.push(m); return m } }
}

async function until(fn, ms = 20000) {
  const end = Date.now() + ms
  while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 15)) }
  throw new Error('timed out')
}
const finished = (m, id) => until(() => { const i = m.get(id); if (i.state === 'error') throw new Error(i.error); return i.state === 'completed' && i })
const serve = async (t, routes) => { const s = await startServer(routes); t.after(() => s.close()); return s }
const check = (item, body) => assert.equal(sha(fs.readFileSync(item.path)), sha(body))

test('splits a file over several connections and puts it together right', async (t) => {
  const s = await serve(t, { '/film.mp4': { body: big, etag: '"a"', bps: 6 * MB, type: 'video/mp4' } })
  const m = setup(t).make()
  const i = await finished(m, m.add({ url: s.url + '/film.mp4' }).id)
  check(i, big)
  assert.ok(s.stats['/film.mp4'].peak >= 6, 'connections at once: ' + s.stats['/film.mp4'].peak)
  assert.equal(path.basename(path.dirname(i.path)), 'Video')
  assert.equal(fs.existsSync(i.tempPath), false)
})

test('uses one connection when the server has no ranges', async (t) => {
  const s = await serve(t, { '/a.zip': { body: big, ranges: false } })
  const m = setup(t).make()
  const i = await finished(m, m.add({ url: s.url + '/a.zip' }).id)
  check(i, big)
  assert.equal(s.stats['/a.zip'].requests, 1)
  assert.equal(i.resumable, false)
})

test('works when the server tells no size', async (t) => {
  const s = await serve(t, { '/x': { body: big, ranges: false, noLength: true, disposition: 'attachment; filename="report.pdf"' } })
  const m = setup(t).make()
  const i = await finished(m, m.add({ url: s.url + '/x' }).id)
  check(i, big)
  assert.equal(i.filename, 'report.pdf')
  assert.equal(path.basename(path.dirname(i.path)), 'Documents')
})

test('pause and resume goes on from the same place', async (t) => {
  const s = await serve(t, { '/f.iso': { body: big, etag: '"a"', bps: 2 * MB } })
  const m = setup(t).make()
  const { id } = m.add({ url: s.url + '/f.iso' })
  await until(() => m.get(id).received > 2 * MB)
  m.pause(id)
  await until(() => !m.jobs.has(id))
  const at = m.get(id).received
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(m.get(id).state, 'paused')
  assert.equal(m.get(id).received, at)
  const before = s.stats['/f.iso'].ranges.length
  m.resume(id)
  check(await finished(m, id), big)
  const again = s.stats['/f.iso'].ranges.slice(before)
  assert.ok(again.every(([from]) => from > 0), 'nothing started again from zero')
})

test('goes on after the app was closed in the middle', async (t) => {
  const s = await serve(t, { '/f.iso': { body: big, etag: '"a"', bps: 2 * MB } })
  const env = setup(t)
  const m1 = env.make()
  const { id } = m1.add({ url: s.url + '/f.iso' })
  await until(() => m1.get(id).received > 3 * MB)
  await m1.shutdown()
  const m2 = env.make()
  assert.ok(m2.get(id).received > 3 * MB)
  check(await finished(m2, id), big)
})

test('starts again when the file changed on the server', async (t) => {
  const other = makeBytes(9 * MB, 2)
  const s = await serve(t, { '/f.iso': { body: big, etag: '"a"', bps: 2 * MB } })
  const m = setup(t).make()
  const { id } = m.add({ url: s.url + '/f.iso' })
  await until(() => m.get(id).received > 2 * MB)
  m.pause(id)
  await until(() => !m.jobs.has(id))
  Object.assign(s.routes['/f.iso'], { body: other, etag: '"b"', bps: 0 })
  m.resume(id)
  check(await finished(m, id), other)
})

test('gets over dropped connections', async (t) => {
  const s = await serve(t, { '/f.bin': { body: big, etag: '"a"', drops: 5, dropAfter: 400 * 1024 } })
  const m = setup(t).make()
  check(await finished(m, m.add({ url: s.url + '/f.bin' }).id), big)
})

test('accepts a server that allows only two connections', async (t) => {
  const s = await serve(t, { '/f.bin': { body: big, etag: '"a"', maxConns: 2, bps: 12 * MB } })
  const m = setup(t).make()
  check(await finished(m, m.add({ url: s.url + '/f.bin' }).id), big)
  assert.ok(s.stats['/f.bin'].peak <= 2)
})

test('keeps to the speed limit', async (t) => {
  const body = makeBytes(2 * MB)
  const s = await serve(t, { '/f.bin': { body, etag: '"a"' } })
  const m = setup(t, { speedLimitKB: 1024 }).make()
  const t0 = Date.now()
  check(await finished(m, m.add({ url: s.url + '/f.bin' }).id), body)
  const secs = (Date.now() - t0) / 1000
  assert.ok(secs > 1.4 && secs < 4, `2 MB at 1 MB/s took ${secs}s`)
})

test('queue runs only as many files as allowed', async (t) => {
  const body = makeBytes(MB)
  const s = await serve(t, Object.fromEntries([1, 2, 3, 4].map((n) => [`/f${n}.bin`, { body, bps: 3 * MB }])))
  const m = setup(t, { maxActive: 1 }).make()
  const ids = [1, 2, 3, 4].map((n) => m.add({ url: `${s.url}/f${n}.bin` }).id)
  let peak = 0
  await until(() => { peak = Math.max(peak, m.items.filter((i) => m.isRunning(i)).length); return ids.every((id) => m.get(id).state === 'completed') })
  assert.equal(peak, 1)
  assert.ok(m.get(ids[0]).completedAt < m.get(ids[3]).completedAt, 'first in, first out')
})

test('schedule holds files until the start time and stops them at the stop time', async (t) => {
  const s = await serve(t, { '/f.iso': { body: big, etag: '"a"', bps: MB } })
  const env = setup(t, { schedule: { enabled: true, start: '02:00', stop: '06:00' } })
  const m = env.make()
  const at = (h) => m.inWindow(new Date(2027, 0, 1, h, 30))
  assert.deepEqual([at(1), at(2), at(5), at(6)], [false, true, true, false])
  let open = false
  m.inWindow = () => open
  const { id } = m.add({ url: s.url + '/f.iso', later: true })
  await new Promise((r) => setTimeout(r, 700))
  assert.equal(m.get(id).state, 'scheduled')
  open = true
  await until(() => m.get(id).received > 100000)
  open = false
  await until(() => m.get(id).state === 'scheduled' && !m.jobs.has(id))
  s.routes['/f.iso'].bps = 0
  open = true
  check(await finished(m, id), big)
})

test('two files with the same name don\'t overwrite each other', async (t) => {
  const a = makeBytes(1000, 1), b = makeBytes(1000, 2)
  const s = await serve(t, { '/1/r.pdf': { body: a }, '/2/r.pdf': { body: b } })
  const m = setup(t).make()
  const i1 = m.add({ url: s.url + '/1/r.pdf' }), i2 = m.add({ url: s.url + '/2/r.pdf' })
  check(await finished(m, i1.id), a)
  check(await finished(m, i2.id), b)
  assert.deepEqual([i1.filename, i2.filename].sort(), ['r (1).pdf', 'r.pdf'])
})

test('an expired link shows an error, and a new link finishes the same file', async (t) => {
  const s = await serve(t, { '/old.iso': { body: big, etag: '"a"', bps: 2 * MB }, '/new.iso': { body: big, etag: '"a"' } })
  const m = setup(t).make()
  const { id } = m.add({ url: s.url + '/old.iso' })
  await until(() => m.get(id).received > 2 * MB)
  m.pause(id)
  await until(() => !m.jobs.has(id))
  s.routes['/old.iso'] = { handler: (_q, r) => { r.writeHead(403); r.end() } }
  m.resume(id)
  await until(() => m.get(id).state === 'error')
  assert.match(m.get(id).error, /expired/)
  m.setUrl(id, s.url + '/new.iso')
  check(await finished(m, id), big)
  assert.ok(s.stats['/new.iso'].ranges.every(([from]) => from > 0))
})

test('a web page in place of the file goes back to the browser engine', async (t) => {
  const s = await serve(t, { '/once': { body: Buffer.from('<html>expired</html>'), type: 'text/html' } })
  const m = setup(t).make()
  let handed = null
  const i = m.add({ url: s.url + '/once', mime: 'application/pdf', filename: 'bill.pdf', fallback: (item, err) => { handed = err; return true } })
  await until(() => handed)
  assert.equal(handed.code, 'ONETIME')
  assert.notEqual(m.get(i.id).state, 'completed')
})

test('removing an unfinished file deletes its parts', async (t) => {
  const s = await serve(t, { '/f.iso': { body: big, etag: '"a"', bps: MB } })
  const m = setup(t).make()
  const i = m.add({ url: s.url + '/f.iso' })
  await until(() => i.received > 100000)
  await m.remove(i.id)
  assert.equal(m.items.length, 0)
  assert.equal(fs.existsSync(i.tempPath), false)
})

test('an empty file downloads', async (t) => {
  const s = await serve(t, { '/e.txt': { body: Buffer.alloc(0) } })
  const m = setup(t).make()
  const i = await finished(m, m.add({ url: s.url + '/e.txt' }).id)
  assert.equal(fs.statSync(i.path).size, 0)
})

test('private downloads are not written to the saved list', async (t) => {
  const s = await serve(t, { '/p.zip': { body: makeBytes(2000) } })
  const env = setup(t)
  const m = env.make()
  await finished(m, m.add({ url: s.url + '/p.zip', private: true }).id)
  assert.equal(fs.readFileSync(path.join(env.dir, 'state.json'), 'utf8').includes('p.zip'), false)
})

test('doesn\'t take YouTube links', (t) => {
  const m = setup(t).make()
  for (const url of ['https://www.youtube.com/watch?v=x', 'https://youtu.be/x', 'https://r3---sn-x.googlevideo.com/videoplayback?a=1']) {
    assert.throws(() => m.add({ url }), /YouTube's terms/)
  }
  assert.throws(() => m.add({ url: 'file:///C:/x' }), /Only http/)
})
