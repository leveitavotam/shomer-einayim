#!/usr/bin/env bash
set -euo pipefail
adb shell dumpsys webviewupdate
adb shell wm size 540x960
adb shell wm density 180
adb logcat -s AndroidFilter:I chromium:I AndroidRuntime:E > "$RUNNER_TEMP/android-filter-log.txt" &
log_pid=$!
show_logs() {
  kill "$log_pid" 2>/dev/null || true
  tail -100 "$RUNNER_TEMP/android-filter-log.txt"
}
trap show_logs EXIT
gradle -p browser-android connectedDebugAndroidTest
