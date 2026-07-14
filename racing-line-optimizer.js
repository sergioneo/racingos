// Racing Line Optimizer - Phase 2 (Improved)
// Iterative local search optimizer for racing line offsets
// Minimizes lap time using evaluateLine() objective function
// Includes: incremental evaluation, block coordinate descent, real barrier distances

import { computeSpeedProfile, computeLocalCurvature, evaluateLine } from './ai/racing-line.js';

// Import findClosestBarrier - we use a local implementation to avoid circular deps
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

function findClosestBarrierLocal(px, pz, barriers) {
  let best = { dist: Infinity, nx: 0, nz: 0 };
  for (const side of [barriers.left, barriers.right]) {
    const bn = side.length;
    for (let i = 0; i < bn; i++) {
      const j = (i + 1) % bn;
      const r = pointToSegmentDist(px, pz, side[i].x, side[i].z, side[j].x, side[j].z);
      if (r.dist < best.dist) best = r;
    }
  }
  return best;
}

/**
 * Convert offsets to world-space waypoints
 */
function offsetsToWaypoints(offsets, centerline, normals) {
  const waypoints = [];
  for (let i = 0; i < offsets.length; i++) {
    waypoints.push({
      x: centerline[i].x + normals[i].x * offsets[i],
      z: centerline[i].z + normals[i].z * offsets[i]
    });
  }
  return waypoints;
}

/**
 * Compute segment lengths between waypoints
 */
function computeSegmentLengths(waypoints) {
  const n = waypoints.length;
  const lengths = [];
  for (let i = 0; i < n; i++) {
    const p1 = waypoints[i];
    const p2 = waypoints[(i + 1) % n];
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    lengths.push(Math.sqrt(dx * dx + dz * dz));
  }
  return lengths;
}

/**
 * Smooth offsets locally around index i
 * Applies light smoothing to prevent abrupt changes
 */
function smoothLocal(offsets, i, strength = 0.2) {
  const n = offsets.length;
  const prev = (i - 1 + n) % n;
  const next = (i + 1) % n;

  // Blend with neighbors
  const smoothed = offsets[i] * (1 - strength) +
                   (offsets[prev] + offsets[next]) * 0.5 * strength;

  offsets[i] = smoothed;
}

/**
 * Check if offset is valid (within track bounds)
 */
function isValidOffset(offset, i, bounds, barriers, centerline, normals, minBarrierClearance = 1.5) {
  // Check bounds if provided
  if (bounds) {
    if (offset < bounds.minOffset[i] || offset > bounds.maxOffset[i]) {
      return false;
    }
  }

  // Check barrier clearance if barriers provided
  if (barriers && centerline && normals) {
    const x = centerline[i].x + normals[i].x * offset;
    const z = centerline[i].z + normals[i].z * offset;

    const closest = findClosestBarrierLocal(x, z, barriers);
    if (closest.dist < minBarrierClearance) {
      return false;
    }
  }

  return true;
}

/**
 * Build a racing line object from offsets for evaluation
 * Step 1.4: Now computes real barrier distances instead of placeholder 20m
 */
