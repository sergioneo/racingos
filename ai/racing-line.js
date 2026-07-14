import { prepareTrackLimits, isInsideTrackLimits, closestTrackEdgeVector, classifyWaypointCorners, findClosestBarrier } from './racing-line-evaluation.js';
export { evaluateLine, classifyWaypointCorners, findClosestBarrier } from './racing-line-evaluation.js';
// AI Racing Line System
// 2026-style racing with energy management

// ==================== RacingLine ====================

export function computeLocalCurvature(points, n) {
  const raw = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];
    const dx1 = curr.x - prev.x, dz1 = curr.z - prev.z;
    const dx2 = next.x - curr.x, dz2 = next.z - curr.z;
    const len1 = Math.sqrt(dx1 * dx1 + dz1 * dz1) || 1;
    const len2 = Math.sqrt(dx2 * dx2 + dz2 * dz2) || 1;
    const cross = (dx1/len1) * (dz2/len2) - (dz1/len1) * (dx2/len2);
    const seg = (len1 + len2) / 2;
    raw[i] = seg > 0.001 ? cross / seg : 0;
  }
  const smoothed = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    smoothed[i] = (raw[(i-1+n)%n] + raw[i] + raw[(i+1)%n]) / 3;
  }
  return smoothed;
}

function removeDuplicateClosingPoint(points) {
  if (!points || points.length < 3) return points || [];
  const first = points[0];
  const last = points[points.length - 1];
  const dx = (last.x || 0) - (first.x || 0);
  const dz = (last.z || 0) - (first.z || 0);
  if (Math.sqrt(dx * dx + dz * dz) < 0.01) {
    return points.slice(0, -1);
  }
  return points;
}

