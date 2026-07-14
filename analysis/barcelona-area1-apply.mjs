// Area 1 (T1/T2 -> T3 approach, uphill left bank, lap ~16-24%): builds the
// terrain patch from the 2026-06-11 Google Earth survey.
//
// Elevation sources:
//  - trackside line + centerline refs: hand-placed pins (true Google terrain)
//  - wall/mid/up pins: placed via search (KML altitude 0) -> elevation sampled
//    from Copernicus DSM and shifted by the local Google-vs-Copernicus offset
//    measured on the hand-placed points (-0.47m mean, +-0.63m).
//
// Steps: rewrite geojson centerline elevations in the window (MLS over
// refs+trackside), mark them surveyed (pinned in generate-terrain smoothing),
// emit the terrain patch zone anchored to the heightmap-overridden track.
//
// Run: node analysis/barcelona-area1-apply.mjs
// Then: node generate-terrain.js barcelona && node analysis/barcelona-area1-apply.mjs
// (second run re-anchors the zone against the regenerated heightmap)

import fs from 'fs';
import { fromUrl } from 'geotiff';
import { CircuitLoader } from '../circuit-loader.js';

const GEOJSON_PATH = new URL('../circuits/barcelona.geojson', import.meta.url);
const ENV_PATH = new URL('../environments/barcelona.env.json', import.meta.url);
const ZONE_NAME = 'T1 Bank Terrain';

// ---- survey data ----
// hand-placed (lon, lat, googleAlt, group)
const hand = [
  [2.254468904040674, 41.56440201161809, 117.60, 'trackside'],
  [2.254395413750021, 41.56436280380192, 117.95, 'trackside'],
  [2.254235906039321, 41.56427994553241, 118.79, 'trackside'],
  [2.254120129259438, 41.56423954083508, 119.22, 'trackside'],
  [2.25398674258827, 41.56419536435568, 119.72, 'trackside'],
  [2.253840177832538, 41.56416476248172, 120.29, 'trackside'],
  [2.253645926033552, 41.56414349482193, 121.00, 'trackside'],
  [2.253368747246189, 41.5641484889283, 121.89, 'trackside'],
  [2.253103512677181, 41.56419499378433, 122.64, 'trackside'],
  [2.252918577564818, 41.56424938862826, 123.17, 'trackside'],
  [2.252794723308107, 41.56430075474821, 123.60, 'trackside'],
  [2.252699234196469, 41.564350862431, 123.83, 'trackside'],
  [2.252634131803333, 41.56438729561558, 124.04, 'trackside'],
  [2.252537830036292, 41.56445560172896, 124.31, 'trackside'],
  [2.252472506903009, 41.56451310558084, 124.57, 'trackside'],
  [2.252415888064072, 41.56456577749388, 124.57, 'trackside'],
  [2.252387135278739, 41.56459216798638, 124.82, 'trackside'],
  [2.25443914276523, 41.56444013230745, 117.50, 'centerline'],
  [2.253133714511675, 41.56423446583943, 122.47, 'centerline'],
  [2.252459628659138, 41.56460913111917, 124.63, 'centerline'],
  [2.253559650165722, 41.56382646517373, 122.69, 'up'],
];
// searched pins (lon, lat, group) — elevation from calibrated Copernicus
const searched = [
  [2.2545389, 41.5643278, 'wall'], [2.2543139, 41.5642083, 'wall'],
  [2.2542056, 41.5641556, 'wall'], [2.2540306, 41.5640389, 'wall'],
  [2.2539, 41.5639639, 'wall'], [2.2531056, 41.5638667, 'wall'],
  [2.2528722, 41.5639417, 'wall'], [2.2527056, 41.5640167, 'wall'],
  [2.2524056, 41.5642167, 'wall'], [2.2525028, 41.5641389, 'wall'],
  [2.2523833, 41.5642361, 'wall'], [2.2521778, 41.5644361, 'wall'],
  [2.2521583, 41.5644556, 'wall'],
  [2.2545028, 41.5643639, 'mid'], [2.254275, 41.5642444, 'mid'],
  [2.2541639, 41.5641972, 'mid'], [2.2540417, 41.5641389, 'mid'],
  [2.2539361, 41.5641, 'mid'], [2.2537722, 41.5640556, 'mid'],
  [2.2534611, 41.564, 'mid'], [2.2531056, 41.5640306, 'mid'],
  [2.2528944, 41.5640944, 'mid'], [2.25275, 41.5641583, 'mid'],
  [2.2525528, 41.5642833, 'mid'], [2.2525694, 41.5642639, 'mid'],
  [2.2524611, 41.5643444, 'mid'], [2.252325, 41.564475, 'mid'],
  [2.2522722, 41.5645222, 'mid'],
  [2.2547, 41.5642667, 'up'], [2.2542444, 41.5640222, 'up'],
  [2.2540889, 41.5639083, 'up'], [2.2535417, 41.5637167, 'up'],
  [2.2527639, 41.5638333, 'up'], [2.2523083, 41.5641028, 'up'],
  [2.2522333, 41.5641611, 'up'], [2.2519806, 41.5644361, 'up'],
];
const GOOGLE_VS_COPERNICUS = -0.47;

