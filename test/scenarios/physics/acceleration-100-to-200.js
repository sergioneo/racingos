/**
 * Rolling acceleration validation
 *
 * Tests full-throttle acceleration through the traction-to-power limited range.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Rolling acceleration from 100 to 200 km/h')
  .description('Scripted full-throttle acceleration should match a realistic F1 rolling pull')
  .track('baku')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(940, 0),
      speed: 100,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: {
        throttle: 1,
        brake: 0,
        overtake: true,
        boost: true,
      },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(6)
  .seed(790)
  .assertions([
    assert.assert('100-200 km/h acceleration time is F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 100, 200, {
        time: [1.8, 3.8],
      })
    ),
    assert.assert('100-200 km/h average acceleration is plausible', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 100, 200, {
        averageG: [0.75, 1.45],
      })
    ),
    assert.assert('Peak acceleration load is plausible', ({ telemetry }) => {
      const peakAccel = assert.maxLongitudinalG(telemetry, DRIVER, {
        mode: 'acceleration',
        windowSeconds: 0.3,
      });
      return assert.metricInRange(`${DRIVER} peak accel G`, peakAccel, 0.7, 2.0);
    }),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
