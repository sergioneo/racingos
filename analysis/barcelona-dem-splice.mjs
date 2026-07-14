// Replaces quantized DEM-step elevations on a raw geojson index range with
// Copernicus DSM floats (shifted to the survey datum, -0.47m — measured
// Google-vs-Copernicus offset on hand-placed survey points).
//
// Guards: never touches indices inside properties.surveyedElevationRanges
// (those are ground truth), and only rewrites when the stored value deviates
// from Copernicus by more than 1.5m (i.e., it is a quantization artifact).
//
// Run: node analysis/barcelona-dem-splice.mjs <startIdx> <endIdx>
// Then regenerate the heightmap.

import fs from 'fs';
import { fromUrl } from 'geotiff';

const [startIdx, endIdx] = process.argv.slice(2).map(Number);
if (!Number.isFinite(startIdx) || !Number.isFinite(endIdx) || endIdx < startIdx) {
  console.error('Usage: node analysis/barcelona-dem-splice.mjs <startIdx> <endIdx>');
  process.exit(1);
}
const DATUM_OFFSET = -0.47;
const DEVIATION_THRESHOLD = 1.5;

const GEOJSON_PATH = new URL('../circuits/barcelona.geojson', import.meta.url);
const geo = JSON.parse(fs.readFileSync(GEOJSON_PATH, 'utf8'));
const coords = geo.features[0].geometry.coordinates;
const pinned = new Set();
for (const [s, e] of geo.features[0].properties.surveyedElevationRanges || []) {
  for (let i = s; i <= e; i++) pinned.add(i);
}

const name = 'Copernicus_DSM_COG_10_N41_00_E002_00_DEM';
const tiff = await fromUrl(`https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`);
const image = await tiff.getImage();
const bb = image.getBoundingBox();
const W = image.getWidth(), H = image.getHeight();
const toCol = lon => (lon - bb[0]) / (bb[2] - bb[0]) * W;
const toRow = lat => (bb[3] - lat) / (bb[3] - bb[1]) * H;
const idx = [];
for (let i = Math.max(0, startIdx); i <= Math.min(coords.length - 1, endIdx); i++) idx.push(i);
const lons = idx.map(i => coords[i][0]), lats = idx.map(i => coords[i][1]);
const wl = Math.floor(toCol(Math.min(...lons))) - 4, wr = Math.ceil(toCol(Math.max(...lons))) + 4;
const wt = Math.floor(toRow(Math.max(...lats))) - 4, wb = Math.ceil(toRow(Math.min(...lats))) + 4;
const rasters = await image.readRasters({ window: [wl, wt, wr, wb] });
const dem = rasters[0], wW = wr - wl;
const at = (lat, lon) => {
  const px = toCol(lon) - wl, py = toRow(lat) - wt;
  const x0 = Math.floor(px), y0 = Math.floor(py), tx = px - x0, ty = py - y0;
  const g = (yy, xx) => dem[Math.max(0, Math.min(dem.length / wW - 1, yy)) * wW + Math.max(0, Math.min(wW - 1, xx))];
  return g(y0,x0)*(1-tx)*(1-ty) + g(y0,x0+1)*tx*(1-ty) + g(y0+1,x0)*(1-tx)*ty + g(y0+1,x0+1)*tx*ty;
};

let applied = 0;
for (const i of idx) {
  if (pinned.has(i)) { console.log(`i=${i}: pinned (surveyed) — skipped`); continue; }
  const target = Math.round((at(coords[i][1], coords[i][0]) + DATUM_OFFSET) * 10) / 10;
  const cur = coords[i][2];
  if (Math.abs(cur - target) <= DEVIATION_THRESHOLD) continue;
  console.log(`i=${i}: ${cur} -> ${target}`);
  coords[i][2] = target;
  applied++;
}
if (applied) {
  fs.writeFileSync(GEOJSON_PATH, JSON.stringify(geo));
  console.log(`geojson written (${applied} points spliced)`);
} else {
  console.log('nothing exceeded the deviation threshold — no changes');
}
