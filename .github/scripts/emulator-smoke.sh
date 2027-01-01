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
  adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
}
tap_desc() { tap_on content-desc "$1"; }
shot() { sleep "${2:-3}"; adb exec-out screencap -p > "shots/$1.png"; }
texts() { dump; grep -o 'text="[^"]\+"' ui.xml | sed 's/text="//;s/"$//' | head -30 | tr '\n' '|'; }
expect_home() {   # $1 = label for the check
  local t; t=$(texts)
  if echo "$t" | grep -q "QUANTUM"; then echo "::notice title=$1::Home screen shown. $t"
  else echo "::error title=$1::Home screen was not shown. Screen had: $t"; FAILED=1; fi
}

# 1. First launch after install: the Quantum home screen, not YouTube.
adb shell am start -W -n "$ACT"
shot 1-first-launch-home 12
expect_home "First launch"

# 2. YouTube from the home tile keeps the YouTube look with the side Q button.
tap_on text "YouTube"
shot 2-youtube-from-tile 20
dump
if [ -n "$(center_of content-desc 'Quantum home')" ]; then echo "::notice title=YouTube from tile::YouTube opened with the Q button"
else echo "::warning title=YouTube from tile::Q button not found. Screen had: $(texts)"; fi

# 3. Close the app with the YouTube tab saved, start it again: home again, YouTube tab kept.
adb shell input keyevent KEYCODE_HOME
sleep 3
adb shell am force-stop "$PKG"
adb shell am start -W -n "$ACT"
shot 3-second-launch-home 12
expect_home "Second launch with a saved YouTube tab"
dump
TABS=$(grep -o 'text="[0-9]*"[^>]*content-desc="Tabs"' ui.xml | head -1 | sed 's/text="\([0-9]*\)".*/\1/')
echo "::notice title=Saved tabs::Tab count after restart: ${TABS:-unknown}"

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
