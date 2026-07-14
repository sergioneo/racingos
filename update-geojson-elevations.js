/**
 * update-geojson-elevations.js <trackId>
 *
 * Re-fetches GPS elevations for every centerline point in a circuit GeoJSON
 * from the Open-Elevation API (SRTM 30 m) and writes them back in place.
 * A backup of the original file is saved as circuits/{trackId}.geojson.bak
 *
 * Usage:
 *   node update-geojson-elevations.js barcelona
 */

import fs from 'fs';

const trackId = process.argv[2];
if (!trackId) { console.error('Usage: node update-geojson-elevations.js <trackId>'); process.exit(1); }

const path = `circuits/${trackId}.geojson`;
if (!fs.existsSync(path)) { console.error(`Not found: ${path}`); process.exit(1); }

const geo    = JSON.parse(fs.readFileSync(path, 'utf8'));
const coords = geo.features[0].geometry.coordinates;
console.log(`${trackId}: ${coords.length} points, current elevation range: `
  + `${Math.min(...coords.map(c => c[2] ?? 0)).toFixed(1)} – `
  + `${Math.max(...coords.map(c => c[2] ?? 0)).toFixed(1)} m`);

// ── Fetch from Open-Elevation in batches of 100 ───────────────────────────────
async function fetchBatch(locs) {
  const body = JSON.stringify({
    locations: locs.map(([lon, lat]) => ({ latitude: lat, longitude: lon })),
  });
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch('https://api.open-elevation.com/api/v1/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      return json.results.map(r => r.elevation);
    } catch (err) {
      if (attempt === 3) throw err;
      console.warn(`  Retry ${attempt}/3: ${err.message}`);
      await new Promise(r => setTimeout(r, 1000 * attempt));
    }
  }
}

const BATCH = 100;
const newElevs = new Array(coords.length);

for (let i = 0; i < coords.length; i += BATCH) {
  const slice = coords.slice(i, i + BATCH);
  const batchNum = Math.floor(i / BATCH) + 1;
  const batchTotal = Math.ceil(coords.length / BATCH);
  console.log(`Fetching batch ${batchNum}/${batchTotal} (${slice.length} points)…`);
  const elevs = await fetchBatch(slice);
  for (let j = 0; j < elevs.length; j++) newElevs[i + j] = elevs[j];
}

// ── Show diff ─────────────────────────────────────────────────────────────────
let maxDiff = 0, totalDiff = 0;
for (let i = 0; i < coords.length; i++) {
  const old = coords[i][2] ?? 0;
  const diff = Math.abs(newElevs[i] - old);
  if (diff > maxDiff) maxDiff = diff;
  totalDiff += diff;
}
console.log(`\nDiff — avg: ${(totalDiff / coords.length).toFixed(1)} m  max: ${maxDiff.toFixed(1)} m`);
console.log(`New range: ${Math.min(...newElevs).toFixed(1)} – ${Math.max(...newElevs).toFixed(1)} m`);

// ── Backup + write ────────────────────────────────────────────────────────────
fs.copyFileSync(path, `${path}.bak`);
console.log(`\nBackup saved to ${path}.bak`);

for (let i = 0; i < coords.length; i++) {
  coords[i] = [coords[i][0], coords[i][1], newElevs[i]];
}

fs.writeFileSync(path, JSON.stringify(geo, null, 2));
console.log(`Written ${path}`);
console.log('\nNext step: regenerate the terrain file:');
console.log(`  node generate-terrain.js ${trackId}`);