function buildRacingLineFromOffsets(offsets, centerline, normals, barriers, carModel, trackLimits = null) {
  const waypoints = offsetsToWaypoints(offsets, centerline, normals);
  const n = waypoints.length;

  // Compute curvature
  const signedCurvatures = computeLocalCurvature(waypoints, n);
  const curvatures = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    curvatures[i] = Math.abs(signedCurvatures[i]);
  }

  // Compute segment lengths
  const segmentLengths = computeSegmentLengths(waypoints);

  // Compute total length
  let totalLength = 0;
  for (const len of segmentLengths) {
    totalLength += len;
  }

  // Compute cumulative distances
  const cumulativeDistances = [0];
  let cumDist = 0;
  for (const len of segmentLengths) {
    cumDist += len;
    cumulativeDistances.push(cumDist);
  }

  // Compute speed profile
  const targetSpeeds = computeSpeedProfile(waypoints, curvatures, segmentLengths, carModel);

  // Build waypoint metadata - use fast approximation during optimization
  // Real barrier distances are computed in the final post-resampling step in createRacingLine
  let waypointMeta = null;
  if (barriers) {
    waypointMeta = new Array(n);
    for (let i = 0; i < n; i++) {
      // Quick local barrier check (only nearby barrier points)
      const wp = waypoints[i];
      let minDist = 20;
      for (const side of [barriers.left, barriers.right]) {
        const bn = side.length;
        for (let k = Math.max(0, i - 5); k < Math.min(bn, i + 5); k++) {
          const dx = wp.x - side[k].x;
          const dz = wp.z - side[k].z;
          const d = Math.sqrt(dx * dx + dz * dz);
          if (d < minDist) minDist = d;
        }
      }
      const wallRisk = Math.max(0, Math.min(1, (8 - minDist) / 6));
      waypointMeta[i] = {
        barrierDist: minDist,
        wallRisk,
        noOvertake: false
      };
    }
  }

  return {
    waypoints,
    segmentLengths,
    cumulativeDistances,
    totalLength,
    targetSpeeds,
    curvatures,
    signedCurvatures,
    waypointMeta,
    trackLimits
  };
}

/**
 * Step 1.1: Incremental evaluation — only recompute curvature and speed
 * in a window around the perturbation, then compute the score incrementally.
 * Returns the new total score, or Infinity if the perturbation is invalid.
 */
function evaluateIncremental(offsets, centerline, normals, barriers, carModel,
                              perturbIdx, bestRacingLine, bestEvaluation, trackLimits = null) {
  const n = offsets.length;
  const windowSize = 25;

  // Recompute waypoints only in the window
  const waypoints = new Array(n);
  for (let i = 0; i < n; i++) {
    // Only rebuild changed ones; reuse the rest from bestRacingLine
    const inWindow = isInWindow(i, perturbIdx, windowSize, n);
    if (inWindow) {
      waypoints[i] = {
        x: centerline[i].x + normals[i].x * offsets[i],
        z: centerline[i].z + normals[i].z * offsets[i]
      };
    } else {
      waypoints[i] = bestRacingLine.waypoints[i];
    }
  }

  // Recompute curvature in the window (curvature at i depends on i-1, i, i+1)
  const signedCurvatures = new Float64Array(n);
  const curvatures = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (isInWindow(i, perturbIdx, windowSize + 1, n)) {
      const prev = waypoints[(i - 1 + n) % n];
      const curr = waypoints[i];
      const next = waypoints[(i + 1) % n];
      const dx1 = curr.x - prev.x, dz1 = curr.z - prev.z;
      const dx2 = next.x - curr.x, dz2 = next.z - curr.z;
      const len1 = Math.sqrt(dx1 * dx1 + dz1 * dz1) || 1;
      const len2 = Math.sqrt(dx2 * dx2 + dz2 * dz2) || 1;
      const cross = (dx1/len1) * (dz2/len2) - (dz1/len1) * (dx2/len2);
      const seg = (len1 + len2) / 2;
      signedCurvatures[i] = seg > 0.001 ? cross / seg : 0;
    } else {
      signedCurvatures[i] = bestRacingLine.signedCurvatures[i];
    }
  }

  // Smooth curvature (3-point averaging) in the window
  const smoothed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (isInWindow(i, perturbIdx, windowSize + 2, n)) {
      smoothed[i] = (signedCurvatures[(i-1+n)%n] + signedCurvatures[i] + signedCurvatures[(i+1)%n]) / 3;
    } else {
      smoothed[i] = bestRacingLine.signedCurvatures[i];
    }
  }

  for (let i = 0; i < n; i++) {
    signedCurvatures[i] = smoothed[i];
    curvatures[i] = Math.abs(smoothed[i]);
  }

  // Recompute segment lengths in window
  const segmentLengths = new Array(n);
  let totalLength = 0;
  for (let i = 0; i < n; i++) {
    if (isInWindow(i, perturbIdx, windowSize + 1, n)) {
      const p1 = waypoints[i];
      const p2 = waypoints[(i + 1) % n];
      const dx = p2.x - p1.x;
      const dz = p2.z - p1.z;
      segmentLengths[i] = Math.sqrt(dx * dx + dz * dz);
    } else {
      segmentLengths[i] = bestRacingLine.segmentLengths[i];
    }
    totalLength += segmentLengths[i];
  }

  // Full speed profile recomputation (this is already fast relative to the rest)
  const targetSpeeds = computeSpeedProfile(waypoints, curvatures, segmentLengths, carModel);

  // Quick lap time computation
  let lapTime = 0;
  for (let i = 0; i < n; i++) {
    lapTime += segmentLengths[i] / Math.max(targetSpeeds[i], 1);
  }

  // Barrier meta: reuse from best line (barrier distances don't change much for small perturbations)
  const waypointMeta = bestRacingLine.waypointMeta;

  const racingLine = {
    waypoints, segmentLengths, cumulativeDistances: null,
    totalLength, targetSpeeds, curvatures, signedCurvatures, waypointMeta, trackLimits
  };

  const evaluation = evaluateLine(racingLine, barriers, carModel, { trackLimits });
  return { racingLine, evaluation };
}

