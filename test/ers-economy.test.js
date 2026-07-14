#!/usr/bin/env node
// Stage 2 (energy economy): the default race deploy mode (MEDIUM) must be
// SUSTAINABLE — it must not drain the battery to the clip floor in 1-2 laps and
// must settle into a usable steady-state SOC band over a clean stint. ATTACK
// (OVERTAKE) may drain; RECHARGE must recover at a deploy (lap-time) cost.
//
// The lap is replayed from a REAL clean Miami flying lap (driver inputs are
// SOC-independent) through the actual energy model — Miami is the worst case
// (long straights, little braking), so passing here is the binding constraint.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { computeEnergyFlow, integrateBattery, ENERGY_2026, DEPLOY_MODES } from '../physics/car-systems-2026.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'miami-lap-dutycycle.json'), 'utf8'));
const CAP = ENERGY_2026.BATTERY_CAPACITY_KWH;

function simulate({ mode = DEPLOY_MODES.MEDIUM, laps = 12, startFrac = 1.0 } = {}) {
  let soc = CAP * startFrac;
  const lapEndPct = [];
  let minLastLap = 100;
  for (let lap = 0; lap < laps; lap++) {
    let mn = 100;
    for (const s of fx.samples) {
      const batteryPct = (soc / CAP) * 100;
      const flow = computeEnergyFlow({
        deployMode: mode, speedKmh: s.speedKmh, throttle: s.throttle, brake: s.brake,
        batteryPct, straightAero: s.straightAero,
      });
      soc = integrateBattery(soc, flow, s.dt, CAP);
      mn = Math.min(mn, (soc / CAP) * 100);
    }
    lapEndPct.push((soc / CAP) * 100);
    minLastLap = mn;
  }
  return { lapEndPct, finalPct: lapEndPct[laps - 1], minLastLap };
}

function avgDeployKW(batteryPct, mode = DEPLOY_MODES.MEDIUM) {
  let sum = 0, t = 0;
  for (const s of fx.samples) {
    const f = computeEnergyFlow({
      deployMode: mode, speedKmh: s.speedKmh, throttle: s.throttle, brake: s.brake,
      batteryPct, straightAero: s.straightAero,
    });
    sum += f.deployKW * s.dt; t += s.dt;
  }
  return sum / t;
}

// --- Governor mechanism (MEDIUM self-limits at low SOC; attack modes do not) ---

// M1. MEDIUM deploy is governed DOWN as SOC falls (less deploy mid-stint than full).
{
  const atFull = avgDeployKW(100, DEPLOY_MODES.MEDIUM);
  const atMid = avgDeployKW(45, DEPLOY_MODES.MEDIUM);
  assert.ok(atMid < atFull, `MEDIUM is governed at mid SOC (${atMid.toFixed(0)} < ${atFull.toFixed(0)} kW)`);
  assert.ok(atMid > 0, 'MEDIUM still deploys something mid-stint');
}

// M2. OVERTAKE is NOT governed: it deploys the same hard at mid SOC as at full.
{
  const atFull = avgDeployKW(100, DEPLOY_MODES.OVERTAKE);
  const atMid = avgDeployKW(45, DEPLOY_MODES.OVERTAKE);
  assert.ok(Math.abs(atMid - atFull) < 1, 'OVERTAKE bypasses the governor');
}

// M3. Healthy vs depleted: deploy strictly falls with SOC and is zero when empty.
{
  assert.ok(avgDeployKW(100) > avgDeployKW(45), 'healthy deploys more than steady');
  assert.equal(avgDeployKW(2), 0, 'no deploy on an empty battery');
}

// --- Economy contract (multi-lap stability on the real Miami lap) ---

// E1. MEDIUM settles into a usable steady-state SOC band — NOT the clip floor.
{
  const r = simulate({ mode: DEPLOY_MODES.MEDIUM, laps: 12, startFrac: 1.0 });
  assert.ok(r.finalPct >= 30 && r.finalPct <= 70, `MEDIUM steady SOC in usable band, got ${r.finalPct.toFixed(1)}%`);
  const converged = Math.abs(r.lapEndPct[11] - r.lapEndPct[10]);
  assert.ok(converged < 3, `MEDIUM SOC converges (Δ ${converged.toFixed(2)}%/lap)`);
  // Clipping is OCCASIONAL, not the normal race state: steady MEDIUM never dips
  // into the clip band.
  assert.ok(r.minLastLap > ENERGY_2026.CLIP_START_PCT,
    `steady MEDIUM stays out of the clip band (min ${r.minLastLap.toFixed(1)}% > ${ENERGY_2026.CLIP_START_PCT}%)`);
}

// E2. Stability is an attractor: MEDIUM converges to the same band from empty.
{
  const full = simulate({ startFrac: 1.0 }).finalPct;
  const empty = simulate({ startFrac: 0.05 }).finalPct;
  assert.ok(Math.abs(full - empty) < 5, `MEDIUM converges from any start (${full.toFixed(1)} vs ${empty.toFixed(1)})`);
}

// E3. ATTACK may drain: sustained OVERTAKE ends well below the MEDIUM steady band.
{
  const medSteady = simulate({ mode: DEPLOY_MODES.MEDIUM }).finalPct;
  const ot = simulate({ mode: DEPLOY_MODES.OVERTAKE, laps: 5, startFrac: 1.0 }).finalPct;
  assert.ok(ot < medSteady - 10, `OVERTAKE drains below MEDIUM steady (${ot.toFixed(1)} < ${medSteady.toFixed(1)})`);
}

// E4. RECHARGE recovers a depleted battery (at a deploy cost: it never deploys).
{
  const start = 30;
  const r = simulate({ mode: DEPLOY_MODES.RECHARGE, laps: 1, startFrac: start / 100 });
  assert.ok(r.finalPct > start, `RECHARGE recovers SOC (${start}% -> ${r.finalPct.toFixed(1)}%)`);
  assert.equal(avgDeployKW(start, DEPLOY_MODES.RECHARGE), 0, 'RECHARGE never deploys (the lap-time cost)');
}

console.log('ers-economy tests passed');
