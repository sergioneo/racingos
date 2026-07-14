/**
 * track/circuit-geometry.js — polyline resampling & smoothing helpers (resampleOpenPolyline,
 * subdivideClosedPolyline, smoothPointsForRender, smoothElevation, wall-gap interpolation/
 * resampling), extracted verbatim from circuit-loader.js and re-installed on
 * CircuitLoader.prototype via Object.assign. Behaviour-preserving (this-bound).
 */

export function resampleOpenPolyline(points, spacing = 8) {
    if (!points || points.length < 2 || spacing <= 0) return points || [];

    const cumulative = [0];
    for (let i = 1; i < points.length; i++) {
      cumulative.push(cumulative[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
    }

    const total = cumulative[cumulative.length - 1];
    if (total <= spacing) return points.slice();

    const result = [];
    const count = Math.max(2, Math.ceil(total / spacing));
    for (let s = 0; s <= count; s++) {
      const dist = Math.min(total, (s / count) * total);
      let i = 1;
      while (i < cumulative.length && cumulative[i] < dist) i++;
      const prevDist = cumulative[i - 1];
      const nextDist = cumulative[i];
      const t = nextDist > prevDist ? (dist - prevDist) / (nextDist - prevDist) : 0;
      const a = points[i - 1];
      const b = points[i];
      result.push({
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t,
      });
    }

    return result;
}

export function subdivideClosedPolyline(points, maxSpacing = 8) {
    if (!points || points.length < 2 || maxSpacing <= 0) return points || [];

    const result = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const distance = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.ceil(distance / maxSpacing));

      for (let step = 0; step < steps; step++) {
        const t = step / steps;
        result.push({
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t,
          y: a.y + (b.y - a.y) * t,
        });
      }
    }

    if (result.length > 0) {
      result.push({ ...result[0] });
    }

    return result;
}

export function smoothPointsForRender(points) {
    // Create a smoothed copy of points for rendering only
    const n = points.length;
    if (n < 3) return points;
    
    // Find min elevation
    let minY = Infinity;
    for (const p of points) {
      minY = Math.min(minY, p.y);
    }
    
    // Detect narrow sections where track comes close to itself
    const narrowSections = new Set();
    for (let i = 0; i < n; i++) {
      for (let j = i + 25; j < n; j++) {
        const idxDiff = Math.min(j - i, n - (j - i));
        if (idxDiff < 25) continue;
        const dx = points[i].x - points[j].x;
        const dz = points[i].z - points[j].z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist < 40) {
          for (let k = -3; k <= 3; k++) {
            narrowSections.add((i + k + n) % n);
            narrowSections.add((j + k + n) % n);
          }
        }
      }
    }
    
    // Subdivide twice for more points (4x total), track source indices
    let subdivided = [];
    let subdivIndices = [];
    for (let i = 0; i < n; i++) {
      const p1 = points[i];
      const p2 = points[(i + 1) % n];
      subdivided.push(p1);
      subdivIndices.push(i);
      subdivided.push({
        x: (p1.x + p2.x) * 0.5,
        z: (p1.z + p2.z) * 0.5,
        y: (p1.y + p2.y) * 0.5
      });
      subdivIndices.push(i);
    }
    
    // Second subdivision
    const subdivided2 = [];
    const subdivIndices2 = [];
    const m = subdivided.length;
    for (let i = 0; i < m; i++) {
      const p1 = subdivided[i];
      const p2 = subdivided[(i + 1) % m];
      subdivided2.push(p1);
      subdivIndices2.push(subdivIndices[i]);
      subdivided2.push({
        x: (p1.x + p2.x) * 0.5,
        z: (p1.z + p2.z) * 0.5,
        y: (p1.y + p2.y) * 0.5
      });
      subdivIndices2.push(subdivIndices[i]);
    }
    
    // Smooth the subdivided points
    const iterations = 4;
    let current = subdivided2;
    let currentIndices = subdivIndices2;
    const len = current.length;
    
    for (let iter = 0; iter < iterations; iter++) {
      const next = [];
      for (let i = 0; i < len; i++) {
        const prev = current[(i - 1 + len) % len];
        const curr = current[i];
        const nextPt = current[(i + 1) % len];
        const origIdx = currentIndices[i];
        
        // Skip smoothing in narrow sections
        if (narrowSections.has(origIdx)) {
          next.push({ x: curr.x, z: curr.z, y: curr.y });
        } else {
          // Smooth
          next.push({
            x: curr.x * 0.5 + (prev.x + nextPt.x) * 0.25,
            z: curr.z * 0.5 + (prev.z + nextPt.z) * 0.25,
            y: curr.y * 0.5 + (prev.y + nextPt.y) * 0.25
          });
        }
      }
      current = next;
    }
    
    // Ensure minimum elevation
    for (const p of current) {
      if (p.y < minY) p.y = minY;
    }
    
    // Fixed-count subdivision still leaves oversized triangles when authored
    // centerline samples are sparse. Keep render spans short enough that the
    // strip follows corners and does not cut across nearby runoff aprons.
    const renderPoints = this.subdivideClosedPolyline(current, 8);

    console.log(`Track smoothed: ${n} points -> ${renderPoints.length} points`);
    return renderPoints;
}

  // Additional elevation smoothing to remove GPS noise and spikes
