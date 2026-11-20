#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
cd "$ROOT"

go test ./...
cd frontend
npm test
npm run build
cd "$ROOT"
python3 scripts/collect_notices.py
"$HOME/go/bin/wails" build -platform darwin/arm64

APP="$ROOT/build/bin/HAMEL.app"
cp LICENSE NOTICE "$APP/Contents/Resources/"
cp build/THIRD_PARTY_NOTICES.txt "$APP/Contents/Resources/"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
printf '\nBuilt: %s\n' "$APP"
