/**
 * generate-terrain.js <trackId>
 *
 * Pre-computes a 2D terrain heightmap for a circuit using Copernicus DEM GLO-30
 * (float32, ~30 m resolution, no API key required) hosted as Cloud-Optimised
 * GeoTIFFs on AWS Open Data.  A single HTTP range-request fetches only the
 * bounding-box window for the circuit; no batching needed.
 *
 * Elevations near the track centreline are blended toward the GPS elevations
 * in the circuit GeoJSON (more accurate than DEM for the track surface itself).
 *
 * Usage:
 *   node generate-terrain.js barcelona
 */

import fs from 'fs';
import { fromUrl } from 'geotiff';

const trackId = process.argv[2];
if (!trackId) {
  console.error('Usage: node generate-terrain.js <trackId>');
  process.exit(1);
}

// ── 1. Load GeoJSON and replicate circuit-loader's coordinate transform ──────

const geoPath = `circuits/${trackId}.geojson`;
if (!fs.existsSync(geoPath)) {
  console.error(`Not found: ${geoPath}`);
  process.exit(1);
}
const geo = JSON.parse(fs.readFileSync(geoPath, 'utf8'));
const mainCoords = geo.features[0].geometry.coordinates;
const props      = geo.features[0].properties;

const R     = 6371000;
const toRad = Math.PI / 180;
const refLon = mainCoords[0][0];
const refLat = mainCoords[0][1];

const rawPts = mainCoords.map(([lon, lat, elev = 0]) => ({
  x:         R * (lon - refLon) * toRad * Math.cos(refLat * toRad),
  z:         R * (lat - refLat) * toRad,
  elevation: elev,
  lon, lat,
}));

// Smooth centerline elevations to remove single-point SRTM outliers.
// Two passes of a 5-point weighted average (1-2-4-2-1) on the circular track.
// Indices listed in properties.surveyedElevationRanges ([start, end] pairs)
// are pinned: those elevations are ground-truth measurements and coarse DEM
// neighbors must not corrupt them. Everything else smooths exactly as before.
{
  const n = rawPts.length;
  const pinned = new Set();
  for (const [s, e] of props.surveyedElevationRanges || []) {
    for (let i = s; i <= e && i < n; i++) pinned.add(i);
  }
  const rawElev = rawPts.map(p => p.elevation);
  for (let pass = 0; pass < 2; pass++) {
    const src = rawPts.map(p => p.elevation);
    for (let i = 0; i < n; i++) {
      if (pinned.has(i)) { rawPts[i].elevation = rawElev[i]; continue; }
      const p2 = src[(i - 2 + n) % n], p1 = src[(i - 1 + n) % n];
      const c  = src[i];
      const n1 = src[(i + 1) % n],     n2 = src[(i + 2) % n];
      rawPts[i].elevation = (p2 + 2*p1 + 4*c + 2*n1 + n2) / 10;
    }
  }
  if (pinned.size) console.log(`Pinned ${pinned.size} surveyed centerline elevations during smoothing`);
}

let minX = Infinity, maxX = -Infinity;
let minZ = Infinity, maxZ = -Infinity;
let minElev = Infinity;
for (const p of rawPts) {
  if (p.x < minX) minX = p.x;  if (p.x > maxX) maxX = p.x;
  if (p.z < minZ) minZ = p.z;  if (p.z > maxZ) maxZ = p.z;
  if (p.elevation < minElev) minElev = p.elevation;
}
const centerX = (minX + maxX) / 2;
const centerZ = (minZ + maxZ) / 2;

let curLen = 0;
for (let i = 0; i < rawPts.length - 1; i++) {
  const dx = rawPts[i + 1].x - rawPts[i].x;
  const dz = rawPts[i + 1].z - rawPts[i].z;
  curLen += Math.sqrt(dx * dx + dz * dz);
}
const scale          = props.length / curLen;
const ELEVATION_SCALE = 0.4;

console.log(`Track: ${trackId}  length: ${props.length} m  scale: ${scale.toFixed(4)}`);
console.log(`minElev: ${minElev} m  centerX: ${centerX.toFixed(1)}  centerZ: ${centerZ.toFixed(1)}`);

const worldCenterline = rawPts.map(p => ({
  x: (p.x - centerX) * scale,
  z: -((p.z - centerZ) * scale),
  y: (p.elevation - minElev) * scale * ELEVATION_SCALE,
}));

// ── 2. Helpers ───────────────────────────────────────────────────────────────

function simToGPS(sx, sz) {
  const rawX = sx / scale + centerX;
  const rawZ = centerZ - sz / scale;
  const lon  = rawX / (R * toRad * Math.cos(refLat * toRad)) + refLon;
  const lat  = rawZ / (R * toRad) + refLat;
  return { lat, lon };
}

