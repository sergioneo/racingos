/**
 * Rolling acceleration validation from 80 to 160 km/h.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Rolling acceleration from 80 to 160 km/h')
  .description('Low-to-mid speed pull should be quick but not traction-control perfect')
  .track('baku')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(940, 0),
      speed: 80,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 1, brake: 0, overtake: true, boost: true },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(5)
  .seed(795)
  .assertions([
    assert.assert('80-160 km/h acceleration time is F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 80, 160, {
        time: [1.5, 2.5],
        averageG: [0.9, 1.55],
      })
    ),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
