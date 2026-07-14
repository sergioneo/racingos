#!/usr/bin/env node
// Regression test for the "floating runoff apron" bug.
//
// On heightmap-less, FLAT circuits (e.g. Miami) the no-DEM ground fallback used
// to dig a 0.5 m "moat" within 7 m of the track (NEAR_DROP for non-surveyed).
// Painted aprons / runoff are flat sheets pinned at the track datum (~0.017),
// so wherever a flat sheet ended over that sunk ground it floated ~0.13 m above
// it. For a flat circuit the moat is unnecessary (the flat-extended ground is
// exact) and only creates visible cliffs, so the ground must stay nearly flush
// with the track. This locks that behavior while preserving the moat/embankment
// for sloped non-surveyed tracks and the wide flat band for surveyed tracks.
import assert from 'node:assert/strict';
import { computeFallbackGroundY } from '../environment/terrain-fallback.js';

const trackY = 0; // flat-track centerline datum

// --- Flat circuit: ground stays flush with the track (no moat) -------------
{
  const near = computeFallbackGroundY(trackY, 3.5, { surveyed: false, flat: true });
  // Must sit just below the track datum, NOT 0.5 m under it.
  assert.ok(near < trackY, `flat near ground should be below track (got ${near})`);
  assert.ok(trackY - near <= 0.06, `flat near ground must be ~flush, drop ${(trackY - near).toFixed(3)} > 0.06`);

  // The painted apron renders at TRACK_ASPHALT + 0.002 = 0.017. The visible gap
  // at the apron's outer edge is apronY - groundY; it must be small (< 0.05).
  const apronY = 0.017;
  assert.ok(apronY - near < 0.05, `flat apron-edge gap ${(apronY - near).toFixed(3)} must be < 0.05`);

  // Flat band extends well past the old 7 m moat — a point 50 m out is still flush.
  const far = computeFallbackGroundY(trackY, 50, { surveyed: false, flat: true });
  assert.ok(trackY - far <= 0.06, `flat ground at 50 m must stay flush (drop ${(trackY - far).toFixed(3)})`);
}

// --- Sloped non-surveyed circuit: moat preserved (regression guard) --------
{
  const near = computeFallbackGroundY(5.0, 3.5, { surveyed: false, flat: false });
  assert.equal(near, 5.0 - 0.5, 'sloped non-surveyed keeps the 0.5 m near-track drop');
}

// --- Surveyed circuit: wide flat band + 0.15 drop preserved ----------------
{
  const near = computeFallbackGroundY(2.0, 60, { surveyed: true, flat: false });
  // 60 m is inside the surveyed FLAT_OUT (85 m), so it's still the near drop.
  assert.equal(near, 2.0 - 0.15, 'surveyed keeps 0.15 m drop out to the wide flat band');
}

// --- Far field fades to zero regardless ------------------------------------
{
  const far = computeFallbackGroundY(0, 1000, { surveyed: false, flat: false });
  assert.equal(far, 0, 'far ground fades to world datum 0');
}

console.log('terrain-fallback-ground tests passed');
