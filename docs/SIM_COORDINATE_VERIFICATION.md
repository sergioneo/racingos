# Sim Coordinate Verification

Use these one-off Node scripts when tuning pit lanes, barriers, garages, landmarks, or surface rendering from real-world GPS coordinates. The key rule is to reuse the simulator's own conversion and geometry code instead of doing a separate GIS approximation.

## Load Circuit Geometry

Run scripts from the repo root:

```bash
node --input-type=module - <<'NODE'
import fs from 'fs';
import { CircuitLoader } from './circuit-loader.js';
import { PitLane } from './pit-lane.js';

const trackId = 'miami';
const geo = JSON.parse(fs.readFileSync(`circuits/${trackId}.geojson`, 'utf8'));
const loader = new CircuitLoader();
const circuit = loader.parseGeoJSON(geo);
const pit = circuit.pitLane ? new PitLane(circuit.pitLane, circuit.points) : null;

console.log('track points', circuit.points.length);
if (pit) console.log('pit length', pit.totalLength.toFixed(1));
NODE
```

## Convert GPS To Sim Coordinates

GeoJSON coordinates are `[lon, lat, elevation]`. Convert external GPS landmarks through `CircuitLoader.convertGPSToLocal()` with the main track reference data:

```bash
node --input-type=module - <<'NODE'
import fs from 'fs';
import { CircuitLoader } from './circuit-loader.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const mainCoords = geo.features[0].geometry.coordinates;
const props = geo.features[0].properties;

const gpsPoints = [
  [-80.236013888889, 25.957186111111, 2.0],
];

const local = loader.convertGPSToLocal(
  gpsPoints,
  null,
  mainCoords[0],
  props.length,
  mainCoords
);

console.log(local);
NODE
```

For degree/minute/second coordinates, convert first:

```js
function dmsToDecimal(deg, min, sec, sign = 1) {
  return sign * (deg + min / 60 + sec / 3600);
}

const lat = dmsToDecimal(25, 57, 26.98, 1);
const lon = dmsToDecimal(80, 14, 8.90, -1);
```

## Grandstand Coordinate Conversion

Grandstands are positioned using GPS coordinates from "first row first seat to first row last seat" (front edge of grandstand). The workflow:

### 1. Convert GPS to Simulator Coordinates

```bash
node --input-type=module - <<'NODE'
import fs from 'fs';
import { CircuitLoader } from './circuit-loader.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const mainCoords = geo.features[0].geometry.coordinates;
const props = geo.features[0].properties;

function dmsToDecimal(deg, min, sec, sign = 1) {
  return sign * (deg + min / 60 + sec / 3600);
}

// Grandstand GPS (first row start to end)
const gsStart = [
  dmsToDecimal(80, 14, 19.23, -1),  // 25°57'35.92"N 80°14'19.23"W
  dmsToDecimal(25, 57, 35.92, 1),
  2.0
];
const gsEnd = [
  dmsToDecimal(80, 14, 12.20, -1),  // 25°57'32.01"N 80°14'12.20"W
  dmsToDecimal(25, 57, 32.01, 1),
  14.0
];

const local = loader.convertGPSToLocal(
  [gsStart, gsEnd],
  null,
  mainCoords[0],
  props.length,
  mainCoords
);

console.log('Start:', local[0]);
console.log('End:', local[1]);
NODE
```

### 2. Apply Z-Sign Flip (Miami Specific)

**IMPORTANT**: For Miami (and possibly other tracks), the GPS conversion produces coordinates on the opposite side of the track from the pit building. The z-coordinate must be negated:

```js
// Flip z sign for correct placement
const start = { x: local[0].x, z: -local[0].z };
const end = { x: local[1].x, z: -local[1].z };
```

**Why**: The `convertGPSToLocal` function uses equirectangular projection which may produce mirrored coordinates depending on track orientation. Verify by checking distance to known landmarks (e.g., pit building at x=-61.91, z=-129.65).

### 3. Calculate Center and Rotation

Grandstands are placed by center point and rotation (not by front edge). Calculate from GPS front edge:

```js
// Center of front edge
const centerX = (start.x + end.x) / 2;
const centerZ = (start.z + end.z) / 2;

// Front edge direction
const dx = end.x - start.x;
const dz = end.z - start.z;
const frontAngle = Math.atan2(dz, dx);

// Grandstand extends BACK from front edge (away from track)
// Use perpendicular direction: frontAngle - π/2
const rotation = frontAngle - Math.PI / 2;

// Offset center by depth/2 in rotation direction
const depth = 30;  // Grandstand depth in meters
const offset = depth / 2;
const finalX = centerX + Math.cos(rotation) * offset;
const finalZ = centerZ + Math.sin(rotation) * offset;

console.log('Grandstand placement:');
console.log('  x:', finalX.toFixed(2));
console.log('  z:', finalZ.toFixed(2));
console.log('  rotation:', rotation.toFixed(3));
console.log('  width:', Math.hypot(dx, dz).toFixed(2));
console.log('  depth:', depth);
```

### 4. Add to Environment File

```json
{
  "type": "grandstand",
  "name": "Main Grandstand",
  "x": -34.58,
  "z": -182.69,
  "rotation": -1.017,
  "width": 229,
  "depth": 30,
  "tiers": 16,
  "style": "temporary_scaffold",
  "roofType": "canopy",
  "primaryColor": "#ffffff",
  "secondaryColor": "#00aaff"
}
```

### Miami Grandstands Reference

| Grandstand | GPS Start | GPS End | Sim X | Sim Z | Rotation | Width | Depth |
|------------|-----------|---------|-------|-------|----------|-------|-------|
| Main Grandstand | 25°57'35.92"N 80°14'19.23"W | 25°57'32.01"N 80°14'12.20"W | -34.58 | -182.69 | -1.017 | 229m | 30m |
| Grandstand 2 | 25°57'30.08"N 80°14'08.63"W | 25°57'28.14"N 80°14'05.18"W | 195.41 | 9.47 | -2.130 | 113m | 25m |

