'use strict'
const { execFile } = require('child_process')

let send = null

/**
 * Opens Windows' own voice typing (Win+H) for the box that has the cursor. Windows turns the speech into text,
 * Tamil included when Tamil is the language chosen there. Returns false when the keys couldn't be sent.
 */
function openVoiceTyping() {
  if (process.platform !== 'win32') return false
  try {
    if (!send) {
      const koffi = require('koffi')
      const keybd = koffi.load('user32.dll').func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)')
      send = () => {
        const WIN = 0x5b, H = 0x48, UP = 2
        keybd(WIN, 0, 0, 0); keybd(H, 0, 0, 0); keybd(H, 0, UP, 0); keybd(WIN, 0, UP, 0)
      }
    }
    send()
    return true
  } catch (e) { console.warn('[voice]', e.message); return false }
}

/** Lets a large part file grow only where it is written; without this Windows first fills it with zeros. */
function makeSparse(file) {
  if (process.platform !== 'win32') return Promise.resolve()
  return new Promise((resolve) => execFile('fsutil.exe', ['sparse', 'setflag', file], { windowsHide: true, timeout: 5000 }, () => resolve()))
}

module.exports = { openVoiceTyping, makeSparse }
