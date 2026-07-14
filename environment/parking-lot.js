import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SURFACE_LAYERS } from '../layers.js';

function rng(seed = 1) {
  let value = (seed >>> 0) || 1;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 0x100000000;
  };
}

function tagged(mesh, zone, kind) {
  mesh.name = `${zone.name || zone.type}: ${kind}`;
  mesh.userData.parkingLotKit = true;
  mesh.userData.parkingLotKind = kind;
  return mesh;
}

function elevation(renderer, x, z) {
  return renderer.track?.getElevationAt?.(x, z)?.y || 0;
}

function distanceToSegment(x, z, a, b) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq)) : 0;
  return Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t));
}

function isInAuthoredZone(renderer, x, z) {
  for (const zone of renderer._parkingLotExclusionZones || []) {
    if (['parkingLotSurface', 'perimeterParking', 'perimeterFence', 'warehouseRow', 'stadiumLightRow', 'tracksidePropRow'].includes(zone.type)) {
      continue;
    }
    if (Array.isArray(zone.points) && zone.points.length > 1) {
      const clearance = (zone.width || 12) / 2 + 5;
      for (let i = 1; i < zone.points.length; i++) {
        if (distanceToSegment(x, z, zone.points[i - 1], zone.points[i]) < clearance) return true;
      }
      continue;
    }
    if (!Number.isFinite(zone.x) || !Number.isFinite(zone.z)) continue;
    const width = zone.width || zone.length || 30;
    const depth = zone.depth || 24;
    if (Math.abs(x - zone.x) < width / 2 + 5 && Math.abs(z - zone.z) < depth / 2 + 5) return true;
  }
  return false;
}

function isClear(renderer, x, z, clearance = 10) {
  if (renderer.track?.isOnSurface?.(x, z)) return false;
  if (renderer.track?.getDistanceToTrackEdge?.(x, z) < clearance) return false;
  if (renderer._isPitServiceCorridor?.(x, z, clearance)) return false;
  if (isInAuthoredZone(renderer, x, z)) return false;
  return true;
}

function lineSamples(points, spacing = 8) {
  const samples = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.floor(length / spacing));
    const angle = Math.atan2(dz, dx);
    for (let step = 0; step <= steps; step++) {
      const t = step / steps;
      samples.push({ x: a.x + dx * t, z: a.z + dz * t, angle });
    }
  }
  return samples;
}

function mergePlaneDecals(renderer, zone, geos, color, opacity, kind) {
  if (!geos.length) return;
  const merged = mergeGeometries(geos);
  const material = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color),
    transparent: opacity < 1,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -10,
    polygonOffsetUnits: -10,
    side: THREE.DoubleSide,
  });
  const mesh = tagged(new THREE.Mesh(merged, material), zone, kind);
  mesh.renderOrder = 5;
  renderer.scene.add(mesh);
  geos.forEach(geo => geo.dispose());
}

function decalPlane(width, depth, x, z, rotation = 0, y = SURFACE_LAYERS.ROAD_MARKINGS - 0.006) {
  const geo = new THREE.PlaneGeometry(width, depth);
  geo.rotateX(-Math.PI / 2);
  geo.rotateY(-rotation);
  geo.translate(x, y, z);
  return geo;
}

