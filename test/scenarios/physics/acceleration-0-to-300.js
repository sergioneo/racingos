/**
 * Standing-start acceleration validation to 300 km/h.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Standing acceleration from 0 to 300 km/h')
  .description('Full launch to high speed should taper into the F1 race envelope')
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
  .duration(14)
  .seed(794)
  .assertions([
    assert.assert('0-300 km/h launch time is F1-like', ({ telemetry }) =>
      assert.speedIntervalInRange(telemetry, DRIVER, 0, 300, {
        time: [9.0, 13.0],
        averageG: [0.65, 0.95],
      })
    ),
    assert.assert('Top speed stays inside race-trim envelope', ({ telemetry }) =>
      assert.metricInRange(`${DRIVER} max speed`, assert.maxSpeed(telemetry, DRIVER), 300, 365, 1)
    ),
    assert.assert('No wall hits during test', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
