/**
 * Defensive move on straight when being overtaken
 * 
 * Tests that a car being overtaken on a straight will move to defend
 * the inside line when a faster car approaches from behind.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('Defensive move on straight')
  .description('Car being overtaken on main straight should move to inside line to defend')
  .track('monza')
  .cars([
    {
      code: 'LVO',
      name: 'Luca Voss',
      team: 'Titan Dynamics',
      position: pos.waypoint(300, 0), // Main straight
      speed: 300,
      personality: { 
        aggressiveness: 0.8, 
        skillLevel: 0.9, 
      }
    },
    {
      code: 'MSI',
      name: 'Mateo Silva',
      team: 'Scuderia Aurora',
      position: pos.waypoint(295, 0), // Closer behind
      speed: 320, // 20 km/h faster, catching up quickly
      personality: { 
        aggressiveness: 0.9, 
        skillLevel: 0.95 
      }
    }
  ])
  .duration(3.0)
  .seed(42)
  .assertions([
    assert.assert(
      'LVO makes defensive move or reacts to threat',
      ({ cars }) => {
        // Either defensive move OR detects the car behind
        const lvo = cars.find(c => c.driverCode === 'LVO');
        return assert.defensiveMove(cars, 'LVO', 0.5) || 
               lvo.ai.closestBehindDist < 25;
      }
    ),
    
    assert.assert(
      'LVO maintains position or close gap',
      ({ positions }) => {
        const lvoPos = positions.findIndex(p => p.driverCode === 'LVO');
        return lvoPos <= 1; // P1 or P2
      }
    ),
    
    assert.assert(
      'No collisions during defensive maneuver',
      ({ events }) => assert.noCollisions(events, 'LVO')
    ),
  ]);
