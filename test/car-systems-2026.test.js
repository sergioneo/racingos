#!/usr/bin/env node
// Energy-core tests for the 2026 systems module: deploy modes, SOC economy,
// braking/lift recharge, battery clipping, and the recharge<->straight-aero lock.
import assert from 'node:assert/strict';
import {
  DEPLOY_MODES,
  ENERGY_2026,
  computeEnergyFlow,
  integrateBattery,
  shouldDisableStraightAero,
} from '../physics/car-systems-2026.js';

const full = 100; // battery percent

// 1. Exactly five deploy modes exist.
assert.deepEqual(
  Object.keys(DEPLOY_MODES).sort(),
  ['BOOST', 'MEDIUM', 'OFF', 'OVERTAKE', 'RECHARGE'],
  'five deploy modes'
);

// 2. MEDIUM on throttle at speed deploys the medium power, no harvest.
{
  const f = computeEnergyFlow({ deployMode: DEPLOY_MODES.MEDIUM, speedKmh: 250, throttle: 1, brake: 0, batteryPct: full });
  assert.equal(f.deployKW, ENERGY_2026.DEPLOY_MEDIUM_KW, 'medium deploys medium power');
  assert.equal(f.harvestKW, 0, 'no harvest on full throttle');
}

// 3. Mode power ordering: OFF=0 < MEDIUM < BOOST <= OVERTAKE, all within MGU-K cap.
{
  const onThrottle = { speedKmh: 250, throttle: 1, brake: 0, batteryPct: full };
  const off = computeEnergyFlow({ ...onThrottle, deployMode: DEPLOY_MODES.OFF }).deployKW;
  const med = computeEnergyFlow({ ...onThrottle, deployMode: DEPLOY_MODES.MEDIUM }).deployKW;
  const boost = computeEnergyFlow({ ...onThrottle, deployMode: DEPLOY_MODES.BOOST }).deployKW;
  const ot = computeEnergyFlow({ ...onThrottle, deployMode: DEPLOY_MODES.OVERTAKE }).deployKW;
  assert.equal(off, 0, 'OFF never deploys');
  assert.ok(med > 0 && med < boost, 'MEDIUM below BOOST');
  assert.ok(ot >= boost, 'OVERTAKE is the top tier');
  assert.ok(ot <= ENERGY_2026.MGU_K_MAX_KW, 'OVERTAKE within MGU-K cap');
}

// 4. No deploy while braking; braking harvests and regen scales with brake input.
{
  const f = computeEnergyFlow({ deployMode: DEPLOY_MODES.BOOST, speedKmh: 200, throttle: 0, brake: 1, batteryPct: 50 });
  assert.equal(f.deployKW, 0, 'no deploy under braking');
  assert.ok(f.harvestKW > 0, 'regen under braking');
  const half = computeEnergyFlow({ deployMode: DEPLOY_MODES.BOOST, speedKmh: 200, throttle: 0, brake: 0.5, batteryPct: 50 });
  assert.ok(half.harvestKW < f.harvestKW, 'regen scales with brake input');
}

// 5. RECHARGE never deploys and harvests on a clean lift (no brake): lift-and-coast.
{
  const f = computeEnergyFlow({ deployMode: DEPLOY_MODES.RECHARGE, speedKmh: 250, throttle: 0, brake: 0, batteryPct: 50 });
  assert.equal(f.deployKW, 0, 'RECHARGE never deploys');
  assert.ok(f.harvestKW > 0, 'lift-and-coast harvest');
}

// 6. RECHARGE at part throttle harvests, but less than a clean lift.
{
  const lift = computeEnergyFlow({ deployMode: DEPLOY_MODES.RECHARGE, speedKmh: 250, throttle: 0, brake: 0, batteryPct: 50 }).harvestKW;
  const part = computeEnergyFlow({ deployMode: DEPLOY_MODES.RECHARGE, speedKmh: 250, throttle: 0.5, brake: 0, batteryPct: 50 }).harvestKW;
  assert.ok(part > 0 && part < lift, 'part-throttle recharge weaker than lift');
}

// 7. Empty battery cannot deploy in any mode.
{
  const f = computeEnergyFlow({ deployMode: DEPLOY_MODES.OVERTAKE, speedKmh: 250, throttle: 1, brake: 0, batteryPct: 0 });
  assert.equal(f.deployKW, 0, 'empty battery: no deploy');
}

// 8. Clipping: low (but non-empty) battery scales deploy between 0 and full.
//    Tested via BOOST, which bypasses the MEDIUM SOC governor so it isolates the
//    universal clip band (MEDIUM is additionally governed to 0 at this low SOC).
{
  const lowPct = (ENERGY_2026.DEPLOY_MIN_PCT + ENERGY_2026.CLIP_START_PCT) / 2;
  const clipped = computeEnergyFlow({ deployMode: DEPLOY_MODES.BOOST, speedKmh: 250, throttle: 1, brake: 0, batteryPct: lowPct }).deployKW;
  assert.ok(clipped > 0 && clipped < ENERGY_2026.DEPLOY_BOOST_KW, 'clipped deploy between 0 and full');
}

