// Surface detection utilities
// Shared between headless.js and track.js for consistent surface detection

/**
 * Surface definitions
 *
 * Three independent concepts per surface:
 *   physics  — grip, drag, rolling resistance, steering authority
 *   steward  — whether the surface counts as "outside the racing circuit"
 *              (tracked in OFF_TRACK_SURFACES below, not here)
 *   visual   — handled by runoff.js / authored-surfaces.js materials
 */
export const SURFACES = {
  // ── Racing surface ────────────────────────────────────────────────────────
  asphalt:       { type: 'asphalt', grip: 1.0,  gripLat: 1.0,  gripLong: 1.0,  rollingResistance: 1.0,  drag: 1.0,  speedDrag: 0.000, steeringMultiplier: 1.0 },

  // ── Tarmac runoff — high grip, still outside the racing circuit ───────────
  asphalt_runoff:{ type: 'asphalt', grip: 0.95, gripLat: 0.95, gripLong: 0.96, rollingResistance: 1.05, drag: 1.04, speedDrag: 0.004, slipFalloff: 1.05, steeringMultiplier: 1.0 },
  service_asphalt:{ type: 'asphalt', grip: 0.95, gripLat: 0.95, gripLong: 0.96, rollingResistance: 1.05, drag: 1.04, speedDrag: 0.004, slipFalloff: 1.05, steeringMultiplier: 1.0 },

  // ── Painted surfaces ──────────────────────────────────────────────────────
  // painted_apron: Monaco-style concrete aprons, pit-exit strips, legal run-off
  painted_apron: { type: 'painted_apron', grip: 0.80, gripLat: 0.78, gripLong: 0.82, rollingResistance: 1.10, drag: 1.04, speedDrag: 0.002, slipFalloff: 1.15, steeringMultiplier: 0.85 },
  // anti_cut_paint: deliberately slippery stripes / sausage-kerb back-sides / chicane anti-cut
  anti_cut_paint:{ type: 'anti_cut',      grip: 0.42, gripLat: 0.38, gripLong: 0.48, rollingResistance: 1.30, drag: 1.06, speedDrag: 0.005, slipFalloff: 1.70, steeringMultiplier: 0.55, yawRecoveryMultiplier: 0.82 },
  // painted_runoff: legacy alias → treated as painted_apron for backward compat with existing GeoJSON
  painted_runoff:{ type: 'painted_apron', grip: 0.80, gripLat: 0.78, gripLong: 0.82, rollingResistance: 1.10, drag: 1.04, speedDrag: 0.002, slipFalloff: 1.15, steeringMultiplier: 0.85 },

  // ── Kerb variants — on/at the track edge, NOT counted as off-track ────────
  flat_kerb:    { type: 'kerb', grip: 0.91, gripLat: 0.90, gripLong: 0.93, rollingResistance: 1.10, drag: 1.03, speedDrag: 0.001, slipFalloff: 1.05, steeringMultiplier: 0.96 },
  sawtooth_kerb:{ type: 'kerb', grip: 0.87, gripLat: 0.85, gripLong: 0.90, rollingResistance: 1.30, drag: 1.08, speedDrag: 0.003, slipFalloff: 1.15, steeringMultiplier: 0.90 },
  sausage_kerb: { type: 'kerb', grip: 0.80, gripLat: 0.78, gripLong: 0.83, rollingResistance: 1.55, drag: 1.18, speedDrag: 0.006, slipFalloff: 1.30, steeringMultiplier: 0.82 },
  // kerb: legacy fallback → sawtooth physics
  kerb:         { type: 'kerb', grip: 0.87, gripLat: 0.85, gripLong: 0.90, rollingResistance: 1.30, drag: 1.08, speedDrag: 0.003, slipFalloff: 1.15, steeringMultiplier: 0.90 },

  // ── Natural / artificial off-track ────────────────────────────────────────
  turf:        { type: 'grass', grip: 0.45, gripLat: 0.40, gripLong: 0.50, rollingResistance: 2.5, drag: 1.25, speedDrag: 0.012, slipFalloff: 1.45, steeringMultiplier: 0.52 },
  grass:       { type: 'grass', grip: 0.25, gripLat: 0.18, gripLong: 0.30, rollingResistance: 4.0, drag: 1.8, speedDrag: 0.025, slipFalloff: 1.8, steeringBySpeed: [{ speedKmh: 50, multiplier: 0.5 }, { speedKmh: 200, multiplier: 0.15 }], wetSteeringBySpeed: [{ speedKmh: 50, multiplier: 0.25 }, { speedKmh: 150, multiplier: 0.05 }], yawRecoveryMultiplier: 0.55 },
  gravel:      { type: 'gravel', grip: 0.15, gripLat: 0.12, gripLong: 0.20, rollingResistance: 5.2, drag: 2.2, speedDrag: 0.045, speedDrag2: 0.016, bogDecel: 0.5, slipFalloff: 2.0, steeringBySpeed: [{ speedKmh: 50, multiplier: 0.6 }, { speedKmh: 150, multiplier: 0.2 }, { speedKmh: 250, multiplier: 0.08 }], yawRecoveryMultiplier: 0.7 },
  deep_gravel: { type: 'gravel', grip: 0.08, gripLat: 0.06, gripLong: 0.12, rollingResistance: 8.0, drag: 3.5, speedDrag: 0.07, speedDrag2: 0.030, bogDecel: 1.1, slipFalloff: 2.3, steeringBySpeed: [{ speedKmh: 50, multiplier: 0.45 }, { speedKmh: 150, multiplier: 0.12 }, { speedKmh: 250, multiplier: 0.05 }], yawRecoveryMultiplier: 0.65 },
};

