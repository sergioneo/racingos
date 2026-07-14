// Import a full-track surveyed KML into a circuit survey sidecar.
//
//   node tools/import-track-kml.mjs <trackId> <kmlPath>
//   node tools/import-track-kml.mjs spielberg ~/Downloads/spielberg.kml
//
// The circuit centerline stays in circuits/<trackId>.geojson (unchanged spine).
// This tool reads the surveyed KML layers and writes circuits/<trackId>.survey.json,
// storing every feature as GPS so the loader projects it with the SAME transform
// as the centerline (CircuitLoader.convertGPSToLocal). It does NOT touch the
// geojson except to set properties.trackWidth and a survey pointer.
//
// Expected KML layers (Google Earth export, all <altitudeMode>absolute</altitudeMode>):
//   walls/    : "left barrier", "right barrier", "Pit barrier",
//               "pit speed limiting lane end", "pit exit merge line"   (LineStrings)
//   runoffs/  : "gravel N", "grass N", "austrian_red N"/"white N"/"navy blue N" (Polygons)
//   gantries/ : "gantry N (...)"                                       (LineStrings, 2pt)
//   service roads/ : "service road #N (centerline) Wm wide"            (LineStrings)
//   pitlane/  : "pit lane", "pit commit line", "pit speed limiting line"
//               (aka "speed reduction start zone"), "pit speed limiting lane end"
//               (aka "speed reduction end zone"), "pit exit merge line"  (LineStrings)
//   lines/    : "start line", "finish line"                            (LineStrings)
//   sectors/  : "sector 1", "sector 2"                                 (LineStrings)
//   hills/    : 122 Points carrying real elevation (the ONLY elevation source —
//               GE writes alt=0 for all line/polygon vertices).
//
// NOTE on elevation: Google Earth's path/polygon draw tools export altitude 0 for
// every vertex even in absolute mode; only dropped Point placemarks capture terrain
// elevation. So all 2D geometry is draped at load from the hills pins (+ DEM blend).

import fs from 'fs';
import path from 'path';

const [trackId, kmlPathArg] = process.argv.slice(2);
if (!trackId || !kmlPathArg) {
  console.error('Usage: node tools/import-track-kml.mjs <trackId> <kmlPath>');
  process.exit(1);
}
const ROOT = path.dirname(new URL(import.meta.url).pathname) + '/..';
const geojsonPath = path.join(ROOT, 'circuits', `${trackId}.geojson`);
const surveyPath = path.join(ROOT, 'circuits', `${trackId}.survey.json`);
const kmlPath = path.resolve(kmlPathArg.replace(/^~/, process.env.HOME));
// Surveyed track width, +/- half from centerline. Per-track: Silverstone is a
// wide modern GP circuit (~13 m); Spielberg and others use the 11 m default.
const TRACK_WIDTH = ({ silverstone: 14 })[trackId] ?? 11;

// ---------- KML parsing (LineString, Polygon, Point) ----------
function sanitizeKmlText(text) {
  return text
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/<\?earth[\s\S]*$/i, '');
}
const parseCoords = (raw, dims = 2) =>
  raw.trim().split(/\s+/).map(t => t.split(',').map(Number).slice(0, dims));

function parseKml(text) {
  // Folder-aware: placemarks carry the name of their enclosing <Folder> so layers
  // can be matched by folder when placemarks are unnamed ("Untitled path"), e.g.
  // the "track width references" folder.
  const features = [];
  const folders = [];
  const re = /<Folder[^>]*>\s*(?:<name>([\s\S]*?)<\/name>)?|<\/Folder>|<Placemark[^>]*>([\s\S]*?)<\/Placemark>/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0].startsWith('<Folder')) { folders.push((m[1] || 'unnamed').trim()); continue; }
    if (m[0] === '</Folder>') { folders.pop(); continue; }
    const block = m[2];
    const name = ((block.match(/<name>([\s\S]*?)<\/name>/) || [])[1] || 'unnamed').trim();
    let geom = null;
    if (block.includes('<LineString>')) geom = 'LineString';
    else if (block.includes('<Polygon>')) geom = 'Polygon';
    else if (block.includes('<Point>')) geom = 'Point';
    else continue;
    const coordsRaw = (block.match(/<coordinates>([\s\S]*?)<\/coordinates>/) || [])[1];
    if (!coordsRaw) continue;
    const dims = geom === 'Point' ? 3 : 2;
    features.push({ name, geom, coords: parseCoords(coordsRaw, dims), folder: folders[folders.length - 1] || null, folderPath: folders.slice() });
  }
  return features;
}

