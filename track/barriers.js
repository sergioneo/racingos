import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SafeBarrier } from '../tecpro-barrier.js';
import { SURFACE_LAYERS } from '../layers.js';
import { densifyClosedPolyline, densifyOpenPolyline, smoothClosedPolyline, smoothOpenPolyline } from './polyline-utils.js';
import { applyPitWidening } from './pit-widening.js';
import { computeCenterlineEdges } from './polyline-utils.js';
import { TrackMarkings } from '../track-markings.js';

function createConcreteTexture() {
  const w = 512, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');

  // --- Base: light weathered concrete (fine grain + low-frequency mottle) ---
  // UV maps texture-bottom -> wall base and texture-top -> wall top (V = 1 - y),
  // so vertical features below read as ground-level grime.
  const blobs = [];
  for (let i = 0; i < 16; i++) {
    blobs.push({
      x: Math.random() * w,
      y: Math.random() * h,
      r: 70 + Math.random() * 150,
      amp: (Math.random() - 0.5) * 30, // lighter/darker stained patch
    });
  }
  const img = ctx.createImageData(w, h);
  const data = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let base = 205 + (Math.random() - 0.5) * 14; // fine grain, light concrete
      for (const b of blobs) {
        const dx = x - b.x, dy = y - b.y;
        const fall = Math.max(0, 1 - (dx * dx + dy * dy) / (b.r * b.r));
        base += b.amp * fall * fall;
      }
      const v = Math.max(150, Math.min(248, base));
      const idx = (y * w + x) * 4;
      data[idx] = v;
      data[idx + 1] = v - 1;
      data[idx + 2] = v - 5; // faintly warm
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  // --- Precast panel seam: drawn at the tile edges so RepeatWrapping joins it
  // into a single groove (one per ~0.75m block). Shadow groove + light bevel. ---
  const drawSeam = (sx) => {
    ctx.strokeStyle = 'rgba(64,60,54,0.6)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(sx, 0); ctx.lineTo(sx, h); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(sx + 2, 0); ctx.lineTo(sx + 2, h); ctx.stroke();
  };
  drawSeam(1);
  drawSeam(w - 1);

  // --- A horizontal form-line near the top (cap pour seam) ---
  ctx.strokeStyle = 'rgba(70,66,60,0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 14 + (Math.random() - 0.5) * 2);
  ctx.lineTo(w, 14 + (Math.random() - 0.5) * 2);
  ctx.stroke();

  // --- Weathering: thin dirt streaks running down the face ---
  for (let i = 0; i < 30; i++) {
    const sx = Math.random() * w;
    const top = Math.random() * h * 0.45;
    const len = 70 + Math.random() * 230;
    const wd = 2 + Math.random() * 7;
    const a = 0.04 + Math.random() * 0.10;
    const grad = ctx.createLinearGradient(0, top, 0, top + len);
    grad.addColorStop(0, `rgba(58,54,48,${a})`);
    grad.addColorStop(1, 'rgba(58,54,48,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(sx, top, wd, len);
  }

  // --- Base grime: darker gradient toward the bottom (wall base) ---
  const baseGrad = ctx.createLinearGradient(0, h, 0, h * 0.7);
  baseGrad.addColorStop(0, 'rgba(38,36,32,0.5)');
  baseGrad.addColorStop(1, 'rgba(38,36,32,0)');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, Math.floor(h * 0.7), w, Math.ceil(h * 0.3));

  // --- Tire scuffs: dark rubber smudges clustered near the base ---
  for (let i = 0; i < 11; i++) {
    const sx = Math.random() * w;
    const sy = h * (0.8 + Math.random() * 0.16);
    const rw = 14 + Math.random() * 42;
    const rh = 4 + Math.random() * 9;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate((Math.random() - 0.5) * 0.3);
    // Squash a circle into an ellipse via scale + arc — ctx.ellipse isn't
    // available in the headless canvas shim used for simulation.
    ctx.scale(1, rh / rw);
    const sg = ctx.createRadialGradient(0, 0, 0, 0, 0, rw);
    sg.addColorStop(0, `rgba(22,22,24,${0.22 + Math.random() * 0.3})`);
    sg.addColorStop(1, 'rgba(22,22,24,0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(0, 0, rw, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;       // tiles along the wall
  tex.wrapT = THREE.ClampToEdgeWrapping;  // keeps base grime off the top sliver
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCatchFenceTexture() {
  const w = 256, h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, w, h);

  // Fine galvanized chain-link weave: two diagonal families woven together.
  // A faint dark backing line plus a brighter highlight gives the wire a
  // round, metallic read instead of a flat scribble.
  const spacing = 12;
  const drawFamily = (slope) => {
    for (let y = -h; y < h * 2; y += spacing) {
      // shadow pass
      ctx.strokeStyle = 'rgba(40,44,48,0.45)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(0, y + 0.8);
      ctx.lineTo(w, y + slope * w + 0.8);
      ctx.stroke();
      // bright wire pass
      ctx.strokeStyle = 'rgba(205,210,214,0.85)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y + slope * w);
      ctx.stroke();
    }
  };
  drawFamily(1);
  drawFamily(-1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function generateBarriers(points, normals, trackGroup, speeds = null, trackType = 'permanent', edgeLeft = null, edgeRight = null, barrierOpenings = [], runoffPlan = null, barrierStyle = null, terrainSampler = null, renderMeshes = true, surveyedBarriers = null, additionalSurveyedBarriers = null) {
  const halfWidth = this.trackWidth / 2;
  const curvature = this.computeCurvature(points);
  const n = points.length;
  this._barrierRepairZones = [];
  this._activeBarrierStyle = barrierStyle || null;
  this.safeBarrier.setColors({
    bodyColor: barrierStyle?.tecproBodyColor ?? SafeBarrier.DEFAULT_BODY_COLOR,
    capColor: barrierStyle?.tecproCapColor ?? SafeBarrier.DEFAULT_CAP_COLOR,
  });
  
  // Calculate speeds if not provided
  if (!speeds) {
    speeds = this.calculateSpeedProfile(points, curvature);
  }

  // Categorize EVERY point by barrier type based on speed and track type
  // 1=armco, 2=SafeBarrier, 3=tirewall, 4=concrete
  const barrierType = new Uint8Array(n);
  const runoffDist = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    const c = curvature[i];
    const speed = speeds[i];
    
    if (trackType === 'street') {
      // Street circuits: barriers close, mostly concrete/SafeBarrier
      if (barrierStyle?.temporaryCircuit && barrierStyle?.preferConcrete !== false) {
        const wallCyclePoints = barrierStyle.sponsoredWallCyclePoints || 48;
        const sponsoredWallPoints = Math.round(wallCyclePoints * (barrierStyle.sponsoredWallRatio ?? 0.38));
        barrierType[i] = i % wallCyclePoints < sponsoredWallPoints ? 2 : 4;
        runoffDist[i] = 2 + Math.random() * 1.5;
      } else if (c > 0.08 || speed < 120) {
        barrierType[i] = 4; // concrete
        runoffDist[i] = 2 + Math.random() * 1.5;
      } else if (speed > 200) {
        barrierType[i] = 2; // SafeBarrier
        runoffDist[i] = 3 + Math.random() * 2;
      } else {
        barrierType[i] = 2; // SafeBarrier
        runoffDist[i] = 2.5 + Math.random() * 1.5;
      }
    } else {
      // Permanent circuits: speed-based barriers
      if (speed > 220) {
        // High-speed: SafeBarrier with large runoff
        barrierType[i] = 2;
        runoffDist[i] = 15 + Math.random() * 15; // 15-30m
      } else if (speed > 180) {
        // Medium-high: SafeBarrier
        barrierType[i] = 2;
        runoffDist[i] = 10 + Math.random() * 8; // 10-18m
      } else if (speed > 140) {
        // Medium: Tire wall or SafeBarrier
        barrierType[i] = c > 0.05 ? 3 : 2;
        runoffDist[i] = 6 + Math.random() * 6; // 6-12m
      } else if (c > 0.12) {
        // Hairpin: Concrete close
        barrierType[i] = 4;
        runoffDist[i] = 3 + Math.random() * 3; // 3-6m
      } else if (c > 0.04) {
        // Sharp corner: Tire wall
        barrierType[i] = 3;
        runoffDist[i] = 4 + Math.random() * 4; // 4-8m
      } else if (c > 0.01) {
        // Medium corner: SafeBarrier
        barrierType[i] = 2;
        runoffDist[i] = 5 + Math.random() * 5; // 5-10m
      } else {
        // Straight: Armco
        barrierType[i] = 1;
        runoffDist[i] = 8 + Math.random() * 6; // 8-14m
      }
    }
  }
  
  // Smooth barrier types to reduce gaps and create longer continuous sections
  const smoothedTypes = new Uint8Array(n);
  const smoothedRunoff = new Float64Array(n);
  const smoothWindow = 8;
  for (let i = 0; i < n; i++) {
    // Count barrier types in window
    const counts = [0, 0, 0, 0, 0]; // index 0 unused, 1-4 for barrier types
    let runoffSum = 0;
    for (let j = -smoothWindow; j <= smoothWindow; j++) {
      const idx = (i + j + n) % n;
      counts[barrierType[idx]]++;
      runoffSum += runoffDist[idx];
    }
    // Use most common type in window
    let maxCount = 0;
    let bestType = barrierType[i];
    for (let t = 1; t <= 4; t++) {
      if (counts[t] > maxCount) {
        maxCount = counts[t];
        bestType = t;
      }
    }
    smoothedTypes[i] = bestType;
    smoothedRunoff[i] = runoffSum / (smoothWindow * 2 + 1);
  }
  // Copy back
  for (let i = 0; i < n; i++) {
    barrierType[i] = smoothedTypes[i];
    runoffDist[i] = smoothedRunoff[i];
  }

  const runoffDistBySide = {
    1: runoffPlan?.sides?.[1]?.widths || runoffDist,
    [-1]: runoffPlan?.sides?.[-1]?.widths || runoffDist
  };
  const barrierTypeBySide = {
    1: new Uint8Array(barrierType),
    [-1]: new Uint8Array(barrierType)
  };

  if (runoffPlan) {
    for (const side of [1, -1]) {
      const sidePlan = runoffPlan.sides?.[side];
      if (!sidePlan) continue;

      for (let i = 0; i < n; i++) {
        const plannedWidth = sidePlan.widths?.[i] || 0;
        const plannedRisk = sidePlan.risk?.[i] || 0;
        const plannedBarrierType = sidePlan.barrierTypes?.[i] || 0;
        if (plannedBarrierType) {
          barrierTypeBySide[side][i] = plannedBarrierType;
        } else if (trackType === 'street' && (plannedWidth >= 8 || plannedRisk >= 0.38)) {
          barrierTypeBySide[side][i] = 2; // SafeBarrier for meaningful escape zones
        }
      }
    }
  }
  
  // Adjust runoff distances where track sections are close together
  // Prevent barriers from overlapping other parts of the track
  if (!runoffPlan) {
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const nm = normals[i];

      // Check both sides
      for (const side of [1, -1]) {
        const bx = p.x + nm.nx * (halfWidth + runoffDist[i]) * side;
        const bz = p.z + nm.nz * (halfWidth + runoffDist[i]) * side;
      
        // Find minimum distance to any other track point (skip nearby points)
        let minDist = Infinity;
        for (let j = 0; j < n; j++) {
          // Skip points that are close along the track (within 30 indices)
          const idxDiff = Math.min(Math.abs(j - i), n - Math.abs(j - i));
          if (idxDiff < 30) continue;

          const op = points[j];
          const dx = bx - op.x;
          const dz = bz - op.z;
          const dist = Math.sqrt(dx * dx + dz * dz);
          if (dist < minDist) minDist = dist;
        }

        // If barrier would be too close to another track section, reduce runoff
        if (minDist < 25) {
          // Reduce runoff to keep barrier away from other track sections
          const maxRunoff = Math.max(2, minDist - halfWidth - 3);
          runoffDist[i] = Math.min(runoffDist[i], maxRunoff);
        }
      }
    }
  }

  // renderMeshes=false keeps the collider computation but skips wall meshes —
  // used for surveyed tracks, where generateSurveyedBarrierMeshes draws the real
  // walls and these procedural colliders only feed the racing line / AI.
  const isBrowser = renderMeshes && typeof document !== 'undefined' && typeof document.createElementNS === 'function';

  // Collect geometries per material type (browser only)
  const geoCollections = isBrowser ? {
    tireBlack: [],
    tecproBody: [],
    tecproTop: [],
    concrete: [],
    armcoRail: [],
    armcoPost: [],
    armcoRailLower: [],
    catchFence: [],
    fenceCable: [],
    fenceBracket: []
  } : null;

  // Collect barrier collider polylines for collision detection
  const colliderLeft = [];
  const colliderRight = [];

  // Process both sides, interpolating between consecutive barrier positions
  for (const side of [1, -1]) {
    const isOpenAtIndex = (idx) => barrierOpenings.some(opening => {
      if (opening.side !== side) return false;
      if (opening.startIdx <= opening.endIdx) {
        return idx >= opening.startIdx && idx <= opening.endIdx;
      }
      return idx >= opening.startIdx || idx <= opening.endIdx;
    });

    // Precompute barrier world positions for this side
    // If widened edge points are provided, use them as the base instead of centerline+halfWidth
    const edgePoints = (side === 1 && edgeLeft) ? edgeLeft : (side === -1 && edgeRight) ? edgeRight : null;
    const sideRunoffDist = runoffDistBySide[side];
    const sideBarrierType = barrierTypeBySide[side];
    const sideOuterPoints = runoffPlan?.sides?.[side]?.outerPoints || null;
    const fixedBarrierPositions = new Array(n);
    let barrierPositions = [];
    for (let i = 0; i < n; i++) {
      const outerPoint = sideOuterPoints?.[i];
      if (outerPoint) {
        const base = this._getBarrierBasePoint(points, normals, edgePoints, i, side, halfWidth);
        const normal = this._getBarrierWorldNormal(normals, i, side);
        const worldX = outerPoint.x;
        const worldZ = -outerPoint.z;
        const runoffClearance = (worldX - base.x) * normal.nx + (worldZ - base.z) * normal.nz;
        const fixedPosition = {
          x: worldX,
          z: worldZ,
          y: outerPoint.y ?? points[i].y ?? 0,
          type: sideBarrierType[i],
          collidable: !isOpenAtIndex(i),
          sourceIndex: i,
          runoffDist: Math.max(0, runoffClearance)
        };
        fixedBarrierPositions[i] = fixedPosition;
        barrierPositions.push(fixedPosition);
      } else {
        barrierPositions.push(this._makeBarrierPoint(
          points,
          normals,
          edgePoints,
          i,
          side,
          halfWidth,
          sideRunoffDist[i],
          sideBarrierType[i],
          !isOpenAtIndex(i)
        ));
      }
    }

    const repair = this._repairBarrierPath(
      barrierPositions,
      points,
      normals,
      sideRunoffDist,
      sideBarrierType,
      side,
      edgePoints,
      halfWidth,
      fixedBarrierPositions
    );
    barrierPositions = repair.positions;
    this._barrierRepairZones.push(...repair.repairZones);

    // Barrier elevations are extruded from the track, but a barrier standing
    // inside an authored terrain patch (e.g. a wall across a runoff bowl)
    // must sit on the patch ground, not at the elevation of whatever track
    // index it was extruded from — otherwise it floats or gets buried.
    if (terrainSampler) {
      for (const position of barrierPositions) {
        const ty = terrainSampler(position.x, position.z, position.y);
        if (Number.isFinite(ty)) position.y = ty;
      }
    }

    if (runoffPlan?.sides?.[side]?.widths) {
      const plannedWidths = runoffPlan.sides[side].widths;
      for (const position of barrierPositions) {
        plannedWidths[position.sourceIndex] = Math.max(plannedWidths[position.sourceIndex], position.runoffDist || 0);
      }
    }

    const barrierRuns = splitBarrierRuns(barrierPositions);
    // Capture the smoothed wall vertices so the collider can follow the exact
    // same path as the visual barrier. Pushing the raw (unsmoothed) positions
    // here left the collider offset from the rendered wall at corners — an
    // invisible wall the car could crash into next to the asphalt.
    const smoothedByIndex = new Map();
    for (const run of barrierRuns) {
      const smooth = run.closed
        ? smoothClosedPolyline(run.points, 3, 0.58)
        : smoothOpenPolyline(run.points, 3, 0.58);
      for (const sp of smooth) smoothedByIndex.set(sp.sourceIndex, sp);
      const visual = run.closed
        ? densifyClosedPolyline(smooth, 1, {
            interpolate: (a, b, t) => ({
              x: a.x + (b.x - a.x) * t,
              z: a.z + (b.z - a.z) * t,
              y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t,
              type: a.type ?? b.type,
              collidable: a.collidable !== false && b.collidable !== false,
              sourceIndex: a.sourceIndex,
              runoffDist: (a.runoffDist || 0) + ((b.runoffDist || 0) - (a.runoffDist || 0)) * t,
            }),
          })
        : densifyOpenPolyline(smooth, 1, {
            interpolate: (a, b, t) => ({
              x: a.x + (b.x - a.x) * t,
              z: a.z + (b.z - a.z) * t,
              y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t,
              type: a.type ?? b.type,
              collidable: a.collidable !== false && b.collidable !== false,
              sourceIndex: a.sourceIndex,
              runoffDist: (a.runoffDist || 0) + ((b.runoffDist || 0) - (a.runoffDist || 0)) * t,
            }),
          });

      const limit = run.closed ? visual.length : visual.length - 1;
      for (let i = 0; i < limit; i++) {
        const iNext = (i + 1) % visual.length;
        const posA = visual[i];
        const posB = visual[iNext];
        if (Math.abs(posA.sourceIndex - posB.sourceIndex) > 1 && !(posA.sourceIndex === n - 1 && posB.sourceIndex === 0)) continue;
        if (isOpenAtIndex(posA.sourceIndex) || isOpenAtIndex(posB.sourceIndex)) continue;
        const type = posA.type || sideBarrierType[posA.sourceIndex || 0];

        const spanDx = posB.x - posA.x;
        const spanDz = posB.z - posA.z;
        const spanLen = Math.sqrt(spanDx * spanDx + spanDz * spanDz);
        if (spanLen < 0.01) continue;

        const angle = Math.atan2(spanDz, spanDx);
        // Surveyed tracks draw walls from the traced polylines below; the
        // procedural per-side loop still runs to produce the AI clearance
        // colliders, but its wall meshes are skipped.
        if (geoCollections && !surveyedBarriers) this._fillSpan(posA, posB, spanLen, angle, type, i, geoCollections, side);
      }
    }

    // Rebuild this side's collider along the smoothed wall path, substituting the
    // smoothed coordinates for collidable points and keeping the original
    // (non-collidable) opening points so the densify step leaves gaps non-solid.
    const sideCollider = side === 1 ? colliderLeft : colliderRight;
    for (const p of barrierPositions) {
      const sm = p.collidable !== false ? smoothedByIndex.get(p.sourceIndex) : null;
      sideCollider.push(sm ? { ...p, x: sm.x, z: sm.z, y: sm.y } : p);
    }
  }

  // Surveyed walls: fill the same geoCollections from the traced polylines so the
  // shared material/merge below gives them the real armco/tecpro + catch-fence +
  // sponsor treatment. Barrier type is sampled from the nearest centerline point
  // so the wall-type mix matches the procedural distribution.
  if (geoCollections && surveyedBarriers) {
    this._fillSurveyedSpans(surveyedBarriers, geoCollections, points, barrierType);
  }
  if (geoCollections && additionalSurveyedBarriers) {
    this._fillSurveyedSpans(additionalSurveyedBarriers, geoCollections, points, barrierType);
  }

  // Visual barrier meshes — skip in headless (Node.js) mode
  if (isBrowser) {
    const loader = new THREE.TextureLoader();

    const tireAlbedo = loader.load('textures/06_tire_rubber/albedo.png');
    const tireNormal = loader.load('textures/06_tire_rubber/normal.png');
    const tireRoughness = loader.load('textures/06_tire_rubber/roughness.png');
    const tireAo = loader.load('textures/06_tire_rubber/ao.png');
    [tireAlbedo, tireNormal, tireRoughness, tireAo].forEach(t => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(2, 2);
    });
    tireAlbedo.colorSpace = THREE.SRGBColorSpace;

    const aluminumAlbedo = loader.load('textures/07_brushed_aluminum/albedo.png');
    const aluminumNormal = loader.load('textures/07_brushed_aluminum/normal.png');
    const aluminumRoughness = loader.load('textures/07_brushed_aluminum/roughness.png');
    const aluminumMetalness = loader.load('textures/07_brushed_aluminum/metalness.png');
    [aluminumAlbedo, aluminumNormal, aluminumRoughness, aluminumMetalness].forEach(t => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(8, 1);
    });
    aluminumAlbedo.colorSpace = THREE.SRGBColorSpace;

    const concreteTex = createConcreteTexture();
    const fenceTex = createCatchFenceTexture();

    const tecproMats = this.safeBarrier.getMaterials();
    const materials = {
      tireBlack: new THREE.MeshStandardMaterial({
        map: tireAlbedo, normalMap: tireNormal,
        roughnessMap: tireRoughness, aoMap: tireAo,
        roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide
      }),
      ...tecproMats,
      concrete: new THREE.MeshStandardMaterial({
        map: concreteTex, color: new THREE.Color(barrierStyle?.concreteColor || '#ffffff'),
        roughness: 0.85, metalness: 0.0, side: THREE.DoubleSide
      }),
      armcoRail: new THREE.MeshStandardMaterial({
        map: aluminumAlbedo, normalMap: aluminumNormal,
        roughnessMap: aluminumRoughness, metalnessMap: aluminumMetalness,
        roughness: 0.4, metalness: 0.8, side: THREE.DoubleSide
      }),
      armcoPost: new THREE.MeshStandardMaterial({
        color: 0x777777, roughness: 0.5, metalness: 0.7, side: THREE.DoubleSide
      }),
      armcoRailLower: new THREE.MeshStandardMaterial({
        map: aluminumAlbedo, normalMap: aluminumNormal,
        roughnessMap: aluminumRoughness, metalnessMap: aluminumMetalness,
        roughness: 0.4, metalness: 0.8, side: THREE.DoubleSide
      }),
      catchFence: new THREE.MeshStandardMaterial({
        map: fenceTex, color: new THREE.Color(barrierStyle?.fenceColor || '#ffffff'),
        transparent: true, opacity: barrierStyle?.fenceOpacity ?? 0.25,
        roughness: 0.6, metalness: 0.4, side: THREE.DoubleSide, depthWrite: false
      }),
      // Tensioning cables along the top and across the mesh — dark, opaque,
      // so they read as crisp horizontal lines against the translucent weave.
      fenceCable: new THREE.MeshStandardMaterial({
        color: new THREE.Color(barrierStyle?.fenceCableColor || '#3a3f44'),
        roughness: 0.45, metalness: 0.7, side: THREE.DoubleSide
      }),
      // Light galvanized cable-anchor brackets that cap each post.
      fenceBracket: new THREE.MeshStandardMaterial({
        color: new THREE.Color(barrierStyle?.fenceBracketColor || '#d6d8d2'),
        roughness: 0.55, metalness: 0.5, side: THREE.DoubleSide
      })
    };

    for (const [key, geos] of Object.entries(geoCollections)) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, materials[key]);
      mesh.name = `barrier_${key}`;
      mesh.userData.subsystem = 'barrier';
      mesh.castShadow = true;
      if (key === 'catchFence') mesh.castShadow = false;
      trackGroup.add(mesh);
    }
  }

  // Densify collider polylines so no gap exceeds maxGap meters.
  // Visual barriers interpolate between points, but collision detection
  // uses point-to-segment checks — large gaps let cars slip through.
  const maxGap = 3;
  function densify(polyline) {
    const result = [];
    for (let i = 0; i < polyline.length; i++) {
      const a = polyline[i];
      const b = polyline[(i + 1) % polyline.length];
      result.push(a);
      const dx = b.x - a.x, dz = b.z - a.z, dy = (b.y || 0) - (a.y || 0);
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist > maxGap) {
        const steps = Math.ceil(dist / maxGap);
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          result.push({
            x: a.x + dx * t,
            z: a.z + dz * t,
            y: (a.y || 0) + dy * t,
            type: a.type,
            collidable: a.collidable !== false && b.collidable !== false,
            sourceIndex: a.sourceIndex,
            runoffDist: a.runoffDist
          });
        }
      }
    }
    return result;
  }

  return { left: densify(colliderLeft), right: densify(colliderRight) };
}