/**
 * Surfaces that count as "outside the racing circuit" for steward/track-limits purposes.
 * Kerb types are excluded — they straddle the track edge and are legal to use.
 */
export const OFF_TRACK_SURFACES = new Set([
  'asphalt_runoff', 'painted_apron', 'painted_runoff', 'anti_cut_paint',
  'service_asphalt', 'turf', 'grass', 'gravel', 'deep_gravel',
]);

/** True for any kerb variant (all are on/at the track edge, not counted as off-track). */
export function isKerbSurface(s) {
  return s === 'kerb' || s === 'flat_kerb' || s === 'sawtooth_kerb' || s === 'sausage_kerb';
}

/** Map from kerb-generator KERB_TYPE enum values → physics surface name. */
const KERB_TYPE_TO_SURFACE = {
  FLAT:       'flat_kerb',
  EXIT:       'flat_kerb',
  STANDARD:   'sawtooth_kerb',
  AGGRESSIVE: 'sausage_kerb',
  SAUSAGE:    'sausage_kerb',
};

/**
 * Surface detector class
 * Provides geometry-based surface detection using track boundaries and runoff areas
 */
// Segmentation palette: surface name → 24-bit RGB integer.
// Must stay in sync with SEG_PALETTE in bake.html.
export const SEG_PALETTE = {
  track_asphalt:   0x3c3c3c,
  asphalt_runoff:  0x787878,
  service_asphalt: 0x787878,
  painted_apron:   0x0088cc,
  anti_cut_paint:  0xcc0088,
  gravel_trap:     0xaa8844,
  grass:           0x228822,
  turf:            0x44cc44,
  flat_kerb:       0xcc4422,
  sawtooth_kerb:   0xcc4422,
  sausage_kerb:    0xaa2200,
  kerb:            0xcc4422,
};

// Reverse lookup: RGB integer → surface name (built once at module load)
const _SEG_REVERSE = new Map(Object.entries(SEG_PALETTE).map(([name, hex]) => [hex, name]));

