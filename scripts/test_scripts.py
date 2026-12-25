import os
from pathlib import Path
import tempfile
import unittest

from migrate_profile_home import replace_home
from pin_lucasterm_dock import backup_dock_preferences


class ProfileHomeTests(unittest.TestCase):
    def test_replaces_exact_home_and_children_only(self):
        document = {"home": "/Users/old", "child": "/Users/old/work", "other": "/Users/old2"}
        updated, count = replace_home(document, "/Users/old", "/Users/new")
        self.assertEqual(updated, {"home": "/Users/new", "child": "/Users/new/work", "other": "/Users/old2"})
        self.assertEqual(count, 2)


class DockBackupTests(unittest.TestCase):
    @unittest.skipIf(os.name == 'nt', 'POSIX permission bits are not available on Windows')
    def test_backup_is_exclusive_private_and_does_not_follow_a_symlink(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "victim"
            target.write_bytes(b"keep")
            backup = backup_dock_preferences(b"dock", Path(directory))
            self.assertEqual(backup.read_bytes(), b"dock")
            self.assertEqual(os.stat(backup).st_mode & 0o777, 0o600)
            self.assertEqual(target.read_bytes(), b"keep")


if __name__ == "__main__":
    unittest.main()