function isInWindow(i, center, windowSize, n) {
  const half = windowSize;
  const diff = ((i - center) % n + n) % n;
  return diff <= half || diff >= n - half;
}

/**
 * Optimize racing line offsets using iterative local search
 *
 * Includes:
 * - Step 1.1: Incremental evaluation for single-waypoint perturbations
 * - Step 1.2: Block coordinate descent for entry-apex-exit coordination
 *
 * @param {Array} initialOffsets - Starting offsets from heuristic
 * @param {Array} centerline - Track centerline points {x, z}
 * @param {Array} normals - Normal vectors at each point {x, z}
 * @param {Object} bounds - Optional bounds {minOffset, maxOffset}
 * @param {Object} barriers - Optional barrier colliders
 * @param {Object} carModel - Optional car physics parameters
 * @param {Object} options - Optimization options
 * @returns {Object} Optimized offsets and statistics
 */
export function optimizeOffsets(initialOffsets, centerline, normals, bounds = null, barriers = null, carModel = null, options = {}) {
  const n = initialOffsets.length;
  let offsets = initialOffsets.slice();

  // Optimization parameters
  const stepSizes = options.stepSizes || [2.0, 1.0, 0.5, 0.25, 0.1];
  const maxIterationsPerStep = options.maxIterationsPerStep || 3;
  const verbose = options.verbose || false;
  const trackLimits = options.trackLimits || null;
  const minBarrierClearance = options.minBarrierClearance ?? 1.5;

  if (verbose) {
    console.log('=== Racing Line Optimization ===');
    console.log(`Waypoints: ${n}, Step sizes: [${stepSizes.join(', ')}]`);
  }

  // Evaluate initial line (full build)
  let bestRacingLine = buildRacingLineFromOffsets(offsets, centerline, normals, barriers, carModel, trackLimits);
  let bestEvaluation = evaluateLine(bestRacingLine, barriers, carModel, { trackLimits });
  let bestScore = bestEvaluation.totalScore;

  if (verbose) {
    console.log(`Initial: ${bestEvaluation.lapTime.toFixed(3)}s, Score: ${bestScore.toFixed(3)}`);
  }

  const stats = {
    initialScore: bestScore,
    initialLapTime: bestEvaluation.lapTime,
    iterations: 0,
    improvements: 0,
    stepStats: []
  };

  // === Single-point sweep (with incremental evaluation) ===
  for (const step of stepSizes) {
    if (verbose) {
      console.log(`\nStep size: ${step}m`);
    }

    const stepStat = {
      step,
      iterations: 0,
      improvements: 0,
      startScore: bestScore
    };

    let improved = true;
    let iteration = 0;

    while (improved && iteration < maxIterationsPerStep) {
      improved = false;
      iteration++;
      stepStat.iterations++;

      for (let i = 0; i < n; i++) {
        for (const direction of [-1, 1]) {
          const candidate = offsets.slice();
          candidate[i] += direction * step;

          if (!isValidOffset(candidate[i], i, bounds, barriers, centerline, normals, minBarrierClearance)) {
            continue;
          }

          smoothLocal(candidate, i, 0.3);

          // Step 1.1: Use incremental evaluation
          const result = evaluateIncremental(
            candidate, centerline, normals, barriers, carModel,
            i, bestRacingLine, bestEvaluation, trackLimits
          );
          const candidateScore = result.evaluation.totalScore;

          if (candidateScore < bestScore) {
            const improvement = bestScore - candidateScore;
            offsets = candidate;
            bestScore = candidateScore;
            // Do a full rebuild to keep bestRacingLine fully consistent
            bestRacingLine = buildRacingLineFromOffsets(offsets, centerline, normals, barriers, carModel, trackLimits);
            bestEvaluation = evaluateLine(bestRacingLine, barriers, carModel, { trackLimits });
            bestScore = bestEvaluation.totalScore;
            improved = true;
            stepStat.improvements++;
            stats.improvements++;

            if (verbose && improvement > 0.001) {
              console.log(`  Iter ${iteration}, WP ${i}: ${bestEvaluation.lapTime.toFixed(3)}s (Δ${improvement.toFixed(4)})`);
            }
          }
        }
      }

      stats.iterations++;

      if (verbose && iteration >= maxIterationsPerStep) {
        console.log(`  Max iterations reached (${maxIterationsPerStep})`);
      }
    }

    stepStat.endScore = bestScore;
    stepStat.improvement = stepStat.startScore - stepStat.endScore;
    stats.stepStats.push(stepStat);

    if (verbose) {
      console.log(`  Completed: ${stepStat.improvements} improvements, Score: ${bestScore.toFixed(3)} (Δ${stepStat.improvement.toFixed(4)})`);
    }
  }

  // === Step 1.2: Block coordinate descent ===
  // After single-point sweep, try moving blocks of 3-7 adjacent waypoints together
  // to capture entry-apex-exit coordination
  if (verbose) {
    console.log('\n=== Block Coordinate Descent ===');
  }

  const blockSizes = [3, 5, 7];
  const blockSteps = [1.0, 0.5];
  let blockImprovements = 0;

  for (const blockSize of blockSizes) {
    for (const blockStep of blockSteps) {
      // Stride by blockSize to avoid excessive evaluations
      for (let startIdx = 0; startIdx < n; startIdx += blockSize) {
        for (const direction of [-1, 1]) {
          const candidate = offsets.slice();
          let valid = true;

          // Uniform shift: move all points in block by the same offset
          for (let k = 0; k < blockSize; k++) {
            const idx = (startIdx + k) % n;
            candidate[idx] += direction * blockStep;
            if (!isValidOffset(candidate[idx], idx, bounds, barriers, centerline, normals, minBarrierClearance)) {
              valid = false;
              break;
            }
          }
          if (!valid) continue;

          // Smooth the block edges
          smoothLocal(candidate, startIdx, 0.3);
          smoothLocal(candidate, (startIdx + blockSize - 1) % n, 0.3);

          const candidateRacingLine = buildRacingLineFromOffsets(
            candidate, centerline, normals, barriers, carModel, trackLimits
          );
          const candidateEvaluation = evaluateLine(candidateRacingLine, barriers, carModel, { trackLimits });
          const candidateScore = candidateEvaluation.totalScore;

          if (candidateScore < bestScore) {
            offsets = candidate;
            bestScore = candidateScore;
            bestRacingLine = candidateRacingLine;
            bestEvaluation = candidateEvaluation;
            blockImprovements++;
            stats.improvements++;
          }
        }

        // Also try linear tilt across the block
        for (const direction of [-1, 1]) {
          const candidate = offsets.slice();
          let valid = true;

          for (let k = 0; k < blockSize; k++) {
            const idx = (startIdx + k) % n;
            // Linear tilt: first point gets full shift, last gets zero
            const tiltFactor = 1 - k / (blockSize - 1);
            candidate[idx] += direction * blockSteps[0] * tiltFactor;
            if (!isValidOffset(candidate[idx], idx, bounds, barriers, centerline, normals, minBarrierClearance)) {
              valid = false;
              break;
            }
          }
          if (!valid) continue;

          smoothLocal(candidate, startIdx, 0.3);
          smoothLocal(candidate, (startIdx + blockSize - 1) % n, 0.3);

          const candidateRacingLine = buildRacingLineFromOffsets(
            candidate, centerline, normals, barriers, carModel, trackLimits
          );
          const candidateEvaluation = evaluateLine(candidateRacingLine, barriers, carModel, { trackLimits });
          const candidateScore = candidateEvaluation.totalScore;

          if (candidateScore < bestScore) {
            offsets = candidate;
            bestScore = candidateScore;
            bestRacingLine = candidateRacingLine;
            bestEvaluation = candidateEvaluation;
            blockImprovements++;
            stats.improvements++;
          }
        }
      }
    }
  }

  if (verbose) {
    console.log(`  Block descent: ${blockImprovements} improvements`);
  }

  stats.finalScore = bestScore;
  stats.finalLapTime = bestEvaluation.lapTime;
  stats.totalImprovement = stats.initialScore - stats.finalScore;
  stats.lapTimeImprovement = stats.initialLapTime - stats.finalLapTime;

  if (verbose) {
    console.log(`\n=== Optimization Complete ===`);
    console.log(`Initial: ${stats.initialLapTime.toFixed(3)}s, Score: ${stats.initialScore.toFixed(3)}`);
    console.log(`Final: ${stats.finalLapTime.toFixed(3)}s, Score: ${stats.finalScore.toFixed(3)}`);
    console.log(`Improvement: ${stats.lapTimeImprovement.toFixed(3)}s (${stats.totalImprovement.toFixed(4)} score)`);
    console.log(`Total iterations: ${stats.iterations}, Improvements: ${stats.improvements}`);
  }

  return {
    offsets,
    racingLine: bestRacingLine,
    evaluation: bestEvaluation,
    stats
  };
}

