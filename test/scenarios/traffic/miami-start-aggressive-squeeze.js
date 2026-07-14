/**
 * Miami start/T1 aggressive squeeze repro
 *
 * Captures telemetry-miami-1779391233062 around t=9.25s where LHA closes
 * aggressively on a slower player car while another AI is nearby on the other
 * side. The expected behavior is to preserve motion but cut speed enough to
 * avoid driving into the slow car.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const SLOW = 'PLY';
const MID = 'MSI';
const CHASER = 'LHA';

function pairSamples(telemetry, aCode, bCode) {
  const samples = [];
  for (const frame of telemetry) {
    const a = frame.cars.find(car => car.driver === aCode);
    const b = frame.cars.find(car => car.driver === bCode);
    if (!a || !b) continue;
    samples.push({
      time: frame.time,
      a,
      b,
      dist: Math.hypot(a.x - b.x, a.z - b.z),
      relSpeed: a.speed - b.speed,
    });
  }
  return samples;
}

export default scenario('Miami start aggressive squeeze')
  .description('Chaser should back out when a slow car is just ahead/diagonal in start/T1 traffic')
  .track('miami')
  .cars([
    {
      code: SLOW,
      name: 'Player Surrogate',
      team: 'Scenario Traffic',
      position: pos.coords(35.0, -107.9, 0.409),
      speed: 73,
      personality: {
        skillLevel: 0.8,
        aggressiveness: 0.1,
        brakingConfidence: 0.75,
        carPerformance: {
          targetSpeed: 0.35,
        },
      },
    },
    {
      code: MID,
      name: 'Mateo Silva',
      team: 'Scuderia Aurora',
      position: pos.coords(27.2, -110.1, 0.457),
      speed: 59,
      personality: {
        skillLevel: 0.9,
        aggressiveness: 0.7,
        brakingConfidence: 0.85,
      },
    },
    {
      code: CHASER,
      name: 'Liam Hart',
      team: 'Vector GP',
      position: pos.coords(31.6, -111.3, 0.487),
      speed: 79,
      personality: {
        skillLevel: 0.9,
        aggressiveness: 0.85,
        brakingConfidence: 0.85,
      },
    },
  ])
  .duration(2.0)
  .seed(939123)
  .assertions([
    assert.assert(
      'Scenario reaches the close-traffic condition from the trace',
      ({ telemetry }) => {
        const pairs = pairSamples(telemetry, CHASER, SLOW);
        return pairs.some(sample =>
          sample.dist < 5.0 &&
          sample.a.speed > 45 &&
          sample.b.speed > 30
        );
      }
    ),

    assert.assert(
      'Chaser cuts target speed when within 5m of the slow car',
      ({ telemetry }) => {
        const close = pairSamples(telemetry, CHASER, SLOW)
          .filter(sample => sample.dist < 5.0 && sample.a.speed > 35);
        return close.some(sample =>
          sample.a.targetSpeedKmh < 120 ||
          sample.a.lineTargetSpeedKmh - sample.a.targetSpeedKmh > 150
        );
      }
    ),

    assert.assert(
      'Chaser keeps a committed avoidance side while close',
      ({ aiStateHistory }) => {
        const closeStates = aiStateHistory
          .map(frame => frame.cars.find(car => car.driverCode === CHASER))
          .filter(car =>
            car &&
            car.speed > 45 &&
            car.closestAheadDist !== null &&
            car.closestAheadDist < 7
          );

        const hasLeftCommit = closeStates.some(car => car.targetLateralOffset < -0.75);
        const hasRightCommit = closeStates.some(car => car.targetLateralOffset > 0.75);
        return closeStates.length > 0 && !(hasLeftCommit && hasRightCommit);
      }
    ),

    assert.assert(
      'No collision with the slow car',
      ({ events }) => assert.noCollisions(events, CHASER) && assert.noCollisions(events, SLOW)
    ),

    assert.assert(
      'All cars remain driveable',
      ({ results }) => [SLOW, MID, CHASER].every(code => {
        const result = results.find(r => r.driver === code);
        return result && !result.dnf && (result.rescues || 0) === 0;
      })
    ),
  ]);
