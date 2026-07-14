/**
 * Very high-speed braking validation from 320 to 120 km/h.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Braking from 320 to 120 km/h')
  .description('Very high-speed braking should benefit from aero load but remain physically plausible')
  .track('monza')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(300, 0),
      speed: 320,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 0, brake: 1, steer: 0 },
      personality: { skillLevel: 1.0, brakingConfidence: 1.0 },
    },
  ])
  .duration(5)
  .seed(800)
  .assertions([
    assert.assert('320-120 km/h braking time and distance are F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 320, 120, {
        time: [1.6, 4.1],
        distance: [85, 255],
      })
    ),
    assert.assert('Peak braking load is plausible', ({ telemetry }) => {
      const peakDecel = assert.maxLongitudinalG(telemetry, DRIVER, {
        mode: 'deceleration',
        windowSeconds: 0.3,
      });
      return assert.metricInRange(`${DRIVER} peak decel G`, peakDecel, 4.0, 7.2);
    }),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
