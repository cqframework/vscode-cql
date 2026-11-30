#!/usr/bin/env python3
"""Tests for update_version.py. Run from vscode-cql/:

    python3 -m unittest discover -s scripts/_tests -p 'test_update_version.py'
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "update_version.py"

PACKAGE_JSON = """{
  "name": "cql",
  "version": "1.1.0",
  "engines": {
    "vscode": "^1.80.0"
  },
  "javaDependencies": {
    "cql-language-server": {
      "groupId": "org.opencds.cqf.cql.ls",
      "artifactId": "cql-ls-server",
      "version": "5.0.0"
    }
  }
}
"""

LOCK_JSON = """{
  "name": "cql",
  "version": "1.1.0",
  "lockfileVersion": 2,
  "packages": {
    "": {
      "name": "cql",
      "version": "1.1.0",
      "license": "Apache-2.0"
    },
    "node_modules/foo": {
      "version": "1.1.0"
    }
  }
}
"""

# Mirrors javaServiceInstaller.test.ts: one fixture per platform path format.
TEST_TS = """const cases = [
  '/ext/dist/java-support/jars/cql-ls-server-5.0.0.jar',
  'C:\\\\ext\\\\dist\\\\java-support\\\\jars\\\\cql-ls-server-5.0.0.jar',
  'C:/ext/dist/java-support/jars/cql-ls-server-5.0.0.jar',
];
expect(getFhirVersion("using FHIR version '5.0.0'")).to.equal('R5');
"""


def run(root: Path, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, str(SCRIPT), "--repo-root", str(root), *args],
        capture_output=True,
        text=True,
    )


class UpdateVersionTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        (self.root / "package.json").write_text(PACKAGE_JSON)
        (self.root / "package-lock.json").write_text(LOCK_JSON)
        t = self.root / "src/__test__/suite/java-support/installer.test.ts"
        t.parent.mkdir(parents=True)
        t.write_text(TEST_TS)
        self.test_ts = t

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_extension_bumps_package_and_lock_only_at_root(self) -> None:
        r = run(self.root, "extension", "1.2.0")
        self.assertEqual(r.returncode, 0, r.stderr)
        pkg = (self.root / "package.json").read_text()
        self.assertIn('"version": "1.2.0"', pkg)
        self.assertIn('"version": "5.0.0"', pkg)  # ls untouched
        lock = (self.root / "package-lock.json").read_text()
        self.assertEqual(lock.count("1.2.0"), 2)
        self.assertIn('"node_modules/foo": {\n      "version": "1.1.0"', lock)

    def test_ls_updates_package_and_all_platform_fixtures(self) -> None:
        r = run(self.root, "ls", "5.1.0")
        self.assertEqual(r.returncode, 0, r.stderr)
        pkg = (self.root / "package.json").read_text()
        self.assertIn('"version": "1.1.0"', pkg)  # extension untouched
        self.assertIn('"version": "5.1.0"', pkg)
        ts = self.test_ts.read_text()
        self.assertEqual(ts.count("cql-ls-server-5.1.0.jar"), 3)  # posix, backslash, forward
        self.assertNotIn("cql-ls-server-5.0.0.jar", ts)
        self.assertIn("using FHIR version '5.0.0'", ts)  # unrelated 5.0.0 preserved

    def test_ls_accepts_snapshot(self) -> None:
        self.assertEqual(run(self.root, "ls", "5.1.0-SNAPSHOT").returncode, 0)
        self.assertEqual(run(self.root, "check").returncode, 0)

    def test_dry_run_writes_nothing(self) -> None:
        r = run(self.root, "ls", "5.1.0", "--dry-run")
        self.assertEqual(r.returncode, 0)
        self.assertIn("cql-ls-server-5.1.0.jar", r.stdout)
        self.assertEqual((self.root / "package.json").read_text(), PACKAGE_JSON)
        self.assertEqual(self.test_ts.read_text(), TEST_TS)

    def test_check_ok_then_detects_drift(self) -> None:
        self.assertEqual(run(self.root, "check").returncode, 0)
        self.test_ts.write_text(TEST_TS.replace("5.0.0.jar", "4.9.0.jar", 1))
        r = run(self.root, "check")
        self.assertEqual(r.returncode, 1)
        self.assertIn("4.9.0", r.stderr)

    def test_check_detects_lock_drift(self) -> None:
        (self.root / "package-lock.json").write_text(LOCK_JSON.replace('"cql",\n  "version": "1.1.0"', '"cql",\n  "version": "1.0.0"'))
        self.assertEqual(run(self.root, "check").returncode, 1)

    def test_rejects_bad_version(self) -> None:
        self.assertEqual(run(self.root, "extension", "banana").returncode, 2)

    def test_idempotent(self) -> None:
        run(self.root, "ls", "5.1.0")
        r = run(self.root, "ls", "5.1.0")
        self.assertEqual(r.returncode, 0)
        self.assertIn("nothing to do", r.stdout)


if __name__ == "__main__":
    unittest.main()
