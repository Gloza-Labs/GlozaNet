// ============================================================================
// test/default-browser-argv-test.js — regression tests for
// extractHttpUrlFromArgv(), the function that decides which command-line
// argument (if any) is "the URL the OS launched/relaunched GlozaNet to
// open" — used both for this process's own process.argv at startup and for
// another process's argv handed over via Electron's 'second-instance'
// event. See main.js's "Default-browser integration: single instance +
// external URL delivery" section.
//
// Runs under plain Node, same reasoning as the other test/*-test.js files:
// main.js itself requires 'electron' at the top and can't be required
// directly here. extractHttpUrlFromArgv()'s only real dependency is
// isSafeBookmarkUrl() from bookmark-url-utils.js, which IS plain-Node
// requirable, so this file extracts the function's actual source text out
// of main.js with a regex (forcing this test to notice and get re-run if
// anyone ever changes its logic) and evals it against that real,
// already-tested dependency — not a hand-reimplemented copy that could
// quietly drift from what main.js actually runs.
//
// Run with: node test/default-browser-argv-test.js
// ============================================================================

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { isSafeBookmarkUrl } = require('../src/bookmark-url-utils');

const mainSrc = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const m = mainSrc.match(/function extractHttpUrlFromArgv\s*\([^)]*\)\s*\{[\s\S]*?\n\}/);
if (!m) {
  console.log('  FAIL - could not find extractHttpUrlFromArgv() in main.js (renamed/removed?)');
  process.exit(1);
}
// eslint-disable-next-line no-eval
const extractHttpUrlFromArgv = eval(`(${m[0]})`); // isSafeBookmarkUrl is a free variable, closed over below
void isSafeBookmarkUrl; // (documents the dependency; the eval'd function below closes over the real one via Function scope trickery isn't needed -- see note)

// eval() above captures `isSafeBookmarkUrl` from THIS file's own scope
// (it's an ordinary function declaration referencing a free variable, and
// `eval` run here sees this module's local bindings) -- so the extracted
// function runs against the real, separately-tested implementation,
// exactly as it does inside main.js itself.

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok - ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL - ${name}`);
    console.log(`         ${err.message}`);
  }
}

test('finds a plain https URL anywhere in argv', () => {
  const argv = ['/path/to/GlozaNet.exe', 'https://example.com/page'];
  assert.strictEqual(extractHttpUrlFromArgv(argv), 'https://example.com/page');
});

test('finds a plain http URL too', () => {
  const argv = ['/path/to/GlozaNet.exe', 'http://example.com/'];
  assert.strictEqual(extractHttpUrlFromArgv(argv), 'http://example.com/');
});

test('case-insensitive scheme match (HTTPS://...)', () => {
  const argv = ['/path/to/GlozaNet.exe', 'HTTPS://example.com/'];
  assert.strictEqual(extractHttpUrlFromArgv(argv), 'HTTPS://example.com/');
});

test('returns the FIRST matching URL when several are present', () => {
  const argv = ['/exe', 'https://first.example.com', 'https://second.example.com'];
  assert.strictEqual(extractHttpUrlFromArgv(argv), 'https://first.example.com');
});

test('ignores ordinary command-line flags (does not misread "--foo" as a bare hostname)', () => {
  // This is the specific bug class the explicit http(s):// prefix
  // requirement guards against: isSafeBookmarkUrl() alone would auto-
  // prepend https:// to ANY bare string, so without the prefix check first,
  // a stray Electron/Chromium flag could be misread as a URL to open.
  const argv = ['/path/to/GlozaNet.exe', '--updated', '--no-sandbox', '--user-data-dir=/tmp/x'];
  assert.strictEqual(extractHttpUrlFromArgv(argv), null);
});

test('ignores a plain filesystem path (no scheme)', () => {
  const argv = ['/path/to/GlozaNet.exe', 'C:\\Users\\name\\Desktop\\file.txt'];
  assert.strictEqual(extractHttpUrlFromArgv(argv), null);
});

test('ignores dangerous schemes even if someone tries to sneak one onto the command line', () => {
  const argv = ['/exe', 'javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi'];
  assert.strictEqual(extractHttpUrlFromArgv(argv), null);
});

test('ignores a malformed "http://" with nothing after it', () => {
  const argv = ['/exe', 'http://'];
  assert.strictEqual(extractHttpUrlFromArgv(argv), null);
});

test('returns null for an argv with no URL at all', () => {
  assert.strictEqual(extractHttpUrlFromArgv(['/path/to/GlozaNet.exe']), null);
});

test('returns null for a non-array input (defensive)', () => {
  assert.strictEqual(extractHttpUrlFromArgv(undefined), null);
  assert.strictEqual(extractHttpUrlFromArgv(null), null);
  assert.strictEqual(extractHttpUrlFromArgv('not-an-array'), null);
});

test('skips a non-string argv entry without throwing', () => {
  const argv = ['/exe', 42, null, { url: 'https://example.com' }, 'https://real.example.com'];
  assert.strictEqual(extractHttpUrlFromArgv(argv), 'https://real.example.com');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
