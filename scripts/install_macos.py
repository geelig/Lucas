"""LucasTerm installer. Requires an exclusive maintenance window and a signed, accepted build."""
import argparse
from contextlib import contextmanager
import ctypes
import errno
import hashlib
import os
from pathlib import Path
import plistlib
import re
import secrets
import signal
import stat
import subprocess
import sys
from time import monotonic

APP = 'LucasTerm.app'
EXECUTABLE = 'LucasTerm'
BUNDLE_ID = 'com.lucasterm.desktop'
VERSION = '3.4.18'
APPLICATIONS = Path('/Applications')
LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
LOCK_NAME = '.LucasTerm.install.lock'
STAGE_PREFIX = '.LucasTerm.installing-'
MAX_ENTRIES = 4096
MAX_DEPTH = 32
MAX_BYTES = 512 * 1024 * 1024
EMPTY = object()


class InstallError(RuntimeError):
    pass


class ChildNotReaped(InstallError):
    pass


class Cancellation:
    def __init__(self):
        self.requested = None

    def record(self, signum, _frame=None):
        # Don't raise asynchronously: mkdir/rename/Popen must finish bookkeeping.
        if self.requested is None:
            self.requested = signum

    def check(self):
        if self.requested is not None:
            raise InstallError(f'cancelled by {signal.Signals(self.requested).name}')

    @contextmanager
    def handlers(self):
        saved = {}
        try:
            for signum in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
                saved[signum] = signal.signal(signum, self.record)
            yield
        finally:
            for signum, old in saved.items():
                signal.signal(signum, old)


def require(ok, message):
    if not ok:
        raise InstallError(message)


def require_runtime():
    require(sys.platform == 'darwin' and sys.version_info >= (3, 11), 'requires macOS and Python 3.11+')
    require(os.geteuid() != 0, 'do not install as root or with sudo')
    require(hasattr(hashlib, 'file_digest') and hasattr(os, 'fchmod') and os.scandir in os.supports_fd and
            os.stat in os.supports_follow_symlinks and
            {os.open, os.stat, os.mkdir, os.unlink, os.rmdir} <= os.supports_dir_fd,
            'required fd-relative filesystem operations unavailable')


