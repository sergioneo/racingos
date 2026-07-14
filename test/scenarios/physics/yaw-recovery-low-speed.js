/**
 * Low-speed yaw recovery validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'KNA';

export default scenario('Low-speed yaw disturbance recovery')
  .description('A small low-speed yaw offset should be recoverable without an immediate spin or stop')
  .track('baku')
  .cars([
    {
      code: DRIVER,
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(940, 0),
      speed: 80,
      angleOffset: 10 * Math.PI / 180,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 0.45, brake: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(5)
  .seed(807)
  .assertions([
    assert.assert('Low-speed yaw disturbance does not kill speed', ({ telemetry }) => {
      const minSpeed = assert.minSpeedAfter(telemetry, DRIVER, 2.0);
      return assert.metricInRange(`${DRIVER} min speed after 2s`, minSpeed, 45, 150, 1);
    }),
    assert.assert('Low-speed yaw disturbance does not spin fully around', ({ aiStateHistory }) => {
      const headingChange = Math.abs(assert.headingChangeDegrees(aiStateHistory, DRIVER));
      return assert.metricInRange(`${DRIVER} heading change`, headingChange, 0, 120, 1);
    }),
    assert.assert('Car remains on track during low-speed recovery', ({ cars, events, results }) =>
      assert.onTrack(cars, DRIVER) &&
      assert.noCollisions(events, DRIVER) &&
      assert.wallHitsBelow(results, DRIVER, 0)
    ),
  ]);