export function addParkingLotSurfaceZone(zone) {
  const random = rng(zone.seed);
  const width = zone.width || 100;
  const depth = zone.depth || 100;
  const rotation = zone.rotation || 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const world = (lx, lz) => ({
    x: zone.x + lx * cos - lz * sin,
    z: zone.z + lx * sin + lz * cos,
  });
  const stallGeos = [];
  const patchGeos = [];
  const jointGeos = [];
  const drainGeos = [];
  const stainGeos = [];

  const stallSpacing = zone.stallSpacing || 3.2;
  const rowSpacing = zone.rowSpacing || 12;
  for (let lz = -depth / 2 + 4; lz < depth / 2 - 4; lz += rowSpacing) {
    for (let lx = -width / 2 + 3; lx < width / 2 - 3; lx += stallSpacing) {
      if (random() < (zone.stallOmission ?? 0.22)) continue;
      const a = world(lx, lz);
      if (!isClear(this, a.x, a.z, 7)) continue;
      const b = world(lx, lz + 5.1);
      stallGeos.push(decalPlane(0.1, 5.1, (a.x + b.x) / 2, (a.z + b.z) / 2, rotation));
    }
  }

  const addRandom = (count, target, minW, maxW, minD, maxD, clearance = 8) => {
    for (let i = 0; i < count; i++) {
      const p = world((random() - 0.5) * width, (random() - 0.5) * depth);
      if (!isClear(this, p.x, p.z, clearance)) continue;
      target.push(decalPlane(
        minW + random() * (maxW - minW),
        minD + random() * (maxD - minD),
        p.x, p.z, rotation + (random() - 0.5) * 0.12
      ));
    }
  };

  const detailScale = zone.detailDensity ?? 1;
  addRandom(Math.floor(width * depth / 1800 * detailScale), patchGeos, 5, 15, 3, 10);
  addRandom(Math.floor(width * depth / 9000 * detailScale), drainGeos, 0.7, 1.1, 0.7, 1.1);
  addRandom(Math.floor(width * depth / 5000 * detailScale), stainGeos, 1, 3.5, 0.5, 2);

  for (let lz = -depth / 2 + 18; lz < depth / 2; lz += 26) {
    const p = world(0, lz);
    jointGeos.push(decalPlane(width * 0.92, 0.055, p.x, p.z, rotation));
  }

  mergePlaneDecals(this, zone, stallGeos, '#d8d8d0', 0.28, 'faded-stalls');
  mergePlaneDecals(this, zone, patchGeos, '#4f514e', 0.24, 'asphalt-patches');
  mergePlaneDecals(this, zone, jointGeos, '#343637', 0.34, 'expansion-joints');
  mergePlaneDecals(this, zone, drainGeos, '#303235', 0.58, 'drains');
  mergePlaneDecals(this, zone, stainGeos, '#242728', 0.24, 'stains');
}

function createCarGeometry() {
  const body = new THREE.BoxGeometry(4.25, 0.7, 1.82);
  body.translate(0, 0.48, 0);
  const cabin = new THREE.BoxGeometry(2.05, 0.58, 1.56);
  cabin.translate(-0.25, 1.06, 0);
  return mergeGeometries([body, cabin]);
}

export function addPerimeterParkingZone(zone) {
  const random = rng(zone.seed);
  const samples = lineSamples(zone.points, zone.spacing || 7);
  const rows = zone.rows || 1;
  const carGeo = createCarGeometry();
  const truckGeo = new THREE.BoxGeometry(8.2, 3.1, 2.6);
  truckGeo.translate(0, 1.55, 0);
  const carMatrices = [];
  const truckMatrices = [];
  const dummy = new THREE.Object3D();

  for (const sample of samples) {
    for (let row = 0; row < rows; row++) {
      if (random() < 0.12) continue;
      const nx = -Math.sin(sample.angle);
      const nz = Math.cos(sample.angle);
      const x = sample.x + nx * row * 3.2;
      const z = sample.z + nz * row * 3.2;
      if (!isClear(this, x, z, 12)) continue;
      const truck = random() < (zone.truckRatio ?? 0.08);
      dummy.position.set(x, elevation(this, x, z), z);
      dummy.rotation.set(0, -sample.angle + (random() - 0.5) * 0.1, 0);
      dummy.scale.setScalar(truck ? 1 : 0.92 + random() * 0.14);
      dummy.updateMatrix();
      (truck ? truckMatrices : carMatrices).push(dummy.matrix.clone());
    }
  }

  const addInstances = (geometry, matrices, color, kind) => {
    if (!matrices.length) return;
    const mesh = tagged(new THREE.InstancedMesh(
      geometry,
      new THREE.MeshLambertMaterial({ color: new THREE.Color(color) }),
      matrices.length
    ), zone, kind);
    matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.scene.add(mesh);
  };

  addInstances(carGeo, carMatrices, zone.carColor || '#7b7e7e', 'parked-cars');
  addInstances(truckGeo, truckMatrices, zone.truckColor || '#c7c7c0', 'box-trucks');
}

export function addPerimeterFenceZone(zone) {
  const samples = lineSamples(zone.points, zone.postSpacing || 5);
  if (!samples.length) return;
  const height = zone.height || 3.2;
  const postGeos = [];
  const panelGeos = [];
  for (const sample of samples) {
    const post = new THREE.CylinderGeometry(0.055, 0.075, height, 6);
    post.translate(sample.x, elevation(this, sample.x, sample.z) + height / 2, sample.z);
    postGeos.push(post);
  }
  for (let i = 1; i < zone.points.length; i++) {
    const a = zone.points[i - 1];
    const b = zone.points[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const panel = new THREE.PlaneGeometry(length, height);
    panel.rotateY(-Math.atan2(b.z - a.z, b.x - a.x));
    panel.translate((a.x + b.x) / 2, elevation(this, a.x, a.z) + height / 2, (a.z + b.z) / 2);
    panelGeos.push(panel);
  }
  const posts = tagged(new THREE.Mesh(
    mergeGeometries(postGeos),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(zone.postColor || '#777b7d') })
  ), zone, 'fence-posts');
  const panels = tagged(new THREE.Mesh(
    mergeGeometries(panelGeos),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(zone.meshColor || '#aab0b2'),
      transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false,
    })
  ), zone, 'chain-link');
  this.scene.add(posts, panels);
}