// Fill geoCollections with wall spans following the surveyed polylines, using the
// real _fillSpan machinery (armco/tecpro/concrete/tire + catch fence + sponsors).
// Points are WORLD-space ({x, z:-trackZ, y}) matching trackGroup. `left` is a
// closed loop; `right`/`pit` are open. A small skirt sinks the base into the
// ground so the wall never floats over uneven terrain.
export function _fillSurveyedSpans(barriers, geoCollections, centerlinePoints, barrierTypePerPoint) {
  // Drop the barrier base just below the ground so it never floats over a small
  // gap, WITHOUT burying the body. The world-ground sits GAP (~0.15 m) under the
  // barrier foot (foot = getElevationAt; ground = getElevationAt − GAP), so a 0.2 m
  // skirt lands the base ~0.05 m into the ground. The old 0.6 m value buried >half
  // of a 1.05 m barrier back when the foot elevation was unreliable; it's accurate
  // now (pin heightmap + conform-before-snapshot), so the deep skirt only hid the
  // wall. Verified by scripts/repro-wall-elevation.mjs.
  const SKIRT = 0.2;
  // centerlinePoints are track-space; compare in world space (z negated).
  const clW = centerlinePoints.map(p => ({ x: p.x, z: -p.z }));
  const nearestType = (x, z) => {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < clW.length; i++) {
      const d = (clW[i].x - x) ** 2 + (clW[i].z - z) ** 2;
      if (d < bd) { bd = d; bi = i; }
    }
    return barrierTypePerPoint[bi] || 1;
  };
  let index = 0;
  for (const [key, loop] of [['left', true], ['right', false], ['pit', false]]) {
    const pts = barriers[key];
    if (!Array.isArray(pts) || pts.length === 0) continue;
    const polylines = pts[0]?.x !== undefined ? [pts] : pts;
    const side = key === 'left' ? 1 : -1;
    for (const polyline of polylines) {
      if (!Array.isArray(polyline) || polyline.length < 2) continue;
      const segs = loop ? polyline.length : polyline.length - 1;
      for (let i = 0; i < segs; i++, index++) {
        const A = polyline[i];
        const B = polyline[loop ? (i + 1) % polyline.length : i + 1];
        const posA = { x: A.x, z: A.z, y: (A.y || 0) - SKIRT };
        const posB = { x: B.x, z: B.z, y: (B.y || 0) - SKIRT };
        const dx = posB.x - posA.x, dz = posB.z - posA.z;
        const spanLen = Math.hypot(dx, dz);
        if (spanLen < 0.01) continue;
        const angle = Math.atan2(dz, dx);
        const type = A.type || B.type || nearestType((A.x + B.x) / 2, (A.z + B.z) / 2);
        this._fillSpan(posA, posB, spanLen, angle, type, index, geoCollections, side);
      }
    }
  }
}

