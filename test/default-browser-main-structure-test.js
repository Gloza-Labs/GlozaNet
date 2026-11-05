// ============================================================================
// test/default-browser-main-structure-test.js — guards against the two real
// bugs found during this session's line-by-line review of main.js's
// default-browser external-URL-delivery code:
//
// 1. The cold-start / argv launch-URL handling inside app.whenReady() must
//    NOT create a tab directly (createTab()) -- every other startup path
//    (restore/homepage/seed/default) only ever creates its tab(s) once that
//    window's 'ui:ready' confirms the toolbar renderer is actually
//    listening. Calling createTab() straight from app.whenReady() would run
//    before any of that, and -- because the restore/homepage paths create
//    their own tabs later from 'ui:ready' regardless -- a direct call here
//    would get silently clobbered/switched-away-from once 'ui:ready' then
//    ran its own branch. The fix queues the url(s) on the WindowState
//    (pendingLaunchUrls, same pattern as pendingRestoreTabs/
//    pendingSeedTabId) and only 'ui:ready' actually creates the tab.
//
// 2. A str_replace mistake while adding (1) briefly deleted the final
//    `else { createWindow(); }` branch of the startupBehavior if/else
//    chain entirely and merged it into the 'homepage' branch instead,
//    which would have meant: no window created at all when
//    startupBehavior is neither 'restore' nor 'homepage' (likely every
//    fresh install's actual default value), and two windows created for
//    'homepage'. This checks the chain's shape directly so a similar
//    editing mistake can't slip back in unnoticed.
//
// Run with: node test/default-browser-main-structure-test.js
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

const mainSrc = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');

// ---------------------------------------------------------------------------
// [1] The whenReady cold-start block
// ---------------------------------------------------------------------------
const whenReadyMatch = mainSrc.match(/app\.whenReady\(\)\.then\(async \(\) => \{([\s\S]*)\n\}\);/);
test('app.whenReady() block exists and is extractable', () => {
  assert(whenReadyMatch, 'could not find app.whenReady().then(async () => { ... });');
});
const whenReadyBody = whenReadyMatch[0];

// The cold-start section: from "appIsReadyForUrls = true;" to the end of the
// whenReady body (that assignment only appears once, right at the start of
// this section).
const coldStartMatch = whenReadyBody.match(/appIsReadyForUrls = true;[\s\S]*/);
test('whenReady contains the appIsReadyForUrls cold-start section', () => {
  assert(coldStartMatch, 'expected an "appIsReadyForUrls = true;" section inside app.whenReady()');
});
const coldStartBody = coldStartMatch[0];

test('the cold-start section does NOT call createTab() directly', () => {
  assert(
    !/createTab\s*\(/.test(coldStartBody),
    'app.whenReady()\'s cold-start URL-delivery section must not call createTab() directly -- every startup path\'s tab(s) are created from \'ui:ready\', not here (see this file\'s header comment for why a direct call here is a real bug, not just a style preference)'
  );
});

test('the cold-start section queues the url(s) onto pendingLaunchUrls on a WindowState, not a standalone variable', () => {
  assert(
    /state\.pendingLaunchUrls\s*=\s*launchUrls/.test(coldStartBody),
    'expected the cold-start section to assign state.pendingLaunchUrls = launchUrls (queuing it for \'ui:ready\' to pick up), matching how pendingRestoreTabs/pendingSeedTabId are queued for the other startup paths'
  );
});

// ---------------------------------------------------------------------------
// [2] 'ui:ready' must be the one place that actually creates the tab(s) for
//     a queued launch URL.
// ---------------------------------------------------------------------------
const uiReadyMatch = mainSrc.match(/ipcMain\.on\('ui:ready',[\s\S]*?\n\}\);/);
test("ipcMain.on('ui:ready', ...) handler exists and is extractable", () => {
  assert(uiReadyMatch, "could not find ipcMain.on('ui:ready', ...)");
});
const uiReadyBody = uiReadyMatch[0];

