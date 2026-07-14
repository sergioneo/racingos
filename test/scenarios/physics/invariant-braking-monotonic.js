/**
 * Braking distance monotonicity validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const B200 = 'B20';
const B250 = 'B25';
const B300 = 'B30';

export default scenario('Braking distance increases with entry speed')
  .description('Identical full-brake inputs should require more distance from higher initial speeds')
  .track('monza')
  .cars([
    {
      code: B200,
      name: 'Brake 200',
      team: 'Physics Lab',
      position: pos.waypoint(300, -3),
      speed: 200,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 1, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: B250,
      name: 'Brake 250',
      team: 'Physics Lab',
      position: pos.waypoint(300, 0),
      speed: 250,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 1, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: B300,
      name: 'Brake 300',
      team: 'Physics Lab',
      position: pos.waypoint(300, 3),
      speed: 300,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 1, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(5)
  .seed(812)
  .assertions([
    assert.assert('Braking distance is monotonic: 300-80 > 250-80 > 200-80', ({ telemetry }) => {
      const d200 = assert.speedIntervalMetrics(telemetry, B200, 200, 80)?.distance;
      const d250 = assert.speedIntervalMetrics(telemetry, B250, 250, 80)?.distance;
      const d300 = assert.speedIntervalMetrics(telemetry, B300, 300, 80)?.distance;
      if (![d200, d250, d300].every(Number.isFinite)) return false;
      console.log(`\n  distances: 200-80=${d200.toFixed(1)}m 250-80=${d250.toFixed(1)}m 300-80=${d300.toFixed(1)}m`);
      return d300 > d250 && d250 > d200;
    }),
  ]);
