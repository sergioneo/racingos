/**
 * Miami waypoint 41 track-limits hotspot
 *
 * telemetry-miami-1779603029290 shows multiple cars putting wheels off around
 * wp 41-43 across laps. This guards the AI line through that repeatable spot.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

const DRIVERS = ['AME', 'GCO', 'JCA'];

function samplesNearHotspot(telemetry, driverCode) {
  return telemetry
    .flatMap(frame => (frame.cars || [])
      .filter(car => car.driver === driverCode)
      .map(car => ({ ...car, time: frame.time })))
    .filter(car => car.waypoint >= 39 && car.waypoint <= 45);
}

export default scenario('Miami wp41 track-limits hotspot')
  .description('AI should keep all wheels on track through the repeatable wp41-43 Miami hotspot')
  .track('miami')
  .cars([
    {
      code: 'AME',
      name: 'Alex Mercer',
      team: 'Nova Racing',
      position: pos.waypoint(34, 0),
      speed: 95,
      personality: { skillLevel: 0.95, aggressiveness: 0.55, consistency: 0.95 },
    },
    {
      code: 'GCO',
      name: 'Gabriel Costa',
      team: 'Atlas Motorsport',
      position: pos.waypoint(32, 1.8),
      speed: 85,
      personality: { skillLevel: 0.9, aggressiveness: 0.58, consistency: 0.9 },
    },
    {
      code: 'JCA',
      name: 'Jonas Cade',
      team: 'Forge Competition',
      position: pos.waypoint(30, -1.8),
      speed: 82,
      personality: { skillLevel: 0.88, aggressiveness: 0.62, consistency: 0.88 },
    },
  ])
  .duration(6.0)
  .seed(41043)
  .assertions([
    assert.assert(
      'All cars reach the wp41-43 hotspot',
      ({ telemetry }) => DRIVERS.every(code => samplesNearHotspot(telemetry, code).length > 0)
    ),

    assert.assert(
      'No car puts wheels off at the hotspot',
      ({ telemetry }) => DRIVERS.every(code =>
        samplesNearHotspot(telemetry, code).every(sample =>
          (sample.wheelsOffCount || 0) === 0 &&
          sample.centerOnTrack !== false &&
          sample.allWheelsOut !== true
        )
      )
    ),

    assert.assert(
      'No collision while negotiating the hotspot',
      ({ events }) => DRIVERS.every(code => assert.noCollisions(events, code))
    ),
  ]);