// ---- Copernicus sampling for searched pins ----
const name = 'Copernicus_DSM_COG_10_N41_00_E002_00_DEM';
const tiff = await fromUrl(`https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`);
const image = await tiff.getImage();
const bb = image.getBoundingBox();
const W = image.getWidth(), H = image.getHeight();
const toCol = lon => (lon - bb[0]) / (bb[2] - bb[0]) * W;
const toRow = lat => (bb[3] - lat) / (bb[3] - bb[1]) * H;
const lons = searched.map(p => p[0]), lats = searched.map(p => p[1]);
const wl = Math.floor(toCol(Math.min(...lons) - 0.002)) - 4, wr = Math.ceil(toCol(Math.max(...lons) + 0.002)) + 4;
const wt = Math.floor(toRow(Math.max(...lats) + 0.002)) - 4, wb = Math.ceil(toRow(Math.min(...lats) - 0.002)) + 4;
const rasters = await image.readRasters({ window: [wl, wt, wr, wb] });
const dem = rasters[0], wW = wr - wl;
const demAt = (lat, lon) => {
  const px = toCol(lon) - wl, py = toRow(lat) - wt;
  const x0 = Math.floor(px), y0 = Math.floor(py);
  const tx = px - x0, ty = py - y0;
  const g = (yy, xx) => dem[Math.max(0, Math.min(dem.length / wW - 1, yy)) * wW + Math.max(0, Math.min(wW - 1, xx))];
  return g(y0,x0)*(1-tx)*(1-ty) + g(y0,x0+1)*tx*(1-ty) + g(y0+1,x0)*(1-tx)*ty + g(y0+1,x0+1)*tx*ty;
};

const allPts = [
  ...hand.map(([lon, lat, elev, group]) => ({ lon, lat, elev, group })),
  ...searched.map(([lon, lat, group]) => ({ lon, lat, elev: demAt(lat, lon) + GOOGLE_VS_COPERNICUS, group })),
];

// ---- local frame conversion ----
const geo = JSON.parse(fs.readFileSync(GEOJSON_PATH, 'utf8'));
const main = geo.features[0];
const mainCoords = main.geometry.coordinates;
const props = main.properties;
const loader = new CircuitLoader();
const toLocal = (pts) => loader
  .convertGPSToLocal(pts.map(p => [p.lon, p.lat, p.elev ?? 0]), null, mainCoords[0], props.length, mainCoords)
  .map((l, i) => ({ ...pts[i], lx: l.x, lz: l.z }));
const pts = toLocal(allPts);

// MLS plane fit over (x,z,v)
function mls(x, z, field, neighbors = 12, minBw = 3) {
  const ranked = field.map(s => ({ s, d2: (x-s.x)**2 + (z-s.z)**2 })).sort((a,b)=>a.d2-b.d2).slice(0, neighbors);
  const h = Math.max(minBw, Math.sqrt(ranked[Math.min(ranked.length-1,5)].d2)) * 1.2;
  let sw=0,swx=0,swz=0,swxx=0,swxz=0,swzz=0,swy=0,swxy=0,swzy=0;
  for (const {s,d2} of ranked) {
    const w = Math.exp(-d2/(2*h*h)); const dx=s.x-x, dz=s.z-z;
    sw+=w; swx+=w*dx; swz+=w*dz; swxx+=w*dx*dx; swxz+=w*dx*dz; swzz+=w*dz*dz;
    swy+=w*s.v; swxy+=w*dx*s.v; swzy+=w*dz*s.v;
  }
  const det = sw*(swxx*swzz-swxz*swxz) - swx*(swx*swzz-swxz*swz) + swz*(swx*swxz-swxx*swz);
  if (Math.abs(det) < 1e-9) return sw > 0 ? swy/sw : null;
  return (swy*(swxx*swzz-swxz*swxz) - swx*(swxy*swzz-swxz*swzy) + swz*(swxy*swxz-swxx*swzy)) / det;
}

// ---- 1. geojson centerline rewrite over the window ----
// field for the track profile: centerline refs + trackside line (real meters)
const clField = pts.filter(p => p.group === 'centerline' || p.group === 'trackside')
  .map(p => ({ x: p.lx, z: p.lz, v: p.elev }));
const tracksideLocal = pts.filter(p => p.group === 'trackside');
const nearTrackside = (lx, lz, maxD) => tracksideLocal.some(p => (p.lx-lx)**2 + (p.lz-lz)**2 < maxD*maxD);

