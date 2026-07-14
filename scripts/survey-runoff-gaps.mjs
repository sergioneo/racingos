// Survey gaps between surveyed runoff polygons and the (variable-width) track edge.
//
//   node scripts/survey-runoff-gaps.mjs [trackId] [lat] [lon]
//
// Builds the REAL Track class headlessly (same shim as repro-wall-elevation.mjs), takes
// the rendered variable-width edges (track.leftPoints/rightPoints), and measures each
// surveyed surface polygon's closest approach to the track edge:
//   OVERLAP  — polygon crosses onto the track surface
//   TOUCH    — within 0.20 m of the edge (considered flush)
//   NEAR-GAP — 0.20..3.0 m sliver between runoff and track (the precision bugs)
//   FAR      — >3 m (intentionally detached, e.g. gravel behind a grass strip)
// Optional lat/lon (decimal degrees) prints the world position of a reference GPS
// point so a reported gap can be matched to a spot picked in Google Earth.

import fs from 'fs';

// ---- canvas / DOM shim (from scripts/repro-wall-elevation.mjs) ----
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

const trackId = process.argv[2] || 'silverstone';
const refLat = process.argv[3] ? Number(process.argv[3]) : null;
const refLon = process.argv[4] ? Number(process.argv[4]) : null;

const { Track } = await import('../track.js');
const scene = { add() {}, remove() {}, traverse() {}, getObjectByName() { return null; }, children: [] };
const track = new Track(scene, { file: `./circuits/${trackId}.geojson`, id: trackId, trackType: 'permanent', envZones: [] });
await track.ready;

// Named surveyed polygons: Track.surveyedSurfaces drops names, so reload the circuit
// (same loader instance/config) and read surveyLocal directly.
const circuit = await track.circuitLoader.loadCircuit(`./circuits/${trackId}.geojson`);
const sv = circuit.properties?.surveyLocal?.surfaces;
if (!sv) { console.log('No surveyLocal.surfaces — not a surveyed track?'); process.exit(1); }
const surfaces = [
  ...(sv.coloredAsphalt || []).map(s => ({ ...s, kind: 'asphalt' })),
  ...(sv.gravel || []).map(s => ({ ...s, kind: 'gravel' })),
  ...(sv.grass || []).map(s => ({ ...s, kind: 'grass' })),
];

// Track edges in WORLD space (track-space z is negated in world, see repro script).
const P = track.points, L = track.leftPoints, R = track.rightPoints;
const toWorld = (p) => ({ x: p.x, z: -p.z });
const edges = { left: L.map(toWorld), right: R.map(toWorld) };
const centerW = P.map(toWorld);

// Cumulative centerline distance for human-readable "s = ..." reporting.
const cum = [0];
for (let i = 1; i < centerW.length; i++)
  cum[i] = cum[i - 1] + Math.hypot(centerW[i].x - centerW[i - 1].x, centerW[i].z - centerW[i - 1].z);

const distPtSeg = (p, a, b) => {
  const abx = b.x - a.x, abz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / ((abx * abx + abz * abz) || 1)));
  const qx = a.x + abx * t, qz = a.z + abz * t;
  return { d: Math.hypot(p.x - qx, p.z - qz), qx, qz };
};

// Min distance polygon-boundary <-> edge polyline: check polygon verts vs edge segs
// and edge verts vs polygon segs (adequate for dense survey polylines).
function polyToEdge(polygon, edge) {
  let best = { d: Infinity };
  for (const p of polygon) {
    for (let i = 0; i < edge.length - 1; i++) {
      const r = distPtSeg(p, edge[i], edge[i + 1]);
      if (r.d < best.d) best = { d: r.d, x: r.qx, z: r.qz, px: p.x, pz: p.z, ei: i };
    }
  }
  for (let j = 0; j < edge.length; j++) {
    const e = edge[j];
    for (let i = 0; i < polygon.length; i++) {
      const r = distPtSeg(e, polygon[i], polygon[(i + 1) % polygon.length]);
      if (r.d < best.d) best = { d: r.d, x: e.x, z: e.z, px: r.qx, pz: r.qz, ei: j };
    }
  }
  return best;
}

