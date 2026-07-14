/**
 * Medium-speed braking validation from 200 to 80 km/h.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Braking from 200 to 80 km/h')
  .description('Medium-speed braking should be strong but clearly below high-speed aero braking')
  .track('monza')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(300, 0),
      speed: 200,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 0, brake: 1, steer: 0 },
      personality: { skillLevel: 1.0, brakingConfidence: 1.0 },
    },
  ])
  .duration(5)
  .seed(799)
  .assertions([
    assert.assert('200-80 km/h braking time and distance are F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 200, 80, {
        time: [1.6, 3.2],
        distance: [50, 115],
      })
    ),
    assert.assert('Peak braking load is plausible', ({ telemetry }) => {
      const peakDecel = assert.maxLongitudinalG(telemetry, DRIVER, {
        mode: 'deceleration',
        windowSeconds: 0.3,
      });
      return assert.metricInRange(`${DRIVER} peak decel G`, peakDecel, 3.0, 6.0);
    }),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
