/**
 * Miami slow-car pileup avoidance
 *
 * Reproduces telemetry-miami-1779603029290 near wp 943-947, where a slow
 * cluster around the final-sector wall area produced repeated contact and
 * local-yellow flapping.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const BLOCKER = 'BLK';
const APPROACHING = ['GCO', 'JCA', 'RQU'];

function maxCloseDuration(telemetry, aCode, bCode, threshold = 5.0) {
  let currentStart = null;
  let lastTime = null;
  let maxDuration = 0;

  for (const frame of telemetry) {
    const a = frame.cars.find(car => car.driver === aCode);
    const b = frame.cars.find(car => car.driver === bCode);
    if (!a || !b) continue;

    const close = Math.hypot(a.x - b.x, a.z - b.z) < threshold;
    if (close && currentStart === null) currentStart = frame.time;
    if (close) lastTime = frame.time;
    if (!close && currentStart !== null) {
      maxDuration = Math.max(maxDuration, lastTime - currentStart);
      currentStart = null;
      lastTime = null;
    }
  }

  if (currentStart !== null && lastTime !== null) {
    maxDuration = Math.max(maxDuration, lastTime - currentStart);
  }

  return maxDuration;
}

function hasAvoidanceIntent(aiStateHistory, code) {
  return aiStateHistory.some(frame => {
    const car = frame.cars.find(candidate => candidate.driverCode === code);
    if (!car || car.closestAheadDist === null || car.closestAheadDist > 30) return false;
    return Math.abs(car.targetLateralOffset || 0) > 0.75 || car.inputs?.brake > 0.15;
  });
}

export default scenario('Miami slow-car pileup avoidance')
  .description('Approaching cars should brake or route around a slow car near wp946 without parking into a pileup')
  .track('miami')
  .cars([
    {
      code: BLOCKER,
      name: 'Slow Blocker',
      team: 'Scenario Obstacle',
      position: pos.waypoint(946, 0),
      speed: 12,
      personality: {
        skillLevel: 0.65,
        aggressiveness: 0.1,
        brakingConfidence: 0.7,
        carPerformance: { targetSpeed: 0.12 },
      },
    },
    {
      code: 'GCO',
      name: 'Gabriel Costa',
      team: 'Atlas Motorsport',
      position: pos.waypoint(939, 0),
      speed: 85,
      personality: { skillLevel: 0.88, aggressiveness: 0.6, brakingConfidence: 0.85 },
    },
    {
      code: 'JCA',
      name: 'Jonas Cade',
      team: 'Forge Competition',
      position: pos.waypoint(936, 1.5),
      speed: 95,
      personality: { skillLevel: 0.86, aggressiveness: 0.7, brakingConfidence: 0.82 },
    },
    {
      code: 'RQU',
      name: 'Rafael Quinn',
      team: 'Vanguard Motors',
      position: pos.waypoint(933, -1.5),
      speed: 105,
      personality: { skillLevel: 0.88, aggressiveness: 0.68, brakingConfidence: 0.84 },
    },
  ])
  .duration(6.0)
  .seed(946029)
  .assertions([
    assert.assert(
      'Approaching cars detect and react to slow traffic',
      ({ aiStateHistory }) => APPROACHING.every(code => hasAvoidanceIntent(aiStateHistory, code))
    ),

    assert.assert(
      'No approaching car remains trapped within 5m of the blocker',
      ({ telemetry }) => APPROACHING.every(code =>
        maxCloseDuration(telemetry, code, BLOCKER, 5.0) < 1.5
      )
    ),

    assert.assert(
      'No pileup collision occurs around the slow car',
      ({ events }) => APPROACHING.every(code =>
        assert.noCollisions(events, code)
      )
    ),
  ]);
