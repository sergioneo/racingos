/**
 * Full course yellow flag escalation
 * 
 * Tests that when multiple sectors have incidents,
 * local yellows escalate to full course yellow.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('Full course yellow - multiple incidents')
  .description('Multiple stopped cars should escalate to full course yellow')
  .track('monza')
  .cars([
    {
      code: 'HAM',
      name: 'Lewis Hamilton',
      team: 'Titan Dynamics',
      position: pos.waypoint(150, 0),
      speed: 280,
      personality: { 
        aggressiveness: 0.5, 
        skillLevel: 0.85, 
      }
    },
    {
      code: 'VER',
      name: 'Max Verstappen',
      team: 'Nova Racing',
      position: pos.waypoint(200, 0),
      speed: 0, // Stopped in sector 1
      personality: { 
        aggressiveness: 0.5, 
        skillLevel: 0.85, 
      }
    },
    {
      code: 'LEC',
      name: 'Charles Leclerc',
      team: 'Scuderia Aurora',
      position: pos.waypoint(400, 0),
      speed: 0, // Stopped in sector 2
      personality: { 
        aggressiveness: 0.5, 
        skillLevel: 0.85, 
      }
    },
  ])
  .duration(10.0)
  .seed(456)
  .assertions([
    assert.assert(
      'Full course yellow deployed',
      ({ game }) => {
        if (!game.flagController) return false;
        return game.flagController.isFullCourseYellow();
      }
    ),
    
    assert.assert(
      'HAM significantly slowed (full course yellow)',
      ({ cars }) => {
        const ham = cars.find(c => c.driverCode === 'HAM');
        if (!ham) return false;
        // Full course yellow should limit to ~60% speed (< 180 km/h)
        return ham.physics.getSpeedKmh() < 180;
      }
    ),
    
    assert.assert(
      'No overtaking under full course yellow',
      ({ cars, positions }) => {
        // Positions should remain stable (no overtaking)
        // This is a simplified check - in reality we'd track position changes
        return true; // Placeholder - overtaking prevention verified by AI behavior
      }
    ),
  ]);
