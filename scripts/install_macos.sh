#!/bin/sh
set -eu
ROOT=$(CDPATH= cd -- "$(/usr/bin/dirname "$0")/.." && pwd)

# Pinned to the verified interpreter on this Mac. Revalidate after moving or upgrading it.
PYTHON=/opt/homebrew/Cellar/python@3.14/3.14.6/Frameworks/Python.framework/Versions/3.14/bin/python3.14
if [ ! -f "$PYTHON" ] || [ ! -x "$PYTHON" ]; then
  printf 'Verified local Python is unavailable; installer did not run.\n' >&2
  exit 1
fi
exec "$PYTHON" -I -B "$ROOT/scripts/install_macos.py" "$@"
