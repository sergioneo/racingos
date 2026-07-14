#!/usr/bin/env node
import assert from 'node:assert/strict';
import { RaceCar, BARRIER_PROPERTIES } from '../physics.js';
import { applyBarrierResponse, applyCarCollisionResponse } from '../physics/collision-response.js';

function step(car, seconds) {
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    car.update({ throttle: 0, brake: 0, steer: 0, boost: false, overtake: false }, dt);
  }
}

{
  const car = new RaceCar();
  car.velocity.set(-200 / 3.6, 0, 0);

  const result = applyBarrierResponse(car, { nx: 1, nz: 0, cx: -1, cz: 0 }, BARRIER_PROPERTIES[4]);

  assert.ok(result, 'barrier response is applied for an incoming wall hit');
  assert.ok(car.getSpeedKmh() < 15, `200 km/h head-on wall hit should kill most speed immediately, got ${car.getSpeedKmh().toFixed(1)} km/h`);
  assert.ok(Math.abs(car.angularVelocity) <= 5.8, 'wall impact yaw is clamped');
}

{
  const car = new RaceCar();
  car.velocity.set(-10 / 3.6, 0, 220 / 3.6);
  car.angle = Math.PI / 2;

  const result = applyBarrierResponse(car, { nx: 1, nz: 0, cx: -1, cz: 0 }, BARRIER_PROPERTIES[4]);

  assert.ok(result?.isScraping, 'low-normal-speed wall brush is classified as a scrape');
  assert.ok(car.getSpeedKmh() > 190, `side-to-side wall brush should retain most speed immediately, got ${car.getSpeedKmh().toFixed(1)} km/h`);

  step(car, 0.5);

  assert.ok(car.getSpeedKmh() > 160, `side-to-side wall brush should not trigger heavy crash recovery, got ${car.getSpeedKmh().toFixed(1)} km/h`);
}

{
  const car = new RaceCar();
  car.velocity.set(0, 0, 200 / 3.6);
  car.angle = 0;
  car.registerImpactRecovery({ severity: 0.9, speedKmh: 200, normalSpeedKmh: 70, source: 'test' });

  step(car, 1.0);

  assert.ok(car.getSpeedKmh() < 80, `sideways post-impact car should scrub speed rapidly, got ${car.getSpeedKmh().toFixed(1)} km/h`);
  assert.ok(Math.abs(car.angularVelocity) <= 5.8, 'post-impact yaw remains bounded');
}

{
  const car1 = new RaceCar();
  const car2 = new RaceCar();
  car1.position.set(0, 0.35, 0);
  car2.position.set(2, 0.35, 0);
  car1.velocity.set(120 / 3.6, 0, 0);
  car2.velocity.set(0, 0, 0);

  const result = applyCarCollisionResponse(
    car1,
    car2,
    { nx: 1, nz: 0 },
    { p1: { x: 1.0, z: 0.7 }, p2: { x: 1.2, z: -0.7 } }
  );

  assert.ok(result, 'car-to-car response is applied for closing contact');
  step(car1, 1.0);
  step(car2, 1.0);

  const combinedSpeed = car1.getSpeedKmh() + car2.getSpeedKmh();
  assert.ok(combinedSpeed < 95, `two-car impact should dissipate quickly, combined speed ${combinedSpeed.toFixed(1)} km/h`);
  assert.ok(Math.abs(car1.angularVelocity) <= 5.8 && Math.abs(car2.angularVelocity) <= 5.8, 'car-to-car yaw is clamped');
}

console.log('✓ crash physics: all tests passed');