export async function createRacingLine(trackPoints, curvatures, barriers = null, options = {}) {
  const loopPoints = removeDuplicateClosingPoint(trackPoints);
  const centerline = loopPoints.map(p => ({ x: p.x, z: -p.z }));
  const n = centerline.length;
  const trackLimits = prepareTrackLimits(options.trackLimits);

  // Step 1.3: Extract elevation data for gradient computation
  const elevations = loopPoints.map(p => p.y || 0);
  
  // Options
  const enableOptimization = options.optimize !== false;  // Default: true
  const verbose = options.verbose || false;
  const trackId = options.trackId || null;
  const generationTrackId = options.generationTrackId || trackId;
  const optimizedLinePath = options.optimizedLinePath || null;
  const referenceHints = normalizeReferenceHints(options.referenceHints);
  
  // Try to load pre-computed optimized racing line
  if (trackId && enableOptimization) {
    try {
      let data = null;
      
      // Try fetch first (browser)
      try {
        const response = await fetch(`./circuits/${trackId}-optimized.json`);
        if (response.ok) {
          data = await response.json();
        }
      } catch (fetchErr) {
        // Try Node.js fs
        try {
          const fs = await import('fs');
          const path = await import('path');
          const { fileURLToPath } = await import('url');
          const __dirname = path.dirname(fileURLToPath(import.meta.url));
          const filePath = optimizedLinePath
            ? path.resolve(optimizedLinePath)
            : path.join(__dirname, '..', 'circuits', `${trackId}-optimized.json`);
          if (fs.existsSync(filePath)) {
            const fileContent = fs.readFileSync(filePath, 'utf8');
            data = JSON.parse(fileContent);
          }
        } catch (fsErr) {
          // Both failed
        }
      }
      
      if (data) {
        if (verbose) {
          console.log(`Loaded pre-optimized racing line for ${trackId}`);
          console.log(`  Lap time: ${data.performance.optimizedLapTime.toFixed(3)}s`);
        } else {
          console.log(`Loaded pre-optimized racing line: ${data.performance.optimizedLapTime.toFixed(3)}s`);
        }

        // Reconstruct racing line from saved data
        const loadedCurvatures = new Float64Array(data.racingLine.curvatures);
        const loadedSignedCurvatures = new Float64Array(data.racingLine.signedCurvatures);
        const loadedSegmentLengths = new Float64Array(data.racingLine.segmentLengths);
        const loadedMeta = data.racingLine.waypointMeta;

        // Classify corners if not already present in saved data
        if (loadedMeta && loadedMeta.length > 0 && !loadedMeta[0].cornerType) {
          classifyWaypointCorners(loadedMeta, loadedCurvatures, loadedSignedCurvatures, loadedSegmentLengths);
        }

        return {
          waypoints: data.racingLine.waypoints,
          segmentLengths: loadedSegmentLengths,
          cumulativeDistances: new Float64Array(data.racingLine.cumulativeDistances),
          totalLength: data.racingLine.totalLength,
          targetSpeeds: new Float64Array(data.racingLine.targetSpeeds),
          curvatures: loadedCurvatures,
          signedCurvatures: loadedSignedCurvatures,
          waypointMeta: loadedMeta,
          chicaneSteerRate: data.racingLine.chicaneSteerRate || 3.0,
          steeringController: data.racingLine.steeringController || 'purePursuit',
          steeringConfig: data.racingLine.steeringConfig || null,
          exitThrottleControl: data.racingLine.exitThrottleControl || false,
          exitThrottleConfig: data.racingLine.exitThrottleConfig || null,
          controllerConfig: data.controllerConfig || null,
          trackLimits
        };
      }
    } catch (err) {
      if (verbose) {
        console.log(`No pre-computed line found for ${trackId}, generating...`);
      }
    }
  }

  // --- Optimise the path: outside-inside-outside through corners ---
  // Compute signed curvature on the centerline (positive = left turn)
  const signedCurv = computeLocalCurvature(centerline, n);

  // Compute perpendicular normals at each point (left-pointing)
  const normals = [];
  for (let i = 0; i < n; i++) {
    const prev = centerline[(i-1+n)%n], next = centerline[(i+1)%n];
    const dx = next.x - prev.x, dz = next.z - prev.z;
    const len = Math.sqrt(dx*dx + dz*dz) || 1;
    normals.push({ x: -dz/len, z: dx/len });
  }

  // Shift waypoints: at the apex, move toward the inside of the corner.
  // Before/after the apex, move toward the outside to widen the entry/exit.
  // Max offset is limited to stay within barriers (halfWidth=7, minus margin).
  const maxOffset = 6.5; // Increased from 5.5 to use more track width
  const rawOffset = new Float64Array(n);
  
  // First pass: identify corners and their direction
  for (let i = 0; i < n; i++) {
    const c = signedCurv[i];
    const absC = Math.abs(c);
    if (absC > 0.002) { // Lowered threshold to catch more corners
      const strength = absC < 0.012
        ? Math.min(0.85, 0.45 + (absC / 0.012) * 0.4)
        : Math.min(1, absC / 0.025);
      rawOffset[i] = Math.sign(c) * strength * maxOffset;
    }
  }

  // Step 1.5: Distance-based lookahead/lookbehind (~120m)
  // Precompute segment lengths on centerline for distance accumulation
  const centerSegLens = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p1 = centerline[i];
    const p2 = centerline[(i + 1) % n];
    const dx = p2.x - p1.x, dz = p2.z - p1.z;
    centerSegLens[i] = Math.sqrt(dx * dx + dz * dz);
  }

  // Second pass: create outside-inside-outside by looking ahead and behind.
  // For each corner, we want: outside (before) -> inside (apex) -> outside (after).
  const lookDistTarget = 120; // meters to look ahead/behind
  const finalOffset = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    let offset = rawOffset[i];
    const currentCurv = signedCurv[i];
    const currentAbsCurv = Math.abs(currentCurv);

    // Find the strongest curvature in the lookahead window (distance-based)
    let maxFutureCurv = 0;
    let maxFutureIdx = i;
    let maxFutureDist = 0;
    let aheadDist = 0;
    for (let j = 1; j < n && aheadDist < lookDistTarget; j++) {
      const idx = (i + j) % n;
      aheadDist += centerSegLens[(i + j - 1) % n];
      const absC = Math.abs(signedCurv[idx]);
      if (absC > maxFutureCurv) {
        maxFutureCurv = absC;
        maxFutureIdx = idx;
        maxFutureDist = aheadDist;
      }
    }

    // Find the strongest curvature in the lookbehind window (distance-based)
    let maxPastCurv = 0;
    let maxPastIdx = i;
    let maxPastDist = 0;
    let behindDist = 0;
    for (let j = 1; j < n && behindDist < lookDistTarget; j++) {
      const idx = (i - j + n) % n;
      behindDist += centerSegLens[idx];
      const absC = Math.abs(signedCurv[idx]);
      if (absC > maxPastCurv) {
        maxPastCurv = absC;
        maxPastIdx = idx;
        maxPastDist = behindDist;
      }
    }

    // If we're approaching a corner (future curvature is significant)
    if (maxFutureCurv > 0.003 && currentAbsCurv < maxFutureCurv * 0.7) {
      // We're on entry - move to outside
      const futureDir = Math.sign(signedCurv[maxFutureIdx]);
      const influence = Math.max(0, 1 - maxFutureDist / lookDistTarget);
      // Outside is opposite of corner direction
      offset = -futureDir * maxOffset * 0.85 * influence;
    }
    // If we're exiting a corner (past curvature was significant)
    else if (maxPastCurv > 0.003 && currentAbsCurv < maxPastCurv * 0.7) {
      // We're on exit - move to outside
      const pastDir = Math.sign(signedCurv[maxPastIdx]);
      const influence = Math.max(0, 1 - maxPastDist / lookDistTarget);
      // Outside is opposite of corner direction
      offset = -pastDir * maxOffset * 0.85 * influence;
    }
    // Otherwise, use the raw offset (at apex or on straight)
    else if (currentAbsCurv > 0.002) {
      // At apex - use inside line (raw offset is already inside)
      offset = rawOffset[i];
    } else {
      // On straight - stay near center but with slight preference for next corner
      if (maxFutureCurv > 0.003) {
        const futureDir = Math.sign(signedCurv[maxFutureIdx]);
        if (maxFutureDist < lookDistTarget * 0.5) {
          // Start moving to outside for upcoming corner
          const influence = (1 - maxFutureDist / (lookDistTarget * 0.5)) * 0.3;
          offset = -futureDir * maxOffset * influence;
        }
      }
    }
    
    finalOffset[i] = offset;
  }

  // Third pass: apply phase-based corner-group targets. The point-wise
  // lookahead above is good at finding sharp apexes, but it underuses track
  // width in long low-curvature sweepers because every point looks locally
  // similar. Group targets make entry/apex/exit a regional shape instead of a
  // single-point perturbation.
  const cornerThreshold = 0.002;
  const cornerGroups = [];
  let groupStart = -1;
  let groupSign = 0;
  let gapLength = 0;

  const closeGroup = (endExclusive) => {
    if (groupStart < 0) return;
    const end = Math.max(groupStart, endExclusive - 1);
    let peakIdx = groupStart;
    let peakCurv = 0;
    let signedArea = 0;
    let length = 0;
    for (let i = groupStart; i <= end; i++) {
      const absC = Math.abs(signedCurv[i]);
      if (absC > peakCurv) {
        peakCurv = absC;
        peakIdx = i;
      }
      signedArea += signedCurv[i] * (centerSegLens[i] || 1);
      length += centerSegLens[i] || 0;
    }

    const direction = Math.sign(signedArea) || groupSign;
    if (direction !== 0 && peakCurv > 0.0025 && peakCurv < 0.014 && length > 25) {
      cornerGroups.push({ start: groupStart, end, apex: peakIdx, direction, peakCurv, length });
    }

    groupStart = -1;
    groupSign = 0;
    gapLength = 0;
  };

  for (let i = 0; i < n; i++) {
    const absC = Math.abs(signedCurv[i]);
    const sign = Math.sign(signedCurv[i]);

    if (absC > cornerThreshold && sign !== 0) {
      if (groupStart < 0) {
        groupStart = i;
        groupSign = sign;
      } else if (sign !== groupSign && gapLength === 0) {
        closeGroup(i);
        groupStart = i;
        groupSign = sign;
      }
      gapLength = 0;
      continue;
    }

    if (groupStart >= 0) {
      gapLength += centerSegLens[i] || 0;
      if (gapLength > 18) {
        closeGroup(i);
      }
    }
  }
  closeGroup(n);

  const phaseTargets = new Float64Array(n);
  const phaseWeights = new Float64Array(n);
  const cumulative = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cumulative[i + 1] = cumulative[i] + centerSegLens[i];

  const smoothstep = (t) => {
    const x = Math.max(0, Math.min(1, t));
    return x * x * (3 - 2 * x);
  };

  const applyPhaseTarget = (idx, target, weight) => {
    if (weight > phaseWeights[idx]) {
      phaseTargets[idx] = target;
      phaseWeights[idx] = weight;
    }
  };

  for (const group of cornerGroups) {
    const entryExtend = Math.min(90, Math.max(35, group.length * 0.45));
    const exitExtend = Math.min(100, Math.max(40, group.length * 0.55));
    const insideStrength = Math.min(1, Math.max(0.72, 0.58 + (group.peakCurv / 0.014) * 0.42));
    const outsideStrength = group.length > 90 ? 0.76 : 0.86;
    const inside = group.direction * maxOffset * insideStrength;
    const outside = -group.direction * maxOffset * outsideStrength;
    const startDist = cumulative[group.start];
    const endDist = cumulative[group.end];
    const cornerLength = Math.max(1, endDist - startDist);
    const rangeStart = Math.max(0, startDist - entryExtend);
    const rangeEnd = Math.min(cumulative[n], endDist + exitExtend);

    for (let i = 0; i < n; i++) {
      const d = cumulative[i];
      if (d < rangeStart || d > rangeEnd) continue;

      let target;
      let phaseWeight = 0.65;
      if (d < startDist) {
        const t = smoothstep((d - rangeStart) / Math.max(1, startDist - rangeStart));
        target = outside * t;
        phaseWeight = 0.5 + t * 0.3;
      } else if (d <= endDist) {
        const phase = (d - startDist) / cornerLength;
        const turnInPhase = 0.32;
        const apexEndPhase = 0.78;
        if (phase < turnInPhase) {
          const t = smoothstep(phase / turnInPhase);
          target = outside + (inside - outside) * t;
        } else if (phase < apexEndPhase) {
          target = inside;
        } else {
          const t = smoothstep((phase - apexEndPhase) / Math.max(0.01, 1 - apexEndPhase));
          target = inside + (outside - inside) * t;
        }
        phaseWeight = 0.9;
      } else {
        const t = smoothstep((d - endDist) / Math.max(1, rangeEnd - endDist));
        target = outside * (1 - t);
        phaseWeight = 0.5 + (1 - t) * 0.3;
      }

      applyPhaseTarget(i, target, phaseWeight);
    }
  }

  for (let i = 0; i < n; i++) {
    if (phaseWeights[i] > 0) {
      const blend = phaseWeights[i];
      finalOffset[i] = finalOffset[i] * (1 - blend) + phaseTargets[i] * blend;
    }
  }

  // First-corner seam assist: Miami's first braking zone straddles the
  // start/finish wrap, so local smoothing can leave the line outside too long
  // and then pivot sharply at the apex. Apply a wrapped, corner-specific
  // outside-to-apex target near the first high-curvature peak only.
  let firstApexIdx = -1;
  let firstApexCurv = 0;
  const firstCornerSearchDist = 420;
  for (let i = 0; i < n && cumulative[i] < firstCornerSearchDist; i++) {
    const absC = Math.abs(signedCurv[i]);
    if (absC > firstApexCurv) {
      firstApexCurv = absC;
      firstApexIdx = i;
    }
  }

  if (firstApexIdx >= 0 && firstApexCurv > 0.025) {
    const totalCenterLength = cumulative[n];
    const apexDist = cumulative[firstApexIdx];
    const dir = Math.sign(signedCurv[firstApexIdx]);
    const inside = dir * maxOffset * 0.62;
    const outside = -dir * maxOffset * 0.72;

    for (let i = 0; i < n; i++) {
      let rel = cumulative[i] - apexDist;
      if (rel > totalCenterLength / 2) rel -= totalCenterLength;
      if (rel < -totalCenterLength / 2) rel += totalCenterLength;
      if (rel < -150 || rel > 90) continue;

      let target;
      if (rel < -15) {
        const t = smoothstep((rel + 150) / 135);
        target = outside + (inside - outside) * t;
      } else if (rel < 35) {
        target = inside;
      } else {
        const t = smoothstep((rel - 35) / 55);
        target = inside + (outside * 0.2 - inside) * t;
      }

      finalOffset[i] = finalOffset[i] * 0.4 + target * 0.6;
    }
  }

  // Sharp apex reinforcement: tight chicanes and hairpins can have outside
  // entry/exit targets close enough together that smoothing pulls the apex
  // back toward center. Re-assert a narrow inside target only at high-curvature
  // apexes, leaving the broader macro shape to long sweepers.
  for (let i = 0; i < n; i++) {
    const absC = Math.abs(signedCurv[i]);
    const dir = Math.sign(signedCurv[i]);
    if (dir === 0 || absC < 0.02) continue;
    if (finalOffset[i] * dir > maxOffset * 0.25) continue;

    let distAhead = 0;
    let straightAhead = 0;
    for (let step = 1; step < n && distAhead < 320; step++) {
      const idx = (i + step) % n;
      distAhead += centerSegLens[(i + step - 1) % n] || 0;
      if (distAhead < 35) continue;
      if (Math.abs(signedCurv[idx]) > 0.003) break;
      straightAhead += centerSegLens[idx] || 0;
    }
    if (straightAhead < 180) continue;

    const apexTarget = dir * maxOffset * 0.48;
    for (let k = -2; k <= 2; k++) {
      const idx = (i + k + n) % n;
      const influence = Math.exp(-(k * k) / 2.8) * 0.62;
      finalOffset[idx] = finalOffset[idx] * (1 - influence) + apexTarget * influence;
    }

    let exitDist = 0;
    for (let step = 1; step < n && exitDist < 70; step++) {
      const idx = (i + step) % n;
      exitDist += centerSegLens[(i + step - 1) % n] || 0;
      const progress = smoothstep(exitDist / 70);
      const maxOutsideExit = -dir * maxOffset * (0.18 + 0.18 * progress);
      if (finalOffset[idx] * -dir > Math.abs(maxOutsideExit)) {
        finalOffset[idx] = maxOutsideExit;
      }
    }
  }

  // Smooth offsets to create gentle transitions while preserving apex placement
  let offsets = finalOffset;
  for (let pass = 0; pass < 4; pass++) {
    const next = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      next[i] = offsets[(i-1+n)%n] * 0.25 + offsets[i] * 0.5 + offsets[(i+1)%n] * 0.25;
    }
    offsets = next;
  }
  // Clamp offsets by actual corridor width when barriers are available
  if (barriers) {
    for (let i = 0; i < n; i++) {
      const cl = centerline[i];
      let minBarrierDist = Infinity;
      for (const side of [barriers.left, barriers.right]) {
        const bn = side.length;
        for (let k = Math.max(0, i - 5); k < Math.min(bn, i + 5); k++) {
          const dx = cl.x - side[k].x, dz = cl.z - side[k].z;
          const d = Math.sqrt(dx * dx + dz * dz);
          if (d < minBarrierDist) minBarrierDist = d;
        }
      }
      const safeHalfWidth = minBarrierDist - 1.2; // Reduced margin from 1.5 to 1.2
      const maxAllowed = Math.max(0, safeHalfWidth * 0.75); // Increased from 0.65 to 0.75
      offsets[i] = Math.max(-maxAllowed, Math.min(maxAllowed, offsets[i]));
    }
  }

  // Phase 2: Optimize offsets using lap-time minimization
  if (enableOptimization) {
    try {
      const { optimizeOffsets } = await import('../racing-line-optimizer.js');
      
      if (verbose) {
        console.log('Starting racing line optimization...');
      }
      
      const result = optimizeOffsets(
        Array.from(offsets),
        centerline,
        normals,
        null,  // bounds computed internally
        barriers,
        null,  // carModel (use defaults)
        {
          stepSizes: [2.0, 1.0, 0.5, 0.25],
          maxIterationsPerStep: 2,
          verbose: verbose,
          trackLimits,
          minBarrierClearance: options.minBarrierClearance ?? 3.0
        }
      );
      
      offsets = result.offsets;
      
      console.log(`=== Racing Line Optimization Complete ===`);
      console.log(`Lap time: ${result.stats.initialLapTime.toFixed(3)}s → ${result.stats.finalLapTime.toFixed(3)}s`);
      console.log(`Improvement: ${result.stats.lapTimeImprovement.toFixed(3)}s (${result.stats.improvements} changes)`);
      
    } catch (err) {
      console.warn('Optimization failed, using heuristic line:', err.message);
    }
  }

  offsets = applyReferenceGeometryHints(
    referenceHints,
    offsets,
    centerline,
    normals,
    cumulative,
    barriers,
    trackLimits,
    options.minBarrierClearance ?? 3.0
  );

  if (!referenceHints.replaces.has('miami_fast_bend_macro')) {
    offsets = applyMiamiFastBendOffsetMacro(
    generationTrackId,
    offsets,
    centerline,
    normals,
    cumulative,
    barriers,
    trackLimits,
    options.minBarrierClearance ?? 3.0
    );
  }

  // Apply offsets to create the optimised racing line
  const waypoints = [];
  for (let i = 0; i < n; i++) {
    waypoints.push({
      x: centerline[i].x + normals[i].x * offsets[i],
      z: centerline[i].z + normals[i].z * offsets[i]
    });
  }

  // Recompute curvature on the optimised path
  const signedCurvatures = computeLocalCurvature(waypoints, n);
  curvatures = new Float64Array(n);
  for (let i = 0; i < n; i++) curvatures[i] = Math.abs(signedCurvatures[i]);

  // Calculate segment lengths and cumulative distances
  const segmentLengths = [];
  const cumulativeDistances = [0];
  let totalLength = 0;
  
  for (let i = 0; i < n; i++) {
    const p1 = waypoints[i];
    const p2 = waypoints[(i + 1) % n];
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.sqrt(dx * dx + dz * dz);
    segmentLengths.push(len);
    totalLength += len;
    cumulativeDistances.push(totalLength);
  }
  
  // Step 1.3: Compute gradients from elevation data
  const gradients = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const segLen = segmentLengths[i] || 1;
    const dy = elevations[(i + 1) % n] - elevations[i];
    gradients[i] = dy / segLen; // rise/run (positive = uphill)
  }

  // Calculate target speeds based on curvature using three-pass algorithm
  const targetSpeeds = computeSpeedProfile(waypoints, curvatures, segmentLengths, null, gradients);

  // Resample to uniform spacing — dense corners + sparse straights breaks the AI
  const targetSpacing = 5;
  const resampledWaypoints = [];
  const resampledSpeeds = [];
  const resampledCurvatures = [];
  const resampledSignedCurvatures = [];

  // Compute total loop length to derive a spacing that divides evenly
  let totalLoopLength = 0;
  for (let i = 0; i < n; i++) totalLoopLength += segmentLengths[i];
  const sampleCount = Math.round(totalLoopLength / targetSpacing);
  const evenSpacing = totalLoopLength / sampleCount;

  let distSinceLastSample = evenSpacing;
  for (let i = 0; i < n; i++) {
    distSinceLastSample += segmentLengths[i];
    while (distSinceLastSample >= evenSpacing) {
      distSinceLastSample -= evenSpacing;
      const t = 1 - distSinceLastSample / segmentLengths[i];
      const nextIdx = (i + 1) % n;
      resampledWaypoints.push({
        x: waypoints[i].x + (waypoints[nextIdx].x - waypoints[i].x) * t,
        z: waypoints[i].z + (waypoints[nextIdx].z - waypoints[i].z) * t
      });
      resampledSpeeds.push(
        targetSpeeds[i] + (targetSpeeds[nextIdx] - targetSpeeds[i]) * t
      );
      resampledCurvatures.push(
        curvatures[i] + (curvatures[nextIdx] - curvatures[i]) * t
      );
      resampledSignedCurvatures.push(
        signedCurvatures[i] + (signedCurvatures[nextIdx] - signedCurvatures[i]) * t
      );
    }
  }

  const rn = resampledWaypoints.length;
  const rSegLengths = [];
  const rCumDists = [0];
  let rTotalLength = 0;
  for (let i = 0; i < rn; i++) {
    const p1 = resampledWaypoints[i];
    const p2 = resampledWaypoints[(i + 1) % rn];
    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const len = Math.sqrt(dx * dx + dz * dz);
    rSegLengths.push(len);
    rTotalLength += len;
    rCumDists.push(rTotalLength);
  }

  // Post-resampling: smooth waypoint positions to eliminate optimizer-induced kinks.
  // The optimizer can create zigzag patterns (e.g. at Parabolica) where individual
  // waypoints are shifted for lap time but create heading oscillations that the
  // AI can't follow at speed. Uses double-buffered smoothing for symmetric
  // treatment at the start/finish seam.
  for (let pass = 0; pass < 4; pass++) {
    const smoothed = new Array(rn);
    for (let i = 0; i < rn; i++) {
      const prev = resampledWaypoints[(i - 1 + rn) % rn];
      const curr = resampledWaypoints[i];
      const next = resampledWaypoints[(i + 1) % rn];
      smoothed[i] = {
        x: prev.x * 0.2 + curr.x * 0.6 + next.x * 0.2,
        z: prev.z * 0.2 + curr.z * 0.6 + next.z * 0.2
      };
    }
    for (let i = 0; i < rn; i++) resampledWaypoints[i] = smoothed[i];
  }

  // Recompute curvatures after smoothing
  const smoothedSignedCurv = computeLocalCurvature(resampledWaypoints, rn);
  for (let i = 0; i < rn; i++) {
    resampledCurvatures[i] = Math.abs(smoothedSignedCurv[i]);
    resampledSignedCurvatures[i] = smoothedSignedCurv[i];
  }

  // Recompute segment lengths after smoothing
  for (let i = 0; i < rn; i++) {
    const p1 = resampledWaypoints[i];
    const p2 = resampledWaypoints[(i + 1) % rn];
    const dx = p2.x - p1.x, dz = p2.z - p1.z;
    rSegLengths[i] = Math.sqrt(dx * dx + dz * dz);
  }

  // Recompute speed profile using post-resampling curvatures. The initial
  // speed profile was computed before resampling, and interpolation during
  // resampling can produce target speeds that exceed the cornering limit
  // for the resampled curvatures (e.g. 231 km/h at a 129 km/h chicane).
  const recomputedSpeeds = computeSpeedProfile(
    resampledWaypoints, resampledCurvatures, rSegLengths, null, null
  );
  applyFirstCornerFollowabilitySpeedCap(recomputedSpeeds, resampledCurvatures, rSegLengths);
  for (let i = 0; i < rn; i++) {
    resampledSpeeds[i] = recomputedSpeeds[i];
  }

  // Post-resampling: compute metadata (NO barrier push - optimization owns the geometry)
  const waypointMeta = new Array(rn);
  if (barriers) {
    const hardMinClearance = options.minBarrierClearance ?? 3.0; // Absolute minimum for safety
    const nearestCenterCurvature = (point) => {
      let nearestCenterIdx = 0;
      let nearestDistSq = Infinity;
      for (let j = 0; j < n; j++) {
        const dx = point.x - centerline[j].x;
        const dz = point.z - centerline[j].z;
        const distSq = dx * dx + dz * dz;
        if (distSq < nearestDistSq) {
          nearestDistSq = distSq;
          nearestCenterIdx = j;
        }
      }
      return Math.abs(signedCurv[nearestCenterIdx]);
    };

    for (let i = 0; i < rn; i++) {
      const wp = resampledWaypoints[i];
      const b = findClosestBarrier(wp.x, wp.z, barriers);
      const requiredClearance = resampledCurvatures[i] > 0.035 ? 6.5 : hardMinClearance;

      // Only push if dangerously close (hard minimum), don't destroy optimized line
      if (b.dist < requiredClearance && b.dist > 0.01) {
        const pushDist = requiredClearance - b.dist;
        resampledWaypoints[i] = {
          x: wp.x + b.nx * pushDist,
          z: wp.z + b.nz * pushDist
        };
      }

      const finalB = findClosestBarrier(resampledWaypoints[i].x, resampledWaypoints[i].z, barriers);
      // Wall risk starts at 10m, moderate penalty - balances track usage with safety
      const wallRisk = Math.max(0, Math.min(1, (10 - finalB.dist) / 6));
      let maxCurvAhead = 0;
      for (let k = 0; k < 20 && k < rn; k++) {
        maxCurvAhead = Math.max(maxCurvAhead, resampledCurvatures[(i + k) % rn]);
      }
      waypointMeta[i] = {
        barrierDist: finalB.dist,
        wallRisk,
        noOvertake: wallRisk > 0.5 || maxCurvAhead > 0.008 || finalB.dist < 7,
      };
    }

    // Smooth only the final barrier-adjusted path, and only where the smoothed
    // candidate remains legal and keeps the requested wall clearance. This removes
    // push-induced kinks without erasing intentional apex placement.
    for (let pass = 0; pass < 3; pass++) {
      const smoothed = resampledWaypoints.map(p => ({ x: p.x, z: p.z }));
      for (let i = 0; i < rn; i++) {
        const prev = resampledWaypoints[(i - 1 + rn) % rn];
        const curr = resampledWaypoints[i];
        const next = resampledWaypoints[(i + 1) % rn];
        const candidate = {
          x: prev.x * 0.15 + curr.x * 0.7 + next.x * 0.15,
          z: prev.z * 0.15 + curr.z * 0.7 + next.z * 0.15
        };
        const b = findClosestBarrier(candidate.x, candidate.z, barriers);
        const insideLimits = !trackLimits || isInsideTrackLimits(candidate.x, candidate.z, trackLimits);
        const requiredClearance = resampledCurvatures[i] > 0.035 ? 6.45 : hardMinClearance - 0.05;
        if (insideLimits && b.dist >= requiredClearance) {
          smoothed[i] = candidate;
        }
      }
      for (let i = 0; i < rn; i++) resampledWaypoints[i] = smoothed[i];
    }

    // Optimizer/safety pushes can leave isolated kinks in what should be fast
    // mild bends. If the final line is much sharper than the underlying
    // centerline, smooth it locally while preserving legal clearance.
    for (let pass = 0; pass < 4; pass++) {
      const currentSignedCurv = computeLocalCurvature(resampledWaypoints, rn);
      const smoothed = resampledWaypoints.map(p => ({ x: p.x, z: p.z }));
      for (let i = 0; i < rn; i++) {
        const lineCurv = Math.abs(currentSignedCurv[i]);
        if (lineCurv < 0.012) continue;

        const wp = resampledWaypoints[i];
        const centerCurv = nearestCenterCurvature(wp);
        if (centerCurv > 0.006 || lineCurv < centerCurv * 3.0) continue;

        const prev = resampledWaypoints[(i - 1 + rn) % rn];
        const curr = resampledWaypoints[i];
        const next = resampledWaypoints[(i + 1) % rn];
        const candidate = {
          x: prev.x * 0.25 + curr.x * 0.5 + next.x * 0.25,
          z: prev.z * 0.25 + curr.z * 0.5 + next.z * 0.25
        };

        const b = findClosestBarrier(candidate.x, candidate.z, barriers);
        const insideLimits = !trackLimits || isInsideTrackLimits(candidate.x, candidate.z, trackLimits);
        if (insideLimits && b.dist >= hardMinClearance - 0.05) {
          smoothed[i] = candidate;
        }
      }
      for (let i = 0; i < rn; i++) resampledWaypoints[i] = smoothed[i];
    }

    applyHighCurvatureTrackMargin(resampledWaypoints, resampledCurvatures, trackLimits);
    applyFirstCornerTrackMargin(resampledWaypoints, resampledCurvatures, rSegLengths, trackLimits);

    // Waypoint pushes change local geometry; refresh segment lengths and
    // curvature so speed/steering metadata matches the final path.
    const finalSignedCurv = computeLocalCurvature(resampledWaypoints, rn);
    for (let i = 0; i < rn; i++) {
      const p1 = resampledWaypoints[i];
      const p2 = resampledWaypoints[(i + 1) % rn];
      const dx = p2.x - p1.x, dz = p2.z - p1.z;
      rSegLengths[i] = Math.sqrt(dx * dx + dz * dz);
      resampledCurvatures[i] = Math.abs(finalSignedCurv[i]);
      resampledSignedCurvatures[i] = finalSignedCurv[i];
    }
    applyReferenceCurvatureGuards(referenceHints, resampledCurvatures, resampledSignedCurvatures, rSegLengths);
    if (!referenceHints.replaces.has('miami_fast_bend_curvature_guard')) {
      applyMiamiFastBendCurvatureGuard(generationTrackId, resampledCurvatures, resampledSignedCurvatures, rSegLengths);
    }

    const speedCurvatures = new Array(rn);
    for (let i = 0; i < rn; i++) {
      const centerCurv = nearestCenterCurvature(resampledWaypoints[i]);
      const lineCurv = resampledCurvatures[i];
      speedCurvatures[i] = centerCurv < 0.006 && lineCurv > 0.012
        ? Math.min(lineCurv, Math.max(0.009, centerCurv * 2.5))
        : lineCurv;
    }

    const finalSpeeds = computeSpeedProfile(resampledWaypoints, speedCurvatures, rSegLengths, null, null);
    applyFirstCornerFollowabilitySpeedCap(finalSpeeds, speedCurvatures, rSegLengths);
    applyReferenceSpeedHints(referenceHints, finalSpeeds, rSegLengths);
    for (let i = 0; i < rn; i++) resampledSpeeds[i] = finalSpeeds[i];

    for (let i = 0; i < rn; i++) {
      const finalB = findClosestBarrier(resampledWaypoints[i].x, resampledWaypoints[i].z, barriers);
      const wallRisk = Math.max(0, Math.min(1, (10 - finalB.dist) / 6));
      let maxCurvAhead = 0;
      for (let k = 0; k < 20 && k < rn; k++) {
        maxCurvAhead = Math.max(maxCurvAhead, resampledCurvatures[(i + k) % rn]);
      }
      waypointMeta[i] = {
        barrierDist: finalB.dist,
        wallRisk,
        noOvertake: wallRisk > 0.5 || maxCurvAhead > 0.008 || finalB.dist < 7,
      };
    }
  } else {
    for (let i = 0; i < rn; i++) {
      waypointMeta[i] = { barrierDist: 20, wallRisk: 0, noOvertake: false };
    }
    const finalSpeeds = computeSpeedProfile(resampledWaypoints, resampledCurvatures, rSegLengths, null, null);
    applyFirstCornerFollowabilitySpeedCap(finalSpeeds, resampledCurvatures, rSegLengths);
    applyReferenceSpeedHints(referenceHints, finalSpeeds, rSegLengths);
    for (let i = 0; i < rn; i++) resampledSpeeds[i] = finalSpeeds[i];
  }

  rCumDists.length = 0;
  rCumDists.push(0);
  rTotalLength = 0;
  for (let i = 0; i < rn; i++) {
    rTotalLength += rSegLengths[i];
    rCumDists.push(rTotalLength);
  }

  // Classify corners by type and phase using curvature data
  classifyWaypointCorners(waypointMeta, resampledCurvatures, resampledSignedCurvatures, rSegLengths);

  return {
    waypoints: resampledWaypoints,
    segmentLengths: rSegLengths,
    cumulativeDistances: rCumDists,
    totalLength: rTotalLength,
    targetSpeeds: resampledSpeeds,
    curvatures: resampledCurvatures,
    signedCurvatures: resampledSignedCurvatures,
    waypointMeta,
    trackLimits
  };
}

