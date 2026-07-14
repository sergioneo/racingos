// Racing Line Database Loader
// Loads professional racing lines from TUM racetrack-database

/**
 * Track name mapping: our IDs -> database names
 */
const TRACK_NAME_MAP = {
  'monza': 'Monza',
  'silverstone': 'Silverstone',
  'spa': 'Spa',
  'austin': 'Austin',
  'catalunya': 'Catalunya',
  'melbourne': 'Melbourne',
  'albert_park': 'Melbourne',
  'montreal': 'Montreal',
  'monaco': 'Monaco',  // May not exist in database
  'monza': 'Monza',
  'hungaroring': 'Budapest',
  'budapest': 'Budapest',
  'spa': 'Spa',
  'zandvoort': 'Zandvoort',
  'monza': 'Monza',
  'sochi': 'Sochi',
  'suzuka': 'Suzuka',
  'yas_marina': 'YasMarina',
  'yasmarina': 'YasMarina',
  'interlagos': 'SaoPaulo',
  'saopaulo': 'SaoPaulo',
  'mexico': 'MexicoCity',
  'mexicocity': 'MexicoCity',
  'baku': null,  // Not in database
  'jeddah': null,  // Not in database
  'miami': null,  // Not in database
  'lasvegas': null,  // Not in database
  'qatar': null,  // Not in database
  'bahrain': 'Sakhir',
  'sakhir': 'Sakhir',
  'imola': null,  // Not in database
  'portimao': null,  // Not in database
  'mugello': null,  // Not in database
  'nurburgring': 'Nuerburgring',
  'hockenheim': 'Hockenheim'
};

/**
 * Load racing line from database
 * @param {string} trackId - Our track ID (e.g., 'monza')
 * @returns {Object|null} Racing line data or null if not found
 */
export async function loadDatabaseRaceline(trackId) {
  const dbName = TRACK_NAME_MAP[trackId.toLowerCase()];

  if (!dbName) {
    console.log(`No database entry for track: ${trackId}`);
    return null;
  }

  async function loadCSV(subdir, name) {
    try {
      const response = await fetch(`./racetrack-database-master/${subdir}/${name}.csv`);
      if (response.ok) return await response.text();
    } catch (_) {}
    try {
      const fs = await import('fs');
      const path = await import('path');
      const { fileURLToPath } = await import('url');
      const dir = path.dirname(fileURLToPath(import.meta.url));
      const fp = path.join(dir, 'racetrack-database-master', subdir, `${name}.csv`);
      if (fs.existsSync(fp)) return fs.readFileSync(fp, 'utf8');
    } catch (_) {}
    return null;
  }

  try {
    const raceCsv = await loadCSV('racelines', dbName);
    if (!raceCsv) {
      console.log(`Database raceline not found for ${trackId} (${dbName})`);
      return null;
    }

    const points = parseCSV(raceCsv);

    // Also load the centerline for alignment (centerlines match GPS better)
    let centerline = null;
    const trackCsv = await loadCSV('tracks', dbName);
    if (trackCsv) {
      centerline = parseTrackCSV(trackCsv);
    }

    console.log(`Loaded database raceline for ${trackId}: ${points.length} points` +
      (centerline ? `, centerline: ${centerline.length} points` : ''));

    return {
      trackId,
      dbName,
      points,
      centerline,
      source: 'TUM Racetrack Database'
    };

  } catch (err) {
    console.log(`Failed to load database raceline for ${trackId}:`, err.message);
    return null;
  }
}

function parseCSV(csvText) {
  const lines = csvText.trim().split('\n');
  const points = [];
  for (const line of lines) {
    if (line.startsWith('#') || line.trim() === '') continue;
    const [xStr, yStr] = line.split(',');
    const x = parseFloat(xStr);
    const y = parseFloat(yStr);
    if (!isNaN(x) && !isNaN(y)) points.push({ x, y });
  }
  return points;
}

function parseTrackCSV(csvText) {
  const lines = csvText.trim().split('\n');
  const points = [];
  for (const line of lines) {
    if (line.startsWith('#') || line.trim() === '') continue;
    const parts = line.split(',').map(Number);
    if (!isNaN(parts[0]) && !isNaN(parts[1])) points.push({ x: parts[0], y: parts[1] });
  }
  return points;
}

