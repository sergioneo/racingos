#!/usr/bin/env node
// GhostRecorder: fixed-rate sampling of an in-progress lap, lap lifecycle, and
// finalisation into a StoredGhost. Pure (no THREE/DOM); the caller supplies
// already-built plain frames and the lap clock.
import assert from 'node:assert/strict';
import { GhostRecorder } from '../ghosts/ghost-recorder.js';

function compat(overrides = {}) {
  return {
    trackId: 'miami', trackVersion: '1', layoutId: 'gp', carId: 'gfc26',
    carVersion: 'gfc26-001', physicsVersion: 'physics-2026-001', tireVersion: 'tire-2026-001',
    surfaceVersion: 'surface-2026-001', rulesetVersion: 'rules-2026-001', weatherPreset: 'clear',
    assistsHash: 'tc1-abs1-dmgsome-tireMEDIUM', ...overrides,
  };
}

// A plain frame as the GhostManager would build it.
function frame(i) {
  return {
    position: [i, 0, i * 2],
    quaternion: [0, 0, 0, 1],
    yaw: 0,
    speedKph: 100 + i,
    throttle: 1, brake: 0, steer: 0, gear: 6, rpm: 11000,
    ersDeploy: false, ersBatteryPct: 80, aeroMode: 'STANDARD',
    distanceAlongLapM: 50 + i * 10,
    normalizedLapProgress: (50 + i * 10) / 5000,
  };
}

// Sampling rate: at 20Hz (50ms) only ~every-50ms updates are kept.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  // updates at 0,25,50,75,100 ms -> frames at 0,50,100 (3)
  for (const t of [0, 25, 50, 75, 100]) r.update(t, frame(t));
  assert.equal(r.getCurrentFrameCount(), 3, `expected 3 frames, got ${r.getCurrentFrameCount()}`);
}

// Frames carry the lap clock value they were sampled at.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  r.update(0, frame(0));
  r.update(60, frame(1));
  const g = r.getPreviewGhost();
  assert.deepEqual(g.frames.map(f => f.tMs), [0, 60]);
  assert.deepEqual(g.frames[1].position, [1, 0, 2]);
}

// Flood guard: a huge dt jump adds exactly ONE sample, not hundreds.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  r.update(0, frame(0));
  r.update(5000, frame(1)); // 5s jump
  assert.equal(r.getCurrentFrameCount(), 2);
}

// finishLap produces a StoredGhost with correct metadata and frames.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat(), trackLengthM: 5000 });
  for (let t = 0; t <= 1000; t += 50) r.update(t, frame(t / 50));
  const stored = r.finishLap({ lapTimeMs: 91234, sectorTimesMs: [30000, 31000, 30234], createdAtMs: 1700000000000, idSuffix: 'zz' });
  assert.ok(stored, 'finishLap should return a StoredGhost');
  assert.equal(stored.encoding, 'json-v1');
  assert.equal(stored.metadata.lapTimeMs, 91234);
  assert.deepEqual(stored.metadata.sectorTimesMs, [30000, 31000, 30234]);
  assert.equal(stored.metadata.frameRateHz, 20);
  assert.equal(stored.metadata.frameCount, stored.frames.length);
  assert.equal(stored.metadata.isClean, true);
  assert.equal(stored.metadata.compatibility.trackId, 'miami');
  assert.equal(stored.metadata.bucketKey, 'miami|gp|gfc26|rules-2026-001|clear');
  assert.equal(stored.metadata.id, 'miami:gfc26:91234:1700000000000:zz');
  assert.equal(stored.metadata.trackLengthM, 5000);
  // lap-start anchor captured from the first sampled frame's distance (50).
  assert.equal(stored.metadata.lapStartDistanceM, 50);
  // recorder resets after finishing.
  assert.equal(r.isRecording(), false);
}

// Invalid laps keep recording and finalise as not-clean with a reason + source.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  r.update(0, frame(0));
  r.markInvalid('track_limits');
  r.update(50, frame(1)); // recording continues past invalidation
  r.update(100, frame(2));
  assert.equal(r.getCurrentFrameCount(), 3);
  const stored = r.finishLap({ lapTimeMs: 90000, createdAtMs: 1, idSuffix: 'a' });
  assert.equal(stored.metadata.isClean, false);
  assert.equal(stored.metadata.invalidReason, 'track_limits');
  assert.equal(stored.metadata.source, 'latest_invalid');
}

// Clean lap defaults source to latest_clean.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  r.update(0, frame(0));
  r.update(50, frame(1));
  const stored = r.finishLap({ lapTimeMs: 90000, createdAtMs: 1, idSuffix: 'a' });
  assert.equal(stored.metadata.source, 'latest_clean');
}

// finishLap returns null with too few frames or when not recording.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  r.update(0, frame(0)); // only one frame
  assert.equal(r.finishLap({ lapTimeMs: 90000, createdAtMs: 1, idSuffix: 'a' }), null);
  // not recording now
  assert.equal(r.finishLap({ lapTimeMs: 90000, createdAtMs: 1, idSuffix: 'a' }), null);
}

// update() and markInvalid() are no-ops once recording has stopped.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  r.update(0, frame(0));
  r.cancel('reset');
  r.update(50, frame(1));
  assert.equal(r.getCurrentFrameCount(), 0);
  assert.equal(r.getPreviewGhost(), null);
  assert.equal(r.isRecording(), false);
}

// Safety cap: a never-completing lap cannot grow the buffer without bound.
{
  const r = new GhostRecorder({ sampleHz: 1000, maxFrames: 5 }); // tiny interval + cap
  r.startLap({ compatibility: compat() });
  for (let t = 0; t < 100; t += 1) r.update(t, frame(t));
  assert.equal(r.getCurrentFrameCount(), 5, 'frame count is capped at maxFrames');
}

// startLap resets any prior in-progress recording.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  r.update(0, frame(0));
  r.update(50, frame(1));
  r.startLap({ compatibility: compat() }); // restart
  assert.equal(r.getCurrentFrameCount(), 0);
}

// finishLap stamps the play-session provenance onto the metadata so the ghost
// can later label itself "This Session (lap X)".
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  r.update(0, frame(0));
  r.update(50, frame(1));
  const stored = r.finishLap({
    lapTimeMs: 90000,
    createdAtMs: 1700000000000,
    idSuffix: 'a',
    sessionStartMs: 1699999999000,
    sessionLapIndex: 3,
  });
  assert.equal(stored.metadata.sessionStartMs, 1699999999000);
  assert.equal(stored.metadata.sessionLapIndex, 3);
}

// Session fields are omitted (not null) when the caller doesn't supply them.
{
  const r = new GhostRecorder({ sampleHz: 20 });
  r.startLap({ compatibility: compat() });
  r.update(0, frame(0));
  r.update(50, frame(1));
  const stored = r.finishLap({ lapTimeMs: 90000, createdAtMs: 1, idSuffix: 'a' });
  assert.ok(!('sessionStartMs' in stored.metadata) || stored.metadata.sessionStartMs === undefined);
  assert.ok(!('sessionLapIndex' in stored.metadata) || stored.metadata.sessionLapIndex === undefined);
}

console.log('ghost-recorder tests passed');
