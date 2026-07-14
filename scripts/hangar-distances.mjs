import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const center = new CircuitLoader().parseGeoJSON(geo).points; // sim centerline
const env = JSON.parse(fs.readFileSync('environments/miami.env.json', 'utf8'));
const hangars = env.zones.filter(z => z.type === 'hangar');

function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az;
  const L2 = vx * vx + vz * vz || 1;
  let t = ((px - ax) * vx + (pz - az) * vz) / L2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}
const distToCenterline = (x, z) => {
  let m = Infinity;
  for (let i = 0; i < center.length - 1; i++) {
    const d = segDist(x, z, center[i].x, center[i].z, center[i + 1].x, center[i + 1].z);
    if (d < m) m = d;
  }
  return m;
};

// footprint sample points (corners + edge mids + center) for a box
function boxSamples(x, z, w, d, rot) {
  const ax = { x: Math.cos(rot), z: -Math.sin(rot) };
  const az = { x: Math.sin(rot), z: Math.cos(rot) };
  const hw = w / 2, hd = d / 2, pts = [];
  for (const sx of [-1, 0, 1]) for (const sz of [-1, 0, 1])
    pts.push({ x: x + ax.x * sx * hw + az.x * sz * hd, z: z + ax.z * sx * hw + az.z * sz * hd });
  return pts;
}

const rows = [];
for (const h of hangars) {
  let samples;
  if (h.variant === 'footprint') {
    samples = h.polygon.map(p => ({ x: p[0], z: p[1] }));
  } else {
    samples = boxSamples(h.x, h.z, h.width, h.depth, h.rotation || 0);
  }
  let min = Infinity;
  for (const s of samples) { const d = distToCenterline(s.x, s.z); if (d < min) min = d; }
  rows.push({ name: h.name, variant: h.variant, min });
}
rows.sort((a, b) => a.min - b.min);
console.log('nearest footprint distance to CENTERLINE (surface = <7m, edge/shoulder <14m):');
for (const r of rows) {
  const flag = r.min < 7 ? 'ON SURFACE' : r.min < 14 ? 'track edge' : r.min < 30 ? 'near (runoff?)' : 'clear';
  console.log(`  ${r.name.padEnd(20)} ${(r.variant||'box').padEnd(9)} ${r.min.toFixed(1).padStart(6)}m  ${flag}`);
}
