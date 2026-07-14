import fs from 'fs';
const fakeCtx = new Proxy({}, { get: (_t, p) => {
  if (p==='createImageData'||p==='getImageData') return (w,h)=>({width:w||1,height:h||1,data:new Uint8ClampedArray((w||1)*(h||1)*4)});
  if (p==='createLinearGradient'||p==='createRadialGradient'||p==='createPattern') return ()=>({addColorStop(){}});
  if (p==='canvas') return {width:0,height:0};
  return ()=>{};
}});
const mk=()=>({width:0,height:0,style:{},getContext:()=>fakeCtx});
globalThis.document={createElementNS:()=>({addEventListener(){},removeEventListener(){},setAttribute(){},style:{}}),createElement:(t)=>(t==='canvas'?mk():{getContext:()=>fakeCtx,style:{}})};
globalThis.window=globalThis; globalThis.Image=class{set src(_){}};
const { CircuitLoader } = await import('../circuit-loader.js');
const geo=JSON.parse(fs.readFileSync('circuits/miami.geojson','utf8'));
const loader=new CircuitLoader();
const circuit=loader.parseGeoJSON(geo); circuit.properties=circuit.properties||geo.features[0].properties;
const res=await loader.createTrackMesh(circuit,{add(){},remove(){},traverse(){}});
const ro=(res.runoffAreas||[]).map(a=>({name:a.name, poly:(a.polygon||a.points||[]).map(p=>[+p.x.toFixed(1),+p.z.toFixed(1)])})).filter(a=>a.poly.length);
fs.writeFileSync('scripts/_runoff.json', JSON.stringify(ro));
console.log('runoff areas:', ro.length);

// test P3 / TL6 points against runoff
function inPoly(x,z,poly){let c=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const xi=poly[i][0],zi=poly[i][1],xj=poly[j][0],zj=poly[j][1];if(((zi>z)!==(zj>z))&&(x<(xj-xi)*(z-zi)/(zj-zi)+xi))c=!c;}return c;}
const env=JSON.parse(fs.readFileSync('environments/miami.env.json','utf8'));
for(const name of ['Palm Row P3','Tree Line TL6 (oak)','Tree Line TL1 (oak)','Palm Row P1']){
  const z=env.zones.find(z=>z.name===name); if(!z)continue;
  for(const p of z.points){ const hit=ro.find(a=>inPoly(p.x,p.z,a.poly)); console.log(name,`(${p.x},${p.z})`, hit?('IN runoff: '+hit.name):'clear'); }
}
