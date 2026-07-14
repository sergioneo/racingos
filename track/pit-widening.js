/**
 * track/pit-widening.js — shared pit-lane track-edge widening.
 *
 * This was duplicated verbatim in track/mesh.js (createTrackMesh — the browser render
 * path) and track/barriers.js (_buildTrackEdges — the headless buildTrackLayout/precompute
 * path). Both copies were functionally identical (differing only in comments/formatting);
 * this is now the single source of truth so the load-bearing pit geometry — which feeds
 * barrier colliders and therefore the simulation — cannot silently drift between the
 * rendered game and the headless sim/precompute.
 *
 * Widens the barrier edge on the pit side (mutating barrierLeftPoints/barrierRightPoints
 * in place) and records the main-barrier opening into barrierOpenings.
 *
 * @param {object} ctx
 *   points:              smoothed centerline points.
 *   pitLane:             circuit pit-lane spec (null → no-op).
 *   leftPoints/rightPoints: visual track edges (read-only here).
 *   barrierLeftPoints/barrierRightPoints: barrier edges — MUTATED in place.
 *   normals:             per-point centerline normals {nx,nz}.
 *   halfWidth:           trackWidth / 2.
 *   barrierOpenings:     array — the main-barrier opening is pushed onto it.
 *   resampleOpenPolyline(pts, spacing): resampler (CircuitLoader method, bound by caller).
 */
