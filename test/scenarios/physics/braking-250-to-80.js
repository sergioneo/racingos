/**
 * Braking validation from 250 to 80 km/h.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Braking from 250 to 80 km/h')
  .description('Braking should weaken as speed and downforce fall')
  .track('monza')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(300, 0),
      speed: 250,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 0, brake: 1, steer: 0 },
      personality: { skillLevel: 1.0, brakingConfidence: 1.0 },
    },
  ])
  .duration(5)
  .seed(798)
  .assertions([
    assert.assert('250-80 km/h braking time and distance are F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 250, 80, {
        time: [2.0, 3.8],
        distance: [70, 145],
      })
    ),
    assert.assert('Peak braking load is plausible', ({ telemetry }) => {
      const peakDecel = assert.maxLongitudinalG(telemetry, DRIVER, {
        mode: 'deceleration',
        windowSeconds: 0.3,
      });
      return assert.metricInRange(`${DRIVER} peak decel G`, peakDecel, 3.5, 6.5);
    }),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