test("'ui:ready' creates the tab(s) for state.pendingLaunchUrls, guarded by a non-empty check", () => {
  assert(
    /if \(state\.pendingLaunchUrls && state\.pendingLaunchUrls\.length\)/.test(uiReadyBody),
    "expected 'ui:ready' to check state.pendingLaunchUrls before acting on it"
  );
  assert(
    /state\.pendingLaunchUrls\.map\(\(u\) => createTab\(state, u,/.test(uiReadyBody) || /launchUrls\.map\(\(u\) => createTab\(state, u,/.test(uiReadyBody),
    "expected 'ui:ready' to actually call createTab() for each queued launch URL"
  );
});

test("'ui:ready' clears state.pendingLaunchUrls back to null after using it (no re-creation on a later reload)", () => {
  const section = uiReadyBody.slice(uiReadyBody.indexOf('pendingLaunchUrls'));
  assert(/state\.pendingLaunchUrls\s*=\s*null;/.test(section), 'expected state.pendingLaunchUrls to be nulled out after use');
});

// ---------------------------------------------------------------------------
// [3] The startupBehavior if/else chain's shape: exactly one createWindow()
//     call reachable per branch, and the chain must end in a plain `else`
//     (not be missing one, and not have a branch merged into another).
// ---------------------------------------------------------------------------
const chainMatch = mainSrc.match(
  /if \(startupPrefs\.startupBehavior === 'restore'\) \{[\s\S]*?\} else if \(startupPrefs\.startupBehavior === 'homepage'\) \{[\s\S]*?\n {2}\} else \{\n {4}createWindow\(\);\n {2}\}/
);
test("startupBehavior if/else chain has its final plain `else { createWindow(); }` branch intact", () => {
  assert(
    chainMatch,
    "could not find the full if ('restore') / else if ('homepage') / else { createWindow(); } chain as one contiguous, correctly-nested block -- this is exactly the shape a stray edit broke earlier in this session (the final else got merged into the 'homepage' branch, deleting the plain-default case entirely)"
  );
});

test("the 'homepage' branch calls createWindow() exactly once (a duplicate call was the other half of the same stray edit)", () => {
  const homepageBranch = mainSrc.match(/\} else if \(startupPrefs\.startupBehavior === 'homepage'\) \{([\s\S]*?)\n {2}\} else \{/);
  assert(homepageBranch, "could not isolate the 'homepage' branch");
  const createWindowCalls = (homepageBranch[1].match(/createWindow\(\)/g) || []).length;
  assert.strictEqual(createWindowCalls, 1, `'homepage' branch calls createWindow() ${createWindowCalls} times, expected exactly 1`);
});

// ---------------------------------------------------------------------------
// [4] macOS open-url must validate before loading (the other real bug found
//     in review: it used to pass the OS-delivered string straight to
//     openExternalUrlInBrowser -> createTab(..., { exact: true }) with no
//     validation at all, unlike the Windows/Linux argv path).
// ---------------------------------------------------------------------------
const openUrlMatch = mainSrc.match(/app\.on\('open-url', \(event, url\) => \{([\s\S]*?)\n {2}\}\);/);
test("the 'open-url' handler validates the url before calling openExternalUrlInBrowser", () => {
  assert(openUrlMatch, "could not find app.on('open-url', ...)");
  const body = openUrlMatch[1];
  assert(/isSafeBookmarkUrl\(url\)/.test(body), "'open-url' must validate with isSafeBookmarkUrl(url) (or equivalent) before trusting an OS-delivered string, exactly like extractHttpUrlFromArgv() already does for the Windows/Linux path");
  assert(/\^https\?:\\\/\\\//i.test(body) || /\/\^https\?:\\\/\\\//.test(body), "'open-url' must also check for an explicit http(s):// prefix, not just isSafeBookmarkUrl's bare-hostname-friendly check");
});

// ---------------------------------------------------------------------------
// [5] openExternalUrlInBrowser()'s "already ready" branch has the SAME race
//     as the whenReady cold-start section did: a window can exist (it's in
//     `windows` synchronously the moment createWindow() returns) before its
//     toolbar has fired 'ui:ready'. A second external-URL launch arriving
//     in that narrow window must also queue onto pendingLaunchUrls, not
//     call createTab() directly.
// ---------------------------------------------------------------------------
const openExternalFnMatch = mainSrc.match(/function openExternalUrlInBrowser\(rawUrl\) \{([\s\S]*?)\n\}/);
test('openExternalUrlInBrowser() exists and is extractable', () => {
  assert(openExternalFnMatch, 'could not find function openExternalUrlInBrowser(rawUrl) { ... }');
});
const openExternalFnBody = openExternalFnMatch[1];

test('openExternalUrlInBrowser() checks state.initialized before calling createTab() directly', () => {
  assert(/if \(!state\.initialized\)/.test(openExternalFnBody), 'expected a `if (!state.initialized)` guard before the direct createTab() call');
});

test('openExternalUrlInBrowser() queues onto state.pendingLaunchUrls (not a direct createTab call) when the window is not yet initialized', () => {
  const notInitializedBranch = openExternalFnBody.match(/if \(!state\.initialized\) \{([\s\S]*?)\n {4}return;\n {2}\}/);
  assert(notInitializedBranch, 'could not isolate the `if (!state.initialized) { ... return; }` branch');
  // Strip comment lines first -- this branch's own explanatory comment
  // legitimately mentions "createTab()" in prose, which a naive source-text
  // check would misread as an actual call.
  const codeOnly = notInitializedBranch[1].split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
  assert(!/createTab\(/.test(codeOnly), 'the not-yet-initialized branch must not call createTab() directly -- that is exactly the race being guarded against');
  assert(/state\.pendingLaunchUrls\s*=.*concat\(rawUrl\)/.test(notInitializedBranch[1]), 'expected the not-yet-initialized branch to append rawUrl onto state.pendingLaunchUrls');
});

test('openExternalUrlInBrowser() only calls createTab() directly AFTER the state.initialized check (not before it)', () => {
  const idxCheck = openExternalFnBody.indexOf('if (!state.initialized)');
  const idxCreateTab = openExternalFnBody.indexOf('createTab(state, rawUrl, { exact: true });');
  assert(idxCheck !== -1 && idxCreateTab !== -1 && idxCheck < idxCreateTab, 'the state.initialized check must come before the direct createTab() call');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
