// Import authored kerbs from a Google Earth KML "kerbs" folder into a circuit's
// geojson as authoredKerb LineString features.
//
//   node scripts/import-kerbs-kml.mjs <trackId> <kmlPath>
//   node scripts/import-kerbs-kml.mjs miami circuits/miami-kerbs.kml
//
// Each Placemark name's first word is the kerb type (flat | sausage | standard |
// aggressive | exit). Only the endpoints + type matter downstream — the kerb path
// is re-derived to follow the real track edge at build time, so internal vertices
// are kept only as a side-inference hint. Features are written GPS so the loader
// projects them with the SAME transform as the centerline.
//
// Re-running replaces any existing authoredKerb features (idempotent).

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const [trackId, kmlArg] = process.argv.slice(2);
if (!trackId || !kmlArg) {
  console.error('Usage: node scripts/import-kerbs-kml.mjs <trackId> <kmlPath>');
  process.exit(1);
}
const geojsonPath = path.join(ROOT, 'circuits', `${trackId}.geojson`);
const kmlPath = path.resolve(kmlArg.replace(/^~/, process.env.HOME));

const KERB_TYPES = new Set(['flat', 'sausage', 'standard', 'aggressive', 'exit']);

// Folder-aware scan: a placemark inside a folder whose name matches /pit/ is
// tagged lane:'pit' (projected onto the pit-lane path at build time); everything
// else is lane:'track'. Assumes non-nested folders (Google Earth's default).
function parseKmlKerbs(text) {
  const out = [];
  const tokenRe = /<Folder\b[^>]*>|<\/Folder>|<name>([\s\S]*?)<\/name>|<Placemark[^>]*>([\s\S]*?)<\/Placemark>/g;
  let currentFolder = null;
  let expectFolderName = false;
  let m;
  while ((m = tokenRe.exec(text)) !== null) {
    const tok = m[0];
    if (tok.startsWith('<Folder')) { expectFolderName = true; continue; }
    if (tok.startsWith('</Folder')) { currentFolder = null; continue; }
    if (m[1] !== undefined) {                 // a bare <name> (folder label)
      if (expectFolderName) { currentFolder = m[1].trim(); expectFolderName = false; }
      continue;
    }
    const block = m[2];                       // a <Placemark> block
    if (!block.includes('<LineString>')) continue;
    // Only placemarks inside a "kerbs" folder are kerbs — a full-track KML also
    // carries barriers, gantries, and boundary lines as LineStrings.
    if (!/kerb/i.test(currentFolder || '')) continue;
    const name = ((block.match(/<name>([\s\S]*?)<\/name>/) || [])[1] || '').trim();
    // Kerb type = the first recognised type word anywhere in the name
    // ("flat 1"/"sausage 3" → first word; "T1 left flat" → trailing word).
    // Silverstone names many kerbs with no type word at all → default flat.
    const words = name.split(/\s+/);
    const kerbType = words.map(w => w.toLowerCase()).find(w => KERB_TYPES.has(w)) || 'flat';
    // Pit lane if the enclosing folder OR the placemark name mentions "pit".
    const lane = (/pit/i.test(currentFolder || '') || /\bpit\b/i.test(name)) ? 'pit' : 'track';
    const raw = (block.match(/<coordinates>([\s\S]*?)<\/coordinates>/) || [])[1] || '';
    const coords = raw.trim().split(/\s+/).map(t => t.split(',').map(Number).slice(0, 2))
      .filter(c => c.length === 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]));
    if (coords.length < 2) continue;
    out.push({ name, kerbType, lane, coords });
  }
  return out;
}

const kerbs = parseKmlKerbs(fs.readFileSync(kmlPath, 'utf8'));
if (kerbs.length === 0) { console.error('No kerb LineStrings found in KML.'); process.exit(1); }

const geojson = JSON.parse(fs.readFileSync(geojsonPath, 'utf8'));
geojson.features = geojson.features.filter(f => f.properties?.type !== 'authoredKerb');
for (const k of kerbs) {
  geojson.features.push({
    type: 'Feature',
    properties: { type: 'authoredKerb', kerbType: k.kerbType, lane: k.lane, name: k.name },
    geometry: { type: 'LineString', coordinates: k.coords.map(c => [c[0], c[1], 0]) },
  });
}
fs.writeFileSync(geojsonPath, JSON.stringify(geojson, null, 1) + '\n');

const counts = kerbs.reduce((a, k) => {
  const key = `${k.lane}/${k.kerbType}`;
  a[key] = (a[key] || 0) + 1; return a;
}, {});
console.log(`Imported ${kerbs.length} kerbs into ${path.relative(ROOT, geojsonPath)}:`,
  Object.entries(counts).map(([t, n]) => `${n} ${t}`).join(', '));