function getTrackElevationAt(sx, sz) {
  const pts = worldCenterline;
  const n   = pts.length;
  let bestDist2 = Infinity, bestIdx = 0, bestT = 0;
  for (let i = 0; i < n; i++) {
    const j  = (i + 1) % n;
    const a  = pts[i], b = pts[j];
    const abx = b.x - a.x, abz = b.z - a.z;
    const apx = sx  - a.x, apz = sz  - a.z;
    const len2 = abx * abx + abz * abz;
    if (len2 < 0.0001) continue;
    let t = (apx * abx + apz * abz) / len2;
    t = Math.max(0, Math.min(1, t));
    const cx = a.x + t * abx, cz = a.z + t * abz;
    const d2 = (sx - cx) ** 2 + (sz - cz) ** 2;
    if (d2 < bestDist2) { bestDist2 = d2; bestIdx = i; bestT = t; }
  }
  const a = pts[bestIdx], b = pts[(bestIdx + 1) % n];
  return { y: a.y * (1 - bestT) + b.y * bestT, distance: Math.sqrt(bestDist2) };
}

// ── 3. Build grid ────────────────────────────────────────────────────────────

const SPACING  = 25;
const COLS     = 200;
const ROWS     = 200;
const ORIGIN_X = -2500;
const ORIGIN_Z = -2500;

// Convert all grid points to GPS so we can compute the bounding box
let minLat = Infinity, maxLat = -Infinity;
let minLon = Infinity, maxLon = -Infinity;
const gridGPS = [];
for (let row = 0; row < ROWS; row++) {
  for (let col = 0; col < COLS; col++) {
    const { lat, lon } = simToGPS(ORIGIN_X + col * SPACING, ORIGIN_Z + row * SPACING);
    gridGPS.push({ lat, lon });
    if (lat < minLat) minLat = lat;  if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;  if (lon > maxLon) maxLon = lon;
  }
}
console.log(`Grid GPS bbox: lat ${minLat.toFixed(4)}–${maxLat.toFixed(4)}  lon ${minLon.toFixed(4)}–${maxLon.toFixed(4)}`);

// ── 4. Load Copernicus DEM tile(s) and sample ────────────────────────────────

function copernicus_url(lat, lon) {
  const latPfx = lat >= 0 ? 'N' : 'S';
  const lonPfx = lon >= 0 ? 'E' : 'W';
  const latStr = String(Math.abs(lat)).padStart(2, '0');
  const lonStr = String(Math.abs(lon)).padStart(3, '0');
  const name   = `Copernicus_DSM_COG_10_${latPfx}${latStr}_00_${lonPfx}${lonStr}_00_DEM`;
  return `https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`;
}

// Determine which 1°×1° tiles we need (floor of min lat/lon)
const tileLats = new Set();
const tileLons = new Set();
for (const g of gridGPS) {
  tileLats.add(Math.floor(g.lat));
  tileLons.add(Math.floor(g.lon));
}
console.log(`Copernicus tiles needed: ${tileLats.size * tileLons.size}`);

// Load all required tiles and build in-memory samplers
const tileImages = new Map(); // key: `${lat}_${lon}`

for (const tLat of tileLats) {
  for (const tLon of tileLons) {
    const url = copernicus_url(tLat, tLon);
    console.log(`Loading tile ${tLat >= 0 ? 'N' : 'S'}${Math.abs(tLat)} ${tLon >= 0 ? 'E' : 'W'}${Math.abs(tLon)} …`);
    console.log(`  ${url}`);
    const tiff  = await fromUrl(url);
    const image = await tiff.getImage();
    const bbox  = image.getBoundingBox(); // [west, south, east, north]
    const W     = image.getWidth();
    const H     = image.getHeight();

    // Read only the sub-window covering our grid bbox (+ 4px buffer)
    const buf   = 4;
    const toCol = lon => (lon - bbox[0]) / (bbox[2] - bbox[0]) * W;
    const toRow = lat => (bbox[3] - lat) / (bbox[3] - bbox[1]) * H;

    const wl = Math.max(0,     Math.floor(toCol(minLon)) - buf);
    const wt = Math.max(0,     Math.floor(toRow(maxLat)) - buf);
    const wr = Math.min(W - 1, Math.ceil (toCol(maxLon)) + buf);
    const wb = Math.min(H - 1, Math.ceil (toRow(minLat)) + buf);

    console.log(`  Fetching window [${wl},${wt}→${wr},${wb}] (${wr-wl}×${wb-wt} px)…`);
    const rasters = await image.readRasters({ window: [wl, wt, wr, wb] });
    const data    = rasters[0]; // Float32Array
    const wW      = wr - wl;

    tileImages.set(`${tLat}_${tLon}`, { bbox, W, H, wl, wt, data, wW });
    console.log(`  Done. Elev range in window: ${Math.min(...data).toFixed(1)}–${Math.max(...data).toFixed(1)} m`);
  }
}

