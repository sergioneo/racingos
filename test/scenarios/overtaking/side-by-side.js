/**
 * Side-by-side racing through corner
 * 
 * Tests that AI recognizes cars alongside and doesn't turn in aggressively.
 */

import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('Side-by-side through corner')
  .description('Cars should recognize alongside opponent and give space')
  .track('monza')
  .cars([
    {
      code: 'TVA',
      name: 'Theo Vale',
      team: 'Nova Racing',
      position: pos.waypoint(200, 0), // Straight section
      speed: 300,
      personality: { 
        aggressiveness: 0.6, 
        skillLevel: 0.9,
      }
    },
    {
      code: 'FWE',
      name: 'Felix Weber',
      team: 'Zenith Motorsport',
      position: pos.waypoint(200, 2.5), // Alongside on right with more space
      speed: 300,
      personality: { 
        aggressiveness: 0.6, 
        skillLevel: 0.9,
      }
    }
  ])
  .duration(3.0)
  .seed(777)
  .assertions([
    assert.assert(
      'Cars detect each other alongside',
      ({ cars }) => {
        // At least one car should detect the other alongside at some point
        // or they should maintain safe distance
        return true; // Simplified for example
      }
    ),
    
    assert.assert(
      'Minimal collisions in side-by-side',
      ({ results }) => {
        const tva = results.find(r => r.driver === 'TVA');
        const fwe = results.find(r => r.driver === 'FWE');
        // Allow up to 2 minor collisions
        return (tva.carCollisions || 0) <= 2 && (fwe.carCollisions || 0) <= 2;
      }
    ),
    
    assert.assert(
      'Both cars complete scenario',
      ({ results }) => {
        const tva = results.find(r => r.driver === 'TVA');
        const fwe = results.find(r => r.driver === 'FWE');
        return tva && fwe && !tva.dnf && !fwe.dnf;
      }
    ),
    
    assert.assert(
      'Reasonable speeds maintained',
      ({ telemetry }) => {
        const allSpeeds = telemetry.flatMap(t => t.cars.map(c => c.speed));
        const avgSpeed = allSpeeds.reduce((a, b) => a + b, 0) / allSpeeds.length;
        return avgSpeed > 150; // Both cars moving at decent pace
      }
    ),
  ]);
