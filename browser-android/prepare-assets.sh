#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
dest=browser-android/build/generated/filter-assets
mkdir -p "$dest/engine"
cp -R extension/{lib,models,vendor,offscreen.js} "$dest/engine/"
cp THIRD_PARTY.md "$dest/"
