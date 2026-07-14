/**
 * Heavy combined brake/steer validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Heavy braking while steering')
  .description('Heavy brake plus steering should be punitive but not instantly unrecoverable')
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
      scriptedInputs: { throttle: 0, brake: 0.65, overtake: false, boost: false },
      personality: {
        skillLevel: 1.0,
        consistency: 1.0,
        brakingConfidence: 1.0,
      },
    },
  ])
  .duration(5)
  .seed(804)
  .assertions([
    assert.assert('Heavy brake-steer reduction stays bounded', ({ telemetry }) => {
      const range = assert.valueRange(telemetry, DRIVER, 'brakeSteerReduction');
      if (!range) return false;
      return assert.metricInRange(`${DRIVER} max brake-steer reduction`, range.max, 0.15, 0.9, 3);
    }),
    assert.assert('Heavy brake plus steer still allows some lateral response', ({ telemetry }) => {
      const peakLatG = assert.maxLateralG(telemetry, DRIVER, { minSpeedKmh: 70 });
      return assert.metricInRange(`${DRIVER} peak lateral G`, peakLatG, 0.35, 4.5);
    }),
    assert.assert('Heavy combined input does not stop the car instantly', ({ telemetry }) => {
      const minSpeed = assert.minSpeedAfter(telemetry, DRIVER, 1.5);
      return assert.metricInRange(`${DRIVER} min speed after 1.5s`, minSpeed, 45, 220, 1);
    }),
    assert.assert('Car remains controlled enough for recovery', ({ events, results }) =>
      assert.noCollisions(events, DRIVER) &&
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