export function smoothElevation(points) {
    const maxGradient = 0.08; // 8% max grade (realistic for racing circuits)
    const iterations = 2;
    const n = points.length;
    
    for (let iter = 0; iter < iterations; iter++) {
      for (let i = 0; i < n; i++) {
        const prev = points[(i - 1 + n) % n];
        const curr = points[i];
        const next = points[(i + 1) % n];
        
        // Check gradients to neighbors
        const dx1 = curr.x - prev.x;
        const dz1 = curr.z - prev.z;
        const len1 = Math.sqrt(dx1*dx1 + dz1*dz1) || 1;
        const grad1 = (curr.y - prev.y) / len1;
        
        const dx2 = next.x - curr.x;
        const dz2 = next.z - curr.z;
        const len2 = Math.sqrt(dx2*dx2 + dz2*dz2) || 1;
        const grad2 = (next.y - curr.y) / len2;
        
        // If either gradient exceeds max, smooth this point
        if (Math.abs(grad1) > maxGradient || Math.abs(grad2) > maxGradient) {
          curr.y = curr.y * 0.7 + (prev.y + next.y) * 0.15;
        }
      }
    }
    return points;
}

export function _interpolateWallGaps(values) {
    const n = values.length;
    const result = new Float64Array(n);
    const specified = [];
    for (let i = 0; i < n; i++) {
      if (values[i] > 0) specified.push(i);
    }
    if (specified.length === 0) return result;
    if (specified.length === 1) {
      result[specified[0]] = values[specified[0]];
      return result;
    }
    for (let k = 0; k < specified.length - 1; k++) {
      const iA = specified[k];
      const iB = specified[k + 1];
      const vA = values[iA];
      const vB = values[iB];
      for (let i = iA; i <= iB; i++) {
        const t = (i - iA) / (iB - iA);
        result[i] = vA + (vB - vA) * t;
      }
    }
    return result;
}

export function _resampleToSmoothed(origValues, origPoints, smoothedPoints) {
    const nOrig = origPoints.length;
    const nSmooth = smoothedPoints.length;
    const origCum = new Float64Array(nOrig + 1);
    for (let i = 0; i < nOrig; i++) {
      const a = origPoints[i];
      const b = origPoints[(i + 1) % nOrig];
      origCum[i + 1] = origCum[i] + Math.hypot(b.x - a.x, b.z - a.z);
    }
    const origTotal = origCum[nOrig];
    const smoothCum = new Float64Array(nSmooth + 1);
    for (let i = 0; i < nSmooth; i++) {
      const a = smoothedPoints[i];
      const b = smoothedPoints[(i + 1) % nSmooth];
      smoothCum[i + 1] = smoothCum[i] + Math.hypot(b.x - a.x, b.z - a.z);
    }
    const smoothTotal = smoothCum[nSmooth];
    const result = new Float64Array(nSmooth);
    let origIdx = 0;
    for (let i = 0; i < nSmooth; i++) {
      const t = smoothCum[i] / smoothTotal;
      const origDist = t * origTotal;
      while (origIdx < nOrig - 1 && origCum[origIdx + 1] < origDist) origIdx++;
      const segLen = origCum[origIdx + 1] - origCum[origIdx];
      const frac = segLen > 0 ? (origDist - origCum[origIdx]) / segLen : 0;
      const iA = origIdx;
      const iB = (origIdx + 1) % nOrig;
      result[i] = origValues[iA] + (origValues[iB] - origValues[iA]) * frac;
    }
    return result;
}

export function _resampleWallGapsToSmoothed(origValues, rawValues, origPoints, smoothedPoints) {
    const result = this._resampleToSmoothed(origValues, origPoints, smoothedPoints);
    const specified = [];
    for (let i = 0; i < rawValues.length; i++) {
      if (rawValues[i] > 0) specified.push(i);
    }
    if (specified.length === 0) return result;

    const nOrig = origPoints.length;
    const origCum = new Float64Array(nOrig + 1);
    for (let i = 0; i < nOrig; i++) {
      const a = origPoints[i];
      const b = origPoints[(i + 1) % nOrig];
      origCum[i + 1] = origCum[i] + Math.hypot(b.x - a.x, b.z - a.z);
    }

    const nSmooth = smoothedPoints.length;
    const smoothCum = new Float64Array(nSmooth + 1);
    for (let i = 0; i < nSmooth; i++) {
      const a = smoothedPoints[i];
      const b = smoothedPoints[(i + 1) % nSmooth];
      smoothCum[i + 1] = smoothCum[i] + Math.hypot(b.x - a.x, b.z - a.z);
    }

    const origTotal = origCum[nOrig];
    const smoothTotal = smoothCum[nSmooth];
    const firstSpecifiedDistance = origCum[specified[0]];
    const lastSpecifiedDistance = origCum[specified[specified.length - 1]];

    for (let i = 0; i < nSmooth; i++) {
      const origDist = smoothTotal > 0
        ? (smoothCum[i] / smoothTotal) * origTotal
        : 0;
      if (origDist < firstSpecifiedDistance || origDist > lastSpecifiedDistance) {
        result[i] = 0;
      }
    }

    return result;
}
