#!/usr/bin/env node
/**
 * update-version.js - manage versions for the vscode-cql extension.
 *
 * Two independent targets:
 *
 * `extension <version>`
 *   The extension's own version.
 *   - package.json       top-level "version"
 *   - package-lock.json  top-level "version" and packages[""].version
 *
 * `ls <version>`
 *   The bundled cql-language-server version.
 *   - package.json  javaDependencies.cql-language-server.version
 *   - src/__test__/**\/*.ts  every cql-ls-server-<old>.jar reference
 *     (e.g. the partialPath() cross-platform path fixtures)
 *
 * `check`
 *   Exit 1 if package.json and package-lock.json disagree on the extension
 *   version, or any test file references a cql-ls jar version other than the
 *   one in package.json.
 *
 * Common flags: --dry-run (print a per-file summary, write nothing),
 *               --repo-root PATH (defaults to the parent of scripts/).
 *
 * Exit codes: 0 ok, 1 drift found by `check`, 2 errors / invalid version.
 *
 * Usage (from vscode-cql/):
 *   node scripts/update-version.js extension 1.2.0
 *   node scripts/update-version.js ls 5.1.0 --dry-run
 *   node scripts/update-version.js check      (or: npm run version:check)
 *
 * Node stdlib only. Edits are regex-based so JSON formatting and line endings
 * are preserved byte-for-byte.
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

const VERSION_REGEX = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.\-+]*)?$/;
const JAR_REF_SRC = 'cql-ls-server-(\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.\\-+]*?)?)\\.jar';
const TEST_DIR = path.join('src', '__test__');

// Top-level "version" in package.json (2-space indent, directly under the root object).
const PKG_EXT_RE = /^(  "version"\s*:\s*")([^"]+)(")/m;
// javaDependencies.cql-language-server.version
const PKG_LS_RE = /("cql-language-server"\s*:\s*\{[^}]*?"version"\s*:\s*")([^"]+)(")/;
// package-lock.json: root "version" and packages[""].version
const LOCK_ROOT_RE = /^(  "version"\s*:\s*")([^"]+)(")/m;
const LOCK_PKG_RE = /("packages"\s*:\s*\{\s*""\s*:\s*\{[^}]*?"version"\s*:\s*")([^"]+)(")/;

class UsageError extends Error {}

function readText(p) {
  return fs.readFileSync(p, 'utf8');
}

function readVersion(p, pattern) {
  const m = pattern.exec(readText(p));
  if (!m) {
    throw new Error(`version not found in ${p} (pattern ${pattern.source})`);
  }
  return m[2];
}

/** Replace the first match only. Returns { text, old }. */
function subVersion(text, pattern, next) {
  const m = pattern.exec(text);
  if (!m) {
    throw new Error(`pattern ${pattern.source} did not match`);
  }
  const out = text.slice(0, m.index) + m[1] + next + m[3] + text.slice(m.index + m[0].length);
  return { text: out, old: m[2] };
}

function rel(root, p) {
  return path.relative(root, p);
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return;
    throw e;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (ent.isFile() && ent.name.endsWith('.ts')) out.push(full);
  }
}

function testFiles(root) {
  const out = [];
  walk(path.join(root, TEST_DIR), out);
  const key = (p) => p.split(path.sep);
  return out.sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < Math.min(ka.length, kb.length); i++) {
      if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
    }
    return ka.length - kb.length;
  });
}

/** Returns Map<path, { text, notes: string[] }> for files that change. */
function planExtension(root, next) {
  const changes = new Map();
  const pkg = path.join(root, 'package.json');
  let text = readText(pkg);
  let r = subVersion(text, PKG_EXT_RE, next);
  if (r.text !== text) {
    changes.set(pkg, { text: r.text, notes: [`${r.old} -> ${next}`] });
  }
  const lock = path.join(root, 'package-lock.json');
  if (fs.existsSync(lock) && fs.statSync(lock).isFile()) {
    text = readText(lock);
    const a = subVersion(text, LOCK_ROOT_RE, next);
    const b = subVersion(a.text, LOCK_PKG_RE, next);
    if (b.text !== text) {
      const notes = [];
      if (a.old !== next) notes.push(`${a.old} -> ${next}`);
      if (b.old !== next) notes.push(`${b.old} -> ${next}`);
      changes.set(lock, { text: b.text, notes });
    }
  }
  return changes;
}

