// Rebuilds the T4 inner-runoff terrain from the 2026-06 GPS survey.
//
// 1. Replaces the quantized DEM cliff in circuits/barcelona.geojson (raw coords
//    i=59..69 step from 133m straight to 119m) with a smooth survey-based
//    descent, estimated per centerline point via an MLS plane fit over the
//    survey points.
// 2. Regenerates the T4 terrain patch zone in environments/barcelona.env.json
//    with sample heights anchored to the loaded track's elevations at the two
//    surveyed centerline reference points, so the patch meets the track edge.
//
// Run from repo root: node analysis/barcelona-t4-apply.mjs [--dry-run]

import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';

const DRY = process.argv.includes('--dry-run');
const GEOJSON_PATH = new URL('../circuits/barcelona.geojson', import.meta.url);
const ENV_PATH = new URL('../environments/barcelona.env.json', import.meta.url);

const dms = (d, m, s) => d + m / 60 + s / 3600;
const P = (latSec, lonSec, elev, label) => ({
  lat: dms(41, 33, latSec), lon: dms(2, 15, lonSec), elev, label,
});

// ---- Survey (real-world meters, integer-quantized GPS readings) ----
const wallLine = [
  P(57.18, 15.18, 127, 'trackside'), P(57.10, 15.34, 127, 'wall'),
  P(56.88, 15.52, 127, 'wall'), P(56.76, 15.70, 128, 'wall'),
  P(56.59, 15.95, 127, 'wall'), P(56.35, 16.48, 126, 'wall'),
  P(56.24, 16.83, 124, 'wall'), P(56.16, 17.38, 123, 'wall'),
  P(56.14, 17.68, 122, 'wall'), P(56.14, 17.91, 122, 'wall'),
  P(56.01, 18.23, 121, 'trackside'),
];
const tracksideLine = [
  P(55.90, 17.89, 122, 'trackside'), P(55.80, 17.60, 122, 'trackside'),
  P(55.65, 17.12, 123, 'trackside'), P(55.52, 16.69, 124, 'trackside'),
  P(55.40, 16.28, 124, 'runoff'), P(55.34, 15.76, 125, 'runoff'),
  P(55.48, 15.19, 126, 'runoff'), P(55.74, 14.84, 127, 'runoff'),
  P(55.96, 14.69, 127, 'runoff'), P(56.23, 14.63, 127, 'runoff'),
  P(56.67, 14.77, 128, 'runoff'), P(56.87, 14.93, 129, 'trackside'),
  P(57.15, 15.14, 129, 'trackside'),
];
const interior = [
  P(56.51, 14.98, 128), P(56.45, 14.86, 128), P(56.29, 14.77, 127),
  P(56.40, 15.06, 127), P(56.42, 15.21, 127), P(56.27, 15.32, 127),
  P(55.91, 14.91, 127), P(56.01, 15.24, 126), P(56.09, 15.57, 126),
  P(56.09, 15.76, 126), P(55.61, 15.30, 126), P(55.73, 15.56, 125),
  P(55.90, 15.80, 125), P(56.00, 15.99, 125), P(55.49, 15.68, 125),
  P(55.69, 15.95, 125), P(55.75, 16.03, 124), P(55.84, 16.27, 124),
  P(55.49, 16.13, 124), P(55.68, 16.36, 124), P(55.80, 16.46, 124),
  P(55.87, 16.63, 123), P(55.54, 16.40, 124), P(55.66, 16.54, 124),
  P(55.79, 16.80, 123), P(55.89, 16.92, 123), P(55.66, 16.73, 123),
  P(55.85, 16.94, 123), P(55.93, 17.20, 123), P(55.85, 17.28, 123),
  P(55.95, 17.64, 122),
];
const slopeArcs = [
  P(56.69, 15.30, 128), P(56.53, 15.49, 127), P(56.32, 15.79, 126),
  P(56.16, 16.32, 125), P(56.11, 16.54, 124), P(56.08, 16.82, 124),
  P(56.07, 17.19, 123), P(56.09, 17.47, 122),
  P(56.66, 15.49, 127), P(56.52, 15.65, 127), P(56.38, 15.91, 126),
  P(56.24, 16.29, 125), P(56.17, 16.52, 125), P(56.12, 16.77, 124),
  P(56.10, 17.11, 123), P(56.11, 17.37, 123),
  P(56.70, 15.58, 128), P(56.59, 15.71, 128), P(56.45, 15.97, 127),
  P(56.34, 16.27, 126), P(56.29, 16.47, 125), P(56.23, 16.68, 125),
  P(56.17, 17.01, 124),
];
const centerRefs = [
  P(57.30, 14.94, 129, 'centerline-entry'),
  P(55.78, 18.28, 121, 'centerline-exit'),
];