// ==================== Racing Line Evaluation (Phase 1) ====================

/**
 * Compute speed profile using three-pass algorithm
 * Extracted from createRacingLine for reuse in evaluation
 * Step 1.3: Now elevation-aware (gradients affect accel/braking)
 * Step 1.6: Speed-dependent acceleration (traction vs power limited)
 * Step 1.7: Increased pass count (3 iterations)
 */
export function computeSpeedProfile(waypoints, curvatures, segmentLengths, carModel = null, gradients = null) {
  const n = waypoints.length;

  // Default car model (open-wheel race car)
  // Braking: peak is 5-6G (50-60 m/s²). Low-speed braking is still
  // strong due to carbon brakes (~30 m/s²), high-speed gets aero assist.
  // Lateral G: mechanical grip alone gives ~2.5-3G (25-30 m/s²) at low speed,
  // aero downforce pushes high-speed cornering to ~5G (50 m/s²).
  // Tuned for F1 23 realism, then RE-TUNED for the 2026 plant: downforce -13%
  // and reduced ICE lower the AERO-dependent (high-speed) cornering, braking and
  // acceleration limits; mechanical low-speed grip is preserved (TIRE_GRIP unchanged).
  // This keeps the generated line followable on the new, less-planted car.
  carModel = carModel || {
    maxSpeed: 97,              // m/s (350 km/h) — unchanged (top speed from electric+aero)
    maxAccel: 22,              // m/s² — reduced from 25 (lower ICE power)
    maxBrakeLowSpeed: 29,      // m/s² — ~unchanged (mechanical/carbon brakes)
    maxBrakeHighSpeed: 49,     // m/s² — reduced from 55 (less aero-assisted braking)
    maxLatAccelLowSpeed: 21,   // m/s² (~2.1g, mechanical) — small margin from 22
    maxLatAccelHighSpeed: 34,  // m/s² — reduced from 38 (downforce -13%, high-speed aero grip)
  };

  const targetSpeeds = new Array(n);

  // Pass 1: Cornering limit based on curvature and lateral G
  for (let i = 0; i < n; i++) {
    const curvature = Math.abs(curvatures[i] || 0.001);
    const c = Math.max(curvature, 0.0005);
    // Aero grip scales with speed: gentle curves (high speed) get more G,
    // tight corners (low speed) rely on mechanical grip only.
    const lateralG = carModel.maxLatAccelLowSpeed +
      (carModel.maxLatAccelHighSpeed - carModel.maxLatAccelLowSpeed) / (1 + c * 50);
    const cornerSpeed = Math.sqrt(lateralG / c);
    targetSpeeds[i] = Math.min(cornerSpeed, carModel.maxSpeed);
  }

  // Pass 2: Backward pass (braking)
  // Step 1.3: Elevation-aware braking (uphill helps, downhill hurts)
  // Step 1.7: 3 iterations instead of 2
  // Friction circle: reduce braking in corners (can't max brake + max turn)
  for (let iter = 0; iter < 3; iter++) {
    for (let i = n - 1; i >= 0; i--) {
      const nextIdx = (i + 1) % n;
      const segLen = segmentLengths[i];
      const vNext = targetSpeeds[nextIdx];
      const vCurr = targetSpeeds[i];
      const speedRatio = vCurr / carModel.maxSpeed;
      let decel = carModel.maxBrakeLowSpeed +
        (carModel.maxBrakeHighSpeed - carModel.maxBrakeLowSpeed) * speedRatio * speedRatio;

      // Step 1.3: Gradient effect on braking
      // Positive gradient = uphill (helps braking), negative = downhill (hurts braking)
      if (gradients) {
        const gradient = gradients[i] || 0;
        decel += 9.81 * gradient;
      }
      
      // Friction circle: reduce braking when cornering
      // Simple model: if curvature is high, reduce max braking
      const curvature = Math.abs(curvatures[i] || 0);
      if (curvature > 0.01) {
        // High curvature = corner, reduce braking capability
        // At curvature 0.01, reduce by ~20%; at 0.02, reduce by ~40%
        const cornerFactor = Math.max(0.3, 1 - curvature * 20);
        decel *= cornerFactor;
      }
      
      decel = Math.max(5, decel); // Floor to prevent negative decel

      const vBrake = Math.sqrt(Math.max(0, vNext * vNext + 2 * decel * segLen));
      if (vBrake < targetSpeeds[i]) {
        targetSpeeds[i] = vBrake;
      }
    }
  }

  // Pass 3: Forward pass (acceleration) — traction-limited
  // Step 1.3: Elevation-aware acceleration (uphill reduces, downhill increases)
  // Step 1.6: Speed-dependent acceleration (traction limited at low speed, power limited at high speed)
  // Step 1.7: 3 iterations instead of 2
  for (let iter = 0; iter < 3; iter++) {
    for (let i = 0; i < n; i++) {
      const nextIdx = (i + 1) % n;
      const segLen = segmentLengths[i];
      const vCurr = targetSpeeds[i];

      // Step 1.6: Speed-dependent effective acceleration
      // Low speed: traction limited (full accel), High speed: power limited
      let effectiveAccel = carModel.maxAccel / (1 + vCurr / 50);

      // Step 1.3: Gradient effect on acceleration
      if (gradients) {
        const gradient = gradients[i] || 0;
        effectiveAccel -= 9.81 * gradient;
      }
      effectiveAccel = Math.max(2, effectiveAccel); // Floor

      const vAccel = Math.sqrt(Math.max(0, vCurr * vCurr + 2 * effectiveAccel * segLen));
      if (vAccel < targetSpeeds[nextIdx]) {
        targetSpeeds[nextIdx] = vAccel;
      }
    }
  }

  return targetSpeeds;
}

