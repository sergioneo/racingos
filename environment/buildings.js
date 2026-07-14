import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Grandstand, PitBuilding } from '../grandstand.js';
import { SafeBarrier } from '../tecpro-barrier.js';
import { ROADWAY_LAYERS, SURFACE_LAYERS } from '../layers.js';

export function addBuildingWallZone(zone, leftBarrier, rightBarrier, startIdx, endIdx) {
  const geos = [];
  const sides = zone.side === 'both' ? ['left', 'right'] : [zone.side];
  const step = 3;
  const colors = zone.colors || this.envConfig.buildings.colors || ['#666677'];
  const minSafe = Math.max(zone.distance || 20, 20);

  for (const side of sides) {
    const pts = side === 'left' ? leftBarrier : rightBarrier;
    const oppPts = side === 'left' ? rightBarrier : leftBarrier;

    for (let i = startIdx; i < endIdx && i < pts.length - 1; i += step) {
      const p = pts[i];
      const opp = oppPts[Math.min(i, oppPts.length - 1)];
      const outX = p.x - opp.x;
      const outZ = p.z - opp.z;
      const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
      const nx = outX / outLen;
      const nz = outZ / outLen;

      const h = (zone.minHeight || 15) + Math.random() * ((zone.maxHeight || 40) - (zone.minHeight || 15));
      const w = 6 + Math.random() * 8;
      const d = 8 + Math.random() * 10;
      const dist = zone.distance || 20;

      const bx = p.x + nx * (dist + d / 2);
      const bz = p.z + nz * (dist + d / 2);

      if (this.track.isOnTrack(bx, bz)) continue;
      if (this.track.getDistanceToTrackEdge(bx, bz) < Math.max(w, d) / 2 + 5) continue;

      const boxGeo = new THREE.BoxGeometry(w, h, d);
      const segAngle = Math.atan2(
        pts[Math.min(i + 1, pts.length - 1)].z - p.z,
        pts[Math.min(i + 1, pts.length - 1)].x - p.x
      );
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -segAngle, 0));
      m4.compose(new THREE.Vector3(bx, h / 2, bz), q, new THREE.Vector3(1, 1, 1));
      boxGeo.applyMatrix4(m4);
      geos.push(boxGeo);
    }
  }

  if (geos.length > 0) {
    const merged = mergeGeometries(geos);
    const matOpts = { color: new THREE.Color(colors[0]) };
    if (zone.emissive) {
      matOpts.emissive = new THREE.Color(zone.emissiveColor || '#ffcc44');
      matOpts.emissiveIntensity = zone.emissiveIntensity || 0.15;
    }
    const mat = new THREE.MeshLambertMaterial(matOpts);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.userData.subsystem = 'environment';
    this.scene.add(mesh);
    geos.forEach(g => g.dispose());
  }
}

export function addBuildingRowZone(zone, leftBarrier, rightBarrier, startIdx, endIdx) {
  const midIdx = Math.floor((startIdx + endIdx) / 2);
  const pts = zone.side === 'right' ? rightBarrier : leftBarrier;
  const oppPts = zone.side === 'right' ? leftBarrier : rightBarrier;
  const p = pts[Math.min(midIdx, pts.length - 1)];
  const opp = oppPts[Math.min(midIdx, oppPts.length - 1)];

  const outX = p.x - opp.x;
  const outZ = p.z - opp.z;
  const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
  const nx = outX / outLen;
  const nz = outZ / outLen;

  const geos = [];
  const count = zone.buildingCount || 5;
  const colors = zone.colors || ['#666677'];

  for (let b = 0; b < count; b++) {
    const h = (zone.minHeight || 8) + Math.random() * ((zone.maxHeight || 20) - (zone.minHeight || 8));
    const w = 8 + Math.random() * 12;
    const d = 8 + Math.random() * 8;
    const dist = (zone.distance || 50) + b * 15 + Math.random() * 10;

    const perpX = -nz;
    const perpZ = nx;
    const spread = (b - count / 2) * 12;

    const bx = p.x + nx * dist + perpX * spread;
    const bz = p.z + nz * dist + perpZ * spread;

    if (this.track.isOnTrack(bx, bz)) continue;
    if (this.track.getDistanceToTrackEdge(bx, bz) < Math.max(w, d) / 2 + 5) continue;

    const boxGeo = new THREE.BoxGeometry(w, h, d);
    const m4 = new THREE.Matrix4();
    m4.compose(
      new THREE.Vector3(bx, h / 2, bz),
      new THREE.Quaternion(),
      new THREE.Vector3(1, 1, 1)
    );
    boxGeo.applyMatrix4(m4);
    geos.push(boxGeo);
  }

  if (geos.length > 0) {
    const merged = mergeGeometries(geos);
    const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colors[0]) });
    const mesh = new THREE.Mesh(merged, mat);
    mesh.userData.subsystem = 'environment';
    this.scene.add(mesh);
    geos.forEach(g => g.dispose());
  }
}

