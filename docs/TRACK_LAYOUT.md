# Track Layout & Coordinate System Documentation

## Overview

This document explains how racing circuits from GeoJSON files are transformed into the 3D game world and how the starting position and orientation are calculated.

## Pipeline: GeoJSON → World → Starting Line

### 1. GeoJSON Input Format

Each circuit file (`circuits/*.geojson`) contains GPS coordinates in **WGS84** format:

```json
{
  "type": "FeatureCollection",
  "features": [{
    "properties": { 
      "Name": "National Circuit", 
      "length": 5793,
      "Location": "Example City"
    },
    "geometry": {
      "type": "LineString",
      "coordinates": [
        [9.281223, 45.618975],  // [longitude, latitude]
        [9.281692, 45.622832],
        [9.281905, 45.624449],
        ...
      ]
    }
  }]
}
```

### 2. GPS to Local Coordinate Conversion

The `CircuitLoader` converts GPS coordinates to local Cartesian coordinates:

```javascript
// In circuit-loader.js
convertGPSToLocal(lon, lat, refLon, refLat) {
  const R = 6371000; // Earth radius in meters
  const dLon = (lon - refLon) * Math.PI / 180;
  const dLat = (lat - refLat) * Math.PI / 180;
  
  const x = R * dLon * Math.cos(refLat * Math.PI / 180);
  const z = R * dLat;
  
  return { x, z };
}
```

**Process:**
1. Use first coordinate as reference point (0, 0)
2. Convert all subsequent points relative to reference
3. Result: Track points in meters from start/finish line

### 3. Track Centerline Processing

The raw GPS trace is processed to create a smooth centerline:

1. **Deduplication:** Remove points < 0.5m apart
2. **Smoothing:** 3-pass moving average filter
3. **Resampling:** Ensure even spacing (~2-3m between points)
4. **Closure:** Ensure track forms a complete loop

### 4. Track Boundaries

From the centerline, left and right boundaries are calculated:

```javascript
// For each centerline point
const angle = atan2(next.z - curr.z, next.x - curr.x);
const perpAngle = angle + PI/2;

// Left boundary (inside of track)
leftX = centerX + cos(perpAngle) * (trackWidth/2);
leftZ = centerZ + sin(perpAngle) * (trackWidth/2);

// Right boundary (outside of track)
rightX = centerX - cos(perpAngle) * (trackWidth/2);
rightZ = centerZ - sin(perpAngle) * (trackWidth/2);
```

**Track Width:**
- Standard: 14 meters
- Varies by circuit (12-16m)
- Can be specified in GeoJSON properties

### 5. Starting Position Calculation

**Start/Finish Line:**
- Defined by first and last points of centerline
- Should be on a straight section
- Perpendicular to track direction

**Grid Positions:**

```javascript
getStartPosition(gridPosition = 1) {
  const startStraight = this.findStartStraight();
  const spacing = 8; // meters between grid slots
  const row = Math.floor((gridPosition - 1) / 2);
  const side = (gridPosition - 1) % 2; // 0 = left, 1 = right
  
  const distance = row * spacing;
  const lateralOffset = side === 0 ? -2 : 2; // Stagger by 4m
  
  return this.getPositionAtDistance(distance, lateralOffset);
}
```

**Grid Layout:**
- 24 positions (12 rows × 2 columns)
- 8 meters between rows
- Staggered formation (right side 4m ahead)
- Pole position on racing line side

### 6. Starting Angle

The starting angle is calculated from the track direction at the start line:

```javascript
getStartAngle() {
  const p1 = this.points[0];
  const p2 = this.points[1];
  return Math.atan2(p2.z - p1.z, p2.x - p1.x);
}
```

This ensures cars face down the start straight.

## Coordinate Systems

### GeoJSON (Input)
- **Format:** WGS84 GPS coordinates
- **Units:** Degrees (longitude, latitude)
- **Order:** [longitude, latitude, elevation?]
- **Range:** lon: -180 to 180, lat: -90 to 90

### Local Cartesian (Processing)
- **Origin:** First track point (start/finish line)
- **Units:** Meters
- **X axis:** East (+) / West (-)
- **Z axis:** North (+) / South (-)
- **Y axis:** Elevation (meters above sea level)

### Three.js World (Rendering)
- **Origin:** Same as local Cartesian
- **Units:** Meters (1 unit = 1 meter)
- **X axis:** Right (+) / Left (-) on screen
- **Y axis:** Up (+) / Down (-) (height)
- **Z axis:** Out of screen (-) / Into screen (+)
- **Note:** In top-down view, Z appears as vertical

