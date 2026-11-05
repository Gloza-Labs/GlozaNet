// ============================================================================
// test/window-controls-reserve-test.js — regression tests for the tab-row
// reserved-space mechanism that keeps tabs and the new-tab button from
// rendering underneath the native window controls (macOS traffic lights on
// the left; the Windows/Linux Window Controls Overlay on the right).
//
// Both sides now use the SAME mechanism: a fixed width computed once in
// main.js, pushed to the renderer as an inline CSS custom property
// (--mac-traffic-light-reserve / --win-controls-reserve) applied directly to
// #tab-row's own inline style. Earlier, the Windows/Linux side instead tried
// to read the overlay's real geometry back from the page via
// `env(titlebar-area-x/-width)`; that is NOT used anymore because those
// environment variables were not reliably populated in practice, which is
// exactly how tabs/new-tab ended up sliding under the real buttons. This
// file exists to catch any regression back toward that env()-only approach,
// as much as to check the current fixed-reserve approach is wired correctly.
//
// Runs under plain Node (no Electron binary required, same reasoning as
// test/adblock-engine-test.js and test/home-bookmarks-test.js): main.js
// requires 'electron' at the top, so its constants can't be imported
// directly here without a running Electron process. Instead this file
// re-derives them with a tiny source-level extraction (regex over the raw
// file text), so that if anyone changes the numbers, this test is forced to
// notice and re-validate the arithmetic rather than silently going stale.
//
// What this file does NOT (and cannot, in this sandbox) cover: actually
// measuring rendered tab/control positions in a live window, or
// clickability/hit-testing. Those require a real Electron app launch on
// each OS — see the completion report for exactly what was/wasn't run.
//
// Run with: node test/window-controls-reserve-test.js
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
const preloadSrc = fs.readFileSync(path.join(__dirname, '../src/preload.js'), 'utf8');
const rendererSrc = fs.readFileSync(path.join(__dirname, '../src/renderer.js'), 'utf8');
const cssSrc = fs.readFileSync(path.join(__dirname, '../src/styles.css'), 'utf8');

function extractConst(name) {
  const m = mainSrc.match(new RegExp(`const ${name}\\s*=\\s*(-?\\d+)`));
  assert(m, `could not find const ${name} in main.js — has it been renamed/removed?`);
  return Number(m[1]);
}

// ---------------------------------------------------------------------------
// [1] main.js: both reserves must be fixed, computed numbers — not derived
//     from any env()/runtime-geometry read — and both must be forwarded to
//     the renderer the same way.
// ---------------------------------------------------------------------------
test('1a. MAC_TRAFFIC_LIGHT_RESERVE_PX is still the sum of its three named inputs', () => {
  const inset = extractConst('MAC_TRAFFIC_LIGHT_INSET_X');
  const cluster = extractConst('MAC_TRAFFIC_LIGHT_CLUSTER_W');
  const buffer = extractConst('MAC_TRAFFIC_LIGHT_SAFETY_BUFFER');
  assert(
    /const MAC_TRAFFIC_LIGHT_RESERVE_PX\s*=\s*\n?\s*MAC_TRAFFIC_LIGHT_INSET_X \+ MAC_TRAFFIC_LIGHT_CLUSTER_W \+ MAC_TRAFFIC_LIGHT_SAFETY_BUFFER/.test(mainSrc),
    'MAC_TRAFFIC_LIGHT_RESERVE_PX must be defined as the sum of the three named constants'
  );
  assert(inset + cluster + buffer >= 60, 'the three inputs together should still reserve a sane minimum width');
});

test('1b. WIN_LINUX_CONTROLS_RESERVE_PX exists and is the button-width*count + safety-buffer formula', () => {
  const btnW = extractConst('WIN_LINUX_BUTTON_W');
  const btnCount = extractConst('WIN_LINUX_BUTTON_COUNT');
  const buffer = extractConst('WIN_LINUX_CONTROLS_SAFETY_BUFFER');
  assert(
    /const WIN_LINUX_CONTROLS_RESERVE_PX\s*=\s*\n?\s*WIN_LINUX_BUTTON_W \* WIN_LINUX_BUTTON_COUNT \+ WIN_LINUX_CONTROLS_SAFETY_BUFFER/.test(mainSrc),
    'WIN_LINUX_CONTROLS_RESERVE_PX must be defined as button width * button count + safety buffer, mirroring MAC_TRAFFIC_LIGHT_RESERVE_PX'
  );
  assert.strictEqual(btnCount, 3, 'there are exactly 3 caption buttons: minimize, maximize/restore, close');
  const total = btnW * btnCount + buffer;
  assert(total >= 150, `computed win/linux reserve (${total}px) looks too small to safely clear 3 real caption buttons plus drift`);
});

