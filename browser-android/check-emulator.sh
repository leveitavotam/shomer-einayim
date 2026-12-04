#!/usr/bin/env bash
set -euo pipefail
adb shell dumpsys webviewupdate
trap 'adb logcat -d -s AndroidFilter:I chromium:E' EXIT
gradle -p browser-android connectedDebugAndroidTest