export function applyPitWidening(ctx) {
  const {
    points, pitLane, leftPoints, rightPoints,
    barrierLeftPoints, barrierRightPoints, normals, halfWidth,
    barrierOpenings, resampleOpenPolyline,
  } = ctx;
  if (!pitLane) return;

  const pitPoints = pitLane.points;
  const pitEntry = pitPoints[0];
  const pitExit = pitPoints[pitPoints.length - 1];
  let entryIdx = 0, exitIdx = 0;
  let minED = Infinity, minXD = Infinity;
  for (let i = 0; i < points.length; i++) {
    const de = (points[i].x - pitEntry.x) ** 2 + (points[i].z - pitEntry.z) ** 2;
    const dx = (points[i].x - pitExit.x) ** 2 + (points[i].z - pitExit.z) ** 2;
    if (de < minED) { minED = de; entryIdx = i; }
    if (dx < minXD) { minXD = dx; exitIdx = i; }
  }

  const pitMid = pitPoints[Math.floor(pitPoints.length / 2)];
  const leftMidD = (leftPoints[entryIdx].x - pitMid.x) ** 2 + (leftPoints[entryIdx].z - pitMid.z) ** 2;
  const rightMidD = (rightPoints[entryIdx].x - pitMid.x) ** 2 + (rightPoints[entryIdx].z - pitMid.z) ** 2;
  let widenLeft = leftMidD < rightMidD;
  if (pitLane.side === 'left') widenLeft = true;
  if (pitLane.side === 'right') widenLeft = false;

  const wideningOptions = pitLane.trackWidening || {};
  const pitWidth = pitLane.width || 8;
  const entryWidth = pitLane.entryWidth || pitWidth;
  const exitWidth = pitLane.exitWidth || pitWidth;
  const fullWidthStartDistance = pitLane.fullWidthStartDistance || pitLane.wallStartDistance || 0;
  const fullWidthEndDistance = pitLane.fullWidthEndDistance || pitLane.wallEndDistance || Infinity;
  const exitWidthStartDistance = pitLane.exitWidthStartDistance ?? fullWidthEndDistance;
  const exitWidthTransitionDistance = pitLane.exitWidthTransitionDistance ?? null;
  const entryWidthHoldUntilDistance = pitLane.entryWidthHoldUntilDistance ?? null;
  const entryWidthTransitionDistance = pitLane.entryWidthTransitionDistance || 30;
  const margin = wideningOptions.margin ?? 3;
  const resampleSpacing = wideningOptions.resampleSpacing || pitLane.resampleSpacing || 8;
  const widenSamples = resampleOpenPolyline(pitPoints, resampleSpacing);
  const sampleDistances = [0];
  for (let i = 1; i < widenSamples.length; i++) {
    sampleDistances.push(sampleDistances[i - 1] + Math.hypot(
      widenSamples[i].x - widenSamples[i - 1].x,
      widenSamples[i].z - widenSamples[i - 1].z
    ));
  }
  const pitTotalLength = sampleDistances[sampleDistances.length - 1] || 1;
  const getPitWidthAtDistance = (dist) => {
    if (entryWidthHoldUntilDistance !== null) {
      if (dist < entryWidthHoldUntilDistance) return entryWidth;
      const transitionEnd = entryWidthHoldUntilDistance + Math.max(1, entryWidthTransitionDistance);
      if (dist < transitionEnd) {
        const t = Math.max(0, Math.min(1, (dist - entryWidthHoldUntilDistance) / Math.max(1, entryWidthTransitionDistance)));
        return entryWidth + (pitWidth - entryWidth) * (t * t * (3 - 2 * t));
      }
      if (dist < exitWidthStartDistance) return pitWidth;
    }
    if (dist < fullWidthStartDistance) {
      const t = Math.max(0, Math.min(1, dist / Math.max(1, fullWidthStartDistance)));
      return entryWidth + (pitWidth - entryWidth) * (t * t * (3 - 2 * t));
    }
    if (dist > exitWidthStartDistance) {
      const transitionDistance = exitWidthTransitionDistance ?? (pitTotalLength - exitWidthStartDistance);
      const t = Math.max(0, Math.min(1, (dist - exitWidthStartDistance) / Math.max(1, transitionDistance)));
      return pitWidth + (exitWidth - pitWidth) * (t * t * (3 - 2 * t));
    }
    return pitWidth;
  };

  const pitOuterOffset = new Map();
  for (let sampleIdx = 0; sampleIdx < widenSamples.length; sampleIdx++) {
    const pp = widenSamples[sampleIdx];
    let bestIdx = 0, bestDist = Infinity;
    for (let i = 0; i < points.length; i++) {
      const d = (points[i].x - pp.x) ** 2 + (points[i].z - pp.z) ** 2;
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    const nm = normals[bestIdx];
    const lateral = Math.abs((pp.x - points[bestIdx].x) * nm.nx + (pp.z - points[bestIdx].z) * nm.nz);
    const dist = lateral + getPitWidthAtDistance(sampleDistances[sampleIdx]) / 2 + margin;
    const existing = pitOuterOffset.get(bestIdx) || 0;
    pitOuterOffset.set(bestIdx, Math.max(existing, dist));
  }

  let gapIndices = [];
  if (entryIdx > exitIdx) {
    for (let i = entryIdx; i < points.length; i++) gapIndices.push(i);
    for (let i = 0; i <= exitIdx; i++) gapIndices.push(i);
  } else {
    for (let i = entryIdx; i <= exitIdx; i++) gapIndices.push(i);
  }

  const offsets = new Float32Array(points.length);
  for (const [idx, dist] of pitOuterOffset) offsets[idx] = Math.max(offsets[idx], dist);
  const gapPosition = new Map();
  gapIndices.forEach((idx, pos) => gapPosition.set(idx, pos));
  const anchors = [...pitOuterOffset.entries()]
    .filter(([idx]) => gapPosition.has(idx))
    .map(([idx, dist]) => ({ pos: gapPosition.get(idx), dist }))
    .sort((a, b) => a.pos - b.pos);
  if (anchors.length > 0) {
    for (let p = 0; p < gapIndices.length; p++) {
      let prev = anchors[0];
      let next = anchors[anchors.length - 1];
      for (let a = 0; a < anchors.length; a++) {
        if (anchors[a].pos <= p) prev = anchors[a];
        if (anchors[a].pos >= p) { next = anchors[a]; break; }
      }
      const span = Math.max(1, next.pos - prev.pos);
      const t = Math.max(0, Math.min(1, (p - prev.pos) / span));
      const eased = t * t * (3 - 2 * t);
      offsets[gapIndices[p]] = prev.dist + (next.dist - prev.dist) * eased;
    }
  }
  const taperCount = Math.min(wideningOptions.taperPoints || 18, Math.floor(gapIndices.length / 2));
  for (let p = 0; p < gapIndices.length; p++) {
    const edgeT = Math.min(1, p / Math.max(1, taperCount), (gapIndices.length - 1 - p) / Math.max(1, taperCount));
    const smoothEdgeT = edgeT * edgeT * (3 - 2 * edgeT);
    offsets[gapIndices[p]] = halfWidth + (offsets[gapIndices[p]] - halfWidth) * smoothEdgeT;
  }
  for (let pass = 0; pass < 4; pass++) {
    const copy = new Float32Array(offsets);
    for (const idx of gapIndices) {
      const prev = (idx - 1 + points.length) % points.length;
      const next = (idx + 1) % points.length;
      offsets[idx] = Math.max(halfWidth, copy[idx] * 0.5 + copy[prev] * 0.25 + copy[next] * 0.25);
    }
  }

  const edgeToWiden = widenLeft ? barrierLeftPoints : barrierRightPoints;
  const sign = widenLeft ? 1 : -1;
  // The opening normally starts just past the pit reference line's entry. When a surveyed
  // entry barrier exists (the real main wall diverging into the pit outer wall), open the
  // generated main barrier where that wall begins so it hands off to the authored wall
  // rather than running straight through the fork.
  let openingStartIdx = (entryIdx + 2) % points.length;
  const entryBarrier = pitLane.entryOuterBarrierPoints;
  if (Array.isArray(entryBarrier) && entryBarrier.length >= 2) {
    const divergeStart = entryBarrier[0];
    let bestIdx = 0, bestDist = Infinity;
    for (let i = 0; i < points.length; i++) {
      const dx = points[i].x - divergeStart.x;
      const dz = points[i].z - divergeStart.z;
      const d = dx * dx + dz * dz;
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    openingStartIdx = bestIdx;
  }
  barrierOpenings.push({ side: sign, startIdx: openingStartIdx, endIdx: exitIdx });
  for (const idx of gapIndices) {
    if (offsets[idx] > halfWidth) {
      const nm = normals[idx];
      const newDist = offsets[idx];
      edgeToWiden[idx] = {
        x: points[idx].x + nm.nx * newDist * sign,
        z: points[idx].z + nm.nz * newDist * sign,
        y: points[idx].y,
      };
    }
  }
  console.log(`Pit lane: widened ${widenLeft ? 'left' : 'right'} edge for ${gapIndices.length} points (entry=${entryIdx}, opening=${openingStartIdx}, exit=${exitIdx})`);
}