function planLs(root, next) {
  const changes = new Map();
  const pkg = path.join(root, 'package.json');
  const old = readVersion(pkg, PKG_LS_RE);
  let text = readText(pkg);
  const r = subVersion(text, PKG_LS_RE, next);
  if (r.text !== text) {
    changes.set(pkg, { text: r.text, notes: [`cql-language-server ${r.old} -> ${next}`] });
  }
  // Rewrite the current version AND any stale ones, so tests are realigned
  // even if they had previously drifted.
  for (const p of testFiles(root)) {
    text = readText(p);
    const counts = new Map();
    const updated = text.replace(new RegExp(JAR_REF_SRC, 'g'), (_m, v) => {
      counts.set(v, (counts.get(v) || 0) + 1);
      return `cql-ls-server-${next}.jar`;
    });
    if (updated !== text) {
      const notes = [];
      for (const [v, n] of counts) {
        if (v !== next) notes.push(`cql-ls-server ${v} -> ${next} (${n} occurrence${n === 1 ? '' : 's'})`);
      }
      changes.set(p, { text: updated, notes });
    }
  }
  if (old === next && changes.size === 0) return new Map();
  return changes;
}

function apply(root, changes, dryRun, label) {
  if (changes.size === 0) {
    console.log(`info: ${label}: nothing to do`);
    return 0;
  }
  const verb = dryRun ? 'would change' : 'changed';
  for (const [p, { text, notes }] of changes) {
    for (const note of notes) console.log(`${rel(root, p)}: ${note}`);
    if (!dryRun) fs.writeFileSync(p, text, 'utf8');
  }
  console.log(`${label}: ${verb} ${changes.size} file(s)`);
  return 0;
}

function modeCheck(root) {
  const failures = [];
  const pkg = path.join(root, 'package.json');
  const pkgExt = readVersion(pkg, PKG_EXT_RE);
  const lock = path.join(root, 'package-lock.json');
  if (fs.existsSync(lock) && fs.statSync(lock).isFile()) {
    for (const [name, pat] of [['root', LOCK_ROOT_RE], ['packages[""]', LOCK_PKG_RE]]) {
      const v = readVersion(lock, pat);
      if (v !== pkgExt) {
        failures.push(`package-lock.json ${name} version '${v}' != package.json '${pkgExt}'`);
      }
    }
  }
  const ls = readVersion(pkg, PKG_LS_RE);
  for (const p of testFiles(root)) {
    for (const m of readText(p).matchAll(new RegExp(JAR_REF_SRC, 'g'))) {
      if (m[1] !== ls) {
        failures.push(`${rel(root, p)}: references cql-ls '${m[1]}', package.json has '${ls}'`);
      }
    }
  }
  if (failures.length) {
    console.error('Drift detected:');
    for (const f of failures) console.error(`  - ${f}`);
    return 1;
  }
  console.log(`OK: extension ${pkgExt}, cql-language-server ${ls}; no drift`);
  return 0;
}

const USAGE = 'usage: update-version.js [--repo-root PATH] {extension|ls} <version> [--dry-run] | check';

function parseArgs(argv) {
  const args = { root: DEFAULT_REPO_ROOT, dryRun: false, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--repo-root') {
      if (i + 1 >= argv.length) throw new UsageError('--repo-root requires a value');
      args.root = path.resolve(argv[++i]);
    } else if (a.startsWith('--repo-root=')) args.root = path.resolve(a.slice('--repo-root='.length));
    else if (a === '-h' || a === '--help') {
      console.log(USAGE);
      process.exit(0);
    } else if (a.startsWith('--')) throw new UsageError(`unrecognized argument: ${a}`);
    else args.positional.push(a);
  }
  const [cmd, version, ...rest] = args.positional;
  if (!['extension', 'ls', 'check'].includes(cmd)) throw new UsageError('a command is required: extension, ls or check');
  if (cmd === 'check') {
    if (version !== undefined || args.dryRun) throw new UsageError('check takes no arguments');
  } else {
    if (version === undefined) throw new UsageError(`${cmd}: <version> is required`);
    if (rest.length) throw new UsageError(`unexpected argument: ${rest[0]}`);
  }
  return { cmd, version, root: args.root, dryRun: args.dryRun };
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    console.error(USAGE);
    console.error(`error: ${e.message}`);
    return 2;
  }
  try {
    if (args.cmd === 'check') return modeCheck(args.root);
    if (!VERSION_REGEX.test(args.version)) {
      console.error(`error: '${args.version}' is not N.N.N[-suffix]`);
      return 2;
    }
    const planner = args.cmd === 'extension' ? planExtension : planLs;
    return apply(args.root, planner(args.root, args.version), args.dryRun, args.cmd);
  } catch (e) {
    console.error(`error: ${e.message}`);
    return 2;
  }
}

process.exitCode = main(process.argv.slice(2));