// ---- MLS plane fit: weighted linear regression centered at the query ----
function mlsSample(x, z, samples, { neighbors = 12, minBandwidth = 3 } = {}) {
  const ranked = samples
    .map(s => ({ s, d2: (x - s.x) ** 2 + (z - s.z) ** 2 }))
    .sort((a, b) => a.d2 - b.d2)
    .slice(0, neighbors);
  const h = Math.max(minBandwidth, Math.sqrt(ranked[Math.min(ranked.length - 1, 5)].d2)) * 1.2;
  let sw = 0, swx = 0, swz = 0, swxx = 0, swxz = 0, swzz = 0, swy = 0, swxy = 0, swzy = 0;
  for (const { s, d2 } of ranked) {
    const w = Math.exp(-d2 / (2 * h * h));
    const dx = s.x - x, dz = s.z - z;
    sw += w; swx += w * dx; swz += w * dz;
    swxx += w * dx * dx; swxz += w * dx * dz; swzz += w * dz * dz;
    swy += w * s.v; swxy += w * dx * s.v; swzy += w * dz * s.v;
  }
  const det = sw * (swxx * swzz - swxz * swxz)
    - swx * (swx * swzz - swxz * swz)
    + swz * (swx * swxz - swxx * swz);
  if (Math.abs(det) < 1e-9) return sw > 0 ? swy / sw : null;
  // Cramer for intercept only (value at query point since basis is centered)
  const detA = swy * (swxx * swzz - swxz * swxz)
    - swx * (swxy * swzz - swxz * swzy)
    + swz * (swxy * swxz - swxx * swzy);
  return detA / det;
}

// ---- Convert everything to the local/normalized track frame ----
const geo = JSON.parse(fs.readFileSync(GEOJSON_PATH, 'utf8'));
const main = geo.features[0];
const mainCoords = main.geometry.coordinates;
const props = main.properties;
const loader = new CircuitLoader();
const toLocal = (pts) => loader
  .convertGPSToLocal(pts.map(p => [p.lon, p.lat, p.elev ?? 0]), null, mainCoords[0], props.length, mainCoords)
  .map((l, i) => ({ ...pts[i], lx: l.x, lz: l.z }));

const surveyAll = toLocal([...wallLine, ...tracksideLine, ...interior, ...slopeArcs, ...centerRefs]);
const mlsField = surveyAll.map(p => ({ x: p.lx, z: p.lz, v: p.elev }));

// ---- 1. Fix geojson centerline elevations through the corner ----
const CORNER_RANGE = [59, 69];
const cornerRaw = [];
for (let i = CORNER_RANGE[0]; i <= CORNER_RANGE[1]; i++) {
  const [lon, lat] = mainCoords[i];
  cornerRaw.push({ i, lon, lat });
}
const cornerLocal = toLocal(cornerRaw.map(c => ({ lon: c.lon, lat: c.lat, elev: 0 })));

const entryRefPt = centerRefs[0];
const exitRefPt = centerRefs[1];
const refsAlreadyInserted = mainCoords.some(c => c[0] === entryRefPt.lon && c[1] === entryRefPt.lat);
let refIndexShift = 0;

// Mark the surveyed span (entry ref .. exit ref inclusive, post-insertion
// indices) so generate-terrain.js pins these elevations during smoothing.
const SURVEYED_RANGE = [[CORNER_RANGE[0], CORNER_RANGE[1] + 2]];