function applyFirstCornerFollowabilitySpeedCap(speeds, curvatures, segmentLengths) {
  const n = speeds.length;
  if (n === 0) return;

  const cumulative = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    cumulative[i] = total;
    total += segmentLengths[i] || 0;
  }

  let apexIdx = -1;
  let apexCurv = 0;
  for (let i = 0; i < n && cumulative[i] < 320; i++) {
    if (curvatures[i] > apexCurv) {
      apexCurv = curvatures[i];
      apexIdx = i;
    }
  }
  if (apexIdx < 0 || apexCurv < 0.03) return;

  const apexDist = cumulative[apexIdx];
  for (let i = 0; i < n; i++) {
    const rel = cumulative[i] - apexDist;
    if (rel < -95 || rel > 95) continue;

    let capKmh;
    if (rel < -25) {
      const t = Math.max(0, Math.min(1, (rel + 95) / 70));
      capKmh = 190 + (118 - 190) * t;
    } else if (rel <= 35) {
      capKmh = 112;
    } else {
      const t = Math.max(0, Math.min(1, (rel - 35) / 60));
      capKmh = 112 + (165 - 112) * t;
    }

    speeds[i] = Math.min(speeds[i], capKmh / 3.6);
  }
}

function normalizeReferenceHints(referenceHints) {
  const hints = referenceHints || {};
  const replaces = new Set();
  for (const hint of hints.geometryHints || []) {
    for (const id of hint.replaces || []) replaces.add(id);
  }
  for (const hint of hints.curvatureGuards || []) {
    for (const id of hint.replaces || []) replaces.add(id);
  }
  return {
    ...hints,
    geometryHints: Array.isArray(hints.geometryHints) ? hints.geometryHints : [],
    curvatureGuards: Array.isArray(hints.curvatureGuards) ? hints.curvatureGuards : [],
    speedCaps: Array.isArray(hints.speedCaps) ? hints.speedCaps : [],
    speedFloors: Array.isArray(hints.speedFloors) ? hints.speedFloors : [],
    replaces,
  };
}