**Note**: All coordinates above include z-sign flip. Verify placement by checking distance to pit building (should be ~60m for Main Grandstand).

## Project A Landmark Onto The Pit Lane

Use this to turn a real-world landmark into a `wallStartDistance`, `garageEndDistance`, `outerBarrierEndDistance`, etc. It projects a local point onto the authored pit-lane polyline and reports meters along that line.

```bash
node --input-type=module - <<'NODE'
import fs from 'fs';
import { CircuitLoader } from './circuit-loader.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const circuit = loader.parseGeoJSON(geo);
const pts = circuit.pitLane.points;

const mainCoords = geo.features[0].geometry.coordinates;
const props = geo.features[0].properties;
const landmarkGps = [[-80.235805555556, 25.957494444444, 2.0]];
const [landmark] = loader.convertGPSToLocal(landmarkGps, null, mainCoords[0], props.length, mainCoords);

const cumulative = [0];
for (let i = 1; i < pts.length; i++) {
  cumulative.push(cumulative[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
}

function projectToPolyline(p, polyline) {
  let best = { dist: Infinity, along: 0, idx: 0, t: 0 };
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    const len = Math.hypot(vx, vz);
    const lenSq = len * len || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / lenSq));
    const x = a.x + vx * t;
    const z = a.z + vz * t;
    const dist = Math.hypot(p.x - x, p.z - z);
    if (dist < best.dist) {
      best = { dist, along: cumulative[i] + len * t, idx: i, t };
    }
  }
  return best;
}

console.log(projectToPolyline(landmark, pts));
NODE
```

Use `along` for distance fields. Check `dist`; if it is large, the landmark is not actually on the authored reference line and may describe a different edge.

## Print Pit Distances And Headings

This is useful for finding accidental kinks, diagonal garage frontages, or wrong merge angles:

```bash
node --input-type=module - <<'NODE'
import fs from 'fs';
import { CircuitLoader } from './circuit-loader.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const circuit = loader.parseGeoJSON(geo);
const pts = circuit.pitLane.points;

function heading(a, b) {
  return Math.atan2(b.z - a.z, b.x - a.x) * 180 / Math.PI;
}

let d = 0;
for (let i = 0; i < pts.length; i++) {
  if (i) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  const h = i < pts.length - 1 ? heading(pts[i], pts[i + 1]).toFixed(1) : '';
  console.log(i, d.toFixed(1), 'heading', h, {
    x: Number(pts[i].x.toFixed(1)),
    z: Number(pts[i].z.toFixed(1)),
  });
}
NODE
```

## Check Rendered Pit Geometry

`PitLane` prepares centerline and edges after width/reference-line rules. Inspect those, not just raw GeoJSON points:

```bash
node --input-type=module - <<'NODE'
import fs from 'fs';
import { CircuitLoader } from './circuit-loader.js';
import { PitLane } from './pit-lane.js';

const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
const loader = new CircuitLoader();
const circuit = loader.parseGeoJSON(geo);
const pit = new PitLane(circuit.pitLane, circuit.points);

for (const dist of [300, 559, 620, 738]) {
  const i = pit._getIndexAtDistance(dist);
  console.log(dist, {
    actualDistance: Number(pit.cumulativeDistances[i].toFixed(1)),
    width: Number(pit._getWidthAtDistance(pit.cumulativeDistances[i]).toFixed(2)),
    center: { x: Number(pit.centerline[i].x.toFixed(1)), z: Number(pit.centerline[i].z.toFixed(1)) },
    left: { x: Number(pit.leftPoints[i].x.toFixed(1)), z: Number(pit.leftPoints[i].z.toFixed(1)) },
    right: { x: Number(pit.rightPoints[i].x.toFixed(1)), z: Number(pit.rightPoints[i].z.toFixed(1)) },
  });
}
NODE
```

This catches issues where `referenceLine: "inner"` or `referenceLine: "outer"` offsets the rendered lane differently than expected.

## Verify Surface Type

For offline checks, use `Track`/surface APIs when possible. For live checks, temporarily add a HUD/debug overlay that reads the car position and prints:

- `x`, `z`
- raw surface from `track.getSurfaceAt(x, z)`
- `track.isOnTrack(x, z)`
- pit debug data from `pitLane.getDebugInfo(x, z)`

The useful pit debug fields are:

- `distanceAlong`: meters along pit lane
- `lane`: fast lane / slow lane / entry / exit classification
- `offset`: lateral offset from centerline
- `centerDistance`: absolute distance from centerline
- `renderHalfWidth`: rendered pit geometry half-width at that point
- `insideGeometry` / `rendered`: whether the point is inside the pit mesh

This separates physics and rendering bugs. If physics says asphalt but the view shows green/blue, it is probably a rendering overlap or missing mesh. If both physics and debug say the point is outside the rendered pit geometry, the pit reference line or width is wrong.

## Practical Rules

- Always convert real GPS through `CircuitLoader`; do not hand-scale coordinates.
- Use the same edge consistently. If `referenceLine: "outer"`, coordinates should trace the garage/right-side frontage edge. If `referenceLine: "inner"`, coordinates should trace the pit-wall/main-track separation edge.
- Project every landmark and use its own `along` distance. Do not reuse one distance for pit wall, garage, service apron, and barrier end.
- Inspect rendered `centerline`, `leftPoints`, and `rightPoints` after changing widths; width transitions can move the visual lane even if raw GPS points look correct.
- Keep temporary debug logs/HUDs short-lived and remove them once the geometry is verified.