const features = parseKml(sanitizeKmlText(fs.readFileSync(kmlPath, 'utf8')));
const byName = (re) => features.filter(f => re.test(f.name));
const oneNamed = (re, label) => {
  const f = features.find(f => re.test(f.name));
  if (!f) { console.error(`Missing required KML layer: ${label}`); process.exit(1); }
  return f.coords;
};

// ---------- bucket layers ----------
const survey = {
  trackId,
  source: path.basename(kmlPath),
  generated: new Date().toISOString().slice(0, 10),
  trackWidth: TRACK_WIDTH,
  barriers: {
    left: oneNamed(/^left barrier$/i, 'left barrier'),
    right: oneNamed(/^right barrier$/i, 'right barrier'),
    pit: oneNamed(/^pit barrier$/i, 'Pit barrier'),
  },
  surfaces: { gravel: [], grass: [], coloredAsphalt: [] },
  gantries: [],
  bridges: [],
  serviceRoads: [],
  structures: [],
  trees: [],
  pit: {},
  lines: {},
  elevationPins: [],
};

const polysNamed = (re) => byName(re).filter(f => f.geom === 'Polygon');
for (const f of polysNamed(/^gravel \d+$/i)) survey.surfaces.gravel.push({ name: f.name, ring: f.coords });
for (const f of polysNamed(/^grass \d+$/i)) survey.surfaces.grass.push({ name: f.name, ring: f.coords });
// Paved (asphalt) runoff — render through the grippy colored-asphalt path with a
// neutral grey tint. (Silverstone has huge tarmac run-offs; "asphalt 12" is a
// LineString, intentionally skipped by the polygon filter.)
for (const f of polysNamed(/^asphalt \d+$/i)) survey.surfaces.coloredAsphalt.push({ name: f.name, color: 'asphalt', ring: f.coords });
// Explicitly coloured asphalt: "<color> N" (spielberg) or "colored asphalt N (<color>)" (silverstone).
for (const f of polysNamed(/^(austrian_red|white|navy blue) \d+$/i)) {
  const color = f.name.replace(/\s*\d+$/, '').toLowerCase().replace(/\s+/g, '_');
  survey.surfaces.coloredAsphalt.push({ name: f.name, color, ring: f.coords });
}
for (const f of polysNamed(/^colored asphalt \d+/i)) {
  const color = (f.name.match(/\(([^)]+)\)/) || [])[1]?.trim().toLowerCase().replace(/\s+/g, '_') || 'asphalt';
  survey.surfaces.coloredAsphalt.push({ name: f.name, color, ring: f.coords });
}
for (const f of byName(/^gantry\b/i)) {
  if (f.geom !== 'LineString') continue;
  // Cantilever gantries: side is auto-resolved at render time (support goes on
  // the span end farther from the track). Accept the "cantelope" typo present
  // in existing survey KMLs.
  const oneSided = /one side \(left\)/i.test(f.name) ? 'left'
    : /one side \(right\)/i.test(f.name) ? 'right'
    : /cant(?:ilever|elope|aloupe)/i.test(f.name) ? 'auto' : null;
  const w = (f.name.match(/(\d+(?:\.\d+)?)\s*m wide/i) || [])[1];
  survey.gantries.push({ name: f.name, span: f.coords, oneSided, width: w ? Number(w) : null });
}
// Overpasses / land bridges: a 2-point LineString drawn edge-to-edge across the
// track (like a gantry span). Rendered as a solid branded deck bridging the track
// with grass earth mounds at each abutment. Name may carry sizing hints:
//   "bridge (10m wide)"  -> deck depth along travel; "clearance 6m"; "mound 24m".
for (const f of byName(/^bridge\b|\b(?:overpass|land\s?bridge)\b/i)) {
  if (f.geom !== 'LineString') continue;
  const deckWidth = (f.name.match(/(\d+(?:\.\d+)?)\s*m wide/i) || [])[1];
  const clearance = (f.name.match(/clearance\s*(\d+(?:\.\d+)?)/i) || [])[1];
  const mound = (f.name.match(/mound\s*(\d+(?:\.\d+)?)/i) || [])[1];
  survey.bridges.push({
    name: f.name,
    span: f.coords,
    deckWidth: deckWidth ? Number(deckWidth) : null,
    clearance: clearance ? Number(clearance) : null,
    moundLength: mound ? Number(mound) : null,
  });
}
// Cloud-authored land bridges: nested folders "land bridges" > "bridge N" >
// { road, mound left, mound right } of Point placemarks. The road cloud is the
// crossing centerline; each mound cloud is an earth-bank footprint. Grouped by
// the enclosing "bridge N" folder so multiple bridges stay separate.
{
  const groups = new Map();
  for (const f of features) {
    if (f.geom !== 'Point') continue;
    const bridgeFolder = (f.folderPath || []).find(n => /^bridge\b/i.test(n));
    if (!bridgeFolder) continue;
    if (!groups.has(bridgeFolder)) groups.set(bridgeFolder, { deck: [], mounds: new Map() });
    const g = groups.get(bridgeFolder);
    const imm = f.folder || '';
    const pt = [f.coords[0][0], f.coords[0][1]]; // lon,lat (drop altitude)
    if (/road|deck/i.test(imm)) g.deck.push(pt);
    else if (/mound|bank/i.test(imm)) {
      if (!g.mounds.has(imm)) g.mounds.set(imm, []);
      g.mounds.get(imm).push(pt);
    }
  }
  for (const [name, g] of groups) {
    const mounds = [...g.mounds.entries()].map(([label, ring]) => ({
      side: label.replace(/^mound\s*/i, '').trim() || label, ring,
    }));
    survey.bridges.push({ name, deck: g.deck, mounds });
  }
}
// Surveyed trackside structures (grandstands / buildings / pit garage). Polygon
// footprints; rendered as extruded volumes draped to terrain. Grandstand quads
// that aren't clean rectangles are simplified to an oriented box at render time.
for (const f of features.filter(f => f.geom === 'Polygon')) {
  const kind = /grandstand/i.test(f.name) ? 'grandstand'
    : /\b(?:tent|marquee)\b/i.test(f.name) ? 'tent'
    : /^garage/i.test(f.name) ? 'garage'
    : /^building/i.test(f.name) ? 'building' : null;
  if (kind) survey.structures.push({ name: f.name, kind, ring: f.coords });
}
// Tree lines (e.g. "oak trees N") — polylines seeded as bands of billboard trees.
for (const f of byName(/\btrees?\b/i)) {
  if (f.geom !== 'LineString') continue;
  const variant = (f.name.match(/^([a-z]+)\s+trees?/i) || [])[1]?.toLowerCase() || null;
  survey.trees.push({ name: f.name, variant, line: f.coords });
}
for (const f of byName(/^service road/i)) {
  if (f.geom !== 'LineString') continue;
  // Width may be "(14m)" or "Wm wide" — match the first "<n>m" anywhere in the name.
  const w = (f.name.match(/(\d+(?:\.\d+)?)\s*m\b/i) || [])[1];
  survey.serviceRoads.push({ name: f.name, width: w ? Number(w) : null, centerline: f.coords });
}
// pit
const pitFind = (re) => (features.find(f => re.test(f.name)) || {}).coords || null;
survey.pit = {
  centerline: pitFind(/^pit lane(?: ?center ?line)?$/i),
  commitLine: pitFind(/^pit commit line$/i),
  speedLimitLine: pitFind(/^(?:pit speed limiting line|speed reduction start zone)$/i),
  speedLimitEnd: pitFind(/^(?:pit speed limiting lane end|speed reduction end zone)$/i),
  exitMerge: pitFind(/^pit exit merge (?:line|lane)$/i),
};
// lines
survey.lines = {
  start: pitFind(/^start line$/i),
  finish: pitFind(/^finish line$/i),
  sector1: pitFind(/^sector 1$/i),
  sector2: pitFind(/^sector 2$/i),
};
// elevation pins (every Point in the file carries real elevation)
for (const f of features.filter(f => f.geom === 'Point')) {
  const [lon, lat, elev] = f.coords[0];
  if (Number.isFinite(elev) && elev !== 0) survey.elevationPins.push([lon, lat, elev]);
}