function applyReferenceGeometryHints(referenceHints, offsets, centerline, normals, cumulative, barriers, trackLimits, minClearance) {
  if (!referenceHints.geometryHints.length) return offsets;

  let result = Array.from(offsets);
  for (const hint of referenceHints.geometryHints) {
    if (!Array.isArray(hint.offsetProfile) || hint.offsetProfile.length < 2) continue;
    result = applyDistanceOffsetProfile(result, hint.offsetProfile, {
      centerline,
      normals,
      cumulative,
      barriers,
      trackLimits,
      minClearance,
      blendWeight: hint.blendWeight ?? 0.85,
      ramp: hint.ramp ?? 70,
      maxAbsOffset: hint.maxAbsOffset ?? 6.5,
      minBarrierClearance: hint.minBarrierClearance,
      smoothingPasses: hint.smoothingPasses ?? 6,
    });
  }
  return result;
}

function applyDistanceOffsetProfile(offsets, points, options) {
  const sortedPoints = [...points]
    .filter(p => Number.isFinite(p.dist) && Number.isFinite(p.offset))
    .sort((a, b) => a.dist - b.dist);
  if (sortedPoints.length < 2) return offsets;

  const result = Array.from(offsets);
  const start = sortedPoints[0].dist;
  const end = sortedPoints[sortedPoints.length - 1].dist;
  const blendWeight = Math.max(0, Math.min(1, options.blendWeight));
  const requiredClearance = Math.max(
    options.minBarrierClearance ?? 0,
    (options.minClearance ?? 3.0) - 0.5
  );

  for (let i = 0; i < result.length; i++) {
    const d = options.cumulative[i];
    if (d < start || d > end) continue;

    const profileOffset = interpolateDistanceOffset(sortedPoints, d);
    const rangeWeight = smoothRangeWeight(d, start, end, options.ramp) * blendWeight;
    if (rangeWeight <= 0) continue;

    const desiredOffset = result[i] * (1 - rangeWeight) + profileOffset * rangeWeight;
    let blend = 1;
    for (let attempt = 0; attempt < 7; attempt++) {
      const candidateOffset = Math.max(
        -options.maxAbsOffset,
        Math.min(options.maxAbsOffset, result[i] + (desiredOffset - result[i]) * blend)
      );
      const candidate = {
        x: options.centerline[i].x + options.normals[i].x * candidateOffset,
        z: options.centerline[i].z + options.normals[i].z * candidateOffset
      };
      const insideLimits = !options.trackLimits || isInsideTrackLimits(candidate.x, candidate.z, options.trackLimits);
      const barrierClear = !options.barriers || findClosestBarrier(candidate.x, candidate.z, options.barriers).dist >= requiredClearance;
      if (insideLimits && barrierClear) {
        result[i] = candidateOffset;
        break;
      }
      blend *= 0.5;
    }
  }

  for (let pass = 0; pass < options.smoothingPasses; pass++) {
    const smoothed = result.slice();
    for (let i = 0; i < result.length; i++) {
      const d = options.cumulative[i];
      if (d < start || d > end) continue;

      const prev = (i - 1 + result.length) % result.length;
      const next = (i + 1) % result.length;
      const candidateOffset = result[prev] * 0.22 + result[i] * 0.56 + result[next] * 0.22;
      const candidate = {
        x: options.centerline[i].x + options.normals[i].x * candidateOffset,
        z: options.centerline[i].z + options.normals[i].z * candidateOffset
      };
      const insideLimits = !options.trackLimits || isInsideTrackLimits(candidate.x, candidate.z, options.trackLimits);
      const barrierClear = !options.barriers || findClosestBarrier(candidate.x, candidate.z, options.barriers).dist >= requiredClearance;
      if (insideLimits && barrierClear) {
        smoothed[i] = candidateOffset;
      }
    }
    for (let i = 0; i < result.length; i++) result[i] = smoothed[i];
  }

  return result;
}

