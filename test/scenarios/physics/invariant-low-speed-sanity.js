/**
 * Low-speed sanity validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const STEER = 'STR';
const BRAKE = 'BRK';
const COAST = 'CST';

export default scenario('Low-speed physics sanity')
  .description('Walking-speed steering/braking/coasting should remain smooth and non-explosive')
  .track('baku')
  .cars([
    {
      code: STEER,
      name: 'Low Speed Steer',
      team: 'Physics Lab',
      position: pos.waypoint(940, -3),
      speed: 5,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0.2, brake: 0, steer: 1.0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: BRAKE,
      name: 'Low Speed Brake',
      team: 'Physics Lab',
      position: pos.waypoint(940, 0),
      speed: 20,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 1, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: COAST,
      name: 'Coast',
      team: 'Physics Lab',
      position: pos.waypoint(940, 3),
      speed: 80,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 0, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(3)
  .seed(817)
  .assertions([
    assert.assert('Steering at 5 km/h does not create more than 0.5g lateral', ({ telemetry }) => {
      const peakLatG = assert.maxLateralG(telemetry, STEER, { minSpeedKmh: 0 });
      return assert.metricInRange(`${STEER} peak lateral G`, peakLatG, 0, 0.5);
    }),
    assert.assert('Braking from 20 km/h does not reverse-launch the car', ({ telemetry }) => {
      const end = assert.sampleAtTime(telemetry, BRAKE, 3.0);
      return !!end && assert.metricInRange(`${BRAKE} end speed`, end.speed, 0, 10, 1);
    }),
    assert.assert('Coasting from 80 km/h decelerates smoothly', ({ telemetry }) => {
      const speedDrop = assert.speedDropBetween(telemetry, COAST, 0, 3.0);
      return assert.metricInRange(`${COAST} speed drop after 3s`, speedDrop, 1, 30, 1);
    }),
  ]);
