'use strict'
const fs = require('fs')
const path = require('path')

const DEFAULTS = {
  searchEngine: 'BRAVE',
  adBlockMode: 'STANDARD',          // OFF | STANDARD | AGGRESSIVE
  httpsUpgrade: true,
  fingerprintProtection: true,
  blockThirdPartyCookies: true,
  blockWebRtcLeak: true,
  hideCookieBanners: true,
  cosmeticFiltering: true,
  blockPopups: true,
  sendGpc: true,
  nightMode: false,
  clearOnExit: false,
  restoreTabs: true,
  startWithYouTube: false,
  lockPrivateTabs: false,
  privatePin: '',                   // scrypt salt:hash, never the PIN
  aiKey: '',                        // encrypted by Windows
  sitesDown: {},                    // sites with Shields off
  sitesNoScript: {},
  listsUpdated: 0,
  // Downloader
  downloadFolder: '',
  foldersByType: true,
  askBeforeDownload: true,
  maxConnections: 8,
  maxActive: 3,
  speedLimitKB: 0,
  resumeOnStart: true,
  showVideoButton: true,
  schedule: { enabled: false, start: '02:00', stop: '06:00' },
}

/** What a screen may change, with the check for each value. Anything else is refused. */
const bool = (v) => typeof v === 'boolean'
const int = (a, b) => (v) => Number.isInteger(v) && v >= a && v <= b
const time = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
const EDITABLE = {
  searchEngine: (v) => ['BRAVE', 'DUCKDUCKGO', 'STARTPAGE', 'GOOGLE', 'BING'].includes(v),
  adBlockMode: (v) => ['OFF', 'STANDARD', 'AGGRESSIVE'].includes(v),
  maxConnections: int(1, 32), maxActive: int(1, 10), speedLimitKB: int(0, 10_000_000),
  schedule: (v) => v && bool(v.enabled) && time(v.start) && time(v.stop),
}
for (const [k, v] of Object.entries(DEFAULTS)) if (typeof v === 'boolean') EDITABLE[k] = bool

/** Writes a JSON file so that a crash leaves either the old or the new one, never half. */
function writeJson(file, data) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file + '.tmp', JSON.stringify(data))
    fs.renameSync(file + '.tmp', file)
  } catch (e) { console.warn('[save]', path.basename(file), e.message) }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) ?? fallback } catch { return fallback }
}

class Settings {
  constructor(file) {
    this.file = file
    this.values = { ...structuredClone(DEFAULTS), ...readJson(file, {}) }
  }
  get(k) { return this.values[k] }
  set(k, v) { this.values[k] = v; writeJson(this.file, this.values) }
  /** For changes that come from a screen. */
  edit(k, v) {
    if (!Object.hasOwn(EDITABLE, k) || !EDITABLE[k](v)) return false
    this.set(k, k === 'schedule' ? { enabled: v.enabled, start: v.start, stop: v.stop } : v)
    return true
  }
  /** What screens may read: no PIN hash and no key. */
  forUi() {
    const { aiKey, privatePin, sitesDown, sitesNoScript, ...rest } = this.values
    return { ...rest, hasAiKey: !!aiKey, hasPin: !!privatePin }
  }
}

module.exports = { Settings, DEFAULTS, readJson, writeJson }
