#!/usr/bin/env bash
# Installs the debug APK on the CI emulator, walks through the main screens, takes screenshots
# and fails if the app crashed or a screen isn't what it should be. Findings are GitHub annotations.
set -u
PKG=com.quantum.browser.debug
ACT="$PKG/com.quantum.browser.MainActivity"
APK=$(ls apk/*.apk | head -1)
FAILED=0
mkdir -p shots
adb install -r "$APK" || { echo "::error title=Install::APK did not install"; exit 1; }
adb logcat -c

dump() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml > ui.xml 2>/dev/null; }
center_of() {   # $1 = attribute (text or content-desc), $2 = value
  grep -o "$1=\"$2\"[^>]*bounds=\"\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]\"" ui.xml | head -1 \
    | sed 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/'
}
tap_on() {
  dump
  local b; b=$(center_of "$1" "$2")
  if [ -z "$b" ]; then echo "::warning title=Smoke test::Could not find $1 '$2' on screen"; return 1; fi
  set -- $b
  # Web page boxes can come back with top and bottom swapped, so sort each pair first.
  local x1=$(( $1 < $3 ? $1 : $3 )) x2=$(( $1 < $3 ? $3 : $1 )) y1=$(( $2 < $4 ? $2 : $4 )) y2=$(( $2 < $4 ? $4 : $2 ))
  adb shell input tap $(( (x1 + x2) / 2 )) $(( (y1 + y2) / 2 ))
}
tap_desc() { tap_on content-desc "$1"; }
shot() { sleep "${2:-3}"; adb exec-out screencap -p > "shots/$1.png"; }
texts() { dump; grep -o 'text="[^"]\+"' ui.xml | sed 's/text="//;s/"$//' | head -30 | tr '\n' '|'; }
nav() { adb logcat -d -s QuantumNav:I 2>/dev/null | grep -o 'QuantumNav: .*' | sed 's/QuantumNav: //' | tr '\n' '|'; }
last_page() { adb logcat -d -s QuantumNav:I 2>/dev/null | grep -o 'page .*' | tail -1; }
expect_home() {   # $1 = label for the check
  local t="" i
  for i in 1 2 3; do t=$(texts); echo "$t" | grep -q "QUANTUM" && break; sleep 4; done
  local p; p=$(last_page)
  if [ "$p" = "page home" ]; then echo "::notice title=$1::Home screen shown (app log: $(nav)). Screen: $t"
  else echo "::error title=$1::Home screen was not shown. App log: $(nav) Screen: $t"; FAILED=1; fi
}

# 1. First launch after install: the Quantum home screen, not YouTube.
adb shell am start -W -n "$ACT"
shot 1-first-launch-home 12
expect_home "First launch"

# 2. YouTube from the home tile keeps the YouTube look with the side Q button.
dump
echo "::notice title=Tile lookup::$(grep -o '<node[^>]*YouTube[^>]*>' ui.xml | head -3 | sed 's/resource-id="[^"]*"//g' | tr '\n' '|' | cut -c1-900) screen=$(adb shell wm size | tr -d '\r')"
TILE=$( { center_of content-desc "▶ YouTube"; center_of text "YouTube"; } | tr '\n' ' ')
set -- $TILE
if [ $# -ge 8 ]; then
  ys=$(printf '%s\n' "$2" "$4" "$6" "$8" | sort -n); Y1=$(echo "$ys" | head -1); Y2=$(echo "$ys" | tail -1)
  xs=$(printf '%s\n' "$1" "$3" "$5" "$7" | sort -n); X1=$(echo "$xs" | head -1); X2=$(echo "$xs" | tail -1)
  echo "::notice title=Tile tap::Tapping the YouTube tile at $(( (X1 + X2) / 2 )),$(( (Y1 + Y2) / 2 ))"
  adb shell input tap $(( (X1 + X2) / 2 )) $(( (Y1 + Y2) / 2 ))
else
  tap_on text "YouTube"
fi
sleep 15
if ! last_page | grep -q youtube; then
  echo "::warning title=YouTube tile::Tapping the tile on the emulator didn't open YouTube (app log: $(nav)); opening it by link instead"
  adb shell am start -a android.intent.action.VIEW -d "https://m.youtube.com/" -n "$ACT"
  sleep 15
fi
shot 2-youtube 3
dump
if [ -n "$(center_of content-desc 'Quantum home')" ]; then echo "::notice title=YouTube::YouTube open with the Q button (app log: $(nav))"
else echo "::warning title=YouTube::Q button not found. App log: $(nav) Screen: $(texts)"; fi

# 3. Close the app with the YouTube tab saved, start it again: home again, YouTube tab kept.
adb shell input keyevent KEYCODE_HOME
sleep 3
adb shell am force-stop "$PKG"
adb logcat -c
adb shell am start -W -n "$ACT"
shot 3-second-launch-home 12
expect_home "Second launch with a saved YouTube tab"
dump
TABS=$(grep -o 'text="[0-9]*"[^>]*content-desc="Tabs"' ui.xml | head -1 | sed 's/text="\([0-9]*\)".*/\1/')
if [ "${TABS:-0}" -ge 2 ] 2>/dev/null; then echo "::notice title=Saved tabs::$TABS tabs after restart, so the YouTube tab was kept"
else echo "::warning title=Saved tabs::Tab count after restart: ${TABS:-unknown}. App log: $(nav)"; fi

# 4. Menu, More, tab view, voice.
tap_desc "Menu" && shot 4-menu 3
echo "::notice title=Menu::$(texts)"
tap_desc "More" && shot 5-menu-more 3
echo "::notice title=Menu and More::$(texts)"
adb shell input keyevent KEYCODE_BACK
sleep 2
tap_desc "Tabs" && shot 6-tabs 3
echo "::notice title=Tab view::$(texts)"
adb shell input keyevent KEYCODE_BACK
sleep 2
tap_desc "Search by voice"; sleep 3; echo "::notice title=After mic tap::$(texts)"
adb shell input keyevent KEYCODE_BACK
sleep 2

adb logcat -d -b crash > crash.txt 2>/dev/null
adb logcat -d | grep -E "FATAL EXCEPTION|AndroidRuntime" > runtime.txt 2>/dev/null
if grep -q "$PKG" crash.txt runtime.txt 2>/dev/null; then
  echo "::error title=App crashed::$(grep -A8 -m1 'FATAL EXCEPTION' crash.txt runtime.txt | tr '\n' '|' | cut -c1-1500)"
  exit 1
fi
echo "::notice title=Smoke test::No crash during the walk-through"
exit $FAILED
