// test/scenarios/speed/baku-long-straight.js | Description: Scenario test for maximum speed on Baku's main straight. | Position: test/scenarios/speed
import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'VER';

function driver(cars) {
  return cars.find(car => car.driverCode === DRIVER);
}

export default scenario('Maximum speed - Baku long straight')
  .description('AI should reach high speed on Baku main straight without wall contact')
  .track('baku')
  .cars([
    {
      code: DRIVER,
      name: 'Max Verstappen',
      team: 'Nova Racing',
      position: pos.waypoint(940, 0),
      speed: 250,
      fuel: 30,
      personality: { aggressiveness: 0.5, skillLevel: 0.95, consistency: 0.95 },
    },
  ])
  .duration(16)
  .seed(456)
  .assertions([
    assert.assert('Reaches Baku long-straight speed', ({ cars }) => {
      const car = driver(cars);
      if (!car) return false;
      console.log(`
  Max speed achieved: ${(car.maxSpeed || 0).toFixed(1)} km/h`);
      return car.maxSpeed >= 330 && car.maxSpeed <= 360;
    }),
    assert.assert('Stays on track through high-speed section', ({ cars, events }) => (
      driver(cars) ? assert.onTrack(cars, DRIVER) && assert.noCollisions(events, DRIVER) : false
    )),
  ]);