export function addWaterBodyZone(zone, leftBarrier, rightBarrier, startIdx, endIdx) {
  const midIdx = Math.floor((startIdx + endIdx) / 2);
  const pts = zone.side === 'right' ? rightBarrier : leftBarrier;
  const oppPts = zone.side === 'right' ? leftBarrier : rightBarrier;
  
  // Validate arrays exist and have elements
  if (!pts || !oppPts || pts.length === 0 || oppPts.length === 0) {
    return;
  }
  
  const p = pts[Math.min(midIdx, pts.length - 1)];
  const opp = oppPts[Math.min(midIdx, oppPts.length - 1)];
  
  // Validate points exist
  if (!p || !opp || p.x === undefined || opp.x === undefined) {
    return;
  }

  const outX = p.x - opp.x;
  const outZ = p.z - opp.z;
  const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
  const nx = outX / outLen;
  const nz = outZ / outLen;

  const dist = zone.distance || 60;
  const width = zone.width || 200;

  const waterGeo = new THREE.PlaneGeometry(width, width);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(zone.color || '#2050a0'),
    metalness: 0.3,
    roughness: 0.2,
    transparent: true,
    opacity: 0.85
  });
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.set(
    p.x + nx * (dist + width / 2),
    -0.3,
    p.z + nz * (dist + width / 2)
  );
  waterMesh.receiveShadow = true;
  this.scene.add(waterMesh);
}

