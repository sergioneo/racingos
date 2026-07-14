# Track Design Guide

## Coordinate System

Three.js uses a **right-handed coordinate system**:
- **X axis**: Left (-) to Right (+) on screen
- **Y axis**: Down (-) to Up (+) on screen (height)
- **Z axis**: Out of screen (-) to Into screen (+) - but in top-down view, Z is up/down

**Important**: In our top-down camera view:
- X = horizontal (left/right on screen)
- Z = vertical (up/down on screen) 
- Y = height (out of screen toward viewer)

## Track Piece Types

### 1. Straights (PlaneGeometry)

```javascript
const straight = new THREE.PlaneGeometry(width, length);
```
- **width**: Along X axis (track width, typically 14m)
- **length**: Along Z axis (straight length)
- **Rotation**: `rotation.x = -Math.PI/2` (lay flat on ground)
- **Position**: `position.set(x, y, z)` where y=0.015 (slightly above ground)

**Example - Main straight:**
```javascript
// 180m long, 14m wide, centered at origin, at bottom of circuit
const mainStraight = new THREE.Mesh(
  new THREE.PlaneGeometry(14, 180),
  trackMaterial
);
mainStraight.rotation.x = -Math.PI/2;
mainStraight.position.set(0, 0.015, -90);
```

### 2. Corners (RingGeometry)

```javascript
const corner = new THREE.RingGeometry(innerRadius, outerRadius, segments, 1, 0, angle);
```

**Parameters:**
- **innerRadius**: Inside of corner (e.g., 20m)
- **outerRadius**: innerRadius + trackWidth (e.g., 34m for 14m wide track)
- **segments**: Smoothness (32-64 recommended)
- **angle**: Corner angle in radians (PI/2 = 90°, PI = 180°)

**Rotation:** `rotation.x = -Math.PI/2` (lay flat)

**Positioning:** Corner center is at mesh position. The corner extends from innerRadius to outerRadius.

**Example - 90° right-hander:**
```javascript
// 90° right corner, 20m inner radius, 14m wide
const corner = new THREE.Mesh(
  new THREE.RingGeometry(20, 34, 32, 1, 0, -Math.PI/2),
  trackMaterial
);
corner.rotation.x = -Math.PI/2;
corner.position.set(50, 0.015, -100);
```

### 3. Chicanes (Multiple Pieces)

Chicanes are built from multiple short straights and corners:

```javascript
// Left-right chicane
const entry = new THREE.PlaneGeometry(14, 30);  // Entry straight
const leftCorner = new THREE.RingGeometry(8, 22, 16, 1, 0, Math.PI/3);  // Left kink
const rightCorner = new THREE.RingGeometry(8, 22, 16, 1, 0, -Math.PI/3); // Right kink
const exit = new THREE.PlaneGeometry(14, 30);   // Exit straight
```

## Track Width Standards

- **Standard width:** 14 meters
- **Narrow sections:** 12 meters (street circuits, chicanes)
- **Wide sections:** 16-18 meters (start/finish straight, overtaking zones)
- **Pit lane:** 8-10 meters

## Corner Radius Guidelines

### Hairpins (180°)
- **Inner radius:** 8-12m
- **Typical speed:** 60-80 km/h
- **Examples:** Monaco Hairpin, La Source (Spa)

### Medium-speed corners (90°)
- **Inner radius:** 20-35m
- **Typical speed:** 120-180 km/h
- **Examples:** Most standard corners

### Fast sweepers (60-90°)
- **Inner radius:** 50-100m
- **Typical speed:** 200-280 km/h
- **Examples:** Copse (Silverstone), 130R (Suzuka)

### Chicanes
- **Kink radius:** 8-15m
- **Straight between:** 10-20m
- **Typical speed:** 80-120 km/h

## Elevation Changes

Add elevation for more interesting circuits:

```javascript
// Uphill straight
const straight = new THREE.Mesh(geometry, material);
straight.rotation.x = -Math.PI/2 + 0.05;  // Slight upward tilt
```

**Typical gradients:**
- **Mild:** 2-3% (barely noticeable)
- **Moderate:** 5-8% (clearly visible)
- **Steep:** 10-15% (dramatic, like Eau Rouge)

## Trackside Objects

### Barriers

Place barriers at track edges:

```javascript
// Tire barrier
const barrier = new THREE.Mesh(
  new THREE.BoxGeometry(2, 1.5, 10),
  tireMaterial
);
barrier.position.set(trackEdgeX, 0.75, z);
```

**Barrier types:**
- **Tire walls:** Chicanes, high-risk corners
- **Armco:** Standard corners
- **TecPro/Safe barriers:** High-speed corners
- **Concrete:** Street circuits, very close to track

### Kerbs

Raised kerbs at corner apex and exit:

