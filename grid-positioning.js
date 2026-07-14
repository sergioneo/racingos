// Grid positioning utilities
// Shared between headless.js and game.js for consistent grid placement

/**
 * Calculate grid position for a car based on its grid position (1-indexed)
 * 
 * @param {Object} startPos - Pole grid box position {x, z}
 * @param {number} startAngle - Start angle in radians
 * @param {number} gridPos - Grid position (1 = pole, 2 = P2, etc.)
 * @param {Object} options - Optional configuration
 * @param {number} options.rowSpacing - Longitudinal spacing between consecutive grid slots (default: 8). Same-side rows are 16m apart.
 * @param {number} options.lateralOffset - Half the lateral distance between columns (default: 3.5)
 * @returns {Object} Position and angle {x, z, angle}
 */
export function getGridPosition(startPos, startAngle, gridPos, options = {}) {
  const rowSpacing = options.rowSpacing || 8;
  const lateralOffset = options.lateralOffset || 3.5;
  
  const slot = gridPos - 1;
  const lateralShift = gridPos % 2 === 1 ? 0 : lateralOffset * 2;
  
  const cos = Math.cos(startAngle);
  const sin = Math.sin(startAngle);
  
  // Forward vector (along track)
  const fwdX = cos;
  const fwdZ = sin;
  
  // Lateral vector (perpendicular to track)
  const latX = -sin;
  const latZ = cos;
  
  // Calculate position
  const x = startPos.x - fwdX * slot * rowSpacing + latX * lateralShift;
  const z = startPos.z - fwdZ * slot * rowSpacing + latZ * lateralShift;
  
  return {
    x,
    z,
    angle: startAngle
  };
}

/**
 * Calculate grid positions for multiple cars
 * 
 * @param {Object} startPos - Pole grid box position {x, z}
 * @param {number} startAngle - Start angle in radians
 * @param {number} count - Number of cars
 * @param {number} startGridPos - Starting grid position (default: 1)
 * @param {Object} options - Optional configuration
 * @returns {Array} Array of position objects
 */
export function getGridPositions(startPos, startAngle, count, startGridPos = 1, options = {}) {
  const positions = [];
  for (let i = 0; i < count; i++) {
    const gridPos = startGridPos + i;
    positions.push(getGridPosition(startPos, startAngle, gridPos, options));
  }
  return positions;
}
