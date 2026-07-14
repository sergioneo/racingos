import { getBarrierGrid, queryBarrierSegments } from '../sim-core/barrier-grid.js';

function computeCurvaturePenalty(curvatures, i) {
  const n = curvatures.length;
  const curr = Math.abs(curvatures[i]);
  const prev = Math.abs(curvatures[(i - 1 + n) % n]);
  const next = Math.abs(curvatures[(i + 1) % n]);
  
  // Penalize high curvature (tight corners)
  const highCurvPenalty = curr > 0.05 ? (curr - 0.05) * 2 : 0;
  
  // Penalize rapid curvature changes (jerky steering) - reduced to allow racing lines
  const curvChange = Math.abs(curr - prev) + Math.abs(next - curr);
  const smoothnessPenalty = curvChange * 0.2;
  
  return highCurvPenalty + smoothnessPenalty;
}

/**
 * Penalty for steering rate changes (second derivative of curvature)
 */
function computeSteeringPenalty(curvatures, i) {
  const n = curvatures.length;
  const curr = curvatures[i];
  const prev = curvatures[(i - 1 + n) % n];
  const next = curvatures[(i + 1) % n];
  
  // Second derivative of curvature = steering rate change
  const steeringAccel = Math.abs(next - 2 * curr + prev);
  return steeringAccel * 0.3;
}

/**
 * Penalty for proximity to walls/barriers
 */
function computeWallRiskPenalty(waypoint, barriers, i, waypointMeta) {
  if (!barriers || !waypointMeta) return 0;
  
  const meta = waypointMeta[i];
  if (!meta) return 0;
  
  // Use precomputed barrier distance and wall risk
  const barrierDist = meta.barrierDist;
  const wallRisk = meta.wallRisk;
  
  // Exponential penalty for being close to walls
  if (barrierDist < 3.0) {
    return Math.pow(3.0 - barrierDist, 2) * 10;
  }
  
  // Linear penalty for wall risk
  return wallRisk * 2;
}

/**
 * Convert authored track edges into the same world coordinate system used by
 * racing-line waypoints.
 */
export function prepareTrackLimits(trackLimits) {
  if (!trackLimits) return null;

  let leftWorld = trackLimits.leftWorld;
  let rightWorld = trackLimits.rightWorld;
  let polygon = trackLimits.polygon;

  if (!polygon || !leftWorld || !rightWorld) {
    if (!trackLimits.leftPoints || !trackLimits.rightPoints) return null;

    const toWorld = (p) => ({
      x: p.x,
      z: trackLimits.worldCoordinates ? p.z : -p.z
    });
    leftWorld = trackLimits.leftPoints.map(toWorld);
    rightWorld = trackLimits.rightPoints.map(toWorld);
    polygon = leftWorld.concat([...rightWorld].reverse());
  }

  if (trackLimits.crossingBins) return trackLimits;
  const index = buildPolygonIndex(polygon);

  return {
    leftWorld,
    rightWorld,
    polygon,
    ...index,
    carHalfWidth: trackLimits.carHalfWidth ?? 1.0,
  };
}

function buildPolygonIndex(polygon) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of polygon) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }

  const binCount = 256;
  const binSize = Math.max((maxZ - minZ) / binCount, 1);
  const crossingBins = Array.from({ length: binCount }, () => []);

  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.z === b.z) continue;

    const edgeMinZ = Math.min(a.z, b.z);
    const edgeMaxZ = Math.max(a.z, b.z);
    const startBin = Math.max(0, Math.floor((edgeMinZ - minZ) / binSize));
    const endBin = Math.min(binCount - 1, Math.floor((edgeMaxZ - minZ) / binSize));
    const edge = { ax: a.x, az: a.z, bx: b.x, bz: b.z };
    for (let bin = startBin; bin <= endBin; bin++) {
      crossingBins[bin].push(edge);
    }
  }

  return { bounds: { minX, maxX, minZ, maxZ }, crossingBins, binMinZ: minZ, binSize };
}

