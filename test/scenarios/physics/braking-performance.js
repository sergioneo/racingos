/**
 * Braking performance validation
 * 
 * Tests that braking distances and deceleration are within
 * realistic physical limits for an F1 car.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('Braking distance from 300 to 100 km/h')
  .description('Scripted straight-line braking should land inside a realistic F1 envelope')
  .track('monza')
  .cars([
    {
      code: 'KNA',
      name: 'Kai Navarro',
      team: 'Pulse Academy Racing',
      position: pos.waypoint(300, 0), // Straight section
      speed: 300,
      fuel: 30,
      tireCompound: 'SOFT',
      scriptedInputs: ({ time }) => time < 0.5
        ? { throttle: 1, brake: 0, steer: 0, overtake: true, boost: true }
        : { throttle: 0, brake: 1, steer: 0 },
      personality: { 
        skillLevel: 1.0, 
        brakingConfidence: 1.0 
      }
    }
  ])
  .duration(8.0)
  .seed(789)
  .assertions([
    assert.assert(
      '300-100 km/h braking time is F1-like',
      ({ telemetry }) => assert.speedIntervalInRange(telemetry, 'KNA', 300, 100, {
        time: [1.8, 3.6],
      })
    ),

    assert.assert(
      '300-100 km/h braking distance is F1-like',
      ({ telemetry }) => assert.speedIntervalInRange(telemetry, 'KNA', 300, 100, {
        distance: [80, 170],
      })
    ),

    assert.assert(
      'Peak braking load is plausible',
      ({ telemetry }) => {
        const peakDecel = assert.maxLongitudinalG(telemetry, 'KNA', {
          mode: 'deceleration',
          windowSeconds: 0.3,
        });
        return assert.metricInRange('KNA peak decel G', peakDecel, 4.0, 7.0);
      }
    ),
    
    assert.assert(
      'Car reaches high speed',
      ({ telemetry }) => {
        const knaData = telemetry.flatMap(t => 
          t.cars.filter(c => c.driver === 'KNA')
        );
        if (knaData.length === 0) return false;
        
        const maxSpeed = Math.max(...knaData.map(d => d.speed));
        return maxSpeed > 250; // Should reach at least 250 km/h
      }
    ),
    
    assert.assert(
      'No wall hits during test',
      ({ results }) => assert.wallHitsBelow(results, 'KNA', 0)
    ),
  ]);
