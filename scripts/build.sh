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

APP="$ROOT/build/bin/LucasTerm.app"
# Keep intermediate build bundles out of Spotlight/Launchpad so only the
# installed /Applications copy shows up as an app icon.
touch "$ROOT/build/bin/.metadata_never_index"
# Use a LucasTerm-specific icon resource name so macOS cannot reuse the legacy
# iconfile.icns cache after an in-place upgrade.
mv "$APP/Contents/Resources/iconfile.icns" "$APP/Contents/Resources/lucasterm.icns"
/usr/libexec/PlistBuddy -c 'Set :CFBundleIconFile lucasterm' "$APP/Contents/Info.plist"
cp LICENSE NOTICE "$APP/Contents/Resources/"
cp build/THIRD_PARTY_NOTICES.txt "$APP/Contents/Resources/"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

# Never mutate the delivered app in place. LaunchServices can otherwise open
# a half-replaced bundle and report the generic "cannot be opened" error.
delivery="$ROOT/LucasTerm.next.app"
previous="$ROOT/LucasTerm.previous.app"
rm -rf "$delivery" "$previous"
ditto "$APP" "$delivery"
if [ -d "$ROOT/LucasTerm.app" ]; then mv "$ROOT/LucasTerm.app" "$previous"; fi
mv "$delivery" "$ROOT/LucasTerm.app"
rm -rf "$previous"

printf '\nBuilt: %s\n' "$ROOT/LucasTerm.app"
