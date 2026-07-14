// Pure helper for the no-heightmap ground fallback in displaceTerrain.
//
// When a circuit has neither a DEM heightmap nor a survey, the surrounding
// ground plane is warped from the track centerline elevation instead. Extracted
// here (free of THREE / browser globals) so the elevation policy is unit-testable.
//
// Policy per vertex, given the track elevation `trackY` at this point and its
// `dist` from the track:
//   - FLAT_OUT  : how far the ground stays at (near) track level before sloping.
//   - NEAR_DROP : how far below the track surface the near-track ground sits, so
//                 the track/runoff/apron meshes (which carry polygonOffset) win.
//
// Sloped non-surveyed tracks need a generous NEAR_DROP (0.5 m): the flat-extended
// centerline ground is imprecise, so it's pushed well below to avoid poking
// through the track between coarse ground-grid samples.
//
// Surveyed tracks keep a wide flat band (85 m) at a modest 0.15 m drop so the
// surveyed runoff surfaces (which sit at track level) don't float over the ground.
//
// FLAT circuits (no meaningful centerline elevation) need NEITHER a deep moat nor
// a near slope: the flat-extended ground is exact, so a 0.5 m near-track trench
// only creates visible cliffs where a flat painted apron / runoff sheet ends over
// the sunk ground (the "floating apron" bug). Keep the ground nearly flush with
// the track out to the wide band instead — just far enough below for layering.
const FLAT_OUT_NEAR = 7.0;     // non-surveyed sloped: only the immediate shoulder
const FLAT_OUT_WIDE = 85.0;    // surveyed / flat: keep ground level far out
const SLOPE_RATIO   = 10.0;
const MIN_FADE      = 20.0;

export const NEAR_DROP_FLAT     = 0.02;  // flat circuits: ~flush, hides the cliff
export const NEAR_DROP_SURVEYED = 0.15;
export const NEAR_DROP_SLOPED   = 0.5;

export function computeFallbackGroundY(trackY, dist, { surveyed = false, flat = false } = {}) {
  const flatLike = surveyed || flat;
  const FLAT_OUT = flatLike ? FLAT_OUT_WIDE : FLAT_OUT_NEAR;
  const NEAR_DROP = flat ? NEAR_DROP_FLAT : (surveyed ? NEAR_DROP_SURVEYED : NEAR_DROP_SLOPED);

  if (dist < FLAT_OUT) {
    return trackY - NEAR_DROP;
  }
  const fadeEnd = FLAT_OUT + Math.max(MIN_FADE, trackY * SLOPE_RATIO);
  if (dist >= fadeEnd) return 0;
  const t = (dist - FLAT_OUT) / (fadeEnd - FLAT_OUT);
  return trackY * (1 - t * t);
}

// True when a track's centerline has no meaningful elevation variation, so the
// flat-ground policy applies. `worldCenterline` is an array of {x,y,z} points.
export function isFlatCenterline(worldCenterline, thresholdMeters = 2.0) {
  if (!worldCenterline || worldCenterline.length === 0) return false;
  let minY = Infinity, maxY = -Infinity;
  for (const p of worldCenterline) {
    const y = p.y || 0;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return (maxY - minY) < thresholdMeters;
}
