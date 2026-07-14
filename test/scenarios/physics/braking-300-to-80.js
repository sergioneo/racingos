/**
 * High-speed braking validation from 300 to 80 km/h.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Braking from 300 to 80 km/h')
  .description('Full braking from high speed should match F1 stopping time and distance')
  .track('monza')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(300, 0),
      speed: 300,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 0, brake: 1, steer: 0 },
      personality: { skillLevel: 1.0, brakingConfidence: 1.0 },
    },
  ])
  .duration(5)
  .seed(797)
  .assertions([
    assert.assert('300-80 km/h braking time is F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 300, 80, {
        time: [2.3, 4.0],
        distance: [95, 180],
      })
    ),
    assert.assert('Peak braking load is plausible', ({ telemetry }) => {
      const peakDecel = assert.maxLongitudinalG(telemetry, DRIVER, {
        mode: 'deceleration',
        windowSeconds: 0.3,
      });
      return assert.metricInRange(`${DRIVER} peak decel G`, peakDecel, 4.0, 7.0);
    }),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
