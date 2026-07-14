/**
 * Off-line surface braking validation.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const TRACK = 'TRK';
const OFF = 'OFF';

export default scenario('Off-line surface braking loss')
  .description('Cars off the racing surface should not brake as effectively as cars on asphalt')
  .track('baku')
  .cars([
    {
      code: TRACK,
      name: 'Track Surface',
      team: 'Physics Lab',
      position: pos.waypoint(940, 0),
      speed: 180,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 0.7, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
    {
      code: OFF,
      name: 'Off Surface',
      team: 'Physics Lab',
      position: pos.waypoint(900, 20),
      speed: 180,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputMode: 'replace',
      scriptedInputs: { throttle: 0, brake: 0.7, steer: 0 },
      personality: { skillLevel: 1.0, consistency: 1.0 },
    },
  ])
  .duration(4)
  .seed(810)
  .assertions([
    assert.assert('Off-line car brakes less effectively than asphalt car', ({ telemetry }) => {
      const trackDrop = assert.speedDropBetween(telemetry, TRACK, 0, 1.5);
      const offDrop = assert.speedDropBetween(telemetry, OFF, 0, 1.5);
      console.log(`\n  ${TRACK} speed drop: ${trackDrop.toFixed(1)} km/h, ${OFF}: ${offDrop.toFixed(1)} km/h`);
      return offDrop <= trackDrop * 0.85;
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
