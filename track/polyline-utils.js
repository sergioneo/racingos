function clonePoint(point) {
  return { ...point };
}

function defaultInterpolate(a, b, t) {
  return {
    ...a,
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t,
  };
}

export function densifyPolyline(points, maxGap = 3, options = {}) {
  if (!Array.isArray(points) || points.length < 2 || maxGap <= 0) return Array.isArray(points) ? points.map(clonePoint) : [];

  const closed = options.closed !== false;
  const interpolate = options.interpolate || defaultInterpolate;
  const result = [];
  const limit = closed ? points.length : points.length - 1;

  for (let i = 0; i < limit; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    result.push(clonePoint(a));

    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const dy = (b.y || 0) - (a.y || 0);
    const dist = Math.hypot(dx, dz);
    if (dist <= maxGap) continue;

    const steps = Math.ceil(dist / maxGap);
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      result.push(interpolate(a, b, t, { dx, dz, dy, dist }));
    }
  }

  if (!closed) {
    result.push(clonePoint(points[points.length - 1]));
  }

  return result;
}

export function densifyOpenPolyline(points, maxGap = 3, options = {}) {
  return densifyPolyline(points, maxGap, { ...options, closed: false });
}

export function densifyClosedPolyline(points, maxGap = 3, options = {}) {
  return densifyPolyline(points, maxGap, { ...options, closed: true });
}

export function smoothClosedPolyline(points, iterations = 1, weight = 0.5) {
  if (!Array.isArray(points) || points.length < 3 || iterations <= 0) {
    return Array.isArray(points) ? points.map(clonePoint) : [];
  }

  let current = points.map(clonePoint);
  const clampedWeight = Math.max(0.05, Math.min(0.95, weight));

  for (let iter = 0; iter < iterations; iter++) {
    const next = [];
    const n = current.length;
    for (let i = 0; i < n; i++) {
      const prev = current[(i - 1 + n) % n];
      const curr = current[i];
      const nextPt = current[(i + 1) % n];
      next.push({
        ...curr,
        x: curr.x * clampedWeight + (prev.x + nextPt.x) * ((1 - clampedWeight) / 2),
        z: curr.z * clampedWeight + (prev.z + nextPt.z) * ((1 - clampedWeight) / 2),
        y: (curr.y || 0) * clampedWeight + ((prev.y || 0) + (nextPt.y || 0)) * ((1 - clampedWeight) / 2),
      });
    }
    current = next;
  }

  return current;
}

export function smoothOpenPolyline(points, iterations = 1, weight = 0.5) {
  if (!Array.isArray(points) || points.length < 3 || iterations <= 0) {
    return Array.isArray(points) ? points.map(clonePoint) : [];
  }

  let current = points.map(clonePoint);
  const clampedWeight = Math.max(0.05, Math.min(0.95, weight));

  for (let iter = 0; iter < iterations; iter++) {
    const next = current.map(clonePoint);
    const n = current.length;
    for (let i = 1; i < n - 1; i++) {
      const prev = current[i - 1];
      const curr = current[i];
      const nextPt = current[i + 1];
      next[i] = {
        ...curr,
        x: curr.x * clampedWeight + (prev.x + nextPt.x) * ((1 - clampedWeight) / 2),
        z: curr.z * clampedWeight + (prev.z + nextPt.z) * ((1 - clampedWeight) / 2),
        y: (curr.y || 0) * clampedWeight + ((prev.y || 0) + (nextPt.y || 0)) * ((1 - clampedWeight) / 2),
      };
    }
    current = next;
  }

  return current;
}

/**
 * Compute per-point centerline normals and the left/right edge points at a fixed
 * half-width, using an averaged-tangent perpendicular (smooths sharp vertices).
 * Shared by track/barriers.js (_buildTrackEdges, headless path) and track/mesh.js
 * (createTrackMesh, browser path) so the load-bearing edge geometry — which seeds barrier
 * placement and therefore the simulation — stays identical between them.
 * @returns {{ normals: {nx:number,nz:number}[], leftPoints: {x,z,y}[], rightPoints: {x,z,y}[] }}
 */
// leftHalfArr/rightHalfArr (optional, per-point) give asymmetric/variable width —
// e.g. from surveyed trackWidthReference cross-sections; fall back to uniform halfWidth.
export function computeCenterlineEdges(points, halfWidth, leftHalfArr = null, rightHalfArr = null) {
  const normals = [];
  const leftPoints = [];
  const rightPoints = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const next = points[(i + 1) % points.length];
    const prev = points[(i - 1 + points.length) % points.length];
    const dx1 = p.x - prev.x;
    const dz1 = p.z - prev.z;
    const len1 = Math.sqrt(dx1 * dx1 + dz1 * dz1) || 1;
    const dx2 = next.x - p.x;
    const dz2 = next.z - p.z;
    const len2 = Math.sqrt(dx2 * dx2 + dz2 * dz2) || 1;
    const avgDx = dx1 / len1 + dx2 / len2;
    const avgDz = dz1 / len1 + dz2 / len2;
    const avgLen = Math.sqrt(avgDx * avgDx + avgDz * avgDz) || 1;
    const nx = -avgDz / avgLen;
    const nz = avgDx / avgLen;
    const lh = leftHalfArr ? leftHalfArr[i] : halfWidth;
    const rh = rightHalfArr ? rightHalfArr[i] : halfWidth;
    normals.push({ nx, nz });
    leftPoints.push({ x: p.x + nx * lh, z: p.z + nz * lh, y: p.y });
    rightPoints.push({ x: p.x - nx * rh, z: p.z - nz * rh, y: p.y });
  }
  return { normals, leftPoints, rightPoints };
}