function applyMiamiFastBendOffsetMacro(trackId, offsets, centerline, normals, cumulative, barriers, trackLimits, minClearance) {
  if (trackId !== 'miami') return offsets;

  const points = [
    { dist: 1620, offset: 0 },
    { dist: 1740, offset: -0.9 },
    { dist: 1840, offset: -1.0 },
    { dist: 1960, offset: 0.7 },
    { dist: 2110, offset: 0.6 },
    { dist: 2320, offset: 0 },
  ];
  return applyDistanceOffsetProfile(offsets, points, {
    centerline,
    normals,
    cumulative,
    barriers,
    trackLimits,
    minClearance,
    blendWeight: 1,
    ramp: 70,
    maxAbsOffset: 6.5,
    minBarrierClearance: 4.0,
    smoothingPasses: 6,
  });
}

function interpolateDistanceOffset(points, distance) {
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (distance < a.dist || distance > b.dist) continue;

    const t = Math.max(0, Math.min(1, (distance - a.dist) / Math.max(1, b.dist - a.dist)));
    const smoothT = t * t * (3 - 2 * t);
    return a.offset + (b.offset - a.offset) * smoothT;
  }
  return 0;
}

function smoothRangeWeight(distance, start, end, ramp) {
  const enter = Math.max(0, Math.min(1, (distance - start) / ramp));
  const exit = Math.max(0, Math.min(1, (end - distance) / ramp));
  const weight = Math.min(enter, exit);
  return weight * weight * (3 - 2 * weight);
}

