#!/usr/bin/env bash
# Installs the debug APK on the CI emulator, walks through the main screens, takes screenshots
# and fails if the app crashed. Findings are written as GitHub annotations.
set -u
PKG=com.quantum.browser.debug
APK=$(ls apk/*.apk | head -1)
mkdir -p shots
adb install -r "$APK" || { echo "::error title=Install::APK did not install"; exit 1; }
adb logcat -c

dump() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml > ui.xml 2>/dev/null; }
tap_desc() {
  dump
  local b
  b=$(grep -o "content-desc=\"$1\"[^>]*bounds=\"\[[0-9]*,[0-9]*\]\[[0-9]*,[0-9]*\]\"" ui.xml | head -1 \
      | sed 's/.*bounds="\[\([0-9]*\),\([0-9]*\)\]\[\([0-9]*\),\([0-9]*\)\]".*/\1 \2 \3 \4/')
  if [ -z "$b" ]; then echo "::warning title=Smoke test::Could not find '$1' on screen"; return 1; fi
  set -- $b
  adb shell input tap $(( ($1 + $3) / 2 )) $(( ($2 + $4) / 2 ))
}
shot() { sleep "${2:-3}"; adb exec-out screencap -p > "shots/$1.png"; }
texts() { dump; grep -o 'text="[^"]\+"' ui.xml | sed 's/text="//;s/"$//' | head -30 | tr '\n' '|'; }

adb shell am start -W -n "$PKG/com.quantum.browser.MainActivity"
shot 1-start-youtube 25
echo "::notice title=After start::$(texts)"
tap_desc "Quantum home" && shot 2-home 5
echo "::notice title=Home screen::$(texts)"
tap_desc "Menu" && shot 3-menu 3
echo "::notice title=Menu::$(texts)"
tap_desc "More" && shot 4-menu-more 3
echo "::notice title=Menu, More::$(texts)"
adb shell input keyevent KEYCODE_BACK
sleep 2
tap_desc "Tabs" && shot 5-tabs 3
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
