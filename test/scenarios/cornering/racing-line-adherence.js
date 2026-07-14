/**
 * AI follows racing line through corner
 * 
 * Tests that a single car follows the optimal racing line
 * through a high-speed corner (Copse at Silverstone).
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('Racing line adherence through corner')
  .description('Single car should follow optimal line through Copse corner')
  .track('silverstone')
  .cars([
    {
      code: 'LVO',
      name: 'Luca Voss',
      team: 'Titan Dynamics',
      position: pos.waypoint(100, 0),
      speed: 280,
      personality: { skillLevel: 0.95 }
    }
  ])
  .duration(8.0)
  .seed(456)
  .assertions([
    assert.assert(
      'Stays close to racing line',
      ({ cars }) => {
        // Check final state - should be on racing line
        const car = cars.find(c => c.driverCode === 'LVO');
        if (!car) return false;
        
        const wp = car.ai.racingLine.waypoints[car.ai.currentWaypoint];
        if (!wp) return false;
        
        const dx = car.physics.position.x - wp.x;
        const dz = car.physics.position.z - wp.z;
        const deviation = Math.sqrt(dx * dx + dz * dz);
        
        return deviation < 6.0; // Within 6 meters
      }
    ),
    
    assert.assert(
      'Achieves reasonable speed through corner',
      ({ telemetry }) => {
        const lvoData = telemetry.flatMap(t => 
          t.cars.filter(c => c.driver === 'LVO')
        );
        if (lvoData.length === 0) return false;
        
        const minSpeed = Math.min(...lvoData.map(d => d.speed));
        return minSpeed > 100; // Shouldn't drop below 100 km/h
      }
    ),
    
    assert.assert(
      'No wall hits',
      ({ results }) => assert.wallHitsBelow(results, 'LVO', 0)
    ),
    
    assert.assert(
      'No rescues needed',
      ({ results }) => {
        const result = results.find(r => r.driver === 'LVO');
        return result && result.rescues === 0;
      }
    ),
  ]);
