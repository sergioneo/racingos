/**
 * Aero speed-dependency validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const SLOW = 'SLO';
const FAST = 'FST';

export default scenario('Aero grip increases with speed')
  .description('Same steering input should generate more lateral capacity at higher aero speed, within plausible limits')
  .track('baku')
  .cars([
    {
      code: SLOW,
      name: 'Slow Aero',
      team: 'Physics Lab',
      position: pos.waypoint(940, -2),
      speed: 120,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0.2, brake: 0, steer: 0.06 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: FAST,
      name: 'Fast Aero',
      team: 'Physics Lab',
      position: pos.waypoint(940, 2),
      speed: 220,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0.2, brake: 0, steer: 0.06 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(2.5)
  .seed(814)
  .assertions([
    assert.assert('Higher-speed steering creates more lateral G than lower-speed steering', ({ telemetry }) => {
      const slowLatG = assert.maxLateralG(telemetry, SLOW, { minSpeedKmh: 80 });
      const fastLatG = assert.maxLateralG(telemetry, FAST, { minSpeedKmh: 120 });
      console.log(`\n  lateral G: slow=${slowLatG.toFixed(2)} fast=${fastLatG.toFixed(2)}`);
      return fastLatG > slowLatG * 1.15;
    }),
    assert.assert('High-speed lateral response remains below 6.5g', ({ telemetry }) => {
      const fastLatG = assert.maxLateralG(telemetry, FAST, { minSpeedKmh: 120 });
      return assert.metricInRange(`${FAST} peak lateral G`, fastLatG, 0.5, 6.5);
    }),
  ]);