// ---------- projection (must match CircuitLoader.convertGPSToLocal) ----------
const geo = JSON.parse(fs.readFileSync(geojsonPath, 'utf8'));
const trackFeature = geo.features.find(f => f.geometry?.type === 'LineString' && f.properties?.type !== 'pitlane');
const mainCoords = trackFeature.geometry.coordinates;
const trackLength = trackFeature.properties.length;

const R = 6371000, toRad = Math.PI / 180;
const refLon = mainCoords[0][0], refLat = mainCoords[0][1];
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
const centerX = (minX + maxX) / 2, centerZ = (minZ + maxZ) / 2;
let mainRawLen = 0;
for (let i = 0; i < mainRaw.length - 1; i++)
  mainRawLen += Math.hypot(mainRaw[i + 1].x - mainRaw[i].x, mainRaw[i + 1].z - mainRaw[i].z);
const scale = trackLength / mainRawLen;
const gpsToLocal = ([lon, lat]) => {
  const p = rawXZ([lon, lat]);
  return { x: (p.x - centerX) * scale, z: (p.z - centerZ) * scale };
};

// ---------- validation: barrier registration vs centerline ----------
const clLocal = mainCoords.map(gpsToLocal);
function segD(p, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz;
  if (L2 === 0) return Math.hypot(p.x - a.x, p.z - a.z);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / L2));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}
