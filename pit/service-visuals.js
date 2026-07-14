import * as THREE from 'three';

// Replicates getBoxFrame from markers.js — pitLane helpers needed here too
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

// Convert local (forward, right) offsets to world position given a lane centerline point + heading
function localToWorld(cx, cy, cz, heading, forward, right) {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  return {
    x: cx + forward * cos - right * sin,
    y: cy,
    z: cz + forward * sin + right * cos,
  };
}

function createLimb(start, end, radius, material) {
  const sx = start.x;
  const sy = start.y;
  const sz = start.z;
  const ex = end.x;
  const ey = end.y;
  const ez = end.z;
  const dx = ex - sx;
  const dy = ey - sy;
  const dz = ez - sz;
  const length = Math.max(0.001, Math.hypot(dx, dy, dz));
  const geo = new THREE.CylinderGeometry(radius, radius, length, 6);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set((sx + ex) * 0.5, (sy + ey) * 0.5, (sz + ez) * 0.5);
  mesh.quaternion.setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(dx / length, dy / length, dz / length)
  );
  return mesh;
}

function createCrewFigure(pos, suitColor, helmetColor, heading, pose = 0) {
  const group = new THREE.Group();
  group.name = 'PIT_SERVICE_CREW';
  group.userData.subsystem = 'pit';
  group.position.set(pos.x, pos.y, pos.z);
  group.rotation.y = -heading + Math.PI / 2;

  const bodyGeo = new THREE.CapsuleGeometry(0.18, 0.62, 4, 8);
  const bodyMat = new THREE.MeshBasicMaterial({ color: suitColor, transparent: true, opacity: 1 });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.set(0, 0.82, 0);
  body.scale.set(0.85, 1, 0.55);
  group.add(body);

  const headGeo = new THREE.SphereGeometry(0.19, 10, 8);
  const headMat = new THREE.MeshBasicMaterial({ color: helmetColor, transparent: true, opacity: 1 });
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.set(0, 1.52, 0);
  group.add(head);

  const visorMat = new THREE.MeshBasicMaterial({ color: 0x101820, transparent: true, opacity: 0.9 });
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.07, 0.025), visorMat);
  visor.position.set(0, 1.54, -0.17);
  group.add(visor);

  const stripeMat = new THREE.MeshBasicMaterial({ color: helmetColor, transparent: true, opacity: 0.95 });
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.5, 0.025), stripeMat);
  stripe.position.set(0, 0.92, -0.15);
  group.add(stripe);

  const limbMat = new THREE.MeshBasicMaterial({ color: suitColor, transparent: true, opacity: 1 });
  const gloveMat = new THREE.MeshBasicMaterial({ color: 0xf0f0f0, transparent: true, opacity: 1 });
  const footMat = new THREE.MeshBasicMaterial({ color: 0x050508, transparent: true, opacity: 1 });

  const crouch = pose % 2 === 0;
  const armDrop = crouch ? 0.34 : 0.18;
  group.add(createLimb({ x: -0.18, y: 1.1, z: 0 }, { x: -0.42, y: 0.84 - armDrop, z: -0.18 }, 0.045, limbMat));
  group.add(createLimb({ x: 0.18, y: 1.1, z: 0 }, { x: 0.42, y: 0.84 - armDrop, z: -0.18 }, 0.045, limbMat));
  group.add(createLimb({ x: -0.1, y: 0.32, z: 0 }, { x: -0.28, y: 0.02, z: -0.14 }, 0.055, limbMat));
  group.add(createLimb({ x: 0.1, y: 0.32, z: 0 }, { x: 0.28, y: 0.02, z: -0.14 }, 0.055, limbMat));

  const leftGlove = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), gloveMat);
  leftGlove.position.set(-0.42, 0.84 - armDrop, -0.18);
  group.add(leftGlove);
  const rightGlove = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), gloveMat);
  rightGlove.position.set(0.42, 0.84 - armDrop, -0.18);
  group.add(rightGlove);

  const leftFoot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.14), footMat);
  leftFoot.position.set(-0.3, 0.03, -0.2);
  group.add(leftFoot);
  const rightFoot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.06, 0.14), footMat);
  rightFoot.position.set(0.3, 0.03, -0.2);
  group.add(rightFoot);

  const toolMat = new THREE.MeshBasicMaterial({ color: 0x2f3640, transparent: true, opacity: 1 });
  const tool = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.34), toolMat);
  tool.position.set(pose % 2 === 0 ? -0.46 : 0.46, 0.5, -0.27);
  group.add(tool);

  return {
    group,
    materials: [bodyMat, headMat, visorMat, stripeMat, limbMat, gloveMat, footMat, toolMat],
  };
}

