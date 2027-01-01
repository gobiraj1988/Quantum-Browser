'use strict'
// Drives the real app from start to end. Usage: node test/e2e/run.js [path to the installed Quantum Browser.exe]
const fs = require('fs')
const os = require('os')
const path = require('path')
const assert = require('node:assert/strict')
const { launch, until, wait, fromSource } = require('./driver')
const { testSite } = require('./site')
const { sha } = require('../helpers/file-server')

const exe = process.argv[2]
const shots = process.env.SHOTS || path.join(os.tmpdir(), 'quantum-shots')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'quantum-e2e-'))
const dataDir = path.join(work, 'data'), folder = path.join(work, 'Downloads')
fs.mkdirSync(shots, { recursive: true }); fs.mkdirSync(path.join(dataDir, 'quantum'), { recursive: true })
fs.writeFileSync(path.join(dataDir, 'quantum', 'settings.json'), JSON.stringify({ downloadFolder: folder }))

let failed = 0
async function step(name, fn) {
  const t = Date.now()
  try { await fn(); console.log(`ok    ${name} (${Date.now() - t} ms)`) } catch (e) { failed++; console.log(`FAIL  ${name}\n      ${String(e.stack || e).split('\n').slice(0, 6).join('\n      ')}`) }
}

async function main() {
  const site = await testSite()
  const start = () => launch({ ...(exe ? { exe, args: [] } : fromSource()), dataDir, args: [...(exe ? [] : fromSource().args), '--host-resolver-rules=MAP *.test 127.0.0.1, MAP *.doubleclick.net 127.0.0.1', '--no-proxy-server'] })
  let a = await start()
  const shot = async (name) => { await wait(350); const p = path.join(shots, name + '.png'); await require('./shot').screen(p).catch((e) => console.log('      no picture: ' + e.message)) }
  const cur = async () => { const s = await a.state(); return s.tabs.find((t) => t.id === s.current) }
  const open = async (p) => { await a.call('go', site.origin + p); const pg = await until(() => a.pages().findLast((x) => x.url() === site.origin + p), p); await until(async () => !(await cur()).loading, 'page to load'); return pg }
  const list = async () => (await a.call('downloads-live')).items
  const byName = async (n) => (await list()).find((i) => i.filename === n)
  const finished = (n) => until(async () => { const i = await byName(n); if (i?.state === 'error') throw new Error(i.error); return i?.state === 'completed' && i }, `${n} to finish`, 60000)
  const question = (text) => a.layer.getByText(text).first().waitFor({ timeout: 15000 })
  const press = (name) => a.layer.getByRole('button', { name, exact: true }).click()

  await step('opens on the Quantum home screen', async () => {
    const t = await until(cur, 'a tab')
    assert.equal(t.title, 'Home')
    const home = await a.find('quantum://home/')
    await home.getByText('QUANTUM', { exact: true }).waitFor()
    assert.equal(await home.locator('.tile').count(), 8)
    await shot('1-home')
  })

  await step('opens a typed address, and blocks the ad', async () => {
    await a.ui.locator('#url').click()
    await a.ui.locator('#url').fill(site.origin + '/')
    await a.ui.locator('#url').press('Enter')
    const pg = await a.find(site.origin + '/')
    await until(async () => (await cur()).title === 'Test shop', 'the title')
    assert.equal(await pg.evaluate(() => window.adRan), false)
    assert.doesNotMatch(await pg.evaluate(() => navigator.userAgent), /electron|quantum/i)
    assert.equal(await pg.evaluate(() => getComputedStyle(document.querySelector('.adsbygoogle')).display), 'none')
    await until(async () => (await cur()).blocked >= 1, 'the Shields count')
  })

  await step('web pages have no way into the app', async () => {
    const pg = await a.find(site.origin + '/')
    assert.equal(await pg.evaluate(() => typeof window.quantum), 'undefined')
    await pg.evaluate(() => { location.href = 'quantum://settings/' }).catch(() => {})
    await wait(500)
    assert.equal((await cur()).url, site.origin + '/')
  })

  await step('a page can\'t open a window by itself, a click can', async () => {
    const pg = await open('/?pop')
    await wait(1200)
    assert.equal((await a.state()).tabs.length, 1, 'pop-up without a click')
    await pg.locator('#pop').click()
    await until(async () => (await cur()).title === 'Second page with opener', 'the clicked window')
    await a.call('tab', 'close', (await cur()).id)
    await pg.locator('#blank').click()
    await until(async () => (await cur()).url.endsWith('/two'), 'the link in a new tab')
    assert.equal((await a.state()).tabs.length, 2)
    await a.call('tab', 'close', (await cur()).id)
    assert.equal((await a.state()).tabs.length, 1)
  })

  await step('bookmark, playlist and history', async () => {
    await open('/two')
    await a.call('action', 'bookmark')
    assert.equal((await a.state()).bookmarked, true)
    a.call('action', 'add-playlist')
    await a.layer.getByPlaceholder('New playlist').fill('Tamil songs')
    await press('Create')
    await until(async () => (await a.call('playlists'))[0]?.items.length === 1, 'the playlist')
    await until(async () => (await a.call('history', 'second', 10)).length === 1, 'the history entry')
    await a.call('action', 'history')
    const h = await a.find('quantum://history/')
    await h.getByText('Second page').first().waitFor()
    await h.getByPlaceholder('Search history').fill('second')
    await until(async () => await h.locator('.item').count() === 1, 'the search result')
    await shot('2-history')
    await a.call('action', 'playlists')
    await (await a.find('quantum://playlists/')).getByText('Tamil songs').waitFor()
    await shot('3-playlists')
  })

  await step('a playlist goes on to the next video by itself', async () => {
    const pl = await a.find('quantum://playlists/')
    for (const c of ['/clip1', '/clip2']) {
      const asked = pl.evaluate((u) => window.quantum.call('playlist-add', 'Clip', u), site.origin + c)
      await a.layer.locator('.pick', { hasText: 'Tamil songs' }).click()
      await asked
    }
    await pl.evaluate(() => window.quantum.call('playlist-play', 'Tamil songs', 1))
    await until(async () => (await cur()).url === site.origin + '/clip1', 'the first clip')
    await until(async () => (await cur()).url === site.origin + '/clip2', 'the next clip', 12000)
    assert.equal((await a.state()).queue.index, 2)
    await a.call('action', 'queue-stop')
    await a.call('action', 'playlists')
  })

  await step('suggestions under the address bar', async () => {
    await a.ui.locator('#url').click()
    await a.ui.locator('#url').pressSequentially('second')
    await a.layer.locator('.suggest button').first().waitFor()
    await shot('4-suggestions')
    await a.ui.locator('#url').press('ArrowDown')
    assert.equal(await a.ui.locator('#url').inputValue(), site.origin + '/two')
    await a.ui.locator('#url').press('Enter')
    await until(async () => (await cur()).url === site.origin + '/two', 'the suggestion to open')
  })

  await step('private tab keeps its own cookies and no history', async () => {
    await open('/')
    await a.call('action', 'private-tab')
    await until(async () => (await cur()).private, 'the private tab')
    await a.call('go', site.origin + '/article')
    const pg = await until(() => a.pages().find((p) => p.url() === site.origin + '/article'), 'the private page')
    assert.equal(await pg.evaluate(() => document.cookie), '')
    await shot('5-private')
    await wait(1500)
    assert.equal((await a.call('history', 'article', 10)).length, 0)
    await a.call('tab', 'close', (await cur()).id)
    assert.equal((await a.state()).tabs.some((t) => t.private), false)
  })

  await step('a PIN locks private tabs when the window is minimised', async () => {
    const set = await until(() => a.pages().find((p) => /^quantum:\/\/(?!ui)/.test(p.url())), 'a Quantum screen')
    const asked = set.evaluate(() => window.quantum.call('set-pin'))
    await a.layer.locator('input').fill('2468'); await press('Save'); await asked
    await a.call('action', 'private-tab')
    await until(async () => (await cur()).private, 'the private tab')
    if (process.platform === 'win32') {
      await require('./shot').minimise(a.child.pid)
      await a.layer.getByText('Private tabs are locked').waitFor()
      await a.layer.locator('input').fill('1111'); await press('Unlock')
      await question('That PIN is not right')
      await a.layer.locator('input').fill('2468'); await press('Unlock')
      await until(async () => !(await a.state()).locked, 'the unlock')
    }
    await a.call('tab', 'close', (await cur()).id)
    await set.evaluate(() => window.quantum.call('set', 'lockPrivateTabs', false))
  })

  await step('reader, night mode, find and zoom', async () => {
    const pg = await open('/article')
    await a.call('action', 'reader')
    await until(async () => (await cur()).reader, 'the reader')
    assert.equal(await pg.locator('nav').count(), 0)
    await shot('6-reader')
    await a.call('action', 'night'); await a.call('action', 'night')
    await open('/')
    await a.call('action', 'find')
    await a.ui.locator('#findtext').fill('quantum')
    await until(async () => (await a.ui.locator('#count').textContent()) === '1 of 2', 'the match count')
    await a.ui.locator('#findclose').click()
  })

  await step('menu with six main buttons', async () => {
    await a.ui.locator('#menu').click()
    await a.layer.locator('.six button').first().waitFor()
    assert.equal(await a.layer.locator('.six button').count(), 6)
    await shot('7-menu')
    await a.layer.getByText('More', { exact: true }).click()
    await a.layer.getByText('Quantum', { exact: false }).first().isVisible()
    await shot('8-menu-more')
    await a.ui.locator('#menu').click()
  })

  await step('VPN button shows what Windows says', async () => {
    await a.ui.locator('#vpn').click()
    await a.layer.getByText('Open Windows VPN settings').waitFor()
    if (process.platform === 'win32') {
      const v = await until(async () => { const s = (await a.state()).vpn; return s.checked && s }, 'the answer from Windows')
      assert.equal(v.connected, process.env.EXPECT_VPN === '1', JSON.stringify(v))
      if (process.env.VPN_PROFILE) assert.ok(v.profiles.some((p) => p.name === process.env.VPN_PROFILE), JSON.stringify(v))
    }
    await shot('9-vpn')
    await a.ui.locator('#vpn').click()
  })

  await step('a download from a page asks first and uses several connections', async () => {
    const pg = await open('/')
    await pg.locator('#film').click()
    await question('Download this file?')
    await wait(900)
    await shot('10-ask')
    await press('Download')
    await a.call('action', 'downloads')
    await until(async () => (await byName('film.iso'))?.connections >= 4, 'four connections')
    await shot('11-downloading')
  })

  await step('pause, close the app, open it and go on from the same place', async () => {
    const id = (await byName('film.iso')).id
    await until(async () => (await byName('film.iso')).received > 5e6, '5 MB')
    await a.call('download-pause', id)
    await until(async () => { const i = await byName('film.iso'); return i.state === 'paused' && !i.connections }, 'the pause')
    const at = (await byName('film.iso')).received
    assert.ok(at < site.files.film.length)
    assert.equal(await a.close(), true, 'the app closes by itself')
    const seen = site.stats['/files/film.iso'].ranges.length
    a = await start()
    await until(cur, 'a tab')
    const i = await byName('film.iso')
    assert.equal(i.state, 'paused')
    assert.ok(i.received >= at, `${i.received} of ${at} kept`)
    await a.call('download-resume', id)
    const done = await finished('film.iso')
    assert.equal(sha(fs.readFileSync(done.path)), sha(site.files.film))
    assert.ok(site.stats['/files/film.iso'].ranges.slice(seen).every(([from]) => from > 0), 'nothing came in twice')
    if (process.platform === 'win32') assert.match(fs.readFileSync(done.path + ':Zone.Identifier', 'utf8'), /ZoneId=3/)
  })

  await step('opens on the home screen again, with the old tab kept', async () => {
    const s = await a.state()
    assert.equal(s.tabs.find((t) => t.id === s.current).title, 'Home')
    assert.ok(s.tabs.some((t) => t.url === site.origin + '/'), JSON.stringify(s.tabs.map((t) => t.url)))
  })

  await step('form, in-page and one-time downloads', async () => {
    await (await a.find('quantum://home/')).evaluate(() => window.quantum.call('set', 'askBeforeDownload', false))
    const pg = await open('/')
    await pg.locator('#blob').click()
    assert.equal(fs.readFileSync((await finished('made.txt')).path, 'utf8'), 'made in the page')
    await pg.locator('#send').click()
    assert.equal(sha(fs.readFileSync((await finished('bill.pdf')).path)), sha(site.files.bill))
    await pg.locator('#once').click()
    assert.equal(sha(fs.readFileSync((await finished('once.zip')).path)), sha(site.files.bill))
  })

  await step('links pasted in, with a Tamil file name', async () => {
    a.call('action', 'download-link')
    await a.layer.locator('textarea').fill(site.origin + '/files/report.pdf\nhttps://www.youtube.com/watch?v=abc')
    await press('Download')
    const i = await finished('தமிழ் report.pdf')
    assert.equal(path.basename(path.dirname(i.path)), 'Documents')
    assert.equal(sha(fs.readFileSync(i.path)), sha(site.files.report))
    assert.equal((await list()).some((x) => x.url.includes('youtube')), false)
  })

  await step('a page with a video file offers the download button', async () => {
    await open('/video')
    await until(async () => (await cur()).media === 1, 'the video to be seen')
    const pill = await a.find('quantum://ui/pill')
    await until(async () => (await pill.locator('#get').textContent()) === 'Download video', 'the button')
    await shot('12-video')
    await pill.locator('#get').click()
    await finished('holiday.mp4')
  })

  await step('tab pictures, downloads list and settings', async () => {
    await a.ui.locator('#grid').click()
    await a.layer.locator('.cardt').first().waitFor()
    await shot('13-tabs')
    await a.ui.locator('#grid').click()
    await a.call('action', 'downloads'); await (await a.find('quantum://downloads/')).getByText('holiday.mp4').waitFor(); await shot('14-downloads')
    await a.call('action', 'settings'); await (await a.find('quantum://settings/')).getByText('Search engine').waitFor(); await shot('15-settings')
  })

  await step('closes by itself', async () => assert.equal(await a.close(), true))
  if (failed) console.log('--- app log\n' + a.log().split('\n').filter((l) => !/dbus|node_bindings/.test(l)).slice(-40).join('\n'))
  site.close()
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 })
  console.log(failed ? `${failed} failed` : 'all passed')
  process.exit(failed ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