function pointInPolygon(x, z, polygon) {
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

export function isInsideTrackLimits(x, z, trackLimits) {
  const bounds = trackLimits.bounds;
  if (bounds && (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ)) {
    return false;
  }

  if (!trackLimits.crossingBins) return pointInPolygon(x, z, trackLimits.polygon);

  const bin = Math.max(
    0,
    Math.min(
      trackLimits.crossingBins.length - 1,
      Math.floor((z - trackLimits.binMinZ) / trackLimits.binSize)
    )
  );
  let inside = false;
  for (const edge of trackLimits.crossingBins[bin]) {
    const intersect = ((edge.az > z) !== (edge.bz > z)) &&
      (x < (edge.bx - edge.ax) * (z - edge.az) / (edge.bz - edge.az) + edge.ax);
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distanceToTrackEdge(x, z, trackLimits) {
  let minDist = Infinity;
  for (const edge of [trackLimits.leftWorld, trackLimits.rightWorld]) {
    const n = edge.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const dist = pointToSegmentDist(x, z, edge[i].x, edge[i].z, edge[j].x, edge[j].z).dist;
      if (dist < minDist) minDist = dist;
    }
  }
  return minDist;
}

export function closestTrackEdgeVector(x, z, trackLimits) {
  let best = { dist: Infinity, nx: 0, nz: 0 };
  for (const edge of [trackLimits.leftWorld, trackLimits.rightWorld]) {
    const n = edge.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const dist = pointToSegmentDist(x, z, edge[i].x, edge[i].z, edge[j].x, edge[j].z);
      if (dist.dist < best.dist) best = dist;
    }
  }
  return best;
}

/**
 * Penalty for planning a line outside legal track limits.
 * A center point just outside the line may still have wheels in bounds; once
 * the center is more than half a car width out, all wheels are out.
 */
function computeTrackLimitsPenalty(waypoint, trackLimits) {
  if (!trackLimits || !trackLimits.polygon) return 0;
  if (isInsideTrackLimits(waypoint.x, waypoint.z, trackLimits)) return 0;

  const outsideDist = distanceToTrackEdge(waypoint.x, waypoint.z, trackLimits);
  const allWheelsOut = Math.max(0, outsideDist - trackLimits.carHalfWidth);
  if (allWheelsOut <= 0) {
    return outsideDist * 5;
  }

  return 50000 + allWheelsOut * allWheelsOut * 20000;
}

/**
 * Penalty for going too close to barriers.
 */
function computeBarrierLimitsPenalty(waypoint, barriers, waypointMeta = null) {
  if (waypointMeta?.barrierDist !== undefined) {
    const dist = waypointMeta.barrierDist;
    return dist < 1.0 ? 1000 * (1.0 - dist) : 0;
  }

  if (!barriers) return 0;

  const barrier = findClosestBarrier(waypoint.x, waypoint.z, barriers);
  if (barrier.dist < 1.0) {
    return 1000 * (1.0 - barrier.dist);
  }

  return 0;
}

/**
 * Evaluate a racing line and compute lap time + penalties
 * Phase 1: Infrastructure for lap-time optimization
 * 
 * @param {Object} racingLine - Racing line object from createRacingLine()
 * @param {Object} barriers - Optional barrier colliders for penalty calculation
 * @param {Object} carModel - Optional car physics parameters
 * @returns {Object} Evaluation results with lapTime, penalties, and totalScore
 */
export function evaluateLine(racingLine, barriers = null, carModel = null, options = {}) {
  const waypoints = racingLine.waypoints;
  const curvatures = racingLine.curvatures;
  const segmentLengths = racingLine.segmentLengths;
  const speeds = racingLine.targetSpeeds;
  const waypointMeta = racingLine.waypointMeta;
  const trackLimits = prepareTrackLimits(options.trackLimits || racingLine.trackLimits);
  const n = waypoints.length;
  
  // 1. Lap time calculation: sum(segmentLength / speed)
  let lapTime = 0;
  for (let i = 0; i < n; i++) {
    lapTime += segmentLengths[i] / Math.max(speeds[i], 1);
  }
  
  // 2. Penalty calculations
  let curvaturePenalty = 0;
  let steeringPenalty = 0;
  let wallPenalty = 0;
  let limitsPenalty = 0;
  
  for (let i = 0; i < n; i++) {
    curvaturePenalty += computeCurvaturePenalty(curvatures, i);
    steeringPenalty += computeSteeringPenalty(curvatures, i);
    
    if (barriers && waypointMeta) {
      wallPenalty += computeWallRiskPenalty(waypoints[i], barriers, i, waypointMeta);
    }
    
    limitsPenalty += computeBarrierLimitsPenalty(waypoints[i], barriers, waypointMeta?.[i]);
    limitsPenalty += computeTrackLimitsPenalty(waypoints[i], trackLimits);
  }
  
  // Normalize penalties by number of waypoints
  curvaturePenalty /= n;
  steeringPenalty /= n;
  wallPenalty /= n;
  limitsPenalty /= n;
  
  const totalPenalties = curvaturePenalty + steeringPenalty + wallPenalty + limitsPenalty;
  
  // 3. Total score (lap time dominates, penalties are small)
  const penaltyWeight = 0.1;  // Penalties should be ~0.1-1% of lap time for good lines
  const totalScore = lapTime + penaltyWeight * totalPenalties;
  
  return {
    lapTime,
    penalties: {
      curvature: curvaturePenalty,
      steering: steeringPenalty,
      wallRisk: wallPenalty,
      trackLimits: limitsPenalty,
      total: totalPenalties
    },
    totalScore,
    // Additional metrics for debugging
    avgSpeed: racingLine.totalLength / lapTime,
    maxSpeed: Math.max(...speeds),
    minSpeed: Math.min(...speeds),
    waypointCount: n,
    totalLength: racingLine.totalLength
  };
}

/**
 * Classify waypoints by corner type and phase using curvature data.
 * Populates cornerType and cornerPhase on each waypointMeta entry.
 */
export function classifyWaypointCorners(waypointMeta, curvatures, signedCurvatures, segmentLengths) {
  const n = curvatures.length;
  if (!waypointMeta || n === 0) return;

  // Precompute cumulative distances for distance-based lookups
  const cumDist = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    cumDist[i + 1] = cumDist[i] + (segmentLengths[i] || 5);
  }

  // Helper: distance between two indices (forward, wrapping)
  function distBetween(a, b) {
    if (b >= a) return cumDist[b] - cumDist[a];
    return (cumDist[n] - cumDist[a]) + cumDist[b];
  }

  // Step 1: Identify corner regions (curvature > threshold)
  const cornerThreshold = 0.002;
  const inCorner = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    inCorner[i] = curvatures[i] > cornerThreshold ? 1 : 0;
  }

  // Step 2: Detect chicanes — two opposite-direction turns within ~60m
  // Look for sign changes in signedCurvature where both sides have significant curvature
  // Tight thresholds to only catch real chicanes (sharp direction reversals),
  // not gentle S-curves or multi-apex complexes
  const chicaneFlags = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (curvatures[i] < 0.012) continue; // Need sharp curvature for chicane apex
    const sign_i = Math.sign(signedCurvatures[i]);
    if (sign_i === 0) continue;

    // Scan forward for opposite sign within 60m (tighter than 80m)
    let scanDist = 0;
    for (let k = 1; k < n && scanDist < 60; k++) {
      const j = (i + k) % n;
      scanDist += segmentLengths[(i + k - 1) % n] || 5;
      if (curvatures[j] < 0.012) continue;
      const sign_j = Math.sign(signedCurvatures[j]);
      if (sign_j !== 0 && sign_j !== sign_i) {
        // Found opposite turn within range — only mark waypoints with significant curvature
        let d = 0;
        for (let m = 0; d < scanDist + 10 && m < n; m++) {
          const idx = (i + m) % n;
          // Higher threshold: only flag waypoints that are actually turning hard
          if (curvatures[idx] > 0.006) {
            chicaneFlags[idx] = 1;
          }
          d += segmentLengths[(i + m) % n] || 5;
        }
        break;
      }
    }
  }

  // Step 3: Classify each waypoint
  for (let i = 0; i < n; i++) {
    const absCurv = curvatures[i];
    const meta = waypointMeta[i];

    // Default: no corner
    meta.cornerType = null;
    meta.cornerPhase = null;

    if (absCurv < cornerThreshold) continue;

    // Determine corner phase based on curvature gradient
    const prevCurv = curvatures[(i - 1 + n) % n];
    const nextCurv = curvatures[(i + 1) % n];
    const curvIncreasing = absCurv > prevCurv + 0.0003;
    const curvDecreasing = absCurv > nextCurv + 0.0003;
    const isPeak = absCurv >= prevCurv && absCurv >= nextCurv;

    if (isPeak || (absCurv >= prevCurv - 0.0002 && absCurv >= nextCurv - 0.0002)) {
      meta.cornerPhase = 'apex';
    } else if (curvIncreasing) {
      meta.cornerPhase = 'entry';
    } else if (curvDecreasing) {
      meta.cornerPhase = 'exit';
    } else {
      meta.cornerPhase = 'apex';
    }

    // Chicane detection
    if (chicaneFlags[i]) {
      meta.cornerType = 'chicane';
      continue;
    }

    // Hairpin: very high curvature
    if (absCurv > 0.015) {
      meta.cornerType = 'hairpin';
      continue;
    }

    // Sweeper: moderate curvature sustained over many waypoints (>100m)
    if (absCurv >= 0.003 && absCurv <= 0.008) {
      // Check how many consecutive waypoints have similar curvature
      let sweepDist = 0;
      let sweepCount = 0;
      for (let k = -20; k <= 20; k++) {
        const j = (i + k + n) % n;
        if (curvatures[j] >= 0.002 && curvatures[j] <= 0.01) {
          sweepCount++;
          sweepDist += segmentLengths[j] || 5;
        }
      }
      if (sweepDist > 100) {
        meta.cornerType = 'sweeper';
        continue;
      }
    }

    // Late apex: curvature increases toward exit (asymmetric)
    if (absCurv > 0.004) {
      // Look ahead and behind to determine asymmetry
      let curvBefore = 0, curvAfter = 0;
      const window = 8;
      for (let k = 1; k <= window; k++) {
        curvBefore += curvatures[(i - k + n) % n];
        curvAfter += curvatures[(i + k) % n];
      }
      // Late apex: more curvature after the current point than before
      if (curvAfter > curvBefore * 1.3 && curvAfter / window > 0.003) {
        meta.cornerType = 'late_apex';
        continue;
      }
    }

    // Medium: moderate curvature that doesn't fit other categories
    if (absCurv > 0.003) {
      meta.cornerType = 'medium';
    }
  }
}

