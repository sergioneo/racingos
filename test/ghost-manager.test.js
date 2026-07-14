#!/usr/bin/env node
// End-to-end deterministic validation of GhostManager: record a lap -> persist
// -> it becomes the active ghost -> playback positions the visual by elapsed
// time -> the live delta is computed. Runs in pure Node: GhostStorage auto-falls
// back to its in-memory backend (no IndexedDB here) and THREE builds headlessly.
//
// This is the spec's "deterministic dev validation hook" — it exercises the real
// integration logic (frame building, lap lifecycle, retention, playback, delta)
// without a browser, covering several acceptance criteria.
import assert from 'node:assert/strict';
import * as THREE from 'three';

// Controllable clock BEFORE importing the manager (it reads global.performance).
const CLOCK = { t: 0 };
global.performance = { now: () => CLOCK.t };
// hideCarInterior (pulled in by ghost-visual) does not need a DOM; no other
// browser globals are required for the manager's logic.

const { GhostManager } = await import('../ghosts/ghost-manager.js');

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const __dirname = dirname(fileURLToPath(import.meta.url));

// --- Minimal but realistic mock game -------------------------------------
function makeTemplate() {
  const g = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  mesh.name = 'BODY';
  g.add(mesh);
  return g;
}

function makeGame() {
  const total = 1000;
  const waypoints = [];
  const cumulativeDistances = [];
  for (let i = 0; i <= 100; i++) {
    waypoints.push({ x: i * 10, z: 0 });
    cumulativeDistances.push(i * 10);
  }
  return {
    scene: new THREE.Scene(),
    spectatorMode: false,
    gameMode: 'qualifying', // -> playback enabled by default
    lapState: 'racing',
    playerHasStartedLap: true,
    lapStartTime: 0,
    playerWaypoint: 0,
    carGroundOffset: 0.35,
    carVisualTemplate: makeTemplate(),
    selectedTrack: { id: 'testtrack' },
    carSetup: { weather: 'clear', tcEnabled: true, absEnabled: true, damageMode: 'some', tireCompound: 'MEDIUM' },
    track: { length: total, properties: { version: '1' }, getElevationAt: () => ({ y: 0 }) },
    car: {
      position: { x: 0, y: 0.35, z: 0 }, angle: 0,
      getSpeedKmh: () => 100, lastThrottle: 1, lastBrake: 0, steerAngle: 0,
      gear: 5, rpm: 10000, getBatteryPercent: () => 80, aeroMode: 'STANDARD',
      overtakeActive: false, boostActive: false, dnf: false, isWrecked: false,
    },
    racingLine: { totalLength: total, waypoints, cumulativeDistances },
    findNearestWaypoint: (x) => Math.max(0, Math.min(100, Math.round(x / 10))),
    getRaceLapDistance: (wp) => cumulativeDistances[wp] || 0,
    playerLapTrace: { validity: { allWheelsOutSamples: 0, wheelsOffSamples: 0 } },
  };
}

// Drive a full lap: x advances 0..1000 as time advances 0..durationMs.
async function driveLap(gm, game, { durationMs, speedScale = 1, invalid = false }) {
  game.lapStartTime = 0;
  gm.onLapStarted();
  if (invalid) game.playerLapTrace.validity.allWheelsOutSamples = 5;
  else game.playerLapTrace.validity.allWheelsOutSamples = 0;
  for (let t = 0; t <= durationMs; t += 50) {
    CLOCK.t = t;
    game.car.position.x = (t / durationMs) * 1000;
    gm.recordFrame();
  }
  CLOCK.t = durationMs;
  await gm.onLapCompleted({ lapTimeMs: durationMs * speedScale, sectorTimesMs: [durationMs / 3, durationMs / 3, durationMs / 3] });
}

