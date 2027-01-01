'use strict'
const path = require('path')
const fs = require('fs')

/** Folder for each kind of file, like IDM's categories. */
const CATEGORIES = {
  Video: ['mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v', 'wmv', 'flv', '3gp', 'mpg', 'mpeg', 'ts'],
  Music: ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac', 'wma'],
  Documents: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'rtf', 'odt', 'ods', 'epub', 'dwg', 'dxf'],
  Compressed: ['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso'],
  Programs: ['exe', 'msi', 'msix', 'appx', 'apk', 'jar', 'bat', 'cmd', 'ps1'],
  Pictures: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'tif', 'tiff', 'heic', 'avif', 'ico'],
}

const MIME_EXT = {
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/flac': 'flac',
  'application/pdf': 'pdf', 'application/zip': 'zip', 'application/x-zip-compressed': 'zip', 'application/x-7z-compressed': '7z',
  'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.android.package-archive': 'apk', 'application/x-msdownload': 'exe',
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg',
  'text/plain': 'txt', 'text/csv': 'csv', 'text/html': 'html',
}

const extOf = (name) => path.extname(name || '').slice(1).toLowerCase()

function categoryOf(name) {
  const ext = extOf(name)
  for (const [cat, exts] of Object.entries(CATEGORIES)) if (exts.includes(ext)) return cat
  return 'Other'
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i

/** Makes a name from a web server safe to use as a Windows file name. Never returns a path. */
function sanitize(name) {
  let n = String(name || '').normalize('NFC')
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')   // control and direction marks
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ').trim()
    .replace(/^\.+/, '').replace(/[. ]+$/, '')
  if (!n) n = 'download'
  if (RESERVED.test(n)) n = '_' + n
  if (n.length > 160) {
    const ext = path.extname(n).slice(0, 12)
    n = n.slice(0, 160 - ext.length).replace(/[. ]+$/, '') + ext
  }
  return n
}

function decode(s) { try { return decodeURIComponent(s) } catch { return s } }

/** File name from a Content-Disposition header (RFC 6266), or null. */
function fromDisposition(header) {
  if (!header) return null
  const ext = /filename\*\s*=\s*([\w-]+)'[^']*'([^;]+)/i.exec(header)
  if (ext) {
    const raw = ext[2].trim().replace(/^"|"$/g, '')
    if (/^utf-?8$/i.test(ext[1])) return decode(raw)
    try { return Buffer.from(unescape(raw), 'latin1').toString('latin1') } catch { /* fall through */ }
  }
  const quoted = /filename\s*=\s*"((?:\\.|[^"\\])*)"/i.exec(header)
  const plain = quoted ? quoted[1].replace(/\\(.)/g, '$1') : /filename\s*=\s*([^;]+)/i.exec(header)?.[1]?.trim()
  if (!plain) return null
  // Header bytes arrive as latin1; many servers put raw UTF-8 there.
  const utf8 = Buffer.from(plain, 'latin1').toString('utf8')
  const best = /[\u0080-\u00ff]/.test(plain) && !utf8.includes('\ufffd') ? utf8 : plain
  return /%[0-9a-f]{2}/i.test(best) ? decode(best) : best
}

function fromUrl(url) {
  try {
    const u = new URL(url)
    const last = decode(u.pathname.split('/').filter(Boolean).pop() || '')
    return last || u.hostname
  } catch { return 'download' }
}

function guessName({ disposition, url, mime, suggested }) {
  const fromHeader = fromDisposition(disposition)
  let name = sanitize(fromHeader || suggested || fromUrl(url))
  const type = String(mime || '').split(';')[0].trim().toLowerCase()
  const want = MIME_EXT[type]
  const known = Object.values(CATEGORIES).some((l) => l.includes(extOf(name)))
  if (want && !known && !(fromHeader && extOf(name)) && extOf(name) !== want) name += '.' + want
  return name
}

/** First free path for the name: "report.pdf", "report (1).pdf" … [taken] covers names reserved by running downloads. */
function uniquePath(dir, name, taken = () => false) {
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let i = 0; ; i++) {
    const p = path.join(dir, i === 0 ? name : `${stem} (${i})${ext}`)
    if (!taken(p) && !fs.existsSync(p)) return p
  }
}

module.exports = { CATEGORIES, categoryOf, sanitize, fromDisposition, fromUrl, guessName, uniquePath, extOf }
