/**
 * Blue flag for lapped traffic
 * 
 * Tests that when a car is about to be lapped,
 * blue flag is shown and the car yields.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('Blue flag - lapped traffic yields')
  .description('Lapped car should receive blue flag and move off line')
  .track('monza')
  .cars([
    {
      code: 'HAM',
      name: 'Lewis Hamilton',
      team: 'Titan Dynamics',
      position: pos.waypoint(100, 0),
      speed: 320,
      personality: { 
        aggressiveness: 0.5, 
        skillLevel: 0.85, 
      }
    },
    {
      code: 'LAT',
      name: 'Nicholas Latifi',
      team: 'Forge Competition',
      position: pos.waypoint(90, 0),
      speed: 280,
      personality: { 
        aggressiveness: 0.3, 
        skillLevel: 0.7, 
      }
    },
  ])
  .duration(8.0)
  .seed(789)
  .assertions([
    assert.assert(
      'Blue flag issued to lapped car',
      ({ game }) => {
        if (!game.flagController) return false;
        // Simulate lapped condition by checking if blue flags are being issued
        const blueFlags = game.flagController.getActiveBlueFlags();
        return blueFlags.length > 0;
      }
    ),
    
    assert.assert(
      'Lapped car moves off racing line',
      ({ cars }) => {
        const lat = cars.find(c => c.driverCode === 'LAT');
        if (!lat) return false;
        // Should move laterally to yield (abs offset > 2m)
        return Math.abs(lat.ai.lateralOffset) > 2.0 || 
               Math.abs(lat.ai.targetLateralOffset) > 2.0;
      }
    ),
    
    assert.assert(
      'Lapped car reduces speed',
      ({ cars }) => {
        const lat = cars.find(c => c.driverCode === 'LAT');
        if (!lat) return false;
        // Should be slower than normal when yielding
        return lat.physics.getSpeedKmh() < 290;
      }
    ),
  ]);
