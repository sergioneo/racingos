/**
 * Lateral-G validation through a fast Monza segment.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Fast-corner lateral G at Monza')
  .description('A fast-track segment should generate multi-G lateral load without impossible sustained peaks')
  .track('monza')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(500, 0),
      speed: 220,
      fuel: 30,
      tireCompound: 'SOFT',
      personality: {
        aggressiveness: 0.6,
        skillLevel: 0.98,
        consistency: 0.98,
      },
    },
  ])
  .duration(18)
  .seed(802)
  .assertions([
    assert.assert('Peak lateral G is in a plausible F1 range', ({ telemetry }) => {
      const peakLatG = assert.maxLateralG(telemetry, DRIVER, { minSpeedKmh: 160 });
      return assert.metricInRange(`${DRIVER} peak lateral G`, peakLatG, 2.0, 5.8);
    }),
    assert.assert('Car remains controlled through fast segment', ({ cars, events, results }) =>
      assert.onTrack(cars, DRIVER) &&
      assert.noCollisions(events, DRIVER) &&
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
