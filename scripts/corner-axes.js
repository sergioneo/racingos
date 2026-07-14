// Per-corner optimizer axes.
//
// Given a corner map (each corner enriched with entry/apex/exit distances, the
// natural apex target speed, and its CURRENT offset-from-centerline), produce
// reference-hint entries the pace-optimizer can hill-climb — one set per corner:
//
//   speedCap   (narrow apex window, seeded just ABOVE natural -> non-binding)
//                -> lower it to SLOW the apex
//   speedFloor (narrow apex window, seeded just BELOW natural -> non-binding)
//                -> raise it to COMMIT faster through the apex
//   geometryHint (offset seeded at the corner's CURRENT offset-from-centerline)
//                -> the apex offset is the tunable L/R axis; blending toward the
//                   current offset is a no-op, so the baseline is unchanged.
//
// Everything is seeded NEUTRAL so the baseline reproduces the current line; the
// optimizer explores per-corner deltas on top of it. Geometry is auto-clamped to
// barrier clearance / track limits at apply time, so it can't drive into a wall.

export function slug(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

// Signed perpendicular offset of a point from a centerline polyline. Sign is by
// the 2D cross product of the nearest segment direction with the point vector
// (consistent L/R), matching the racing-line normal convention closely enough to
// seed a neutral geometry hint.
export function signedOffsetToPolyline(px, pz, centerline) {
  let best = Infinity;
  let bestSigned = 0;
  for (let i = 0; i < centerline.length - 1; i++) {
    const a = centerline[i];
    const b = centerline[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen2 = dx * dx + dz * dz || 1e-9;
    let t = ((px - a.x) * dx + (pz - a.z) * dz) / segLen2;
    t = Math.max(0, Math.min(1, t));
    const cx = a.x + dx * t;
    const cz = a.z + dz * t;
    const d2 = (px - cx) * (px - cx) + (pz - cz) * (pz - cz);
    if (d2 < best) {
      best = d2;
      const segLen = Math.sqrt(segLen2);
      // cross(segDir, point-a) gives signed side.
      const cross = (dx * (pz - a.z) - dz * (px - a.x)) / segLen;
      bestSigned = cross; // magnitude ≈ perpendicular distance for the nearest seg
    }
  }
  return bestSigned;
}

export function buildCornerAxes(corners, opts = {}) {
  const minClearance = opts.minClearance ?? 5;
  const W = opts.speedWindow ?? 15;        // apex window half-width (m)
  const margin = opts.speedMargin ?? 3;    // km/h non-binding seed margin
  const headroom = opts.offsetHeadroom ?? 4; // m of L/R travel beyond the seed

  const speedCaps = [];
  const speedFloors = [];
  const geometryHints = [];

  corners.forEach((c, i) => {
    const base = `auto_c${i}_${slug(c.name) || `corner_${i}`}`;
    const entry = c.entryDistance;
    const apex = c.apexDistance;
    const exit = c.exitDistance;
    const apexKmh = Math.round(c.apexTargetSpeedKmh || 0);
    const sStart = Math.max(entry, apex - W);
    const sEnd = Math.min(exit, apex + W);
    const apexO = c.apexOffsetSeed ?? 0;
    const entryO = c.entryOffsetSeed ?? apexO;
    const exitO = c.exitOffsetSeed ?? apexO;
    const maxAbs = Math.round(Math.max(Math.abs(entryO), Math.abs(apexO), Math.abs(exitO)) + headroom);

    speedCaps.push({
      id: `${base}_cap`,
      startDistance: sStart,
      endDistance: sEnd,
      maxSpeedKmh: apexKmh + margin, // non-binding seed; lower to slow the apex
      reason: `auto per-corner apex cap (${c.name})`,
    });

    speedFloors.push({
      id: `${base}_floor`,
      startDistance: sStart,
      endDistance: sEnd,
      minSpeedKmh: apexKmh - margin, // non-binding seed; raise to commit faster
      reason: `auto per-corner apex floor (${c.name})`,
    });

    geometryHints.push({
      id: `${base}_geom`,
      startDistance: entry,
      endDistance: exit,
      blendWeight: 1.0,
      ramp: 30,
      // Range must contain the seeds plus L/R travel so the optimizer (which uses
      // ±maxAbsOffset) can move either side without a seed being clamped.
      maxAbsOffset: maxAbs,
      minBarrierClearance: minClearance,
      smoothingPasses: 5,
      // Follows the line's current entry/apex/exit offsets (neutral baseline).
      // The optimizer tunes only the apex point (interior) => L/R nudge with the
      // entry/exit anchored at their current positions.
      offsetProfile: [
        { dist: entry, offset: entryO },
        { dist: apex, offset: apexO },
        { dist: exit, offset: exitO },
      ],
    });
  });

  return { speedCaps, speedFloors, geometryHints };
}
