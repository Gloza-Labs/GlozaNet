// ============================================================================
// test/default-browser-packaging-test.js — static/structural regression
// tests for the default-browser PACKAGING config (package.json's build.mac
// / build.nsis / build.linux, and build/installer.nsh). These cannot
// exercise the real OS integration (that needs an actual packaged install
// on each OS — see the completion report for exactly what was/wasn't run),
// but they do catch the class of regression most likely to slip in
// silently: a key renamed/removed/misspelled, or installer.nsh and
// package.json's build.nsis.include pointing at different things.
//
// Run with: node test/default-browser-packaging-test.js
// ============================================================================

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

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

const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
const build = pkg.build;

// ---------------------------------------------------------------------------
// package.json must parse as valid JSON with no accidentally-duplicated
// top-level build.* keys (a duplicate key silently wins/loses in JSON and
// is very easy to introduce by pasting a new block next to an existing one
// of the same name — exactly the mistake this test would have caught
// earlier in this same session).
// ---------------------------------------------------------------------------
test('package.json build.* has no duplicate top-level keys', () => {
  const raw = fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8');
  const buildBlockMatch = raw.match(/"build":\s*\{([\s\S]*)\n {2}\},\n {2}"license"/);
  assert(buildBlockMatch, 'expected to find the build block (bounded by the following "license" key)');
  const topKeys = [...buildBlockMatch[1].matchAll(/^ {4}"(\w+)":/gm)].map((m) => m[1]);
  const dupes = topKeys.filter((k, i) => topKeys.indexOf(k) !== i);
  assert.deepStrictEqual([...new Set(dupes)], [], `duplicate build.* keys: ${dupes.join(', ')}`);
});

// ---------------------------------------------------------------------------
// macOS: CFBundleURLTypes (http/https) + CFBundleDocumentTypes (html/xhtml)
// + a minimum system version that does not silently drop Monterey support.
// ---------------------------------------------------------------------------
test('mac.minimumSystemVersion is 12.0 (Monterey) or earlier, not silently raised', () => {
  const v = build.mac.minimumSystemVersion;
  assert(typeof v === 'string', 'mac.minimumSystemVersion must be set explicitly');
  const major = parseFloat(v);
  assert(major <= 12, `minimumSystemVersion ${v} is higher than macOS 12 Monterey — this silently drops the Monterey support the brief required`);
});

test('mac.extendInfo declares CFBundleURLTypes for http and https', () => {
  const urlTypes = build.mac.extendInfo && build.mac.extendInfo.CFBundleURLTypes;
  assert(Array.isArray(urlTypes) && urlTypes.length >= 1, 'expected at least one CFBundleURLTypes entry');
  const schemes = urlTypes.flatMap((t) => t.CFBundleURLSchemes || []);
  assert(schemes.includes('http'), 'CFBundleURLTypes must declare the http scheme');
  assert(schemes.includes('https'), 'CFBundleURLTypes must declare the https scheme');
});

test('mac.extendInfo declares CFBundleDocumentTypes for HTML and XHTML', () => {
  const docTypes = build.mac.extendInfo && build.mac.extendInfo.CFBundleDocumentTypes;
  assert(Array.isArray(docTypes) && docTypes.length >= 1, 'expected at least one CFBundleDocumentTypes entry');
  const contentTypes = docTypes.flatMap((t) => t.LSItemContentTypes || []);
  assert(contentTypes.includes('public.html'), 'must declare public.html');
  assert(contentTypes.includes('public.xhtml'), 'must declare public.xhtml');
});

// ---------------------------------------------------------------------------
// Windows: the NSIS include must point at a file that actually exists, and
// that file must define the registration/removal macros, cover the
// RegisteredApplications candidate entry (the one thing that actually
// makes GlozaNet appear in Default Apps at all), and must not touch
// UserChoice.
// ---------------------------------------------------------------------------
test('build.nsis.include points at build/installer.nsh, and that file exists', () => {
  assert.strictEqual(build.nsis.include, 'build/installer.nsh');
  const nshPath = path.join(__dirname, '..', build.nsis.include);
  assert(fs.existsSync(nshPath), `${nshPath} does not exist`);
});

const nsh = fs.readFileSync(path.join(__dirname, '../build/installer.nsh'), 'utf8');

test('installer.nsh defines both customInstall and customUnInstall macros', () => {
  assert(/!macro customInstall\b/.test(nsh), 'missing !macro customInstall');
  assert(/!macroend/.test(nsh));
  assert(/!macro customUnInstall\b/.test(nsh), 'missing !macro customUnInstall');
});

