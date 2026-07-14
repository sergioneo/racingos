// Build a terrain heightmap from surveyed elevation pins (circuits/<id>.survey.json).
//
//   node tools/build-terrain-from-pins.mjs spielberg
//
// Mirrors generate-terrain.js (same grid format + coordinate/elevation transform)
// but the off-track terrain comes from the hand-dropped pins instead of the
// Copernicus DEM. Near the track it blends to the GeoJSON centerline elevation,
// exactly like the DEM path, so the road surface stays ground-truth. Output:
// environments/<id>.terrain.json — consumed by TerrainHeightmap (ground conform,
// surface draping, off-track car height).

import fs from 'fs';

const trackId = process.argv[2];
if (!trackId) { console.error('Usage: node tools/build-terrain-from-pins.mjs <trackId>'); process.exit(1); }

const geo = JSON.parse(fs.readFileSync(`circuits/${trackId}.geojson`, 'utf8'));
const survey = JSON.parse(fs.readFileSync(`circuits/${trackId}.survey.json`, 'utf8'));
const pins = survey.elevationPins || [];
if (pins.length === 0) { console.error('No elevationPins in survey'); process.exit(1); }

const mainCoords = geo.features[0].geometry.coordinates;
const props = geo.features[0].properties;

const R = 6371000, toRad = Math.PI / 180;
const refLon = mainCoords[0][0], refLat = mainCoords[0][1];
const rawXZ = (lon, lat) => ({
  x: R * (lon - refLon) * toRad * Math.cos(refLat * toRad),
  z: R * (lat - refLat) * toRad,
});

const rawPts = mainCoords.map(([lon, lat, elev = 0]) => ({ ...rawXZ(lon, lat), elevation: elev }));
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minElev = Infinity;
for (const p of rawPts) {
  minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
  minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  minElev = Math.min(minElev, p.elevation);
}
const centerX = (minX + maxX) / 2, centerZ = (minZ + maxZ) / 2;
let curLen = 0;
for (let i = 0; i < rawPts.length - 1; i++) curLen += Math.hypot(rawPts[i+1].x - rawPts[i].x, rawPts[i+1].z - rawPts[i].z);
const scale = props.length / curLen;
const ELEVATION_SCALE = 0.4;

// World-space centerline (z negated) for the near-track blend.
const worldCenterline = rawPts.map(p => ({
  x: (p.x - centerX) * scale,
  z: -((p.z - centerZ) * scale),
  y: (p.elevation - minElev) * scale * ELEVATION_SCALE,
}));
function trackElevationAt(sx, sz) {
  let bestD2 = Infinity, bi = 0, bt = 0;
  for (let i = 0; i < worldCenterline.length; i++) {
    const a = worldCenterline[i], b = worldCenterline[(i + 1) % worldCenterline.length];
    const abx = b.x - a.x, abz = b.z - a.z, len2 = abx*abx + abz*abz;
    if (len2 < 1e-4) continue;
    let t = Math.max(0, Math.min(1, ((sx - a.x) * abx + (sz - a.z) * abz) / len2));
    const cx = a.x + t * abx, cz = a.z + t * abz;
    const d2 = (sx - cx) ** 2 + (sz - cz) ** 2;
    if (d2 < bestD2) { bestD2 = d2; bi = i; bt = t; }
  }
  const a = worldCenterline[bi], b = worldCenterline[(bi + 1) % worldCenterline.length];
  return { y: a.y * (1 - bt) + b.y * bt, distance: Math.sqrt(bestD2) };
}

// Pins → world space + sim Y (same transform as the centerline).
const pinsWorld = pins.map(([lon, lat, elev]) => {
  const r = rawXZ(lon, lat);
  return {
    x: (r.x - centerX) * scale,
    z: -((r.z - centerZ) * scale),
    y: (elev - minElev) * scale * ELEVATION_SCALE,
  };
});

// Smooth Gaussian-weighted interpolation over the (sparse) pins. SIGMA ~ pin
// spacing so the surface is smooth rather than a field of IDW bullseyes. Also
// returns the distance to the nearest pin so areas with NO nearby pins (e.g. the
// main straight) don't get their elevation invented from distant pins — they
// fall back to the track elevation instead.
const SIGMA = 80;
const twoSig2 = 2 * SIGMA * SIGMA;
function pinSampleAt(sx, sz) {
  let wsum = 0, ysum = 0, nearest2 = Infinity;
  for (const p of pinsWorld) {
    const d2 = (p.x - sx) ** 2 + (p.z - sz) ** 2;
    if (d2 < nearest2) nearest2 = d2;
    const w = Math.exp(-d2 / twoSig2);
    wsum += w; ysum += w * p.y;
  }
  return { y: wsum > 1e-9 ? ysum / wsum : 0, nearest: Math.sqrt(nearest2) };
}
const clamp01 = (v) => Math.max(0, Math.min(1, v));

const SPACING = 25, COLS = 200, ROWS = 200, ORIGIN_X = -2500, ORIGIN_Z = -2500;
const BLEND_INNER = 15, BLEND_OUTER = 60;

const data = new Array(ROWS * COLS);
for (let row = 0; row < ROWS; row++) {
  for (let col = 0; col < COLS; col++) {
    const idx = row * COLS + col;
    const sx = ORIGIN_X + col * SPACING;
    const sz = ORIGIN_Z + row * SPACING;
    const pin = pinSampleAt(sx, sz);
    const track = trackElevationAt(sx, sz);

    // Blend weight toward pins: only when we're (a) off the track AND (b) a pin
    // is actually nearby. Where no pin is near (PIN_FAR), trust the track
    // elevation extended laterally instead of inventing height from far pins.
    // Pins are surveyed ground truth — where one is close, it WINS (even near the
    // track, where the nearest-centerline anchor can be a folded/elevated section
    // that's wrong for the local ground). Where no pin is near, fall back to the
    // track elevation extended laterally.
    const PIN_NEAR = 45, PIN_FAR = 120;
    const wPin = 1 - clamp01((pin.nearest - PIN_NEAR) / (PIN_FAR - PIN_NEAR));

    const finalY = track.y * (1 - wPin) + Math.max(0, pin.y) * wPin;
    data[idx] = Math.round(finalY * 1000) / 1000;
  }
}

// One light blur pass to remove grid stepping at the blend boundary.
{
  const a = Float64Array.from(data); const b = new Float64Array(data.length);
  for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLS; col++) {
    const i = row * COLS + col; let sum = a[i] * 4, cnt = 4;
    if (col > 0) { sum += a[i-1]; cnt++; }
    if (col < COLS-1) { sum += a[i+1]; cnt++; }
    if (row > 0) { sum += a[i-COLS]; cnt++; }
    if (row < ROWS-1) { sum += a[i+COLS]; cnt++; }
    b[i] = sum / cnt;
  }
  for (let i = 0; i < data.length; i++) data[i] = Math.round(b[i] * 1000) / 1000;
}

const output = { trackId, origin: { x: ORIGIN_X, z: ORIGIN_Z }, spacing: SPACING, cols: COLS, rows: ROWS, data };
const outPath = `environments/${trackId}.terrain.json`;
fs.writeFileSync(outPath, JSON.stringify(output));
const ys = data.filter(v => v > 0);
console.log(`Wrote ${outPath} (${(fs.statSync(outPath).size/1024).toFixed(1)} KB)`);
console.log(`Pins: ${pins.length}  scale: ${scale.toFixed(4)}  minElev: ${minElev}`);
console.log(`Terrain Y range: ${Math.min(...ys).toFixed(2)} – ${Math.max(...ys).toFixed(2)} m`);
