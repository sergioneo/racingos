/**
 * Combined longitudinal/lateral grip validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const BRAKE = 'BRK';
const STEER = 'STR';
const COMBINED = 'CMB';

export default scenario('Brake and steer friction ellipse')
  .description('Combined brake and steer should trade longitudinal and lateral grip instead of behaving independently')
  .track('baku')
  .cars([
    {
      code: BRAKE,
      name: 'Brake Only',
      team: 'Physics Lab',
      position: pos.waypoint(940, -3),
      speed: 220,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 0.5, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: STEER,
      name: 'Steer Only',
      team: 'Physics Lab',
      position: pos.waypoint(920, 3),
      speed: 220,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 0, steer: 0.28 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: COMBINED,
      name: 'Combined',
      team: 'Physics Lab',
      position: pos.waypoint(900, 0),
      speed: 220,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 0.5, steer: 0.28 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(3)
  .seed(806)
  .assertions([
    assert.assert('Combined input reduces steering-only lateral capacity', ({ telemetry }) => {
      const steerLatG = assert.maxLateralG(telemetry, STEER, { minSpeedKmh: 80 });
      const combinedLatG = assert.maxLateralG(telemetry, COMBINED, { minSpeedKmh: 80 });
      console.log(`\n  ${STEER} peak lateral G: ${steerLatG.toFixed(2)}, ${COMBINED}: ${combinedLatG.toFixed(2)}`);
      return combinedLatG < steerLatG * 0.95;
    }),
    assert.assert('Steer-only lateral response remains plausible', ({ telemetry }) => {
      const steerLatG = assert.maxLateralG(telemetry, STEER, { minSpeedKmh: 80 });
      return assert.metricInRange(`${STEER} peak lateral G`, steerLatG, 0.5, 6.5);
    }),
    assert.assert('Combined input does not brake harder than brake-only by a large margin', ({ telemetry }) => {
      const brakeDrop = assert.speedDropBetween(telemetry, BRAKE, 0, 1.5);
      const combinedDrop = assert.speedDropBetween(telemetry, COMBINED, 0, 1.5);
      console.log(`\n  ${BRAKE} speed drop: ${brakeDrop.toFixed(1)} km/h, ${COMBINED}: ${combinedDrop.toFixed(1)} km/h`);
      return combinedDrop <= brakeDrop * 1.15;
    }),
    assert.assert('Combined input remains dynamically plausible', ({ telemetry }) => {
      const combinedLatG = assert.maxLateralG(telemetry, COMBINED, { minSpeedKmh: 80 });
      return assert.metricInRange(`${COMBINED} peak lateral G`, combinedLatG, 0.5, 6.0);
    }),
  ]);
