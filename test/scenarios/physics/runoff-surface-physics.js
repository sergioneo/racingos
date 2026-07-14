/**
 * Runoff surface physics validation.
 */

import nodeAssert from 'node:assert/strict';
import { RaceCar } from '../../../physics.js';
import { SURFACES } from '../../../surface-detection.js';
import { scenario, pos } from '../../scenario-builder.js';
import * as scenarioAssert from '../../assertions.js';

const LAB = 'LAB';
const FPS = 60;
const DT = 1 / FPS;

function makeCar(speedKmh) {
  const car = new RaceCar();
  car.setTireCompound('MEDIUM');
  car.fuel = 50;
  car.tireTemp = [100, 100, 100, 100];
  car.angle = 0;
  car.velocity.x = speedKmh / 3.6;
  car.velocity.z = 0;
  return car;
}

function runSurface(surfaceName, inputs, seconds, initialSpeedKmh) {
  const car = makeCar(initialSpeedKmh);
  const surface = SURFACES[surfaceName];
  nodeAssert.ok(surface, `missing surface definition: ${surfaceName}`);

  for (let frame = 0; frame < Math.round(seconds * FPS); frame++) {
    car.update(inputs, DT, surface);
  }

  return {
    speedKmh: car.getSpeedKmh(),
    speedDropKmh: initialSpeedKmh - car.getSpeedKmh(),
    angle: car.angle,
    steerAngle: car.steerAngle,
    effectiveSteerInput: car.lastEffectiveSteerInput,
  };
}

function descending(values, label, minGap = 0) {
  for (let i = 0; i < values.length - 1; i++) {
    const current = values[i];
    const next = values[i + 1];
    if (current.value <= next.value + minGap) {
      throw new Error(`${label}: expected ${current.name} (${current.value.toFixed(3)}) > ${next.name} (${next.value.toFixed(3)})`);
    }
  }
  return true;
}

function steeringAuthority(surfaceName, speedKmh, weather = null) {
  const car = makeCar(speedKmh);
  car.update({ throttle: 0, brake: 0, steer: 1 }, DT, SURFACES[surfaceName], 0, weather);
  return car.lastEffectiveSteerInput;
}

