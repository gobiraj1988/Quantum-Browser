'use strict'
const os = require('os')
const { execFile } = require('child_process')
const { EventEmitter } = require('events')

/**
 * Shows whether Windows is connected to a VPN. Quantum has no VPN of its own: pages and downloads use the
 * connection that Windows has, so a VPN connected in Windows covers the browser as well.
 */

// Windows' own VPN profiles, then network adapters of the usual office VPN programs.
const SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$p = @(Get-VpnConnection) + @(Get-VpnConnection -AllUserConnection) | Where-Object { $_ } | ForEach-Object { @{ name = [string]$_.Name; on = ($_.ConnectionStatus -eq 'Connected') } }
$a = @(Get-NetAdapter -IncludeHidden | Where-Object { $_.Status -eq 'Up' } | ForEach-Object { @{ name = [string]$_.Name; desc = [string]$_.InterfaceDescription } })
@{ profiles = @($p); adapters = $a } | ConvertTo-Json -Depth 4 -Compress
`

const VPN_ADAPTER = /anyconnect|cisco secure client|fortinet|fortissl|pangp|globalprotect|juniper|pulse secure|ivanti|sonicwall|check ?point|zscaler|f5 networks|big-ip|netskope|openvpn|tap-windows|wintun|wireguard|tailscale|\bvpn\b|softether|nord|proton|expressvpn|surfshark/i
const NOT_VPN = /^WAN Miniport/i          // always there, VPN or not

/** Turns the script's answer into { connected, names, profiles }. */
function read(json) {
  let d
  try { d = JSON.parse(json) } catch { return null }
  const list = (x) => (Array.isArray(x) ? x : x ? [x] : [])
  const profiles = [...new Map(list(d.profiles).filter((p) => p?.name).map((p) => [p.name, { name: p.name, on: !!p.on }])).values()]
  const names = profiles.filter((p) => p.on).map((p) => p.name)
  for (const a of list(d.adapters)) {
    if (!a || NOT_VPN.test(a.desc) || !VPN_ADAPTER.test(a.desc + ' ' + a.name)) continue
    if (!names.includes(a.name)) names.push(a.name)
  }
  return { connected: names.length > 0, names, profiles }
}

class VpnWatch extends EventEmitter {
  constructor() {
    super()
    this.state = { supported: process.platform === 'win32', checked: false, connected: false, names: [], profiles: [] }
  }

  start() {
    if (!this.state.supported) return
    // Looking at the list of network interfaces is cheap; Windows is asked only when that list changes.
    const look = () => {
      const now = Object.entries(os.networkInterfaces()).map(([n, a]) => n + ':' + a.map((x) => x.address).join(',')).sort().join('|')
      if (now !== this.last) { this.last = now; this.check() }
    }
    look()
    this.timer = setInterval(look, 4000)
    this.timer.unref?.()
  }

  check() {
    if (!this.state.supported) return Promise.resolve(this.state)
    return (this.running ??= new Promise((resolve) => {
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
        { windowsHide: true, timeout: 20000, maxBuffer: 1 << 20 }, (err, out) => {
          const r = err ? null : read(out)
          this.running = null
          this.state = r ? { supported: true, checked: true, ...r } : { ...this.state, checked: !!this.state.checked, failed: true }
          this.emit('change', this.state)
          resolve(this.state)
        })
    }))
  }
}

module.exports = { VpnWatch, read }
