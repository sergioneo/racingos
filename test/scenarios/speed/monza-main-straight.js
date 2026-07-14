// test/scenarios/speed/monza-main-straight.js | Description: Scenario test for maximum speed on Monza's main straight. | Position: test/scenarios/speed
import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVER = 'HAM';

function getDriver(cars) {
  return cars.find(car => car.driverCode === DRIVER);
}

function getMaxSpeedSample(telemetry) {
  let maxSample = null;
  for (const frame of telemetry || []) {
    for (const car of frame.cars || []) {
      if (car.driver !== DRIVER) continue;
      if (!maxSample || car.speed > maxSample.speed) {
        maxSample = { ...car, time: frame.time };
      }
    }
  }
  return maxSample;
}

export default scenario('Maximum speed - Monza main straight')
  .description('AI should use low-drag aero and ERS to reach realistic Monza main-straight speed')
  .track('monza')
  .cars([
    {
      code: DRIVER,
      name: 'Lewis Hamilton',
      team: 'Titan Dynamics',
      // Parabolica exit/run onto the main straight. Starting later hides
      // acceleration and aero/ERS deployment regressions.
      position: pos.waypoint(500, 0),
      speed: 150,
      fuel: 30,
      personality: {
        aggressiveness: 0.5,
        skillLevel: 0.95,
        consistency: 0.95,
      },
    },
  ])
  .duration(18)
  .seed(123)
  .assertions([
    assert.assert('Reaches realistic Monza top speed', ({ cars, telemetry }) => {
      const car = getDriver(cars);
      if (!car) return false;
      const maxSample = getMaxSpeedSample(telemetry);
      const maxSpeed = Math.max(car.maxSpeed || 0, maxSample?.speed || 0);
      console.log(`
  Max speed achieved: ${maxSpeed.toFixed(1)} km/h`);
      if (maxSample) {
        console.log(
          `  at ${maxSample.time.toFixed(1)}s wp=${maxSample.waypoint} ` +
          `aero=${maxSample.aeroMode} transition=${maxSample.aeroTransition} ` +
          `ERS=${maxSample.ersDeployKW}kW battery=${maxSample.batteryPct}%`
        );
      }
      return maxSpeed >= 330 && maxSpeed <= 355;
    }),
    assert.assert('Uses low-drag aero at top speed', ({ telemetry }) => {
      const maxSample = getMaxSpeedSample(telemetry);
      return !!maxSample &&
        maxSample.aeroMode === 'LOW_DRAG_STRAIGHT' &&
        maxSample.aeroTransition >= 0.9;
    }),
    assert.assert('Deploys ERS on the straight', ({ telemetry }) => {
      const fastSamples = (telemetry || [])
        .flatMap(frame => (frame.cars || []).map(car => ({ ...car, time: frame.time })))
        .filter(car => car.driver === DRIVER && car.speed >= 280);
      return fastSamples.some(car => car.ersDeployKW >= 150);
    }),
    assert.assert('Maintains control on straight', ({ cars }) => (
      getDriver(cars) ? assert.onTrack(cars, DRIVER) : false
    )),
  ]);
