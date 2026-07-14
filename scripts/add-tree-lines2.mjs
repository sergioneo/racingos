import fs from 'fs';
import { CircuitLoader } from '../circuit-loader.js';
const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const mc = geo.features[0].geometry.coordinates, props = geo.features[0].properties;
const toSim = ring => loader.convertGPSToLocal(ring.map(([a,b])=>[a,b,0]), null, mc[0], props.length, mc).map(p=>({x:+p.x.toFixed(1),z:+(-p.z).toFixed(1)}));

const lines = [
  ['P5','palms',[[-80.23897057819705,25.95616293122429],[-80.23933126310757,25.95635425623631]]],
  ['P6','palms',[[-80.2401065390158,25.9567966625456],[-80.24061964026441,25.95707806065441]]],
  ['P7','palms',[[-80.23842806483903,25.95461363718588],[-80.23844570479508,25.95556471195657]]],
  ['P8','palms',[[-80.23815205630034,25.95462525751013],[-80.2382030742563,25.95548802578407]]],
  ['P9','palms',[[-80.23822021307866,25.95566169644706],[-80.2382159649528,25.95580823897277]]],
  ['TL10','mix',[[-80.23804991316214,25.95596615609871],[-80.23683129779872,25.95657780938086]]],
  ['TL11','mix',[[-80.23661170712151,25.95656507216408],[-80.2365476796539,25.95773935289371]]],
  ['TL12','mix',[[-80.23944782424368,25.95665200530129],[-80.23840283293328,25.9560696757679],[-80.23818300190406,25.95607610583533],[-80.23784722918309,25.95624764787026],[-80.23679246628845,25.95676466724133],[-80.23673986873429,25.95686865427055],[-80.23670876174593,25.95770167204494],[-80.23669991993407,25.95833603112949]]],
  ['TL13','mix',[[-80.23985538547282,25.95687709235926],[-80.24075517922209,25.95736806760961],[-80.24086043405225,25.95743291128194],[-80.24091337234745,25.95765037317145],[-80.24090471126412,25.957694547442]]],
  ['TL14','mix',[[-80.24568325799932,25.95571696291008],[-80.24513414945301,25.95569084428929],[-80.24442353881359,25.95553733720224],[-80.24391291292449,25.9554395061696],[-80.24352192810014,25.95537509893305],[-80.24337322903881,25.95535210299283],[-80.2433573693131,25.95579958437797]]],
];
const OAK={texture:'/textures/vegetation/oak.png',widthRatio:0.8,weight:1};
const PALM={texture:'/textures/vegetation/palm.png',widthRatio:0.629,weight:1};
const PALM2={texture:'/textures/vegetation/palm2.png',widthRatio:0.7,weight:1};

const env=JSON.parse(fs.readFileSync('environments/miami.env.json','utf8'));
const have=new Set(env.zones.filter(z=>z.type==='treeLine').map(z=>z.name));
let added=0;
for (const [n,k,r] of lines) {
  const pts=toSim(r);
  if (k==='mix') {
    for (const [suf,vars,hmn,hmx,sp] of [['(oak)',[OAK],8,14,3],['(palm)',[PALM,PALM2],12,20,4]]) {
      const name=`Tree Line ${n} ${suf}`; if(have.has(name))continue;
      env.zones.push({type:'treeLine',name,points:pts,variants:vars,crossed:true,spacing:sp,jitter:3,heightMin:hmn,heightMax:hmx,allowSurfaceOverlap:true}); added++;
    }
  } else {
    const name=`Palm Row ${n}`; if(have.has(name))continue;
    env.zones.push({type:'treeLine',name,points:pts,variants:[PALM,PALM2],crossed:true,spacing:3.5,jitter:3,heightMin:12,heightMax:20,allowSurfaceOverlap:true}); added++;
  }
}
fs.writeFileSync('environments/miami.env.json', JSON.stringify(env,null,2));
console.log('added',added,'treeLine zones; sim:', lines.map(([n,k,r])=>`${n}=${JSON.stringify(toSim(r))}`).join('  '));
