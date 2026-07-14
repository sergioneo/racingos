import fs from 'fs';
const B = JSON.parse(fs.readFileSync('scripts/_barriers.json', 'utf8'));
const env = JSON.parse(fs.readFileSync('environments/miami.env.json', 'utf8'));
const hangars = env.zones.filter(z => z.type === 'hangar');

const toPoly = a => a.map(p => ({ x: p[0], z: p[1] }));
const left = toPoly(B.left), right = toPoly(B.right);
const area = poly => { let s = 0; for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i+1)%poly.length]; s += a.x*b.z - b.x*a.z; } return Math.abs(s/2); };
const outer = area(left) >= area(right) ? left : right;
const inner = area(left) >= area(right) ? right : left;

function inPoly(x, z, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z, xj = poly[j].x, zj = poly[j].z;
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}
function segDist(px,pz,ax,az,bx,bz){const vx=bx-ax,vz=bz-az,L2=vx*vx+vz*vz||1;let t=Math.max(0,Math.min(1,((px-ax)*vx+(pz-az)*vz)/L2));return Math.hypot(px-(ax+vx*t),pz-(az+vz*t));}
const distToPoly = (x,z,poly) => { let m=1e9; for(let i=0;i<poly.length-1;i++){const d=segDist(x,z,poly[i].x,poly[i].z,poly[i+1].x,poly[i+1].z); if(d<m)m=d;} return m; };
const inCorridor = (x,z) => inPoly(x,z,outer) && !inPoly(x,z,inner);

function samples(h){if(h.variant==='footprint')return h.polygon.map(p=>({x:p[0],z:p[1]}));const r=h.rotation||0,ax={x:Math.cos(r),z:-Math.sin(r)},az={x:Math.sin(r),z:Math.cos(r)},hw=h.width/2,hd=h.depth/2,o=[];for(const sx of[-1,-.5,0,.5,1])for(const sz of[-1,-.5,0,.5,1])o.push({x:h.x+ax.x*sx*hw+az.x*sz*hd,z:h.z+ax.z*sx*hw+az.z*sz*hd});return o;}

console.log('outer loop area', Math.round(area(outer)), 'inner', Math.round(area(inner)));
for (const h of hangars) {
  const s = samples(h);
  let intrude = 0, minBar = 1e9;
  for (const p of s) { if (inCorridor(p.x, p.z)) intrude++; minBar = Math.min(minBar, Math.min(distToPoly(p.x,p.z,outer), distToPoly(p.x,p.z,inner))); }
  const flag = intrude > 0 ? `INTRUDES (${intrude}/${s.length} pts in corridor)` : (minBar < 4 ? `wall-close ${minBar.toFixed(1)}m` : 'ok');
  console.log(h.name.padEnd(20), (h.variant||'box').padEnd(9), 'minWall', minBar.toFixed(1).padStart(6)+'m', ' ', flag);
}