export function addLandmarkZone(zone, leftBarrier, rightBarrier, startIdx, endIdx) {
  let lx, lz;

  // Support direct x/z coordinates for precise landmark placement
  if (zone.x !== undefined && zone.z !== undefined) {
    lx = zone.x;
    lz = zone.z;
  } else {
    // Traditional segment-based positioning
    const midIdx = this._resolveZoneMidpoint(startIdx, endIdx, leftBarrier.length);
    const pts = zone.side === 'right' ? rightBarrier : leftBarrier;
    const oppPts = zone.side === 'right' ? leftBarrier : rightBarrier;
    const p = pts[Math.min(midIdx, pts.length - 1)];
    const opp = oppPts[Math.min(midIdx, oppPts.length - 1)];

    const outX = p.x - opp.x;
    const outZ = p.z - opp.z;
    const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
    const nx = outX / outLen;
    const nz = outZ / outLen;

    const dist = zone.distance || 80;
    lx = p.x + nx * dist;
    lz = p.z + nz * dist;
  }

  if (this.track.isOnTrack(lx, lz)) return;
  if (this.track.getDistanceToTrackEdge(lx, lz) < 15) return;

  const color = new THREE.Color(zone.color || '#888888');

  const group = new THREE.Group();
  group.name = zone.name || 'LANDMARK';
  group.userData.subsystem = 'landmark';
  const width = zone.width || 40;
  const depth = zone.depth || 20;
  const height = zone.height || 25;
  group.userData.perfCostWeight = Math.max(1, (width * depth * Math.max(1, height)) / 2500);

  if (zone.shape === 'tower') {
    const h = zone.height || 50;
    const w = zone.width || 12;
    const baseGeo = new THREE.BoxGeometry(w, h, w);
    const baseMat = new THREE.MeshLambertMaterial({ color });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.y = h / 2;
    base.castShadow = true;
    group.add(base);

    const deckGeo = new THREE.BoxGeometry(w * 1.4, 3, w * 1.4);
    const deck = new THREE.Mesh(deckGeo, baseMat);
    deck.position.y = h * 0.85;
    group.add(deck);
  } else if (zone.shape === 'stadium') {
    const h = zone.height || 35;
    const w = zone.width || 260;
    const d = zone.depth || 220;
    const miamiLite = this.track?.trackData?.id === 'miami' || zone.detail === 'lite';
    group.userData.perfCostWeight = Math.max(4, (w * d * h) / 12000);
    const roofThickness = zone.roofThickness || 22;
    const bowlHeight = h * 0.45;
    const roofY = h * 0.82;
    const baseMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(zone.baseColor || '#2f3436') });
    const roofMat = new THREE.MeshLambertMaterial({ color });
    const fieldMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(zone.fieldColor || '#24382b') });

    const field = new THREE.Mesh(new THREE.BoxGeometry(w * 0.45, 0.4, d * 0.38), fieldMat);
    field.position.y = 0.25;
    group.add(field);

    if (miamiLite) {
      const outerW = w * 1.02;
      const outerD = d * 1.02;
      const wallH = h * 0.48;
      const wallT = Math.max(10, roofThickness * 0.9);
      const shellPieces = [
        { geo: new THREE.BoxGeometry(outerW, wallH, wallT), pos: [0, wallH / 2, d / 2 - wallT / 2] },
        { geo: new THREE.BoxGeometry(outerW, wallH, wallT), pos: [0, wallH / 2, -d / 2 + wallT / 2] },
        { geo: new THREE.BoxGeometry(wallT, wallH, outerD), pos: [w / 2 - wallT / 2, wallH / 2, 0] },
        { geo: new THREE.BoxGeometry(wallT, wallH, outerD), pos: [-w / 2 + wallT / 2, wallH / 2, 0] },
        { geo: new THREE.BoxGeometry(outerW * 0.98, 2.6, outerD * 0.98), pos: [0, roofY, 0], mat: roofMat },
      ];
      for (const piece of shellPieces) {
        const mesh = new THREE.Mesh(piece.geo, piece.mat || baseMat);
        mesh.position.set(...piece.pos);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    } else {
    const standGeos = [
      new THREE.BoxGeometry(w, bowlHeight, roofThickness),
      new THREE.BoxGeometry(w, bowlHeight, roofThickness),
      new THREE.BoxGeometry(roofThickness, bowlHeight, d),
      new THREE.BoxGeometry(roofThickness, bowlHeight, d),
    ];
    const standPositions = [
      [0, bowlHeight / 2, d / 2 - roofThickness / 2],
      [0, bowlHeight / 2, -d / 2 + roofThickness / 2],
      [w / 2 - roofThickness / 2, bowlHeight / 2, 0],
      [-w / 2 + roofThickness / 2, bowlHeight / 2, 0],
    ];
    standGeos.forEach((geo, i) => {
      const mesh = new THREE.Mesh(geo, baseMat);
      mesh.position.set(...standPositions[i]);
      mesh.castShadow = true;
      group.add(mesh);
    });

    const roofGeos = [
      new THREE.BoxGeometry(w * 1.08, 3, roofThickness * 1.35),
      new THREE.BoxGeometry(w * 1.08, 3, roofThickness * 1.35),
      new THREE.BoxGeometry(roofThickness * 1.35, 3, d * 1.08),
      new THREE.BoxGeometry(roofThickness * 1.35, 3, d * 1.08),
    ];
    const roofPositions = [
      [0, roofY, d / 2],
      [0, roofY, -d / 2],
      [w / 2, roofY, 0],
      [-w / 2, roofY, 0],
    ];
    roofGeos.forEach((geo, i) => {
      const mesh = new THREE.Mesh(geo, roofMat);
      mesh.position.set(...roofPositions[i]);
      mesh.castShadow = true;
      group.add(mesh);
    });
    }
  } else {
    const h = zone.height || 25;
    const w = zone.width || 40;
    const d = zone.depth || 20;
    group.userData.perfCostWeight = Math.max(group.userData.perfCostWeight || 1, (w * d * h) / 2500);
    const geo = new THREE.BoxGeometry(w, h, d);
    const matOpts = { color };
    if (zone.emissive) {
      matOpts.emissive = new THREE.Color(zone.emissiveColor || '#ffcc44');
      matOpts.emissiveIntensity = zone.emissiveIntensity || 0.2;
    }
    const mat = new THREE.MeshLambertMaterial(matOpts);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = h / 2;
    mesh.castShadow = true;
    group.add(mesh);
  }

  group.position.set(lx, 0, lz);
  if (zone.rotation !== undefined) {
    group.rotation.y = zone.rotation;
  }
  this.scene.add(group);
}

