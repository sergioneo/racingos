#!/usr/bin/env node
// Single source of truth for sim versions + building a ghost's compatibility
// snapshot from the current session.
import assert from 'node:assert/strict';
import {
  SIM_VERSIONS,
  CAR_ID,
  resolveTrackVersion,
  computeAssistsHash,
  getCurrentGhostCompatibility,
  tireCompoundFromAssistsHash,
} from '../ghosts/ghost-sim-version.js';

// tireCompoundFromAssistsHash round-trips the compound out of the hash.
{
  assert.equal(tireCompoundFromAssistsHash('tc1-abs1-dmgsome-tireSOFT'), 'SOFT');
  assert.equal(tireCompoundFromAssistsHash('tc0-abs0-dmgnone-tireMEDIUM'), 'MEDIUM');
  assert.equal(tireCompoundFromAssistsHash(computeAssistsHash({ tireCompound: 'hard' })), 'HARD');
  assert.equal(tireCompoundFromAssistsHash(null), null);
  assert.equal(tireCompoundFromAssistsHash('no-tire-token'), null);
}

// Version registry has the fields ghosts stamp.
{
  for (const k of ['physicsVersion', 'tireVersion', 'rulesetVersion', 'surfaceVersion', 'carVersion']) {
    assert.equal(typeof SIM_VERSIONS[k], 'string');
    assert.ok(SIM_VERSIONS[k].length > 0, `${k} should be non-empty`);
  }
  assert.equal(typeof CAR_ID, 'string');
}

// resolveTrackVersion prefers an explicit properties.version.
{
  assert.equal(resolveTrackVersion({ properties: { version: '2026.2' }, length: 5412 }), '2026.2');
}

// Falls back to a cheap length-derived version when none is authored.
{
  assert.equal(resolveTrackVersion({ length: 5412 }), 'len:5412');
  assert.equal(resolveTrackVersion({ properties: {}, length: 4361.7 }), 'len:4362');
}

// Unknown/empty track yields a stable sentinel, never throws.
{
  assert.equal(resolveTrackVersion(null), 'unknown');
  assert.equal(resolveTrackVersion({}), 'unknown');
}

// computeAssistsHash is deterministic and order-independent over its inputs.
{
  const a = computeAssistsHash({ tcEnabled: true, absEnabled: false, damageMode: 'some', tireCompound: 'MEDIUM' });
  const b = computeAssistsHash({ tireCompound: 'MEDIUM', damageMode: 'some', absEnabled: false, tcEnabled: true });
  assert.equal(a, b);
  // changing any input changes the hash
  assert.notEqual(a, computeAssistsHash({ tcEnabled: false, absEnabled: false, damageMode: 'some', tireCompound: 'MEDIUM' }));
  assert.notEqual(a, computeAssistsHash({ tcEnabled: true, absEnabled: false, damageMode: 'sim', tireCompound: 'MEDIUM' }));
  assert.notEqual(a, computeAssistsHash({ tcEnabled: true, absEnabled: false, damageMode: 'some', tireCompound: 'SOFT' }));
}

// getCurrentGhostCompatibility assembles a full snapshot from a plain context,
// folding in the version registry. No Game instance required.
{
  const compat = getCurrentGhostCompatibility({
    trackId: 'miami',
    track: { properties: { version: '1' }, length: 5412 },
    layoutId: 'gp',
    weatherPreset: 'clear',
    tcEnabled: true,
    absEnabled: true,
    damageMode: 'some',
    tireCompound: 'MEDIUM',
  });
  assert.equal(compat.trackId, 'miami');
  assert.equal(compat.trackVersion, '1');
  assert.equal(compat.layoutId, 'gp');
  assert.equal(compat.weatherPreset, 'clear');
  assert.equal(compat.carId, CAR_ID);
  assert.equal(compat.physicsVersion, SIM_VERSIONS.physicsVersion);
  assert.equal(compat.tireVersion, SIM_VERSIONS.tireVersion);
  assert.equal(compat.surfaceVersion, SIM_VERSIONS.surfaceVersion);
  assert.equal(compat.rulesetVersion, SIM_VERSIONS.rulesetVersion);
  assert.equal(compat.carVersion, SIM_VERSIONS.carVersion);
  assert.equal(typeof compat.assistsHash, 'string');
  assert.ok(compat.assistsHash.length > 0);
}

console.log('ghost-sim-version tests passed');