export function _fillSpan(posA, posB, spanLen, angle, type, index, geoCollections, trackSide = 1) {
  const midX = (posA.x + posB.x) / 2;
  const midZ = (posA.z + posB.z) / 2;
  const midY = ((posA.y || 0) + (posB.y || 0)) / 2;
  let barrierTopHeight = 1.0;

  switch (type) {
    case 1: // Armco — one stretched rail covering full span
      this._addArmco(midX, midZ, midY, angle, spanLen, geoCollections);
      barrierTopHeight = 0.75;
      break;
    case 2: { // SafeBarrier — 2.0-unit blocks end-to-end
      const blockW = SafeBarrier.BLOCK_WIDTH;
      const count = Math.max(1, Math.ceil(spanLen / blockW));
      const step = spanLen / count;
      const dx = (posB.x - posA.x) / spanLen;
      const dz = (posB.z - posA.z) / spanLen;
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) * step;
        const bx = posA.x + dx * t;
        const bz = posA.z + dz * t;
        const by = (posA.y || 0) + ((posB.y || 0) - (posA.y || 0)) * (t / spanLen);
        const sponsorSpan = 4;
        const sponsorGroupSize = 30;
        const sponsorGapSize = 8;
        const cycleStep = sponsorGroupSize + sponsorGapSize;
        let sponsorIdx = -1;
        let sponsorW = 0;
        let sponsorU0 = 0;
        let sponsorU1 = 1;

        if (this.safeBarrier.sponsorCount > 0) {
          const posInCycle = (index + k) % (cycleStep * this.safeBarrier.sponsorCount);
          const groupIdx = Math.floor(posInCycle / cycleStep);
          const posInGroup = posInCycle % cycleStep;
          const isInGroup = posInGroup < sponsorGroupSize;
          if (isInGroup) {
            const spanOffset = posInGroup % sponsorSpan;
            const spanStart = posInGroup - spanOffset;
            const spanBlocks = Math.min(sponsorSpan, sponsorGroupSize - spanStart);
            sponsorIdx = groupIdx;
            sponsorW = step;
            sponsorU0 = spanOffset / spanBlocks;
            sponsorU1 = (spanOffset + 1) / spanBlocks;
          }
        }

        this.safeBarrier.addBlock(bx, bz, by, angle, step, geoCollections, sponsorIdx, sponsorW, trackSide, sponsorU0, sponsorU1);
      }
      barrierTopHeight = SafeBarrier.LAYERS * SafeBarrier.LAYER_HEIGHT
        + (SafeBarrier.LAYERS - 1) * SafeBarrier.GAP
        + SafeBarrier.CAP_HEIGHT;
      break;
    }
    case 3: { // Tire wall — tightly packed like real race barriers
      const spacing = 0.66;  // Reduced spacing so tires touch
      const count = Math.max(1, Math.round(spanLen / spacing));
      const step = spanLen / count;
      const dx = (posB.x - posA.x) / spanLen;
      const dz = (posB.z - posA.z) / spanLen;
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) * step;
        const by = (posA.y || 0) + ((posB.y || 0) - (posA.y || 0)) * (t / spanLen);
        const bx = posA.x + dx * t;
        const bz = posA.z + dz * t;
        this._addTireWall(bx, bz, by, angle, index + k, geoCollections);
      }
      barrierTopHeight = 2.0;
      break;
    }
    case 4: { // Concrete — short blocks (curve-conforming), long slab texture
      const blockW = 0.75;
      const slabLength = this._activeBarrierStyle?.concreteSlabLength || 4.0;
      const count = Math.max(1, Math.ceil(spanLen / blockW));
      const step = spanLen / count;
      const dx = (posB.x - posA.x) / spanLen;
      const dz = (posB.z - posA.z) / spanLen;
      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) * step;
        const bx = posA.x + dx * t;
        const bz = posA.z + dz * t;
        const by = (posA.y || 0) + ((posB.y || 0) - (posA.y || 0)) * (t / spanLen);
        // Pass the along-wall distance so UVs flow continuously across blocks
        // instead of restarting each block (which caused the tight texture tile).
        this._addConcrete(bx, bz, by, angle, step, geoCollections, t, slabLength);
      }
      barrierTopHeight = 1.05;
      break;
    }
  }

  this._addCatchFence(midX, midZ, midY, angle, spanLen, barrierTopHeight, geoCollections, index, trackSide);
}

