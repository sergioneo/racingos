/**
 * Moderate trail-braking validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Moderate braking while steering')
  .description('Moderate trail braking should preserve steering authority and not over-slow the car')
  .track('monza')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(345, 0),
      speed: 170,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 0, brake: 0.35, overtake: false, boost: false },
      personality: {
        skillLevel: 1.0,
        consistency: 1.0,
        brakingConfidence: 1.0,
      },
    },
  ])
  .duration(5)
  .seed(803)
  .assertions([
    assert.assert('Moderate brake-steer reduction is not excessive', ({ telemetry }) => {
      const range = assert.valueRange(telemetry, DRIVER, 'brakeSteerReduction');
      if (!range) return false;
      return assert.metricInRange(`${DRIVER} max brake-steer reduction`, range.max, 0, 0.65, 3);
    }),
    assert.assert('Car still generates meaningful lateral load', ({ telemetry }) => {
      const peakLatG = assert.maxLateralG(telemetry, DRIVER, { minSpeedKmh: 80 });
      return assert.metricInRange(`${DRIVER} peak lateral G`, peakLatG, 0.5, 4.8);
    }),
    assert.assert('Moderate trail braking does not over-slow immediately', ({ telemetry }) => {
      const minSpeed = assert.minSpeedAfter(telemetry, DRIVER, 2.0);
      return assert.metricInRange(`${DRIVER} min speed after 2s`, minSpeed, 70, 220, 1);
    }),
    assert.assert('Car remains controlled', ({ cars, events, results }) =>
      assert.onTrack(cars, DRIVER) &&
      assert.noCollisions(events, DRIVER) &&
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
