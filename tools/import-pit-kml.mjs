// Import a surveyed pit-lane KML into a circuit GeoJSON (pitGeometry: "edges").
//
//   node tools/import-pit-kml.mjs <trackId> <kmlPath>
//   node tools/import-pit-kml.mjs miami analysis/miami-pitlane.kml
//
// Expected KML layer names (LineStrings):
//   "pit inner edge" / "pit inner line"       required
//   "pit outer edge*" / "pit outer line"      required (fast/slow divider)
//   "pit wall" / "pit barrier"               required
//   "Garage building front" / "garage front*" required (2+ points)
//   "Main track right line" / "track edge*"   optional (apron pairing)
//
// What it does:
//   1. Parses and orients all layers entry -> exit (matching the inner edge).
//   2. Converts legacy distance-tuned properties, when present, (entryEndDistance,
//      apron and
//      barrier distances) into GPS anchor points by sampling the CURRENT
//      legacy pit geometry, so zones stay put when geometry is re-traced.
//   3. Replaces or creates the pitlane feature's reference line with the inner/outer
//      midline and writes the surveyed layers + anchors into properties.
//   4. Re-loads the modified circuit in edges mode, validates, and back-fills
//      the width scalars consumed by the legacy track-widening code.
//
// The original geojson is backed up alongside as .pre-edges.bak.

import fs from 'fs';
import path from 'path';
import { CircuitLoader } from '../circuit-loader.js';
import { PitLane } from '../pit-lane.js';

const [trackId, kmlPathArg] = process.argv.slice(2);
if (!trackId || !kmlPathArg) {
  console.error('Usage: node tools/import-pit-kml.mjs <trackId> <kmlPath>');
  process.exit(1);
}
const ROOT = path.dirname(new URL(import.meta.url).pathname) + '/..';
const geojsonPath = path.join(ROOT, 'circuits', `${trackId}.geojson`);
const kmlPath = path.resolve(kmlPathArg);

// ---------- KML parsing ----------
function sanitizeKmlText(text) {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/<\?earth[\s\S]*$/i, '');
}

function parseKml(text) {
  const lines = {};
  const placemarkRe = /<Placemark[^>]*>([\s\S]*?)<\/Placemark>/g;
  let m;
  while ((m = placemarkRe.exec(text)) !== null) {
    const block = m[1];
    if (!block.includes('<LineString>')) continue;
    const name = ((block.match(/<name>([\s\S]*?)<\/name>/) || [])[1] || 'unnamed').trim().toLowerCase();
    const coordsRaw = (block.match(/<coordinates>([\s\S]*?)<\/coordinates>/) || [])[1];
    if (!coordsRaw) continue;
    lines[name] = coordsRaw.trim().split(/\s+/).map(t => t.split(',').map(Number).slice(0, 2));
  }
  return lines;
}

function pickLayer(lines, patterns, required, label) {
  for (const [name, coords] of Object.entries(lines)) {
    if (patterns.some(p => name.includes(p))) return coords;
  }
  if (required) {
    console.error(`Missing required KML layer: ${label} (looked for: ${patterns.join(', ')})`);
    console.error(`Found layers: ${Object.keys(lines).join(' | ')}`);
    process.exit(1);
  }
  return null;
}

const kmlLines = parseKml(sanitizeKmlText(fs.readFileSync(kmlPath, 'utf8')));
const layers = {
  inner: pickLayer(kmlLines, ['pit inner edge', 'pit inner line', 'inner edge'], true, 'pit inner edge'),
  fastLaneOuter: pickLayer(kmlLines, ['pit outer edge', 'pit outer line', 'fast lane outer', 'fast-slow'], true, 'fast lane outer edge'),
  wall: pickLayer(kmlLines, ['pit wall', 'pit barrier'], true, 'pit wall'),
  garageFront: pickLayer(kmlLines, ['garage building front', 'garage front', 'garage-front'], true, 'garage front'),
  trackEdge: pickLayer(kmlLines, ['main track right line', 'main track left line', 'track edge', 'track-edge'], false, 'track edge'),
  entryOuterBarrier: pickLayer(kmlLines, ['main wall to pit outer wall', 'outer barrier entry', 'entry outer wall'], false, 'entry outer barrier'),
  exitOuterBarrier: pickLayer(kmlLines, ['pit exit outer wall', 'outer barrier exit', 'exit outer wall'], false, 'exit outer barrier'),
};