export function _addTireWall(bx, bz, by, angle, index, geoCollections) {
  const stackHeight = (index % 3 === 0) ? 3 : 2;
  const outerR = 0.33;
  const tubeR = 0.12;
  // Tires should touch - reduce vertical spacing
  const vertSpacing = outerR * 1.85 + tubeR * 0.3;
  // Reduce depth offset so tires are closer together
  const depthOffset = outerR * 1.4;
  const perpX = Math.sin(angle) * depthOffset;
  const perpZ = Math.cos(angle) * depthOffset;

  for (let depth = 0; depth < 2; depth++) {
    const ox = depth === 0 ? 0 : perpX;
    const oz = depth === 0 ? 0 : perpZ;
    const rows = depth === 0 ? stackHeight : Math.max(1, stackHeight - 1);
    const vOff = depth === 1 ? vertSpacing * 0.5 : 0;

    for (let row = 0; row < rows; row++) {
      // Higher segment count for smoother tires
      const geo = new THREE.TorusGeometry(outerR, tubeR, 12, 24);
      geo.rotateX(Math.PI / 2);
      
      // Add slight random rotation for natural look
      const rotMat = new THREE.Matrix4();
      const randomRot = (Math.random() - 0.5) * 0.3;
      rotMat.makeRotationY(-angle + randomRot);
      
      // Add slight random position offset for natural stacking
      const posJitter = (Math.random() - 0.5) * 0.05;
      const posMat = new THREE.Matrix4();
      posMat.makeTranslation(
        bx + ox + Math.cos(angle) * posJitter,
        by + row * vertSpacing + outerR + tubeR + vOff,
        bz + oz + Math.sin(angle) * posJitter
      );
      
      geo.applyMatrix4(rotMat);
      geo.applyMatrix4(posMat);

      // All tires now use black textured material for realism
      // Colored tires looked artificial - using all black tires instead
      geoCollections.tireBlack.push(geo);
    }
  }
}

