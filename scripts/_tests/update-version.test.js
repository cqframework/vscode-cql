/**
 * Tests for update-version.js. Run from vscode-cql/:
 *
 *   npm run test:scripts      (node --test scripts/_tests/)
 */

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPT = path.resolve(__dirname, '..', 'update-version.js');

const PACKAGE_JSON = `{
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
`;

const LOCK_JSON = `{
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
`;

// Mirrors javaServiceInstaller.test.ts: one fixture per platform path format.
const TEST_TS = `const cases = [
  '/ext/dist/java-support/jars/cql-ls-server-5.0.0.jar',
  'C:\\\\ext\\\\dist\\\\java-support\\\\jars\\\\cql-ls-server-5.0.0.jar',
  'C:/ext/dist/java-support/jars/cql-ls-server-5.0.0.jar',
];
expect(getFhirVersion("using FHIR version '5.0.0'")).to.equal('R5');
`;

let root;
let testTs;

function run(...args) {
  return spawnSync(process.execPath, [SCRIPT, '--repo-root', root, ...args], { encoding: 'utf8' });
}
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const count = (s, sub) => s.split(sub).length - 1;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'update-version-'));
  fs.writeFileSync(path.join(root, 'package.json'), PACKAGE_JSON);
  fs.writeFileSync(path.join(root, 'package-lock.json'), LOCK_JSON);
  testTs = path.join(root, 'src/__test__/suite/java-support/installer.test.ts');
  fs.mkdirSync(path.dirname(testTs), { recursive: true });
  fs.writeFileSync(testTs, TEST_TS);
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

test('extension bumps package and lock only at root', () => {
  const r = run('extension', '1.2.0');
  assert.strictEqual(r.status, 0, r.stderr);
  const pkg = read('package.json');
  assert.ok(pkg.includes('"version": "1.2.0"'));
  assert.ok(pkg.includes('"version": "5.0.0"')); // ls untouched
  const lock = read('package-lock.json');
  assert.strictEqual(count(lock, '1.2.0'), 2);
  assert.ok(lock.includes('"node_modules/foo": {\n      "version": "1.1.0"'));
});

test('ls updates package and all platform fixtures', () => {
  const r = run('ls', '5.1.0');
  assert.strictEqual(r.status, 0, r.stderr);
  const pkg = read('package.json');
  assert.ok(pkg.includes('"version": "1.1.0"')); // extension untouched
  assert.ok(pkg.includes('"version": "5.1.0"'));
  const ts = fs.readFileSync(testTs, 'utf8');
  assert.strictEqual(count(ts, 'cql-ls-server-5.1.0.jar'), 3); // posix, backslash, forward
  assert.ok(!ts.includes('cql-ls-server-5.0.0.jar'));
  assert.ok(ts.includes("using FHIR version '5.0.0'")); // unrelated 5.0.0 preserved
});

test('ls accepts snapshot', () => {
  assert.strictEqual(run('ls', '5.1.0-SNAPSHOT').status, 0);
  assert.strictEqual(run('check').status, 0);
});

test('dry run writes nothing and prints a summary', () => {
  const r = run('ls', '5.1.0', '--dry-run');
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes('package.json: cql-language-server 5.0.0 -> 5.1.0'), r.stdout);
  assert.ok(r.stdout.includes('installer.test.ts: cql-ls-server 5.0.0 -> 5.1.0 (3 occurrences)'), r.stdout);
  assert.ok(r.stdout.includes('ls: would change 2 file(s)'), r.stdout);
  assert.strictEqual(read('package.json'), PACKAGE_JSON);
  assert.strictEqual(fs.readFileSync(testTs, 'utf8'), TEST_TS);
});

test('check ok then detects drift', () => {
  assert.strictEqual(run('check').status, 0);
  fs.writeFileSync(testTs, TEST_TS.replace('5.0.0.jar', '4.9.0.jar'));
  const r = run('check');
  assert.strictEqual(r.status, 1);
  assert.ok(r.stderr.includes('4.9.0'));
});

test('check detects lock drift', () => {
  fs.writeFileSync(
    path.join(root, 'package-lock.json'),
    LOCK_JSON.replace('"cql",\n  "version": "1.1.0"', '"cql",\n  "version": "1.0.0"'),
  );
  assert.strictEqual(run('check').status, 1);
});

test('rejects bad version', () => {
  assert.strictEqual(run('extension', 'banana').status, 2);
});

test('idempotent', () => {
  run('ls', '5.1.0');
  const r = run('ls', '5.1.0');
  assert.strictEqual(r.status, 0);
  assert.ok(r.stdout.includes('nothing to do'));
});