@contextmanager
def directory(path, parent=None):
    fd = os.open(path, DIR_FLAGS, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


def ident(info):
    return (info.st_dev, info.st_ino)


def entry(parent, name):
    try:
        return os.stat(name, dir_fd=parent, follow_symlinks=False)
    except FileNotFoundError:
        return None


def identity(info):
    return (info.st_dev, info.st_ino, stat.S_IFMT(info.st_mode)) if info is not None else None


def entry_identity(parent, name):
    return identity(entry(parent, name))


def require_binding(parent, name, expected):
    require(entry_identity(parent, name) == expected, f'identity, type or device changed: {name}')


@contextmanager
def plain_file(parent, name, *, executable=False):
    fd = os.open(name, FILE_FLAGS, dir_fd=parent)
    with os.fdopen(fd, 'rb') as handle:
        info = os.fstat(handle.fileno())
        require(stat.S_ISREG(info.st_mode), f'{name}: expected a regular file')
        if executable:
            require(info.st_mode & 0o111, f'{name}: executable bits are missing')
        yield handle, info


def inspect_bundle(fd, *, expected_sha=None):
    with directory('Contents', fd) as contents:
        with plain_file(contents, 'Info.plist') as (handle, info):
            require(info.st_size <= 1_048_576, 'Info.plist exceeds size limit')
            data = plistlib.loads(handle.read(1_048_577))
            require(isinstance(data, dict) and data.get('CFBundleIdentifier') == BUNDLE_ID and
                    data.get('CFBundleExecutable') == EXECUTABLE and data.get('CFBundlePackageType') == 'APPL',
                    'not the expected LucasTerm application bundle')
        with directory('MacOS', contents) as macos, plain_file(macos, EXECUTABLE, executable=True) as (handle, info):
            if expected_sha is not None:
                require(data.get('CFBundleShortVersionString') == VERSION and data.get('CFBundleVersion') == VERSION,
                        f'expected both version fields to be {VERSION}')
                require(0 < info.st_size <= 128 * 1024 * 1024, 'unexpected LucasTerm executable size')
                digest = hashlib.file_digest(handle, 'sha256').hexdigest()
                require(digest == expected_sha, 'LucasTerm executable differs from the accepted build')


def check_tree(fd, bound):
    """Inventory exactly the names and identities that a cleanup may later delete."""
    device = os.fstat(fd).st_dev
    count = size = 0

    def walk(current, attached, depth):
        nonlocal count, size
        attached()
        require(depth <= MAX_DEPTH, 'bundle exceeds depth limit')
        children = {}
        with os.scandir(current) as entries:
            for child in entries:
                count += 1
                require(count <= MAX_ENTRIES, 'bundle exceeds entry limit')
                name = child.name
                info = entry(current, name)  # fresh, no cached DirEntry stat
                require(info is not None and info.st_dev == device, f'missing or cross-device entry in bundle: {name}')
                expected = identity(info)
                kind = expected[2]
                require(kind in (stat.S_IFDIR, stat.S_IFREG, stat.S_IFLNK), f'non-file entry in bundle: {name}')
                nested = None
                if kind == stat.S_IFDIR:
                    def child_bound():
                        attached()
                        require_binding(current, name, expected)
                    with directory(name, current) as child_fd:
                        require(identity(os.fstat(child_fd)) == expected, f'directory identity changed: {name}')
                        nested = walk(child_fd, child_bound, depth + 1)
                elif kind == stat.S_IFREG:
                    size += info.st_size
                    require(size <= MAX_BYTES, 'bundle exceeds file size budget')
                children[name] = (expected, nested)
        attached()
        return children

    return walk(fd, bound, 0)


def remove_tree(fd, inventory, bound):
    """Only delete inventoried identities, without reopening the cleanup root."""
    device = os.fstat(fd).st_dev
    count = 0

    def walk(current, children, attached, depth):
        nonlocal count
        attached()
        require(depth <= MAX_DEPTH, 'bundle cleanup exceeds depth limit')
        seen = set()
        with os.scandir(current) as entries:
            for child in entries:
                count += 1
                require(count <= MAX_ENTRIES and child.name in children, 'unexpected or excessive entries during cleanup')
                require_binding(current, child.name, children[child.name][0])
                seen.add(child.name)
        require(seen == children.keys(), 'bundle entries changed since cleanup inventory')
        for name, (expected, nested) in children.items():
            def child_bound():
                attached()
                require_binding(current, name, expected)
            require(expected[0] == device, f'cross-device cleanup entry: {name}')
            child_bound()
            if nested is not None:
                with directory(name, current) as child_fd:
                    require(identity(os.fstat(child_fd)) == expected, f'cleanup directory identity changed: {name}')
                    walk(child_fd, nested, child_bound, depth + 1)
                    child_bound()
                    os.rmdir(name, dir_fd=current)
            else:
                require(expected[2] in (stat.S_IFREG, stat.S_IFLNK), f'invalid cleanup entry: {name}')
                os.unlink(name, dir_fd=current)
        attached()

    walk(fd, inventory, bound, 0)


def private_slot(parent, name):
    os.mkdir(name, mode=0o700, dir_fd=parent)
    info = entry(parent, name)
    require(info is not None and stat.S_ISDIR(info.st_mode) and info.st_dev == os.fstat(parent).st_dev and
            info.st_uid == os.geteuid() and not (info.st_mode & 0o077), f'new private directory not confirmed: {name}')
    return identity(info)


def cleanup_stage(parent, stage, name, stage_id, expected_child, parent_bound, old_tree=None):
    """EMPTY means no entries, never 'any identity'. None is intentionally invalid."""
    def stage_bound():
        parent_bound()
        require_binding(parent, name, stage_id)

    stage_bound()
    require(identity(os.fstat(stage)) == stage_id, 'opened staging directory identity changed')
    with os.scandir(stage) as entries:
        names = [row.name for _, row in zip(range(2), entries)]
    if expected_child is EMPTY:
        require(not names, 'expected empty staging slot; unexpected content retained')
    else:
        require(expected_child is not None and names == [APP] and
                expected_child[0] == stage_id[0] and expected_child[2] == stat.S_IFDIR,
                'unrecorded or unexpected staging child; retained')

        def child_bound():
            stage_bound()
            require_binding(stage, APP, expected_child)

        child_bound()
        with directory(APP, stage) as child:
            require(identity(os.fstat(child)) == expected_child, 'opened cleanup root differs from recorded identity')
            inventory = check_tree(child, child_bound)
            require(old_tree is None or inventory == old_tree, 'old bundle tree changed since validation; retained')
            remove_tree(child, inventory, child_bound)
            child_bound()
            os.rmdir(APP, dir_fd=stage)
    stage_bound()
    os.rmdir(name, dir_fd=parent)


def visible_state(parent_path, parent, previous, candidate, stage_name=None, stage_id=None):
    """Report a fresh observation, not the historical result of rename()."""
    parent_id = identity(os.fstat(parent))
    try:
        if identity(parent_path.lstat()) != parent_id:
            return 'visible target unconfirmed (parent identity changed)'
        target = entry_identity(parent, APP)
        slot = entry_identity(parent, stage_name) if stage_name else None
        child = None
        if stage_id is not None and slot == stage_id:
            with directory(stage_name, parent) as stage:
                if identity(os.fstat(stage)) != stage_id:
                    return 'visible target or staging state unconfirmed (staging identity changed)'
                child = entry_identity(stage, APP)
        if identity(parent_path.lstat()) != parent_id or entry_identity(parent, APP) != target or (
                stage_name is not None and entry_identity(parent, stage_name) != slot):
            return 'visible target or staging state unconfirmed (identity changed during observation)'
        if candidate is not None and target == candidate:
            state = f'candidate still at target {target[:2]}; no old-bundle rollback'
        elif previous is not None and target == previous:
            state = f'old bundle still at target {target[:2]}'
        elif target is None:
            state = 'target is absent'
        else:
            state = f'other identity at target {target[:2]}'
        if not stage_name:
            return state
        if slot is None:
            return state + '; staging slot absent'
        if not stage_id or slot != stage_id:
            return state + '; staging slot identity unconfirmed'
        label = 'no bundle' if child is None else 'old bundle' if child == previous else 'candidate' if child == candidate else 'other identity'
        return f'{state}; staging slot: {label}' + (f' {child[:2]}' if child is not None else '')
    except OSError as exc:
        return f'visible target or staging state unconfirmed: {exc}'


class ObservedInstall:
    def __init__(self, target_dir, parent):
        self.target_dir, self.parent = target_dir, parent
        self.previous = self.candidate = self.stage_name = self.stage_id = None

    def describe(self):
        return visible_state(self.target_dir, self.parent, self.previous, self.candidate, self.stage_name, self.stage_id)


def stage_install(source, destination, source_parent, src, source_mode, expected_sha, ops, cancel, parent_bound, observed, old_tree):
    parent, previous = observed.parent, observed.previous
    stage_name = observed.stage_name = STAGE_PREFIX + secrets.token_hex(16)
    stage_dir = destination.parent / stage_name
    stage_bundle = stage_dir / APP
    slot_child = EMPTY
    attempted = False
    try:
        stage_id = observed.stage_id = private_slot(parent, stage_name)
        with directory(stage_name, parent) as stage:
            def stage_bound():
                parent_bound()
                require_binding(parent, stage_name, stage_id)

            require(identity(os.fstat(stage)) == stage_id, 'opened stage differs from created identity')
            cause = None
            try:
                cancel.check()
                # If creation succeeds but identity cannot be established, keep the slot.
                slot_child = None
                candidate = observed.candidate = private_slot(stage, APP)
                slot_child = candidate
                with directory(APP, stage) as opened:
                    def candidate_bound():
                        stage_bound()
                        require_binding(stage, APP, candidate)
                    require(identity(os.fstat(opened)) == candidate, 'opened candidate differs from created identity')
                    source_check = lambda: require_path(source, source_parent, src)
                    tree = check_tree(src, source_check)
                    cancel.check()
                    source_check()
                    candidate_bound()
                    ops.copy(source, stage_bundle)
                    cancel.check()
                    require(check_tree(src, source_check) == tree, 'source tree identities changed during copy')
                    check_tree(opened, candidate_bound)
                    inspect_bundle(opened, expected_sha=expected_sha)
                    candidate_bound()
                    # ditto leaves an existing destination root's mode unchanged.
                    # Only set ordinary permissions on our already-open candidate.
                    os.fchmod(opened, source_mode)
                    require(stat.S_IMODE(os.fstat(opened).st_mode) == source_mode, 'candidate bundle root mode differs')
                    ops.verify(stage_bundle)
                    ops.require_stopped()
                    cancel.check()
                    attempted = True
                    # The syscall works by name, not expected inode; no foreign writers allowed.
                    candidate_bound()
                    require_binding(parent, APP, previous)
                    ops.replace(stage, parent, existing=previous is not None)
                parent_bound()
                require_binding(parent, APP, candidate)
                require_binding(stage, APP, previous)
                cancel.check()
                with directory(APP, parent) as installed:
                    require(identity(os.fstat(installed)) == candidate, 'opened installed bundle differs from candidate')
                    inspect_bundle(installed, expected_sha=expected_sha)
                    parent_bound()
                    require_binding(parent, APP, candidate)
                    ops.verify(destination)
            except (Exception, KeyboardInterrupt) as exc:
                cause = exc
            if isinstance(cause, ChildNotReaped):
                raise cause
            try:
                stage_bound()
                clean_bound, clean_tree = parent_bound, None
                if attempted:
                    target, child = entry_identity(parent, APP), entry_identity(stage, APP)
                    if target == candidate and child == previous:
                        if cause is not None:
                            # The new bundle is visible, but its post-replacement checks failed.
                            # Put it back in our private slot before cleaning anything. With an
                            # old bundle this is an atomic swap; on first install it is an
                            # atomic exclusive rename back into the now-empty slot.
                            if previous is None:
                                ops.replace(parent, stage, existing=False)
                                parent_bound()
                                require(entry_identity(parent, APP) is None,
                                        'candidate rollback did not remove the target')

                                def clean_bound():
                                    parent_bound()
                                    require(entry_identity(parent, APP) is None,
                                            'target appeared during candidate cleanup')
                            else:
                                ops.replace(stage, parent, existing=True)
                                parent_bound()
                                require_binding(parent, APP, previous)
                                with directory(APP, parent) as restored:
                                    require(identity(os.fstat(restored)) == previous,
                                            'opened restored bundle differs from old bundle')

                                    def restored_bound():
                                        parent_bound()
                                        require_binding(parent, APP, previous)

                                    require(check_tree(restored, restored_bound) == old_tree,
                                            'restored old bundle tree changed; retained')
                                    inspect_bundle(restored)  # existing version may differ
                                    restored_bound()

                                def clean_bound():
                                    parent_bound()
                                    require_binding(parent, APP, previous)
                            stage_bound()
                            require_binding(stage, APP, candidate)
                            slot_child = candidate
                        else:
                            slot_child = previous if previous is not None else EMPTY
                            clean_tree = old_tree

                            def clean_bound():
                                parent_bound()
                                require_binding(parent, APP, candidate)
                    elif child == candidate and (target == previous or (previous is None and cause is not None)):
                        slot_child = candidate  # failed EXCL must leave a competing target untouched
                    else:
                        raise InstallError('ambiguous replacement identities; retained')
                cleanup_stage(parent, stage, stage_name, stage_id, slot_child, clean_bound, clean_tree)
            except (Exception, KeyboardInterrupt) as exc:
                raise InstallError(f'cleanup not confirmed; {exc}; original: {cause!r}') from exc
            if cause is not None:
                raise cause
        cancel.check()
        parent_bound()
        require_binding(parent, APP, candidate)
        try:
            ops.register(destination)
        except ChildNotReaped:
            raise
        except (Exception, KeyboardInterrupt) as exc:
            raise InstallError(f'registration not confirmed: {exc!r}') from exc
        cancel.check()
        parent_bound()
        require_binding(parent, APP, candidate)
    except (Exception, KeyboardInterrupt) as exc:
        # Keep the lock too when an outstanding child may still touch these paths.
        error = ChildNotReaped if isinstance(exc, ChildNotReaped) else InstallError
        raise error(f'{observed.describe()}; check own staging path {stage_dir}; {exc!r}') from exc


def require_path(path, parent, opened):
    require(identity(path.parent.lstat()) == identity(os.fstat(parent)), f'parent path changed: {path.parent}')
    require_binding(parent, path.name, identity(os.fstat(opened)))


def install(source, destination, expected_sha, ops, cancel=None):
    require_runtime()
    cancel = cancel if cancel is not None else Cancellation()
    require(source.name == destination.name == APP and source.is_absolute() and destination.is_absolute(), 'unexpected bundle paths')
    require(re.fullmatch(r'[0-9a-f]{64}', expected_sha), 'expected a lowercase SHA-256')
    source_dir, target_dir = source.parent, destination.parent
    require(source_dir.resolve(strict=True) == source_dir and target_dir.resolve(strict=True) == target_dir, 'noncanonical parent path')
    with directory(source_dir) as source_parent, directory(target_dir) as parent:
        parent_id = identity(os.fstat(parent))

        def parent_bound():
            require(identity(target_dir.lstat()) == parent_id, 'visible target parent identity changed')

        require(identity(os.fstat(source_parent)) != parent_id, 'source and destination share a parent')
        cancel.check()
        parent_bound()
        # A fixed mkdir lock elects one cooperating writer without an unlink/flock race.
        try:
            lock_id = private_slot(parent, LOCK_NAME)
        except FileExistsError as exc:
            raise InstallError(f'LucasTerm install lock already exists; stop and check {target_dir / LOCK_NAME}') from exc
        except (OSError, InstallError) as exc:
            raise InstallError(f'cannot acquire LucasTerm install lock {target_dir / LOCK_NAME}: {exc}') from exc
        cause = None
        observed = ObservedInstall(target_dir, parent)
        try:
            cancel.check()
            with directory(APP, source_parent) as src:
                previous = observed.previous = entry_identity(parent, APP)
                old_tree = None
                if previous is not None:
                    require(previous[2] == stat.S_IFDIR and previous[0] == parent_id[0] and previous != identity(os.fstat(src)),
                            'refusing target symlink, device boundary or non-directory')
                    def previous_bound():
                        parent_bound()
                        require_binding(parent, APP, previous)
                    with directory(APP, parent) as opened:
                        require(identity(os.fstat(opened)) == previous, 'target changed during initial validation')
                        old_tree = check_tree(opened, previous_bound)
                        inspect_bundle(opened)  # existing version may differ
                check_tree(src, lambda: require_path(source, source_parent, src))
                inspect_bundle(src, expected_sha=expected_sha)
                source_mode = stat.S_IMODE(os.fstat(src).st_mode) & 0o777
                require(source_mode & 0o700 == 0o700, 'source bundle root must be accessible and owner-writable')
                cancel.check()
                require_path(source, source_parent, src)
                ops.verify(source)
                ops.require_stopped()
                cancel.check()
                stage_install(source, destination, source_parent, src, source_mode, expected_sha, ops, cancel,
                              parent_bound, observed, old_tree)
        except (Exception, KeyboardInterrupt) as exc:
            cause = exc
        if isinstance(cause, ChildNotReaped):
            raise InstallError(f'{observed.describe()}; child exit unconfirmed; retained lock {target_dir / LOCK_NAME}: {cause}') from cause
        try:
            # The fd is still the originally opened parent even if its public name moved.
            require_binding(parent, LOCK_NAME, lock_id)
            os.rmdir(LOCK_NAME, dir_fd=parent)
        except (Exception, KeyboardInterrupt) as exc:
            raise InstallError(f'{observed.describe()}; lock cleanup unconfirmed at {target_dir / LOCK_NAME}: {exc!r}; original: {cause!r}') from exc
        if cause is not None:
            if observed.stage_name is None:
                cause.add_note(observed.describe())
            raise cause
        try:
            cancel.check()
            parent_bound()
            require_binding(parent, APP, observed.candidate)
        except (OSError, InstallError) as exc:
            raise InstallError(f'{observed.describe()}; {exc}') from exc


class DarwinOperations:
    def __init__(self, cancel):
        self.cancel = cancel
        self.lib = ctypes.CDLL('/usr/lib/libSystem.B.dylib', use_errno=True)
        self.rename = self.lib.renameatx_np
        self.rename.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
        self.rename.restype = ctypes.c_int

    def run(self, command, timeout=30, *, check=False, stdout=None):
        self.cancel.check()
        with_timeout = monotonic() + timeout
        proc = subprocess.Popen(command, close_fds=True, stdin=subprocess.DEVNULL, stdout=stdout,
                                env={'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'})
        try:
            while True:
                self.cancel.check()
                remaining = with_timeout - monotonic()
                if remaining <= 0:
                    raise subprocess.TimeoutExpired(command, timeout)
                try:
                    code = proc.wait(timeout=min(remaining, 0.1))
                except subprocess.TimeoutExpired:
                    continue
                break
            self.cancel.check()
        except (Exception, KeyboardInterrupt):
            try:
                if proc.poll() is None:
                    proc.terminate()  # only the direct child created above
                    try:
                        proc.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait(timeout=2)
            except (Exception, KeyboardInterrupt) as exc:
                if proc.poll() is None:
                    raise ChildNotReaped(f'could not reap own child PID {proc.pid}: {exc!r}') from exc
            raise
        if check and code:
            raise subprocess.CalledProcessError(code, command)
        return code

    def verify(self, bundle):
        self.run(['/usr/bin/codesign', '--verify', '--deep', '--strict', str(bundle)], check=True)

    def copy(self, source, stage):
        # ditto(1): -X skips directories on other devices; preflight rejects them.
        self.run(['/usr/bin/ditto', '-X', str(source), str(stage)], timeout=90, check=True)

    def require_stopped(self):
        code = self.run(['/usr/bin/pgrep', '-x', EXECUTABLE], timeout=4, stdout=subprocess.DEVNULL)
        require(code == 1, 'LucasTerm-name process exists or process status is unknown; do not install')

    def replace(self, stage, destination, *, existing):
        rename_swap, rename_excl, nofollow_any = 0x2, 0x4, 0x10
        name = os.fsencode(APP)
        if self.rename(stage, name, destination, name, (rename_swap if existing else rename_excl) | nofollow_any) != 0:
            code = ctypes.get_errno() or errno.EIO
            raise OSError(code, os.strerror(code))

    def register(self, installed):
        self.run([LSREGISTER, '-f', str(installed)], check=True)


def parse_args(argv):
    parser = argparse.ArgumentParser(allow_abbrev=False, description='Install the accepted LucasTerm bundle without retaining the old bundle.')
    parser.add_argument('--apply-after-quit', action='store_true', required=True,
                        help='assert accepted build, safe GUI quit and exclusive maintenance (no concurrent writers or relaunch)')
    parser.add_argument('--expected-executable-sha256', required=True, metavar='SHA256')
    args = parser.parse_args(argv)
    if not re.fullmatch(r'[0-9a-f]{64}', args.expected_executable_sha256):
        parser.error('expected a lowercase SHA-256')
    return args


def main(argv=None):
    args = parse_args(argv)
    try:
        require_runtime()
        require(sys.flags.isolated and sys.flags.dont_write_bytecode, 'use a verified Python with -I -B')
        script = Path(__file__).resolve(strict=True)
        # In this evidence directory the valid CLI itself cannot enter install().
        require(script.parent.name == 'scripts', 'draft is not integrated; installer must reside in repository scripts/')
        cancel = Cancellation()
        with cancel.handlers():
            install(script.parent.parent / APP, APPLICATIONS / APP, args.expected_executable_sha256, DarwinOperations(cancel), cancel)
    except (Exception, KeyboardInterrupt) as exc:
        print(f'Installation incomplete: {exc}', file=sys.stderr)
        for note in getattr(exc, '__notes__', ()):
            print(note, file=sys.stderr)
        return 1
    print(f'Replacement verified and registered: {APPLICATIONS / APP}; {BUNDLE_ID} {VERSION}; executable SHA-256 {args.expected_executable_sha256}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
