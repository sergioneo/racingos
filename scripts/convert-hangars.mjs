import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const mainCoords = geo.features[0].geometry.coordinates;
const props = geo.features[0].properties;

// Building footprints from KML (lon,lat per corner; rings already closed in KML,
// closing point dropped here).
const buildings = {
  'bldg 1': [[-80.23633546626264,25.95868177495876],[-80.23616847644332,25.95892065186236],[-80.23651203899293,25.95910844212889],[-80.23667376356235,25.95887080987563]],
  'bldg 2': [[-80.23470772901811,25.95736993946274],[-80.2344467592648,25.95723741334007],[-80.23429367235302,25.95752332815793],[-80.2345400814516,25.95763635965723]],
  'bldg 3': [[-80.23563680388359,25.95726208468136],[-80.23560983145585,25.95715991523155],[-80.23527683343224,25.95722496437292],[-80.23530499810251,25.95733480492208]],
  'bldg 4': [[-80.23580209583344,25.95700753323916],[-80.23569300180181,25.95696525811513],[-80.23559383840791,25.95716247381305],[-80.23570032637507,25.95720568812443]],
  'bldg 5': [[-80.23577401635121,25.95671060539402],[-80.2356566395631,25.95672264737376],[-80.23569252347073,25.95697647400487],[-80.23580740553804,25.95697210008493]],
  'bldg 6': [[-80.23628975029744,25.95717861025905],[-80.23613473219301,25.95708155327204],[-80.23588904018716,25.95743780090264],[-80.23605152438613,25.9575272424286]],
  'bldg 7': [[-80.23630730542401,25.95658854220095],[-80.23608464212923,25.95654535259802],[-80.23610975292436,25.95704584258623],[-80.2363075154482,25.95706465412536]],
  'bldg 8': [[-80.23727200619564,25.95567144289159],[-80.23726333538424,25.95545820549601],[-80.2363712994311,25.95543946745946],[-80.23636478273798,25.95565330555054]],
  'bldg 9': [[-80.23738263528466,25.95604450026998],[-80.23734435130777,25.95585918707808],[-80.23655400295782,25.95604129425453],[-80.2366400856895,25.95621545761907]],
  'bldg 10': [[-80.23614211643762,25.95791843321449],[-80.2360985375075,25.95787841421907],[-80.23607376791858,25.95755949293263],[-80.23579845869105,25.95757156682976],[-80.23581139089364,25.95775102907509],[-80.23582993521424,25.95793622206393],[-80.23591425633813,25.95806637709134],[-80.2363083067666,25.95829975436683],[-80.23644496414487,25.95808817028591]],
};

// Convert one ring of [lon,lat] -> sim {x,z} with Miami z-flip.
function toSim(ring) {
  const gps = ring.map(([lon, lat]) => [lon, lat, 0]);
  const local = loader.convertGPSToLocal(gps, null, mainCoords[0], props.length, mainCoords);
  return local.map(p => ({ x: p.x, z: -p.z })); // Miami z-sign flip
}

function centroid(pts) {
  const c = pts.reduce((a, p) => ({ x: a.x + p.x, z: a.z + p.z }), { x: 0, z: 0 });
  return { x: c.x / pts.length, z: c.z / pts.length };
}

// For a quad ring, derive width/depth/rotation from its two edge directions.
function quadPlacement(pts) {
  const c = centroid(pts);
  const e1 = { x: pts[1].x - pts[0].x, z: pts[1].z - pts[0].z };
  const e2 = { x: pts[3].x - pts[0].x, z: pts[3].z - pts[0].z };
  const len1 = Math.hypot(e1.x, e1.z);
  const len2 = Math.hypot(e2.x, e2.z);
  // long edge = width (geometry X), short edge = depth (geometry Z)
  const wide = len1 >= len2 ? e1 : e2;
  const width = Math.max(len1, len2);
  const depth = Math.min(len1, len2);
  // geometry local +X maps to world (cos r, -sin r) under Three Y-rotation
  const wn = { x: wide.x / Math.hypot(wide.x, wide.z), z: wide.z / Math.hypot(wide.x, wide.z) };
  const rotation = Math.atan2(-wn.z, wn.x);
  return { x: c.x, z: c.z, width, depth, rotation };
}

// Axis-aligned-ish bbox extents for irregular rings (used for bldg 10 report).
function bboxReport(pts) {
  const c = centroid(pts);
  const xs = pts.map(p => p.x), zs = pts.map(p => p.z);
  return {
    x: c.x, z: c.z,
    spanX: Math.max(...xs) - Math.min(...xs),
    spanZ: Math.max(...zs) - Math.min(...zs),
  };
}

for (const [name, ring] of Object.entries(buildings)) {
  const pts = toSim(ring);
  if (ring.length === 4) {
    const p = quadPlacement(pts);
    console.log(`${name}: x=${p.x.toFixed(1)} z=${p.z.toFixed(1)} width=${p.width.toFixed(1)} depth=${p.depth.toFixed(1)} rot=${p.rotation.toFixed(3)}`);
  } else {
    const b = bboxReport(pts);
    console.log(`${name} (irregular ${ring.length}pts): center x=${b.x.toFixed(1)} z=${b.z.toFixed(1)} spanX=${b.spanX.toFixed(1)} spanZ=${b.spanZ.toFixed(1)}`);
    console.log('  corners:', pts.map(p => `(${p.x.toFixed(1)},${p.z.toFixed(1)})`).join(' '));
  }
}

// ---- verification: distance to track centerline (flipped vs unflipped) ----
const circuit = loader.parseGeoJSON(geo);
const center = circuit.points;
const minDistToCenter = (x, z) => {
  let best = Infinity;
  for (const p of center) {
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < best) best = d;
  }
  return best;
};
console.log('\n--- centerline distance (flip vs unflip) — pick the OFF-track side ---');
for (const [name, ring] of Object.entries(buildings)) {
  const pts = toSim(ring);
  const c = centroid(pts);
  const dFlip = minDistToCenter(c.x, c.z);
  const dUn = minDistToCenter(c.x, -c.z);
  console.log(`${name}: flip(${c.x.toFixed(0)},${c.z.toFixed(0)}) d=${dFlip.toFixed(0)}m | unflip(${c.x.toFixed(0)},${(-c.z).toFixed(0)}) d=${dUn.toFixed(0)}m`);
}
