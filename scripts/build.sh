#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

cd frontend
npm test
npm run build
cd "$ROOT"
# main.go embeds frontend/dist, so a clean checkout must build the frontend
# before running Go tests.
go test ./...
node scripts/css-cascade-cases.mjs
python3 -m unittest discover -s scripts -p 'test_*.py'
python3 scripts/generate_icon.py
python3 scripts/collect_notices.py
WAILS_BIN=$(go env GOBIN)
if [ -z "$WAILS_BIN" ]; then WAILS_BIN="$(go env GOPATH)/bin"; fi
"$WAILS_BIN/wails" build -s -platform darwin/arm64

APP="$ROOT/build/bin/Nexio.app"
# Use a Nexio-specific icon resource name so macOS cannot reuse the legacy
# iconfile.icns cache after an in-place upgrade.
mv "$APP/Contents/Resources/iconfile.icns" "$APP/Contents/Resources/nexio.icns"
/usr/libexec/PlistBuddy -c 'Set :CFBundleIconFile nexio' "$APP/Contents/Info.plist"
cp LICENSE NOTICE "$APP/Contents/Resources/"
cp build/THIRD_PARTY_NOTICES.txt "$APP/Contents/Resources/"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

# Never mutate the delivered app in place. LaunchServices can otherwise open
# a half-replaced bundle and report the generic "cannot be opened" error.
delivery="$ROOT/Nexio.next.app"
previous="$ROOT/Nexio.previous.app"
rm -rf "$delivery" "$previous"
ditto "$APP" "$delivery"
if [ -d "$ROOT/Nexio.app" ]; then mv "$ROOT/Nexio.app" "$previous"; fi
mv "$delivery" "$ROOT/Nexio.app"
rm -rf "$previous"

printf '\nBuilt: %s\n' "$ROOT/Nexio.app"