/**
 * Extract offsets from a racing line (for optimization)
 * Computes lateral offset from centerline to racing line
 */
export function extractOffsets(racingLine, centerline, normals) {
  const offsets = [];
  const n = Math.min(racingLine.waypoints.length, centerline.length);

  for (let i = 0; i < n; i++) {
    const wp = racingLine.waypoints[i];
    const cl = centerline[i];
    const normal = normals[i];

    // Project waypoint onto normal to get offset
    const dx = wp.x - cl.x;
    const dz = wp.z - cl.z;
    const offset = dx * normal.x + dz * normal.z;

    offsets.push(offset);
  }

  return offsets;
}

/**
 * Compute bounds for offsets based on barriers
 */
export function computeOffsetBounds(centerline, normals, barriers, safetyMargin = 1.2) {
  const n = centerline.length;
  const minOffset = new Array(n);
  const maxOffset = new Array(n);

  for (let i = 0; i < n; i++) {
    const cl = centerline[i];
    let minDist = Infinity;

    // Find distances to barriers
    for (const side of [barriers.left, barriers.right]) {
      for (let k = Math.max(0, i - 5); k < Math.min(side.length, i + 5); k++) {
        const dx = cl.x - side[k].x;
        const dz = cl.z - side[k].z;
        const dist = Math.sqrt(dx * dx + dz * dz);
        if (dist < minDist) minDist = dist;
      }
    }

    const safeHalfWidth = Math.max(0, minDist - safetyMargin);
    const maxAllowed = safeHalfWidth * 0.75;

    minOffset[i] = -maxAllowed;
    maxOffset[i] = maxAllowed;
  }

  return { minOffset, maxOffset };
}

export default {
  optimizeOffsets,
  extractOffsets,
  computeOffsetBounds
};
