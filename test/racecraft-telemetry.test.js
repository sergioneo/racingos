#!/usr/bin/env node
/**
 * Tests for buildRacecraftTelemetry — extracts the AIDriver's live racecraft
 * decision state (overtaking + spacing) for telemetry. Must serialize the
 * overtakeTarget car object safely (driverCode or 'PLAYER'), convert Infinity
 * gaps to null, and convert closestAheadSpeed (m/s) to km/h.
 */
import assert from 'node:assert/strict';
import { buildRacecraftTelemetry } from '../ai/racecraft-telemetry.js';

// null AI -> null
assert.equal(buildRacecraftTelemetry(null), null);

// default "following" with no traffic -> Infinity gaps become null
{
  const rc = buildRacecraftTelemetry({
    overtakeState: 'following',
    overtakeTarget: null,
    overtakeTimer: 0,
    closestAheadDist: Infinity,
    closestAheadSpeed: Infinity,
    closestBehindDist: Infinity,
    lateralOffset: 0,
    targetLateralOffset: 0,
  });
  assert.equal(rc.state, 'following');
  assert.equal(rc.target, null);
  assert.equal(rc.aheadDist, null);
  assert.equal(rc.aheadSpeedKmh, null);
  assert.equal(rc.behindDist, null);
  assert.equal(rc.alongsideLeft, false);
  assert.equal(rc.mistake, null);
}

// overtaking an AI car -> target is its driverCode, speed m/s -> km/h
{
  const rc = buildRacecraftTelemetry({
    overtakeState: 'committing',
    overtakeTarget: { driverCode: 'VER', getSpeed: () => 50 },
    overtakeTimer: 1.234,
    overtakeAllowed: true,
    closestAheadDist: 12.34,
    closestAheadSpeed: 50, // m/s
    closestBehindDist: 8.0,
    carAlongsideRight: true,
    closestAheadDirectlyBlocking: true,
    lateralOffset: 2.1,
    targetLateralOffset: 3.0,
    closeTrafficAvoidanceSide: -1,
    _defensiveERS: true,
    currentMistake: { type: 'lockup', severity: 0.42 },
  });
  assert.equal(rc.state, 'committing');
  assert.equal(rc.target, 'VER');
  assert.equal(rc.timer, 1.23);
  assert.equal(rc.aheadDist, 12.3);
  assert.equal(rc.aheadSpeedKmh, 180); // 50 m/s * 3.6
  assert.equal(rc.behindDist, 8);
  assert.equal(rc.alongsideRight, true);
  assert.equal(rc.directlyBlocking, true);
  assert.equal(rc.targetLatOffset, 3);
  assert.equal(rc.closeTrafficSide, -1);
  assert.equal(rc.defensiveERS, true);
  assert.deepEqual(rc.mistake, { type: 'lockup', severity: 0.42 });
}

// overtaking the human player (car has no driverCode) -> 'PLAYER'
{
  const rc = buildRacecraftTelemetry({
    overtakeState: 'alongside',
    overtakeTarget: { getSpeed: () => 40 }, // player physics car, no driverCode
  });
  assert.equal(rc.target, 'PLAYER');
}

// overtakeAllowed defaults to true when undefined; false stays false
assert.equal(buildRacecraftTelemetry({}).allowed, true);
assert.equal(buildRacecraftTelemetry({ overtakeAllowed: false }).allowed, false);

console.log('racecraft-telemetry tests passed');