export default scenario('Runoff surface physics hierarchy')
  .description('Runoff surfaces should match the intended grip, drag, bogging, and steering-response hierarchy')
  .track('barcelona')
  .cars([
    {
      code: LAB,
      name: 'Surface Lab',
      team: 'Physics Lab',
      position: pos.waypoint(0, 0),
      speed: 80,
      fuel: 30,
      tireCompound: 'MEDIUM',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 0, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(0.2)
  .seed(811)
  .assertions([
    scenarioAssert.assert('Surface grip constants match the intended hierarchy', () => {
      const expectedGrip = [
        ['asphalt', 1.0],
        ['asphalt_runoff', 0.95],
        ['kerb', 0.9],
        ['painted_runoff', 0.4],
        ['turf', 0.4],
        ['grass', 0.25],
        ['gravel', 0.15],
        ['deep_gravel', 0.08],
      ];

      for (const [name, grip] of expectedGrip) {
        nodeAssert.equal(SURFACES[name].grip, grip, `${name} relative grip should match the runoff hierarchy`);
      }
      return true;
    }),

    scenarioAssert.assert('Surface steering authority matches the intended hierarchy', () => {
      nodeAssert.equal(SURFACES.asphalt.steeringMultiplier, 1.0, 'asphalt should keep full steering authority');
      nodeAssert.equal(SURFACES.asphalt_runoff.steeringMultiplier, 1.0, 'asphalt runoff should keep full steering authority');
      nodeAssert.equal(SURFACES.kerb.steeringMultiplier, 0.9, 'kerbs should trim steering authority');
      nodeAssert.equal(SURFACES.painted_runoff.steeringMultiplier, 0.5, 'painted runoff should be less responsive than asphalt');

      nodeAssert.ok(Math.abs(steeringAuthority('grass', 50) - 0.5) < 0.001, 'grass should retain some low-speed steering');
      nodeAssert.ok(Math.abs(steeringAuthority('grass', 200) - 0.15) < 0.001, 'grass should barely steer at 200 km/h');
      nodeAssert.ok(Math.abs(steeringAuthority('grass', 150, { wetness: 1 }) - 0.05) < 0.001, 'wet grass should be nearly uncontrollable at 150 km/h');

      nodeAssert.ok(steeringAuthority('gravel', 50) >= 0.55, 'low-speed gravel should let front tires dig and steer');
      nodeAssert.ok(steeringAuthority('gravel', 200) <= 0.15, 'high-speed gravel should destroy steering authority');
      nodeAssert.ok(steeringAuthority('deep_gravel', 200) < steeringAuthority('gravel', 200), 'deep gravel should steer worse than regular gravel');
      return true;
    }),

    scenarioAssert.assert('Coastdown follows asphalt-to-deep-gravel drag order', () => {
      const surfaces = ['asphalt', 'asphalt_runoff', 'kerb', 'painted_runoff', 'turf', 'grass', 'gravel', 'deep_gravel'];
      const results = surfaces.map(name => ({
        name,
        value: runSurface(name, { throttle: 0, brake: 0, steer: 0 }, 1.0, 250).speedKmh,
      }));
      return descending(results, '250 km/h coastdown final speed');
    }),

    scenarioAssert.assert('Asphalt runoff remains recoverable while gravel bogs the car', () => {
      const asphalt = runSurface('asphalt', { throttle: 0, brake: 0, steer: 0 }, 1.0, 250);
      const asphaltRunoff = runSurface('asphalt_runoff', { throttle: 0, brake: 0, steer: 0 }, 1.0, 250);
      const gravel = runSurface('gravel', { throttle: 0, brake: 0, steer: 0 }, 1.0, 250);
      const deepGravel = runSurface('deep_gravel', { throttle: 0, brake: 0, steer: 0 }, 1.0, 250);

      nodeAssert.ok(asphaltRunoff.speedDropKmh < asphalt.speedDropKmh * 1.15, 'asphalt runoff should stay close to asphalt');
      nodeAssert.ok(gravel.speedDropKmh > asphalt.speedDropKmh * 2.0, 'gravel should slow cars much more than asphalt');
      nodeAssert.ok(deepGravel.speedDropKmh > gravel.speedDropKmh * 1.25, 'deep gravel should bog harder than regular gravel');
      return true;
    }),

    scenarioAssert.assert('Gravel drag grows with entry speed', () => {
      const gravelLow = runSurface('gravel', { throttle: 0, brake: 0, steer: 0 }, 1.0, 100).speedDropKmh;
      const gravelHigh = runSurface('gravel', { throttle: 0, brake: 0, steer: 0 }, 1.0, 250).speedDropKmh;
      const deepLow = runSurface('deep_gravel', { throttle: 0, brake: 0, steer: 0 }, 1.0, 100).speedDropKmh;
      const deepHigh = runSurface('deep_gravel', { throttle: 0, brake: 0, steer: 0 }, 1.0, 250).speedDropKmh;

      nodeAssert.ok(gravelHigh > gravelLow * 2.0, 'gravel drag should scale with entry speed');
      nodeAssert.ok(deepHigh > deepLow * 2.0, 'deep gravel drag should scale with entry speed');
      return true;
    }),

    scenarioAssert.assert('Grass, painted runoff, and gravel reduce steering authority', () => {
      const inputs = { throttle: 0, brake: 0, steer: 0.7 };
      const asphalt = runSurface('asphalt', inputs, 1.2, 120);
      const painted = runSurface('painted_runoff', inputs, 1.2, 120);
      const grass = runSurface('grass', inputs, 1.2, 120);
      const gravel = runSurface('gravel', inputs, 1.2, 120);
      const deepGravel = runSurface('deep_gravel', inputs, 1.2, 120);

      nodeAssert.ok(painted.angle < asphalt.angle * 0.45, 'painted runoff should steer much worse than asphalt');
      nodeAssert.ok(grass.angle < asphalt.angle * 0.35, 'grass should barely respond to steering');
      nodeAssert.ok(gravel.angle < asphalt.angle * 0.35, 'gravel should have weak steering response');
      nodeAssert.ok(deepGravel.angle < gravel.angle * 0.75, 'deep gravel should reduce steering response further');
      nodeAssert.ok(grass.steerAngle < painted.steerAngle, 'grass steering damping should be stronger than painted runoff');
      return true;
    }),
  ]);