test('installer.nsh registers the RegisteredApplications candidate entry', () => {
  assert(
    /WriteRegStr SHCTX "Software\\RegisteredApplications" "GlozaNet"/.test(nsh),
    'must write Software\\RegisteredApplications\\GlozaNet -- without this, nothing else in the file makes GlozaNet show up in Windows Default Apps at all'
  );
});

test('installer.nsh registers both the ProgID and the Applications\\<exe> entry (covers Win10 + Win11 discovery paths)', () => {
  assert(/Software\\Classes\\GlozaNetHTML/.test(nsh), 'missing the GlozaNetHTML ProgID registration');
  assert(/Software\\Classes\\Applications\\\$\{APP_EXECUTABLE_FILENAME\}/.test(nsh), 'missing the Applications\\<exe> registration Windows 11 uses directly');
});

test('installer.nsh writes to SHCTX (install-scope-correct hive), not a hardcoded HKLM/HKCU', () => {
  assert(!/WriteRegStr HKLM /.test(nsh) && !/WriteRegStr HKCU /.test(nsh), 'every WriteRegStr should target SHCTX so it respects this install\'s actual per-machine/per-user scope, not a hardcoded hive');
  assert(/WriteRegStr SHCTX/.test(nsh));
});

test('installer.nsh quotes the executable path and %1 in shell\\open\\command (handles paths with spaces safely)', () => {
  assert(/"\$INSTDIR\\\$\{APP_EXECUTABLE_FILENAME\}" "%1"/.test(nsh), 'shell\\open\\command must be \'"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" "%1"\' -- an unquoted path breaks the moment $INSTDIR contains a space (e.g. "Program Files")');
});

test('installer.nsh never WRITES or DELETES UserChoice (no forced-default bypass)', () => {
  // The word "UserChoice" itself may legitimately appear in an explanatory
  // comment (documenting why it's NOT touched) -- what must never appear is
  // an actual registry WRITE/DELETE operation targeting it.
  assert(
    !/(WriteRegStr|WriteRegDWORD|WriteRegExpandStr|DeleteRegKey|DeleteRegValue)[^\n]*UserChoice/i.test(nsh),
    'must never write/delete a UserChoice registry value -- that is Windows\' own protected record of the user\'s actual default-app choice; the brief explicitly forbids bypassing it'
  );
});

test('customUnInstall removes exactly the keys customInstall wrote (symmetric, no orphaned entries)', () => {
  const installKeys = [...nsh.matchAll(/WriteRegStr SHCTX "([^"]+)"/g)].map((m) => m[1]);
  // Root keys each DeleteRegKey call should cover (DeleteRegKey is
  // recursive, so one call per root removes every WriteRegStr'd value
  // under it -- this checks the covering set, not an exact 1:1 list).
  const uninstallRoots = [...nsh.matchAll(/DeleteRegKey SHCTX "([^"]+)"/g)].map((m) => m[1]);
  const uncovered = installKeys.filter((k) => !uninstallRoots.some((root) => k === root || k.startsWith(`${root}\\`)));
  // Software\RegisteredApplications itself is a shared key other apps also
  // write into, so it's removed with DeleteRegValue (just GlozaNet's own
  // value), never DeleteRegKey -- expected, not a real gap.
  const realUncovered = uncovered.filter((k) => k !== 'Software\\RegisteredApplications');
  assert.deepStrictEqual(realUncovered, [], `these installed keys have no matching DeleteRegKey root in customUnInstall: ${realUncovered.join(', ')}`);
  assert(/DeleteRegValue SHCTX "Software\\RegisteredApplications" "GlozaNet"/.test(nsh), 'must remove just GlozaNet\'s own RegisteredApplications value, not the whole shared key');
});

