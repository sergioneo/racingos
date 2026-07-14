// Per-centerline-index gap profile between ONE surveyed surface polygon and the track
// edge, with trackWidthReference anchor positions marked — to see WHERE a runoff
// stops being flush and whether that correlates with width-ref anchor spacing.
//
//   node scripts/profile-surface-gap.mjs <trackId> <surfaceName> [side] [lat lon]...
//
import fs from 'fs';

const fakeCtx = new Proxy({}, {
  get: (_t, prop) => {
    if (prop === 'createImageData' || prop === 'getImageData')
      return (w, h) => ({ width: w || 1, height: h || 1, data: new Uint8ClampedArray((w || 1) * (h || 1) * 4) });
    if (prop === 'createLinearGradient' || prop === 'createRadialGradient' || prop === 'createPattern')
      return () => ({ addColorStop() {} });
    if (prop === 'canvas') return { width: 0, height: 0 };
    return () => {};
  },
});
const makeCanvas = () => ({ width: 0, height: 0, style: {}, getContext: () => fakeCtx, addEventListener() {}, toDataURL: () => '' });
globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, setAttribute() {}, style: {} }),
  createElement: (tag) => (tag === 'canvas' ? makeCanvas() : { getContext: () => fakeCtx, style: {}, addEventListener() {} }),
};
globalThis.window = globalThis;
globalThis.Image = class { set src(_) {} };
globalThis.fetch = async (url) => {
  let p = String(url).replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '').replace(/^\.?\//, '').replace(/^\//, '');
  if (!fs.existsSync(p)) return { ok: false, status: 404, json: async () => { throw new Error('404 ' + p); }, text: async () => '' };
  const d = fs.readFileSync(p);
  return { ok: true, status: 200, json: async () => JSON.parse(d.toString()), text: async () => d.toString(), arrayBuffer: async () => d.buffer };
};

const [trackId, surfName, sideArg, ...gpsArgs] = process.argv.slice(2);
const side = sideArg === 'right' ? 'right' : 'left';

const { Track } = await import('../track.js');
const scene = { add() {}, remove() {}, traverse() {}, getObjectByName() { return null; }, children: [] };
const track = new Track(scene, { file: `./circuits/${trackId}.geojson`, id: trackId, trackType: 'permanent', envZones: [] });
await track.ready;
const circuit = await track.circuitLoader.loadCircuit(`./circuits/${trackId}.geojson`);

const sv = circuit.properties.surveyLocal.surfaces;
const all = [...(sv.coloredAsphalt || []), ...(sv.gravel || []), ...(sv.grass || [])];
const surf = all.find(s => s.name === surfName);
if (!surf) { console.log('surface not found:', surfName, '\navailable:', all.map(s => s.name).join(', ')); process.exit(1); }
const poly = surf.points; // world space

const toWorld = (p) => ({ x: p.x, z: -p.z });
const P = track.points.map(toWorld);
const E = (side === 'left' ? track.leftPoints : track.rightPoints).map(toWorld);
const n = P.length;
const cum = [0];
for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].z - P[i - 1].z);

const distPtSeg = (p, a, b) => {
  const abx = b.x - a.x, abz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / ((abx * abx + abz * abz) || 1)));
  return Math.hypot(p.x - (a.x + abx * t), p.z - (a.z + abz * t));
};
const distToPoly = (p) => {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, distPtSeg(p, poly[i], poly[(i + 1) % poly.length]));
  return d;
};
const nearestIdx = (p) => {
  let bi = 0, bd = Infinity;
  for (let i = 0; i < n; i++) { const d = (P[i].x - p.x) ** 2 + (P[i].z - p.z) ** 2; if (d < bd) { bd = d; bi = i; } }
  return bi;
};

// s-extent of the polygon (indices whose edge point is within 25 m of the polygon)
const active = [];
for (let i = 0; i < n; i++) if (distToPoly(E[i]) < 25) active.push(i);
if (!active.length) { console.log('polygon nowhere near this side/edge'); process.exit(1); }

// Width-ref anchors: project each reference midpoint to s (same as buildWidthProfile)
const refs = circuit.properties.widthReferencesLocal || [];
const anchors = refs.map(r => {
  const mid = toWorld({ x: (r.a.x + r.b.x) / 2, z: (r.a.z + r.b.z) / 2 });
  const i = nearestIdx(mid);
  return { s: cum[i], i };
}).sort((a, b) => a.s - b.s);

// GPS reference points → s markers
const gps = [];
for (let k = 0; k + 1 < gpsArgs.length; k += 2) {
  const lat = Number(gpsArgs[k]), lon = Number(gpsArgs[k + 1]);
  const coords = JSON.parse(fs.readFileSync(`circuits/${trackId}.geojson`)).features[0];
  const loc = track.circuitLoader.convertGPSToLocal(
    [[lon, lat, coords.geometry.coordinates[0][2] || 0]], null,
    coords.geometry.coordinates[0], coords.properties.length, coords.geometry.coordinates);
  const w = { x: loc[0].x, z: -loc[0].z };
  gps.push({ lat, lon, i: nearestIdx(w) });
}

console.log(`\n=== ${surfName} vs ${side} edge — gap profile (driving direction) ===`);
console.log('     s(m)  gap(m)  halfW(m)  bar (each ▪ = 0.1 m gap)');
const lh = (i) => Math.hypot(E[i].x - P[i].x, E[i].z - P[i].z);
let prevAnchor = -1;
for (const i of active) {
  const g = distToPoly(E[i]);
  const marks = [];
  for (const a of anchors) if (Math.abs(a.i - i) === 0) marks.push('◀ WIDTH-REF');
  for (const g2 of gps) if (g2.i === i) marks.push(`◀ GPS ${g2.lat},${g2.lon}`);
  const bar = '▪'.repeat(Math.min(60, Math.round(g * 10)));
  console.log(`  ${cum[i].toFixed(0).padStart(6)}  ${g.toFixed(2).padStart(6)}  ${lh(i).toFixed(2).padStart(7)}   ${bar}${marks.length ? '  ' + marks.join(' ') : ''}`);
}
console.log(`\nwidth-ref anchors overall: ${anchors.length}; in this window: ${anchors.filter(a => a.i >= active[0] && a.i <= active[active.length - 1]).length}`);
