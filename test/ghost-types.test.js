#!/usr/bin/env node
// Ghost data-model helpers: stable ids, storage bucket keys, and constants.
import assert from 'node:assert/strict';
import {
  GHOST_SCHEMA,
  GHOST_FRAME_ENCODING,
  GHOST_SOURCES,
  GHOST_ROLES,
  DEFAULT_SAMPLE_HZ,
  makeGhostId,
  makeBucketKey,
} from '../ghosts/ghost-types.js';

// Constants exist and have sane values.
{
  assert.equal(GHOST_SCHEMA, 'racingos-ghost-lap/v1');
  assert.equal(GHOST_FRAME_ENCODING, 'json-v1');
  assert.equal(DEFAULT_SAMPLE_HZ, 20);
  assert.ok(GHOST_SOURCES.includes('personal_best'));
  assert.ok(GHOST_SOURCES.includes('latest_clean'));
  assert.ok(GHOST_SOURCES.includes('latest_invalid'));
  assert.ok(GHOST_ROLES.includes('history'));
}

// makeGhostId: stable, deterministic when createdAtMs + suffix are supplied.
{
  const id = makeGhostId({
    trackId: 'miami',
    carId: 'gfc26',
    lapTimeMs: 91234,
    createdAtMs: 1700000000000,
    suffix: 'abcd',
  });
  assert.equal(id, 'miami:gfc26:91234:1700000000000:abcd');
}

// makeGhostId: generates a random suffix when none is supplied (two ids differ).
{
  const a = makeGhostId({ trackId: 't', carId: 'c', lapTimeMs: 1, createdAtMs: 2 });
  const b = makeGhostId({ trackId: 't', carId: 'c', lapTimeMs: 1, createdAtMs: 2 });
  assert.notEqual(a, b);
  assert.ok(a.startsWith('t:c:1:2:'));
}

// makeBucketKey: deliberately broad (track|layout|car|ruleset|weather) so that
// version-incompatible ghosts still land in the same bucket and can be listed.
{
  assert.equal(
    makeBucketKey({
      trackId: 'miami',
      layoutId: 'gp',
      carId: 'gfc26',
      rulesetVersion: 'rules-2026-001',
      weatherPreset: 'clear',
    }),
    'miami|gp|gfc26|rules-2026-001|clear',
  );
  // Missing layout collapses to an empty segment (single layout tracks).
  assert.equal(
    makeBucketKey({
      trackId: 'monza',
      carId: 'gfc26',
      rulesetVersion: 'rules-2026-001',
      weatherPreset: 'dynamic',
    }),
    'monza||gfc26|rules-2026-001|dynamic',
  );
}

console.log('ghost-types tests passed');