if (refsAlreadyInserted) {
  console.log('--- geojson already carries the survey fix (refs present); skipping rewrite');
  refIndexShift = 1; // entry ref insertion shifted the corner indices by 1
  if (!props.surveyedElevationRanges) {
    props.surveyedElevationRanges = SURVEYED_RANGE;
    if (!DRY) {
      fs.writeFileSync(GEOJSON_PATH, JSON.stringify(geo));
      console.log('--- added surveyedElevationRanges to geojson properties');
    }
  }
} else {
  console.log('--- geojson elevation rewrite (i, old, new) ---');
  let prevElev = Infinity;
  for (let k = 0; k < cornerRaw.length; k++) {
    const { i } = cornerRaw[k];
    let e = mlsSample(cornerLocal[k].lx, cornerLocal[k].lz, mlsField);
    e = Math.min(131, Math.max(120.5, e));
    e = Math.min(e, prevElev); // descent is monotonic through this corner
    prevElev = e;
    const rounded = Math.round(e * 10) / 10;
    console.log(`  i=${i}  ${mainCoords[i][2]} -> ${rounded}`);
    mainCoords[i][2] = rounded;
  }

  // Pin the track to the two surveyed centerline references by inserting them
  // as real coordinates (their x/z sit on the existing path within ~1.5m).
  // Insert the exit ref first so the entry insertion doesn't shift its index.
  mainCoords.splice(CORNER_RANGE[1] + 1, 0, [exitRefPt.lon, exitRefPt.lat, exitRefPt.elev]);
  mainCoords.splice(CORNER_RANGE[0], 0, [entryRefPt.lon, entryRefPt.lat, entryRefPt.elev]);
  refIndexShift = 1;
  props.surveyedElevationRanges = SURVEYED_RANGE;
  console.log(`--- inserted centerline refs (129m before i=${CORNER_RANGE[0]}, 121m after i=${CORNER_RANGE[1] + 1}); coords now ${mainCoords.length}`);

  if (!DRY) {
    fs.writeFileSync(GEOJSON_PATH, JSON.stringify(geo));
    console.log('geojson written');
  }
}