function nearestOnPolyline(p, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i++) best = Math.min(best, segD(p, poly[i], poly[i + 1]));
  return best;
}
const leftLocal = survey.barriers.left.map(gpsToLocal);
const rightLocal = survey.barriers.right.map(gpsToLocal);
let dL = [], dR = [];
for (let i = 0; i < clLocal.length; i++) {
  dL.push(nearestOnPolyline(clLocal[i], leftLocal));
  dR.push(nearestOnPolyline(clLocal[i], rightLocal));
}
const stats = (a) => ({ min: Math.min(...a).toFixed(1), max: Math.max(...a).toFixed(1), mean: (a.reduce((s, v) => s + v, 0) / a.length).toFixed(1) });

console.log(`\n=== Survey import: ${trackId} ===`);
console.log(`KML features parsed: ${features.length}`);
console.log(`Barriers: left ${survey.barriers.left.length}pt, right ${survey.barriers.right.length}pt, pit ${survey.barriers.pit.length}pt`);
console.log(`Surfaces: gravel ${survey.surfaces.gravel.length}, grass ${survey.surfaces.grass.length}, coloredAsphalt ${survey.surfaces.coloredAsphalt.length}`);
console.log(`Gantries: ${survey.gantries.length}  ServiceRoads: ${survey.serviceRoads.length}`);
const sKinds = survey.structures.reduce((a, s) => (a[s.kind] = (a[s.kind] || 0) + 1, a), {});
console.log(`Structures: ${survey.structures.length} (${Object.entries(sKinds).map(([k, v]) => `${k}:${v}`).join(', ')})`);
console.log(`Tree lines: ${survey.trees.length}`);
console.log(`Pit centerline: ${survey.pit.centerline ? survey.pit.centerline.length + 'pt' : 'MISSING'}`);
console.log(`Lines: ${Object.entries(survey.lines).filter(([, v]) => v).map(([k]) => k).join(', ')}`);
console.log(`Elevation pins: ${survey.elevationPins.length}`);
const ev = survey.elevationPins.map(p => p[2]);
console.log(`  elevation range: ${Math.min(...ev).toFixed(0)}-${Math.max(...ev).toFixed(0)} m`);
console.log(`\nCenterline -> barrier clearance (m):`);
console.log(`  left  : ${JSON.stringify(stats(dL))}`);
console.log(`  right : ${JSON.stringify(stats(dR.filter(v => v < 100)))}  (excl. open pit-straight gap)`);