export class SurfaceDetector {
  constructor(trackData) {
    this.points = trackData.points || [];
    this.leftPoints = trackData.leftPoints || [];
    this.rightPoints = trackData.rightPoints || [];
    this.runoffAreas = trackData.runoffAreas || [];
    this.pitLane = trackData.pitLane || null;
    // Kerb v2: polygon-based volumes replace the distanceToEdge heuristic
    this.kerbVolumes = trackData.kerbVolumes || null;
    // Surveyed surface polygons (world-space) — authoritative off-track grip for
    // surveyed tracks: inside a polygon → its surface; elsewhere → the survey's
    // default off-track surface (Spielberg's runoff is asphalt).
    this.surveyedSurfaces = trackData.surveyedSurfaces || null;
    this.surveyedDefaultSurface = trackData.surveyedDefaultSurface || 'asphalt_runoff';
    this._segMap = null;
  }

  // Load a pre-baked segmentation PNG from circuits/{trackId}-seg.png.
  // If found, getSurfaceAt() uses pixel lookups instead of polygon containment
  // for anything outside the main track boundary.
  async loadSegmentationMap(trackId) {
    if (typeof fetch === 'undefined' || typeof createImageBitmap === 'undefined') return;
    try {
      const [pngRes, jsonRes] = await Promise.all([
        fetch(`./circuits/${trackId}-seg.png`),
        fetch(`./circuits/${trackId}-surface.json`),
      ]);
      if (!pngRes.ok || !jsonRes.ok) return;
      const [blob, bounds] = await Promise.all([pngRes.blob(), jsonRes.json()]);
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(bitmap, 0, 0);
      const imageData = canvas.getContext('2d').getImageData(0, 0, bitmap.width, bitmap.height);
      this._segMap = { imageData, bounds, width: bitmap.width, height: bitmap.height };
      console.log(`[surface] segmentation map loaded for ${trackId} (${bitmap.width}×${bitmap.height})`);
    } catch {
      // No seg map — polygon detection used as normal
    }
  }

  _sampleSegMap(worldX, worldZ) {
    const { imageData, bounds, width, height } = this._segMap;
    const u = (worldX - bounds.worldXMin) / (bounds.worldXMax - bounds.worldXMin);
    const v = (worldZ - bounds.worldZMin) / (bounds.worldZMax - bounds.worldZMin);
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    const px  = Math.min(width  - 1, Math.floor(u * width));
    const py  = Math.min(height - 1, Math.floor(v * height));
    const idx = (py * width + px) * 4;
    const r = imageData.data[idx];
    const g = imageData.data[idx + 1];
    const b = imageData.data[idx + 2];
    const hex = (r << 16) | (g << 8) | b;
    // Exact match first
    if (_SEG_REVERSE.has(hex)) return _SEG_REVERSE.get(hex);
    // Nearest-neighbour match for anti-aliased edge pixels (tolerance ≈ 70 RGB units)
    let best = null, bestDist = 5000;
    for (const [paletteHex, name] of _SEG_REVERSE) {
      const pr = (paletteHex >> 16) & 0xff;
      const pg = (paletteHex >> 8)  & 0xff;
      const pb =  paletteHex        & 0xff;
      const d  = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
      if (d < bestDist) { bestDist = d; best = name; }
    }
    return best;   // null if outside all palette colours (background black)
  }

  /**
   * Check if a point is on the track using ray casting algorithm
   * @param {number} x - World x coordinate
   * @param {number} z - World z coordinate
   * @returns {boolean} True if on track
   */
  isOnTrack(x, z) {
    if (this.isOnMainTrack(x, z)) return true;
    if (this.isInPitLaneSurface(x, z)) return true;
    return !!this.getRunoffAreaAt(x, z);
  }

