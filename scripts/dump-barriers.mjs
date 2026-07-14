import fs from 'fs';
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
const makeCanvas = () => ({ width: 0, height: 0, style: {}, getContext: () => fakeCtx });
globalThis.document = {
  createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, setAttribute() {}, style: {} }),
  createElement: (tag) => (tag === 'canvas' ? makeCanvas() : { getContext: () => fakeCtx, style: {} }),
};
globalThis.window = globalThis;
globalThis.Image = class { set src(_) {} };
const { CircuitLoader } = await import('../circuit-loader.js');

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const circuit = loader.parseGeoJSON(geo);
circuit.properties = circuit.properties || geo.features[0].properties || {};

const stub = { add() {}, remove() {}, traverse() {} };
try {
  const result = await loader.createTrackMesh(circuit, stub);
  const bc = result.barrierColliders || {};
  const L = bc.left || [], R = bc.right || [];
  console.log('left', L.length, 'right', R.length);
  console.log('left[0]', JSON.stringify(L[0]), 'left[mid]', JSON.stringify(L[Math.floor(L.length/2)]));
  fs.writeFileSync('scripts/_barriers.json', JSON.stringify({ left: L.map(p=>[+p.x.toFixed(2),+p.z.toFixed(2)]), right: R.map(p=>[+p.x.toFixed(2),+p.z.toFixed(2)]) }));
  console.log('wrote scripts/_barriers.json');
} catch (e) {
  console.log('FAILED:', e.message);
  console.log(e.stack.split('\n').slice(0,4).join('\n'));
}
