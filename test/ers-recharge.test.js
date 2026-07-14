#!/usr/bin/env node
// Stage 3 (RECHARGE wiring): the lift-and-coast harvest mode (RECHARGE) exists in
// the energy core but had no caller. The AI must engage it strategically — when
// SOC is low AND it is not attacking/defending — and the player must be able to
// trigger it. Player and AI share the SAME energy rules (no owner branch).
import assert from 'node:assert/strict';
import { shouldAIRecharge } from '../ai/controller.js';
import { RaceCar, Vec3 } from '../physics.js';
import { DEPLOY_MODES } from '../physics/car-systems-2026.js';

// Low SOC and coasting (not attacking) -> recharge.
assert.equal(shouldAIRecharge(15, { overtake: false, defensive: false, overtakeState: 'following' }), true,
  'low SOC, not attacking -> recharge');

// Healthy SOC -> never recharge (the economy sustains it).
assert.equal(shouldAIRecharge(50, { overtake: false, defensive: false, overtakeState: 'following' }), false,
  'healthy SOC -> no recharge');

// Attacking or defending wins over recharge — those need deploy, not harvest.
assert.equal(shouldAIRecharge(15, { overtake: true, defensive: false, overtakeState: 'committing' }), false,
  'attacking -> no recharge');
assert.equal(shouldAIRecharge(15, { overtake: false, defensive: true, overtakeState: 'following' }), false,
  'defending -> no recharge');
assert.equal(shouldAIRecharge(15, { overtake: false, defensive: false, overtakeState: 'alongside' }), false,
  'mid-overtake -> no recharge');

// Player and AI run the identical energy model: same state -> same flow, and
// RECHARGE actually harvests (lift-and-coast) and never deploys.
{
  function carAt(socFrac, recharge) {
    const c = new RaceCar();
    c.velocity = new Vec3(70, 0, 0);
    c.rpm = 10000;
    c.batteryCharge = 4.0 * socFrac;
    c.setRecharge(recharge);
    return c;
  }
  const player = carAt(0.5, true);
  const ai = carAt(0.5, true);
  player.updateERS({ throttle: 0, brake: 0, steer: 0 }, 1 / 120);
  ai.updateERS({ throttle: 0, brake: 0, steer: 0 }, 1 / 120);
  assert.equal(player.deployMode, DEPLOY_MODES.RECHARGE, 'setRecharge engages RECHARGE');
  assert.ok(player.ersHarvestKW > 0, 'RECHARGE harvests on a lift');
  assert.equal(player.ersDeployKW, 0, 'RECHARGE never deploys');
  assert.equal(player.ersHarvestKW, ai.ersHarvestKW, 'player and AI harvest identically');
  assert.equal(player.ersDeployKW, ai.ersDeployKW, 'player and AI deploy identically');
}

console.log('ers-recharge tests passed');
