import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';
const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const mc = geo.features[0].geometry.coordinates, props = geo.features[0].properties;
const B = JSON.parse(fs.readFileSync('scripts/_barriers.json', 'utf8'));
const left = B.left.map(p => ({ x: p[0], z: p[1] })), right = B.right.map(p => ({ x: p[0], z: p[1] }));
const dms = (d,m,s,sign=1) => sign*(d+m/60+s/3600);

// start / end GPS (lon,lat)
const start = [dms(80,13,47.19,-1), dms(25,57,36.70,1), 0];
const end   = [dms(80,14,37.21,-1), dms(25,57,38.44,1), 0];
const toSim = g => { const l = loader.convertGPSToLocal([g], null, mc[0], props.length, mc)[0]; return { x:l.x, z:-l.z }; };
const S = toSim(start), E = toSim(end);
console.log('start sim', S, 'end sim', E);

const nearest = (pt, arr) => { let bi=0,bd=1e9; for(let i=0;i<arr.length;i++){const d=Math.hypot(arr[i].x-pt.x,arr[i].z-pt.z); if(d<bd){bd=d;bi=i;}} return {i:bi,d:bd}; };
for (const [name, arr] of [['left',left],['right',right]]) {
  const a=nearest(S,arr), b=nearest(E,arr);
  console.log(`${name}: startIdx=${a.i}(d=${a.d.toFixed(0)}) endIdx=${b.i}(d=${b.d.toFixed(0)}) of ${arr.length}`);
}
