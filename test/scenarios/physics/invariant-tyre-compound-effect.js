/**
 * Tyre compound ordering validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const SOFT = 'SOF';
const MEDIUM = 'MED';
const HARD = 'HRD';

export default scenario('Tyre compound affects acceleration')
  .description('Softer compounds should provide at least as much launch/low-speed acceleration as harder compounds')
  .track('baku')
  .cars([
    {
      code: SOFT,
      name: 'Soft Tyre',
      team: 'Physics Lab',
      position: pos.waypoint(940, -3),
      speed: 80,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 1, brake: 0, steer: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: MEDIUM,
      name: 'Medium Tyre',
      team: 'Physics Lab',
      position: pos.waypoint(940, 0),
      speed: 80,
      fuel: 30,
      tireCompound: 'MEDIUM',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 1, brake: 0, steer: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: HARD,
      name: 'Hard Tyre',
      team: 'Physics Lab',
      position: pos.waypoint(940, 3),
      speed: 80,
      fuel: 30,
      tireCompound: 'HARD',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 1, brake: 0, steer: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(4)
  .seed(816)
  .assertions([
    assert.assert('Soft > medium > hard speed gain over 2s by at least 0.5 km/h each', ({ telemetry }) => {
      const softGain = -assert.speedDropBetween(telemetry, SOFT, 0, 2.0);
      const mediumGain = -assert.speedDropBetween(telemetry, MEDIUM, 0, 2.0);
      const hardGain = -assert.speedDropBetween(telemetry, HARD, 0, 2.0);
      console.log(`\n  speed gain: soft=${softGain.toFixed(1)} medium=${mediumGain.toFixed(1)} hard=${hardGain.toFixed(1)}`);
      return softGain >= mediumGain + 0.5 && mediumGain >= hardGain + 0.5;
    }),
  ]);
