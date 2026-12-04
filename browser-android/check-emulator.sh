#!/usr/bin/env bash
set -euo pipefail
adb shell dumpsys webviewupdate
trap 'adb logcat -d -s AndroidFilter:I chromium:I' EXIT
gradle -p browser-android connectedDebugAndroidTest