function applyReferenceCurvatureGuards(referenceHints, curvatures, signedCurvatures, segmentLengths) {
  if (!referenceHints.curvatureGuards.length) return;

  let distance = 0;
  for (let i = 0; i < curvatures.length; i++) {
    for (const guard of referenceHints.curvatureGuards) {
      if (distance < guard.startDistance || distance > guard.endDistance) continue;
      const cap = guard.maxCurvature;
      if (!Number.isFinite(cap) || cap <= 0) continue;

      const abs = Math.abs(signedCurvatures[i] || 0);
      if (abs > cap) {
        const sign = Math.sign(signedCurvatures[i]) || 1;
        signedCurvatures[i] = sign * cap;
        curvatures[i] = cap;
      }
      break;
    }
    distance += segmentLengths[i] || 0;
  }
}

function applyReferenceSpeedHints(referenceHints, speeds, segmentLengths) {
  if (!referenceHints.speedCaps.length && !referenceHints.speedFloors.length) return;

  let distance = 0;
  for (let i = 0; i < speeds.length; i++) {
    for (const floor of referenceHints.speedFloors) {
      if (distance < floor.startDistance || distance > floor.endDistance) continue;
      const minSpeed = floor.minSpeedKmh / 3.6;
      if (Number.isFinite(minSpeed) && minSpeed > 0) {
        speeds[i] = Math.max(speeds[i], minSpeed);
      }
      break;
    }

    for (const cap of referenceHints.speedCaps) {
      if (distance < cap.startDistance || distance > cap.endDistance) continue;
      const maxSpeed = cap.maxSpeedKmh / 3.6;
      if (Number.isFinite(maxSpeed) && maxSpeed > 0) {
        speeds[i] = Math.min(speeds[i], maxSpeed);
      }
      break;
    }
    distance += segmentLengths[i] || 0;
  }
}