```javascript
const kerb = new THREE.Mesh(
  new THREE.BoxGeometry(2, 0.05, 10),
  kerbMaterial  // Red/white striped
);
kerb.position.set(apexX, 0.025, apexZ);
```

### Runoff Areas

Asphalt or gravel runoff outside corners:

```javascript
const runoff = new THREE.Mesh(
  new THREE.PlaneGeometry(30, 40),
  runoffMaterial
);
runoff.rotation.x = -Math.PI/2;
runoff.position.set(cornerX + 25, 0.01, cornerZ);
```

**Runoff types:**
- **Asphalt:** Modern circuits, allows recovery
- **Gravel:** Traditional, penalizes mistakes
- **Grass:** Old circuits, low grip

## Pit Lane

### Layout

Standard pit lane design:
- **Entry:** Tapers from track, 50-80m deceleration zone
- **Pit boxes:** 24 boxes, 8m wide each, 5m spacing
- **Fast lane:** 6-8m wide, parallel to pit boxes
- **Exit:** Merges back to track after final corner

### Speed Limit

- **Pit lane limit:** 80 km/h (enforced)
- **Entry/exit:** No limit, but must be safe

## Start/Finish Straight

Design considerations:
- **Length:** 400-800m (allows slipstream battles)
- **Width:** 16-18m (side-by-side racing)
- **Grid:** 24 positions, 8m spacing, staggered
- **Pit exit:** Should merge before Turn 1 or after final corner

## Overtaking Zones

Design corners to promote overtaking:

### Heavy Braking Zones
- Long straight (600m+) → Hairpin or 90° corner
- Example: Monza T1, Spa Bus Stop

### Multiple Lines
- Wide entry, late apex allows inside/outside lines
- Example: Bahrain T1, Austin T12

### DRS Zones
- Detection point before straight
- Activation zone on straight (600-900m)
- Deactivation before braking zone

## Track Limits

Define legal track boundaries:

- **White lines:** Track edge
- **Kerbs:** Usually allowed (2 wheels must stay on track or kerb)
- **Runoff:** Off-track, lap time may be invalidated

## Performance Considerations

### Optimization Tips

1. **Merge geometries** where possible to reduce draw calls
2. **Use instancing** for repeated objects (barriers, tires)
3. **LOD (Level of Detail)** for distant objects
4. **Texture atlasing** to reduce material switches

### Polygon Budget

- **Track surface:** < 5,000 triangles
- **Barriers:** < 10,000 triangles  
- **Buildings:** < 20,000 triangles (with LOD)
- **Total scene:** < 100,000 triangles for 60 FPS

## Testing Checklist

Before finalizing a track:

- [ ] AI can complete clean laps
- [ ] No barrier gaps or holes
- [ ] Pit lane entry/exit works correctly
- [ ] Starting grid positions are valid
- [ ] Track limits are reasonable
- [ ] Performance is acceptable (60 FPS)
- [ ] Visual quality is consistent
- [ ] All marshal posts and safety features placed

## Example: Simple Circuit

```javascript
function createSimpleCircuit(scene) {
  const trackGroup = new THREE.Group();
  
  // Start/finish straight (200m)
  const straight1 = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 200),
    trackMaterial
  );
  straight1.rotation.x = -Math.PI/2;
  straight1.position.set(0, 0.015, -100);
  trackGroup.add(straight1);
  
  // Turn 1: 90° right (medium speed)
  const t1 = new THREE.Mesh(
    new THREE.RingGeometry(25, 39, 32, 1, 0, -Math.PI/2),
    trackMaterial
  );
  t1.rotation.x = -Math.PI/2;
  t1.position.set(100, 0.015, -200);
  trackGroup.add(t1);
  
  // Back straight (300m)
  const straight2 = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 300),
    trackMaterial
  );
  straight2.rotation.x = -Math.PI/2;
  straight2.rotation.z = Math.PI/2;
  straight2.position.set(250, 0.015, -150);
  trackGroup.add(straight2);
  
  // Hairpin (180°)
  const hairpin = new THREE.Mesh(
    new THREE.RingGeometry(10, 24, 32, 1, Math.PI/2, Math.PI),
    trackMaterial
  );
  hairpin.rotation.x = -Math.PI/2;
  hairpin.position.set(250, 0.015, 50);
  trackGroup.add(hairpin);
  
  // Return to start
  const straight3 = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 200),
    trackMaterial
  );
  straight3.rotation.x = -Math.PI/2;
  straight3.position.set(100, 0.015, 50);
  trackGroup.add(straight3);
  
  scene.add(trackGroup);
  return trackGroup;
}
```

## Resources

- Real circuit maps for reference
- Onboard videos for elevation and camber
- Satellite imagery for accurate layouts
- Track databases for corner names and characteristics
