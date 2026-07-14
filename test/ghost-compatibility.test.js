#!/usr/bin/env node
// Ghost compatibility: a stored ghost is a fair/correct reference only when all
// version + condition fields match the current session.
import assert from 'node:assert/strict';
import {
  isGhostCompatible,
  explainGhostCompatibilityMismatch,
  summarizeGhostCompatibilityMismatch,
} from '../ghosts/ghost-compatibility.js';

function makeCompat(overrides = {}) {
  return {
    trackId: 'miami',
    trackVersion: '1',
    layoutId: 'gp',
    carId: 'gfc26',
    carVersion: 'gfc26-001',
    physicsVersion: 'physics-2026-001',
    tireVersion: 'tire-2026-001',
    surfaceVersion: 'surface-2026-001',
    rulesetVersion: 'rules-2026-001',
    weatherPreset: 'clear',
    assistsHash: 'tc1-abs1-dmgsome-tireMEDIUM',
    ...overrides,
  };
}

// Identical snapshots are compatible with no mismatches.
{
  const cur = makeCompat();
  assert.equal(isGhostCompatible(makeCompat(), cur), true);
  assert.deepEqual(explainGhostCompatibilityMismatch(makeCompat(), cur), []);
}

// A physics change makes a ghost incompatible and is explained.
{
  const cur = makeCompat();
  const ghost = makeCompat({ physicsVersion: 'physics-2026-000' });
  assert.equal(isGhostCompatible(ghost, cur), false);
  const reasons = explainGhostCompatibilityMismatch(ghost, cur);
  assert.equal(reasons.length, 1);
  assert.ok(/physics/i.test(reasons[0]), reasons[0]);
  assert.ok(reasons[0].includes('physics-2026-000') && reasons[0].includes('physics-2026-001'), reasons[0]);
}

// Multiple sim-version differences are all reported.
{
  const cur = makeCompat();
  const ghost = makeCompat({ weatherPreset: 'heavy_rain', tireVersion: 'tire-2025-009' });
  assert.equal(isGhostCompatible(ghost, cur), false);
  const reasons = explainGhostCompatibilityMismatch(ghost, cur);
  assert.equal(reasons.length, 2);
  assert.ok(reasons.some(r => /weather/i.test(r)));
  assert.ok(reasons.some(r => /t(y|i)re/i.test(r)));
}

// Changing ONLY the setup/assists (tyre compound, TC, ABS, damage) no longer
// makes a ghost incompatible — those are normal user choices, not a different
// simulation. The ghost stays raceable.
{
  const cur = makeCompat({ assistsHash: 'tc1-abs1-dmgsome-tireSOFT' });
  const ghost = makeCompat({ assistsHash: 'tc0-abs0-dmgnone-tireMEDIUM' });
  assert.equal(isGhostCompatible(ghost, cur), true, 'setup change stays compatible');
  assert.deepEqual(explainGhostCompatibilityMismatch(ghost, cur), [], 'setup change is not a mismatch reason');
}

// summarizeGhostCompatibilityMismatch is a short, user-facing phrase (no raw
// version hashes) for the rare genuine incompatibility.
{
  const cur = makeCompat();
  assert.equal(summarizeGhostCompatibilityMismatch(makeCompat(), cur), '');
  assert.equal(summarizeGhostCompatibilityMismatch(makeCompat({ physicsVersion: 'physics-2026-000' }), cur), 'Physics changed');
  const two = summarizeGhostCompatibilityMismatch(makeCompat({ trackId: 'monza', physicsVersion: 'x' }), cur);
  assert.ok(/track/i.test(two) && /physics/i.test(two), two);
  // no raw version strings leak into the summary
  assert.ok(!/physics-2026/.test(two), two);
}

// A different track is incompatible.
{
  assert.equal(isGhostCompatible(makeCompat({ trackId: 'monza' }), makeCompat()), false);
}

// Missing/garbage input never throws and is treated as incompatible.
{
  assert.equal(isGhostCompatible(null, makeCompat()), false);
  assert.equal(isGhostCompatible(makeCompat(), null), false);
  assert.ok(Array.isArray(explainGhostCompatibilityMismatch(null, makeCompat())));
}

console.log('ghost-compatibility tests passed');