export function _resolveZoneMidpoint(startIdx, endIdx, ptsLength) {
  if (startIdx <= endIdx) {
    return Math.floor((startIdx + endIdx) / 2);
  }
  const totalSpan = (ptsLength - startIdx) + endIdx;
  return (startIdx + Math.floor(totalSpan / 2)) % ptsLength;
}

export function _computeZonePlacement(zone, leftBarrier, rightBarrier, startIdx, endIdx) {
  const pts = zone.side === 'right' ? rightBarrier : leftBarrier;
  const oppPts = zone.side === 'right' ? leftBarrier : rightBarrier;
  const midIdx = this._resolveZoneMidpoint(startIdx, endIdx, pts.length);

  const p = pts[Math.min(midIdx, pts.length - 1)];
  const opp = oppPts[Math.min(midIdx, oppPts.length - 1)];
  const outX = p.x - opp.x;
  const outZ = p.z - opp.z;
  const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
  const nx = outX / outLen;
  const nz = outZ / outLen;

  const nextIdx = Math.min(midIdx + 1, pts.length - 1);
  const segAngle = Math.atan2(
    pts[nextIdx].z - p.z,
    pts[nextIdx].x - p.x
  );

  return { p, nx, nz, segAngle };
}

export function _getPitLaneOuterPlacementAtDistance(distance) {
  const pitLane = this.track.pitLane;
  if (!pitLane || !pitLane.outerEdge || pitLane.outerEdge.length < 2) return null;

  const dist = Math.max(0, Math.min(distance, pitLane.totalLength));
  let idx = 1;
  while (idx < pitLane.cumulativeDistances.length && pitLane.cumulativeDistances[idx] < dist) idx++;
  idx = Math.min(idx, pitLane.outerEdge.length - 1);

  const prevDist = pitLane.cumulativeDistances[idx - 1] || 0;
  const nextDist = pitLane.cumulativeDistances[idx] || prevDist;
  const t = nextDist > prevDist ? (dist - prevDist) / (nextDist - prevDist) : 0;

  const outer = pitLane._lerpPoint(pitLane.outerEdge[idx - 1], pitLane.outerEdge[idx], t);
  const center = pitLane._lerpPoint(pitLane.centerline[idx - 1], pitLane.centerline[idx], t);
  const outX = outer.x - center.x;
  const outZ = outer.z - center.z;
  const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
  const nx = outX / outLen;
  const nz = outZ / outLen;

  const nextIdx = Math.min(idx + 1, pitLane.outerEdge.length - 1);
  const segAngle = Math.atan2(
    pitLane.outerEdge[nextIdx].z - pitLane.outerEdge[idx - 1].z,
    pitLane.outerEdge[nextIdx].x - pitLane.outerEdge[idx - 1].x
  );

  return { p: outer, nx, nz, segAngle };
}

