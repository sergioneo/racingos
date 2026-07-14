/**
 * Standing-start acceleration validation to 200 km/h.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Standing acceleration from 0 to 200 km/h')
  .description('Launch plus mid-speed acceleration should match the current F1 envelope')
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
  .duration(8)
  .seed(793)
  .assertions([
    assert.assert('0-200 km/h launch time is F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 0, 200, {
        time: [4.3, 5.8],
        averageG: [0.95, 1.35],
      })
    ),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
