import * as THREE from 'three';

export function toggleRacingLine() {
  this.racingLineVisible = !this.racingLineVisible;
  
  if (this.racingLineVisible) {
    this.createRacingLineVisualization();
  } else {
    this.removeRacingLineVisualization();
  }
}

export function createRacingLineVisualization() {
  if (this.racingLineMesh) {
    this.removeRacingLineVisualization();
  }

  // Ensure racing line exists - create it if needed for solo practice
  if (!this.racingLine) {
    this.generateRacingLineForSoloPractice();
  }

  if (!this.racingLine || !this.racingLine.waypoints) {
    console.warn('No racing line data available');
    return;
  }

  const waypoints = this.racingLine.waypoints;
  const points = [];
  
  // Create points array from waypoints with elevation
  // Sample every point for maximum accuracy
  for (let i = 0; i < waypoints.length; i++) {
    const wp = waypoints[i];
    const elevation = this.track.getElevationAt ? 
      this.track.getElevationAt(wp.x, wp.z) : { y: 0 };
    // Position above track surface for clear visibility
    points.push(new THREE.Vector3(wp.x, elevation.y + 0.15, wp.z));
  }
  
  // Close the loop
  if (points.length > 0) {
    points.push(points[0].clone());
  }

  // Create a smooth curve from the points
  const curve = new THREE.CatmullRomCurve3(points, true);
  curve.tension = 0.2; // Tighter curves for more accurate line following
  
  const tubularSegments = Math.min(points.length * 2, 3000);
  const radius = 0.4; // Increased for better visibility
  const radialSegments = 8;
  
  const geometry = new THREE.TubeGeometry(curve, tubularSegments, radius, radialSegments, true);
  
  // Create gradient material based on speed
  const colors = [];
  const color = new THREE.Color();
  
  const positions = geometry.attributes.position;
  const vertexCount = positions.count;
  
  // Color by segment based on target speeds if available
  if (this.racingLine.targetSpeeds) {
    const speeds = this.racingLine.targetSpeeds;
    const maxSpeed = Math.max(...speeds);
    const minSpeed = Math.min(...speeds);
    const speedRange = maxSpeed - minSpeed || 1;
    
    for (let i = 0; i < vertexCount; i++) {
      // Determine which waypoint this vertex is closest to
      const t = (i / vertexCount) * speeds.length;
      const idx = Math.floor(t) % speeds.length;
      const speed = speeds[idx];
      const normalizedSpeed = (speed - minSpeed) / speedRange;
      
      // Color coding (vibrant, high contrast):
      // Cyan = very high speed (straights)
      // Lime Green = high speed
      // Yellow = medium speed
      // Orange = slow-medium
      // Red = very slow (hairpins/chicanes)
      if (normalizedSpeed > 0.8) {
        // Very high speed - Bright Cyan
        color.setRGB(0, 1, 1);
      } else if (normalizedSpeed > 0.6) {
        // High speed - Lime Green
        color.setRGB(0.2, 1, 0);
      } else if (normalizedSpeed > 0.4) {
        // Medium speed - Yellow
        color.setRGB(1, 1, 0);
      } else if (normalizedSpeed > 0.2) {
        // Slow-medium - Orange
        color.setRGB(1, 0.5, 0);
      } else {
        // Very slow - Bright Red
        color.setRGB(1, 0, 0);
      }
      
      colors.push(color.r, color.g, color.b);
    }
  } else {
    // Default cyan color
    for (let i = 0; i < vertexCount; i++) {
      colors.push(0, 1, 1);
    }
  }
  
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: false,
    opacity: 1.0,
    side: THREE.DoubleSide
  });
  
  this.racingLineMesh = new THREE.Mesh(geometry, material);
  this.racingLineMesh.renderOrder = 10; // Higher render order to stay on top
  this.scene.add(this.racingLineMesh);
  
  // Removed glow effect - was creating "force field" appearance
  this.racingLineGlow = null;
  
  // Add waypoint markers for braking zones (optional, subtle)
  this.createBrakingZoneMarkers();
}

