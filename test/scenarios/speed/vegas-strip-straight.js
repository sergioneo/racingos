// test/scenarios/speed/vegas-strip-straight.js | Description: Scenario test for maximum speed on the Vegas Strip straight. | Position: test/scenarios/speed
import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'LEC';

function driver(cars) {
  return cars.find(car => car.driverCode === DRIVER);
}

export default scenario('Maximum speed - Vegas Strip straight')
  .description('AI should reach high speed on the Vegas Strip straight')
  .track('vegas')
  .cars([
    {
      code: DRIVER,
      name: 'Charles Leclerc',
      team: 'Scuderia Aurora',
      position: pos.waypoint(800, 0),
      speed: 250,
      fuel: 30,
      personality: { aggressiveness: 0.5, skillLevel: 0.95, consistency: 0.95 },
    },
  ])
  .duration(16)
  .seed(789)
  .assertions([
    assert.assert('Achieves Vegas Strip speed', ({ cars }) => {
      const car = driver(cars);
      if (!car) return false;
      console.log(`
  Max speed achieved: ${(car.maxSpeed || 0).toFixed(1)} km/h`);
      return car.maxSpeed >= 325 && car.maxSpeed <= 360;
    }),
    assert.assert('Maintains stability at high speed', ({ cars, events }) => (
      driver(cars) ? assert.onTrack(cars, DRIVER) && assert.noCollisions(events, DRIVER) : false
    )),
  ]);