async function main() {
  // --- record -> persist -> becomes active ghost -------------------------
  {
    const game = makeGame();
    const gm = new GhostManager(game);
    await gm.init();
    assert.ok(gm.visual, 'ghost visual should be created and added to the scene');
    assert.ok(game.scene.children.includes(gm.visual), 'ghost visual must be in the scene graph');
    assert.equal(gm.playback.hasGhost(), false, 'no ghost before any lap');

    await driveLap(gm, game, { durationMs: 1000 });

    const active = await gm.storage.getActiveGhost(gm._currentCompat);
    assert.ok(active, 'a personal best should be stored after a clean lap');
    assert.equal(active.metadata.lapTimeMs, 1000);
    assert.equal(active.metadata.isClean, true);
    assert.ok(active.frames.length >= 20, `expected ~21 frames, got ${active.frames.length}`);
    assert.equal(gm.playback.hasGhost(), true, 'active ghost reloaded for the next lap');
  }

  // --- playback positions the visual by elapsed time + delta ~0 ----------
  {
    const game = makeGame();
    const gm = new GhostManager(game);
    await gm.init();
    await driveLap(gm, game, { durationMs: 1000 });

    // Now "drive" the next lap and sample playback mid-lap.
    game.lapStartTime = 0;
    CLOCK.t = 500;
    game.car.position.x = 500; // player exactly matches the ghost's recorded pace
    gm.updatePlayback();
    assert.equal(gm.visual.visible, true, 'ghost should be visible while racing');
    assert.ok(Math.abs(gm.visual.position.x - 500) < 1, `ghost x ~500, got ${gm.visual.position.x}`);
    const delta = gm.getDeltaMs();
    assert.ok(delta != null && Math.abs(delta) < 1, `delta ~0 when matching pace, got ${delta}`);
  }

  // --- faster replaces PB; slower + invalid do not -----------------------
  {
    const game = makeGame();
    const gm = new GhostManager(game);
    await gm.init();
    await driveLap(gm, game, { durationMs: 1000 });                 // PB = 1000
    await driveLap(gm, game, { durationMs: 1000, speedScale: 1.1 }); // 1100 slower
    let active = await gm.storage.getActiveGhost(gm._currentCompat);
    assert.equal(active.metadata.lapTimeMs, 1000, 'slower lap must not replace PB');

    await driveLap(gm, game, { durationMs: 1000, speedScale: 0.9 }); // 900 faster
    active = await gm.storage.getActiveGhost(gm._currentCompat);
    assert.equal(active.metadata.lapTimeMs, 900, 'faster lap replaces PB');

    // Invalid (even if very fast) never becomes PB.
    await driveLap(gm, game, { durationMs: 1000, speedScale: 0.5, invalid: true }); // 500 invalid
    active = await gm.storage.getActiveGhost(gm._currentCompat);
    assert.equal(active.metadata.lapTimeMs, 900, 'invalid fast lap must not replace PB');
    const inv = await gm.storage.getGhostByRole(gm._currentCompat, 'latest_invalid');
    assert.ok(inv && inv.metadata.isClean === false, 'invalid lap stored as latest_invalid');
  }

  // --- compatibility: changing weather hides the stored ghost ------------
  {
    const game = makeGame();
    const gm = new GhostManager(game);
    await gm.init();
    await driveLap(gm, game, { durationMs: 1000 });
    assert.ok(await gm.storage.getActiveGhost(gm._currentCompat), 'PB exists in clear weather');

    // Simulate a new session with different weather -> different bucket/compat.
    game.carSetup.weather = 'heavy_rain';
    await gm.loadGhostBySource('personal_best');
    assert.equal(gm.playback.hasGhost(), false, 'dry PB must not auto-load in the rain');
  }

  // --- changing tyres/assists keeps the ghost, with a condition note -------
  {
    const game = makeGame(); // carSetup.tireCompound = 'MEDIUM'
    const gm = new GhostManager(game);
    await gm.init();
    await driveLap(gm, game, { durationMs: 1000 }); // PB set on MEDIUM

    // Switch to SOFT — a normal setup change. The ghost must NOT disappear.
    game.carSetup.tireCompound = 'SOFT';
    await gm.loadGhostBySource('personal_best');
    assert.equal(gm.playback.hasGhost(), true, 'ghost stays raceable after a tyre change');

    const label = gm.getActiveGhostLabel();
    assert.ok(label && label.text, 'ghost label present');
    assert.equal(label.incompatibleReason, null, 'a tyre change is not an incompatibility');
    assert.equal(label.conditionNote, 'MEDIUM', 'notes the ghost was set on different tyres');

    // Back on MEDIUM -> no note (same conditions).
    game.carSetup.tireCompound = 'MEDIUM';
    await gm.loadGhostBySource('personal_best');
    assert.equal(gm.getActiveGhostLabel().conditionNote, null, 'no note when tyres match');
  }

  // --- reset abandons an in-progress recording ---------------------------
  {
    const game = makeGame();
    const gm = new GhostManager(game);
    await gm.init();
    gm.onLapStarted();
    CLOCK.t = 0; game.car.position.x = 0; gm.recordFrame();
    CLOCK.t = 100; game.car.position.x = 100; gm.recordFrame();
    assert.ok(gm.recorder.getCurrentFrameCount() > 0);
    gm.onSessionReset();
    assert.equal(gm.recorder.isRecording(), false, 'reset cancels recording');
    // A completion after reset must not persist a corrupted lap.
    const before = (await gm.listAvailableGhosts()).length;
    await gm.onLapCompleted({ lapTimeMs: 999 });
    const after = (await gm.listAvailableGhosts()).length;
    assert.equal(after, before, 'no ghost stored from an abandoned recording');
  }

  // --- session provenance stamped on recorded ghosts ---------------------
  {
    const game = makeGame();
    const gm = new GhostManager(game);
    await gm.init();
    assert.ok(Number.isFinite(gm._sessionStartMs), 'manager stamps a session start');

    await driveLap(gm, game, { durationMs: 1000 }); // session lap 1
    const clean = await gm.storage.getGhostByRole(gm._currentCompat, 'latest_clean');
    assert.equal(clean.metadata.sessionLapIndex, 1, 'first recorded lap is session lap 1');
    assert.equal(clean.metadata.sessionStartMs, gm._sessionStartMs, 'stamped with the manager session start');
    assert.ok(clean.metadata.createdAtMs >= gm._sessionStartMs, 'created at/after session start');

    // The session counter advances per completed lap.
    await driveLap(gm, game, { durationMs: 1050 });
    assert.equal(gm._sessionLapCount, 2, 'session lap counter increments per lap');
  }

  // --- getActiveGhostLabel names a recorded lap by provenance ------------
  {
    const game = makeGame();
    const gm = new GhostManager(game);
    await gm.init();
    assert.equal(gm.getActiveGhostLabel(), null, 'no label before any ghost');
    await driveLap(gm, game, { durationMs: 1000 });
    const label = gm.getActiveGhostLabel();
    assert.ok(label, 'label present once a ghost is loaded');
    assert.equal(label.text, 'This Session (lap 1)');
    assert.ok('deltaMs' in label, 'label carries the live delta field');
  }

  // --- importing a real FastF1 lap makes it the active ghost -------------
  {
    const line = JSON.parse(readFileSync(join(__dirname, '../circuits/miami-optimized.json'), 'utf8')).racingLine;
    const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures/fastf1-ant-miami-q.json'), 'utf8'));

    const wps = line.waypoints;
    const game = makeGame();
    game.selectedTrack = { id: 'miami' };
    game.track = { length: line.totalLength, properties: { version: '1' }, getElevationAt: () => ({ y: 0 }) };
    game.racingLine = { totalLength: line.totalLength, waypoints: wps, cumulativeDistances: line.cumulativeDistances };
    game.findNearestWaypoint = (x, z) => {
      let best = Infinity, bi = 0;
      for (let i = 0; i < wps.length; i++) {
        const d = (x - wps[i].x) ** 2 + (z - wps[i].z) ** 2;
        if (d < best) { best = d; bi = i; }
      }
      return bi;
    };
    game.getRaceLapDistance = (wp) => line.cumulativeDistances[wp] || 0;

    const gm = new GhostManager(game);
    await gm.init();
    const res = await gm.importGhostFromJson(fixture);
    assert.ok(res && res.ok, 'import succeeds');
    assert.equal(gm.playback.hasGhost(), true, 'imported ghost is loaded for playback');
    const label = gm.getActiveGhostLabel();
    assert.equal(label.text, 'ANT 2025', 'imported ghost labelled by driver + year');

    // A lap completing must NOT clobber the active imported reference.
    await driveLap(gm, game, { durationMs: 90000 });
    assert.equal(gm.getActiveGhostLabel().text, 'ANT 2025', 'import stays active after a lap');

    // Importing a lap for a different circuit is rejected with a clear message.
    const monacoFile = { tel: {
      time: Array.from({ length: 20 }, (_, i) => i * 4),
      speed: Array(20).fill(220), distance: Array.from({ length: 20 }, (_, i) => i * 260),
      x: Array.from({ length: 20 }, (_, i) => i), y: Array.from({ length: 20 }, (_, i) => i),
      rel_distance: Array.from({ length: 20 }, (_, i) => i / 19),
      throttle: Array(20).fill(100), brake: Array(20).fill(0), gear: Array(20).fill(7),
      rpm: Array(20).fill(11000), drs: Array(20).fill(0), z: Array(20).fill(0),
      dataKey: '2025-Monaco Grand Prix-Qualifying-LEC-12',
    } };
    await assert.rejects(() => gm.importGhostFromJson(monacoFile), /monaco/i);
  }

  console.log('ghost-manager tests passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
