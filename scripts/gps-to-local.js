#!/usr/bin/env node
// Convert GPS coordinates (lon, lat) to simulator-local (x, z) for a given circuit.
// Uses the same projection as circuit-loader.js: equirectangular → center → scale.
//
// Usage:
//   node scripts/gps-to-local.js montreal "45°30'00.40\"N 73°31'21.75\"W"
//   node scripts/gps-to-local.js montreal -73.522708,45.500111
//   node scripts/gps-to-local.js montreal              # interactive: paste coords, blank line to quit

import fs from 'fs';

const trackId = process.argv[2];
if (!trackId) {
  console.error('Usage: node scripts/gps-to-local.js <trackId> [coord ...]');
  process.exit(1);
}

const geo = JSON.parse(fs.readFileSync(`circuits/${trackId}.geojson`, 'utf8'));
const trackFeature = geo.features.find(f => f.geometry?.type === 'LineString' && !f.properties?.type);
if (!trackFeature) { console.error('No track feature found'); process.exit(1); }

const coords = trackFeature.geometry.coordinates;
const targetLength = trackFeature.properties.length;
const refLon = coords[0][0];
const refLat = coords[0][1];

const R = 6371000;
const toRad = Math.PI / 180;

function gpsToRaw(lon, lat) {
  return {
    x: R * (lon - refLon) * toRad * Math.cos(refLat * toRad),
    z: R * (lat - refLat) * toRad,
  };
}

// Compute bounding box and scale from the main track
const rawPoints = coords.map(([lon, lat]) => gpsToRaw(lon, lat));
let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
for (const p of rawPoints) {
  minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
  minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
}
const centerX = (minX + maxX) / 2;
const centerZ = (minZ + maxZ) / 2;

let currentLength = 0;
for (let i = 0; i < rawPoints.length - 1; i++) {
  const dx = rawPoints[i + 1].x - rawPoints[i].x;
  const dz = rawPoints[i + 1].z - rawPoints[i].z;
  currentLength += Math.sqrt(dx * dx + dz * dz);
}
const scale = targetLength / currentLength;

function convert(lon, lat) {
  const raw = gpsToRaw(lon, lat);
  return {
    x: (raw.x - centerX) * scale,
    z: (raw.z - centerZ) * scale,
  };
}

// Parse DMS like 45°30'00.40"N or decimal like -73.522708
function parseDMS(s) {
  s = s.trim();
  // Try decimal first
  if (/^-?\d+\.\d+$/.test(s)) return parseFloat(s);
  // DMS: 45°30'00.40"N
  const m = s.match(/(\d+)[°](\d+)[''′](\d+(?:\.\d+)?)[""″]?\s*([NSEW])?/i);
  if (!m) return null;
  let val = parseInt(m[1]) + parseInt(m[2]) / 60 + parseFloat(m[3]) / 3600;
  if (m[4] && /[SW]/i.test(m[4])) val = -val;
  return val;
}

function parseCoordString(input) {
  input = input.trim();
  // Format: lon,lat (decimal)
  if (/^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(input)) {
    const [lon, lat] = input.split(',').map(Number);
    return { lon, lat };
  }
  // Format: lat,lon (decimal) — detect by checking which could be longitude
  if (/^-?\d+\.\d+\s*,\s*-?\d+\.\d+$/.test(input)) {
    const [a, b] = input.split(',').map(Number);
    if (Math.abs(a) <= 90 && Math.abs(b) > 90) return { lon: b, lat: a };
    return { lon: a, lat: b };
  }
  // DMS format: "45°30'00.40"N 73°31'21.75"W" or similar
  const parts = input.match(/\d+[°]\d+[''′]\d+(?:\.\d+)?[""″]?\s*[NSEW]/gi);
  if (parts && parts.length === 2) {
    const v0 = parseDMS(parts[0]);
    const v1 = parseDMS(parts[1]);
    if (v0 === null || v1 === null) return null;
    // Figure out which is lat vs lon based on hemisphere letter
    const isLat0 = /[NS]/i.test(parts[0]);
    return isLat0 ? { lat: v0, lon: v1 } : { lat: v1, lon: v0 };
  }
  // Try two decimal numbers separated by space
  const nums = input.split(/[\s,]+/).map(s => parseDMS(s)).filter(n => n !== null);
  if (nums.length === 2) {
    // Assume lat, lon if first is small
    if (Math.abs(nums[0]) <= 90 && Math.abs(nums[1]) > 90) return { lat: nums[0], lon: nums[1] };
    return { lon: nums[0], lat: nums[1] };
  }
  return null;
}

function printResult(label, lon, lat) {
  const local = convert(lon, lat);
  console.log(`${label}`);
  console.log(`  GPS:   lon=${lon.toFixed(6)}, lat=${lat.toFixed(6)}`);
  console.log(`  Local: x=${local.x.toFixed(2)}, z=${local.z.toFixed(2)}`);
  console.log(`  JSON:  { "x": ${local.x.toFixed(2)}, "z": ${local.z.toFixed(2)} }`);
}

// Print track reference info
console.log(`\n=== ${trackId} coordinate converter ===`);
console.log(`Track length: ${targetLength}m, scale: ${scale.toFixed(4)}`);
console.log(`Reference GPS: lon=${refLon}, lat=${refLat}`);
const startLocal = convert(refLon, refLat);
console.log(`First GeoJSON point → local: x=${startLocal.x.toFixed(2)}, z=${startLocal.z.toFixed(2)}`);
console.log('');

// Process CLI args
const args = process.argv.slice(3);
if (args.length > 0) {
  const input = args.join(' ');
  const parsed = parseCoordString(input);
  if (parsed) {
    printResult('Input', parsed.lon, parsed.lat);
  } else {
    console.error(`Could not parse: "${input}"`);
    process.exit(1);
  }
} else {
  // Interactive mode
  console.log('Paste GPS coordinates (blank line to quit):');
  console.log('  Formats: "45°30\'00.40"N 73°31\'21.75"W"  or  "-73.522708,45.500111"');
  console.log('');

  const readline = await import('readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let count = 0;
  for await (const line of rl) {
    if (!line.trim()) break;
    const parsed = parseCoordString(line);
    if (parsed) {
      count++;
      printResult(`Point ${count}`, parsed.lon, parsed.lat);
    } else {
      console.log(`  Could not parse: "${line}"`);
    }
  }
}
