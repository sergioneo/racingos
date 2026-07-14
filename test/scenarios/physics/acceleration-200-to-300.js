/**
 * High-speed rolling acceleration validation
 *
 * Tests that acceleration tapers as drag rises near the top-speed region.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Rolling acceleration from 200 to 300 km/h')
  .description('Scripted high-speed acceleration should taper into a realistic F1 envelope')
  .track('baku')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(940, 0),
      speed: 200,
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
  .duration(12)
  .seed(791)
  .assertions([
    assert.assert('200-300 km/h acceleration time is F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 200, 300, {
        time: [4.5, 9.0],
      })
    ),
    assert.assert('200-300 km/h average acceleration is plausible', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 200, 300, {
        averageG: [0.3, 0.7],
      })
    ),
    assert.assert('Peak acceleration remains plausible', ({ telemetry }) => {
      const peakAccel = assert.maxLongitudinalG(telemetry, DRIVER, {
        mode: 'acceleration',
        windowSeconds: 0.3,
      });
      return assert.metricInRange(`${DRIVER} peak accel G`, peakAccel, 0.3, 1.4);
    }),
    assert.assert('Race-trim top speed remains plausible', ({ cars, telemetry }) => {
      const telemetryMax = Math.max(
        0,
        ...assert.driverTelemetry(telemetry, DRIVER).map(sample => sample.speed)
      );
      const car = cars.find(entry => entry.driverCode === DRIVER);
      const maxSpeed = Math.max(telemetryMax, car?.maxSpeed || 0);
      return assert.metricInRange(`${DRIVER} max speed`, maxSpeed, 300, 365, 1);
    }),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
