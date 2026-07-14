// Faithful repro of the wall-vs-ground elevation issue.
//
//   node scripts/repro-wall-elevation.mjs [trackId]
//
// Constructs the REAL Track class (track.js) under a DOM/canvas/fetch shim — so the
// actual conform, barrier re-drape, worldCenterline, and getElevationAt all run — then
// compares each stored re-draped barrier point's elevation against the SAME getElevationAt
// the world-ground/car use. This is the ground truth my hand-replications were missing.

import fs from 'fs';

// ---- canvas / DOM shim (from scripts/dump-barriers.mjs) ----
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

// ---- fetch shim -> filesystem ----
globalThis.fetch = async (url) => {
  let p = String(url).replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '').replace(/^\.?\//, '').replace(/^\//, '');
  if (!fs.existsSync(p)) return { ok: false, status: 404, json: async () => { throw new Error('404 ' + p); }, text: async () => '' };
  const d = fs.readFileSync(p);
  return { ok: true, status: 200, json: async () => JSON.parse(d.toString()), text: async () => d.toString(), arrayBuffer: async () => d.buffer };
};

const trackId = process.argv[2] || 'silverstone';
const { Track } = await import('../track.js');
const scene = { add() {}, remove() {}, traverse() {}, getObjectByName() { return null; }, children: [] };
const track = new Track(scene, { file: `./circuits/${trackId}.geojson`, id: trackId, trackType: 'permanent', envZones: [] });
await track.ready;

// ---- read the ACTUAL rendered wall mesh vertices ----
const tg = track.trackGroup || track.mesh;
const allMeshes = [];
tg?.traverse?.(o => { if (o.geometry?.attributes?.position && o.type === 'Mesh') allMeshes.push(o); });
console.log(`\nmeshes in TRACK_GROUP: ${allMeshes.length}`);
// sample column: report vertex Y range of EVERY mesh near a spot, vs getElevationAt
const hmAt = (x, z) => track.terrainHeightmap ? track.terrainHeightmap.getAt(x, z) : NaN;
const probe = (px, pz, R = 5) => {
  const ge = track.getElevationAt(px, pz);
  console.log(`\n--- probe (${px}, ${pz})  getElevationAt=${ge.y.toFixed(2)} dist2track=${ge.distance?.toFixed(0)}  hm.getAt=${hmAt(px, pz).toFixed(2)}  (ground off-track = hm-0.15 = ${(hmAt(px, pz) - 0.15).toFixed(2)}) ---`);
  const rows = [];
  for (const m of allMeshes) {
    const pos = m.geometry.attributes.position;
    let minY = Infinity, maxY = -Infinity, n = 0;
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
      if (Math.hypot(vx - px, vz - pz) <= R) { minY = Math.min(minY, vy); maxY = Math.max(maxY, vy); n++; }
    }
    if (n) rows.push({ name: m.name || m.userData?.subsystem || '?', minY, maxY, n });
  }
  rows.sort((a, b) => a.minY - b.minY);
  for (const r of rows) console.log(`  ${String(r.name).padEnd(24)} y ${r.minY.toFixed(2)}..${r.maxY.toFixed(2)}  (${r.n})`);
};
// the user's screenshots: start/finish straight, world ~ (0..120, -489..-834)
probe(-2, -834);
probe(72, -489);
probe(111, -452);

// ---- track edge (variable width) vs centerline near the problem straight ----
const L = track.leftPoints, Rt = track.rightPoints, P = track.points;
if (Array.isArray(L) && Array.isArray(P)) {
  const edgeAt = (wx, wz) => {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < P.length; i++) { const d = (P[i].x - wx) ** 2 + ((-P[i].z) - wz) ** 2; if (d < bd) { bd = d; bi = i; } }
    const c = { x: P[bi].x, z: -P[bi].z }, lw = { x: L[bi].x, z: -L[bi].z }, rw = { x: Rt[bi].x, z: -Rt[bi].z };
    return { left: Math.hypot(c.x - lw.x, c.z - lw.z), right: Math.hypot(c.x - rw.x, c.z - rw.z), cx: c.x, cz: c.z };
  };
  console.log('\n=== track edge half-widths (variable) near the problem straight ===');
  for (const [wx, wz] of [[131, -842], [285, -859], [18, -549]]) {
    const e = edgeAt(wx, wz);
    console.log(`  world(${e.cx.toFixed(0)},${e.cz.toFixed(0)}): left=${e.left.toFixed(1)}m right=${e.right.toFixed(1)}m  (uniform would be 7.0/7.0)`);
  }
}