const rewritten = [];
for (let i = 0; i < mainCoords.length; i++) {
  const [lon, lat] = mainCoords[i];
  const l = toLocal([{ lon, lat, elev: 0 }])[0];
  if (!nearTrackside(l.lx, l.lz, 25)) continue;
  const e = mls(l.lx, l.lz, clField);
  if (e == null) continue;
  const rounded = Math.round(e * 10) / 10;
  if (mainCoords[i][2] !== rounded) {
    console.log(`geojson i=${i}: ${mainCoords[i][2]} -> ${rounded}`);
    mainCoords[i][2] = rounded;
  }
  rewritten.push(i);
}
if (rewritten.length) {
  // contiguous spans -> surveyedElevationRanges (merged with existing)
  const spans = [];
  for (const i of rewritten) {
    const last = spans[spans.length - 1];
    if (last && i === last[1] + 1) last[1] = i;
    else spans.push([i, i]);
  }
  const ranges = (props.surveyedElevationRanges || []).filter(([s, e]) =>
    !spans.some(([s2, e2]) => s2 <= e && s <= e2));
  ranges.push(...spans);
  ranges.sort((a, b) => a[0] - b[0]);
  props.surveyedElevationRanges = ranges;
  fs.writeFileSync(GEOJSON_PATH, JSON.stringify(geo));
  console.log(`geojson written (${rewritten.length} pts), surveyedElevationRanges: ${JSON.stringify(ranges)}`);
}

// ---- 2. anchor real meters -> sim y against heightmap-overridden track ----
const freshLoader = new CircuitLoader();
const trackData = freshLoader.parseGeoJSON(JSON.parse(JSON.stringify(geo)));
const loaded = trackData.points;
try {
  const { TerrainHeightmap } = await import('../environment/terrain.js');
  const hm = new TerrainHeightmap(JSON.parse(fs.readFileSync(new URL('../environments/barcelona.terrain.json', import.meta.url), 'utf8')));
  let n = 0;
  for (const p of loaded) { const ty = hm.getAt(p.x, -p.z); if (ty > 0) { p.y = ty; n++; } }
  console.log(`heightmap override on ${n}/${loaded.length} loaded points`);
} catch (e) { console.log('no heightmap:', e.message); }

const regress = [];
for (const i of rewritten.length ? rewritten : []) {
  const [lon, lat, e] = mainCoords[i];
  const l = toLocal([{ lon, lat, elev: 0 }])[0];
  let bd = Infinity, by = 0;
  for (const p of loaded) { const d = (p.x-l.lx)**2 + (p.z-l.lz)**2; if (d < bd) { bd = d; by = p.y || 0; } }
  regress.push({ e, y: by });
}
if (regress.length < 3) { console.error('no regression anchors — run after geojson rewrite'); process.exit(1); }
const n = regress.length;
const se = regress.reduce((s,r)=>s+r.e,0), sy = regress.reduce((s,r)=>s+r.y,0);
const see = regress.reduce((s,r)=>s+r.e*r.e,0), sey = regress.reduce((s,r)=>s+r.e*r.y,0);
const slope = (n*sey - se*sy)/(n*see - se*se);
const intercept = (sy - slope*se)/n;
const elevToY = (e) => slope*e + intercept;
console.log(`sim-y per real meter: ${slope.toFixed(4)}, datum y=0 at ${(-intercept/slope).toFixed(1)}m`);

// ---- 3. emit terrain patch zone ----
// order lines along the track: parameter = nearest loaded centerline index
const orderAlong = (list) => list
  .map(p => {
    let bd = Infinity, bi = 0;
    loaded.forEach((c, k) => { const d = (c.x-p.lx)**2 + (c.z-p.lz)**2; if (d < bd) { bd = d; bi = k; } });
    return { ...p, ti: bi };
  })
  .sort((a, b) => a.ti - b.ti);
const W2 = (p) => ({ x: +p.lx.toFixed(3), z: +(-p.lz).toFixed(3), y: +elevToY(p.elev).toFixed(4) });
const tracksideLine = orderAlong(pts.filter(p => p.group === 'trackside')).map(W2);
const upLine = orderAlong(pts.filter(p => p.group === 'up')).map(W2);
const samples = pts.map(W2);

const zone = {
  type: 'terrainStripPatch',
  name: ZONE_NAME,
  gridSpacing: 2.0,
  maxNeighbors: 12,
  widthSamples: 20,
  color: '#8f896f',
  texture: '09_grass_field',
  lineA: upLine,
  lineB: [...tracksideLine].reverse(),
  polygon: [...upLine, ...tracksideLine.slice().reverse()],
  samples,
};
const env = JSON.parse(fs.readFileSync(ENV_PATH, 'utf8'));
env.zones = env.zones.filter(z => z.name !== ZONE_NAME);
env.zones.unshift(zone);
fs.writeFileSync(ENV_PATH, JSON.stringify(env, null, 2));
console.log(`env written: ${ZONE_NAME}, ${samples.length} samples, y ${Math.min(...samples.map(s=>s.y)).toFixed(2)}..${Math.max(...samples.map(s=>s.y)).toFixed(2)}`);
