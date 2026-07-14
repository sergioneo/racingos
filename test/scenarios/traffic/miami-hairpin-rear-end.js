/**
 * Miami final hairpin rear-end avoidance
 *
 * Reproduces the case where a chasing car arrives at the end of the long
 * straight over 300 km/h and must react when a slower car brakes ahead.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const LEADER = 'LVO';
const CHASER = 'AME';

function findCar(cars, driverCode) {
  return cars.find(c => c.driver === driverCode);
}

function findState(state, driverCode) {
  return state.cars.find(c => c.driverCode === driverCode);
}

export default scenario('Miami hairpin rear-end avoidance')
  .description('Chaser should slow below its own racing-line target when a slower car brakes for the final hairpin')
  .track('miami')
  .cars([
    {
      code: LEADER,
      name: 'Luca Voss',
      team: 'Titan Dynamics',
      position: pos.waypoint(902, 0),
      speed: 320,
      personality: {
        skillLevel: 0.9,
        brakingConfidence: 0.95,
        aggressiveness: 0.35,
        carPerformance: {
          targetSpeed: 0.72,
        },
      },
    },
    {
      code: CHASER,
      name: 'Alex Mercer',
      team: 'Nova Racing',
      position: pos.waypoint(897, 0),
      speed: 325,
      personality: {
        skillLevel: 0.95,
        brakingConfidence: 0.95,
        aggressiveness: 0.55,
      },
    },
  ])
  .duration(8.0)
  .seed(1818)
  .assertions([
    assert.assert(
      'Both cars begin the approach over 300 km/h',
      ({ results }) => {
        const leader = results.find(r => r.driver === LEADER);
        const chaser = results.find(r => r.driver === CHASER);
        return leader && chaser &&
          leader.maxSpeed > 300 &&
          chaser.maxSpeed > 300;
      }
    ),

    assert.assert(
      'Leader has an intentionally lower speed target than the chaser',
      ({ telemetry }) => telemetry.some(sample => {
        const leader = findCar(sample.cars, LEADER);
        const chaser = findCar(sample.cars, CHASER);
        return leader && chaser &&
          leader.speed > 250 &&
          chaser.speed > 250 &&
          leader.targetSpeedKmh + 40 < chaser.targetSpeedKmh;
      })
    ),

    assert.assert(
      'Chaser gets close enough to require rear-end avoidance',
      ({ aiStateHistory }) => aiStateHistory.some(state => {
        const chaser = findState(state, CHASER);
        return chaser && chaser.closestAheadDist < 30;
      })
    ),

    assert.assert(
      'Chaser cuts target below racing-line target while following slower car',
      ({ telemetry, aiStateHistory }) => telemetry.some(sample => {
        const closeState = aiStateHistory.find(state =>
          Math.abs(state.time - sample.time) < 0.12 &&
          (findState(state, CHASER)?.closestAheadDist ?? Infinity) < 30
        );
        if (!closeState) return false;

        const chaser = findCar(sample.cars, CHASER);
        if (!chaser) return false;

        return chaser.lineTargetSpeedKmh - chaser.targetSpeedKmh > 45;
      })
    ),

    assert.assert(
      'Chaser avoids rear-ending the leader',
      ({ results }) => {
        const leader = results.find(r => r.driver === LEADER);
        const chaser = results.find(r => r.driver === CHASER);
        return leader && chaser &&
          (leader.carCollisions || 0) === 0 &&
          (chaser.carCollisions || 0) === 0;
      }
    ),

    assert.assert(
      'Both cars remain driveable after the braking-zone interaction',
      ({ results }) => {
        const leader = results.find(r => r.driver === LEADER);
        const chaser = results.find(r => r.driver === CHASER);
        return leader && chaser &&
          !leader.dnf &&
          !chaser.dnf &&
          (leader.rescues || 0) === 0 &&
          (chaser.rescues || 0) === 0;
      }
    ),
  ]);
