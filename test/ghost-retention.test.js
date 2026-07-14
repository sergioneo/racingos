#!/usr/bin/env node
// Ghost retention policy: pure decision logic for which ghosts hold which roles
// after a lap completes, and which stored ghosts to delete. No DB, no I/O.
import assert from 'node:assert/strict';
import { DEFAULT_RETENTION_POLICY, planRetention } from '../ghosts/ghost-retention.js';

// Build a minimal metadata object (only fields retention reads).
function metaFor({ id, lapTimeMs, isClean = true, createdAtMs, compatibility }) {
  return { id, lapTimeMs, isClean, createdAtMs, compatibility, bucketKey: 'b' };
}
function entry(m, roles = []) {
  return { ghostId: m.id, roles, metadata: m };
}
const rolesOf = (entries, id) => {
  const e = entries.find((x) => x.ghostId === id);
  return e ? [...e.roles].sort() : null;
};

// First clean lap becomes PB + latest_clean + history; it is saved.
{
  const m = metaFor({ id: 'a', lapTimeMs: 90000, createdAtMs: 100 });
  const plan = planRetention([], m, DEFAULT_RETENTION_POLICY);
  assert.equal(plan.saveNewGhost, true);
  assert.deepEqual(plan.deletedIds, []);
  assert.deepEqual(rolesOf(plan.entries, 'a'), ['history', 'latest_clean', 'personal_best']);
}

// A faster clean lap takes PB + latest_clean from the old one; old keeps history.
{
  const old = metaFor({ id: 'a', lapTimeMs: 90000, createdAtMs: 100 });
  const existing = [entry(old, ['personal_best', 'latest_clean', 'history'])];
  const faster = metaFor({ id: 'b', lapTimeMs: 89000, createdAtMs: 200 });
  const plan = planRetention(existing, faster, DEFAULT_RETENTION_POLICY);
  assert.deepEqual(rolesOf(plan.entries, 'b'), ['history', 'latest_clean', 'personal_best']);
  assert.deepEqual(rolesOf(plan.entries, 'a'), ['history']);
  assert.deepEqual(plan.deletedIds, []);
  assert.equal(plan.saveNewGhost, true);
}

// A slower clean lap updates latest_clean + history but never PB.
{
  const pb = metaFor({ id: 'a', lapTimeMs: 89000, createdAtMs: 100 });
  const existing = [entry(pb, ['personal_best', 'latest_clean', 'history'])];
  const slower = metaFor({ id: 'b', lapTimeMs: 91000, createdAtMs: 200 });
  const plan = planRetention(existing, slower, DEFAULT_RETENTION_POLICY);
  assert.deepEqual(rolesOf(plan.entries, 'a'), ['history', 'personal_best']);
  assert.deepEqual(rolesOf(plan.entries, 'b'), ['history', 'latest_clean']);
}

// An invalid lap becomes latest_invalid only; PB and clean history untouched.
{
  const pb = metaFor({ id: 'a', lapTimeMs: 89000, createdAtMs: 100 });
  const existing = [entry(pb, ['personal_best', 'latest_clean', 'history'])];
  const bad = metaFor({ id: 'b', lapTimeMs: 95000, isClean: false, createdAtMs: 200 });
  const plan = planRetention(existing, bad, DEFAULT_RETENTION_POLICY);
  assert.deepEqual(rolesOf(plan.entries, 'a'), ['history', 'latest_clean', 'personal_best']);
  assert.deepEqual(rolesOf(plan.entries, 'b'), ['latest_invalid']);
  assert.equal(plan.saveNewGhost, true);
}

// A newer invalid lap replaces the previous latest_invalid, which is deleted
// (keepInvalidHistoryCount = 1 by default).
{
  const oldInvalid = metaFor({ id: 'a', lapTimeMs: 95000, isClean: false, createdAtMs: 100 });
  const existing = [entry(oldInvalid, ['latest_invalid'])];
  const newInvalid = metaFor({ id: 'b', lapTimeMs: 96000, isClean: false, createdAtMs: 200 });
  const plan = planRetention(existing, newInvalid, DEFAULT_RETENTION_POLICY);
  assert.deepEqual(rolesOf(plan.entries, 'b'), ['latest_invalid']);
  assert.deepEqual(plan.deletedIds, ['a']);
}

// Clean history is capped; the oldest non-PB, non-latest clean is evicted.
{
  const policy = { ...DEFAULT_RETENTION_POLICY, keepCleanHistoryCount: 2 };
  const A = metaFor({ id: 'A', lapTimeMs: 90000, createdAtMs: 100 }); // fastest -> PB
  const B = metaFor({ id: 'B', lapTimeMs: 92000, createdAtMs: 200 });
  const C = metaFor({ id: 'C', lapTimeMs: 91000, createdAtMs: 300 });
  const existing = [
    entry(A, ['personal_best', 'history']),
    entry(B, ['history']),
    entry(C, ['latest_clean', 'history']),
  ];
  const D = metaFor({ id: 'D', lapTimeMs: 93000, createdAtMs: 400 }); // newest, slower
  const plan = planRetention(existing, D, policy);
  // Most-recent-2 clean = D, C -> history. A stays via PB. B has no role -> deleted.
  assert.deepEqual(rolesOf(plan.entries, 'D'), ['history', 'latest_clean']);
  assert.deepEqual(rolesOf(plan.entries, 'C'), ['history']);
  assert.deepEqual(rolesOf(plan.entries, 'A'), ['personal_best']);
  assert.deepEqual(plan.deletedIds, ['B']);
}

// Roles are assigned PER compatibility group: a fast incompatible ghost must not
// starve the current version's compatible PB (both keep their own PB).
{
  const fastA = metaFor({ id: 'fastA', lapTimeMs: 80000, createdAtMs: 100, compatibility: { physicsVersion: 'A' } });
  const existing = [entry(fastA, ['personal_best', 'latest_clean', 'history'])];
  const slowB = metaFor({ id: 'slowB', lapTimeMs: 95000, createdAtMs: 200, compatibility: { physicsVersion: 'B' } });
  const plan = planRetention(existing, slowB, DEFAULT_RETENTION_POLICY);
  assert.deepEqual(rolesOf(plan.entries, 'slowB'), ['history', 'latest_clean', 'personal_best']);
  assert.deepEqual(rolesOf(plan.entries, 'fastA'), ['history', 'latest_clean', 'personal_best']);
  assert.deepEqual(plan.deletedIds, [], 'neither version-group ghost is evicted');
}

// Default policy constants are sane.
{
  assert.equal(DEFAULT_RETENTION_POLICY.keepPersonalBest, true);
  assert.equal(DEFAULT_RETENTION_POLICY.keepLatestClean, true);
  assert.equal(DEFAULT_RETENTION_POLICY.keepLatestInvalid, true);
  assert.ok(DEFAULT_RETENTION_POLICY.keepCleanHistoryCount >= 5);
  assert.equal(DEFAULT_RETENTION_POLICY.keepInvalidHistoryCount, 1);
}

console.log('ghost-retention tests passed');
