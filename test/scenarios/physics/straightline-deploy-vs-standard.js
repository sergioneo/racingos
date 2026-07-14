/**
 * Straight-line deployment comparison.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DEPLOY = 'KNA';
const STANDARD = 'STD';

export default scenario('Straight-line deploy mode vs standard mode')
  .description('Low-drag/boost deployment should help top speed without exceeding race-trim limits')
  .track('baku')
  .cars([
    {
      code: DEPLOY,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(940, -2),
      speed: 250,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 1, brake: 0, overtake: true, boost: true },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: STANDARD,
      name: 'Standard Control',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(900, 2),
      speed: 250,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 1, brake: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(12)
  .seed(801)
  .assertions([
    assert.assert('Deploy car is faster than standard car', ({ telemetry }) => {
      const deployMax = assert.maxSpeed(telemetry, DEPLOY);
      const standardMax = assert.maxSpeed(telemetry, STANDARD);
      console.log(`\n  ${DEPLOY} max: ${deployMax.toFixed(1)} km/h, ${STANDARD} max: ${standardMax.toFixed(1)} km/h`);
      return deployMax >= standardMax + 8;
    }),
    assert.assert('Deploy top speed stays plausible', ({ telemetry }) =>
      assert.metricInRange(`${DEPLOY} max speed`, assert.maxSpeed(telemetry, DEPLOY), 330, 365, 1)
    ),
    assert.assert('Standard top speed stays plausible', ({ telemetry }) =>
      assert.metricInRange(`${STANDARD} max speed`, assert.maxSpeed(telemetry, STANDARD), 300, 350, 1)
    ),
    assert.assert('No collisions during comparison', ({ events }) =>
      assert.noCollisions(events, DEPLOY) && assert.noCollisions(events, STANDARD)
    ),
  ]);
