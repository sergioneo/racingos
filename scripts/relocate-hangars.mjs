import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const center = new CircuitLoader().parseGeoJSON(geo).points;

function segDist(px, pz, ax, az, bx, bz) {
  const vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz || 1;
  let t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / L2));
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}
const dC = (x, z) => { let m = Infinity; for (let i = 0; i < center.length - 1; i++) { const d = segDist(x, z, center[i].x, center[i].z, center[i+1].x, center[i+1].z); if (d < m) m = d; } return m; };

// footprint sample offsets relative to a center (so we can translate cheaply)
function offsets(h) {
  if (h.variant === 'footprint') {
    const cx = h.polygon.reduce((s,p)=>s+p[0],0)/h.polygon.length;
    const cz = h.polygon.reduce((s,p)=>s+p[1],0)/h.polygon.length;
    return { cx, cz, pts: h.polygon.map(p=>({x:p[0]-cx,z:p[1]-cz})) };
  }
  const rot = h.rotation||0, ax={x:Math.cos(rot),z:-Math.sin(rot)}, az={x:Math.sin(rot),z:Math.cos(rot)};
  const hw=h.width/2, hd=h.depth/2, pts=[];
  for (const sx of [-1,0,1]) for (const sz of [-1,0,1]) pts.push({x:ax.x*sx*hw+az.x*sz*hd, z:ax.z*sx*hw+az.z*sz*hd});
  return { cx:h.x, cz:h.z, pts };
}
const minDistAt = (cx, cz, pts) => { let m=Infinity; for (const p of pts){ const d=dC(cx+p.x, cz+p.z); if (d<m) m=d; } return m; };

const TARGET = 14, CAP = 70;
const env = JSON.parse(fs.readFileSync('environments/miami.env.json', 'utf8'));
for (const name of ['Hard Rock Bldg 8','Hard Rock Bldg 6','Hard Rock Bldg 10']) {
  const h = env.zones.find(z => z.name === name);
  const { cx, cz, pts } = offsets(h);
  let best = null;
  for (let r = 4; r <= CAP; r += 2) {
    for (let k = 0; k < 36; k++) {
      const th = k * Math.PI / 18;
      const nx = cx + Math.cos(th) * r, nz = cz + Math.sin(th) * r;
      const md = minDistAt(nx, nz, pts);
      if (md >= TARGET) { best = { nx, nz, r, md }; break; }
    }
    if (best) break;
  }
  if (best) console.log(`${name}: move ${best.r}m -> (${best.nx.toFixed(1)},${best.nz.toFixed(1)}) clearance ${best.md.toFixed(1)}m`);
  else console.log(`${name}: NO clear spot within ${CAP}m -> recommend remove`);
}
