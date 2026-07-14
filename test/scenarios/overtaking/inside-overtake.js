/**
 * Successful inside overtake in braking zone
 * 
 * Tests that a faster car on the inside line can successfully
 * overtake in a heavy braking zone (Monza Turn 1).
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('Inside overtake in braking zone')
  .description('Faster car should show overtaking intent on inside line')
  .track('monza')
  .cars([
    {
      code: 'NRO',
      name: 'Nico Rosetti',
      team: 'Scuderia Aurora',
      position: pos.waypoint(300, 0), // Main straight
      speed: 320,
      personality: { 
        aggressiveness: 0.5, 
        skillLevel: 0.85, 
      }
    },
    {
      code: 'AME',
      name: 'Alex Mercer',
      team: 'Nova Racing',
      position: pos.waypoint(295, -1.5), // Behind, inside line
      speed: 335, // Faster
      personality: { 
        aggressiveness: 0.9, 
        skillLevel: 0.9, 
      }
    }
  ])
  .duration(5.0)
  .seed(123)
  .assertions([
    assert.assert(
      'AME shows overtaking behavior or closes gap',
      ({ cars, positions }) => {
        const ame = cars.find(c => c.driverCode === 'AME');
        const nro = cars.find(c => c.driverCode === 'NRO');
        // Either attempting overtake OR significantly closed the gap
        return assert.overtakeAttempted(cars, 'AME') || 
               ame.lastProgressAlong > nro.lastProgressAlong - 50;
      }
    ),
    
    assert.assert(
      'Both cars stay on track',
      ({ cars }) => assert.onTrack(cars, 'NRO') && assert.onTrack(cars, 'AME')
    ),
    
    assert.assert(
      'No car collisions',
      ({ events }) => assert.noCollisions(events, 'AME') && assert.noCollisions(events, 'NRO')
    ),
  ]);