// ---------- pit lane feature (legacy reference-line mode from surveyed centerline) ----------
if (Array.isArray(survey.pit.centerline) && survey.pit.centerline.length >= 2) {
  let pitGps = survey.pit.centerline.slice();
  const localOf = (gps) => pitGps.map(gpsToLocal);
  const cumlen = (loc) => { const c = [0]; for (let i = 1; i < loc.length; i++) c.push(c[i-1] + Math.hypot(loc[i].x-loc[i-1].x, loc[i].z-loc[i-1].z)); return c; };
  const midGps = (line) => line && line.length >= 2 ? [(line[0][0]+line[1][0])/2, (line[0][1]+line[1][1])/2] : null;
  const projectDist = (gps, loc, cum) => {
    if (!gps) return null;
    const p = gpsToLocal(gps); let best = Infinity, bd = 0;
    for (let i = 0; i < loc.length - 1; i++) {
      const a = loc[i], b = loc[i+1], dx = b.x-a.x, dz = b.z-a.z, L2 = dx*dx+dz*dz;
      const t = L2 ? Math.max(0, Math.min(1, ((p.x-a.x)*dx+(p.z-a.z)*dz)/L2)) : 0;
      const cx = a.x+t*dx, cz = a.z+t*dz, d = Math.hypot(p.x-cx, p.z-cz);
      if (d < best) { best = d; bd = cum[i] + t*Math.sqrt(L2); }
    }
    return bd;
  };
  let loc = localOf(); let cum = cumlen(loc); const total = cum[cum.length-1];
  // Orient entry->exit: the commit line marks pit entry, so it should sit near
  // the start. Reverse the centerline if it projects past the midpoint.
  const commitMid = midGps(survey.pit.commitLine);
  if (commitMid && projectDist(commitMid, loc, cum) > total / 2) {
    pitGps.reverse(); loc = localOf(); cum = cumlen(loc);
  }
  // Side relative to driving direction: cross(track tangent, pit - track).
  const pitMid = loc[Math.floor(loc.length/2)];
  let nIdx = 0, nd = Infinity;
  for (let i = 0; i < clLocal.length; i++) { const d = (clLocal[i].x-pitMid.x)**2 + (clLocal[i].z-pitMid.z)**2; if (d < nd) { nd = d; nIdx = i; } }
  const a = clLocal[nIdx], b = clLocal[(nIdx+1) % clLocal.length];
  const cross = (b.x-a.x)*(pitMid.z-a.z) - (b.z-a.z)*(pitMid.x-a.x);
  const side = cross > 0 ? 'left' : 'right';

  const dist = (line) => { const d = projectDist(midGps(line), loc, cum); return d == null ? null : +d.toFixed(1); };
  const props = {
    type: 'pitlane', side, referenceLine: 'center',
    width: 12, boxCount: 18, workingLaneStart: 0.55,
    pitWallGps: survey.barriers.pit,
  };
  const speedStart = dist(survey.pit.speedLimitLine);
  const speedEnd = dist(survey.pit.speedLimitEnd);
  const commit = dist(survey.pit.commitLine);
  const exitMerge = dist(survey.pit.exitMerge);
  if (commit != null) props.entryEndDistance = commit;
  if (speedStart != null) props.pitSpeedStartDistance = speedStart;
  if (speedEnd != null) props.pitSpeedEndDistance = speedEnd;
  if (exitMerge != null) {
    // The exit-merge line marks where the pit rejoins the track. The exit-acceleration
    // zone runs exitStartDistance → totalLength, so if the merge sits at the very end of
    // the pit centerline (the usual case) using it directly would zero that zone and pin
    // cars at 80 km/h to the end. There, begin the exit accel at the speed-limit release.
    const mergeAtEnd = exitMerge >= total - Math.max(10, total * 0.03);
    props.exitStartDistance = (mergeAtEnd && speedEnd != null) ? speedEnd : exitMerge;
  }

  geo.features = geo.features.filter(f => f.properties?.type !== 'pitlane');
  geo.features.push({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: pitGps } });
  console.log(`Pit lane: side=${side} len=${total.toFixed(0)}m entry=${commit} speed=[${speedStart},${speedEnd}] exit=${exitMerge}`);
}

