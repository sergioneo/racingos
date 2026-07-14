/**
 * Miami launch player rear avoidance
 *
 * Reproduces telemetry-miami-1779603029290 around t=10.9-11.6s, where the
 * player was slower off the line and LTO/JCA closed into the rear quarter.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const PLAYER = 'PLY';
const CHASERS = ['LTO', 'JCA'];

function playerCollisionCount(events) {
  return events.filter(event =>
    event.type === 'car_collision' &&
    (event.driver1 === PLAYER || event.driver2 === PLAYER)
  ).length;
}

function hasCloseFollowBrake(aiStateHistory, code) {
  return aiStateHistory.some(frame => {
    const car = frame.cars.find(candidate => candidate.driverCode === code);
    return car &&
      car.closestAheadDist !== null &&
      car.closestAheadDist < 6 &&
      car.inputs?.brake > 0.35;
  });
}

export default scenario('Miami launch player rear avoidance')
  .description('Launch traffic should back out when closing on a slower player car from telemetry')
  .track('miami')
  .cars([
    {
      code: PLAYER,
      name: 'Player Surrogate',
      team: 'Scenario Traffic',
      position: pos.coords(4.5, -126.9, 0.56),
      speed: 60,
      personality: {
        skillLevel: 0.82,
        aggressiveness: 0.2,
        brakingConfidence: 0.8,
        carPerformance: { targetSpeed: 0.28 },
      },
    },
    {
      code: 'LTO',
      name: 'Luca Torres',
      team: 'Zenith Motorsport',
      position: pos.coords(0.0, -127.9, 0.56),
      speed: 61,
      personality: { skillLevel: 0.9, aggressiveness: 0.65, brakingConfidence: 0.86 },
    },
    {
      code: 'JCA',
      name: 'Jonas Cade',
      team: 'Forge Competition',
      position: pos.coords(-4.0, -132.7, 0.56),
      speed: 71,
      personality: { skillLevel: 0.88, aggressiveness: 0.7, brakingConfidence: 0.84 },
    },
  ])
  .duration(2.0)
  .seed(1779603029)
  .assertions([
    assert.assert(
      'Chasers recognize and brake for the slower player car',
      ({ aiStateHistory }) => CHASERS.every(code => hasCloseFollowBrake(aiStateHistory, code))
    ),

    assert.assert(
      'No player rear-contact is recorded',
      ({ events }) => playerCollisionCount(events) === 0
    ),

    assert.assert(
      'All launch cars remain driveable',
      ({ results }) => [PLAYER, ...CHASERS].every(code => {
        const result = results.find(r => r.driver === code);
        return result && !result.dnf && (result.rescues || 0) === 0;
      })
    ),
  ]);