// Overlap: any polygon vertex strictly inside the track corridor (signed lateral
// offset from the nearest centerline segment smaller than that side's half-width).
function insideCorridor(p) {
  let bi = 0, bd = Infinity;
  for (let i = 0; i < centerW.length; i++) {
    const d = (centerW[i].x - p.x) ** 2 + (centerW[i].z - p.z) ** 2;
    if (d < bd) { bd = d; bi = i; }
  }
  const a = centerW[bi], b = centerW[(bi + 1) % centerW.length];
  const tx = b.x - a.x, tz = b.z - a.z, tl = Math.hypot(tx, tz) || 1;
  const nx = -tz / tl, nz = tx / tl;
  const off = (p.x - a.x) * nx + (p.z - a.z) * nz;
  const halfL = Math.hypot(edges.left[bi].x - a.x, edges.left[bi].z - a.z);
  const halfR = Math.hypot(edges.right[bi].x - a.x, edges.right[bi].z - a.z);
  const half = off >= 0 ? halfL : halfR;
  return { inside: Math.abs(off) < half - 0.05, margin: half - Math.abs(off), bi };
}

const TOUCH = 0.20, NEAR = 3.0;
const rows = [];
for (const s of surfaces) {
  const bL = polyToEdge(s.points, edges.left);
  const bR = polyToEdge(s.points, edges.right);
  const best = bL.d <= bR.d ? { ...bL, side: 'left' } : { ...bR, side: 'right' };
  let overlapDepth = 0;
  for (const p of s.points) {
    const c = insideCorridor(p);
    if (c.inside) overlapDepth = Math.max(overlapDepth, c.margin);
  }
  const sAt = cum[Math.min(best.ei, cum.length - 1)];
  const cls = overlapDepth > 0 ? 'OVERLAP' : best.d <= TOUCH ? 'TOUCH' : best.d <= NEAR ? 'NEAR-GAP' : 'FAR';
  rows.push({ name: s.name, kind: s.kind, cls, gap: best.d, overlapDepth, side: best.side, s: sAt, x: best.px, z: best.pz });
}

const order = { OVERLAP: 0, 'NEAR-GAP': 1, TOUCH: 2, FAR: 3 };
rows.sort((a, b) => order[a.cls] - order[b.cls] || a.gap - b.gap);
console.log(`\n=== ${trackId}: surveyed runoff vs track edge (${surfaces.length} polygons) ===`);
console.log('class     gap(m)  over(m) side   s(m)    world(x,z)             surface');
for (const r of rows) {
  console.log(
    `${r.cls.padEnd(9)} ${r.gap.toFixed(2).padStart(6)}  ${r.overlapDepth.toFixed(2).padStart(6)} ${r.side.padEnd(5)} ${r.s.toFixed(0).padStart(6)}  (${r.x.toFixed(1)}, ${r.z.toFixed(1)})`.padEnd(78)
    + ` ${r.kind}: ${r.name}`);
}

// Optional GPS reference point → world, to match a gap to a Google Earth pick.
if (refLat != null && refLon != null) {
  const geo = JSON.parse(fs.readFileSync(`circuits/${trackId}.geojson`));
  const main = geo.features[0];
  const coords = main.geometry.coordinates;
  const loc = track.circuitLoader.convertGPSToLocal(
    [[refLon, refLat, coords[0][2] || 0]], null, coords[0], main.properties.length, coords);
  const w = { x: loc[0].x, z: -loc[0].z };
  let bi = 0, bd = Infinity;
  for (let i = 0; i < centerW.length; i++) {
    const d = (centerW[i].x - w.x) ** 2 + (centerW[i].z - w.z) ** 2;
    if (d < bd) { bd = d; bi = i; }
  }
  console.log(`\nGPS ref (${refLat}, ${refLon}) -> world (${w.x.toFixed(1)}, ${w.z.toFixed(1)}), `
    + `s=${cum[bi].toFixed(0)} m, ${Math.sqrt(bd).toFixed(1)} m from centerline`);
}