### Screen Space (Top-Down View)
- **X:** Horizontal (left/right)
- **Z:** Vertical (up/down) - appears as Y on screen
- **Y:** Height (not visible in top-down)

## Track Features from GeoJSON

### Required Features

**Track Centerline:**
```json
{
  "type": "Feature",
  "properties": {
    "name": "Circuit Centerline",
    "type": "track"
  },
  "geometry": {
    "type": "LineString",
    "coordinates": [...]
  }
}
```

### Optional Features

**Pit Lane:**
```json
{
  "type": "Feature",
  "properties": {
    "type": "pitlane",
    "referenceLine": "center",
    "width": 10,
    "speedLimit": 80
  },
  "geometry": {
    "type": "LineString",
    "coordinates": [...]
  }
}
```

**DRS Zones:**
```json
{
  "type": "Feature",
  "properties": {
    "type": "drs_zone",
    "detection": 1234.5,
    "activation": 1456.7,
    "deactivation": 2100.3
  }
}
```

**Track Boundaries:**
```json
{
  "type": "Feature",
  "properties": {
    "type": "boundary",
    "side": "left"
  },
  "geometry": {
    "type": "LineString",
    "coordinates": [...]
  }
}
```

## Elevation Data

If GeoJSON includes elevation (3rd coordinate):

```json
[9.281223, 45.618975, 162.5]  // lon, lat, elevation in meters
```

**Processing:**
1. Extract elevation for each point
2. Smooth elevation profile (remove GPS noise)
3. Calculate gradients between points
4. Apply to 3D mesh vertices

**Without Elevation:**
- All points set to Y=0
- Flat track (suitable for many circuits)

## Circuit Metadata

GeoJSON properties can include:

```json
{
  "properties": {
    "name": "Example Circuit",
    "location": "Example City",
    "length": 5793,
    "laps": 53,
    "direction": "clockwise",
    "downforce": "low",
    "trackWidth": 14,
    "pitLaneLength": 380
  }
}
```

## Validation

### Track Quality Checks

1. **Closure:** First and last points should be within 5m
2. **Length:** Calculated length should match metadata (±5%)
3. **Self-intersection:** Track should not cross itself (except figure-8)
4. **Minimum radius:** No corners tighter than 8m radius
5. **Maximum gradient:** Elevation changes should be reasonable (<15%)

### Common Issues

**Gaps in track:**
- Cause: GPS signal loss or sparse points
- Fix: Interpolate missing sections

**Jagged corners:**
- Cause: GPS noise or insufficient points
- Fix: Increase smoothing or manually edit

**Wrong start position:**
- Cause: First point not on start straight
- Fix: Rotate point array or edit GeoJSON

## Tools

### Visualizing Track Data

**track-view.html:**
- Loads GeoJSON and displays 2D map
- Shows waypoints, boundaries, pit lane
- Useful for debugging track issues

**Usage:**
```bash
# Open in browser
open track-view.html?track=monza
```

### Converting Real-World Data

See `SIM_COORDINATE_VERIFICATION.md` for:
- Converting GPS coordinates to sim coordinates
- Projecting landmarks onto track
- Verifying surface alignment

## Example: Loading a Circuit

```javascript
import { CircuitLoader } from './circuit-loader.js';

const loader = new CircuitLoader();
const response = await fetch('circuits/monza.geojson');
const geojson = await response.json();

const circuit = loader.parseGeoJSON(geojson);

console.log('Track points:', circuit.points.length);
console.log('Track length:', circuit.length.toFixed(0), 'm');
console.log('Start position:', circuit.getStartPosition());
console.log('Start angle:', circuit.getStartAngle());
```

## Performance Considerations

### Point Density

- **Too sparse (< 1m):** Jagged appearance, poor AI
- **Optimal:** 2-3 meters between points
- **Too dense (> 0.5m):** Wasted memory, slower processing

**Typical circuits:**
- 5 km track ≈ 2,000 points
- 7 km track ≈ 2,800 points

### Memory Usage

Per circuit:
- Points: ~2,000 × 3 coords × 8 bytes = 48 KB
- Boundaries: ~4,000 points = 96 KB
- Metadata: ~10 KB
- **Total:** ~150 KB per circuit (negligible)

## Future Improvements

1. **Automatic track generation** from satellite imagery
2. **Crowd-sourced** circuit corrections
3. **Laser scan import** for millimeter accuracy
4. **Dynamic track evolution** (rubber buildup, marbles)
5. **Multiple layouts** per venue (short circuits, chicanes)
