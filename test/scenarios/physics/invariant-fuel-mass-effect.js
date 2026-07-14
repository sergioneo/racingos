/**
 * Fuel mass effect validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const LOW = 'LOW';
const HIGH = 'HIG';

export default scenario('Fuel mass affects acceleration and braking')
  .description('Low fuel should accelerate better and high fuel should take longer to slow')
  .track('baku')
  .cars([
    {
      code: LOW,
      name: 'Low Fuel',
      team: 'Physics Lab',
      position: pos.waypoint(940, -2),
      speed: 120,
      fuel: 5,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 1, brake: 0, steer: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: HIGH,
      name: 'High Fuel',
      team: 'Physics Lab',
      position: pos.waypoint(940, 2),
      speed: 120,
      fuel: 100,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 1, brake: 0, steer: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(5)
  .seed(815)
  .assertions([
    assert.assert('Low fuel gains more speed over 3s than high fuel', ({ telemetry }) => {
      const lowGain = -assert.speedDropBetween(telemetry, LOW, 0, 3.0);
      const highGain = -assert.speedDropBetween(telemetry, HIGH, 0, 3.0);
      console.log(`\n  speed gain: lowFuel=${lowGain.toFixed(1)} highFuel=${highGain.toFixed(1)}`);
      return lowGain > highGain + 2;
    }),
  ]);