// ---- 2. Anchor survey -> sim-y mapping to the loaded track ----
// Regress loaded sim-y against the real-meter elevations across the corner so
// patch samples land exactly on the track the BROWSER builds: parseGeoJSON
// followed by the TerrainHeightmap override (track.js does the same).
const freshLoader = new CircuitLoader();
const trackData = freshLoader.parseGeoJSON(JSON.parse(JSON.stringify(geo)));
const pts = trackData.points;
try {
  const { TerrainHeightmap } = await import('../environment/terrain.js');
  const hm = new TerrainHeightmap(JSON.parse(fs.readFileSync(new URL('../environments/barcelona.terrain.json', import.meta.url), 'utf8')));
  let n = 0;
  for (const p of pts) {
    const ty = hm.getAt(p.x, -p.z);
    if (ty > 0) { p.y = ty; n++; }
  }
  console.log(`--- heightmap override applied to ${n}/${pts.length} loaded points (browser parity)`);
} catch (e) {
  console.log('--- no terrain heightmap found; anchoring to raw geojson track:', e.message);
}
const nearestLoadedY = (lx, lz) => {
  let best = null, bd = Infinity;
  for (const p of pts) {
    const d = (p.x - lx) ** 2 + (p.z - lz) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return { y: best.y || 0, dist: Math.sqrt(bd) };
};
const regress = [];
for (let k = 0; k < cornerRaw.length; k++) {
  const i = cornerRaw[k].i + refIndexShift;
  const [lon, lat, e] = mainCoords[i];
  const local = toLocal([{ lon, lat, elev: 0 }])[0];
  regress.push({ e, ...nearestLoadedY(local.lx, local.lz) });
}
regress.push({ e: 129, ...nearestLoadedY(toLocal([entryRefPt])[0].lx, toLocal([entryRefPt])[0].lz) });
regress.push({ e: 121, ...nearestLoadedY(toLocal([exitRefPt])[0].lx, toLocal([exitRefPt])[0].lz) });
const n = regress.length;
const se = regress.reduce((s, r) => s + r.e, 0), sy = regress.reduce((s, r) => s + r.y, 0);
const see = regress.reduce((s, r) => s + r.e * r.e, 0), sey = regress.reduce((s, r) => s + r.e * r.y, 0);
const slope = (n * sey - se * sy) / (n * see - se * se);
const intercept = (sy - slope * se) / n;
const elevToY = (e) => slope * e + intercept;
for (const r of regress) console.log(`  anchor E=${r.e} loadedY=${r.y.toFixed(3)} mapped=${elevToY(r.e).toFixed(3)} (d=${r.dist.toFixed(1)}m)`);
console.log(`--- sim-y per real meter: ${slope.toFixed(4)}, datum: y=0 at ${(-intercept / slope).toFixed(1)}m`);

// ---- 3. Rebuild the env zone (world coords: x = lx, z = -lz) ----
const W = (p) => ({ x: +p.lx.toFixed(3), z: +(-p.lz).toFixed(3), y: +elevToY(p.elev).toFixed(4) });
const wallW = toLocal(wallLine).map(W);
const tracksideW = toLocal(tracksideLine).map(W);
const samplesW = surveyAll.map(W);

const zone = {
  type: 'terrainStripPatch',
  name: 'T4 Inner Runoff Terrain',
  gridSpacing: 1.75,
  maxNeighbors: 12,
  widthSamples: 22,
  color: '#8f896f',
  texture: '09_grass_field',
  lineA: wallW,
  lineB: [...tracksideW].reverse(),
  polygon: [...wallW, ...tracksideW],
  samples: samplesW,
};

const env = JSON.parse(fs.readFileSync(ENV_PATH, 'utf8'));
const before = env.zones.length;
env.zones = env.zones.filter(z =>
  z.name !== 'T4 Left Runoff Terrain Patch' && z.name !== 'T4 Left Back Embankment Patch' &&
  z.name !== zone.name);
env.zones.unshift(zone);
console.log(`--- env zones: removed ${before - env.zones.length + 1} old, added 1 (total ${env.zones.length})`);
if (!DRY) {
  fs.writeFileSync(ENV_PATH, JSON.stringify(env, null, 2));
  console.log('env written');
}

// ---- 4. Sanity: service road proximity + sample y range ----
for (const f of geo.features.slice(1)) {
  if (f.properties?.type !== 'authoredSurfaceCenterline') continue;
  const local = toLocal(f.geometry.coordinates.map(([lon, lat]) => ({ lon, lat, elev: 0 })));
  const xs = local.map(p => p.lx), zs = local.map(p => -p.lz);
  console.log(`service road ${f.properties.name}: x ${Math.min(...xs).toFixed(0)}..${Math.max(...xs).toFixed(0)}, worldZ ${Math.min(...zs).toFixed(0)}..${Math.max(...zs).toFixed(0)}`);
}
const ys = samplesW.map(s => s.y);
console.log(`sample y range: ${Math.min(...ys).toFixed(2)}..${Math.max(...ys).toFixed(2)}`);

// ---- 5. Verify: smoothed centerline profile + trackside seam deltas ----
const entryLocal = toLocal([entryRefPt])[0];
let bi = 0, bd = Infinity;
pts.forEach((p, i) => { const d = (p.x - entryLocal.lx) ** 2 + (p.z - entryLocal.lz) ** 2; if (d < bd) { bd = d; bi = i; } });
console.log('--- loaded centerline profile through corner (every 3rd pt) ---');
for (let i = bi - 12; i < bi + 60; i += 3) {
  const p = pts[(i + pts.length) % pts.length];
  console.log(`  i=${(i + pts.length) % pts.length} (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) y=${(p.y || 0).toFixed(3)}`);
}
console.log('--- trackside seam check (sample y vs nearest centerline y) ---');
for (const p of toLocal(tracksideLine)) {
  const near = nearestLoadedY(p.lx, p.lz);
  const sampleY = elevToY(p.elev);
  console.log(`  (${p.lx.toFixed(1)}, ${(-p.lz).toFixed(1)}) E=${p.elev} sampleY=${sampleY.toFixed(2)} centerY=${near.y.toFixed(2)} Δ=${(sampleY - near.y).toFixed(2)} (${near.dist.toFixed(1)}m off center)`);
}
