# Quantum Browser for Windows

The Windows version of Quantum: the phone app's look and features on a wide screen, with a downloader that works
the way IDM does. Built with Electron (Chromium). It doesn't use the older desktop code in the root of this repository.

## What's in it

- **Home:** clock, search box, voice typing, shortcut tiles, recent pages and playlists.
- **Shields:** blocks ads and trackers with EasyList, EasyPrivacy, StevenBlack, AdGuard DNS and Peter Lowe's list, refreshed daily.
  HTTPS upgrade, cross-site cookie blocking, cookie-banner hiding, pop-up blocking and fingerprint noise, with a switch for each site.
- **Private tabs:** their own cookies, wiped when the last one closes. A PIN can lock them when the window is minimised.
- **Playlists, searchable history, bookmarks, picture tabs, reader, night mode, search words** such as `yt` and `!w`.
- **Quantum AI:** page summary, Tamil translation and questions, with your own Anthropic key.
- **Downloader:** up to 32 connections for one file, pause and resume (also after a restart), queue, schedule, speed limit,
  a folder for each kind of file, catches downloads from pages, and a button when a page has a direct video or audio file.
- **VPN button:** shows whether Windows is connected to a VPN and opens Windows' VPN settings.

## What it leaves out on purpose

- No video downloads from YouTube, Instagram, Facebook, TikTok or streaming services: their terms don't allow it.
- No VPN service, free proxies or Tor of its own. Quantum uses the connection Windows has, VPN included.
- No getting round DRM or other protection.

## Build and test

```
cd windows
npm ci
npm start              # run from source
npm test               # downloader, filters, address bar, storage
npm run test:app       # drives the whole app against a small local site
npm run dist           # dist/Quantum-Browser-Setup-<version>.exe (on Windows)
```

`.github/workflows/windows.yml` builds the installer on Windows, installs it, runs the app test on the installed
program, uninstalls it and checks that nothing is left behind.

## Code map

```
src/main/main.js           start, one window, which screens may call the app
src/main/browser.js        window, tabs, sessions, permissions, playlists, menu actions
src/main/tab.js            one tab and its page events
src/main/api.js            every call a Quantum screen can make
src/main/shields/          filter engine, lists, page scripts
src/main/downloads/job.js  one file over several connections
src/main/downloads/manager.js  list, queue, schedule, saving
src/main/downloads/catcher.js  takes over downloads from pages
src/main/vpn.js, voice.js  Windows VPN state, Windows voice typing
src/preload/               bridges to the screens; web pages get none
src/ui/                    toolbar, menu layer and the quantum:// screens
```

The installer is not signed, so Windows SmartScreen shows a warning the first time it runs.