test('1c. the WIN_LINUX_CONTROLS_RESERVE_PX formula itself does not reference env(titlebar-area-*)', () => {
  const m = mainSrc.match(/const WIN_LINUX_CONTROLS_RESERVE_PX\s*=\s*\n?\s*[^;]*;/);
  assert(m, 'expected the WIN_LINUX_CONTROLS_RESERVE_PX declaration');
  assert(!/env\(titlebar-area/.test(m[0]), 'the reserve must be a plain fixed-number formula, not derived from env(titlebar-area-*) at runtime');
});

test('1d. prefsForRenderer forwards BOTH reserves to the renderer', () => {
  const m = mainSrc.match(/function prefsForRenderer\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/);
  assert(m, 'expected a prefsForRenderer() function');
  assert(/macTrafficLightReserve\s*:\s*MAC_TRAFFIC_LIGHT_RESERVE_PX/.test(m[1]), 'prefsForRenderer must forward macTrafficLightReserve');
  assert(/winLinuxControlsReserve\s*:\s*WIN_LINUX_CONTROLS_RESERVE_PX/.test(m[1]), 'prefsForRenderer must forward winLinuxControlsReserve');
});

// ---------------------------------------------------------------------------
// [2] preload.js: both reserves must be pushed pre-paint as inline custom
//     properties on <html>, gated to the correct platform.
// ---------------------------------------------------------------------------
test('2a. preload.js sets --mac-traffic-light-reserve only on mac', () => {
  assert(
    /root\.dataset\.platform === 'mac' && Number\.isFinite\(prefs\.macTrafficLightReserve\)\)\s*\{\s*\n\s*root\.style\.setProperty\('--mac-traffic-light-reserve'/.test(preloadSrc),
    'preload.js must gate --mac-traffic-light-reserve to data-platform === "mac"'
  );
});

test('2b. preload.js sets --win-controls-reserve only on non-mac (win/linux)', () => {
  assert(
    /root\.dataset\.platform !== 'mac' && Number\.isFinite\(prefs\.winLinuxControlsReserve\)\)\s*\{\s*\n\s*root\.style\.setProperty\('--win-controls-reserve'/.test(preloadSrc),
    'preload.js must gate --win-controls-reserve to data-platform !== "mac" (win/linux)'
  );
});

// ---------------------------------------------------------------------------
// [3] renderer.js: a belt-and-suspenders apply function must exist for the
//     win/linux side, mirroring applyMacTabRowReserve(), and must be called
//     at load and on every prefs update (the two points state can change).
// ---------------------------------------------------------------------------
test('3a. applyWinLinuxControlsReserve() exists and sets padding-inline-end from --win-controls-reserve', () => {
  const m = rendererSrc.match(/function applyWinLinuxControlsReserve\s*\(\)\s*\{([\s\S]*?)\n\}/);
  assert(m, 'expected an applyWinLinuxControlsReserve() function mirroring applyMacTabRowReserve()');
  assert(/paddingInlineEnd\s*=\s*'var\(--win-controls-reserve\)'/.test(m[1]), 'must apply the reserve as #tab-row.style.paddingInlineEnd, bypassing the stylesheet cascade, exactly like the mac function does for paddingInlineStart');
  assert(/dataset\.platform === 'mac'/.test(m[1]), 'must skip reservation on macOS (mac already has its own left-side reserve)');
  assert(/dataset\.titlebar === 'native'/.test(m[1]), 'must skip reservation in native title-bar mode (no overlay is requested there)');
});

test('3b. applyWinLinuxControlsReserve is called at script load', () => {
  assert(/\napplyWinLinuxControlsReserve\(\);/.test(rendererSrc), 'applyWinLinuxControlsReserve() must run immediately at script load, like applyMacTabRowReserve()');
});

test('3c. applyWinLinuxControlsReserve is re-applied from applyPrefs (so later prefs pushes keep it correct)', () => {
  const m = rendererSrc.match(/function applyPrefs\s*\([^)]*\)\s*\{([\s\S]*?)\n\}/);
  assert(m, 'expected an applyPrefs() function');
  assert(/applyWinLinuxControlsReserve\(\);/.test(m[1]), 'applyPrefs must call applyWinLinuxControlsReserve(), or a later prefs-updated push (e.g. a title-bar-mode toggle) can leave a stale/missing reserve behind');
  assert(/applyMacTabRowReserve\(\);/.test(m[1]), 'applyPrefs must still also call applyMacTabRowReserve() (macOS must keep working)');
});

// ---------------------------------------------------------------------------
// [4] CSS: the right-side (win/linux) and left-side (mac) reservation rules
//     must exist, use the fixed custom-property mechanism (not env()), and
//     must not cross-apply to the wrong platform.
// ---------------------------------------------------------------------------
test('4b. win/linux #tab-row reserves space on the END (right, in LTR) via var(--win-controls-reserve)', () => {
  const m = cssSrc.match(/\[data-platform="win"\] #tab-row,\s*\n\[data-platform="linux"\] #tab-row\s*\{([^}]*)\}/);
  assert(m, 'expected a combined win+linux #tab-row rule reserving end-inline space');
  assert(/padding-inline-end:\s*var\(--win-controls-reserve\)/.test(m[1]), 'win/linux must reserve padding-inline-END using the shared --win-controls-reserve custom property');
  assert(!/padding-inline-start/.test(m[1]), 'win/linux must not also push the START edge — only macOS has controls on the left');
});

test('4c. a non-trivial fallback value for --win-controls-reserve exists on :root', () => {
  const m = cssSrc.match(/:root\s*\{\s*--win-controls-reserve:\s*(\d+)px;?\s*\}/);
  assert(m, 'expected a :root { --win-controls-reserve: Npx; } fallback declaration');
  assert(Number(m[1]) >= 150, 'fallback must be a conservative estimate for 3 real caption buttons, not a small/zero value');
});

test('4d. macOS #tab-row reserves space on the START (left) via the computed --mac-traffic-light-reserve', () => {
  const m = cssSrc.match(/\[data-platform="mac"\] #tab-row\s*\{([^}]*)\}/);
  assert(m, 'expected a [data-platform="mac"] #tab-row rule');
  assert(/padding-inline-start:\s*var\(--mac-traffic-light-reserve\)/.test(m[1]), 'macOS must reserve padding-inline-START using --mac-traffic-light-reserve');
  assert(!/padding-inline-end/.test(m[1]), 'macOS must not also reserve the END edge — its controls are only on the left');
});

test('4e. macOS does not pick up the win/linux right-side rule, and vice versa (selectors stay platform-exclusive)', () => {
  assert(
    !/\[data-platform="mac"\] #tab-row,\s*\n\[data-platform="win"\] #tab-row/.test(cssSrc),
    'macOS must never be combined into the same selector list as win/linux'
  );
});

test('4f. real (OS-drawn) title bar mode clears both reservations back to plain padding', () => {
  const m = cssSrc.match(/\[data-titlebar="native"\] #tab-row\s*\{([^}]*)\}/);
  assert(m, 'expected a [data-titlebar="native"] #tab-row rule');
  assert(/padding-inline-end:\s*var\(--sp-3\)/.test(m[1]) && /padding-inline-start:\s*var\(--sp-3\)/.test(m[1]), 'native title bar mode should own the full row width on both sides, with only the baseline spacing token applied');
});

test('4g. macOS real fullscreen reclaims the left-side reserve (lights are hidden there)', () => {
  assert(
    /html\[data-platform="mac"\]\.is-fullscreen #tab-row\s*\{[^}]*padding-inline-start:\s*var\(--sp-3\)/.test(cssSrc),
    'macOS fullscreen must reclaim the traffic-light reserve back down to the baseline spacing token'
  );
});

// ---------------------------------------------------------------------------
// [5] Hit-testing: the tab row's drag handling must not swallow clicks
//     meant for tabs/new-tab or the controls.
// ---------------------------------------------------------------------------
test('5a. #tab-row interactive children opt out of the OS drag region (no-drag)', () => {
  assert(/-webkit-app-region:\s*no-drag/.test(cssSrc), 'interactive #tab-row children must set -webkit-app-region: no-drag, or the custom drag handling can swallow clicks meant for tabs/new-tab');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
