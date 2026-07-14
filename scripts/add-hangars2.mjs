import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const mainCoords = geo.features[0].geometry.coordinates;
const props = geo.features[0].properties;

// [name, variant, heightM, [ [lon,lat],... ]]
const defs = [
  ['Hard Rock Bldg 11','arched',15,[[-80.24005885830199,25.95722947063878],[-80.24015011020633,25.95709998621922],[-80.23974083910619,25.95687132063924],[-80.23965119302248,25.95700896784183]]],
  ['Hard Rock Bldg 12','block',15,[[-80.23940551046992,25.95687917773173],[-80.239496775349,25.95674561188708],[-80.23909078492387,25.95651793516406],[-80.23899967161677,25.95665233697695]]],
  ['Hard Rock Bldg 13','block',15,[[-80.23957881970958,25.95620282251581],[-80.2395742945077,25.95605584893488],[-80.23919689895806,25.95606355230061],[-80.23920358657628,25.95621367203094]]],
  ['Hard Rock Bldg 14','block',10,[[-80.24180319038165,25.95677784148459],[-80.24171994392613,25.95667973807916],[-80.24140730709287,25.95687997770867],[-80.24149721387157,25.95696367640526]]],
  ['Hard Rock Bldg 15','arched',15,[[-80.24250627477521,25.95651824319786],[-80.24238032771493,25.95663905422026],[-80.24275037882158,25.95683266262481],[-80.24284583212112,25.95673025857388]]],
  ['Hard Rock Bldg 16','block',15,[[-80.24187323070616,25.95694971695192],[-80.24186162847646,25.95709186751353],[-80.24246693252411,25.95707174389655],[-80.2424746944247,25.95692374948277]]],
  ['Hard Rock Bldg 17','arched',12,[[-80.24343555419669,25.95715092527494],[-80.24342709135962,25.95667048231273],[-80.2430876953823,25.95669052068384],[-80.24312408993534,25.95715519829993]]],
  ['Hard Rock Bldg 18','footprint',12,[[-80.23074896598858,25.95779832286954],[-80.23071796204587,25.95833377125052],[-80.23106413876366,25.95829856671127],[-80.23115649204662,25.95810252640653],[-80.23109649404772,25.95790893350442]]],
  ['Hard Rock Bldg 19','block',25,[[-80.24488460060837,25.9602782383588],[-80.24488518083537,25.95964731832126],[-80.2435486143393,25.95963682657801],[-80.24353084996929,25.96027223559699]]],
  ['Hard Rock Bldg 20','block',9,[[-80.23963193753575,25.96037188573472],[-80.23963673766067,25.96032103689411],[-80.23922983912306,25.96028296820258],[-80.23922622719134,25.96033809427575]]],
];

const toSim = ring => loader.convertGPSToLocal(ring.map(([a,b])=>[a,b,0]), null, mainCoords[0], props.length, mainCoords).map(p=>({x:p.x,z:-p.z}));
const centroid = pts => ({x:pts.reduce((s,p)=>s+p.x,0)/pts.length, z:pts.reduce((s,p)=>s+p.z,0)/pts.length});
function quadPlacement(pts){
  const c=centroid(pts);
  const e1={x:pts[1].x-pts[0].x,z:pts[1].z-pts[0].z}, e2={x:pts[3].x-pts[0].x,z:pts[3].z-pts[0].z};
  const l1=Math.hypot(e1.x,e1.z), l2=Math.hypot(e2.x,e2.z);
  const wide=l1>=l2?e1:e2, width=Math.max(l1,l2), depth=Math.min(l1,l2);
  const wn={x:wide.x/Math.hypot(wide.x,wide.z), z:wide.z/Math.hypot(wide.x,wide.z)};
  return {x:c.x,z:c.z,width,depth,rotation:Math.atan2(-wn.z,wn.x)};
}

const env = JSON.parse(fs.readFileSync('environments/miami.env.json','utf8'));
const have = new Set(env.zones.filter(z=>z.type==='hangar').map(z=>z.name));
let added=0;
for (const [name,variant,h,ring] of defs) {
  if (have.has(name)) continue;
  const pts = toSim(ring);
  if (variant==='footprint') {
    env.zones.push({type:'hangar',variant:'footprint',name,height:h,polygon:pts.map(p=>[+p.x.toFixed(2),+p.z.toFixed(2)])});
  } else {
    const p=quadPlacement(pts);
    env.zones.push({type:'hangar',variant,name,x:+p.x.toFixed(1),z:+p.z.toFixed(1),rotation:+p.rotation.toFixed(3),width:+p.width.toFixed(1),depth:+p.depth.toFixed(1),height:h});
  }
  added++;
}
fs.writeFileSync('environments/miami.env.json', JSON.stringify(env,null,2));
console.log('added',added,'buildings; total hangars',env.zones.filter(z=>z.type==='hangar').length);