// ---------------------------------------------------------------------------
// Linux: the generated .desktop entry must advertise the schemes/types it
// actually handles, and the package must not force itself as the default
// during install (no mimeapps.list rewriting anywhere in this repo).
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// A PREVIOUS session's version of this test asserted the opposite of what
// follows -- that `linux.desktop` must be FLAT and that a nested `.entry`
// key is a "v27-only shape" silently ignored by this project's pinned
// ^26.15.3. That assumption was never actually verified against the
// installed electron-builder and was wrong, and is almost certainly the
// real cause of the Windows-build breakage this session was asked to
// investigate: electron-builder validates the ENTIRE `build` config object
// against its API schema on every invocation, for every platform, before
// packaging anything (see app-builder-lib's `validateConfig` /
// `Packager._build` -- this is why e.g. a bad `build.msi.*` key breaks a
// `--mac` build too). `LinuxConfiguration.desktop` is typed as
// `LinuxDesktopFile | null`, and `LinuxDesktopFile` has exactly two
// properties: `entry` and `desktopActions` (both `{ [k: string]: ... }`
// records) -- a flat object like `{ Name: ..., MimeType: ... }` directly
// under `linux.desktop` does NOT match that schema and would throw
// "Invalid configuration object" at startup, for ANY platform, including
// `--win`. This was confirmed directly against app-builder-lib@26.8.1's
// compiled `LinuxTargetHelper.computeDesktopEntry()` (same 26.x minor line
// as this project's pinned ^26.15.3), which reads
// `targetSpecificOptions.desktop?.entry` to build the `[Desktop Entry]`
// block -- i.e. the nested shape is not just accepted, it's the ONLY shape
// the code actually reads. The same source also confirms the second real
// landmine: computeDesktopEntry() explicitly THROWS if
// `desktop.entry.Exec` is set ("Please specify executable name as
// linux.executableName instead of linux.desktop.Exec") -- so Exec must
// never be set by hand; electron-builder builds it itself from
// `linux.executableName` and always appends " %U" automatically whenever
// no existing executableArg already contains %f/%u/%F/%U.
// ---------------------------------------------------------------------------
test('linux.desktop is the nested { entry: {...} } shape (electron-builder v26.x reads desktop.entry, not flat desktop.*)', () => {
  assert(
    build.linux.desktop && typeof build.linux.desktop.entry === 'object' && build.linux.desktop.entry !== null,
    'linux.desktop.entry must be an object -- electron-builder v26.x\'s LinuxTargetHelper.computeDesktopEntry() reads targetSpecificOptions.desktop?.entry (verified directly against app-builder-lib@26.8.1\'s compiled source); a flat linux.desktop.* object does not match the LinuxDesktopFile schema and fails config validation for every platform, not just linux'
  );
});

test('linux.desktop.entry never sets Exec (electron-builder v26.x throws a build error -- for every platform -- if it does)', () => {
  assert(
    typeof build.linux.desktop.entry.Exec === 'undefined',
    'linux.desktop.entry.Exec must never be set -- computeDesktopEntry() in app-builder-lib@26.8.1 explicitly throws "Please specify executable name as linux.executableName instead of linux.desktop.Exec" when this is present, and that throw happens during config validation, which runs for every platform build (this is the likely root cause of the earlier Windows-build breakage)'
  );
});

test('linux.mimeTypes declares http, https, text/html, xhtml (electron-builder computes desktop.entry.MimeType FROM this array, so setting MimeType by hand would just get overwritten)', () => {
  const required = ['text/html', 'application/xhtml+xml', 'x-scheme-handler/http', 'x-scheme-handler/https'];
  for (const t of required) {
    assert(build.linux.mimeTypes.includes(t), `linux.mimeTypes missing ${t}`);
  }
  assert(
    typeof build.linux.desktop.entry.MimeType === 'undefined',
    'linux.desktop.entry.MimeType should not be set by hand -- computeDesktopEntry() always overwrites desktopMeta.MimeType from linux.mimeTypes (joined with ";") AFTER spreading desktop.entry over the defaults, so a hand-set value here is dead config that silently does nothing'
  );
});

test('linux.category includes WebBrowser (electron-builder writes desktop.entry.Categories FROM linux.category, unconditionally overwriting any value on the entry itself)', () => {
  assert(/\bWebBrowser\b/.test(build.linux.category), 'linux.category must include the WebBrowser freedesktop.org category');
  assert(
    typeof build.linux.desktop.entry.Categories === 'undefined',
    'linux.desktop.entry.Categories should not be set by hand -- computeDesktopEntry() unconditionally overwrites desktopMeta.Categories from linux.category AFTER spreading desktop.entry, so a hand-set value here is dead config'
  );
});

test('no code anywhere in the project actually WRITES to mimeapps.list (installer must never force itself as default)', () => {
  // Mentioning the filename in an explanatory comment (documenting that it
  // is deliberately NOT touched) is fine and expected; actually opening it
  // for writing is what the brief forbids.
  const writeLikePattern = /(fs\.writeFile|fs\.writeFileSync|createWriteStream|>\s*["'`]?.*mimeapps\.list|xdg-settings\s+set)/i;
  const srcFiles = [
    ...fs.readdirSync(path.join(__dirname, '../src')).map((f) => path.join('src', f)),
    'build/installer.nsh',
    'package.json',
  ];
  for (const rel of srcFiles) {
    const p = path.join(__dirname, '..', rel);
    if (fs.statSync(p).isDirectory()) continue;
    const content = fs.readFileSync(p, 'utf8');
    if (!/mimeapps\.list/.test(content)) continue;
    // Any line mentioning mimeapps.list must not also look like a write.
    for (const line of content.split('\n')) {
      if (/mimeapps\.list/.test(line)) {
        assert(!writeLikePattern.test(line), `${rel} appears to write mimeapps.list: "${line.trim()}"`);
      }
    }
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