// ---------- transforms (must match CircuitLoader.convertGPSToLocal) ----------
const geo = JSON.parse(fs.readFileSync(geojsonPath, 'utf8'));
const trackFeature = geo.features.find(f => f.geometry?.type === 'LineString' && f.properties?.type !== 'pitlane');
let pitFeature = geo.features.find(f => f.properties?.type === 'pitlane');
const bootstrappingPitlane = !pitFeature;
if (bootstrappingPitlane) {
  console.log(`No pitlane feature in ${geojsonPath}; bootstrapping one from surveyed KML edges.`);
}
const mainCoords = trackFeature.geometry.coordinates;
const trackLength = trackFeature.properties.length;

const R = 6371000;
const toRad = Math.PI / 180;
const refLon = mainCoords[0][0];
const refLat = mainCoords[0][1];
const rawXZ = ([lon, lat]) => ({
  x: R * (lon - refLon) * toRad * Math.cos(refLat * toRad),
  z: R * (lat - refLat) * toRad,
});
const mainRaw = mainCoords.map(rawXZ);
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (const p of mainRaw) {
  minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
  minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
}
const centerX = (minX + maxX) / 2;
const centerZ = (minZ + maxZ) / 2;
let mainRawLen = 0;
for (let i = 0; i < mainRaw.length - 1; i++) {
  mainRawLen += Math.hypot(mainRaw[i + 1].x - mainRaw[i].x, mainRaw[i + 1].z - mainRaw[i].z);
}
const scale = trackLength / mainRawLen;

const gpsToLocal = ([lon, lat]) => {
  const p = rawXZ([lon, lat]);
  return { x: (p.x - centerX) * scale, z: (p.z - centerZ) * scale };
};
const localToGps = ({ x, z }) => {
  const rx = x / scale + centerX;
  const rz = z / scale + centerZ;
  return [
    +(refLon + rx / (R * toRad * Math.cos(refLat * toRad))).toFixed(12),
    +(refLat + rz / (R * toRad)).toFixed(12),
  ];
};
const worldToGps = ({ x, z }) => localToGps({ x, z: -z });

// ---------- orient all layers entry -> exit ----------
const innerLocal = layers.inner.map(gpsToLocal);
const orient = (coords, label) => {
  const local = coords.map(gpsToLocal);
  const d2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  const forward = d2(local[0], innerLocal[0]) + d2(local[local.length - 1], innerLocal[innerLocal.length - 1]);
  const reversed = d2(local[0], innerLocal[innerLocal.length - 1]) + d2(local[local.length - 1], innerLocal[0]);
  if (reversed < forward) {
    console.log(`  reversed layer "${label}" to match inner edge direction`);
    return coords.slice().reverse();
  }
  return coords;
};
layers.fastLaneOuter = orient(layers.fastLaneOuter, 'fast lane outer');
layers.wall = orient(layers.wall, 'pit wall');
layers.garageFront = orient(layers.garageFront, 'garage front');
if (layers.trackEdge) layers.trackEdge = orient(layers.trackEdge, 'track edge');
if (layers.entryOuterBarrier) layers.entryOuterBarrier = orient(layers.entryOuterBarrier, 'entry outer barrier');
if (layers.exitOuterBarrier) layers.exitOuterBarrier = orient(layers.exitOuterBarrier, 'exit outer barrier');

// ---------- 1. legacy geometry: convert distance props to anchor points ----------
const ANCHOR_PROPS = [
  'entryEndDistance',
  'exitStartDistance',
  'pitSpeedStartDistance',
  'pitSpeedEndDistance',
  'outerBarrierEntryOffsetHoldUntilDistance',
  'outerBarrierEndDistance',
  'pitServiceApronStartDistance',
  'pitServiceApronEndDistance',
  'pitExitApronStartDistance',
  'pitExitApronEndDistance',
];
// Idempotent re-runs: keep anchors from a previous import when the source
// distance properties no longer exist.
const anchorsGps = { ...(pitFeature?.properties?.pitDistanceAnchorsGps || {}) };
let legacyPit = null;
if (pitFeature) {
  const loader = new CircuitLoader();
  const legacyCircuit = loader.parseGeoJSON(JSON.parse(JSON.stringify(geo)));
  legacyPit = new PitLane(legacyCircuit.pitLane, legacyCircuit.points);
  console.log(`Legacy pit: totalLength=${legacyPit.totalLength.toFixed(1)}m`);

  for (const prop of ANCHOR_PROPS) {
    const dist = pitFeature.properties[prop];
    if (!Number.isFinite(dist)) continue;
    const clamped = Math.max(0, Math.min(legacyPit.totalLength, dist));
    const worldPt = legacyPit._getPositionAtDistance(clamped);
    anchorsGps[prop] = worldToGps(worldPt);
    console.log(`  anchor ${prop}: ${dist}m -> [${anchorsGps[prop].join(', ')}]`);
  }
}

