import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CircuitLoader } from '../circuit-loader.js';
import { SurfaceDetector, SURFACES } from '../surface-detection.js';
import { createAuthoredSurfaceAreas } from '../track/authored-surfaces.js';
import { _isTrackGapPairContinuous } from '../pit/rendering.js';
import { _pushUpwardTriangle } from '../track/runoff.js';

const geojson = JSON.parse(fs.readFileSync(new URL('../circuits/miami.geojson', import.meta.url), 'utf8'));
const environment = JSON.parse(fs.readFileSync(new URL('../environments/miami.env.json', import.meta.url), 'utf8'));
const loader = new CircuitLoader();
const circuit = loader.parseGeoJSON(geojson);
const edges = loader._buildTrackEdges(circuit.points, circuit.pitLane || null);
const runoffAreas = createAuthoredSurfaceAreas(
  circuit.properties.authoredSurfacesLocal,
  { add() {} },
  circuit.properties.trackSurfaceStyle
);
const detector = new SurfaceDetector({
  points: circuit.points,
  leftPoints: edges.leftPoints,
  rightPoints: edges.rightPoints,
  runoffAreas,
});
const curvature = loader.computeCurvature(circuit.points);
const speeds = loader.calculateSpeedProfile(circuit.points, curvature);
const corners = loader.classifyCorners(circuit.points, curvature, speeds);
const chicanes = loader.detectChicanes(corners, circuit.points);
const runoffPlan = loader.buildRunoffPlan(
  circuit.points,
  edges.normals,
  curvature,
  speeds,
  corners,
  circuit.properties.trackType || 'permanent',
  circuit.properties.runoffOverridesLocal || [],
  circuit.properties.wallGapLeft || null,
  circuit.properties.wallGapRight || null
);
const generatedRunoffAreas = loader.generateRunoffAreas(
  circuit.points,
  edges.normals,
  curvature,
  speeds,
  corners,
  chicanes,
  circuit.properties.trackType || 'permanent',
  { add() {} },
  circuit.properties.runoffStyle || null,
  circuit.properties.trackSurfaceStyle || null,
  runoffPlan
);
const generatedRunoffDetector = new SurfaceDetector({
  points: circuit.points,
  leftPoints: edges.leftPoints,
  rightPoints: edges.rightPoints,
  runoffAreas: generatedRunoffAreas,
});
const runoffPoint = (index, side, offsetMeters) => {
  const point = circuit.points[index];
  const normal = edges.normals[index];
  const halfWidth = loader.trackWidth / 2;
  return {
    x: point.x + normal.nx * (halfWidth + offsetMeters) * side,
    z: -(point.z + normal.nz * (halfWidth + offsetMeters) * side),
  };
};
const maxTrackSegmentLength = circuit.points.reduce((maxLength, point, index) => {
  const next = circuit.points[(index + 1) % circuit.points.length];
  return Math.max(maxLength, Math.hypot(next.x - point.x, next.z - point.z));
}, 0);

assert.equal(circuit.properties.authoredSurfacesLocal.length, 0);
assert.ok(maxTrackSegmentLength <= 8.01, `expected dense track mesh, got ${maxTrackSegmentLength.toFixed(2)}m segment`);
assert.equal(circuit.pitLane.pitServiceApronColor, '#118fb5');
assert.equal(circuit.properties.runoffStyle.surface, 'painted-apron');
assert.equal(environment.overrides.ground.color, '#5f6361');
assert.equal(environment.overrides.ground.useAlbedoMap, false);
assert.equal(environment.overrides.ground.normalScale, 0.025);
assert.equal(_isTrackGapPairContinuous(
  { x: -453.8, z: -196.4 },
  { x: -456.5, z: -202.5 },
  { x: -443.6, z: -211.2 },
  { x: -450.5, z: -203 },
), false);
const upwardTriangleIndices = [];
_pushUpwardTriangle(
  upwardTriangleIndices,
  0,
  1,
  2,
  { x: 0, z: 0 },
  { x: 0, z: 1 },
  { x: 1, z: 0 }
);
assert.deepEqual(upwardTriangleIndices, [0, 2, 1]);
for (const [x, z] of [
  [185.6, 5.2],
  [186, -17.3],
  [196, -13.7],
  [213.3, -4.7],
  [177.9, -6.7],
  [160.2, -20.6],
]) {
  assert.notEqual(detector.getRunoffAreaAt(x, z)?.name, 'pit_exit_blue_runoff');
}
assert.equal(detector.getSurfaceAt(149, -31), 'asphalt');
assert.equal(generatedRunoffDetector.getSurfaceAt(-680.6, 39.2), 'asphalt_runoff');

const defaultPaintedApronSample = runoffPoint(0, 1, 1.1);
assert.equal(runoffPlan.sides[1].types[0], 'grass');
assert.equal(runoffPlan.sides[1].explicitSurfaces[0], 0);
assert.equal(generatedRunoffDetector.getSurfaceAt(defaultPaintedApronSample.x, defaultPaintedApronSample.z), 'painted_apron');
assert.equal(generatedRunoffDetector.getRunoffAreaAt(defaultPaintedApronSample.x, defaultPaintedApronSample.z)?.grip, 0.8);

const t1LeftRunoff = circuit.properties.runoffOverridesLocal.find(override => override.name === 'T1 outside asphalt runoff');
const t1LeftApexIndex = loader._findNearestTrackIndex(circuit.points, t1LeftRunoff.apexPoint);
assert.equal(t1LeftRunoff.surface, 'asphalt_runoff');
assert.equal(runoffPlan.sides[1].types[t1LeftApexIndex], 'asphalt_runoff');
assert.equal(runoffPlan.sides[1].explicitSurfaces[t1LeftApexIndex], 1);

console.log('Miami authored surface regression checks passed');
