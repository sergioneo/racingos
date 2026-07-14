/**
 * Near-top-speed rolling acceleration validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Rolling acceleration from 250 to 330 km/h')
  .description('Near-top-speed acceleration should be strongly drag-limited')
  .track('baku')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(940, 0),
      speed: 250,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 1, brake: 0, overtake: true, boost: true },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(14)
  .seed(796)
  .assertions([
    assert.assert('250-330 km/h acceleration time is F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 250, 330, {
        time: [5.8, 14.0],
        averageG: [0.16, 0.4],
      })
    ),
    assert.assert('Top speed stays inside race-trim envelope', ({ telemetry }) =>
      assert.metricInRange(`${DRIVER} max speed`, assert.maxSpeed(telemetry, DRIVER), 330, 365, 1)
    ),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
