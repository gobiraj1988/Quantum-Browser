'use strict'
const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const { refusedDownload } = require('./refused')

/**
 * Takes over downloads that start in pages and gives them to the fast downloader.
 *
 * The browser engine's own download is held at the start, not thrown away: some links work only once, or only
 * from inside the page. When the fast downloader can't get the same file, the held one goes on instead.
 */
class Catcher {
  constructor({ manager, settings, postedUrls, onAdded, onRefused }) {
    Object.assign(this, { manager, settings, postedUrls, onAdded, onRefused })
  }

  attach(ses, isPrivate) {
    ses.on('will-download', (event, dl, wc) => {
      const url = dl.getURL()
      const mime = dl.getMimeType()
      const referrer = wc && !wc.isDestroyed() ? pageOf(wc) : ''
      const refused = refusedDownload(url, mime)
      if (refused) { event.preventDefault(); this.onRefused(refused); return }

      const opts = {
        url, mime, referrer, private: isPrivate, filename: dl.getFilename() || undefined, size: dl.getTotalBytes() || null,
        ask: this.settings.get('askBeforeDownload'),
      }
      // Files made inside the page, or that answer a form, exist only in this one download.
      const only = !/^https?:/.test(url) || this.postedUrls.delete(url)
      const temp = path.join(this.manager.folderFor(opts.filename || 'file'), `.${crypto.randomUUID().slice(0, 8)}.qdownload`)
      fs.mkdirSync(path.dirname(temp), { recursive: true })
      dl.setSavePath(temp)

      if (only) { this.onAdded(this.watch(dl, { ...opts, tempPath: temp })); return }

      dl.pause()
      const item = this.manager.add({
        ...opts,
        fallback: (it, err) => {
          if (!err || it.state === 'removed') { dl.cancel(); fs.rm(temp, { force: true }, () => {}); return false }
          if (!['progressing', 'completed'].includes(dl.getState()) && !dl.canResume()) return false
          it.filename = opts.filename || it.filename
          this.manager.place(it, it.dirLocked ? it.dir : undefined)
          this.watch(dl, { ...opts, tempPath: temp, item: it })
          if (dl.getState() === 'progressing') dl.resume()
          return true
        },
      })
      this.onAdded(item)
    })
  }

  /** Follows a download that the browser engine runs itself. */
  watch(dl, opts) {
    const item = this.manager.addNative(opts, { pause: () => dl.pause(), resume: () => dl.resume(), cancel: () => dl.cancel() })
    dl.on('updated', (_e, state) => {
      this.manager.nativeProgress(item, dl.getReceivedBytes(), dl.getTotalBytes())
      if (state === 'interrupted' && dl.canResume() && item.state === 'downloading') dl.resume()
    })
    const done = (_e, state) => {
      this.manager.nativeProgress(item, dl.getReceivedBytes(), dl.getTotalBytes())
      this.manager.nativeDone(item, state === 'completed', state === 'cancelled' ? 'Stopped' : 'The download broke off. Start it again from the page')
    }
    if (dl.getState() === 'completed') done(null, 'completed')      // a small file can be here before the pause
    else dl.once('done', done)
    return item
  }
}

function pageOf(wc) { const u = wc.getURL(); return /^https?:/.test(u) ? u : '' }

module.exports = { Catcher }
