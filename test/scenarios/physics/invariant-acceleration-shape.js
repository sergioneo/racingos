/**
 * Acceleration curve shape validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Acceleration decreases as speed rises')
  .description('Full-throttle acceleration should taper from traction/power limits into aerodynamic drag')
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
  .seed(811)
  .assertions([
    assert.assert('Average acceleration tapers: 0-100 > 100-200 > 200-300', ({ telemetry }) => {
      const a = assert.speedIntervalMetrics(telemetry, DRIVER, 0, 100);
      const b = assert.speedIntervalMetrics(telemetry, DRIVER, 100, 200);
      const c = assert.speedIntervalMetrics(telemetry, DRIVER, 200, 300);
      if (!a || !b || !c) return false;
      console.log(`\n  avg G: 0-100=${a.averageG.toFixed(2)} 100-200=${b.averageG.toFixed(2)} 200-300=${c.averageG.toFixed(2)}`);
      return a.averageG > b.averageG && b.averageG > c.averageG;
    }),
    assert.assert('Near-top-speed acceleration is less than 0.45g', ({ telemetry }) => {
      const m = assert.speedIntervalMetrics(telemetry, DRIVER, 250, 330);
      return !!m && assert.metricInRange(`${DRIVER} 250-330 avg G`, m.averageG, 0, 0.45);
    }),
  ]);