// ---------- 2. midline reference line (inner <-> fastLaneOuter) ----------
function resampleLocal(points, count) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
  }
  const total = cum[cum.length - 1];
  const out = [];
  for (let s = 0; s < count; s++) {
    const dist = (s / (count - 1)) * total;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < dist) i++;
    const t = cum[i] > cum[i - 1] ? (dist - cum[i - 1]) / (cum[i] - cum[i - 1]) : 0;
    out.push({
      x: points[i - 1].x + (points[i].x - points[i - 1].x) * t,
      z: points[i - 1].z + (points[i].z - points[i - 1].z) * t,
    });
  }
  return out;
}
const MIDLINE_COUNT = 90;
const innerR = resampleLocal(innerLocal, MIDLINE_COUNT);
const outerR = resampleLocal(layers.fastLaneOuter.map(gpsToLocal), MIDLINE_COUNT);
const midlineGps = innerR.map((p, i) => localToGps({
  x: (p.x + outerR[i].x) / 2,
  z: (p.z + outerR[i].z) / 2,
}));

// ---------- 3. rewrite the pitlane feature ----------
if (!pitFeature) {
  pitFeature = {
    type: 'Feature',
    properties: {
      type: 'pitlane',
      side: 'right',
      boxCount: 20,
      workingLaneStart: 0.58,
      trackWidening: {
        margin: 3,
        resampleSpacing: 6,
        taperPoints: 22,
      },
    },
    geometry: {
      type: 'LineString',
      coordinates: [],
    },
  };
  geo.features.push(pitFeature);
}
const props = pitFeature.properties;
const STALE_PROPS = [
  'referenceLine',
  'entryEndDistance', 'exitStartDistance',
  'wallStartDistance', 'wallEndDistance',
  'garageStartDistance', 'garageEndDistance',
  'pitServiceApronStartDistance', 'pitServiceApronEndDistance',
  'pitExitApronStartDistance', 'pitExitApronEndDistance',
  'outerBarrierEntryOffsetHoldUntilDistance', 'outerBarrierEndDistance',
  'pitSpeedStartDistance', 'pitSpeedEndDistance',
];
for (const p of STALE_PROPS) delete props[p];

props.pitGeometry = 'edges';
props.pitEdges = {
  innerGps: layers.inner,
  fastLaneOuterGps: layers.fastLaneOuter,
  garageFrontGps: layers.garageFront,
  ...(layers.trackEdge ? { trackEdgeGps: layers.trackEdge } : {}),
  ...(layers.entryOuterBarrier ? { entryOuterBarrierGps: layers.entryOuterBarrier } : {}),
  ...(layers.exitOuterBarrier ? { exitOuterBarrierGps: layers.exitOuterBarrier } : {}),
};
props.pitDistanceAnchorsGps = anchorsGps;
props.pitWallGps = layers.wall;
props.resampleSpacing = 3;
props.smoothIterations = 1;
if (!props.side) props.side = 'right';
if (!props.boxCount) props.boxCount = 20;
if (!props.workingLaneStart) props.workingLaneStart = 0.58;
if (!props.trackWidening) {
  props.trackWidening = { margin: 3, resampleSpacing: 6, taperPoints: 22 };
}
pitFeature.geometry.coordinates = midlineGps;

// ---------- 4. reload in edges mode, validate, back-fill width scalars ----------
const newCircuit = new CircuitLoader().parseGeoJSON(JSON.parse(JSON.stringify(geo)));
const newPit = new PitLane(newCircuit.pitLane, newCircuit.points);

const widths = newPit.stationWidths;
const minWidth = Math.min(...widths);
const maxWidth = Math.max(...widths);

// Width scalars consumed by the legacy track-widening passes
// (track/mesh.js, track/barriers.js) along the new reference line.
props.width = +maxWidth.toFixed(2);
props.entryWidth = +widths[0].toFixed(2);
props.exitWidth = +widths[widths.length - 1].toFixed(2);
props.fullWidthStartDistance = +newPit.garageStartDistance.toFixed(1);
props.fullWidthEndDistance = +newPit.garageEndDistance.toFixed(1);
props.exitWidthStartDistance = +newPit.garageEndDistance.toFixed(1);
props.entryWidthHoldUntilDistance = +newPit.garageStartDistance.toFixed(1);