export function _addConcrete(bx, bz, by, angle, width, geoCollections, distanceAlong = 0, slabLength = 4.0) {
  // Jersey barrier profile: wider base, narrower top with sloped face
  const baseW = 0.6, topW = 0.25, height = 1.05;
  const shape = new THREE.Shape();
  shape.moveTo(-baseW / 2, 0);
  shape.lineTo(baseW / 2, 0);
  shape.lineTo(topW / 2, height);
  shape.lineTo(-topW / 2, height);
  shape.closePath();

  const extrudeSettings = { depth: width, bevelEnabled: false };
  const geo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
  // ExtrudeGeometry extrudes along +Z from 0..depth; center it then rotate to span along X
  geo.translate(0, 0, -width / 2);
  geo.rotateY(Math.PI / 2);

  // Continuous slab UVs (local frame: X = along-wall, Y = height). U accumulates
  // with the block's distance along the wall so one texture tile = one slabLength
  // panel; V maps height with the base at the texture bottom (grime side).
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let vi = 0; vi < pos.count; vi++) {
    uv.setXY(vi, (distanceAlong + pos.getX(vi)) / slabLength, 1 - pos.getY(vi) / height);
  }
  uv.needsUpdate = true;

  const rotMat = new THREE.Matrix4();
  rotMat.makeRotationY(-angle);
  const posMat = new THREE.Matrix4();
  posMat.makeTranslation(bx, by, bz);
  geo.applyMatrix4(rotMat);
  geo.applyMatrix4(posMat);
  geoCollections.concrete.push(geo);
}

