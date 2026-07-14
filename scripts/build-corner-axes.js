#!/usr/bin/env node
// Generate a per-corner optimizer-axis hints file for a track.
//
//   node scripts/build-corner-axes.js miami [--maxOffset 4] [--minClearance 5]
//
// Loads the current optimized racing line + the track's turn markers, builds the
// corner map, and emits per-corner axes (speed cap + floor + L/R geometry nudge,
// all seeded neutral) merged with the track's existing curvatureGuards and
// telemetry geometryHints. Writes a SEPARATE file:
//   ai/reference-hints/<track>.corner-axes.json
// so the working hints are untouched. Run the optimizer against it with:
//   node scripts/pace-optimizer.js --track <track> --hints ai/reference-hints/<track>.corner-axes.json

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { CircuitLoader } from '../circuit-loader.js';
import { buildCornerMap } from '../race/corner-map.js';
import { buildCornerAxes, signedOffsetToPolyline } from './corner-axes.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}

const TRACK = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'miami';
const HEADROOM = Number(arg('headroom', 4));
const MIN_CLEARANCE = Number(arg('minClearance', 5));
// Sign convention of the centerline offset must match the racing-line generator's
// normal. If the generated baseline isn't neutral, pass --flipOffsets.
const FLIP = process.argv.includes('--flipOffsets');
// Per-corner geometry nudges via blend-toward-offset distort the curved line and
// don't reproduce the baseline cleanly (needs a relative-offset apply mode, TBD).
// Default to speed-only axes; opt into geometry with --withGeometry.
const WITH_GEOMETRY = process.argv.includes('--withGeometry');

const linePath = join(ROOT, 'circuits', `${TRACK}-optimized.json`);
const geoPath = join(ROOT, 'circuits', `${TRACK}.geojson`);
const hintsPath = join(ROOT, 'ai', 'reference-hints', `${TRACK}.json`);
const outPath = join(ROOT, 'ai', 'reference-hints', `${TRACK}.corner-axes.json`);

if (!existsSync(linePath)) { console.error(`Missing ${linePath} — run precompute first.`); process.exit(1); }

const racingLine = JSON.parse(readFileSync(linePath, 'utf8')).racingLine;
const cum = racingLine.cumulativeDistances;

// Turn markers (names) — optional; falls back to "Turn N".
let turns = [];
try {
  const loader = new CircuitLoader();
  const trackData = loader.parseGeoJSON(JSON.parse(readFileSync(geoPath, 'utf8')));
  turns = trackData.properties?.turnsLocal || [];
} catch (e) {
  console.warn(`Could not load turn markers (${e.message}); using numeric names.`);
}

// Centerline for offset seeding (so geometry nudges are neutral at baseline).
let centerline = [];
try {
  const loader = new CircuitLoader();
  const trackData = loader.parseGeoJSON(JSON.parse(readFileSync(geoPath, 'utf8')));
  // NOTE: parseGeoJSON points use +z; the racing-line waypoints use -z (flipped
  // frame). Negate z so offsets are computed in the racing-line frame.
  centerline = (trackData.points || []).map((p) => ({ x: p.x, z: -p.z }));
} catch { /* fall back to 0 seeds below */ }

const wp = racingLine.waypoints;
const offAt = (i) => {
  if (centerline.length < 2) return 0;
  let o = signedOffsetToPolyline(wp[i].x, wp[i].z, centerline);
  if (FLIP) o = -o;
  return Math.round(o * 10) / 10;
};
const corners = buildCornerMap(racingLine, { turns }).map((c) => ({
  ...c,
  entryDistance: cum[c.entryWp],
  exitDistance: cum[c.exitWp],
  entryOffsetSeed: offAt(c.entryWp),
  apexOffsetSeed: offAt(c.apexWp),
  exitOffsetSeed: offAt(c.exitWp),
}));

if (!corners.length) { console.error('No corners found in the racing line.'); process.exit(1); }

const axes = buildCornerAxes(corners, { offsetHeadroom: HEADROOM, minClearance: MIN_CLEARANCE, speedWindow: 6 });

// ADD the per-corner axes ON TOP of the working hints so the baseline still
// reproduces the current clean line (caps take the min, floors the max, and the
// auto axes are seeded neutral at the current apex speed / 0 offset). This keeps
// the optimizer exploring from the good 109.3s baseline instead of a broken one.
const existing = existsSync(hintsPath) ? JSON.parse(readFileSync(hintsPath, 'utf8')) : {};
const out = {
  schema: existing.schema || 'racingos-reference-hints/v1',
  version: existing.version || 1,
  trackId: TRACK,
  note: 'Working hints + per-corner optimizer axes (build-corner-axes.js). Auto axes seeded neutral (caps/floors at current apex speed, geometry at 0 offset) so the baseline reproduces the current line.',
  sourceReferences: existing.sourceReferences || [],
  legalityPolicy: existing.legalityPolicy,
  geometryHints: [...(existing.geometryHints || []), ...(WITH_GEOMETRY ? axes.geometryHints : [])],
  curvatureGuards: existing.curvatureGuards || [],
  speedCaps: [...(existing.speedCaps || []), ...axes.speedCaps],
  speedFloors: [...(existing.speedFloors || []), ...axes.speedFloors],
};

writeFileSync(outPath, JSON.stringify(out, null, 2));

const nGeomAuto = WITH_GEOMETRY ? axes.geometryHints.length : 0;
const nParams = axes.speedCaps.length + axes.speedFloors.length + nGeomAuto
  + (existing.geometryHints?.length || 0) /* blend */
  + (existing.curvatureGuards?.length || 0);
console.log(`Wrote ${outPath}`);
console.log(`Corners: ${corners.length}  (geometry axes: ${WITH_GEOMETRY ? 'ON (experimental)' : 'OFF — speed only'})`);
corners.forEach((c, i) => console.log(`  c${i} ${c.name}  ${Math.round(c.entryDistance)}-${Math.round(c.exitDistance)}m  apex ${Math.round(c.apexTargetSpeedKmh)}km/h  ${c.cornerType || ''}`));
console.log(`\nApprox optimizer params: ~${nParams} (caps ${axes.speedCaps.length} + floors ${axes.speedFloors.length}${WITH_GEOMETRY ? ` + geom ${nGeomAuto}` : ''} + existing).`);
console.log(`At ~60s/eval, a full pass ≈ ${Math.round(nParams * 2)} min. Budget the optimizer accordingly.`);
console.log(`\nRun:\n  node scripts/pace-optimizer.js --track ${TRACK} --hints ${outPath.replace(ROOT + '/', '')} --budget 14400`);
