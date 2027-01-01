'use strict'
// Starts Quantum (from source or installed) and drives it over the DevTools protocol, the way a person would.
const { spawn } = require('child_process')
const http = require('http')
const path = require('path')
const { chromium } = require('playwright-core')

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, what, ms = 30000) {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) { try { const v = await fn(); if (v) return v } catch (e) { last = e } await wait(150) }
  throw new Error(`timed out: ${what}${last ? ' (' + last.message.split('\n')[0] + ')' : ''}`)
}

async function launch({ exe, args = [], dataDir, port = 9333, env = {} }) {
  const all = [...args, `--remote-debugging-port=${port}`, `--user-data-dir=${dataDir}`]
  const child = spawn(exe, all, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } })
  let log = ''
  child.stdout.on('data', (d) => { log += d }); child.stderr.on('data', (d) => { log += d })
  const exited = new Promise((r) => child.once('exit', r))
  await until(() => new Promise((resolve) => http.get(`http://127.0.0.1:${port}/json/version`, (r) => { r.resume(); resolve(true) }).on('error', () => resolve(false))), 'the app to start', 60000)
  const cdp = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
  const pages = () => cdp.contexts().flatMap((c) => c.pages())
  const find = (part, ms) => until(() => pages().find((p) => p.url().startsWith(part)), 'page ' + part, ms)
  const ui = await find('quantum://ui/toolbar')
  const layer = await find('quantum://ui/layer')
  return {
    child, pages, find, ui, layer, log: () => log,
    call: (name, ...a) => ui.evaluate(([n, x]) => window.quantum.call(n, ...x), [name, a]),
    state: () => ui.evaluate(() => window.quantum.call('state')),
    async close() {
      await wait(1200)
      // Closing the window is how a person leaves; the app then saves and ends by itself.
      if (process.platform === 'win32') spawn('taskkill', ['/PID', String(child.pid)], { windowsHide: true })
      else await ui.evaluate(() => window.close()).catch(() => {})
      const ok = await Promise.race([exited.then(() => true), wait(15000).then(() => false)])
      if (!ok) child.kill()
      await cdp.close().catch(() => {})
      return ok
    },
  }
}

const fromSource = () => ({ exe: require('electron'), args: [path.join(__dirname, '../..'), ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] })
module.exports = { launch, until, wait, fromSource }