export function addTracksidePropRowZone(zone) {
  const random = rng(zone.seed);
  const samples = lineSamples(zone.points, zone.spacing || 5.5);
  const coneGeo = new THREE.ConeGeometry(0.22, 0.68, 8);
  coneGeo.translate(0, 0.34, 0);
  const coneBaseGeo = new THREE.BoxGeometry(0.5, 0.045, 0.5);
  coneBaseGeo.translate(0, 0.0225, 0);
  const vanGeo = new THREE.BoxGeometry(4.8, 2.15, 2);
  vanGeo.translate(0, 1.075, 0);
  const coneMatrices = [];
  const vanMatrices = [];
  const dummy = new THREE.Object3D();

  for (const sample of samples) {
    const nx = -Math.sin(sample.angle);
    const nz = Math.cos(sample.angle);
    const x = sample.x + nx * (zone.offset || 0);
    const z = sample.z + nz * (zone.offset || 0);
    if (!isClear(this, x, z, zone.clearance || 8)) continue;

    const addVan = random() < (zone.vanRatio ?? 0.035);
    dummy.position.set(x, elevation(this, x, z), z);
    dummy.rotation.set(0, -sample.angle, 0);
    dummy.scale.setScalar(addVan ? 1 : 0.9 + random() * 0.15);
    dummy.updateMatrix();
    (addVan ? vanMatrices : coneMatrices).push(dummy.matrix.clone());
  }

  const addInstances = (geometry, matrices, color, kind) => {
    if (!matrices.length) return;
    const mesh = tagged(new THREE.InstancedMesh(
      geometry,
      new THREE.MeshLambertMaterial({ color: new THREE.Color(color) }),
      matrices.length
    ), zone, kind);
    matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.scene.add(mesh);
  };

  addInstances(coneBaseGeo, coneMatrices, zone.coneBaseColor || '#303234', 'cone-bases');
  addInstances(coneGeo, coneMatrices, zone.coneColor || '#d76f25', 'traffic-cones');
  addInstances(vanGeo, vanMatrices, zone.vanColor || '#d8d6ce', 'service-vans');
}

export function addWarehouseRowZone(zone) {
  const random = rng(zone.seed);
  const samples = lineSamples(zone.points, zone.spacing || 48);
  const geos = [];
  for (const sample of samples.slice(0, zone.count || samples.length)) {
    if (!isClear(this, sample.x, sample.z, 18)) continue;
    const width = 28 + random() * 28;
    const depth = 20 + random() * 18;
    const height = (zone.minHeight || 7) + random() * ((zone.maxHeight || 15) - (zone.minHeight || 7));
    const geo = new THREE.BoxGeometry(width, height, depth);
    geo.rotateY(-sample.angle);
    geo.translate(sample.x, elevation(this, sample.x, sample.z) + height / 2, sample.z);
    geos.push(geo);
  }
  if (!geos.length) return;
  const mesh = tagged(new THREE.Mesh(
    mergeGeometries(geos),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(zone.color || '#777b78') })
  ), zone, 'warehouses');
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  this.scene.add(mesh);
  geos.forEach(geo => geo.dispose());
}

export function addStadiumLightRowZone(zone) {
  const samples = lineSamples(zone.points, zone.spacing || 95);
  const geos = [];
  const height = zone.height || 24;
  for (const sample of samples) {
    const y = elevation(this, sample.x, sample.z);
    const pole = new THREE.CylinderGeometry(0.16, 0.24, height, 8);
    pole.translate(sample.x, y + height / 2, sample.z);
    geos.push(pole);
    const lamps = new THREE.BoxGeometry(7, 1.2, 0.8);
    lamps.rotateY(-sample.angle);
    lamps.translate(sample.x, y + height, sample.z);
    geos.push(lamps);
  }
  if (!geos.length) return;
  const mesh = tagged(new THREE.Mesh(
    mergeGeometries(geos),
    new THREE.MeshLambertMaterial({ color: new THREE.Color(zone.color || '#686d6d') })
  ), zone, 'stadium-lights');
  mesh.castShadow = false;
  this.scene.add(mesh);
  geos.forEach(geo => geo.dispose());
}
