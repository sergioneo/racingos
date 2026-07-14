/**
 * Miami start-line stopped blocker
 *
 * Reproduces the graphics-mode case where the player stops on the racing line
 * near start/finish and nearby AIs park behind/alongside instead of routing
 * around the obstruction.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

function statesFor(history, driverCode) {
  return history
    .map(frame => frame.cars.find(car => car.driverCode === driverCode))
    .filter(Boolean);
}

function maxSpeedAfter(history, driverCode, minTime) {
  return Math.max(
    0,
    ...history
      .filter(frame => frame.time >= minTime)
      .map(frame => frame.cars.find(car => car.driverCode === driverCode)?.speed || 0)
  );
}

function movedLaterally(history, driverCode, minOffset) {
  return statesFor(history, driverCode).some(car =>
    Math.abs(car.lateralOffset || 0) >= minOffset ||
    Math.abs(car.targetLateralOffset || 0) >= minOffset
  );
}

export default scenario('Miami stopped car avoidance near start')
  .description('AIs should route around a stopped car instead of parking behind it at start/finish')
  .track('miami')
  .cars([
    {
      code: 'BLK',
      name: 'Stopped Blocker',
      team: 'Scenario Obstacle',
      position: pos.waypoint(2, 0),
      speed: 0,
      static: true,
    },
    {
      code: 'MCO',
      name: 'Marco Conti',
      team: 'Scuderia Aurora',
      position: pos.waypoint(1075, 0),
      speed: 0,
      personality: {
        aggressiveness: 0.8,
        skillLevel: 0.9,
      },
    },
    {
      code: 'LTO',
      name: 'Luca Torres',
      team: 'Zenith Motorsport',
      position: pos.waypoint(1, 4.2),
      speed: 0,
      personality: {
        aggressiveness: 0.8,
        skillLevel: 0.9,
      },
    },
  ])
  .duration(4.0)
  .seed(444)
  .assertions([
    assert.assert(
      'Both AIs detect the stopped blocker nearby',
      ({ aiStateHistory }) => {
        const initialFrames = aiStateHistory.filter(frame => frame.time <= 1.0);
        return ['MCO', 'LTO'].every(code =>
          initialFrames.some(frame => {
            const car = frame.cars.find(c => c.driverCode === code);
            return car && car.closestAheadDist !== null && car.closestAheadDist < 20;
          })
        );
      }
    ),

    assert.assert(
      'AIs request lateral avoidance around the stopped car',
      ({ aiStateHistory }) =>
        movedLaterally(aiStateHistory, 'MCO', 0.5) &&
        movedLaterally(aiStateHistory, 'LTO', 0.5)
    ),

    assert.assert(
      'The car already offset alongside does not remain parked by the blocker',
      ({ aiStateHistory }) => maxSpeedAfter(aiStateHistory, 'LTO', 2.0) > 25
    ),

    assert.assert(
      'The following car does not remain parked by the blocker',
      ({ aiStateHistory }) => maxSpeedAfter(aiStateHistory, 'MCO', 2.0) > 25
    ),

    assert.assert(
      'No collision with the stopped blocker',
      ({ events }) => assert.noCollisions(events, 'MCO') && assert.noCollisions(events, 'LTO')
    ),
  ]);
