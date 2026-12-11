"""Restricted file operations for the SSH release publisher (Linux server)."""

import base64
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import sys

MAX_MANIFEST = 2 * 1024 * 1024
CHANNEL_FEEDS = {
    "tauri": "desktop-update-tauri.json",
    "tauri-acceptance": "desktop-update-tauri.acceptance.json",
}


def fingerprint(path):
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError("Release object must be a regular file")
    digest, size = hashlib.sha256(), 0
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            size += len(chunk)
            digest.update(chunk)
    return {"size": size, "sha256": digest.hexdigest()}


def directory(path, *, create=False, mode=0o755):
    for parent in [*reversed(path.parents), path]:
        if parent.is_symlink():
            raise ValueError("Release directories cannot be symlinks")
    if create:
        existed = path.exists()
        path.mkdir(mode=mode, parents=True, exist_ok=True)
        if not existed:
            os.chmod(path, mode)
    if not path.is_dir():
        raise ValueError("Release directory does not exist")
    return path


def object_path(root, key, feed):
    parsed = PurePosixPath(key)
    parts = parsed.parts
    if (str(parsed) != key or len(parts) not in (2, 3) or parts[0] != "vetra"
            or any(not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", part) for part in parts)):
        raise ValueError("Invalid release object path")
    if len(parts) == 2 and parts[1] != feed:
        raise ValueError("Only the latest feed is stored at the root")
    if len(parts) == 3 and not (re.fullmatch(r"v\d+\.\d+\.\d+", parts[1]) or parts[1] == "latest-backups"):
        raise ValueError("Invalid release version directory")
    target = root.joinpath(*parts[1:])
    if target.parent != root and target.parent.exists():
        directory(target.parent)
    if target.is_symlink():
        raise ValueError("Release objects cannot be symlinks")
    return target


def execute(request):
    root = Path(request["root"])
    if not root.is_absolute() or ".." in root.parts or root == Path(root.anchor):
        raise ValueError("An explicit absolute release directory is required")
    channel = request["channel"]
    feed = CHANNEL_FEEDS[channel]
    root = root / channel
    directory(root)
    command = request["command"]
    if command == "probe":
        version = request["version"]
        if not re.fullmatch(r"v\d+\.\d+\.\d+", version):
            raise ValueError("Invalid release version")
        if not os.access(root, os.W_OK | os.X_OK):
            raise ValueError("Release directory is not writable")
        return {"version_exists": (root / version).exists() or (root / version).is_symlink()}
    if command in ("prepare", "discard"):
        token = request["token"]
        if not re.fullmatch(r"[a-f0-9]{32}", token):
            raise ValueError("Invalid upload token")
        incoming = directory(root / ".incoming", create=True, mode=0o700)
        if command == "discard":
            (incoming / token).unlink(missing_ok=True)
        return {"ok": True}
    target = object_path(root, request["key"], feed)
    if command in ("stat", "get"):
        try:
            if command == "stat":
                return {"object": fingerprint(target)}
            if not stat.S_ISREG(target.lstat().st_mode) or target.stat().st_size > MAX_MANIFEST:
                raise ValueError("Invalid manifest file")
            content = target.read_bytes()
            if len(content) > MAX_MANIFEST:
                raise ValueError("Manifest is too large")
            return {"content": base64.b64encode(content).decode(), "sha256": hashlib.sha256(content).hexdigest()}
        except FileNotFoundError:
            return {"object": None}
    if command != "put":
        raise ValueError("Unknown release operation")
    token = request["token"]
    if not re.fullmatch(r"[a-f0-9]{32}", token):
        raise ValueError("Invalid upload token")
    incoming = directory(root / ".incoming") / token
    if fingerprint(incoming) != request["expected"]:
        raise ValueError("Uploaded object size/hash mismatch")
    expected_previous = request.get("etag")
    if expected_previous is not None and request["key"] != f"vetra/{feed}":
        raise ValueError("Version objects cannot be replaced")
    import fcntl
    # Every publisher uses the same lock; latest also compares its previous hash.
    descriptor = os.open(root / ".publish.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "a+b") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        target = object_path(root, request["key"], feed)
        try:
            current = fingerprint(target)["sha256"]
        except FileNotFoundError:
            current = None
        if current != expected_previous:
            return {"written": False}
        directory(target.parent, create=True)
        os.chmod(incoming, 0o644)
        with incoming.open("rb") as source:
            os.fsync(source.fileno())
        if expected_previous is None:
            try:
                os.link(incoming, target)
            except FileExistsError:
                return {"written": False}
            incoming.unlink()
        else:
            os.replace(incoming, target)
        parent_fd = os.open(target.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(parent_fd)
        finally:
            os.close(parent_fd)
        return {"written": True}


if __name__ == "__main__":
    try:
        request = json.loads(base64.b64decode(sys.argv[1], validate=True))
        print(json.dumps(execute(request)))
    except (OSError, ValueError, KeyError, TypeError, IndexError):
        print("Remote release operation failed; inspect the release directory before retrying.", file=sys.stderr)
        sys.exit(1)