export function createBrakingZoneMarkers() {
  if (!this.racingLine || !this.racingLine.targetSpeeds || !this.racingLine.waypoints) return;
  
  const speeds = this.racingLine.targetSpeeds;
  const waypoints = this.racingLine.waypoints;
  const markers = new THREE.Group();
  
  // Find significant deceleration points
  for (let i = 1; i < speeds.length; i++) {
    const prevSpeed = speeds[i - 1];
    const currSpeed = speeds[i];
    const decel = prevSpeed - currSpeed;
    
    // Significant braking zone (deceleration > 15 m/s between waypoints)
    if (decel > 15) {
      const wp = waypoints[i];
      const elevation = this.track.getElevationAt ? 
        this.track.getElevationAt(wp.x, wp.z) : { y: 0 };
      
      // Create small cone marker
      const coneGeo = new THREE.ConeGeometry(0.3, 0.8, 4);
      const coneMat = new THREE.MeshBasicMaterial({ 
        color: 0xff4400, 
        transparent: true, 
        opacity: 0.6 
      });
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(wp.x, elevation.y + 0.4, wp.z);
      cone.rotation.x = Math.PI;
      markers.add(cone);
    }
  }
  
  if (markers.children.length > 0) {
    this.racingLineMarkers = markers;
    this.scene.add(markers);
  }
}

export function removeRacingLineVisualization() {
  if (this.racingLineMesh) {
    this.scene.remove(this.racingLineMesh);
    this.racingLineMesh.geometry.dispose();
    this.racingLineMesh.material.dispose();
    this.racingLineMesh = null;
  }
  
  if (this.racingLineGlow) {
    this.scene.remove(this.racingLineGlow);
    this.racingLineGlow.geometry.dispose();
    this.racingLineGlow.material.dispose();
    this.racingLineGlow = null;
  }
  
  if (this.racingLineMarkers) {
    this.scene.remove(this.racingLineMarkers);
    this.racingLineMarkers.children.forEach(child => {
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    });
    this.racingLineMarkers = null;
  }
}

export async function generateRacingLineForSoloPractice() {
  // Generate racing line for solo practice mode (no AI cars)
  const { createRacingLine, evaluateLine } = await import('../ai/index.js');
  
  const curvatures = this.track.circuitLoader.computeCurvature(this.track.points);
  const trackId = this.selectedTrack?.id || 'monza';
  this.racingLine = await createRacingLine(this.track.points, curvatures, this.track.barrierColliders, { 
    verbose: false,
    trackId: trackId,
    trackLimits: {
      leftPoints: this.track.leftPoints,
      rightPoints: this.track.rightPoints,
    }
  });
  
  // Phase 1: Evaluate the racing line
  const evaluation = evaluateLine(this.racingLine, this.track.barrierColliders, null, {
    trackLimits: {
      leftPoints: this.track.leftPoints,
      rightPoints: this.track.rightPoints,
    }
  });
  console.log('=== Racing Line Evaluation (Solo Practice) ===');
  console.log(`Lap Time: ${evaluation.lapTime.toFixed(3)}s`);
  console.log(`Avg Speed: ${(evaluation.avgSpeed * 3.6).toFixed(1)} km/h`);
  console.log(`Max Speed: ${(evaluation.maxSpeed * 3.6).toFixed(1)} km/h`);
  console.log(`Min Speed: ${(evaluation.minSpeed * 3.6).toFixed(1)} km/h`);
  console.log(`Total Score: ${evaluation.totalScore.toFixed(3)}`);
  console.log(`Penalties:`, evaluation.penalties);
  console.log(`Waypoints: ${evaluation.waypointCount}, Length: ${evaluation.totalLength.toFixed(0)}m`);
  
  // Also import findNearestWaypoint for waypoint tracking
  const { findNearestWaypoint } = await import('../ai/index.js');
  this.findNearestWaypoint = findNearestWaypoint;
  
  // Initialize player waypoint
  if (this.findNearestWaypoint && this.racingLine) {
    const n = this.racingLine.waypoints.length;
    const searchLimit = Math.floor(n * 0.1);
    let bestWp = 0;
    let bestDist = Infinity;
    for (let i = 0; i < searchLimit; i++) {
      const wp = this.racingLine.waypoints[i];
      const dx = this.car.position.x - wp.x;
      const dz = this.car.position.z - wp.z;
      const dist = dx * dx + dz * dz;
      if (dist < bestDist) {
        bestDist = dist;
        bestWp = i;
      }
    }
    this.playerWaypoint = bestWp;
  }
}