/**
 * Convert database coordinates to game coordinates
 * Database: X (east-west), Y (north-south) in meters
 * Game: X (east-west), Z (north-south, flipped)
 * 
 * @param {Array} dbPoints - Points from database [{x, y}, ...]
 * @returns {Array} Game points [{x, z}, ...]
 */
export function convertToGameCoords(dbPoints) {
  return dbPoints.map(p => ({
    x: p.x,
    z: -p.y  // Flip Y to Z
  }));
}

/**
 * Resample points to uniform spacing
 * @param {Array} points - Input points [{x, z}, ...]
 * @param {number} targetSpacing - Desired spacing in meters (default 5m)
 * @returns {Array} Resampled points
 */
export function resampleToUniform(points, targetSpacing = 5) {
  if (points.length < 2) return points;
  
  // Calculate cumulative distances
  const distances = [0];
  let totalLength = 0;
  
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i-1].x;
    const dz = points[i].z - points[i-1].z;
    const dist = Math.sqrt(dx * dx + dz * dz);
    totalLength += dist;
    distances.push(totalLength);
  }
  
  // Resample
  const resampled = [];
  const targetCount = Math.floor(totalLength / targetSpacing);
  
  for (let i = 0; i < targetCount; i++) {
    const targetDist = (i / targetCount) * totalLength;
    
    // Find segment containing target distance
    let idx = 0;
    while (idx < distances.length - 1 && distances[idx + 1] < targetDist) {
      idx++;
    }
    
    if (idx >= points.length - 1) {
      resampled.push(points[points.length - 1]);
      continue;
    }
    
    // Interpolate
    const segStart = distances[idx];
    const segEnd = distances[idx + 1];
    const segLen = segEnd - segStart;
    const t = segLen > 0 ? (targetDist - segStart) / segLen : 0;
    
    const p1 = points[idx];
    const p2 = points[idx + 1];
    
    resampled.push({
      x: p1.x + (p2.x - p1.x) * t,
      z: p1.z + (p2.z - p1.z) * t
    });
  }
  
  return resampled;
}

/**
 * Align database racing line with game's track
 * The database and game may have different rotations/translations
 * 
 * @param {Array} dbPoints - Database points in game coords
 * @param {Array} gamePoints - Game track points
 * @returns {Array} Aligned database points
 */
export function alignWithGameTrack(dbPoints, gamePoints) {
  const dbBbox = calculateBbox(dbPoints);
  const gameBbox = calculateBbox(gamePoints);

  const scaleX = (gameBbox.maxX - gameBbox.minX) / (dbBbox.maxX - dbBbox.minX || 1);
  const scaleZ = (gameBbox.maxZ - gameBbox.minZ) / (dbBbox.maxZ - dbBbox.minZ || 1);
  const scale = (scaleX + scaleZ) / 2;

  return dbPoints.map(p => ({
    x: (p.x - dbBbox.cx) * scale + gameBbox.cx,
    z: (p.z - dbBbox.cz) * scale + gameBbox.cz
  }));
}

function calculateBbox(points) {
  let minX = Infinity, maxX = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  return { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
}

/**
 * Validate that racing line is within track boundaries
 * @param {Array} linePoints - Racing line points
 * @param {Object} barriers - Track barriers
 * @returns {boolean} True if valid
 */
export function validateRaceline(linePoints, barriers) {
  if (!barriers) return true;
  
  let outsideCount = 0;
  
  for (const p of linePoints) {
    // Simplified check: ensure point is not too close to barriers
    let minDist = Infinity;
    
    for (const side of [barriers.left, barriers.right]) {
      for (let i = 0; i < side.length; i += 10) {  // Sample every 10th point for speed
        const dx = p.x - side[i].x;
        const dz = p.z - side[i].z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        minDist = Math.min(minDist, dist);
      }
    }
    
    if (minDist < 1.0) {  // Less than 1m from barrier
      outsideCount++;
    }
  }
  
  const outsidePercent = (outsideCount / linePoints.length) * 100;
  
  if (outsidePercent > 5) {
    console.warn(`Racing line validation: ${outsidePercent.toFixed(1)}% of points too close to barriers`);
    return false;
  }
  
  return true;
}

export default {
  loadDatabaseRaceline,
  convertToGameCoords,
  resampleToUniform,
  alignWithGameTrack,
  validateRaceline
};