  isOnMainTrack(x, z) {
    if (!this.leftPoints || !this.rightPoints || this.leftPoints.length === 0) {
      // Fallback to distance check if no boundary data
      return this.getDistanceFromCenter(x, z) < 8.0;
    }
    
    // Create polygon from track edges
    // Note: leftPoints/rightPoints are in original coords, car is in world coords (z negated)
    const poly = [];
    for (const p of this.leftPoints) {
      poly.push({ x: p.x, z: -p.z });
    }
    for (let i = this.rightPoints.length - 1; i >= 0; i--) {
      const p = this.rightPoints[i];
      poly.push({ x: p.x, z: -p.z });
    }
    
    // Ray casting algorithm
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, zi = poly[i].z;
      const xj = poly[j].x, zj = poly[j].z;
      
      const intersect = ((zi > z) !== (zj > z)) &&
        (x < (xj - xi) * (z - zi) / (zj - zi) + xi);
      if (intersect) inside = !inside;
    }
    
    return inside;
  }

  getRunoffAreaAt(x, z) {
    if (this.runoffAreas && this.runoffAreas.length > 0) {
      // Authored surfaces (service roads, painted aprons) win over generic
      // runoff bands that overlap them — the road you can see should be the
      // surface you drive on, not a grass band drawn underneath it.
      for (const area of this.runoffAreas) {
        if (area.authored && this.isInRunoffArea(x, z, area)) return area;
      }
      for (const area of this.runoffAreas) {
        if (!area.authored && this.isInRunoffArea(x, z, area)) return area;
      }
    }

    return null;
  }

  isInRunoffArea(x, z, area) {
    if (area.polygon && this.pointInPolygon(x, z, area.polygon)) return true;
    return area.polygons?.some(polygon => this.pointInPolygon(x, z, polygon)) || false;
  }

  getTrackOverrideAreaAt(x, z) {
    if (this.runoffAreas && this.runoffAreas.length > 0) {
      for (const area of this.runoffAreas) {
        if (area.overridesTrack && this.isInRunoffArea(x, z, area)) return area;
      }
    }

    return null;
  }

  isInPitLaneSurface(x, z) {
    if (this.pitLane?.getDebugInfo) {
      const info = this.pitLane.getDebugInfo(x, z);
      if (info?.insideRenderedSurface) return true;
    }

    if (this.pitLane?.leftPoints && this.pitLane.leftPoints.length > 0) {
      const poly = [];
      for (const p of this.pitLane.leftPoints) {
        poly.push({ x: p.x, z: -p.z });
      }
      for (let i = this.pitLane.rightPoints.length - 1; i >= 0; i--) {
        const p = this.pitLane.rightPoints[i];
        poly.push({ x: p.x, z: -p.z });
      }
      if (this.pointInPolygon(x, z, poly)) return true;
    }

    return false;
  }

  isOnSurface(x, z) {
    return this.isOnTrack(x, z);
  }

  /**
   * Get distance to nearest track edge
   * @param {number} x - World x coordinate
   * @param {number} z - World z coordinate
   * @returns {number} Distance in meters
   */
  getDistanceToTrackEdge(x, z) {
    if (!this.leftPoints || !this.rightPoints) return Infinity;
    
    let minDist = Infinity;
    
    // Check distance to left edge
    for (let i = 0; i < this.leftPoints.length - 1; i++) {
      const p1 = this.leftPoints[i];
      const p2 = this.leftPoints[i + 1];
      const dist = this.pointToLineDistance(x, z, p1.x, -p1.z, p2.x, -p2.z);
      if (dist < minDist) minDist = dist;
    }
    
    // Check distance to right edge
    for (let i = 0; i < this.rightPoints.length - 1; i++) {
      const p1 = this.rightPoints[i];
      const p2 = this.rightPoints[i + 1];
      const dist = this.pointToLineDistance(x, z, p1.x, -p1.z, p2.x, -p2.z);
      if (dist < minDist) minDist = dist;
    }
    
    return minDist;
  }

  /**
   * Calculate distance from point to line segment
   */
  pointToLineDistance(px, pz, x1, z1, x2, z2) {
    const A = px - x1;
    const B = pz - z1;
    const C = x2 - x1;
    const D = z2 - z1;
    
    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    let param = -1;
    if (lenSq !== 0) param = dot / lenSq;
    
    let xx, zz;
    if (param < 0) {
      xx = x1;
      zz = z1;
    } else if (param > 1) {
      xx = x2;
      zz = z2;
    } else {
      xx = x1 + param * C;
      zz = z1 + param * D;
    }
    
    const dx = px - xx;
    const dz = pz - zz;
    return Math.sqrt(dx * dx + dz * dz);
  }

  /**
   * Check if point is inside polygon using ray casting
   */
  pointInPolygon(x, z, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].x, zi = polygon[i].z;
      const xj = polygon[j].x, zj = polygon[j].z;
      
      const intersect = ((zi > z) !== (zj > z)) &&
        (x < (xj - xi) * (z - zi) / (zj - zi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  /**
   * Get distance from track centerline
   */
  getDistanceFromCenter(x, z) {
    if (!this.points || this.points.length === 0) return Infinity;
    
    let minDist = Infinity;
    for (const p of this.points) {
      const dx = x - p.x;
      const dz = z - (-p.z); // Convert to world coords
      const dist = dx * dx + dz * dz;
      if (dist < minDist) minDist = dist;
    }
    return Math.sqrt(minDist);
  }

  /**
   * Get surface type at position
   * @param {number} x - World x coordinate
   * @param {number} z - World z coordinate
   * @returns {string} Surface type ('asphalt', 'kerb', 'grass', 'gravel', 'turf')
   */
  getSurfaceAt(x, z) {
    // Kerb volumes are authoritative — they straddle the track edge precisely.
    if (this.kerbVolumes && this.kerbVolumes.length > 0) {
      for (const vol of this.kerbVolumes) {
        if (this._pointInPolygon(x, z, vol.polygon)) {
          return KERB_TYPE_TO_SURFACE[vol.kerbType] || 'sawtooth_kerb';
        }
      }
    }

    // Main track and pit lane always return asphalt.
    if (this.isOnMainTrack(x, z)) {
      if (!this.kerbVolumes) {
        const distToEdge = this.getDistanceToTrackEdge(x, z);
        if (distToEdge < 1.5) return 'sawtooth_kerb';
      }
      return 'asphalt';
    }
    if (this.isInPitLaneSurface(x, z)) return 'asphalt';

    // Surveyed tracks: the survey owns all off-track surfaces. Inside a surveyed
    // polygon → its surface; otherwise the default (asphalt runoff for Spielberg).
    if (this.surveyedSurfaces) {
      for (const s of this.surveyedSurfaces) {
        if (this.pointInPolygon(x, z, s.polygon)) return s.surface;
      }
      return this.surveyedDefaultSurface;
    }

    // Outside main track: segmentation map wins if loaded (user-authored overrides).
    if (this._segMap) {
      const surface = this._sampleSegMap(x, z);
      if (surface) return surface;
      // Null means background pixel — fall through to polygon detection below.
    }

    // Polygon-based fallback (used when no seg map or outside its bounds).
    const trackOverrideArea = this.getTrackOverrideAreaAt(x, z);
    if (trackOverrideArea) return trackOverrideArea.surface;

    const runoffArea = this.getRunoffAreaAt(x, z);
    if (runoffArea) return runoffArea.surface;

    const distFromCenter = this.getDistanceFromCenter(x, z);
    if (distFromCenter > 20 && distFromCenter < 50) return 'gravel';
    return 'grass';
  }

  _pointInPolygon(x, z, polygon) {
    let inside = false;
    const n = polygon.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = polygon[i].x, zi = polygon[i].z;
      const xj = polygon[j].x, zj = polygon[j].z;
      if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) {
        inside = !inside;
      }
    }
    return inside;
  }
}

/**
 * Create a surface detector from track data
 * @param {Object} trackData - Track data with points, leftPoints, rightPoints, runoffAreas
 * @returns {SurfaceDetector} Surface detector instance
 */
export function createSurfaceDetector(trackData) {
  return new SurfaceDetector(trackData);
}