export function addGrandstandZone(zone, leftBarrier, rightBarrier, startIdx, endIdx) {
  // Skip if explicitly disabled
  if (zone.enabled === false) return;
  
  const gsPreset = Grandstand.SIZES[zone.size] || Grandstand.SIZES.medium;
  const gsWidth = zone.width || gsPreset.width;
  const gsDepth = zone.depth || gsPreset.depth;
  
  // Direct x/z placement (like gantries and landmarks)
  if (zone.x !== undefined && zone.z !== undefined) {
    const gx = zone.x;
    const gz = zone.z;
    const rotationY = (zone.rotation !== undefined ? zone.rotation : 0) + (zone.facingOffset || 0);
    const groundY = this.track.getElevationAt?.(gx, gz)?.y || 0;
    
    console.log('========================================');
    console.log('GRANDSTAND PLACEMENT (DIRECT):', zone.name || 'Grandstand');
    console.log('  Input x:', gx, 'z:', gz, 'rotation:', rotationY);
    console.log('  Final position: x=' + gx.toFixed(2) + ', y=' + groundY.toFixed(2) + ', z=' + gz.toFixed(2));
    console.log('  Final rotationY:', rotationY.toFixed(3), '(' + (rotationY * 180 / Math.PI).toFixed(1) + ' deg)');
    console.log('  Dimensions: width=' + gsWidth + ', depth=' + gsDepth + ', tiers=' + (zone.tiers || 'default'));
    console.log('========================================');

    const grandstand = new Grandstand({
      size: zone.size,
      width: zone.width,
      tiers: zone.tiers,
      depth: zone.depth,
      style: zone.style,
      roofType: zone.roofType,
      primaryColor: zone.primaryColor,
      secondaryColor: zone.secondaryColor,
      structureColor: zone.structureColor,
      roofColor: zone.roofColor,
      hasVipBoxes: zone.hasVipBoxes,
      vipBoxCount: zone.vipBoxCount,
      vipBoxLevel: zone.vipBoxLevel,
      hasStairs: zone.hasStairs,
      stairCount: zone.stairCount,
      hasRailings: zone.hasRailings,
      hasSponsorBoards: zone.hasSponsorBoards,
      sponsorBoardCount: zone.sponsorBoardCount,
      occupancy: zone.occupancy,
      crowdColors: zone.crowdColors,
    });
    const group = grandstand.createGroup();
    group.position.set(gx, groundY, gz);
    group.rotation.y = rotationY;
    this._registerGrandstandBlocker?.(zone, gx, gz, rotationY);
    this.scene.add(group);
    return;
  }
  
  const pitDistance = zone.pitStartDistance !== undefined
    ? zone.pitStartDistance + gsWidth / 2
    : zone.pitDistance;
  const isPitRelative = zone.reference === 'pitLane' && pitDistance !== undefined;
  const placement = isPitRelative
    ? this._getPitLaneOuterPlacementAtDistance(pitDistance)
    : this._computeZonePlacement(zone, leftBarrier, rightBarrier, startIdx, endIdx);
  if (!placement) return;

  const { p, nx, nz } = placement;

  let dist = zone.distance || 30;
  let gx = p.x + nx * dist;
  let gz = p.z + nz * dist;

  // Grandstand faces back toward the track (from grandstand position toward
  // the barrier point it was placed from). This ensures spectators face the
  // track regardless of track curvature at this point.
  const facingAngle = Math.atan2(p.z - gz, p.x - gx);

  const standAngle = facingAngle - Math.PI / 2;

  // Check multiple points across the grandstand footprint using the stand angle.
  // The front of the grandstand (positive Z in local space, where the pillars sit)
  // points toward the track.
  const checkOffsets = [
    { dx: 0, dz: 0 },
    { dx: -gsWidth / 2, dz: 0 },
    { dx: gsWidth / 2, dz: 0 },
    { dx: -gsWidth / 2, dz: -gsDepth / 2 },
    { dx: gsWidth / 2, dz: -gsDepth / 2 },
    { dx: -gsWidth / 4, dz: -gsDepth / 2 },
    { dx: gsWidth / 4, dz: -gsDepth / 2 },
  ];

  if (!isPitRelative) {
    for (let attempt = 0; attempt < 30; attempt++) {
      const cos = Math.cos(standAngle);
      const sin = Math.sin(standAngle);
      let allClear = true;
      for (const off of checkOffsets) {
        const wx = gx + off.dx * cos - off.dz * sin;
        const wz = gz + off.dx * sin + off.dz * cos;
        if (this.track.isOnTrack(wx, wz) || this.track.getDistanceToTrackEdge(wx, wz) < 8) {
          allClear = false;
          break;
        }
      }
      if (allClear) break;
      dist += 5;
      gx = p.x + nx * dist;
      gz = p.z + nz * dist;
    }
  }

  // Recompute facing angle at final position
  const finalFacing = Math.atan2(p.z - gz, p.x - gx);
  const finalStandAngle = finalFacing - Math.PI / 2;
  const rotationY = (isPitRelative
    ? Math.atan2(-nx, -nz)
    : finalStandAngle + Math.PI) + (zone.facingOffset || 0);
  const groundY = this.track.getElevationAt?.(gx, gz)?.y || 0;

  console.log('========================================');
  console.log('GRANDSTAND PLACEMENT (PIT/SEGMENT):', zone.name || 'Grandstand');
  console.log('  Reference:', zone.reference || 'track', 'Side:', zone.side);
  console.log('  PitStartDistance:', zone.pitStartDistance, 'PitDistance:', pitDistance);
  console.log('  Anchor point: x=' + p.x.toFixed(2) + ', z=' + p.z.toFixed(2));
  console.log('  Normal: nx=' + nx.toFixed(3) + ', nz=' + nz.toFixed(3));
  console.log('  Requested distance:', zone.distance || 30, 'Final distance:', dist.toFixed(2));
  console.log('  Final position: x=' + gx.toFixed(2) + ', y=' + groundY.toFixed(2) + ', z=' + gz.toFixed(2));
  console.log('  Final rotationY:', rotationY.toFixed(3), '(' + (rotationY * 180 / Math.PI).toFixed(1) + ' deg)');
  console.log('  Dimensions: width=' + gsWidth + ', depth=' + gsDepth);
  console.log('========================================');

  const grandstand = new Grandstand({
    size: zone.size,
    width: zone.width,
    tiers: zone.tiers,
    depth: zone.depth,
    style: zone.style,
    roofType: zone.roofType,
    primaryColor: zone.primaryColor,
    secondaryColor: zone.secondaryColor,
    structureColor: zone.structureColor,
    roofColor: zone.roofColor,
    hasVipBoxes: zone.hasVipBoxes,
    vipBoxCount: zone.vipBoxCount,
    vipBoxLevel: zone.vipBoxLevel,
    hasStairs: zone.hasStairs,
    stairCount: zone.stairCount,
    hasRailings: zone.hasRailings,
    hasSponsorBoards: zone.hasSponsorBoards,
    sponsorBoardCount: zone.sponsorBoardCount,
    occupancy: zone.occupancy,
    crowdColors: zone.crowdColors,
  });
  const group = grandstand.createGroup();
  group.position.set(gx, groundY, gz);
  group.rotation.y = rotationY;
  this._registerGrandstandBlocker?.(zone, gx, gz, rotationY);
  this.scene.add(group);
}

