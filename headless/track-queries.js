/** headless/track-queries.js — getClosestPointOnTrack, isOnTrack/isOnSurface, getSurfaceAt, getElevationAt, HeadlessSimulator mixin (verbatim). */

import { SURFACES } from '../surface-detection.js';

export function getClosestPointOnTrack(x, z) {
    if (this.surfaceDetector) {
      // Use surface detector's method if available
      const pts = this.track.points;
      let minDist = Infinity;
      let closestIdx = 0;
      let closestPoint = null;
      
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const dx = x - p.x;
        const dz = z - (-p.z);
        const dist = dx * dx + dz * dz;
        if (dist < minDist) {
          minDist = dist;
          closestIdx = i;
          closestPoint = p;
        }
      }
      
      return {
        point: closestPoint,
        index: closestIdx,
        distance: Math.sqrt(minDist)
      };
    }
    
    // Fallback
    const pts = this.track.points;
    let minDist = Infinity;
    let closestIdx = 0;
    let closestPoint = null;
    
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const dx = x - p.x;
      const dz = z - (-p.z);
      const dist = dx * dx + dz * dz;
      if (dist < minDist) {
        minDist = dist;
        closestIdx = i;
        closestPoint = p;
      }
    }
    
    return {
      point: closestPoint,
      index: closestIdx,
      distance: Math.sqrt(minDist)
    };
}

  // Check if a position is on the track (within track boundaries)
export function isOnTrack(x, z) {
    if (this.surfaceDetector) {
      return this.surfaceDetector.isOnTrack(x, z);
    }
    // Fallback
    const closest = this.getClosestPointOnTrack(x, z);
    return closest.distance < 8.0;
}

export function isOnSurface(x, z) {
    if (this.surfaceDetector) {
      return this.surfaceDetector.isOnSurface(x, z);
    }
    return this.isOnTrack(x, z);
}

  // Get surface type at a given position
export function getSurfaceAt(x, z) {
    if (this.surfaceDetector) {
      return this.surfaceDetector.getSurfaceAt(x, z);
    }
    // Fallback to distance-based detection
    const closest = this.getClosestPointOnTrack(x, z);
    const dist = closest.distance;
    
    if (dist < 7.0) {
      return 'asphalt';
    } else if (dist < 9.0) {
      return 'sawtooth_kerb';
    } else if (dist < 15.0) {
      return 'grass';
    } else {
      return 'gravel';
    }
}

  // Get elevation and gradient at a given position
export function getElevationAt(x, z) {
    const elevationData = this.track.elevationData;
    if (!elevationData || elevationData.length === 0) {
      return { y: 0, gradient: 0 };
    }

    // Find closest segment
    let minDist = Infinity;
    let closestIdx = 0;
    
    for (let i = 0; i < elevationData.length; i++) {
      const p = elevationData[i];
      const dx = x - p.x;
      const dz = z - p.z;
      const dist = dx * dx + dz * dz;
      if (dist < minDist) {
        minDist = dist;
        closestIdx = i;
      }
    }
    
    const curr = elevationData[closestIdx];
    const next = elevationData[(closestIdx + 1) % elevationData.length];
    const prev = elevationData[(closestIdx - 1 + elevationData.length) % elevationData.length];
    
    // Calculate gradient from prev to next
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const dy = next.y - prev.y;
    const dist = Math.sqrt(dx * dx + dz * dz) || 1;
    const gradient = dy / dist;

    // Tangent direction along the track (normalized prev->next). Returning this lets
    // physics.update apply the slope force along the road's fall line rather than the
    // car's heading (browser parity — see physics.js gradient handling). On a yawed
    // car the heading-based fallback points gravity the wrong way.
    const tangentX = dx / dist;
    const tangentZ = dz / dist;

    return { y: curr.y, gradient, tangentX, tangentZ };
}
  
