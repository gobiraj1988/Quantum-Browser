'use strict'
// A look at the real internet: filter lists, big sites and a real file over HTTPS. Usage: node test/e2e/online.js [exe]
const fs = require('fs')
const os = require('os')
const path = require('path')
const { launch, until, wait, fromSource } = require('./driver')
const { sha } = require('../helpers/file-server')

const exe = process.argv[2]
const shots = process.env.SHOTS || path.join(os.tmpdir(), 'quantum-shots')
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'quantum-online-'))
fs.mkdirSync(shots, { recursive: true }); fs.mkdirSync(path.join(work, 'quantum'), { recursive: true })
fs.writeFileSync(path.join(work, 'quantum', 'settings.json'), JSON.stringify({ downloadFolder: path.join(work, 'Downloads'), askBeforeDownload: false }))

let bad = 0
async function step(name, fn) { try { console.log(`ok    ${name}: ${await fn()}`) } catch (e) { bad++; console.log(`FAIL  ${name}: ${e.message.split('\n')[0]}`) } }

async function main() {
  const a = await launch({ ...(exe ? { exe, args: [] } : fromSource()), dataDir: work, port: 9444 })
  const cur = async () => { const s = await a.state(); return s.tabs.find((t) => t.id === s.current) }
  await until(cur, 'a tab')
  const home = await a.find('quantum://home/')
  await step('filter lists', () => home.evaluate(() => window.quantum.call('update-lists')))
  for (const [n, url] of [['youtube', 'https://www.youtube.com/'], ['news', 'https://www.bbc.com/news'], ['wikipedia', 'https://ta.wikipedia.org/']]) {
    await step(n, async () => {
      await a.call('go', url)
      await until(async () => { const t = await cur(); return !t.loading && t.url.startsWith('https') && t }, 'the page', 40000)
      await wait(4000)
      await require('./shot').screen(path.join(shots, `online-${n}.png`)).catch(() => {})
      const t = await cur()
      if (t.title === 'Page not opened') throw new Error('not opened')
      return `"${t.title}", ${t.blocked} blocked`
    })
  }
  await step('a YouTube video plays', async () => {
    await a.call('go', 'https://www.youtube.com/watch?v=aqz-KE-bpKQ')
    const pg = await a.find('https://www.youtube.com/watch', 40000)
    const at = await until(() => pg.evaluate(() => { const v = document.querySelector('video'); return v && v.currentTime > 3 && !document.querySelector('.ad-showing') && v.currentTime }), 'the video to run', 45000)
      .catch(async (e) => { await require('./shot').screen(path.join(shots, 'online-video.png')).catch(() => {}); throw e })
    await require('./shot').screen(path.join(shots, 'online-video.png')).catch(() => {})
    await a.call('action', 'download-video'); await wait(800)
    const note = await (await a.find('quantum://ui/note')).locator('#text').textContent()
    if (!/terms/.test(note) || (await a.call('downloads-live')).items.length) throw new Error('YouTube download was not refused: ' + note)
    return `at ${at.toFixed(1)} s, and no download is offered`
  })
  if (process.platform === 'win32') await step('the microphone button opens Windows voice typing', async () => {
    await a.call('go', 'quantum://home'); await wait(1500)
    await (await a.find('quantum://home/')).locator('#mic').click(); await wait(3500)
    await require('./shot').screen(path.join(shots, 'online-voice.png')).catch(() => {})
    const note = await (await a.find('quantum://ui/note')).locator('#text').textContent()
    if (/Windows key/.test(note)) throw new Error('the keys could not be sent')
    return 'keys sent, see the picture'
  })
  await step('real file over HTTPS', async () => {
    const base = 'https://nodejs.org/dist/v22.11.0/', file = 'node-v22.11.0-win-x64.zip'
    const want = (await (await fetch(base + 'SHASUMS256.txt')).text()).split('\n').find((l) => l.endsWith(file)).split(' ')[0]
    await a.call('set', 'speedLimitKB', 8192)
    await a.call('go', base + file)
    let peak = 0
    const t0 = Date.now()
    const i = await until(async () => { const x = (await a.call('downloads-live')).items[0]; peak = Math.max(peak, x?.connections || 0); if (x?.state === 'error') throw new Error(x.error); return x?.state === 'completed' && x }, 'the file', 90000)
    if (sha(fs.readFileSync(i.path)) !== want) throw new Error('the checksum is wrong')
    return `${(i.size / 2 ** 20).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(1)} s, ${peak} connections, checksum right`
  })
  await a.close()
  process.exit(bad ? 1 : 0)
}
main().catch((e) => { console.error(e); process.exit(1) })
