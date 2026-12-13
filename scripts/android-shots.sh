#!/usr/bin/env bash
# Screenshots of the Android app on a running emulator (the Android workflow's `shots` job, reactivecircus/android-emulator-runner).
# Usage: scripts/android-shots.sh <apk> <out dir>. The app starts in its in-app demo (`--ez demo true`) and opens a page
# (`--es open <page>`); nothing leaves the emulator.
set -euo pipefail
apk="$1"; out="$2"
pkg=dev.taskdesk.mobile
mkdir -p "$out"
adb wait-for-device
adb install -r "$apk"
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0

shot() { adb shell screencap -p "/sdcard/$1.png"; adb pull "/sdcard/$1.png" "$out/$1.png" >/dev/null; }
# Taps the element whose accessibility text starts with $1 (uiautomator dump).
tap() {
  for _ in $(seq 1 15); do tap_once "$1" && return 0; sleep 3; done
  echo "no element: $1" >&2; return 1
}
tap_once() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null
  adb pull /sdcard/ui.xml "$out/ui.xml" >/dev/null
  local x y; read -r x y < <(python3 - "$out/ui.xml" "$1" <<'PY'
import re, sys
xml = open(sys.argv[1], encoding="utf8").read()
for m in re.finditer(r'<node[^>]*content-desc="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml):
    if m.group(1).startswith(sys.argv[2]):
        a, b, c, d = map(int, m.groups()[1:])
        print((a + c) // 2, (b + d) // 2)
        break
else:
    sys.exit(1)
PY
  )
  [ -n "$x" ] || return 1
  adb shell input tap "$x" "$y"
}

launch() {
  adb shell am force-stop "$pkg"
  adb shell am start -n "$pkg/.MainActivity" --ez demo true --es open devices
  # The map is there once the dump names "This device" (the emulator can be slow to start the app).
  for _ in $(seq 1 20); do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null && adb pull /sdcard/ui.xml "$out/ui.xml" >/dev/null && grep -q 'This device' "$out/ui.xml" && break
    sleep 3
  done
  sleep 2
}
launch
shot 1-environments-map
# The details sit under the map: scroll from the strip below it (a drag on the map moves the map).
down() { adb shell input swipe 540 2250 540 900 400; sleep 1; }
tap "Build server" ; sleep 1
down
shot 2-environments-map-details
launch
tap "Old box" ; sleep 1
down
shot 3-environments-map-offline
rm -f "$out/ui.xml"