function pointToSegmentDist(px, pz, ax, az, bx, bz) {
  const abx = bx - ax, abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 0.0001) {
    const dx = px - ax, dz = pz - az;
    const d = Math.sqrt(dx * dx + dz * dz);
    return { dist: d, nx: d > 0 ? dx / d : 0, nz: d > 0 ? dz / d : 0 };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  const cx = ax + t * abx, cz = az + t * abz;
  const dx = px - cx, dz = pz - cz;
  const d = Math.sqrt(dx * dx + dz * dz);
  return { dist: d, nx: d > 0 ? dx / d : 0, nz: d > 0 ? dz / d : 0 };
}

// Reusable candidate-index scratch for the grid-accelerated nearest search.
const _fcbCand = [];

// Find closest barrier to a point. Grid-accelerated nearest search (expanding box over
// the shared sim-core barrier grid) — BIT-IDENTICAL to the old full O(segments) scan.
// A box of half-extent `h` returns EVERY segment within Euclidean distance h of the
// point (closest point lies in the box → its AABB overlaps → returned), so once the
// best found is <= h it is provably the global closest. Candidates are tested in
// ascending index order (strict <), and left before right, exactly matching the brute
// loop's tie-breaking. (This is hot: ~5 calls/AI-car/frame.)
export function findClosestBarrier(px, pz, barriers) {
  let best = { dist: Infinity, nx: 0, nz: 0 };
  for (const side of [barriers.left, barriers.right]) {
    if (!side || side.length === 0) continue;
    const pts = side;
    const n = pts.length;
    const grid = getBarrierGrid(pts, true); // findClosestBarrier treats both sides as loops
    const cell = grid.cell;
    let sideBest = { dist: Infinity, nx: 0, nz: 0 };
    for (let r = 1; ; r++) {
      const half = r * cell;
      const cn = queryBarrierSegments(grid, px - half, pz - half, px + half, pz + half, _fcbCand);
      sideBest = { dist: Infinity, nx: 0, nz: 0 };
      for (let k = 0; k < cn; k++) {
        const i = _fcbCand[k];
        const j = (i + 1) % n;
        const rr = pointToSegmentDist(px, pz, pts[i].x, pts[i].z, pts[j].x, pts[j].z);
        if (rr.dist < sideBest.dist) sideBest = rr;
      }
      // Complete once the closest found lies within the fully-covered radius `half`
      // (every segment with dist <= half was returned). Cap guards degenerate inputs.
      if (sideBest.dist <= half || half > 1e5) break;
    }
    if (sideBest.dist < best.dist) best = sideBest; // left-before-right strict-< tie-break
  }
  return best;
}
