/**
 * Off-line surface acceleration validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const TRACK = 'TRK';
const OFF = 'OFF';

export default scenario('Off-line surface acceleration loss')
  .description('Cars off the racing surface should accelerate much worse than cars on asphalt')
  .track('baku')
  .cars([
    {
      code: TRACK,
      name: 'Track Surface',
      team: 'Physics Lab',
      position: pos.waypoint(940, 0),
      speed: 80,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 1, brake: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: OFF,
      name: 'Off Surface',
      team: 'Physics Lab',
      position: pos.waypoint(900, 20),
      speed: 80,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: { throttle: 1, brake: 0, overtake: false, boost: false },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(4)
  .seed(809)
  .assertions([
    assert.assert('Off-line car has reduced acceleration', ({ telemetry }) => {
      const trackGain = -assert.speedDropBetween(telemetry, TRACK, 0, 2.0);
      const offGain = -assert.speedDropBetween(telemetry, OFF, 0, 2.0);
      console.log(`\n  ${TRACK} speed gain: ${trackGain.toFixed(1)} km/h, ${OFF}: ${offGain.toFixed(1)} km/h`);
      return offGain <= trackGain * 0.7;
    }),
    assert.assert('Off-line car detects non-asphalt or wheels off', ({ telemetry }) => {
      const rows = assert.driverTelemetry(telemetry, OFF);
      return rows.some(row => row.centerOnTrack === false || row.wheelsOffCount >= 2 || row.surface !== 'asphalt');
    }),
    assert.assert('Track car remains on asphalt', ({ telemetry }) => {
      const rows = assert.driverTelemetry(telemetry, TRACK);
      return rows.some(row => row.centerOnTrack === true && row.surface === 'asphalt');
    }),
  ]);