function applyMiamiFastBendCurvatureGuard(trackId, curvatures, signedCurvatures, segmentLengths) {
  if (trackId !== 'miami') return;

  let distance = 0;
  for (let i = 0; i < curvatures.length; i++) {
    if (distance >= 1700 && distance <= 2250) {
      const cap = distance >= 1880 && distance <= 2050 ? 0.0088 : 0.0100;
      const abs = Math.abs(signedCurvatures[i] || 0);
      if (abs > cap) {
        const sign = Math.sign(signedCurvatures[i]) || 1;
        signedCurvatures[i] = sign * cap;
        curvatures[i] = cap;
      }
    }
    distance += segmentLengths[i] || 0;
  }
}

function applyFirstCornerTrackMargin(waypoints, curvatures, segmentLengths, trackLimits) {
  if (!trackLimits) return;
  const n = waypoints.length;
  if (n === 0) return;

  const cumulative = new Float64Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    cumulative[i] = total;
    total += segmentLengths[i] || 0;
  }

  let apexIdx = -1;
  let apexCurv = 0;
  for (let i = 0; i < n && cumulative[i] < 320; i++) {
    if (curvatures[i] > apexCurv) {
      apexCurv = curvatures[i];
      apexIdx = i;
    }
  }
  if (apexIdx < 0 || apexCurv < 0.03) return;

  const apexDist = cumulative[apexIdx];
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      const rel = cumulative[i] - apexDist;
      if (rel < -45 || rel > 105) continue;

      const desired = rel < 45 ? 5.2 : 4.4;
      const wp = waypoints[i];
      const edge = closestTrackEdgeVector(wp.x, wp.z, trackLimits);
      if (edge.dist >= desired || edge.dist < 0.001) continue;

      const push = desired - edge.dist;
      const candidate = {
        x: wp.x + edge.nx * push,
        z: wp.z + edge.nz * push,
      };
      if (isInsideTrackLimits(candidate.x, candidate.z, trackLimits)) {
        waypoints[i] = candidate;
      }
    }
  }
}

function applyHighCurvatureTrackMargin(waypoints, curvatures, trackLimits) {
  if (!trackLimits) return;
  const n = waypoints.length;
  for (let i = 0; i < n; i++) {
    const curv = curvatures[i] || 0;
    if (curv < 0.025) continue;

    const desired = curv > 0.035 ? 5.2 : 4.4;
    const wp = waypoints[i];
    const edge = closestTrackEdgeVector(wp.x, wp.z, trackLimits);
    if (edge.dist >= desired || edge.dist < 0.001) continue;

    const push = desired - edge.dist;
    const candidate = {
      x: wp.x + edge.nx * push,
      z: wp.z + edge.nz * push,
    };
    if (isInsideTrackLimits(candidate.x, candidate.z, trackLimits)) {
      waypoints[i] = candidate;
    }
  }
}

/**
 * Penalty for high curvature and rapid curvature changes
 */
