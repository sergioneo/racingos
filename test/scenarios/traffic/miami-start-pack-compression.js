/**
 * Miami start pack compression
 *
 * Reproduces telemetry-miami-1779603029290 around t=10.9s where
 * clustered launch traffic near start/finish produced multi-car contact.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const CARS = ['PLY', 'LTO', 'JCA', 'GCO', 'OBR'];

function minPairDistance(telemetry) {
  let min = Infinity;
  for (const frame of telemetry) {
    const cars = frame.cars.filter(car => CARS.includes(car.driver));
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        min = Math.min(min, Math.hypot(cars[i].x - cars[j].x, cars[i].z - cars[j].z));
      }
    }
  }
  return min;
}

function collisionCount(events) {
  return events.filter(event =>
    event.type === 'car_collision' &&
    (CARS.includes(event.driver1) || CARS.includes(event.driver2))
  ).length;
}

export default scenario('Miami start pack compression')
  .description('Launch traffic should resolve a tight start-pack compression without contact')
  .track('miami')
  .cars([
    {
      code: 'PLY',
      name: 'Player Surrogate',
      team: 'Scenario Traffic',
      position: pos.coords(4.5, -126.9, 0.56),
      speed: 60,
      personality: { skillLevel: 0.82, aggressiveness: 0.25, brakingConfidence: 0.8 },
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
    {
      code: 'GCO',
      name: 'Gabriel Costa',
      team: 'Atlas Motorsport',
      position: pos.coords(22.1, -113.1, 0.56),
      speed: 53,
      personality: { skillLevel: 0.86, aggressiveness: 0.6, brakingConfidence: 0.82 },
    },
    {
      code: 'OBR',
      name: 'Oscar Brooks',
      team: 'Nova Racing',
      position: pos.coords(23.2, -115.8, 0.56),
      speed: 71,
      personality: { skillLevel: 0.9, aggressiveness: 0.62, brakingConfidence: 0.86 },
    },
  ])
  .duration(3.0)
  .seed(3029290)
  .assertions([
    assert.assert(
      'Scenario reaches tight launch traffic',
      ({ telemetry }) => minPairDistance(telemetry) < 5.0
    ),

    assert.assert(
      'No start-pack car collision is recorded',
      ({ events }) => collisionCount(events) === 0
    ),

    assert.assert(
      'All launch-pack cars remain driveable',
      ({ results }) => CARS.every(code => {
        const result = results.find(r => r.driver === code);
        return result && !result.dnf && (result.rescues || 0) === 0;
      })
    ),
  ]);
