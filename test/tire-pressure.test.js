#!/usr/bin/env node
import assert from 'node:assert/strict';
import { RaceCar, TIRE_PRESSURE } from '../physics.js';

function makeCar(frontPsi = TIRE_PRESSURE.DEFAULT_COLD.FRONT, rearPsi = TIRE_PRESSURE.DEFAULT_COLD.REAR) {
  const car = new RaceCar();
  car.setTireCompound('MEDIUM');
  car.setTirePressure(frontPsi, rearPsi);
  car.tireTemp = [100, 100, 100, 100];
  return car;
}

{
  const car = makeCar();
  const effect = car.getTirePressureEffectForIndex(0);
  assert.ok(Math.abs(effect.gripMult - 1) < 0.001, 'default pressure should be neutral near optimal tire temp');
  assert.ok(Math.abs(effect.rollingMult - 1) < 0.001, 'default pressure should not change rolling resistance near optimal tire temp');
}

{
  const low = makeCar(22, 20.5);
  const high = makeCar(24, 22.5);
  assert.ok(low.getTirePressureEffectForIndex(0).gripMult > high.getTirePressureEffectForIndex(0).gripMult);
  assert.ok(low.getTirePressureEffectForIndex(2).rollingMult > high.getTirePressureEffectForIndex(2).rollingMult);
  assert.ok(low.getAxlePressureEffect('front').steeringDamping > high.getAxlePressureEffect('front').steeringDamping);
}

{
  const low = makeCar(21, 20);
  const base = makeCar();
  low.updateTireWear({ throttle: 0.8, brake: 0.2 }, 1, 0.18, 0.12, 'asphalt');
  base.updateTireWear({ throttle: 0.8, brake: 0.2 }, 1, 0.18, 0.12, 'asphalt');
  assert.ok(low.tireWear[0] > base.tireWear[0], 'low pressure should add flex wear');
}

{
  const car = new RaceCar();
  car.setTirePressure(23, 21.5);
  car.tireTemp = [85, 105, 85, 105];
  const psi = car.getTireHotPressures();
  assert.ok(psi[1] > psi[0], 'hot pressure should rise with tire temperature');
  assert.ok(psi[3] > psi[2], 'rear hot pressure should rise with tire temperature');
}

console.log('tire-pressure tests passed');
