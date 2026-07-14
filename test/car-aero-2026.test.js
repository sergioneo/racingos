#!/usr/bin/env node
// Active-aero tests for the 2026 systems module: Cornering/Straight selection,
// safety gates, the recharge lock-out, and drag/downforce/balance factors.
import assert from 'node:assert/strict';
import {
  AERO_MODES_2026,
  AERO_2026,
  selectAeroMode,
  aeroFactors,
  advanceAeroTransition,
} from '../physics/car-systems-2026.js';

const { CORNERING, STRAIGHT } = AERO_MODES_2026;

// A clean, fast straight with no inputs and good grip is the canonical Straight case.
const cleanStraight = { brake: 0, steer: 0, speedKmh: 300, maxUpcomingCurvature: 0, inZone: false, disableStraight: false, gripOk: true };

// 1. Two aero modes exist.
assert.deepEqual(Object.keys(AERO_MODES_2026).sort(), ['CORNERING', 'STRAIGHT']);

// 2. Clean fast straight selects STRAIGHT.
assert.equal(selectAeroMode(cleanStraight), STRAIGHT, 'clean fast straight -> STRAIGHT');

// 3. Braking forces CORNERING.
assert.equal(selectAeroMode({ ...cleanStraight, brake: 0.5 }), CORNERING, 'braking -> CORNERING');

// 4. Heavy steering forces CORNERING.
assert.equal(selectAeroMode({ ...cleanStraight, steer: 0.8 }), CORNERING, 'heavy steer -> CORNERING');

// 5. Low speed forces CORNERING.
assert.equal(selectAeroMode({ ...cleanStraight, speedKmh: 60 }), CORNERING, 'low speed -> CORNERING');

// 6. High upcoming curvature forces CORNERING.
assert.equal(selectAeroMode({ ...cleanStraight, maxUpcomingCurvature: 0.05 }), CORNERING, 'corner ahead -> CORNERING');

// 7. Recharge lock-out: disableStraight forces CORNERING even when otherwise eligible.
assert.equal(selectAeroMode({ ...cleanStraight, disableStraight: true }), CORNERING, 'recharge locks out STRAIGHT');

// 8. Unsafe conditions (grip not ok) force CORNERING.
assert.equal(selectAeroMode({ ...cleanStraight, gripOk: false }), CORNERING, 'unsafe -> CORNERING');

// 9. Authored zone overrides the curvature gate (but other safety gates still apply).
assert.equal(selectAeroMode({ ...cleanStraight, maxUpcomingCurvature: 0.05, inZone: true }), STRAIGHT, 'in-zone overrides curvature');
assert.equal(selectAeroMode({ ...cleanStraight, inZone: true, brake: 0.5 }), CORNERING, 'in-zone still respects braking gate');

// 10. aeroFactors interpolate from cornering (t=0) to straight (t=1) and affect drag, downforce AND balance.
{
  const corner = aeroFactors(0);
  assert.equal(corner.dragMult, 1.0);
  assert.equal(corner.downforceMult, 1.0);
  assert.equal(Math.abs(corner.frontBalanceShift), 0.0); // ±0 both fine

  const straight = aeroFactors(1);
  const close = (a, b) => Math.abs(a - b) < 1e-9;
  assert.ok(close(straight.dragMult, AERO_2026.MODES.STRAIGHT.dragMult), 'full straight drag');
  assert.ok(close(straight.downforceMult, AERO_2026.MODES.STRAIGHT.downforceMult), 'full straight downforce');
  assert.ok(straight.dragMult < 1 && straight.downforceMult < 1, 'straight reduces drag and downforce');
  assert.notEqual(straight.frontBalanceShift, 0, 'straight shifts aero balance');

  const mid = aeroFactors(0.5);
  assert.ok(mid.dragMult < corner.dragMult && mid.dragMult > straight.dragMult, 'mid drag between modes');
}

// 11. aeroFactors clamps transition to [0,1].
assert.deepEqual(aeroFactors(-1), aeroFactors(0), 'clamp low');
assert.deepEqual(aeroFactors(2), aeroFactors(1), 'clamp high');

// 12. advanceAeroTransition moves toward 1 for STRAIGHT, toward 0 for CORNERING, clamped.
{
  const up = advanceAeroTransition(0, STRAIGHT, 1 / 60);
  assert.ok(up > 0 && up < 1, 'ramps up toward straight');
  const down = advanceAeroTransition(1, CORNERING, 1 / 60);
  assert.ok(down < 1 && down > 0, 'ramps down toward cornering');
  // large dt saturates but clamps
  assert.equal(advanceAeroTransition(0.9, STRAIGHT, 10), 1, 'saturates to 1');
  assert.equal(advanceAeroTransition(0.1, CORNERING, 10), 0, 'saturates to 0');
}

console.log('car-aero-2026 tests passed');
