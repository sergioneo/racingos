#!/usr/bin/env node
// GhostPlayback: time-indexed interpolation of a StoredGhost into a render-ready
// sample, plus distance->time lookup for the live delta. Pure (no THREE/DOM).
import assert from 'node:assert/strict';
import { GhostPlayback } from '../ghosts/ghost-playback.js';

const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const vecClose = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => close(v, b[i], eps));

function storedGhost() {
  return {
    metadata: { id: 'g', lapTimeMs: 200, frameRateHz: 20, trackLengthM: 5000, lapStartDistanceM: 100 },
    encoding: 'json-v1',
    frames: [
      { tMs: 0, position: [0, 0, 0], quaternion: [0, 0, 0, 1], yaw: 0, speedKph: 0, throttle: 0, brake: 1, steer: 0, gear: 1, rpm: 1000, ersDeploy: false, ersBatteryPct: 100, aeroMode: 'STANDARD', distanceAlongLapM: 100 },
      { tMs: 100, position: [10, 0, 0], quaternion: [0, 0, 0, 1], yaw: 0, speedKph: 50, throttle: 1, brake: 0, steer: 0.1, gear: 2, rpm: 9000, ersDeploy: true, ersBatteryPct: 60, aeroMode: 'LOW_DRAG_STRAIGHT', distanceAlongLapM: 150 },
      { tMs: 200, position: [20, 0, 0], quaternion: [0, 0, 0, 1], yaw: 0, speedKph: 100, throttle: 1, brake: 0, steer: 0, gear: 3, rpm: 11000, ersDeploy: false, ersBatteryPct: 40, aeroMode: 'STANDARD', distanceAlongLapM: 200 },
    ],
  };
}

// No ghost loaded -> sample returns null.
{
  const p = new GhostPlayback();
  assert.equal(p.hasGhost(), false);
  assert.equal(p.sample(50), null);
}

// Linear interpolation of position + scalars at a midpoint.
{
  const p = new GhostPlayback();
  p.loadGhost(storedGhost());
  assert.equal(p.hasGhost(), true);
  assert.equal(p.getDurationMs(), 200);
  const s = p.sample(50);
  assert.ok(vecClose(s.position, [5, 0, 0]));
  assert.ok(close(s.speedKph, 25));
  assert.ok(close(s.throttle, 0.5));
  assert.ok(close(s.brake, 0.5));
  assert.ok(close(s.steer, 0.05));
  // gear/boolean/string take the previous (earlier) frame, not interpolated.
  assert.equal(s.gear, 1);
  assert.equal(s.ersDeploy, false);
  assert.equal(s.aeroMode, 'STANDARD');
  assert.ok(close(s.alpha, 0.5));
  assert.equal(s.finished, false);
}

// Interpolation in the second segment.
{
  const p = new GhostPlayback();
  p.loadGhost(storedGhost());
  const s = p.sample(150);
  assert.ok(vecClose(s.position, [15, 0, 0]));
  assert.ok(close(s.speedKph, 75));
  assert.equal(s.gear, 2);
  assert.equal(s.ersDeploy, true);
  assert.equal(s.aeroMode, 'LOW_DRAG_STRAIGHT');
}

// Before the first frame -> staged at the start (clamped), not finished.
{
  const p = new GhostPlayback();
  p.loadGhost(storedGhost());
  const s = p.sample(-10);
  assert.ok(vecClose(s.position, [0, 0, 0]));
  assert.equal(s.speedKph, 0);
  assert.equal(s.finished, false);
  assert.ok(close(s.alpha, 0));
}

// After the last frame -> held at the finish, marked finished.
{
  const p = new GhostPlayback();
  p.loadGhost(storedGhost());
  const s = p.sample(99999);
  assert.ok(vecClose(s.position, [20, 0, 0]));
  assert.equal(s.speedKph, 100);
  assert.equal(s.gear, 3);
  assert.equal(s.finished, true);
}

// Distance->time lookup powers the live delta (anchor = first frame distance).
{
  const p = new GhostPlayback();
  p.loadGhost(storedGhost());
  // absolute racing-line distance 150 is 50m into the lap (anchor 100) -> tMs 100.
  assert.equal(p.getReferenceTimeMsAtDistance(150), 100);
  // distance 125 -> 25m in -> halfway between frames 0 and 1 -> 50ms.
  assert.equal(p.getReferenceTimeMsAtDistance(125), 50);
  // outside the recorded range -> null (delta hidden).
  assert.equal(p.getReferenceTimeMsAtDistance(50), null);
}

// unloadGhost clears state.
{
  const p = new GhostPlayback();
  p.loadGhost(storedGhost());
  p.unloadGhost();
  assert.equal(p.hasGhost(), false);
  assert.equal(p.sample(50), null);
  assert.equal(p.getReferenceTimeMsAtDistance(150), null);
}

console.log('ghost-playback tests passed');
