#!/usr/bin/env node
// buildImportedGhostFromParsed(): turn a parsed FastF1 lap into a StoredGhost
// positioned on the RacingOS track via the auto-fit transform. Uses the real ANT
// Miami fixture against the real Miami racing line.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseFastF1Telemetry, buildImportedGhostFromParsed } from '../ghosts/fastf1-import.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function loadParsed() {
  return parseFastF1Telemetry(
    JSON.parse(readFileSync(join(__dirname, 'fixtures/fastf1-ant-miami-q.json'), 'utf8')),
  );
}
function loadLine(track) {
  return JSON.parse(readFileSync(join(__dirname, `../circuits/${track}-optimized.json`), 'utf8')).racingLine;
}

// Build deps that project a world point onto the racing line for distance (like
// the game's findNearestWaypoint + getRaceLapDistance).
function makeDeps(line, overrides = {}) {
  const wps = line.waypoints;
  const cum = line.cumulativeDistances;
  const distanceAlongLap = (x, z) => {
    let best = Infinity, bi = 0;
    for (let i = 0; i < wps.length; i++) {
      const d = (x - wps[i].x) ** 2 + (z - wps[i].z) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    return cum[bi];
  };
  return {
    loop: wps.map((w) => ({ x: w.x, z: w.z })),
    totalLength: line.totalLength,
    getElevationY: () => 0.35,
    makeQuaternion: () => [0, 0, 0, 1],
    distanceAlongLap,
    compatibility: {
      trackId: 'miami', trackVersion: '1', carId: 'gfc26', carVersion: 'gfc26-001',
      physicsVersion: 'p', tireVersion: 't', surfaceVersion: 's', rulesetVersion: 'r',
      weatherPreset: 'clear',
    },
    createdAtMs: 1700000000000,
    ...overrides,
  };
}

// --- happy path: ANT Miami lap onto Miami line ---------------------------
{
  const parsed = loadParsed();
  const line = loadLine('miami');
  const stored = buildImportedGhostFromParsed(parsed, makeDeps(line));

  assert.equal(stored.metadata.source, 'imported');
  assert.equal(stored.metadata.driverName, 'ANT');
  assert.equal(stored.metadata.seasonYear, 2025);
  assert.equal(stored.metadata.isClean, true);
  assert.ok(Math.abs(stored.metadata.lapTimeMs - 86271) < 200);
  assert.equal(stored.metadata.compatibility.trackId, 'miami');
  assert.equal(stored.metadata.frameCount, stored.frames.length);
  assert.equal(stored.metadata.trackLengthM, line.totalLength);
  assert.ok(stored.metadata.id.includes('miami'));
  assert.ok(stored.metadata.bucketKey.startsWith('miami|'));

  assert.ok(stored.frames.length > 2, 'has frames');

  // Every frame sits near the racing line (transform placed it on-track).
  const loop = line.waypoints;
  for (const f of stored.frames) {
    const [x, y, z] = f.position;
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), 'finite position');
    let best = Infinity;
    for (const w of loop) best = Math.min(best, Math.hypot(x - w.x, z - w.z));
    assert.ok(best < 25, `frame within 25m of the line, got ${best.toFixed(1)}`);
    assert.ok(Number.isFinite(f.distanceAlongLapM), 'frame carries racing-line distance');
    assert.ok(Array.isArray(f.quaternion) && f.quaternion.length === 4, 'quaternion present');
    assert.ok(f.tMs >= 0, 'lap-elapsed time present');
  }

  // tMs is ascending from ~0.
  assert.ok(stored.frames[0].tMs <= 1, 'starts near t=0');
  for (let i = 1; i < stored.frames.length; i++) {
    assert.ok(stored.frames[i].tMs >= stored.frames[i - 1].tMs, 'tMs ascending');
  }

  // Frames are resampled to a UNIFORM time base (FastF1 is irregular 12–240ms;
  // uniform spacing keeps the Catmull-Rom playback smooth instead of stuttering).
  const expectedDt = 1000 / stored.metadata.frameRateHz;
  let maxJitter = 0;
  for (let i = 1; i < stored.frames.length; i++) {
    maxJitter = Math.max(maxJitter, Math.abs((stored.frames[i].tMs - stored.frames[i - 1].tMs) - expectedDt));
  }
  assert.ok(maxJitter <= 1, `uniform frame spacing (~${expectedDt}ms), max jitter ${maxJitter}ms`);
  // Frame count matches the lap duration at the resample rate (not the sparse
  // native sample count).
  const expectedFrames = Math.round(stored.metadata.lapTimeMs / expectedDt);
  assert.ok(Math.abs(stored.frames.length - expectedFrames) <= 2, `~${expectedFrames} uniform frames, got ${stored.frames.length}`);
}

// --- wrong track: ANT Miami lap onto Monaco line is rejected -------------
{
  const parsed = loadParsed();
  const line = loadLine('monaco');
  assert.throws(
    () => buildImportedGhostFromParsed(parsed, makeDeps(line, { totalLength: line.totalLength })),
    /align/i,
    'a lap that does not fit the track shape is rejected',
  );
}

console.log('ghost-fastf1-build tests passed');