export function _addArmco(bx, bz, by, angle, spanLen, geoCollections) {
  // Upper W-beam rail
  const railGeo = new THREE.BoxGeometry(spanLen, 0.3, 0.08);
  const railRot = new THREE.Matrix4();
  railRot.makeRotationY(-angle);
  const railPos = new THREE.Matrix4();
  railPos.makeTranslation(bx, by + 0.55, bz);
  railGeo.applyMatrix4(railRot);
  railGeo.applyMatrix4(railPos);
  geoCollections.armcoRail.push(railGeo);

  // Lower W-beam rail
  const lowerGeo = new THREE.BoxGeometry(spanLen, 0.2, 0.08);
  const lowerRot = new THREE.Matrix4();
  lowerRot.makeRotationY(-angle);
  const lowerPos = new THREE.Matrix4();
  lowerPos.makeTranslation(bx, by + 0.2, bz);
  lowerGeo.applyMatrix4(lowerRot);
  lowerGeo.applyMatrix4(lowerPos);
  geoCollections.armcoRailLower.push(lowerGeo);

  // Posts every ~3 units
  const postSpacing = 3.0;
  const postCount = Math.max(1, Math.round(spanLen / postSpacing));
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  for (let p = 0; p < postCount; p++) {
    const t = ((p + 0.5) / postCount - 0.5) * spanLen;
    const px = bx + dx * t;
    const pz = bz + dz * t;
    const postGeo = new THREE.BoxGeometry(0.06, 0.75, 0.06);
    const postRot = new THREE.Matrix4();
    postRot.makeRotationY(-angle);
    const postPos = new THREE.Matrix4();
    postPos.makeTranslation(px, by + 0.375, pz);
    postGeo.applyMatrix4(postRot);
    postGeo.applyMatrix4(postPos);
    geoCollections.armcoPost.push(postGeo);
  }
}

