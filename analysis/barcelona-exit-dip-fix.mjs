// Fixes the quantized DEM staircase on the descent after the T4/T5 corner.
//
// The geojson renders the (real) ~10m dip after the corner as 119, 115×4,
// then an instant step back to 119 — reality (Copernicus DSM GLO-30, float)
// bottoms near 114.8m and climbs back smoothly over ~250m. Values below were
// sampled from the Copernicus COG on 2026-06-11 (bilinear, same tile the
// terrain heightmap is generated from); the user's GPS survey agrees with
// this datum to within 0.7m at the corner.
//
// Run from repo root: node analysis/barcelona-exit-dip-fix.mjs
// Then: node generate-terrain.js barcelona && node analysis/barcelona-t4-apply.mjs

import fs from 'fs';

const GEOJSON_PATH = new URL('../circuits/barcelona.geojson', import.meta.url);
const geo = JSON.parse(fs.readFileSync(GEOJSON_PATH, 'utf8'));
const coords = geo.features[0].geometry.coordinates;

// index (post-ref-insertion) -> Copernicus elevation
const fixes = new Map([
  [72, 118.4], [73, 115.9], [74, 115.7], [75, 115.2], [76, 114.8],
  [77, 115.1], [78, 115.6], [79, 116.0], [80, 116.3], [81, 116.9],
  [82, 117.2],
]);

// Guard: only apply to the expected quantized values (119/115), so a re-run
// or a structurally different file can't corrupt anything.
const expected = new Map([
  [72, 119], [73, 115], [74, 115], [75, 115], [76, 115],
  [77, 119], [78, 119], [79, 119], [80, 119], [81, 119], [82, 119],
]);

let applied = 0;
for (const [i, elev] of fixes) {
  const cur = coords[i][2];
  if (cur === elev) continue; // already applied
  if (cur !== expected.get(i)) {
    console.error(`i=${i}: expected ${expected.get(i)} or ${elev}, found ${cur} — aborting (file layout changed?)`);
    process.exit(1);
  }
  coords[i][2] = elev;
  applied++;
  console.log(`i=${i}  ${cur} -> ${elev}`);
}

if (applied > 0) {
  fs.writeFileSync(GEOJSON_PATH, JSON.stringify(geo));
  console.log(`geojson written (${applied} points updated)`);
} else {
  console.log('already applied — nothing to do');
}
