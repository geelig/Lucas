import hashlib
import os
from pathlib import Path
import plistlib
import shutil
import stat
import sys
import tempfile
import unittest

if os.name == 'nt':
    raise unittest.SkipTest('macOS installer tests require POSIX directory descriptors')
if sys.version_info < (3, 11) or not hasattr(hashlib, 'file_digest'):
    raise unittest.SkipTest('installer requires Python 3.11+ (hashlib.file_digest); CI linux runner ships 3.10')

import install_macos as installer


class FakeCancellation:
    def __init__(self):
        self.requested = False

    def request(self):
        self.requested = True

    def check(self):
        if self.requested:
            raise installer.InstallError('injected cancellation')


class FakeOperations:
    def __init__(self, destination):
        self.destination = destination
        self.fail_next_destination_verify = False
        self.after_first_replace = None
        self.replace_calls = []

    def copy(self, source, stage):
        shutil.copytree(source, stage, dirs_exist_ok=True, symlinks=True)

    def verify(self, bundle):
        if bundle == self.destination and self.fail_next_destination_verify:
            self.fail_next_destination_verify = False
            raise installer.InstallError('injected destination verification failure')

    def require_stopped(self):
        pass

    def register(self, installed):
        pass

    def replace(self, source, destination, *, existing):
        self.replace_calls.append(existing)
        if existing:
            # Test-only inode swap. Production uses renameatx_np(RENAME_SWAP).
            backup = '.fake-install-old'
            require_absent(destination, backup)
            os.rename(installer.APP, backup, src_dir_fd=destination, dst_dir_fd=destination)
            try:
                os.rename(installer.APP, installer.APP, src_dir_fd=source, dst_dir_fd=destination)
                os.rename(backup, installer.APP, src_dir_fd=destination, dst_dir_fd=source)
            except Exception:
                # This fixture does not inject rename failures; restore if its own rename fails.
                if installer.entry(destination, backup) is not None and installer.entry(destination, installer.APP) is None:
                    os.rename(backup, installer.APP, src_dir_fd=destination, dst_dir_fd=destination)
                raise
        else:
            if installer.entry(destination, installer.APP) is not None:
                raise FileExistsError(installer.APP)
            os.rename(installer.APP, installer.APP, src_dir_fd=source, dst_dir_fd=destination)
        if len(self.replace_calls) == 1 and self.after_first_replace is not None:
            self.after_first_replace()


def require_absent(parent, name):
    if installer.entry(parent, name) is not None:
        raise FileExistsError(name)


class StageInstallTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = Path(self.temp.name)
        self.source_dir = root / 'source'
        self.target_dir = root / 'target'
        self.source_dir.mkdir()
        self.target_dir.mkdir()
        self.source = self.source_dir / installer.APP
        self.destination = self.target_dir / installer.APP
        self.make_bundle(self.source, b'new executable')
        self.expected_sha = hashlib.sha256(b'new executable').hexdigest()
        self.last_observed = None

    def tearDown(self):
        self.temp.cleanup()

    @staticmethod
    def make_bundle(path, executable):
        macos = path / 'Contents' / 'MacOS'
        macos.mkdir(parents=True)
        plist = {
            'CFBundleIdentifier': installer.BUNDLE_ID,
            'CFBundleExecutable': installer.EXECUTABLE,
            'CFBundlePackageType': 'APPL',
            'CFBundleShortVersionString': installer.VERSION,
            'CFBundleVersion': installer.VERSION,
        }
        (path / 'Contents' / 'Info.plist').write_bytes(plistlib.dumps(plist))
        binary = macos / installer.EXECUTABLE
        binary.write_bytes(executable)
        binary.chmod(0o755)

    def run_stage(self, ops, cancel, *, with_old=True):
        if with_old and not self.destination.exists():
            self.make_bundle(self.destination, b'old executable')
        with installer.directory(self.source_dir) as source_parent, installer.directory(self.target_dir) as parent, \
                installer.directory(installer.APP, source_parent) as src:
            parent_id = installer.identity(os.fstat(parent))

            def parent_bound():
                installer.require(installer.identity(self.target_dir.lstat()) == parent_id,
                                  'test parent identity changed')

            observed = installer.ObservedInstall(self.target_dir, parent)
            self.last_observed = observed
            observed.previous = installer.entry_identity(parent, installer.APP)
            old_tree = None
            if observed.previous is not None:
                def previous_bound():
                    parent_bound()
                    installer.require_binding(parent, installer.APP, observed.previous)

                with installer.directory(installer.APP, parent) as opened:
                    old_tree = installer.check_tree(opened, previous_bound)
                    installer.inspect_bundle(opened)
            source_mode = stat.S_IMODE(os.fstat(src).st_mode) & 0o777
            installer.stage_install(self.source, self.destination, source_parent, src, source_mode,
                                    self.expected_sha, ops, cancel, parent_bound, observed, old_tree)
            return observed

    def assert_stage_removed(self, observed):
        self.assertFalse((self.target_dir / observed.stage_name).exists())

    def test_second_verify_failure_restores_old_inode_and_cleans_candidate(self):
        ops = FakeOperations(self.destination)
        ops.fail_next_destination_verify = True
        self.make_bundle(self.destination, b'old executable')
        old = installer.identity(self.destination.lstat())

        with self.assertRaisesRegex(installer.InstallError, 'destination verification failure'):
            self.run_stage(ops, FakeCancellation())
        observed = self.last_observed

        self.assertEqual(installer.identity(self.destination.lstat()), old)
        self.assertEqual((self.destination / 'Contents' / 'MacOS' / installer.EXECUTABLE).read_bytes(),
                         b'old executable')
        self.assertEqual(ops.replace_calls, [True, True])
        self.assert_stage_removed(observed)

    def test_cancel_immediately_after_replace_restores_old_inode(self):
        cancel = FakeCancellation()
        ops = FakeOperations(self.destination)
        ops.after_first_replace = cancel.request
        self.make_bundle(self.destination, b'old executable')
        old = installer.identity(self.destination.lstat())

        with self.assertRaisesRegex(installer.InstallError, 'injected cancellation'):
            self.run_stage(ops, cancel)
        observed = self.last_observed

        self.assertEqual(installer.identity(self.destination.lstat()), old)
        self.assertEqual((self.destination / 'Contents' / 'MacOS' / installer.EXECUTABLE).read_bytes(),
                         b'old executable')
        self.assertEqual(ops.replace_calls, [True, True])
        self.assert_stage_removed(observed)

    def test_first_install_verify_failure_removes_candidate_and_target(self):
        ops = FakeOperations(self.destination)
        ops.fail_next_destination_verify = True

        with self.assertRaisesRegex(installer.InstallError, 'destination verification failure'):
            self.run_stage(ops, FakeCancellation(), with_old=False)
        observed = self.last_observed

        self.assertFalse(self.destination.exists())
        self.assertEqual(ops.replace_calls, [False, False])
        self.assert_stage_removed(observed)

    def test_success_installs_candidate_and_removes_old_bundle(self):
        ops = FakeOperations(self.destination)
        self.make_bundle(self.destination, b'old executable')
        old = installer.identity(self.destination.lstat())

        observed = self.run_stage(ops, FakeCancellation())

        self.assertEqual(installer.identity(self.destination.lstat()), observed.candidate)
        self.assertNotEqual(observed.candidate, old)
        self.assertEqual((self.destination / 'Contents' / 'MacOS' / installer.EXECUTABLE).read_bytes(),
                         b'new executable')
        self.assertEqual(ops.replace_calls, [True])
        self.assert_stage_removed(observed)


if __name__ == '__main__':
    unittest.main()
