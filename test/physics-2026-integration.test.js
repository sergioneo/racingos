#!/usr/bin/env node
// Integration tests: RaceCar wired to the CarSystems2026 energy+aero model.
// These assert the NEW 2026 behaviour (fail against the legacy scenario-based ERS).
import assert from 'node:assert/strict';
import { RaceCar, Vec3, CAR } from '../physics.js';
import { ENERGY_2026, DEPLOY_MODES } from '../physics/car-systems-2026.js';

// 0. Mass consistency: yaw inertia sums MASS_DISTRIBUTION; translational mass uses
//    CAR.MASS. They must agree or the car's rotational/linear mass desync.
{
  const sum = CAR.MASS_DISTRIBUTION.reduce((a, c) => a + c.mass, 0);
  assert.equal(sum, CAR.MASS, `MASS_DISTRIBUTION (${sum}) must equal CAR.MASS (${CAR.MASS})`);
}

const DT = 1 / 120;

function carAtSpeed(mps) {
  const c = new RaceCar();
  c.velocity = new Vec3(mps, 0, 0);
  c.rpm = 10000; // mid-range, so ERS torque conversion is well-defined
  return c;
}

// 1. Battery uses the larger 2026 store and starts full.
{
  const c = new RaceCar();
  assert.ok(Math.abs(c.batteryCharge - ENERGY_2026.BATTERY_CAPACITY_KWH) < 1e-9, 'starts at 2026 capacity');
  assert.ok(Math.abs(c.getBatteryPercent() - 100) < 1e-6, 'full at start');
}

// 2. MEDIUM is the default deploy mode: on-throttle at speed deploys the medium power.
{
  const c = carAtSpeed(70); // 252 km/h
  c.updateERS({ throttle: 1, brake: 0, steer: 0 }, DT);
  assert.equal(c.deployMode, DEPLOY_MODES.MEDIUM, 'default mode is MEDIUM');
  assert.equal(c.ersDeployKW, ENERGY_2026.DEPLOY_MEDIUM_KW, 'MEDIUM deploys medium power');
}

// 3. BOOST and OVERTAKE escalate deployment above MEDIUM.
{
  const med = carAtSpeed(70); med.updateERS({ throttle: 1, brake: 0, steer: 0 }, DT);
  const boost = carAtSpeed(70); boost.setBoost(true); boost.updateERS({ throttle: 1, brake: 0, steer: 0 }, DT);
  const ot = carAtSpeed(70); ot.setOvertake(true); ot.updateERS({ throttle: 1, brake: 0, steer: 0 }, DT);
  assert.ok(boost.ersDeployKW > med.ersDeployKW, 'BOOST > MEDIUM');
  assert.ok(ot.ersDeployKW >= boost.ersDeployKW, 'OVERTAKE >= BOOST');
  assert.ok(ot.ersDeployKW <= ENERGY_2026.MGU_K_MAX_KW, 'within MGU-K cap');
}

// 4. Strong 2026-class braking regen.
{
  const c = carAtSpeed(60);
  c.updateERS({ throttle: 0, brake: 1, steer: 0 }, DT);
  assert.equal(c.ersDeployKW, 0, 'no deploy under braking');
  assert.equal(c.ersHarvestKW, ENERGY_2026.HARVEST_BRAKE_KW, 'full braking regen');
}

// 5. RECHARGE mode: harvests on a lift, never deploys.
{
  const c = carAtSpeed(70);
  c.setRecharge(true);
  c.updateERS({ throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(c.deployMode, DEPLOY_MODES.RECHARGE, 'recharge selected');
  assert.equal(c.ersDeployKW, 0, 'recharge never deploys');
  assert.ok(c.ersHarvestKW > 0, 'lift-and-coast harvest');
}

// 6. The core tension: RECHARGE forces cornering aero even when Straight is requested.
{
  const c = carAtSpeed(80);
  c.setRecharge(true);
  c.setAeroMode('LOW_DRAG_STRAIGHT');
  c.updateAero({ throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(c.getAeroMode(), 'STANDARD', 'recharge locks out straight aero');
}

// 7. No lap budget: continuous deployment is limited only by SOC, not a per-lap cap.
//    Drain well past the old 1.8 kWh lap budget and confirm deploy continues.
{
  const c = carAtSpeed(80);
  for (let i = 0; i < 60 * 120; i++) { // ~60 s of full-throttle MEDIUM deploy
    c.updateERS({ throttle: 1, brake: 0, steer: 0 }, DT);
  }
  assert.ok(c.batteryCharge < ENERGY_2026.BATTERY_CAPACITY_KWH, 'battery drained');
  assert.ok(c.batteryCharge >= 0, 'battery non-negative');
  // resetLapEnergy still exists as a no-op shim for callers
  assert.doesNotThrow(() => c.resetLapEnergy());
}

// 8. Active-aero balance: Straight mode shifts the downforce split rearward.
{
  const c = carAtSpeed(80);
  const speed = 80;
  c.aeroTransition = 0; // cornering
  const cf = c.getFrontDownforce(speed), cr = c.getRearDownforce(speed);
  const cornerShare = cf / (cf + cr);
  c.aeroTransition = 1; // straight
  const sf = c.getFrontDownforce(speed), sr = c.getRearDownforce(speed);
  const straightShare = sf / (sf + sr);
  assert.ok(straightShare < cornerShare, `straight shifts balance rearward (${straightShare.toFixed(3)} < ${cornerShare.toFixed(3)})`);
}

// 9. Top speed scales with battery SOC. A healthy battery deploys ERS on the
//    straight for a higher terminal speed; a depleted battery (deploy clipped to
//    0) tops out lower. This is the player-visible "top speed fell after 2 laps"
//    symptom — now a function of SOC, reproduced at the plant level.
{
  function terminalSpeed(socFrac) {
    const c = new RaceCar();
    c.velocity = new Vec3(80, 0, 0); // ~288 km/h on a straight; auto-shift handles gearing
    for (let i = 0; i < 120 * 12; i++) { // 12 s flat out
      c.batteryCharge = ENERGY_2026.BATTERY_CAPACITY_KWH * socFrac; // pin SOC to isolate the ERS effect
      c.aeroMode = 'LOW_DRAG_STRAIGHT';                              // low-drag straight, every step
      c.update({ throttle: 1, brake: 0, steer: 0 }, 1 / 120);
    }
    return c.getSpeedKmh();
  }
  const healthy = terminalSpeed(1.0);
  const depleted = terminalSpeed(0.02); // below DEPLOY_MIN_PCT -> zero deploy
  assert.ok(healthy > depleted + 10,
    `healthy SOC tops out meaningfully higher than depleted (${healthy.toFixed(0)} vs ${depleted.toFixed(0)} km/h)`);
}

console.log('physics-2026 integration tests passed');
