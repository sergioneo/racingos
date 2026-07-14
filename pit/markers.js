import * as THREE from 'three';

function getBoxFrame(pitLane, box) {
  const distance = box.distance ?? 0;
  const sample = pitLane._getLaneEdgesAtDistance
    ? pitLane._getLaneEdgesAtDistance(distance)
    : null;
  const ahead = pitLane._getPositionAtDistance
    ? pitLane._getPositionAtDistance(Math.min(pitLane.totalLength || distance, distance + 2))
    : null;
  const behind = pitLane._getPositionAtDistance
    ? pitLane._getPositionAtDistance(Math.max(0, distance - 2))
    : null;

  let heading = 0;
  if (ahead && behind) {
    heading = Math.atan2(ahead.z - behind.z, ahead.x - behind.x);
  }

  return {
    heading,
    center: sample
      ? pitLane._lerpPoint(sample.separator, sample.outer, 0.5)
      : box.position,
  };
}

// Create a 3D marker above a pit box to guide the player
export function createPitBoxMarker(boxIndex, scene, color = 0x00ff00) {
  const box = this.pitBoxes[boxIndex];
  if (!box) return null;

  this._pitMarkerScene = scene;
  const frame = getBoxFrame(this, box);
  const group = new THREE.Group();
  group.name = 'PIT_BOX_MARKER';
  group.userData.subsystem = 'pit';
  
  // Floating cone/arrow pointing down
  const coneGeo = new THREE.ConeGeometry(1.2, 2.5, 8);
  const coneMat = new THREE.MeshBasicMaterial({ 
    color: color,
    transparent: true,
    opacity: 0.85
  });
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.position.set(box.position.x, box.position.y + 4, box.position.z);
  cone.rotation.x = Math.PI; // Point down
  group.add(cone);
  
  // Pulsing ring on ground
  const ringGeo = new THREE.RingGeometry(2, 2.5, 16);
  const ringMat = new THREE.MeshBasicMaterial({
    color: color,
    transparent: true,
    opacity: 0.6,
    side: THREE.DoubleSide
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.set(box.position.x, box.position.y + 0.05, box.position.z);
  ring.rotation.x = -Math.PI / 2;
  group.add(ring);
  
  // Pit box number sign
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 80px Arial';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText((boxIndex + 1).toString(), 64, 64);
  
  const texture = new THREE.CanvasTexture(canvas);
  const signMat = new THREE.MeshBasicMaterial({ 
    map: texture,
    transparent: true,
    opacity: 0.9
  });
  const signGeo = new THREE.PlaneGeometry(1.5, 1.5);
  const sign = new THREE.Mesh(signGeo, signMat);
  sign.position.set(box.position.x, box.position.y + 2.5, box.position.z);
  sign.rotation.y = -frame.heading + Math.PI / 2;
  group.add(sign);
  
  group.visible = false;
  scene.add(group);
  
  return {
    group,
    cone,
    ring,
    sign,
    boxIndex,
    update: (dt, distance) => {
      // Bobbing animation
      cone.position.y = box.position.y + 4 + Math.sin(Date.now() * 0.003) * 0.3;
      // Slow rotation
      cone.rotation.y += dt * 0.5;
      // Pulsing ring
      const scale = 1 + Math.sin(Date.now() * 0.004) * 0.15;
      ring.scale.set(scale, scale, 1);
      // Distance-based opacity
      const opacity = Math.max(0, Math.min(1, (100 - distance) / 60));
      coneMat.opacity = opacity * 0.85;
      ringMat.opacity = opacity * 0.6;
      signMat.opacity = opacity * 0.9;
    }
  };
}

// Highlight a specific pit box with team color
export function highlightPitBox(boxIndex, color = 0xff8000) {
  const box = this.pitBoxes[boxIndex];
  if (!box) return;

  box.highlightColor = color;
  box.isHighlighted = true;

  const scene = this._pitMarkerScene;
  if (!scene) return;

  if (box.highlightMesh) {
    scene.remove(box.highlightMesh);
    box.highlightMesh.geometry.dispose();
    box.highlightMesh.material.dispose();
  }

  const frame = getBoxFrame(this, box);
  const highlightGeo = new THREE.BoxGeometry(6, 0.025, 4.5);
  const highlightMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
  });
  const highlight = new THREE.Mesh(highlightGeo, highlightMat);
  highlight.position.set(frame.center.x, (frame.center.y || 0) + 0.075, frame.center.z);
  highlight.rotation.y = -frame.heading;
  highlight.renderOrder = 5;
  scene.add(highlight);
  box.highlightMesh = highlight;
}

// Get distance from a point to a specific pit box
export function getDistanceToPitBox(x, z, boxIndex) {
  const box = this.pitBoxes[boxIndex];
  if (!box) return Infinity;
  
  const dx = box.position.x - x;
  const dz = box.position.z - z;
  return Math.sqrt(dx * dx + dz * dz);
}

// Create stopping zone visualization
export function createStoppingZone(boxIndex, scene) {
  const box = this.pitBoxes[boxIndex];
  if (!box) return null;

  this._pitMarkerScene = scene;
  const frame = getBoxFrame(this, box);
  const group = new THREE.Group();
  group.name = 'PIT_STOP_ZONE';
  group.userData.subsystem = 'pit';
  
  // Stopping box (6m long by 4m wide), aligned to the pit-lane direction.
  const boxGeo = new THREE.BoxGeometry(6, 0.03, 4);
  const boxMat = new THREE.MeshBasicMaterial({
    color: 0x00ff00,
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
  });
  const boxMesh = new THREE.Mesh(boxGeo, boxMat);
  boxMesh.position.set(frame.center.x, (frame.center.y || 0) + 0.08, frame.center.z);
  boxMesh.rotation.y = -frame.heading;
  boxMesh.renderOrder = 6;
  group.add(boxMesh);
  
  // Border
  const borderGeo = new THREE.EdgesGeometry(boxGeo);
  const borderMat = new THREE.LineBasicMaterial({ 
    color: 0x00ff00,
    transparent: true,
    opacity: 0.8
  });
  const border = new THREE.LineSegments(borderGeo, borderMat);
  border.position.copy(boxMesh.position);
  border.rotation.copy(boxMesh.rotation);
  border.renderOrder = 7;
  group.add(border);
  
  group.visible = false;
  scene.add(group);
  
  return {
    group,
    boxMesh,
    boxMat,
    borderMat,
    update: (distance, state) => {
      if (state !== 'STOPPING') {
        group.visible = false;
        return;
      }
      
      group.visible = true;
      
      // Color based on distance
      if (distance > 10) {
        boxMat.color.setHex(0x00ff00); // Green
        borderMat.color.setHex(0x00ff00);
      } else if (distance > 5) {
        boxMat.color.setHex(0xffff00); // Yellow
        borderMat.color.setHex(0xffff00);
      } else {
        boxMat.color.setHex(0xff0000); // Red
        borderMat.color.setHex(0xff0000);
      }
    }
  };
}
