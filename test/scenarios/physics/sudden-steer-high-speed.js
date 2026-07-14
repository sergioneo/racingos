/**
 * Sudden steering input validation on a straight.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Sudden steering input at high speed')
  .description('A sharp steering step on a straight should unsettle the car without behaving like arcade steering')
  .track('baku')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(940, 0),
      speed: 280,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: ({ time }) => ({
        throttle: time < 0.4 ? 1 : 0,
        brake: 0,
        steer: time < 0.6 ? 0 : 0.85,
        overtake: false,
        boost: false,
      }),
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(4)
  .seed(805)
  .assertions([
    assert.assert('Sudden steer produces lateral load', ({ telemetry }) => {
      const peakLatG = assert.maxLateralG(telemetry, DRIVER, { minSpeedKmh: 120 });
      return assert.metricInRange(`${DRIVER} peak lateral G`, peakLatG, 1.0, 6.5);
    }),
    assert.assert('Sudden steer costs meaningful speed', ({ telemetry }) => {
      const minSpeed = assert.minSpeedAfter(telemetry, DRIVER, 2.0);
      return assert.metricInRange(`${DRIVER} min speed after 2s`, minSpeed, 60, 260, 1);
    }),
    assert.assert('Car does not instantly stop from steering alone', ({ telemetry }) => {
      const minSpeed = assert.minSpeedAfter(telemetry, DRIVER, 1.0);
      return assert.metricInRange(`${DRIVER} min speed after 1s`, minSpeed, 120, 290, 1);
    }),
    assert.assert('Sudden steer does not rotate more than 90 degrees in 2s', ({ aiStateHistory }) => {
      const headingChange = Math.abs(assert.headingChangeDegrees(aiStateHistory, DRIVER));
      return assert.metricInRange(`${DRIVER} heading change`, headingChange, 0, 90, 1);
    }),
    assert.assert('Sudden steer body slip stays below 20 degrees after 1s', ({ telemetry }) => {
      const maxSlip = assert.maxAbsField(telemetry, DRIVER, 'headingDelta', { afterSeconds: 1.0 }) * 180 / Math.PI;
      return assert.metricInRange(`${DRIVER} max heading delta`, maxSlip, 0, 20, 1);
    }),
    assert.assert('No wall hit during initial response window', ({ results }) =>
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
