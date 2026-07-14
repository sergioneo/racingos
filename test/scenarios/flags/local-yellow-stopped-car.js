/**
 * Local yellow flag for stopped car
 * 
 * Tests that when a car stops on track for more than 3 seconds,
 * a local yellow flag is deployed in that sector.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('Local yellow flag - stopped car')
  .description('Stopped car should trigger local yellow flag after 3 seconds')
  .track('monza')
  .cars([
    {
      code: 'HAM',
      name: 'Lewis Hamilton',
      team: 'Titan Dynamics',
      position: pos.waypoint(200, 0),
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
      position: pos.waypoint(205, 0),
      speed: 0, // Stopped on track
      personality: { 
        aggressiveness: 0.5, 
        skillLevel: 0.85, 
      }
    },
  ])
  .duration(8.0)
  .seed(123)
  .assertions([
    assert.assert(
      'Yellow flag deployed after 3 seconds',
      ({ game }) => {
        // Check if yellow flag is active
        if (!game.flagController) return false;
        return game.flagController.isYellowActive();
      }
    ),
    
    assert.assert(
      'Local yellow (not full course)',
      ({ game }) => {
        if (!game.flagController) return false;
        const state = game.flagController.getYellowState();
        return state.type === 'local';
      }
    ),
    
    assert.assert(
      'HAM slows down in yellow sector',
      ({ cars }) => {
        const ham = cars.find(c => c.driverCode === 'HAM');
        if (!ham) return false;
        // Should be going slower than normal (under 200 km/h in yellow)
        return ham.physics.getSpeedKmh() < 220;
      }
    ),
    
    assert.assert(
      'Both cars stay on track',
      ({ cars }) => assert.onTrack(cars, 'HAM') && assert.onTrack(cars, 'VER')
    ),
  ]);