// ---------- service roads as authoredSurfaceCenterline features ----------
// Same mechanism as Barcelona's service roads: flat service_asphalt strips with
// lane markings, rendered by createAuthoredSurfaceAreas (not 3D roadway decks).
geo.features = geo.features.filter(f => !(f.properties?.type === 'authoredSurfaceCenterline' && /service/i.test(f.properties?.name || '')));
for (const r of survey.serviceRoads || []) {
  if (!Array.isArray(r.centerline) || r.centerline.length < 2) continue;
  geo.features.push({
    type: 'Feature',
    properties: {
      type: 'authoredSurfaceCenterline',
      name: r.name.replace(/\s*\(centerline\)\s*/i, ' ').replace(/\s+/g, '_').toLowerCase(),
      surface: 'service_asphalt',
      widthMeters: r.width || 6,
      smoothIterations: 2,
      capSegments: 1,
      source: 'surveyed service road',
    },
    geometry: { type: 'LineString', coordinates: r.centerline },
  });
}
console.log(`Service roads: ${(survey.serviceRoads || []).length} authoredSurfaceCenterline features`);

// ---------- track width references (edge-to-edge cross-sections) ----------
// Each is a LineString spanning the track at a point; the loader projects its two
// endpoints onto the centerline to get the local left/right edge offsets, giving
// variable + asymmetric track width on sections where the uniform width is wrong.
geo.features = geo.features.filter(f => f.properties?.type !== 'trackWidthReference');
let widthRefCount = 0;
// Accept both explicitly named "width ref N" placemarks and any (typically
// unnamed) LineString inside a "track width references" folder.
const widthRefFeatures = [
  ...byName(/^width ref\b/i),
  ...features.filter(f => /track width reference/i.test(f.folder || '') && !/^width ref\b/i.test(f.name)),
];
for (const f of widthRefFeatures) {
  if (f.geom !== 'LineString' || f.coords.length < 2) continue;
  geo.features.push({
    type: 'Feature',
    properties: { type: 'trackWidthReference', name: f.name },
    geometry: { type: 'LineString', coordinates: f.coords.map(c => [c[0], c[1], 0]) },
  });
  widthRefCount++;
}
console.log(`Track width references: ${widthRefCount}`);

// ---------- write sidecar + geojson pointer ----------
fs.writeFileSync(surveyPath, JSON.stringify(survey, null, 1) + '\n');
console.log(`\nWrote ${path.relative(ROOT, surveyPath)}`);

trackFeature.properties.trackWidth = TRACK_WIDTH;
trackFeature.properties.survey = `${trackId}.survey.json`;
// Silverstone's authored centerline elevation is spotty — trust the GE reference
// pins (heightmap) instead, conforming the centerline to them at load (track.js).
if (trackId === 'silverstone') trackFeature.properties.trustPinElevation = true;
fs.writeFileSync(geojsonPath, JSON.stringify(geo) + '\n');
console.log(`Updated ${path.relative(ROOT, geojsonPath)} (trackWidth=${TRACK_WIDTH}, survey pointer, pit lane)`);