export function addPitBuildingZone(zone, leftBarrier, rightBarrier, startIdx, endIdx) {
  const pitLane = this.track.pitLane;
  if (!pitLane) return;

  const outerEdge = pitLane.outerEdge || (pitLane.side === 'right' ? pitLane.leftPoints : pitLane.rightPoints);
  const pitStart = pitLane.garageStartIdx ?? pitLane.entryEndIdx;
  const pitEnd = pitLane.garageEndIdx ?? pitLane.exitStartIdx;
  const midIdx = Math.floor((pitStart + pitEnd) / 2);

  const p = outerEdge[Math.min(midIdx, outerEdge.length - 1)];
  const center = pitLane.centerline[Math.min(midIdx, pitLane.centerline.length - 1)];
  const outX = p.x - center.x;
  const outZ = p.z - center.z;
  const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
  const n = { nx: outX / outLen, nz: outZ / outLen };

  const dist = zone.distance ?? 6.2;
  const bx = p.x + n.nx * dist;
  const bz = p.z + n.nz * dist;

  const nextIdx = Math.min(midIdx + 1, outerEdge.length - 1);
  const segAngle = Math.atan2(
    outerEdge[nextIdx].z - p.z,
    outerEdge[nextIdx].x - p.x
  );

  const groundY = this.track.getElevationAt?.(bx, bz)?.y || p.y || 0;

  console.log('Pit building placement:', {
    name: zone.name || 'Pit Building',
    garageRange: {
      startIdx: pitStart,
      endIdx: pitEnd,
      startDistance: pitLane.garageStartDistance,
      endDistance: pitLane.garageEndDistance,
    },
    anchor: { x: Number(p.x.toFixed(2)), z: Number(p.z.toFixed(2)) },
    normal: { x: Number(n.nx.toFixed(3)), z: Number(n.nz.toFixed(3)) },
    distance: dist,
    position: { x: Number(bx.toFixed(2)), z: Number(bz.toFixed(2)), y: Number(groundY.toFixed(2)) },
    rotationY: Number((-segAngle + Math.PI).toFixed(3)),
    length: zone.length,
    depth: 12,
  });

  const pitBuilding = new PitBuilding({
    length: zone.length,
    height: zone.height,
    garageCount: zone.garageCount,
    floors: zone.floors,
    style: zone.style,
  });
  const group = pitBuilding.createGroup();
  group.position.set(bx, groundY, bz);
  group.rotation.y = -segAngle + Math.PI;
  this.scene.add(group);
}