// ---------- validation report ----------
console.log('\n=== Validation ===');
const report = {
  totalLength: +newPit.totalLength.toFixed(1),
  stations: newPit.centerline.length,
  laneWidth: { min: +minWidth.toFixed(2), max: +maxWidth.toFixed(2) },
  zones: {
    entryEnd: +newPit.entryEndDistance.toFixed(1),
    wall: [+newPit.wallStartDistance.toFixed(1), +newPit.wallEndDistance.toFixed(1)],
    garage: [+newPit.garageStartDistance.toFixed(1), +newPit.garageEndDistance.toFixed(1)],
    exitStart: +newPit.exitStartDistance.toFixed(1),
  },
  pitBoxes: newPit.pitBoxes.length,
  wallColliderPoints: newPit.pitWallColliders?.length ?? '(set in modifyBarriers)',
};
console.log(JSON.stringify(report, null, 2));

let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!ok) failures++;
};
check(minWidth >= 1, `minimum merge-tip width ${minWidth.toFixed(2)}m >= 1m`);
check(maxWidth <= 45, `max lane width ${maxWidth.toFixed(2)}m <= 45m`);
const garageWidths = widths.filter((_, i) => {
  const d = newPit.cumulativeDistances[i] ?? 0;
  return d >= newPit.garageStartDistance && d <= newPit.garageEndDistance;
});
const minGarageWidth = garageWidths.length > 0 ? Math.min(...garageWidths) : minWidth;
check(minGarageWidth >= 3, `garage lane width ${minGarageWidth.toFixed(2)}m >= 3m`);
// Monotonic stationing: centerline must always advance
let monotonic = true;
for (let i = 1; i < newPit.cumulativeDistances.length; i++) {
  if (newPit.cumulativeDistances[i] <= newPit.cumulativeDistances[i - 1]) { monotonic = false; break; }
}
check(monotonic, 'centerline stationing is strictly increasing');
// Separator must sit between inner and outer edges
let sepInside = 0;
for (let i = 0; i < newPit.centerline.length; i++) {
  const innerPt = newPit.innerEdge[i];
  const outerPt = newPit.outerEdge[i];
  const sepPt = newPit.separatorPoints[i];
  const w = Math.hypot(outerPt.x - innerPt.x, outerPt.z - innerPt.z);
  const dInner = Math.hypot(sepPt.x - innerPt.x, sepPt.z - innerPt.z);
  if (dInner > w + 0.5) sepInside++;
}
check(sepInside === 0, `fast/slow separator inside lane at all stations (${sepInside} outside)`);
check(newPit.garageEndDistance > newPit.garageStartDistance,
  `garage span is valid (${newPit.garageStartDistance.toFixed(1)}-${newPit.garageEndDistance.toFixed(1)}m)`);
check(newPit.exitStartDistance > newPit.garageEndDistance,
  `exit start (${newPit.exitStartDistance.toFixed(1)}) after garage end (${newPit.garageEndDistance.toFixed(1)})`);

if (legacyPit) {
  // Mid-lane stations should stay near the legacy centerline (sanity vs old geometry)
  let worstDrift = 0;
  for (let i = 0; i < newPit.centerline.length; i += 5) {
    const p = newPit.centerline[i];
    let best = Infinity;
    for (let j = 0; j < legacyPit.centerline.length - 1; j++) {
      const a = legacyPit.centerline[j];
      const b = legacyPit.centerline[j + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 1e-9) continue;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lenSq));
      best = Math.min(best, Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t)));
    }
    worstDrift = Math.max(worstDrift, best);
  }
  console.log(`INFO  max centerline drift vs legacy geometry: ${worstDrift.toFixed(2)}m`);
}

if (failures > 0) {
  console.error(`\n${failures} validation failure(s) — geojson NOT written.`);
  process.exit(1);
}

// ---------- write ----------
const backupPath = geojsonPath.replace(/\.geojson$/, '.pre-edges.bak.geojson');
if (!fs.existsSync(backupPath)) {
  fs.copyFileSync(geojsonPath, backupPath);
  console.log(`\nBackup written: ${path.relative(ROOT, backupPath)}`);
}
fs.writeFileSync(geojsonPath, JSON.stringify(geo, null, 1) + '\n');
console.log(`Wrote ${path.relative(ROOT, geojsonPath)} (pitGeometry: edges)`);
