'use strict'
const { execFile } = require('child_process')
const run = (f, a) => new Promise((ok, no) => execFile(f, a, { windowsHide: true, timeout: 20000 }, (e) => (e ? no(e) : ok())))

/** Picture of the whole screen, so that the window frame and every layer are in it. */
function screen(file) {
  if (process.platform !== 'win32') return run('import', ['-window', 'root', file])
  return run('powershell.exe', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object System.Drawing.Bitmap $b.Width,$b.Height; $g=[System.Drawing.Graphics]::FromImage($i); $g.CopyFromScreen(0,0,0,0,$i.Size); $i.Save('${file.replace(/'/g, "''")}')`])
}
/** Minimises the app's window and brings it back, as a person would. */
function minimise(pid) {
  return run('powershell.exe', ['-NoProfile', '-Command', `Add-Type -Name W -Namespace Q -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);'; $h=(Get-Process -Id ${Number(pid)}).MainWindowHandle; [Q.W]::ShowWindow($h, 6); Start-Sleep -Milliseconds 700; [Q.W]::ShowWindow($h, 9)`])
}
module.exports = { screen, minimise }