export function _addCatchFence(bx, bz, by, angle, spanLen, barrierTopHeight, geoCollections, index = 0, trackSide = 1) {
  const style = this._activeBarrierStyle || {};
  const baseFenceHeight = style.fenceHeight || 2.5;
  // Keep the fence crown at a constant elevation regardless of barrier type.
  // baseFenceHeight is measured from the tecpro top; shorter barriers (concrete,
  // armco) get a correspondingly taller fence so the top lines up across
  // transitions instead of stepping down.
  const refTopHeight = SafeBarrier.LAYERS * SafeBarrier.LAYER_HEIGHT
    + (SafeBarrier.LAYERS - 1) * SafeBarrier.GAP
    + SafeBarrier.CAP_HEIGHT;
  const fenceHeight = Math.max(0.5, baseFenceHeight + (refTopHeight - barrierTopHeight));
  const fenceBaseY = by + barrierTopHeight;
  const topY = fenceBaseY + fenceHeight;

  // Track-direction and inward (toward the cars) horizontal unit vectors.
  const dx = Math.cos(angle);
  const dz = Math.sin(angle);
  const wx = -Math.sin(angle) * trackSide;  // inward normal x (toward the cars)
  const wz = Math.cos(angle) * trackSide;   // inward normal z (toward the cars)

  const yRot = new THREE.Matrix4().makeRotationY(-angle);

  // --- Main vertical mesh panel ---
  const fenceGeo = new THREE.PlaneGeometry(spanLen, fenceHeight);
  fenceGeo.applyMatrix4(yRot);
  fenceGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(bx, fenceBaseY + fenceHeight / 2, bz));
  geoCollections.catchFence.push(fenceGeo);

  // --- Cranked top: the mesh leans toward the track to catch debris ---
  const crankSlant = style.fenceCrankSlant ?? Math.min(0.9, fenceHeight * 0.18);
  const crankAngle = (style.fenceCrankAngleDeg ?? 32) * Math.PI / 180; // from vertical
  // Unit vector pointing up-and-inward along the crank.
  const sx = wx * Math.sin(crankAngle);
  const sy = Math.cos(crankAngle);
  const sz = wz * Math.sin(crankAngle);
  const hasCrank = crankSlant > 0.05;
  // Tip-of-crank position (top edge of the leaning panel).
  const tipX = bx + sx * crankSlant;
  const tipY = topY + sy * crankSlant;
  const tipZ = bz + sz * crankSlant;
  if (hasCrank) {
    const ax = new THREE.Vector3(dx, 0, dz);
    const ay = new THREE.Vector3(sx, sy, sz);
    const az = new THREE.Vector3().crossVectors(ax, ay).normalize();
    const crankBasis = new THREE.Matrix4().makeBasis(ax, ay, az);
    const crankGeo = new THREE.PlaneGeometry(spanLen, crankSlant);
    crankGeo.applyMatrix4(crankBasis);
    crankGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(
      bx + sx * crankSlant / 2,
      topY + sy * crankSlant / 2,
      bz + sz * crankSlant / 2
    ));
    geoCollections.catchFence.push(crankGeo);
  }

  // --- Horizontal tension cables across the mesh and along the kink/tip ---
  if (spanLen >= 0.4) {
    const cableR = style.fenceCableRadius ?? 0.05;
    const cableCount = style.fenceCableCount ?? 3;
    const addCable = (cx, cy, cz) => {
      const g = new THREE.BoxGeometry(spanLen, cableR, cableR);
      g.applyMatrix4(yRot);
      g.applyMatrix4(new THREE.Matrix4().makeTranslation(cx, cy, cz));
      geoCollections.fenceCable.push(g);
    };
    for (let c = 1; c <= cableCount; c++) {
      addCable(bx, fenceBaseY + fenceHeight * (c / (cableCount + 1)), bz);
    }
    addCable(bx, topY, bz);            // cable at the kink
    if (hasCrank) addCable(tipX, tipY, tipZ); // cable along the leaning tip
  }

  const bannerEvery = style.fenceSponsorEvery || 0;
  const bannerOffset = trackSide === 1 ? 0.025 : -0.025;
  const postSpacing = this._activeBarrierStyle?.fencePostSpacing || 8.0;
  const postStride = Math.max(1, Math.round(postSpacing / Math.max(0.75, spanLen)));
  const placePosts = index % postStride === 0;

  if (bannerEvery > 0 && placePosts && (index + (trackSide === 1 ? 0 : 5)) % bannerEvery === 0 && spanLen >= 3) {
    const sponsorIndex = Math.floor(index / bannerEvery) % this.safeBarrier.sponsorCount;
    const key = `tecproSponsor_${sponsorIndex}`;
    if (!geoCollections[key]) geoCollections[key] = [];
    const width = Math.min(spanLen * 0.86, this._activeBarrierStyle?.fenceSponsorWidth || 9);
    const height = Math.min(fenceHeight * 0.58, this._activeBarrierStyle?.fenceSponsorHeight || 2.5);
    const bannerGeo = new THREE.PlaneGeometry(width, height);
    const bannerRot = new THREE.Matrix4();
    bannerRot.makeRotationY(-angle);
    const bannerPos = new THREE.Matrix4();
    bannerPos.makeTranslation(
      bx + Math.sin(angle) * bannerOffset,
      fenceBaseY + fenceHeight * 0.55,
      bz - Math.cos(angle) * bannerOffset
    );
    bannerGeo.applyMatrix4(bannerRot);
    bannerGeo.applyMatrix4(bannerPos);
    geoCollections[key].push(bannerGeo);
  }

  if (!placePosts) return;

  const postCount = Math.max(1, Math.round(spanLen / postSpacing));
  const postW = style.fencePostWidth ?? 0.11;
  // Shared crank basis for orienting angled post caps along the lean.
  let crankBasis = null;
  if (hasCrank) {
    const ax = new THREE.Vector3(dx, 0, dz);
    const ay = new THREE.Vector3(sx, sy, sz);
    const az = new THREE.Vector3().crossVectors(ax, ay).normalize();
    crankBasis = new THREE.Matrix4().makeBasis(ax, ay, az);
  }
  for (let p = 0; p < postCount; p++) {
    const t = ((p + 0.5) / postCount - 0.5) * spanLen;
    const px = bx + dx * t;
    const pz = bz + dz * t;

    // Vertical post.
    const postGeo = new THREE.BoxGeometry(postW, fenceHeight, postW);
    postGeo.applyMatrix4(yRot);
    postGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(px, fenceBaseY + fenceHeight / 2, pz));
    geoCollections.armcoPost.push(postGeo);

    // Angled cap that carries the cranked mesh toward the track.
    if (hasCrank) {
      const capGeo = new THREE.BoxGeometry(postW * 0.9, crankSlant, postW * 0.9);
      capGeo.applyMatrix4(crankBasis);
      capGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(
        px + sx * crankSlant / 2,
        topY + sy * crankSlant / 2,
        pz + sz * crankSlant / 2
      ));
      geoCollections.armcoPost.push(capGeo);
    }

    // Light cable-anchor bracket at the kink where the post bends.
    const brW = postW * 1.8;
    const bracketGeo = new THREE.BoxGeometry(brW, brW * 0.8, brW);
    bracketGeo.applyMatrix4(yRot);
    bracketGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(px, topY, pz));
    geoCollections.fenceBracket.push(bracketGeo);
  }
}

