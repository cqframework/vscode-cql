#!/usr/bin/env python3
"""update_version.py — manage versions for the vscode-cql extension.

Two independent targets:

``extension <version>``
    The extension's own version.
    - ``package.json``       top-level ``"version"``
    - ``package-lock.json``  top-level ``"version"`` and ``packages[""].version``

``ls <version>``
    The bundled cql-language-server version.
    - ``package.json``  ``javaDependencies.cql-language-server.version``
    - ``src/__test__/**/*.ts``  every ``cql-ls-server-<old>.jar`` reference
      (e.g. the partialPath() cross-platform path fixtures)

``check``
    Exit 1 if package.json and package-lock.json disagree on the extension
    version, or any test file references a cql-ls jar version other than the
    one in package.json.

Common flags: ``--dry-run`` (print diff, write nothing), ``--repo-root PATH``.

Usage
-----
    update_version.py extension 1.2.0
    update_version.py ls 5.1.0 --dry-run
    update_version.py check

Stdlib only. Edits are regex-based so JSON formatting is preserved byte-for-byte.
"""

from __future__ import annotations

import argparse
import difflib
import re
import sys
from pathlib import Path
from typing import Optional

SCRIPT_DIR = Path(__file__).resolve().parent
DEFAULT_REPO_ROOT = SCRIPT_DIR.parent  # vscode-cql/

VERSION_REGEX = re.compile(r"^\d+\.\d+\.\d+([\-+][0-9A-Za-z.\-+]*)?$")
JAR_REF_REGEX = re.compile(r"cql-ls-server-(\d+\.\d+\.\d+(?:[\-+][0-9A-Za-z.\-+]*?)?)\.jar")
TEST_GLOB = "src/__test__/**/*.ts"

# Top-level "version" in package.json (2-space indent, directly under the root object).
PKG_EXT_RE = re.compile(r'(?m)^(  "version"\s*:\s*")([^"]+)(")')
# javaDependencies.cql-language-server.version
PKG_LS_RE = re.compile(
    r'("cql-language-server"\s*:\s*\{[^}]*?"version"\s*:\s*")([^"]+)(")'
)
# package-lock.json: root "version" and packages[""].version
LOCK_ROOT_RE = re.compile(r'(?m)^(  "version"\s*:\s*")([^"]+)(")')
LOCK_PKG_RE = re.compile(r'("packages"\s*:\s*\{\s*""\s*:\s*\{[^}]*?"version"\s*:\s*")([^"]+)(")')


def read_text(path: Path) -> str:
    with path.open("r", encoding="utf-8", newline="") as fh:
        return fh.read()


def write_text(path: Path, content: str) -> None:
    with path.open("w", encoding="utf-8", newline="") as fh:
        fh.write(content)


def read_version(path: Path, pattern: re.Pattern[str]) -> str:
    m = pattern.search(read_text(path))
    if not m:
        raise RuntimeError(f"version not found in {path} (pattern {pattern.pattern!r})")
    return m.group(2)


def sub_version(text: str, pattern: re.Pattern[str], new: str) -> str:
    new_text, n = pattern.subn(lambda m: f"{m.group(1)}{new}{m.group(3)}", text, count=1)
    if n != 1:
        raise RuntimeError(f"pattern {pattern.pattern!r} did not match")
    return new_text


def diff(rel: str, old: str, new: str) -> str:
    return "".join(
        difflib.unified_diff(
            old.splitlines(keepends=True),
            new.splitlines(keepends=True),
            fromfile=f"a/{rel}",
            tofile=f"b/{rel}",
        )
    )


def test_files(root: Path) -> list[Path]:
    return sorted(p for p in root.glob(TEST_GLOB) if p.is_file())


def plan_extension(root: Path, new: str) -> dict[Path, str]:
    """Return {path: new_text} for files that change."""
    changes: dict[Path, str] = {}
    pkg = root / "package.json"
    text = read_text(pkg)
    updated = sub_version(text, PKG_EXT_RE, new)
    if updated != text:
        changes[pkg] = updated
    lock = root / "package-lock.json"
    if lock.is_file():
        text = read_text(lock)
        updated = sub_version(sub_version(text, LOCK_ROOT_RE, new), LOCK_PKG_RE, new)
        if updated != text:
            changes[lock] = updated
    return changes


def plan_ls(root: Path, new: str) -> dict[Path, str]:
    changes: dict[Path, str] = {}
    pkg = root / "package.json"
    old = read_version(pkg, PKG_LS_RE)
    text = read_text(pkg)
    updated = sub_version(text, PKG_LS_RE, new)
    if updated != text:
        changes[pkg] = updated
    # Rewrite the current version AND any stale ones, so tests are realigned
    # even if they had previously drifted.
    for path in test_files(root):
        text = read_text(path)
        updated = JAR_REF_REGEX.sub(f"cql-ls-server-{new}.jar", text)
        if updated != text:
            changes[path] = updated
    if old == new and not changes:
        return {}
    return changes


def apply(root: Path, changes: dict[Path, str], dry_run: bool, label: str) -> int:
    if not changes:
        print(f"info: {label}: nothing to do")
        return 0
    verb = "would change" if dry_run else "changed"
    for path, new_text in changes.items():
        rel = str(path.relative_to(root))
        old_text = read_text(path)
        sys.stdout.write(diff(rel, old_text, new_text))
        if not dry_run:
            write_text(path, new_text)
    print(f"{label}: {verb} {len(changes)} file(s)")
    return 0


def mode_check(root: Path) -> int:
    failures: list[str] = []
    pkg_ext = read_version(root / "package.json", PKG_EXT_RE)
    lock = root / "package-lock.json"
    if lock.is_file():
        for name, pat in (("root", LOCK_ROOT_RE), ("packages[\"\"]", LOCK_PKG_RE)):
            v = read_version(lock, pat)
            if v != pkg_ext:
                failures.append(f"package-lock.json {name} version {v!r} != package.json {pkg_ext!r}")
    ls = read_version(root / "package.json", PKG_LS_RE)
    for path in test_files(root):
        for m in JAR_REF_REGEX.finditer(read_text(path)):
            if m.group(1) != ls:
                failures.append(
                    f"{path.relative_to(root)}: references cql-ls {m.group(1)!r}, package.json has {ls!r}"
                )
    if failures:
        print("Drift detected:", file=sys.stderr)
        for f in failures:
            print(f"  - {f}", file=sys.stderr)
        return 1
    print(f"OK: extension {pkg_ext}, cql-language-server {ls}; no drift")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="update_version.py", description=__doc__.split("\n")[0])
    parser.add_argument("--repo-root", type=Path, default=DEFAULT_REPO_ROOT)
    sub = parser.add_subparsers(dest="cmd", required=True)
    for name, helptext in (
        ("extension", "set the extension version"),
        ("ls", "set the bundled cql-language-server version (and dependent tests)"),
    ):
        p = sub.add_parser(name, help=helptext)
        p.add_argument("version")
        p.add_argument("--dry-run", action="store_true")
    sub.add_parser("check", help="verify versions are consistent")
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    root = args.repo_root.resolve()
    try:
        if args.cmd == "check":
            return mode_check(root)
        if not VERSION_REGEX.match(args.version):
            print(f"error: {args.version!r} is not N.N.N[-suffix]", file=sys.stderr)
            return 2
        planner = plan_extension if args.cmd == "extension" else plan_ls
        return apply(root, planner(root, args.version), args.dry_run, args.cmd)
    except (RuntimeError, FileNotFoundError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
