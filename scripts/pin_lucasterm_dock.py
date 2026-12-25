#!/usr/bin/env python3
"""Pin this repository's LucasTerm.app, replacing an old Lucas shortcut."""

import argparse
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
OLD_BUNDLE = "com.lucas.terminal"
NEW_BUNDLE = "com.lucasterm.desktop"


def backup_dock_preferences(raw: bytes, directory: Path = Path("/private/tmp")) -> Path:
    # Exclusive random creation avoids predictable-name symlink overwrites and
    # keeps the backup private from the moment it is created.
    with tempfile.NamedTemporaryFile(
        dir=directory, prefix="com.apple.dock-before-lucasterm-", suffix=".plist", delete=False
    ) as backup:
        backup.write(raw)
        return Path(backup.name)


def dock_preferences() -> tuple[bytes, dict]:
    raw = subprocess.run(
        ["defaults", "export", "com.apple.dock", "-"],
        check=True,
        capture_output=True,
    ).stdout
    return raw, plistlib.loads(raw)


def replace_shortcut(preferences: dict, app: Path) -> dict:
    entries = preferences.get("persistent-apps", [])
    matches = [
        index for index, entry in enumerate(entries)
        if entry.get("tile-data", {}).get("bundle-identifier") == OLD_BUNDLE
    ]
    if len(matches) > 1:
        raise RuntimeError(f"expected at most one old Lucas Dock shortcut, found {len(matches)}")
    if any(
        entry.get("tile-data", {}).get("bundle-identifier") == NEW_BUNDLE
        for entry in entries
    ):
        if len(matches) > 0:
            raise RuntimeError("Both Lucas and LucasTerm are pinned; refusing to guess")
    new_matches = [
        index for index, entry in enumerate(entries)
        if entry.get("tile-data", {}).get("bundle-identifier") == NEW_BUNDLE
    ]
    if len(new_matches) > 1:
        raise RuntimeError("Multiple LucasTerm Dock shortcuts found")

    target_index = new_matches[0] if new_matches else matches[0] if matches else -1
    old = entries[target_index] if target_index >= 0 else {"tile-data": {"dock-extra": False, "file-type": 41}}
    tile = dict(old.get("tile-data", {}))
    tile["bundle-identifier"] = NEW_BUNDLE
    tile["file-label"] = "LucasTerm"
    file_data = dict(tile.get("file-data", {}))
    file_data["_CFURLString"] = app.resolve().as_uri() + "/"
    file_data["_CFURLStringType"] = 15
    tile["file-data"] = file_data
    # A bookmark created for Lucas would keep resolving to the old app.
    tile.pop("book", None)
    tile.pop("file-mod-date", None)
    replacement = {"tile-type": "file-tile", "tile-data": tile}
    if target_index >= 0:
        entries[target_index] = replacement
    else:
        entries.append(replacement)
    preferences["persistent-apps"] = entries
    return preferences


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--app", type=Path, default=ROOT / "LucasTerm.app")
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if not (args.app / "Contents" / "MacOS" / "LucasTerm").is_file():
        raise SystemExit(f"LucasTerm app not found: {args.app}")

    raw, preferences = dock_preferences()
    updated = replace_shortcut(preferences, args.app)
    if args.dry_run:
        print(f"Ready to pin {args.app.resolve()} and remove any old Lucas shortcut")
        return

    backup = backup_dock_preferences(raw)
    args.app.resolve().touch()
    subprocess.run([
        "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
        "-f", str(args.app.resolve()),
    ], check=True)
    with tempfile.NamedTemporaryFile(suffix=".plist", delete=False) as output:
        output.write(plistlib.dumps(updated))
        temporary = output.name
    try:
        subprocess.run(["defaults", "import", "com.apple.dock", temporary], check=True)
    finally:
        Path(temporary).unlink(missing_ok=True)
    subprocess.run(["killall", "Dock"], check=True)
    _, verification = dock_preferences()
    original = plistlib.loads(raw)
    pinned = [
        entry.get("tile-data", {}) for entry in verification.get("persistent-apps", [])
        if entry.get("tile-data", {}).get("bundle-identifier") == NEW_BUNDLE
    ]
    old = [
        entry for entry in verification.get("persistent-apps", [])
        if entry.get("tile-data", {}).get("bundle-identifier") == OLD_BUNDLE
    ]
    original_others = [
        entry for entry in original.get("persistent-apps", [])
        if entry.get("tile-data", {}).get("bundle-identifier") not in {OLD_BUNDLE, NEW_BUNDLE}
    ]
    verified_others = [
        entry for entry in verification.get("persistent-apps", [])
        if entry.get("tile-data", {}).get("bundle-identifier") not in {OLD_BUNDLE, NEW_BUNDLE}
    ]
    if (len(pinned) != 1 or old or verified_others != original_others
            or pinned[0].get("file-data", {}).get("_CFURLString") != args.app.resolve().as_uri() + "/"):
        raise SystemExit("Dock shortcut verification failed")
    print(f"Pinned LucasTerm to the Dock; backup: {backup}")


if __name__ == "__main__":
    main()