function sampleCopernicus(lat, lon) {
  const tLat = Math.floor(lat);
  const tLon = Math.floor(lon);
  const tile = tileImages.get(`${tLat}_${tLon}`);
  if (!tile) return 0;
  const { bbox, W, H, wl, wt, data, wW } = tile;

  const px = (lon - bbox[0]) / (bbox[2] - bbox[0]) * W - wl;
  const py = (bbox[3] - lat) / (bbox[3] - bbox[1]) * H - wt;

  const x0 = Math.floor(px), x1 = x0 + 1;
  const y0 = Math.floor(py), y1 = y0 + 1;
  const tx = px - x0, ty = py - y0;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const v00 = data[clamp(y0, 0, tile.data.length/wW-1) * wW + clamp(x0, 0, wW-1)];
  const v10 = data[clamp(y0, 0, tile.data.length/wW-1) * wW + clamp(x1, 0, wW-1)];
  const v01 = data[clamp(y1, 0, tile.data.length/wW-1) * wW + clamp(x0, 0, wW-1)];
  const v11 = data[clamp(y1, 0, tile.data.length/wW-1) * wW + clamp(x1, 0, wW-1)];

  return v00 * (1 - tx) * (1 - ty)
       + v10 * tx       * (1 - ty)
       + v01 * (1 - tx) * ty
       + v11 * tx       * ty;
}

// ── 5. Sample elevations for all grid points ─────────────────────────────────

console.log(`\nSampling ${COLS * ROWS} grid points from Copernicus DEM…`);
const rawElevations = gridGPS.map(({ lat, lon }) => sampleCopernicus(lat, lon));
console.log(`Raw elev range: ${Math.min(...rawElevations).toFixed(2)}–${Math.max(...rawElevations).toFixed(2)} m`);

// ── 6. Light smoothing pass (optional — Copernicus is already float, not int) ─

function blur(src, cols, rows, passes) {
  let a = Float64Array.from(src);
  const b = new Float64Array(cols * rows);
  for (let p = 0; p < passes; p++) {
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = row * cols + col;
        let sum = a[i] * 4, cnt = 4;
        if (col > 0)        { sum += a[i - 1];    cnt++; }
        if (col < cols - 1) { sum += a[i + 1];    cnt++; }
        if (row > 0)        { sum += a[i - cols];  cnt++; }
        if (row < rows - 1) { sum += a[i + cols];  cnt++; }
        b[i] = sum / cnt;
      }
    }
    a = b.slice();
  }
  return a;
}

// Just 1 pass — Copernicus is float so we barely need this, but it removes
// any remaining COG interpolation edge artefacts
const smoothed = blur(rawElevations, COLS, ROWS, 1);

// ── 7. Convert to sim Y and blend near-track with GeoJSON elevations ─────────

const BLEND_INNER = 15;
const BLEND_OUTER = 60;

const data = new Array(ROWS * COLS);
for (let row = 0; row < ROWS; row++) {
  for (let col = 0; col < COLS; col++) {
    const idx = row * COLS + col;
    const sx  = ORIGIN_X + col * SPACING;
    const sz  = ORIGIN_Z + row * SPACING;

    const srtmY = Math.max(0, (smoothed[idx] - minElev) * scale * ELEVATION_SCALE);

    const track  = getTrackElevationAt(sx, sz);
    const trackY = track.y;
    const dist   = track.distance;

    let finalY;
    if (dist <= BLEND_INNER) {
      finalY = trackY;
    } else if (dist >= BLEND_OUTER) {
      finalY = srtmY;
    } else {
      const t = (dist - BLEND_INNER) / (BLEND_OUTER - BLEND_INNER);
      finalY = trackY * (1 - t) + srtmY * t;
    }

    data[idx] = Math.round(finalY * 1000) / 1000;
  }
}

// ── 8. Write output ──────────────────────────────────────────────────────────

const output = { trackId, origin: { x: ORIGIN_X, z: ORIGIN_Z }, spacing: SPACING, cols: COLS, rows: ROWS, data };
const outPath = `environments/${trackId}.terrain.json`;
fs.writeFileSync(outPath, JSON.stringify(output));
console.log(`\nWritten ${outPath}  (${(fs.statSync(outPath).size / 1024).toFixed(1)} KB)`);

const simYs   = data.filter(v => v > 0);
const maxSimY = Math.max(...simYs);
const minSimY = Math.min(...simYs);
console.log(`Terrain Y range: ${minSimY.toFixed(2)} – ${maxSimY.toFixed(2)} m`);
