/**
 * Standing-start acceleration validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Standing acceleration from 0 to 100 km/h')
  .description('Launch acceleration should be fast but traction-limited')
  .track('baku')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(940, 0),
      speed: 0,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 1, brake: 0, overtake: true, boost: true },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(5)
  .seed(792)
  .assertions([
    assert.assert('0-100 km/h launch time is F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 0, 100, {
        time: [2.2, 3.0],
        averageG: [0.95, 1.35],
      })
    ),
    assert.assert('Launch peak acceleration is plausible', ({ telemetry }) => {
      const peakAccel = assert.maxLongitudinalG(telemetry, DRIVER, {
        mode: 'acceleration',
        windowSeconds: 0.3,
      });
      return assert.metricInRange(`${DRIVER} peak accel G`, peakAccel, 0.8, 2.2);
    }),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
