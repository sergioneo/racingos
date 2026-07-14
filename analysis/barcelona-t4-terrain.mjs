import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';

const geo = JSON.parse(fs.readFileSync(new URL('../circuits/barcelona.geojson', import.meta.url), 'utf8'));
const loader = new CircuitLoader();
const mainCoords = geo.features[0].geometry.coordinates;
const props = geo.features[0].properties;

// DMS -> decimal
const dms = (d, m, s) => d + m / 60 + s / 3600;

// Survey points: [latS, lonS, elev, label] with lat 41°33'XX" N, lon 2°15'XX" E
const P = (latSec, lonSec, elev, label) => ({
  lat: dms(41, 33, latSec), lon: dms(2, 15, lonSec), elev, label
});

const wallLine = [
  P(57.18, 15.18, 127, 'trackside-grass'),
  P(57.10, 15.34, 127, 'wall-grass'),
  P(56.88, 15.52, 127, 'wall-grass'),
  P(56.76, 15.70, 128, 'wall-grass'),
  P(56.59, 15.95, 127, 'wall-grass'),
  P(56.35, 16.48, 126, 'wall-grass'),
  P(56.24, 16.83, 124, 'wall-grass'),
  P(56.16, 17.38, 123, 'wall-grass'),
  P(56.14, 17.68, 122, 'wall-grass'),
  P(56.14, 17.91, 122, 'wall-grass'),
  P(56.01, 18.23, 121, 'trackside-grass'),
];
const tracksideLine = [
  P(55.90, 17.89, 122, 'grass-trackside'),
  P(55.80, 17.60, 122, 'grass-trackside'),
  P(55.65, 17.12, 123, 'grass-trackside'),
  P(55.52, 16.69, 124, 'grass-trackside'),
  P(55.40, 16.28, 124, 'colored-runoff'),
  P(55.34, 15.76, 125, 'colored-runoff'),
  P(55.48, 15.19, 126, 'colored-runoff'),
  P(55.74, 14.84, 127, 'colored-runoff'),
  P(55.96, 14.69, 127, 'colored-runoff'),
  P(56.23, 14.63, 127, 'colored-runoff'),
  P(56.67, 14.77, 128, 'colored-runoff'),
  P(56.87, 14.93, 129, 'grass-trackside'),
  P(57.15, 15.14, 129, 'grass-trackside'),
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
].map(p => ({ ...p, label: 'interior' }));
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
].map(p => ({ ...p, label: 'slope-arc' }));

const centerRefs = [
  P(57.30, 14.94, 129, 'centerline-ref-entry'),
  P(55.78, 18.28, 121, 'centerline-ref-exit'),
];

const all = { wallLine, tracksideLine, interior, slopeArcs, centerRefs };

const convert = (pts) => {
  const coords = pts.map(p => [p.lon, p.lat, p.elev]);
  const local = loader.convertGPSToLocal(coords, null, mainCoords[0], props.length, mainCoords);
  return local.map((l, i) => ({
    x: +l.x.toFixed(3), z: +l.z.toFixed(3), y: +l.y.toFixed(4),
    elev: pts[i].elev, label: pts[i].label,
  }));
};

const out = {};
for (const [k, v] of Object.entries(all)) out[k] = convert(v);

// Sanity: check transform against existing zone sample quantum
const env = JSON.parse(fs.readFileSync(new URL('../environments/barcelona.env.json', import.meta.url), 'utf8'));
const oldZone = env.zones.find(z => z.type === 'terrainStripPatch');
console.log('--- old zone sample y values (unique):', [...new Set(oldZone.samples.map(s => s.y))].sort((a,b)=>a-b).join(', '));
console.log('--- new converted y per elev:');
const byElev = {};
for (const k of Object.keys(out)) for (const p of out[k]) byElev[p.elev] = p.y;
console.log(byElev);

for (const [k, v] of Object.entries(out)) {
  console.log(`\n=== ${k} ===`);
  for (const p of v) console.log(`  x=${p.x} z=${p.z} y=${p.y} (${p.elev}m) ${p.label}`);
}

fs.writeFileSync(new URL('./barcelona-t4-survey-local.json', import.meta.url), JSON.stringify(out, null, 2));
console.log('\nwritten to analysis/barcelona-t4-survey-local.json');
