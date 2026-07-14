import fs from 'fs';
const B = JSON.parse(fs.readFileSync('scripts/_barriers.json', 'utf8'));
const toPoly = a => a.map(p => ({ x: p[0], z: p[1] }));
const left = toPoly(B.left), right = toPoly(B.right);
const area = poly => { let s=0; for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length];s+=a.x*b.z-b.x*a.z;} return Math.abs(s/2); };
const outer = area(left)>=area(right)?left:right, inner = area(left)>=area(right)?right:left;
function inPoly(x,z,poly){let c=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const xi=poly[i].x,zi=poly[i].z,xj=poly[j].x,zj=poly[j].z;if(((zi>z)!==(zj>z))&&(x<(xj-xi)*(z-zi)/(zj-zi)+xi))c=!c;}return c;}
function segDist(px,pz,ax,az,bx,bz){const vx=bx-ax,vz=bz-az,L2=vx*vx+vz*vz||1;let t=Math.max(0,Math.min(1,((px-ax)*vx+(pz-az)*vz)/L2));return Math.hypot(px-(ax+vx*t),pz-(az+vz*t));}
const distP=(x,z,poly)=>{let m=1e9;for(let i=0;i<poly.length-1;i++){const d=segDist(x,z,poly[i].x,poly[i].z,poly[i+1].x,poly[i+1].z);if(d<m)m=d;}return m;};
const MARGIN=6;
const clear=(x,z,pts)=>{for(const p of pts){const X=x+p.x,Z=z+p.z;if(inPoly(X,Z,outer)&&!inPoly(X,Z,inner))return false;if(Math.min(distP(X,Z,outer),distP(X,Z,inner))<MARGIN)return false;}return true;};
function offs(h){if(h.variant==='footprint'){const cx=h.polygon.reduce((s,p)=>s+p[0],0)/h.polygon.length,cz=h.polygon.reduce((s,p)=>s+p[1],0)/h.polygon.length;return{cx,cz,pts:h.polygon.map(p=>({x:p[0]-cx,z:p[1]-cz}))};}const r=h.rotation||0,ax={x:Math.cos(r),z:-Math.sin(r)},az={x:Math.sin(r),z:Math.cos(r)},hw=h.width/2,hd=h.depth/2,pts=[];for(const sx of[-1,-.5,0,.5,1])for(const sz of[-1,-.5,0,.5,1])pts.push({x:ax.x*sx*hw+az.x*sz*hd,z:ax.z*sx*hw+az.z*sz*hd});return{cx:h.x,cz:h.z,pts};}

const env=JSON.parse(fs.readFileSync('environments/miami.env.json','utf8'));
for(const h of env.zones.filter(z=>z.type==='hangar')){
  const {cx,cz,pts}=offs(h);
  if(clear(cx,cz,pts)) continue; // already fine
  let best=null;
  for(let r=2;r<=80&&!best;r+=2)for(let k=0;k<48;k++){const th=k*Math.PI/24;const nx=cx+Math.cos(th)*r,nz=cz+Math.sin(th)*r;if(clear(nx,nz,pts)){best={nx,nz,r};break;}}
  if(!best){console.log(h.name,'NO clear spot within 80m -> DISABLING');h.enabled=false;continue;}
  const dx=best.nx-cx,dz=best.nz-cz;
  if(h.variant==='footprint') h.polygon=h.polygon.map(p=>[+(p[0]+dx).toFixed(2),+(p[1]+dz).toFixed(2)]);
  else { h.x=+best.nx.toFixed(1); h.z=+best.nz.toFixed(1); }
  console.log(h.name,'moved',best.r+'m -> ('+best.nx.toFixed(1)+','+best.nz.toFixed(1)+')');
}
fs.writeFileSync('environments/miami.env.json', JSON.stringify(env,null,2));
console.log('done');
