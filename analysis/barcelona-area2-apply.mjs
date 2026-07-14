// Area 2 (La Caixa hill, lap ~60.5-68%, rising right side): builds the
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
import { CircuitLoader } from '../circuit-loader.js';

const GEOJSON_PATH = new URL('../circuits/barcelona.geojson', import.meta.url);
const ENV_PATH = new URL('../environments/barcelona.env.json', import.meta.url);
const ZONE_NAME = 'La Caixa Hill Terrain';

// ---- survey data (all hand-placed in Google Earth, true terrain altitudes) ----
// trackside+centerline folder: classified by distance to the sim centerline.
const tsAndCl = [
[2.256043553023719,41.57025895162599,135.32],[2.2559757,41.5702842,135.50],
[2.25610411772879,41.57045253437474,136.04],[2.2562802,41.5705967,136.37],
[2.2565631,41.5707306,136.66],[2.2568027,41.5708264,136.58],
[2.257049205894437,41.57092338816619,136.50],[2.2573002,41.5710211,136.21],
[2.2575506,41.571118,135.93],[2.257801304646574,41.57121743676812,135.69],
[2.258003059419962,41.57122789150296,135.39],[2.2580506,41.5713114,135.38],
[2.2582978,41.5714065,134.96],[2.258545,41.5715017,134.72],
[2.2587923,41.5715968,134.50],[2.2590396,41.571692,134.19],
[2.259287220421917,41.57178940250638,133.88],[2.259535791889187,41.57188434747385,133.57],
[2.2597819,41.5719773,133.34],[2.2600293,41.5720724,133.10],
[2.2602793,41.5721685,132.80],[2.260530738624686,41.57226505752286,132.49],
[2.260779972803302,41.57236151099612,132.18],[2.260817178859098,41.57231022762095,132.29]
];
const wallPts = [
[2.255605228091309,41.57034689736462,137.37],[2.255653036953318,41.57042672810247,137.89],
[2.255733900963466,41.57049409269435,138.28],[2.255852957995259,41.57057891677189,138.55],
[2.25596573741778,41.57066069458707,138.66],[2.256065415031743,41.57073142194593,138.59],
[2.256153233568086,41.57078680636851,138.67],[2.256274059440153,41.57085783408834,138.61],
[2.256432810597853,41.57093721205987,138.45],[2.256534531418559,41.57098990809189,138.36],
[2.256647874900639,41.57104797569372,137.80],[2.256727236899572,41.57109028644152,137.16],
[2.256775131675737,41.57112555724919,137.90],[2.256827877690353,41.57116416521404,137.90],
[2.256874380893381,41.57119544055134,136.76],[2.256913048415345,41.57121812859691,136.80],
[2.256956023854653,41.57124304159186,136.73],[2.257018681757659,41.57127477722764,136.67],
[2.257143812506042,41.57134396365771,136.55],[2.257245496892373,41.5714013140462,136.32],
[2.257376445753227,41.57148924248757,136.34],[2.257448203872614,41.57154460839097,136.24],
[2.257533312601059,41.57160890456363,136.11],[2.257592735216647,41.57166208261817,136.22],
[2.257693576516437,41.57174089869336,136.23],[2.257757955224102,41.57178210397445,136.19],
[2.257860910316773,41.57185890406298,136.14],[2.257951469086736,41.57190918235575,135.96],
[2.2580794112004,41.5718960838801,135.89],[2.258172769030307,41.57186899397097,135.58],
[2.258321446880598,41.57181968097193,135.39],[2.258467664278188,41.57179538617417,135.11],
[2.258632001550058,41.57178057498935,134.66],[2.258878622029636,41.57178902535551,134.07],
[2.259056778675332,41.57181127715288,133.89],[2.259299068371798,41.57185344925785,133.65],
[2.259419515490078,41.57187062010294,133.64],[2.259507763440645,41.57191573914915,133.43],
[2.259636607806221,41.57195917970319,133.35],[2.259754848944522,41.57199798040024,133.15],
[2.259886301204899,41.57204602986701,133.11],[2.26009153315835,41.57212272490477,132.87],
[2.260272027525703,41.57219058084422,132.65],[2.260447848480318,41.57225502641003,132.54],
[2.260559575636885,41.57229824809082,132.38],[2.260761981502293,41.57238517127711,132.14]
];
const upPts = [
[2.255220085026448,41.57028468761947,140.23],[2.255411862807324,41.57063182632869,141.32],
[2.255592399401438,41.57088561773764,143.48],[2.255931468552415,41.57114036029259,142.76],
[2.256359107673169,41.57131614786106,142.87],[2.256750836526884,41.57150880513531,134.57],
[2.257263542446164,41.57174691443468,136.65],[2.257575329616046,41.57200443004889,142.53],
[2.257966632061892,41.57219978308358,142.48],[2.258524451504809,41.5720744033523,143.10],
[2.259113271739699,41.57205470384767,143.29],[2.259726928403663,41.57216902532755,139.57],
[2.260040070011806,41.57227747810872,136.91],[2.260349988490906,41.57239771259495,135.61],
[2.260668724682806,41.57251088014831,134.37]
];

// All up-line points DEM-validated (worst deviation -2.9m at the access-road
// cut behind the wall — a real terrain notch, not a misclick). No filtering.
const upClean = upPts;

const allPts = [
  ...tsAndCl.map(([lon, lat, elev]) => ({ lon, lat, elev, group: 'tscl' })),
  ...wallPts.map(([lon, lat, elev]) => ({ lon, lat, elev, group: 'wall' })),
  ...upClean.map(([lon, lat, elev]) => ({ lon, lat, elev, group: 'up' })),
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

// classify trackside-vs-centerline using the raw geojson path (2D)
{
  const rawPath = mainCoords.map(([lon, lat]) => toLocal([{ lon, lat, elev: 0 }])[0]);
  const distToPath = (lx, lz) => {
    let best = Infinity;
    for (let i = 0; i < rawPath.length - 1; i++) {
      const a = rawPath[i], b = rawPath[i + 1];
      const abx = b.lx - a.lx, abz = b.lz - a.lz;
      const len2 = abx * abx + abz * abz;
      if (len2 < 1e-6) continue;
      let t = Math.max(0, Math.min(1, ((lx - a.lx) * abx + (lz - a.lz) * abz) / len2));
      const d = (lx - a.lx - t * abx) ** 2 + (lz - a.lz - t * abz) ** 2;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
  for (const p of pts) {
    if (p.group === 'tscl') p.group = distToPath(p.lx, p.lz) < 3.5 ? 'centerline' : 'trackside';
  }
  console.log(`classified: ${pts.filter(p => p.group === 'centerline').length} centerline, ${pts.filter(p => p.group === 'trackside').length} trackside`);
}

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
for (const [s, e] of props.surveyedElevationRanges || []) {
  for (let i = s; i <= e; i++) {
    const [lon, lat, elev] = mainCoords[i];
    const l = toLocal([{ lon, lat, elev: 0 }])[0];
    let bd = Infinity, by = 0;
    for (const p of loaded) { const d = (p.x-l.lx)**2 + (p.z-l.lz)**2; if (d < bd) { bd = d; by = p.y || 0; } }
    regress.push({ e: elev, y: by });
  }
}
if (regress.length < 3) { console.error('no regression anchors'); process.exit(1); }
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
