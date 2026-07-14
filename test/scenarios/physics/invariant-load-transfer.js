/**
 * Load-transfer sign validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const ACCEL = 'ACC';
const BRAKE = 'BRK';

export default scenario('Longitudinal load transfer signs')
  .description('Acceleration should load the rear axle; braking should load the front axle')
  .track('baku')
  .cars([
    {
      code: ACCEL,
      name: 'Acceleration Load Transfer',
      team: 'Physics Lab',
      position: pos.waypoint(940, -2),
      speed: 100,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 1, brake: 0, steer: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: BRAKE,
      name: 'Braking Load Transfer',
      team: 'Physics Lab',
      position: pos.waypoint(940, 2),
      speed: 200,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 0.8, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(2)
  .seed(813)
  .assertions([
    assert.assert('Acceleration increases rear load relative to static rear load', ({ telemetry }) => {
      const sample = assert.sampleAtTime(telemetry, ACCEL, 0.5);
      if (!sample) return false;
      console.log(`\n  accel rear=${sample.rearNormalLoad?.toFixed(0)} staticRear=${sample.staticRearLoad?.toFixed(0)} front=${sample.frontNormalLoad?.toFixed(0)} staticFront=${sample.staticFrontLoad?.toFixed(0)}`);
      return sample.longitudinalLoadTransfer > 0 && sample.rearNormalLoad > sample.staticRearLoad;
    }),
    assert.assert('Braking increases front load relative to static front load', ({ telemetry }) => {
      const sample = assert.sampleAtTime(telemetry, BRAKE, 0.5);
      if (!sample) return false;
      console.log(`\n  brake front=${sample.frontNormalLoad?.toFixed(0)} staticFront=${sample.staticFrontLoad?.toFixed(0)} rear=${sample.rearNormalLoad?.toFixed(0)} staticRear=${sample.staticRearLoad?.toFixed(0)}`);
      return sample.longitudinalLoadTransfer < 0 && sample.frontNormalLoad > sample.staticFrontLoad;
    }),
  ]);
