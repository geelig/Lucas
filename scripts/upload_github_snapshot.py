#!/usr/bin/env python3
"""Upload the current tracked source tree through GitHub's Git Data API."""

import argparse
import base64
import concurrent.futures
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time


def api(endpoint: str, payload: dict | None = None) -> dict:
    command = ["gh", "api", endpoint]
    temporary = None
    if payload is not None:
        handle = tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False)
        json.dump(payload, handle, ensure_ascii=False)
        handle.close()
        temporary = handle.name
        command += ["--method", "POST", "--input", temporary]
    try:
        result = subprocess.run(command, check=True, capture_output=True, text=True)
        return json.loads(result.stdout)
    finally:
        if temporary:
            os.unlink(temporary)


def upload_blob(repository: str, path: Path) -> tuple[str, str, str]:
    content = base64.b64encode(path.read_bytes()).decode("ascii")
    payload = {"content": content, "encoding": "base64"}
    last_error = None
    for attempt in range(6):
        try:
            sha = api(f"repos/{repository}/git/blobs", payload)["sha"]
            break
        except subprocess.CalledProcessError as error:
            last_error = error
            if attempt < 5:
                time.sleep(min(60, 5 * 2 ** attempt))
    else:
        detail = (last_error.stderr or "").strip() if last_error else "unknown error"
        raise SystemExit(f"upload_blob failed for {path}: {detail}")
    mode = "100755" if os.access(path, os.X_OK) else "100644"
    return path.as_posix(), mode, sha


def put_api(endpoint: str, payload: dict) -> dict:
    with tempfile.NamedTemporaryFile(mode="w", suffix=".json", delete=False) as handle:
        json.dump(payload, handle, ensure_ascii=False)
        temporary = handle.name
    try:
        result = subprocess.run(["gh", "api", "--method", "PUT", endpoint, "--input", temporary], check=True, capture_output=True, text=True)
        return json.loads(result.stdout)
    finally:
        os.unlink(temporary)


def remote_tree(repository: str, ref: dict | None) -> dict:
    """Map (path, mode) -> blob sha at the branch tip so unchanged files skip upload."""
    if not ref:
        return {}
    commit = api(f"repos/{repository}/git/commits/{ref['object']['sha']}")
    listing = api(f"repos/{repository}/git/trees/{commit['tree']['sha']}?recursive=1")
    if listing.get("truncated"):
        return {}
    return {(entry["path"], entry["mode"]): entry["sha"] for entry in listing["tree"] if entry["type"] == "blob"}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("repository", help="owner/repository")
    parser.add_argument("--branch", default="main")
    parser.add_argument("--message", default="Publish LucasTerm source snapshot")
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument("--orphan", action="store_true", help="Replace the branch with one clean snapshot commit")
    parser.add_argument("--force", action="store_true", help="Allow replacing an existing branch reference")
    args = parser.parse_args()
    records = subprocess.run(["git", "ls-files", "-s", "-z"], check=True, capture_output=True).stdout.decode().split("\0")
    indexed = []
    for record in records:
        if not record:
            continue
        meta, name = record.split("\t", 1)
        mode, sha, _stage = meta.split()
        indexed.append((Path(name), mode, sha))
    if not indexed:
        raise SystemExit("No tracked files to upload")
    clean = not subprocess.run(["git", "status", "--porcelain", "--untracked-files=no"], check=True, capture_output=True, text=True).stdout.strip()
    api(f"repos/{args.repository}")
    existing = None
    try:
        existing = api(f"repos/{args.repository}/git/ref/heads/{args.branch}")
    except subprocess.CalledProcessError:
        existing = None
    current = None
    if not args.orphan:
        current = existing
    if not existing:
        readme = Path("README.md")
        if not readme.is_file():
            raise SystemExit("An empty repository requires README.md for initialization")
        put_api(f"repos/{args.repository}/contents/README.md", {
            "message": "Initial commit",
            "content": base64.b64encode(readme.read_bytes()).decode("ascii"),
            "branch": args.branch,
        })
        existing = api(f"repos/{args.repository}/git/ref/heads/{args.branch}")
        current = existing
    known = remote_tree(args.repository, current) if clean else {}
    pending = [path for path, mode, sha in indexed if known.get((path.as_posix(), mode)) != sha]
    print(f"Uploading {len(pending)} changed files out of {len(indexed)} tracked to {args.repository}")
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, min(args.workers, 8))) as executor:
        entries = list(executor.map(lambda path: upload_blob(args.repository, path), pending))
    fresh = {path: (mode, sha) for path, mode, sha in entries}
    tree = []
    for path, mode, sha in indexed:
        key = path.as_posix()
        if key in fresh:
            mode, sha = fresh[key]
        tree.append({"path": key, "mode": mode, "type": "blob", "sha": sha})
    tree_sha = api(f"repos/{args.repository}/git/trees", {"tree": tree})["sha"]
    commit = {"message": args.message, "tree": tree_sha, "parents": []}
    if current:
        commit["parents"] = [current["object"]["sha"]]
    commit_sha = api(f"repos/{args.repository}/git/commits", commit)["sha"]
    if existing:
        command = ["gh", "api", "--method", "PATCH", f"repos/{args.repository}/git/refs/heads/{args.branch}", "-f", f"sha={commit_sha}"]
        if args.force:
            command += ["-F", "force=true"]
        subprocess.run(command, check=True, capture_output=True)
    else:
        api(f"repos/{args.repository}/git/refs", {"ref": f"refs/heads/{args.branch}", "sha": commit_sha})
    print(api(f"repos/{args.repository}/commits/{commit_sha}")["html_url"])


if __name__ == "__main__":
    main()
