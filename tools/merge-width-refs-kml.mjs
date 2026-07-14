// Merge track-width-reference lines from a standalone KML export into a circuit
// geojson, without re-running the full survey import.
//
//   node tools/merge-width-refs-kml.mjs <trackId> <kmlPath> [--replace]
//
// Takes every 2+ point LineString in the KML (typically an exported
// "track width references" folder of unnamed Google Earth paths) and appends it
// as a `trackWidthReference` feature. --replace drops the existing references
// first; the default merge skips new refs whose midpoint lies within 5 m of an
// existing one (the existing ref wins). Note a later FULL re-import
// (tools/import-track-kml.mjs) rebuilds all width refs from the master KML, so
// folder-exported refs merged here should also live in the master KML.

import fs from 'fs';
import path from 'path';

const args = process.argv.slice(2).filter(a => a !== '--replace');
const replace = process.argv.includes('--replace');
const [trackId, kmlPathArg] = args;
if (!trackId || !kmlPathArg) {
  console.error('Usage: node tools/merge-width-refs-kml.mjs <trackId> <kmlPath> [--replace]');
  process.exit(1);
}
const ROOT = path.dirname(new URL(import.meta.url).pathname) + '/..';
const geojsonPath = path.join(ROOT, 'circuits', `${trackId}.geojson`);
const kmlPath = path.resolve(kmlPathArg.replace(/^~/, process.env.HOME));

const text = fs.readFileSync(kmlPath, 'utf8').replace(/<\?earth[\s\S]*$/i, '');
const lines = [];
const re = /<Placemark[^>]*>([\s\S]*?)<\/Placemark>/g;
let m;
while ((m = re.exec(text)) !== null) {
  if (!m[1].includes('<LineString>')) continue;
  const coordsRaw = (m[1].match(/<coordinates>([\s\S]*?)<\/coordinates>/) || [])[1];
  if (!coordsRaw) continue;
  const coords = coordsRaw.trim().split(/\s+/).map(t => t.split(',').map(Number).slice(0, 2));
  if (coords.length >= 2) lines.push(coords);
}
if (!lines.length) { console.error('No LineStrings found in KML'); process.exit(1); }

const geo = JSON.parse(fs.readFileSync(geojsonPath, 'utf8'));
if (replace) geo.features = geo.features.filter(f => f.properties?.type !== 'trackWidthReference');
const existing = geo.features.filter(f => f.properties?.type === 'trackWidthReference');

// ~5 m dedupe against existing ref midpoints (degrees; lat 52: 1e-4 lat ~ 11 m)
const M_PER_DEG_LAT = 111320;
const mid = (cs) => [(cs[0][0] + cs[cs.length - 1][0]) / 2, (cs[0][1] + cs[cs.length - 1][1]) / 2];
const midsExisting = existing.map(f => mid(f.geometry.coordinates));
const closeToExisting = ([lon, lat]) => midsExisting.some(([elon, elat]) => {
  const dx = (lon - elon) * M_PER_DEG_LAT * Math.cos(lat * Math.PI / 180);
  const dz = (lat - elat) * M_PER_DEG_LAT;
  return Math.hypot(dx, dz) < 5;
});

let added = 0, skipped = 0;
let n = existing.length;
for (const coords of lines) {
  if (closeToExisting(mid(coords))) { skipped++; continue; }
  geo.features.push({
    type: 'Feature',
    properties: { type: 'trackWidthReference', name: `width ref ${++n}` },
    geometry: { type: 'LineString', coordinates: coords.map(c => [c[0], c[1], 0]) },
  });
  added++;
}
fs.writeFileSync(geojsonPath, JSON.stringify(geo, null, 1) + '\n');
console.log(`${path.relative(ROOT, geojsonPath)}: ${added} width refs added, ${skipped} skipped (near existing), ${existing.length} kept -> ${existing.length + added} total`);