// Create all pit service crew visuals for one car's box.
// Called as a method on PitLane (this = pitLane instance).
export function createPitServiceCrew(boxIndex, scene, teamColor = 0xff8000) {
  const box = this.pitBoxes[boxIndex];
  if (!box || !scene) return null;

  const frame = getBoxFrame(this, box);
  const cx = frame.center.x;
  const cy = frame.center.y || 0;
  const cz = frame.center.z;
  const h = frame.heading;
  const lp = (fwd, rt) => localToWorld(cx, cy, cz, h, fwd, rt);

  const root = new THREE.Group();
  root.name = 'PIT_SERVICE_VISUALS';
  root.userData.subsystem = 'pit';
  const SUIT_COLOR = 0x0d0d1a;

  // --- Crew members at each corner, kept clear of the car path ---
  const crewDefs = [
    lp( 1.45, -2.25), // front-left tire
    lp( 1.45,  2.25), // front-right tire
    lp(-1.45, -2.25), // rear-left tire
    lp(-1.45,  2.25), // rear-right tire
    lp(-2.8,   2.55), // rear jack operator, offset to side
  ];

  const crewMeshes = [];
  crewDefs.forEach((pos, index) => {
    const { group, materials } = createCrewFigure(pos, SUIT_COLOR, teamColor, h, index);
    root.add(group);
    crewMeshes.push({ group, materials });
  });

  // --- Spinning wheel-gun rings at each wheel ---
  const wheelDefs = [
    lp( 1.9, -0.95),
    lp( 1.9,  0.95),
    lp(-1.9, -0.95),
    lp(-1.9,  0.95),
  ];

  const wheelRings = [];
  for (const pos of wheelDefs) {
    const ringGeo = new THREE.TorusGeometry(0.33, 0.055, 6, 12);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffaa00,
      transparent: true,
      opacity: 0.95,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.set(pos.x, pos.y + 0.33, pos.z);
    // Orient ring to spin around the axle axis (perpendicular to pit lane direction)
    ring.rotation.y = h + Math.PI / 2;
    root.add(ring);
    wheelRings.push({ ring, mat: ringMat, spinAngle: Math.random() * Math.PI * 2 });
  }

  // --- Jack platform under the car ---
  const jackGeo = new THREE.BoxGeometry(4.5, 0.06, 2.0);
  const jackMat = new THREE.MeshBasicMaterial({
    color: 0xff6600,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const jackMesh = new THREE.Mesh(jackGeo, jackMat);
  jackMesh.position.set(cx, cy + 0.04, cz);
  jackMesh.rotation.y = -h;
  jackMesh.renderOrder = 8;
  root.add(jackMesh);

  // --- Lollipop (pole + disc) in front of car ---
  const lollipopWorldPos = lp(3.6, 0);

  const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.2, 6);
  const poleMat = new THREE.MeshBasicMaterial({ color: 0x555555 });
  const poleMesh = new THREE.Mesh(poleGeo, poleMat);
  poleMesh.position.set(lollipopWorldPos.x, lollipopWorldPos.y + 1.1, lollipopWorldPos.z);
  root.add(poleMesh);

  const discGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.07, 12);
  const discMat = new THREE.MeshBasicMaterial({ color: 0xdd0000 });
  const discMesh = new THREE.Mesh(discGeo, discMat);
  discMesh.position.set(lollipopWorldPos.x, lollipopWorldPos.y + 2.15, lollipopWorldPos.z);
  discMesh.rotation.z = Math.PI / 2;
  discMesh.rotation.y = h - Math.PI / 2;
  root.add(discMesh);

  // Canvas text on lollipop face
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  function drawLollipop(text, bgColor) {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 36px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 64, 64);
  }
  drawLollipop('STOP', '#cc0000');

  const lollipopTex = new THREE.CanvasTexture(canvas);
  const lollipopSignGeo = new THREE.PlaneGeometry(0.85, 0.85);
  const lollipopSignMat = new THREE.MeshBasicMaterial({
    map: lollipopTex,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.95,
  });
  const lollipopSign = new THREE.Mesh(lollipopSignGeo, lollipopSignMat);
  lollipopSign.position.set(lollipopWorldPos.x, lollipopWorldPos.y + 2.15, lollipopWorldPos.z);
  // Face perpendicular to pit lane direction (toward the car)
  lollipopSign.rotation.y = h - Math.PI / 2;
  root.add(lollipopSign);

  root.visible = false;
  scene.add(root);

  let released = false;

  return {
    root,

    show() {
      root.visible = true;
      released = false;
    },

    release() {
      if (released) return;
      released = true;
      discMat.color.setHex(0x00bb00);
      drawLollipop('GO', '#009900');
      lollipopTex.needsUpdate = true;
    },

    // progress: 0→1 during service timer. dt in seconds.
    update(dt, progress) {
      if (!root.visible) return;

      // Spin wheel rings fast at start, slow as tire is fitted
      const spinSpeed = released ? 0 : Math.max(1.5, 8.0 * (1 - progress * 0.8));
      for (const wr of wheelRings) {
        wr.spinAngle += dt * spinSpeed;
        wr.ring.rotation.z = wr.spinAngle;
        wr.mat.opacity = released ? 0 : Math.max(0.2, 0.95 - progress * 0.5);
      }

      // Jack platform: pulse slightly during service
      jackMat.opacity = released ? 0.1 : 0.35 + 0.1 * Math.sin(Date.now() * 0.004);

      // Crew: stand back a step as car is released
      const crewFade = released ? 0.4 : 1.0;
      for (const cm of crewMeshes) {
        for (const mat of cm.materials) mat.opacity = crewFade;
      }
    },

    dispose() {
      scene.remove(root);
      lollipopTex.dispose();
      root.traverse(obj => {
        if (obj.isMesh) {
          obj.geometry.dispose();
          if (obj.material.map) obj.material.map.dispose();
          obj.material.dispose();
        }
      });
    },
  };
}
