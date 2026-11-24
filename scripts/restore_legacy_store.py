#!/usr/bin/env python3
"""Restore the previous HAMEL 2 store into an empty Lucas store safely."""

import argparse
import datetime
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

STORE_FILES = ("profiles.json", "credentials.json", "credentials.key")


def profile_count(directory: Path) -> int:
    path = directory / "profiles.json"
    if not path.exists():
        return 0
    document = json.loads(path.read_text())
    return len(document.get("profiles") or [])


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path)
    parser.add_argument("--target", type=Path)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    home = Path.home()
    source = args.source or home / "Library" / "Application Support" / "HAMEL 2"
    target = args.target or home / "Library" / "Application Support" / "Lucas"
    count = profile_count(source)
    if count == 0:
        raise SystemExit("The previous store has no saved sessions")
    if profile_count(target) != 0:
        raise SystemExit("Refusing to replace a non-empty Lucas store")
    for name in STORE_FILES:
        if not (source / name).is_file():
            raise SystemExit(f"Missing previous store file: {source / name}")
    running = subprocess.run(
        ["pgrep", "-f", "/Lucas.app/Contents/MacOS/Lucas"],
        capture_output=True,
    )
    if running.returncode == 0:
        raise SystemExit("Close Lucas before restoring its on-disk store")
    if args.dry_run:
        print(f"Ready to restore {count} sessions from {source}; source remains unchanged")
        return

    backup_root = target.parent / "Lucas Backups"
    backup_root.mkdir(parents=True, mode=0o700, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = backup_root / f"before-hamel2-{stamp}"
    stage = Path(tempfile.mkdtemp(prefix=".Lucas-restore-", dir=target.parent))
    try:
        if target.exists():
            shutil.copytree(target, stage, dirs_exist_ok=True)
        for name in STORE_FILES:
            shutil.copy2(source / name, stage / name)
        os.chmod(stage, 0o700)
        if target.exists():
            os.rename(target, backup)
        try:
            os.rename(stage, target)
        except Exception:
            if backup.exists() and not target.exists():
                os.rename(backup, target)
            raise
    finally:
        if stage.exists():
            shutil.rmtree(stage)
    if profile_count(target) != count:
        raise SystemExit("Restored session count verification failed")
    for name in STORE_FILES:
        if (source / name).read_bytes() != (target / name).read_bytes():
            raise SystemExit(f"Restored file verification failed: {name}")
    print(f"Restored {count} sessions; previous Lucas store: {backup}")


if __name__ == "__main__":
    main()
