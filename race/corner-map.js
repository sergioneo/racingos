// Corner map: derive an ordered list of corners for a track from its racing
// line, so the qualifying coach can talk about "T5" / "Turn 3" and know where
// each apex is. Pure: does not mutate the racing line.
//
// When turn markers are supplied (authored `turns`), each marker becomes one
// corner with its real name, and the apex is refined to the local curvature
// peak near the marker. Without markers (unnamed tracks) corners are detected
// from curvature regions and numbered sequentially.

import { classifyWaypointCorners } from '../ai/racing-line-evaluation.js';

const CORNER_THRESHOLD = 0.0025; // curvature (1/m) above which we're "in a corner"
const MIN_PEAK = 0.005;          // a detected (unnamed) corner needs this peak curvature
const MERGE_GAP_M = 20;          // detected corners closer than this merge (e.g. a chicane)
const APEX_REFINE_M = 45;        // search radius around a marker for the true apex
const WINDOW_MAX_M = 80;         // max corner half-span when expanding entry/exit
const WINDOW_MIN_WP = 4;         // minimum entry/exit bracket around the apex (waypoints)

/**
 * @param {object} racingLine { waypoints, curvatures, signedCurvatures,
 *        segmentLengths, targetSpeeds, cumulativeDistances, totalLength }
 * @param {object} [options]
 * @param {Array<{name:string,x:number,z:number}>} [options.turns] turn markers
 *        in local coords; when present each corner is named by its marker.
 * @param {(distance:number)=>number} [options.getSectorForDistance]
 * @returns {Array<object>} ordered corners with entry/apex/exit waypoints, etc.
 */
export function buildCornerMap(racingLine, options = {}) {
  const { curvatures, signedCurvatures, targetSpeeds, cumulativeDistances, waypoints } = racingLine || {};
  const segmentLengths = racingLine?.segmentLengths;
  const n = curvatures?.length || 0;
  if (!n || !Array.isArray(waypoints)) return [];

  // Classify into a throwaway meta array so we never touch racingLine.waypointMeta.
  const meta = Array.from({ length: n }, () => ({}));
  classifyWaypointCorners(meta, curvatures, signedCurvatures, segmentLengths || new Array(n).fill(5));

  const distAt = (i) => cumulativeDistances?.[i] ?? i * 5;
  const segLen = (i) => segmentLengths?.[i] ?? 5;

  const makeCorner = (apexWp, entryWp, exitWp, name) => ({
    entryWp,
    apexWp,
    exitWp,
    direction: Math.sign(signedCurvatures[apexWp]) || 1,
    cornerType: meta[apexWp].cornerType || null,
    apexTargetSpeedKmh: (targetSpeeds?.[apexWp] || 0) * 3.6,
    apexDistance: distAt(apexWp),
    apexPoint: { x: waypoints[apexWp].x, z: waypoints[apexWp].z },
    name,
  });

  // Expand entry/exit out from an apex while still curving, with a min bracket.
  const expand = (apexWp) => {
    let entry = apexWp, exit = apexWp, back = 0, fwd = 0;
    while (entry > 0 && curvatures[entry - 1] > CORNER_THRESHOLD && back < WINDOW_MAX_M) { back += segLen(entry - 1); entry--; }
    while (exit < n - 1 && curvatures[exit + 1] > CORNER_THRESHOLD && fwd < WINDOW_MAX_M) { fwd += segLen(exit); exit++; }
    entry = Math.max(0, Math.min(entry, apexWp - WINDOW_MIN_WP));
    exit = Math.min(n - 1, Math.max(exit, apexWp + WINDOW_MIN_WP));
    return [entry, exit];
  };

  let corners;

  if (Array.isArray(options.turns) && options.turns.length) {
    // Marker-driven: one corner per turn marker (authoritative names).
    const seen = new Map(); // apexWp -> corner, to dedupe markers that snap together
    for (const turn of options.turns) {
      // Nearest waypoint to the marker, then refine to the local curvature peak.
      let nw = 0, nd = Infinity;
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(waypoints[i].x - turn.x, waypoints[i].z - turn.z);
        if (d < nd) { nd = d; nw = i; }
      }
      let peak = nw, span = 0, i = nw;
      while (i > 0 && span < APEX_REFINE_M) { i--; span += segLen(i); if (curvatures[i] > curvatures[peak]) peak = i; }
      span = 0; i = nw;
      while (i < n - 1 && span < APEX_REFINE_M) { span += segLen(i); i++; if (curvatures[i] > curvatures[peak]) peak = i; }

      const [entryWp, exitWp] = expand(peak);
      const corner = makeCorner(peak, entryWp, exitWp, turn.name);
      if (!seen.has(peak)) seen.set(peak, corner);
    }
    corners = [...seen.values()];
  } else {
    // Curvature-region detection with sequential names (unnamed tracks).
    const runs = [];
    let cur = null;
    for (let i = 0; i < n; i++) {
      if (curvatures[i] > CORNER_THRESHOLD) {
        if (!cur) { cur = []; runs.push(cur); }
        cur.push(i);
      } else {
        cur = null;
      }
    }
    // Merge a run touching the start/finish seam (closed loop).
    if (runs.length > 1 && runs[0][0] === 0 && runs[runs.length - 1].at(-1) === n - 1) {
      const last = runs.pop();
      runs[0] = last.concat(runs[0]);
    }
    // Merge runs separated by a short straight.
    const merged = [];
    for (const run of runs) {
      const prev = merged[merged.length - 1];
      if (prev) {
        const gap = distAt(run[0]) - distAt(prev.at(-1));
        if (gap >= 0 && gap < MERGE_GAP_M) { merged[merged.length - 1] = prev.concat(run); continue; }
      }
      merged.push(run);
    }
    corners = [];
    for (const indices of merged) {
      let apexWp = indices[0];
      for (const i of indices) if (curvatures[i] > curvatures[apexWp]) apexWp = i;
      if (curvatures[apexWp] < MIN_PEAK) continue;
      corners.push(makeCorner(apexWp, indices[0], indices.at(-1), null));
    }
  }

  corners.sort((a, b) => a.apexDistance - b.apexDistance);
  corners.forEach((corner, idx) => {
    corner.index = idx;
    if (!corner.name) corner.name = `Turn ${idx + 1}`;
    if (typeof options.getSectorForDistance === 'function') {
      corner.sector = options.getSectorForDistance(corner.apexDistance);
    }
  });

  return corners;
}
