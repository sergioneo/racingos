// Registration check: Miami pit-lane KML survey vs existing sim geometry.
// Converts every KML layer with the same GPS->local transform the loader uses,
// then measures how the reference layers (track centerline pins, track right
// edge line) land against the already-loaded track. Run:
//   node analysis/miami-pit-kml-registration.mjs
import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';

const KML_PATH = new URL('./miami-pitlane.kml', import.meta.url).pathname;
const GEOJSON_PATH = new URL('../circuits/miami.geojson', import.meta.url).pathname;

function parseKml(text) {
  const layers = { lines: {}, points: [] };
  const placemarkRe = /<Placemark[^>]*>([\s\S]*?)<\/Placemark>/g;
  let m;
  while ((m = placemarkRe.exec(text)) !== null) {
    const block = m[1];
    const name = (block.match(/<name>([\s\S]*?)<\/name>/) || [])[1]?.trim() || 'unnamed';
    const coordsRaw = (block.match(/<coordinates>([\s\S]*?)<\/coordinates>/) || [])[1];
    if (!coordsRaw) continue;
    const coords = coordsRaw.trim().split(/\s+/).map(triple => triple.split(',').map(Number));
    if (block.includes('<Point>')) {
      layers.points.push({ name, coord: coords[0] });
    } else {
      layers.lines[name] = coords;
    }
  }
  return layers;
}

function distToPolyline(p, poly, closed = false) {
  let best = Infinity;
  const n = closed ? poly.length : poly.length - 1;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x, dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lenSq));
    const d = Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
    if (d < best) best = d;
  }
  return best;
}

function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  return {
    n: values.length,
    mean: +mean.toFixed(2),
    median: +sorted[Math.floor(sorted.length / 2)].toFixed(2),
    min: +sorted[0].toFixed(2),
    max: +sorted[sorted.length - 1].toFixed(2),
  };
}

const kml = parseKml(fs.readFileSync(KML_PATH, 'utf8'));
const geo = JSON.parse(fs.readFileSync(GEOJSON_PATH, 'utf8'));
const trackFeature = geo.features.find(f => f.geometry?.type === 'LineString' && f.properties?.type !== 'pitlane');
const mainCoords = trackFeature.geometry.coordinates;
const trackLength = trackFeature.properties.length;
const trackWidth = trackFeature.properties.width || 14;

const loader = new CircuitLoader();
const toLocal = coords => loader.convertGPSToLocal(coords, null, mainCoords[0], trackLength, mainCoords);
// Main track points through the same pipeline the sim uses
const trackPoints = loader.convertGPSToLocal(mainCoords, trackLength);

console.log('KML layers found:');
for (const [name, coords] of Object.entries(kml.lines)) console.log(`  line  "${name}": ${coords.length} pts`);
console.log(`  point pins: ${kml.points.length}`);
console.log(`Track: ${trackPoints.length} pts, length=${trackLength}, width=${trackWidth}`);

// --- 1. Centerline pins vs sim track centerline ---
const pins = toLocal(kml.points.map(p => p.coord));
const pinDists = pins.map(p => distToPolyline(p, trackPoints, true));
console.log('\n[1] Centerline pins -> sim centerline distance (m):', stats(pinDists));

// --- 2. Track right edge line vs sim centerline (expect ~ halfWidth) ---
const rightLine = toLocal(kml.lines['Main track right line']);
const rightDists = rightLine.map(p => distToPolyline(p, trackPoints, true));
console.log(`[2] "Main track right line" -> sim centerline (expect ~${(trackWidth / 2).toFixed(1)}m):`, stats(rightDists));

// --- 3. Pit layers: lane width sanity (inner vs outer edge) ---
const inner = toLocal(kml.lines['pit inner edge']);
const outer = toLocal(kml.lines['pit outer edge (fast lane outer edge)']);
const widths = inner.map(p => distToPolyline(p, outer));
console.log('[3] inner edge -> fast-lane outer edge gap (m):', stats(widths));

// --- 4. Pit wall vs inner edge (wall should sit ON/just track-side of inner edge) ---
const wall = toLocal(kml.lines['pit wall']);
const wallDists = wall.map(p => distToPolyline(p, inner));
console.log('[4] pit wall -> inner edge distance (m):', stats(wallDists));

// --- 5. Garage front vs fast-lane outer edge (working lane depth) ---
const garage = toLocal(kml.lines['Garage building front']);
// sample the garage line densely
const gSamples = [];
for (let i = 0; i < garage.length - 1; i++) {
  for (let t = 0; t <= 1; t += 0.05) {
    gSamples.push({
      x: garage[i].x + (garage[i + 1].x - garage[i].x) * t,
      z: garage[i].z + (garage[i + 1].z - garage[i].z) * t,
    });
  }
}
const gDists = gSamples.map(p => distToPolyline(p, outer));
console.log('[5] garage front -> fast-lane outer edge (working lane depth, m):', stats(gDists));

// --- 6. Compare new inner edge against current sim pit lane geometry ---
const pitFeature = geo.features.find(f => f.properties?.type === 'pitlane');
if (pitFeature) {
  const oldPit = toLocal(pitFeature.geometry.coordinates);
  const innerToOld = inner.map(p => distToPolyline(p, oldPit));
  console.log('[6] new inner edge -> current authored pit reference line (m):', stats(innerToOld));
}

// --- 7. Pin-by-pin detail for outliers ---
console.log('\nPer-pin centerline distances:');
pins.forEach((p, i) => {
  console.log(`  pin ${String(i).padStart(2)}: ${pinDists[i].toFixed(2)}m  alt=${kml.points[i].coord[2]?.toFixed(2)}`);
});
