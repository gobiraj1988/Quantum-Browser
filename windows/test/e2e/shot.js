'use strict'
const { execFile } = require('child_process')
const run = (f, a) => new Promise((ok, no) => execFile(f, a, { windowsHide: true, timeout: 20000 }, (e) => (e ? no(e) : ok())))

/** Picture of the whole screen, so that the window frame and every layer are in it. */
function screen(file) {
  if (process.platform !== 'win32') return run('import', ['-window', 'root', file])
  return run('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${file.replace(/'/g, "''")}')`])
}
module.exports = { screen }