const GAP = 0.15;
const bl = track.surveyedBarriers;
if (!bl) { console.log('No surveyedBarriers — Track failed to load survey?'); process.exit(1); }

// DECISIVE: is any barrier point INSIDE the track edge (the "wall over track" bug)?
// For each barrier point, find nearest centerline idx, its signed offset (track-space
// left-normal), and the track edge half-width on that side; inside = |offset| < edge.
{
  const Pn = track.points, Ln = track.leftPoints, Rn = track.rightPoints, n = Pn.length;
  const sideEdge = (P) => {
    let bi = 0, bd = Infinity; for (let i = 0; i < n; i++) { const d = (Pn[i].x - P.x) ** 2 + (Pn[i].z - P.z) ** 2; if (d < bd) { bd = d; bi = i; } }
    const a = Pn[bi], b = Pn[(bi + 1) % n]; const tx = b.x - a.x, tz = b.z - a.z, tl = Math.hypot(tx, tz) || 1; const nx = -tz / tl, nz = tx / tl;
    const off = (P.x - a.x) * nx + (P.z - a.z) * nz; // + = left side
    const edge = off >= 0 ? Math.hypot(Ln[bi].x - a.x, Ln[bi].z - a.z) : Math.hypot(Rn[bi].x - a.x, Rn[bi].z - a.z);
    return { inside: Math.abs(off) < edge - 0.2, off, edge, bi };
  };
  let insideCount = 0, total = 0;
  for (const side of ['left', 'right', 'pit']) for (const p of (bl[side] || [])) { total++; if (sideEdge(p).inside) insideCount++; }
  console.log(`\nDECISIVE: barrier points INSIDE the track edge (wall-over-track bug): ${insideCount}/${total}`);
}

const rows = [];
for (const side of ['left', 'right']) {
  for (const p of (bl[side] || [])) {
    const g = track.getElevationAt(p.x, p.z).y; // the SAME field world-ground & car use
    rows.push({ side, x: p.x, z: p.z, wallY: p.y, groundField: g, vsField: p.y - g, vsVisibleGround: p.y - (g - GAP) });
  }
}
const stat = (key) => {
  const a = rows.map(r => r[key]).sort((x, y) => x - y);
  const mean = a.reduce((s, v) => s + v, 0) / a.length;
  return `min ${a[0].toFixed(2)}  mean ${mean.toFixed(2)}  max ${a[a.length - 1].toFixed(2)}  median ${a[a.length / 2 | 0].toFixed(2)}`;
};
console.log(`\n=== REAL Track: ${rows.length} barrier points ===`);
console.log(`wallY - getElevationAt (the elevation field):   ${stat('vsField')}`);
console.log(`wallY - visibleGround(field-${GAP}):              ${stat('vsVisibleGround')}`);
console.log(`barrier points BELOW visible ground (sink): ${rows.filter(r => r.vsVisibleGround < -0.1).length}/${rows.length}`);
console.log(`barrier points ABOVE visible ground (float >0.3): ${rows.filter(r => r.vsVisibleGround > 0.3).length}/${rows.length}`);
// worst sinkers, with coords
const worst = rows.slice().sort((a, b) => a.vsVisibleGround - b.vsVisibleGround).slice(0, 5);
console.log('worst sinks (wallY, groundField, vsVisible):');
for (const w of worst) console.log(`  ${w.side} (${w.x.toFixed(0)},${w.z.toFixed(0)}) wallY=${w.wallY.toFixed(2)} field=${w.groundField.toFixed(2)} sink=${w.vsVisibleGround.toFixed(2)}`);
