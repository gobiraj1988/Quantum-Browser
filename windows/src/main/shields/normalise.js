'use strict'
const DOMAIN = /^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/i

/** Turns hosts-file lines ("0.0.0.0 ads.example") and plain domains into "||ads.example^" rules. */
function normalise(text) {
  return text.split(/\r?\n/).map((raw) => {
    const line = raw.trim()
    const hosts = /^(?:0\.0\.0\.0|127\.0\.0\.1)\s+(\S+)/.exec(line)
    const d = hosts ? hosts[1] : line
    if (!DOMAIN.test(d)) return hosts ? '' : line
    return d === '0.0.0.0' || d === 'localhost.localdomain' ? '' : `||${d}^`
  }).join('\n')
}

module.exports = { normalise }
