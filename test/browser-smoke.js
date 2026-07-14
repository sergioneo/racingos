#!/usr/bin/env node
/**
 * Browser-module load smoke test — a no-network "browser gate".
 *
 * The golden baseline gate only exercises the HEADLESS sim; the browser-only files
 * (game.js, hud.js, environment-renderer.js, main.js, …) get ZERO coverage from it.
 * A real drive-a-lap harness needs a headless browser (Playwright/Chromium), which can't
 * be installed in this sandbox (no registry access). This is the achievable substitute:
 * under a minimal DOM/WebGL shim, it *imports and executes the top level* of each browser
 * module — which crucially runs the `Object.assign(Class.prototype, ...mixins)` installs.
 *
 * That catches the regression class that the composition extractions actually cause:
 * broken imports, missing/renamed exports, and mixin-wiring errors. It does NOT cover
 * render output or in-gameplay runtime — so a manual visual spot-check is still required
 * before release for any browser-affecting change. Treat this as "the bundle loads and the
 * prototypes assemble", not "the game behaves identically".
 *
 * Usage: node test/browser-smoke.js
 */

import process from 'node:process';

// ---- minimal DOM / browser-global shim (enough for module top-level execution) ----
const stubEl = () => ({
  classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
  style: {}, dataset: {}, width: 0, height: 0, innerHTML: '', textContent: '', value: '', children: [],
  addEventListener() {}, removeEventListener() {}, appendChild() {}, removeChild() {}, remove() {},
  setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
  querySelector() { return null; }, querySelectorAll() { return []; },
  getContext() { return null; }, getBoundingClientRect() { return { width: 0, height: 0, left: 0, top: 0 }; },
  focus() {}, blur() {}, click() {}, insertAdjacentHTML() {},
});
global.document = {
  createElement() { return stubEl(); }, createElementNS() { return stubEl(); },
  getElementById() { return stubEl(); }, querySelector() { return stubEl(); }, querySelectorAll() { return []; },
  body: stubEl(), head: stubEl(), documentElement: stubEl(), addEventListener() {}, removeEventListener() {},
};
global.window = {
  devicePixelRatio: 1, innerWidth: 1920, innerHeight: 1080, location: { search: '', href: '' },
  addEventListener() {}, removeEventListener() {}, matchMedia() { return { matches: false, addEventListener() {} }; },
  requestAnimationFrame() { return 0; }, cancelAnimationFrame() {}, setTimeout() { return 0; }, clearTimeout() {},
};
Object.defineProperty(global, 'navigator', { value: { userAgent: 'node', getGamepads() { return []; } }, configurable: true });
global.localStorage = { getItem() { return null; }, setItem() {}, removeItem() {} };
global.window.localStorage = global.localStorage;
global.performance = global.performance || { now() { return 0; } };
global.requestAnimationFrame = () => 0;
global.cancelAnimationFrame = () => {};
global.Image = class { constructor() { return stubEl(); } };
global.HTMLCanvasElement = class {};
global.HTMLElement = class {};

// Browser modules whose top-level execution we want to verify. game.js and
// environment-renderer.js run the big Object.assign prototype-mixin installs; importing
// them also transitively loads the game/* and environment/* helper modules.
const MODULES = [
  '../game.js',
  '../hud.js',
  '../environment-renderer.js',
  '../camera.js',
  '../pit-lane.js',
  '../track.js',
  '../circuit-loader.js',
  '../audio.js',
  '../particle-effects.js',
  '../weather-visuals.js',
  '../grandstand.js',
  '../track-markings.js',
  '../pit-stop-manager.js',
  '../ghosts/ghost-manager.js',
];

let failed = 0;
for (const m of MODULES) {
  try {
    await import(m);
    console.log(`  ok    ${m}`);
  } catch (e) {
    failed++;
    console.error(`  FAIL  ${m}\n        ${(e && e.message || String(e)).split('\n')[0]}`);
  }
}

// Prototype-method assertions. Object.assign(Class.prototype, ...mixins) silently no-ops a
// missing/renamed method or a mixin module left out of the assign list — that only crashes
// at runtime, which load-only can't see. So assert the critical mixed-in methods (incl. the
// ones extracted during the composition rewrite) are actually installed on each prototype.
async function assertProto(modulePath, exportName, methods) {
  try {
    const mod = await import(modulePath);
    const Cls = mod[exportName];
    if (typeof Cls !== 'function') { throw new Error(`export ${exportName} not found`); }
    const missing = methods.filter((m) => typeof Cls.prototype[m] !== 'function');
    if (missing.length) throw new Error(`${exportName}.prototype missing: ${missing.join(', ')}`);
    console.log(`  ok    ${exportName}.prototype (${methods.length} mixed-in methods present)`);
  } catch (e) {
    failed++;
    console.error(`  FAIL  ${exportName} prototype check\n        ${(e && e.message || String(e)).split('\n')[0]}`);
  }
}

console.log('');
await assertProto('../game.js', 'Game',
  ['animate', 'setupScene', 'checkBarrierCollisionForCar', 'checkCarCollisions', 'createCar']);
await assertProto('../environment-renderer.js', 'EnvironmentRenderer',
  ['addTracksideDetails', 'addEnvironment', 'addZones', 'addHangars', 'displaceTerrain', 'addForestBandZone', 'addTerrainPatchZone', '_isPitServiceCorridor']);
await assertProto('../hud.js', 'HUDManager',
  ['setup', 'update', 'updateLapTimer', 'updateDamageHud', 'updateMiniMap', 'updatePitStatus', 'updatePracticeTimingCard', 'updateTelemetry']);
await assertProto('../circuit-loader.js', 'CircuitLoader',
  // incl. circuit-analysis + circuit-geometry + barriers + mesh mixin methods
  ['parseGeoJSON', 'createTrackMesh', 'generateBarriers', 'computeCurvature',
   'calculateSpeedProfile', 'classifyCorners', 'detectChicanes', 'resampleOpenPolyline',
   'smoothPointsForRender', 'calculateNormals']);

console.log(`\nbrowser-smoke: ${MODULES.length - failed} checks ok`);
if (failed) { console.error('browser-smoke FAILED'); process.exit(1); }
console.log('browser-smoke passed (modules load + prototypes assemble; render NOT verified — manual spot-check before release)');