// 8b. MEDIUM SOC governor: the default race mode self-limits as SOC falls — full
//     deploy when charged, throttled toward zero in the governor band — while
//     ATTACK modes (BOOST/OVERTAKE) are NOT governed. This is what makes MEDIUM a
//     sustainable race economy instead of a 2-lap battery drain.
{
  const at = (pct, mode) => computeEnergyFlow({ deployMode: mode, speedKmh: 300, throttle: 1, brake: 0, batteryPct: pct, straightAero: true }).deployKW;
  const medFull = at(100, DEPLOY_MODES.MEDIUM);
  const medGov = at((ENERGY_2026.MEDIUM_GOV_MIN_PCT + ENERGY_2026.MEDIUM_GOV_FULL_PCT) / 2, DEPLOY_MODES.MEDIUM);
  assert.ok(medGov > 0 && medGov < medFull, 'MEDIUM is governed down in the governor band');
  assert.equal(at(ENERGY_2026.MEDIUM_GOV_MIN_PCT, DEPLOY_MODES.MEDIUM), 0, 'MEDIUM stops deploying at the governor floor');
  // OVERTAKE at the same mid SOC is unaffected by the governor.
  assert.equal(at(60, DEPLOY_MODES.OVERTAKE), at(100, DEPLOY_MODES.OVERTAKE), 'OVERTAKE bypasses the governor');
}

// 9. No deploy when coasting (off throttle) in a deploy mode.
{
  const f = computeEnergyFlow({ deployMode: DEPLOY_MODES.MEDIUM, speedKmh: 250, throttle: 0, brake: 0, batteryPct: full });
  assert.equal(f.deployKW, 0, 'no deploy when coasting');
}

// 10. integrateBattery: deploy drains, harvest fills, clamps to [0, capacity].
{
  const cap = ENERGY_2026.BATTERY_CAPACITY_KWH;
  const drained = integrateBattery(2.0, { deployKW: 360, harvestKW: 0 }, 10, cap); // 360 kW * 10 s = 1 kWh
  assert.ok(Math.abs(drained - 1.0) < 1e-6, `drain 1 kWh, got ${drained}`);
  assert.equal(integrateBattery(0.1, { deployKW: 360, harvestKW: 0 }, 100, cap), 0, 'clamps at empty');
  assert.equal(integrateBattery(cap - 0.01, { deployKW: 0, harvestKW: 360 }, 100, cap), cap, 'clamps at full');
}

// 11. The core 2026 tension: RECHARGE (or an explicit lift-recharge intent) forces
//     cornering aero and locks out straight/low-drag aero.
{
  assert.equal(shouldDisableStraightAero(DEPLOY_MODES.RECHARGE, false), true, 'RECHARGE locks straight aero');
  assert.equal(shouldDisableStraightAero(DEPLOY_MODES.MEDIUM, true), true, 'lift-recharge intent locks straight aero');
  assert.equal(shouldDisableStraightAero(DEPLOY_MODES.MEDIUM, false), false, 'MEDIUM allows straight aero');
  assert.equal(shouldDisableStraightAero(DEPLOY_MODES.BOOST, false), false, 'BOOST allows straight aero');
}

// 12. STRAIGHT-aero deployment: in MEDIUM, engaging straight aero raises deploy
//     toward the straight level so top speed comes from electricity, not low drag.
{
  const corner = computeEnergyFlow({ deployMode: DEPLOY_MODES.MEDIUM, speedKmh: 300, throttle: 1, brake: 0, batteryPct: full, straightAero: false });
  const straight = computeEnergyFlow({ deployMode: DEPLOY_MODES.MEDIUM, speedKmh: 300, throttle: 1, brake: 0, batteryPct: full, straightAero: true });
  assert.equal(corner.deployKW, ENERGY_2026.DEPLOY_MEDIUM_KW, 'MEDIUM in corners');
  assert.equal(straight.deployKW, ENERGY_2026.DEPLOY_STRAIGHT_KW, 'MEDIUM on straight ramps up');
  assert.ok(straight.deployKW > corner.deployKW, 'straight aero deploys harder');
  assert.ok(straight.deployKW <= ENERGY_2026.MGU_K_MAX_KW, 'within MGU-K cap');
}

// 13. The straight-aero ramp only applies to MEDIUM; BOOST/OVERTAKE already deploy >= straight.
{
  const ot = computeEnergyFlow({ deployMode: DEPLOY_MODES.OVERTAKE, speedKmh: 300, throttle: 1, brake: 0, batteryPct: full, straightAero: true });
  assert.ok(ot.deployKW >= ENERGY_2026.DEPLOY_STRAIGHT_KW, 'overtake still tops the ramp');
  // RECHARGE never deploys, even with straight aero requested (it would be locked out anyway).
  const rc = computeEnergyFlow({ deployMode: DEPLOY_MODES.RECHARGE, speedKmh: 300, throttle: 1, brake: 0, batteryPct: full, straightAero: true });
  assert.equal(rc.deployKW, 0, 'recharge never deploys');
}

console.log('car-systems-2026 energy tests passed');