function splitBarrierRuns(points) {
  if (!Array.isArray(points) || points.length === 0) return [];

  const runs = [];
  let current = [];

  for (const point of points) {
    if (point.collidable === false) {
      if (current.length > 1) runs.push(current);
      current = [];
      continue;
    }
    current.push(point);
  }

  if (current.length > 1) runs.push(current);
  if (runs.length === 0) return [];

  const firstStartsAtZero = runs[0][0]?.sourceIndex === 0;
  const lastEndsAtWrap = runs[runs.length - 1][runs[runs.length - 1].length - 1]?.sourceIndex === points.length - 1;
  if (runs.length > 1 && firstStartsAtZero && lastEndsAtWrap) {
    const merged = runs[runs.length - 1].concat(runs[0]);
    runs[0] = merged;
    runs.pop();
  }

  if (runs.length === 1 && runs[0].length === points.length) {
    return [{ points: runs[0], closed: true }];
  }

  return runs.map(run => ({ points: run, closed: false }));
}

export function _buildTrackEdges(points, pitLane = null) {
  const halfWidth = this.trackWidth / 2;
  const { normals, leftPoints, rightPoints } = computeCenterlineEdges(points, halfWidth);
  const barrierOpenings = [];

  const barrierLeftPoints = leftPoints.map(p => ({ ...p }));
  const barrierRightPoints = rightPoints.map(p => ({ ...p }));

  applyPitWidening({
    points, pitLane, leftPoints, rightPoints,
    barrierLeftPoints, barrierRightPoints, normals, halfWidth,
    barrierOpenings, resampleOpenPolyline: this.resampleOpenPolyline.bind(this),
  });

  return { normals, leftPoints, rightPoints, barrierLeftPoints, barrierRightPoints, barrierOpenings };
}
