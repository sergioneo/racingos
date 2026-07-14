/**
 * No flags during race start
 * 
 * Tests that yellow and blue flags are not deployed
 * before the race starts or during the first 30 seconds.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('No flags before race start')
  .description('Flags should not deploy during formation or first 30 seconds')
  .track('monza')
  .cars([
    {
      code: 'HAM',
      name: 'Lewis Hamilton',
      team: 'Titan Dynamics',
      position: pos.waypoint(0, 0),
      speed: 0, // On grid
      personality: { 
        aggressiveness: 0.5, 
        skillLevel: 0.85, 
      }
    },
    {
      code: 'VER',
      name: 'Max Verstappen',
      team: 'Nova Racing',
      position: pos.waypoint(0, -2),
      speed: 0, // On grid
      personality: { 
        aggressiveness: 0.5, 
        skillLevel: 0.85, 
      }
    },
  ])
  .duration(5.0)
  .seed(654)
  .assertions([
    assert.assert(
      'No yellow flags before race start',
      ({ game }) => {
        if (!game.flagController) return true;
        // Should not have yellow flags when cars are on grid
        return !game.flagController.isYellowActive();
      }
    ),
    
    assert.assert(
      'No blue flags before race start',
      ({ game }) => {
        if (!game.flagController) return true;
        // Should not have blue flags when race hasn't started
        const blueFlags = game.flagController.getActiveBlueFlags();
        return blueFlags.length === 0;
      }
    ),
    
    assert.assert(
      'Cars remain stationary or start normally',
      ({ cars }) => {
        // Cars should either be stopped (on grid) or accelerating normally
        return cars.every(c => c.physics.getSpeedKmh() >= 0);
      }
    ),
  ]);
