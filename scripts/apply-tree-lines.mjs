import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const mainCoords = geo.features[0].geometry.coordinates;
const props = geo.features[0].properties;
const B = JSON.parse(fs.readFileSync('scripts/_barriers.json', 'utf8'));
const left = B.left.map(p => ({ x: p[0], z: p[1] })), right = B.right.map(p => ({ x: p[0], z: p[1] }));
const toSim = ring => loader.convertGPSToLocal(ring.map(([a,b])=>[a,b,0]), null, mainCoords[0], props.length, mainCoords).map(p=>({x:+p.x.toFixed(1),z:+(-p.z).toFixed(1)}));

const lines = [
  ['TL1','mix',[[-80.24570491909213,25.95786948328171],[-80.24351502682873,25.95787041556886]]],
  ['TL2','mix',[[-80.24579617371271,25.95609031215463],[-80.24624185054117,25.96047272876508]]],
  ['TL3','mix',[[-80.24305288019342,25.95738305743184],[-80.24309353637302,25.95859056279231]]],
  ['TL4','mix',[[-80.23642084502251,25.95477485702093],[-80.23511187638691,25.95488431505374],[-80.23419917326943,25.95523595917531],[-80.23391745917863,25.95543323512523],[-80.23389530561354,25.95568847299823]]],
  ['TL5','mix',[[-80.23333488428982,25.95577564380889],[-80.23249315091302,25.95599909735792],[-80.23180979863912,25.95621701137176],[-80.23098694332418,25.95634050073181],[-80.2293875061725,25.95638337743085]]],
  ['TL6','mix',[[-80.23411825940038,25.96039972914354],[-80.24621815313449,25.96087889579997]]],
  ['TL7','mix',[[-80.24621347652445,25.96048457636405],[-80.24352988238236,25.96041566261884]]],
  ['TL8','mix',[[-80.24308542287628,25.96009241925071],[-80.24309417135544,25.9594020610416]]],
  ['P1','palms',[[-80.23111147548319,25.95965388973849],[-80.23018525760087,25.95949060967892]]],
  ['P2','palms',[[-80.23111048559156,25.95967410496928],[-80.23038218544572,25.9599966837565]]],
  ['P3','palms',[[-80.23396939888609,25.96041259579888],[-80.23045200653188,25.96028238429713]]],
];
const sim = lines.map(([n,k,r]) => ({ n, k, pts: toSim(r) }));

function segDist(px,pz,ax,az,bx,bz){const vx=bx-ax,vz=bz-az,L2=vx*vx+vz*vz||1;let t=Math.max(0,Math.min(1,((px-ax)*vx+(pz-az)*vz)/L2));return Math.hypot(px-(ax+vx*t),pz-(az+vz*t));}
const distToLine=(x,z,pts)=>{let m=1e9;for(let i=0;i<pts.length-1;i++)m=Math.min(m,segDist(x,z,pts[i].x,pts[i].z,pts[i+1].x,pts[i+1].z));return m;};
const distToAll=(x,z)=>Math.min(...sim.map(s=>distToLine(x,z,s.pts)));
const range=(a,b)=>{const o=[];for(let i=a;i<=b;i++)o.push(i);return o;};

const THRESHOLD = 40;
const env = JSON.parse(fs.readFileSync('environments/miami.env.json','utf8'));

// remove overlapping treeBillboardRow zones
const keep = [], removed = [];
for (const z of env.zones) {
  if (z.type !== 'treeBillboardRow') { keep.push(z); continue; }
  const side = z.side==='right'?right:left;
  const a=Math.floor(z.segmentRange[0]*side.length), b=Math.floor(z.segmentRange[1]*side.length);
  const idxs = b>=a ? range(a,b) : range(a,side.length-1).concat(range(0,b));
  let mn=1e9; for(const i of idxs){const d=distToAll(side[i].x,side[i].z); if(d<mn)mn=d;}
  if (mn < THRESHOLD) removed.push(z.name); else keep.push(z);
}
env.zones = keep;

const OAK   = { texture:'/textures/vegetation/oak.png',   widthRatio:0.8, weight:1 };
const PALM  = { texture:'/textures/vegetation/palm.png',  widthRatio:0.629, weight:1 };
const PALM2 = { texture:'/textures/vegetation/palm2.png', widthRatio:0.7, weight:1 };

// add treeLine zones
for (const s of sim) {
  const pts = s.pts;
  if (s.k === 'mix') {
    env.zones.push({type:'treeLine',name:`Tree Line ${s.n} (oak)`,points:pts,variants:[OAK],crossed:true,spacing:3,jitter:3,heightMin:8,heightMax:14});
    env.zones.push({type:'treeLine',name:`Tree Line ${s.n} (palm)`,points:pts,variants:[PALM,PALM2],crossed:true,spacing:4,jitter:3,heightMin:18,heightMax:28});
  } else {
    env.zones.push({type:'treeLine',name:`Palm Row ${s.n}`,points:pts,variants:[PALM,PALM2],crossed:true,spacing:3.5,jitter:3,heightMin:18,heightMax:28});
  }
}

fs.writeFileSync('environments/miami.env.json', JSON.stringify(env,null,2));
console.log('removed overlapping rows ('+removed.length+'):', removed.join(', '));
console.log('kept treeBillboardRow:', env.zones.filter(z=>z.type==='treeBillboardRow').map(z=>z.name).join(', '));
console.log('added treeLine zones:', env.zones.filter(z=>z.type==='treeLine').length);
