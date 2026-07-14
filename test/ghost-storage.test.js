#!/usr/bin/env node
// GhostStorage orchestration: retention application, role-based retrieval, and
// compatibility filtering. Tested in its in-memory fallback mode (no IndexedDB
// in Node) by forcing dbFactory:null — this exercises all the logic that sits on
// top of the storage backend without needing a real database.
import assert from 'node:assert/strict';
import { GhostStorage } from '../ghosts/ghost-storage.js';
import { makeBucketKey } from '../ghosts/ghost-types.js';

function compat(overrides = {}) {
  return {
    trackId: 'miami', trackVersion: '1', layoutId: 'gp', carId: 'gfc26',
    carVersion: 'gfc26-001', physicsVersion: 'physics-2026-001', tireVersion: 'tire-2026-001',
    surfaceVersion: 'surface-2026-001', rulesetVersion: 'rules-2026-001', weatherPreset: 'clear',
    assistsHash: 'tc1-abs1-dmgsome-tireMEDIUM', ...overrides,
  };
}
function ghost({ id, lapTimeMs, isClean = true, createdAtMs, compatibility = compat() }) {
  return {
    metadata: {
      id, lapTimeMs, isClean, createdAtMs, source: isClean ? 'latest_clean' : 'latest_invalid',
      compatibility, bucketKey: makeBucketKey(compatibility), frameRateHz: 20, frameCount: 2,
      trackLengthM: 5000,
    },
    encoding: 'json-v1',
    frames: [
      { tMs: 0, position: [0, 0, 0], quaternion: [0, 0, 0, 1], speedKph: 0, throttle: 0, brake: 1, steer: 0, gear: 1, distanceAlongLapM: 100 },
      { tMs: 100, position: [1, 0, 0], quaternion: [0, 0, 0, 1], speedKph: 50, throttle: 1, brake: 0, steer: 0, gear: 2, distanceAlongLapM: 150 },
    ],
  };
}

async function main() {
  // In-memory fallback when IndexedDB is unavailable; never throws.
  {
    const s = new GhostStorage({ dbFactory: null });
    await s.init();
    assert.equal(s.isAvailable(), false, 'no real DB -> not available, but usable in-memory');
  }

  // Persist a clean lap -> becomes the active (personal best) ghost.
  {
    const s = new GhostStorage({ dbFactory: null });
    await s.init();
    const plan = await s.persistCompletedLap(ghost({ id: 'a', lapTimeMs: 90000, createdAtMs: 100 }));
    assert.equal(plan.saveNewGhost, true);
    const active = await s.getActiveGhost(compat());
    assert.ok(active);
    assert.equal(active.metadata.id, 'a');
    assert.equal(active.frames.length, 2);
  }

  // A faster clean lap replaces the PB; a slower one does not.
  {
    const s = new GhostStorage({ dbFactory: null });
    await s.init();
    await s.persistCompletedLap(ghost({ id: 'a', lapTimeMs: 90000, createdAtMs: 100 }));
    await s.persistCompletedLap(ghost({ id: 'b', lapTimeMs: 91000, createdAtMs: 200 })); // slower
    let active = await s.getActiveGhost(compat());
    assert.equal(active.metadata.id, 'a', 'slower lap must not replace PB');
    await s.persistCompletedLap(ghost({ id: 'c', lapTimeMs: 88000, createdAtMs: 300 })); // faster
    active = await s.getActiveGhost(compat());
    assert.equal(active.metadata.id, 'c', 'faster lap replaces PB');
  }

  // Invalid lap never becomes PB but is retrievable as latest_invalid.
  {
    const s = new GhostStorage({ dbFactory: null });
    await s.init();
    await s.persistCompletedLap(ghost({ id: 'a', lapTimeMs: 90000, createdAtMs: 100 }));
    await s.persistCompletedLap(ghost({ id: 'bad', lapTimeMs: 85000, isClean: false, createdAtMs: 200 }));
    const active = await s.getActiveGhost(compat());
    assert.equal(active.metadata.id, 'a', 'invalid faster lap must not become PB');
    const inv = await s.getGhostByRole(compat(), 'latest_invalid');
    assert.equal(inv.metadata.id, 'bad');
  }

  // Incompatible ghost (different physics) shares the bucket but is NOT auto-loaded.
  {
    const s = new GhostStorage({ dbFactory: null });
    await s.init();
    const oldCompat = compat({ physicsVersion: 'physics-2025-099' });
    await s.persistCompletedLap(ghost({ id: 'old', lapTimeMs: 80000, createdAtMs: 100, compatibility: oldCompat }));
    // Same bucket (bucket key ignores physics version) but full compat differs.
    assert.equal(makeBucketKey(oldCompat), makeBucketKey(compat()));
    const active = await s.getActiveGhost(compat());
    assert.equal(active, null, 'incompatible PB must not auto-load');
    const list = await s.listGhostsForTrack({ trackId: 'miami' });
    assert.equal(list.length, 1, 'incompatible ghost is still listed');
    assert.equal(list[0].id, 'old');
  }

  // A compatible (slower) PB is loaded even when a faster INCOMPATIBLE ghost
  // shares the same bucket — roles are per compatibility group.
  {
    const s = new GhostStorage({ dbFactory: null });
    await s.init();
    const oldCompat = compat({ physicsVersion: 'physics-2025-099' });
    await s.persistCompletedLap(ghost({ id: 'oldfast', lapTimeMs: 80000, createdAtMs: 100, compatibility: oldCompat }));
    await s.persistCompletedLap(ghost({ id: 'newslow', lapTimeMs: 95000, createdAtMs: 200, compatibility: compat() }));
    const active = await s.getActiveGhost(compat());
    assert.ok(active, 'compatible PB should load even when an incompatible faster ghost shares the bucket');
    assert.equal(active.metadata.id, 'newslow');
    const list = await s.listGhostsForTrack({ trackId: 'miami' });
    assert.equal(list.length, 2, 'both ghosts remain listed');
  }

  // clearTrack removes everything for that track.
  {
    const s = new GhostStorage({ dbFactory: null });
    await s.init();
    await s.persistCompletedLap(ghost({ id: 'a', lapTimeMs: 90000, createdAtMs: 100 }));
    await s.clearTrack('miami');
    assert.equal(await s.getActiveGhost(compat()), null);
    assert.deepEqual(await s.listGhostsForTrack({ trackId: 'miami' }), []);
  }

  console.log('ghost-storage tests passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
