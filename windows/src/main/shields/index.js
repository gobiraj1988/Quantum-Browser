'use strict'
const fs = require('fs')
const path = require('path')
const { Worker } = require('worker_threads')
const { FiltersEngine, Request } = require('@ghostery/adblocker')
const { normalise } = require('./normalise')

const DAY = 24 * 60 * 60 * 1000
const ENGINE_FORMAT = 1

const LISTS = {
  easylist: 'https://easylist.to/easylist/easylist.txt',
  easyprivacy: 'https://easylist.to/easylist/easyprivacy.txt',
  stevenblack: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts',
  adguard_dns: 'https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt',
  peterlowe: 'https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext',
}

/**
 * Hosts that serve video and the player itself. Blocking one leaves the YouTube player on a black screen,
 * so these always load, as in the phone app.
 */
const NEVER_BLOCK = ['googlevideo.com', 'youtube.com', 'youtubei.googleapis.com', 'ytimg.com', 'ggpht.com', 'youtube-nocookie.com']

const TWO_LEVEL = new Set(('co.uk org.uk ac.uk gov.uk com.au net.au org.au co.in net.in org.in gov.in co.jp ne.jp or.jp com.br com.cn com.sg ' +
  'com.my co.nz co.za com.mx com.tr co.kr com.tw com.hk com.sa com.eg com.pk com.ng co.id com.ar com.co com.lk gov.lk edu.lk com.om co.om ' +
  'gov.om edu.om net.om org.om com.qa com.bh com.kw gov.ae github.io blogspot.com appspot.com herokuapp.com vercel.app netlify.app pages.dev web.app').split(' '))

function siteOf(host) {
  const h = String(host || '').toLowerCase().replace(/\.$/, '')
  if (/^[\d.]+$/.test(h) || h.includes(':')) return h
  const l = h.split('.')
  return l.length <= 2 ? h : l.slice(TWO_LEVEL.has(l.slice(-2).join('.')) ? -3 : -2).join('.')
}
const under = (host, d) => host === d || host.endsWith('.' + d)

/** Sites of one company that need each other's cookies to keep you signed in. */
const FAMILIES = [
  ['google.com', 'youtube.com', 'gstatic.com', 'googleusercontent.com', 'googleapis.com', 'googlevideo.com', 'ggpht.com', 'ytimg.com'],
  ['microsoft.com', 'live.com', 'office.com', 'office365.com', 'microsoftonline.com', 'sharepoint.com', 'outlook.com', 'msauth.net', 'windows.net', 'cloud.microsoft'],
  ['facebook.com', 'instagram.com', 'messenger.com', 'fbcdn.net', 'whatsapp.com', 'threads.net'],
]
function sameParty(a, b) {
  const x = siteOf(a), y = siteOf(b)
  return x === y || FAMILIES.some((f) => f.includes(x) && f.includes(y))
}

class Shields {
  /** [download] is (url) => Promise<string>. */
  constructor({ dir, settings, download }) {
    Object.assign(this, { dir, settings, download, rules: 0 })
    this.bundled = path.join(__dirname, 'blocklist.txt')
    this.cache = path.join(dir, `engine-${ENGINE_FORMAT}.bin`)
    try {
      this.engine = FiltersEngine.deserialize(new Uint8Array(fs.readFileSync(this.cache)))
      this.rules = Number(fs.readFileSync(this.cache + '.count', 'utf8')) || 0
    } catch {
      this.engine = FiltersEngine.parse(normalise(fs.readFileSync(this.bundled, 'utf8')), { enableCompression: true })
      this.rules = this.engine.getFilters().networkFilters.length
      this.settings.set('listsUpdated', 0)
    }
  }

  async updateIfOld() {
    if (Date.now() - (this.settings.get('listsUpdated') || 0) > DAY) await this.update().catch((e) => console.warn('[shields]', e.message))
  }

  /** Downloads the public lists and swaps in a new engine. Returns a line to show. */
  update() {
    return (this.updating ??= this.doUpdate().finally(() => { this.updating = null }))
  }

  async doUpdate() {
    const lists = path.join(this.dir, 'lists')
    fs.mkdirSync(lists, { recursive: true })
    const results = await Promise.allSettled(Object.entries(LISTS).map(async ([name, url]) => {
      const text = await this.download(url)
      if (text.length < 2000 || /^\s*</.test(text)) throw new Error(name + ': not a filter list')
      fs.writeFileSync(path.join(lists, name + '.txt'), text)
    }))
    const ok = results.filter((r) => r.status === 'fulfilled').length
    const total = Object.keys(LISTS).length
    if (!ok) return 'The lists could not be downloaded. The ones you have stay on'
    const files = [this.bundled, ...Object.keys(LISTS).map((n) => path.join(lists, n + '.txt')).filter((f) => fs.existsSync(f))]
    const built = await new Promise((resolve, reject) => {
      const w = new Worker(path.join(__dirname, 'worker.js'), { workerData: { files } })
      w.once('message', resolve)
      w.once('error', reject)
      w.once('exit', (code) => reject(new Error('list worker ended with ' + code)))
    })
    this.engine = FiltersEngine.deserialize(built.data)
    this.rules = built.rules
    fs.writeFileSync(this.cache, built.data)
    fs.writeFileSync(this.cache + '.count', String(built.rules))
    this.settings.set('listsUpdated', Date.now())
    return `${ok} of ${total} lists updated, ${built.rules.toLocaleString('en')} rules on`
  }

  up(pageUrl) {
    const host = hostOf(pageUrl)
    return !!host && !this.settings.get('sitesDown')[siteOf(host)]
  }

  /** Should this request of a page be stopped? */
  blocks(url, pageUrl, type = 'other') {
    const mode = this.settings.get('adBlockMode')
    const host = hostOf(url), page = hostOf(pageUrl)
    if (mode === 'OFF' || !host || !page || !this.up(pageUrl)) return false
    if (NEVER_BLOCK.some((d) => under(host, d))) return false
    // Standard mode leaves a site's own requests alone, so sites keep working.
    if (mode === 'STANDARD' && siteOf(host) === siteOf(page)) return false
    return this.engine.match(Request.fromRawDetails({ url, sourceUrl: pageUrl, type: TYPES[type] || 'other' })).match
  }

  /** CSS that hides the empty ad boxes the lists know for this page. */
  css(pageUrl, dom) {
    const host = hostOf(pageUrl)
    if (!host || this.settings.get('adBlockMode') === 'OFF') return ''
    return this.engine.getCosmeticsFilters({
      url: pageUrl, hostname: host, domain: siteOf(host), classes: dom?.classes, ids: dom?.ids, hrefs: [],
      getBaseRules: !dom, getInjectionRules: false, getExtendedRules: false, getRulesFromDOM: !!dom, getRulesFromHostname: !dom,
    }).styles
  }
}

const TYPES = { mainFrame: 'main_frame', subFrame: 'sub_frame', stylesheet: 'stylesheet', script: 'script', image: 'image', font: 'font', object: 'object', xhr: 'xhr', ping: 'ping', media: 'media', webSocket: 'websocket', cspReport: 'csp_report' }

function hostOf(u) { try { const x = new URL(u); return /^(https?|wss?):$/.test(x.protocol) ? x.hostname : '' } catch { return '' } }

module.exports = { Shields, siteOf, sameParty, hostOf, LISTS }
