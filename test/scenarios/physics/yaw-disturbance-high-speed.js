/**
 * High-speed yaw disturbance validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('High-speed yaw disturbance')
  .description('A high-speed yaw offset should be severe but bounded by plausible spin dynamics')
  .track('baku')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(940, 0),
      speed: 220,
      angleOffset: 15 * Math.PI / 180,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 0, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(4)
  .seed(808)
  .assertions([
    assert.assert('High-speed yaw disturbance costs speed', ({ telemetry }) => {
      const speedDrop = assert.speedDropBetween(telemetry, DRIVER, 0, 2.0);
      return assert.metricInRange(`${DRIVER} speed drop after 2s`, speedDrop, 25, 180, 1);
    }),
    assert.assert('High-speed yaw response is not numerically explosive', ({ aiStateHistory }) => {
      const headingChange = Math.abs(assert.headingChangeDegrees(aiStateHistory, DRIVER));
      return assert.metricInRange(`${DRIVER} heading change`, headingChange, 5, 240, 1);
    }),
    assert.assert('High-speed yaw lateral spike stays plausible', ({ telemetry }) => {
      const peakLatG = assert.maxLateralG(telemetry, DRIVER, { minSpeedKmh: 80 });
      return assert.metricInRange(`${DRIVER} peak lateral G`, peakLatG, 0.5, 8.0);
    }),
  ]);
