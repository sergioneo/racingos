import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Grandstand, PitBuilding } from './grandstand.js';
import { SafeBarrier } from './tecpro-barrier.js';
import { ROADWAY_LAYERS, SURFACE_LAYERS } from './layers.js';
import { sampleTerrainPatchHeight } from './track/terrain-patch-sampler.js';
import * as environmentBuildingMethods from './environment/buildings.js';
import * as environmentZoneMethods from './environment/zones.js';
import * as environmentParkingLotMethods from './environment/parking-lot.js';
import * as environmentHangarMethods from './environment/hangar.js';
import { addBackgroundTerrain, TerrainHeightmap } from './environment/terrain.js';
import { computeFallbackGroundY, isFlatCenterline } from './environment/terrain-fallback.js';
import * as environmentSharedPlacementMethods from './environment/shared-placement.js';
import * as environmentVegetationMethods from './environment/vegetation.js';
import * as environmentTracksideExtrasMethods from './environment/trackside-extras.js';
import { TREE_RENDERING_ENABLED, TREE_DENSITY_SCALE, TREE_SPACING_MULTIPLIER } from './environment/tree-config.js';

export class EnvironmentRenderer {
  constructor(game) {
    this.game = game;
    this.roadwaySegments  = [];
    this.terrainHeightmap = null;
    this.grandstandBlockerPolygons = [];
  }

  async loadTerrainHeightmap(trackId) {
    this.terrainHeightmap = await TerrainHeightmap.load(trackId);
    if (this.terrainHeightmap) console.log(`[terrain] heightmap loaded for ${trackId}`);
  }

  get scene() { return this.game.scene; }
  get track() { return this.game.track; }
  get envConfig() { return this.game.envConfig; }
  get envZones() { return this.game.envZones; }

  displaceTerrain() {
    const groundMesh = this.game.groundMesh;
    if (!groundMesh) return;
    const tStart = performance.now();

    const geometry = groundMesh.geometry;
    const posAttr  = geometry.attributes.position;
    const N = posAttr.count; // (segments+1)²
    const W = Math.round(Math.sqrt(N));

    const rawY = new Float32Array(N);

    if (this.terrainHeightmap) {
      // ── Heightmap path: sample pre-computed SRTM grid ──────────────────────
      // Subtract a small offset so the ground always sits physically below the
      // track surface (which is at exactly track_y).  The heightmap blends
      // toward the GeoJSON centerline elevation near the road, so without this
      // gap the ground would z-fight with the tarmac mesh.
      // No smoothing pass here — bilinear interpolation is already smooth.
      const hm  = this.terrainHeightmap;
      const GAP = 0.15;
      // Surveyed tracks: the heightmap is pin-sparse, so near the track rebase the
      // ground on the pin-blended track elevation (getElevationAt) — unsurveyed
      // runoff then follows the track instead of the coarse grid's overshoot,
      // matching the surveyed surfaces/car which drape the same way.
      const surveyed = !!this.track?.surveyedBarriers;
      const SURFACE_MASK_GAP = 4.0;
      const SURFACE_MASK_FADE = 18.0;
      const BARRIER_CUT_GAP = 2.2;
      const BARRIER_CUT_FADE = 7.0;
      const SMOOTH_BLEND = 0.35;
      const SMOOTH_RADIUS = 30.0;

      // One-time proximity grid: only vertices near the track corridor (or
      // any masked geometry) can be affected by surface masking, barrier cuts,
      // or the near-track smoothing blend. Without it, every vertex of the
      // ~103k ground plane runs full polygon/segment distance queries three
      // times over — multi-second loads on tracks with a heightmap.
      const CELL = 25;
      const NEAR = 80; // covers mask padding (42) + fades + cell rounding
      const nearCells = new Set();
      const cellKey = (cx, cz) => (cx + 512) * 4096 + (cz + 512);
      const dilate = Math.ceil(NEAR / CELL);
      const seed = (px, pz) => {
        const cx = Math.round(px / CELL);
        const cz = Math.round(pz / CELL);
        for (let dx = -dilate; dx <= dilate; dx++) {
          for (let dz = -dilate; dz <= dilate; dz++) nearCells.add(cellKey(cx + dx, cz + dz));
        }
      };
      for (const p of this.track?.worldCenterline || []) seed(p.x, p.z);
      for (const v of this.track?.kerbVolumes || []) for (const p of v.polygon || []) seed(p.x, p.z);
      for (const a of this.track?.runoffAreas || []) for (const p of a.polygon || []) seed(p.x, p.z);
      for (const zone of this._getTerrainPatchZones()) {
        for (const p of this._getTerrainZonePolygon(zone) || []) seed(p.x, p.z);
      }
      // Pit lane points are in original coords (world z = -p.z), see surface-detection.js
      for (const p of this.track?.pitLane?.leftPoints || []) seed(p.x, -p.z);
      for (const pts of [this.track?.barrierColliders?.left || [], this.track?.barrierColliders?.right || []]) {
        for (const p of pts) seed(p.x, p.z);
      }
      const isNear = (x, z) => nearCells.has(cellKey(Math.round(x / CELL), Math.round(z / CELL)));

      // Cache mask/barrier distances from this pass — the smoothing passes
      // below need the same values and used to recompute them per pass.
      const maskDistArr = new Float32Array(N).fill(Infinity);
      const barrierDistArr = new Float32Array(N).fill(Infinity);
      let nearCount = 0;

      for (let i = 0; i < N; i++) {
        const x = posAttr.getX(i);
        const z = posAttr.getZ(i);
        rawY[i] = Math.max(0, hm.getAt(x, z) - GAP);
        if (!isNear(x, z)) continue;
        nearCount++;
        if (surveyed) {
          // Ground follows the pin-blended track elevation just below the
          // surfaces — raised AND lowered to match (not min), so off-track never
          // drops into a pit below the track and the walls don't tower over a low
          // ground. The surveyed runoff renders on top (polygonOffset), so the
          // deep surface mask below isn't needed.
          const ty = this.track?.getElevationAt?.(x, z)?.y;
          if (Number.isFinite(ty)) rawY[i] = Math.max(0, ty - GAP);
          continue;
        }
        const maskDistance = this._surfaceGroundMaskDistance(x, z);
        maskDistArr[i] = maskDistance;
        const barrierDistance = this._minDistanceToBarriers(x, z);
        barrierDistArr[i] = Number.isFinite(barrierDistance) ? barrierDistance : Infinity;
        if (Number.isFinite(maskDistance)) {
          const trackY = this.track?.getElevationAt?.(x, z)?.y ?? rawY[i];
          const maskDepth = maskDistance <= 0
            ? SURFACE_MASK_GAP
            : SURFACE_MASK_GAP * Math.max(0, 1 - maskDistance / SURFACE_MASK_FADE);
          let targetY = trackY - maskDepth;

          if (barrierDistance < BARRIER_CUT_FADE) {
            const extraCut = BARRIER_CUT_GAP * Math.max(0, 1 - barrierDistance / BARRIER_CUT_FADE);
            targetY = Math.min(targetY, trackY - extraCut);
          }

          rawY[i] = Math.max(0, Math.min(rawY[i], targetY));
        }
      }

      const smoothed = new Float32Array(N);
      for (let pass = 0; pass < 2; pass++) {
        for (let iy = 0; iy < W; iy++) {
          for (let ix = 0; ix < W; ix++) {
            const idx = iy * W + ix;
            let sum = rawY[idx];
            let count = 1;
            if (ix > 0)   { sum += rawY[idx - 1]; count++; }
            if (ix < W-1) { sum += rawY[idx + 1]; count++; }
            if (iy > 0)   { sum += rawY[idx - W]; count++; }
            if (iy < W-1) { sum += rawY[idx + W]; count++; }
            smoothed[idx] = sum / count;
          }
        }

        for (let i = 0; i < N; i++) {
          if (maskDistArr[i] <= SMOOTH_RADIUS || barrierDistArr[i] < SMOOTH_RADIUS) {
            rawY[i] = rawY[i] * (1 - SMOOTH_BLEND) + smoothed[i] * SMOOTH_BLEND;
          }
        }
      }

      for (let i = 0; i < N; i++) posAttr.setY(i, rawY[i]);
      posAttr.needsUpdate = true;
      geometry.computeVertexNormals();
      geometry.computeBoundingSphere();
      console.log(`[load] displaceTerrain (heightmap): ${(performance.now() - tStart).toFixed(0)}ms — ${N} vertices, ${nearCount} near-track`);
      return;
    } else if (this.track?.worldCenterline) {
      // ── Fallback: derive embankment from track centerline elevation ─────────
      // Embankment width scales proportionally to track height so the slope
      // angle stays ~6° everywhere regardless of section elevation.
      //
      // Surveyed tracks (e.g. Spielberg) have wide FLAT runoff at track level out
      // to the outer walls — the surveyed runoff surfaces and the car both sit at
      // the track-surface elevation, so the ground must stay flat there too
      // instead of sloping away (which left the asphalt ground poking ~1.6 m
      // below the surveyed gravel/grass). Keep ground level out to FLAT_OUT, then
      // slope to zero beyond the walls.
      const surveyed = !!this.track?.surveyedBarriers;
      // Flat circuits (no DEM/survey, ~level centerline) keep the ground nearly
      // flush with the track instead of digging the 0.5 m near-track "moat" — that
      // trench made flat painted aprons / runoff sheets float ~0.13 m over the sunk
      // ground (the "floating apron" bug). See environment/terrain-fallback.js.
      const flat = isFlatCenterline(this.track.worldCenterline);

      for (let i = 0; i < N; i++) {
        const x    = posAttr.getX(i);
        const z    = posAttr.getZ(i);
        const info = this.track.getElevationAt(x, z);
        rawY[i] = computeFallbackGroundY(info.y, info.distance, { surveyed, flat });
      }
    }

    // Two-pass 5-point blur: smooths stair-steps from coarse 33 m grid snapping
    // to different track segments with very different elevations.
    const tmp = new Float32Array(N);
    let src = rawY;
    for (let pass = 0; pass < 2; pass++) {
      for (let iy = 0; iy < W; iy++) {
        for (let ix = 0; ix < W; ix++) {
          const idx = iy * W + ix;
          let sum = src[idx], count = 1;
          if (ix > 0)   { sum += src[idx - 1]; count++; }
          if (ix < W-1) { sum += src[idx + 1]; count++; }
          if (iy > 0)   { sum += src[idx - W]; count++; }
          if (iy < W-1) { sum += src[idx + W]; count++; }
          tmp[idx] = sum / count;
        }
      }
      src = tmp.slice();
    }

    for (let i = 0; i < N; i++) posAttr.setY(i, src[i]);
    posAttr.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    console.log(`[load] displaceTerrain (centerline fallback): ${(performance.now() - tStart).toFixed(0)}ms — ${N} vertices`);
  }

  // Sample the TRUE displaced ground surface at (x, z) by raycasting straight
  // down onto the warped ground mesh. This is the only reliable height for
  // off-track props: getElevationAt/heightmap return the track-level elevation,
  // but the fallback ground slopes DOWN to zero beyond ~7 m from the track
  // (see displaceTerrain), so trees placed out in the runoff would otherwise
  // float above the sloped-away ground. Must be called AFTER displaceTerrain.
  sampleGroundHeight(x, z) {
    const groundMesh = this.game?.groundMesh;
    if (!groundMesh) return null;
    groundMesh.updateMatrixWorld();
    if (!this._groundRaycaster) this._groundRaycaster = new THREE.Raycaster();
    this._groundRaycaster.set(new THREE.Vector3(x, 1000, z), new THREE.Vector3(0, -1, 0));
    const hits = this._groundRaycaster.intersectObject(groundMesh, false);
    return hits.length ? hits[0].point.y : null;
  }

  addTracksideDetails() {
    const hasCustomZones = this._hasCustomStructureZones(this.envZones || []);

    if (!hasCustomZones) {
      const startPos = this.track.getStartPosition();
      const startAngle = this.track.getStartAngle();
      // Grandstand goes on the opposite side from the pit lane
      const pitSide = this.track?.pitLane?.side || 'right';
      const perpAngle = startAngle + (pitSide === 'right' ? -Math.PI / 2 : Math.PI / 2);
      const startGround = this.track.getElevationAt ?
        this.track.getElevationAt(startPos.x, startPos.z) : { y: 0 };

      const grandstandGroup = new Grandstand({ size: 'large', style: 'mayan_pyramid' }).createGroup();
      grandstandGroup.userData.subsystem = 'grandstand';
      let gDist = 45;
      let gx = startPos.x + Math.cos(perpAngle) * gDist;
      let gz = startPos.z + Math.sin(perpAngle) * gDist;
      while ((this.track.isOnSurface(gx, gz) || this.track.getDistanceToTrackEdge(gx, gz) < 20) && gDist < 150) {
        gDist += 10;
        gx = startPos.x + Math.cos(perpAngle) * gDist;
        gz = startPos.z + Math.sin(perpAngle) * gDist;
      }
      grandstandGroup.position.set(gx, startGround.y, gz);
      grandstandGroup.rotation.y = -startAngle;
      this.scene.add(grandstandGroup);
      this._registerGrandstandBlocker({ size: 'large', treeExclusionPadding: 18 }, gx, gz, -startAngle);
      this._scrubVegetationInsideGrandstands();

      const pitGroup = new PitBuilding().createGroup();
      pitGroup.userData.subsystem = 'pit';
      // Place pit building on the pit lane side, beyond the pit lane
      const pitAngle = perpAngle + Math.PI; // opposite side from grandstand
      let pitDist = 25;
      if (this.track?.pitLane?.centerline) {
        const cl = this.track.pitLane.centerline;
        const midCl = cl[Math.floor(cl.length / 2)];
        const dx = midCl.x - startPos.x;
        const dz = midCl.z - startPos.z;
        pitDist = Math.sqrt(dx * dx + dz * dz) + this.track.pitLane.halfWidth + 12;
      }
      const px = startPos.x + Math.cos(pitAngle) * pitDist;
      const pz = startPos.z + Math.sin(pitAngle) * pitDist;
      pitGroup.position.set(px, startGround.y, pz);
      pitGroup.rotation.y = -startAngle;
      this.scene.add(pitGroup);
    }

    // Tire stacks — placed around track, skip if on or near track surface
    // Load tire textures
    const loader = new THREE.TextureLoader();
    const tireAlbedo = loader.load('textures/06_tire_rubber/albedo.png');
    const tireNormal = loader.load('textures/06_tire_rubber/normal.png');
    const tireRoughness = loader.load('textures/06_tire_rubber/roughness.png');
    const tireAo = loader.load('textures/06_tire_rubber/ao.png');
    [tireAlbedo, tireNormal, tireRoughness, tireAo].forEach(t => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(1, 1);
    });
    tireAlbedo.colorSpace = THREE.SRGBColorSpace;

    const tireMat = new THREE.MeshStandardMaterial({
      map: tireAlbedo,
      normalMap: tireNormal,
      roughnessMap: tireRoughness,
      aoMap: tireAo,
      roughness: 0.95,
      metalness: 0.0
    });

    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const radius = 80 + Math.random() * 40;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;

      if (this.track.isOnSurface(x, z)) continue;
      if (this.track.getDistanceToTrackEdge && this.track.getDistanceToTrackEdge(x, z) < 5) continue;

      const stackHeight = 3 + Math.floor(Math.random() * 2);
      for (let j = 0; j < stackHeight; j++) {
        // Use torus geometry for realistic tire shape
        const tireGeo = new THREE.TorusGeometry(0.35, 0.14, 12, 24);
        const tire = new THREE.Mesh(tireGeo, tireMat);
        tire.position.set(x, 0.35 + j * 0.5, z);
        tire.rotation.x = Math.PI / 2;
        // Add random rotation and slight tilt for natural look
        tire.rotation.z = Math.random() * 0.3 - 0.15;
        tire.rotation.y = Math.random() * 0.2 - 0.1;
        tire.castShadow = true;
        tire.receiveShadow = true;
        this.scene.add(tire);
      }
    }

    this.addGravelTraps();
    this.addEnvironment();
  }

  addGravelTraps() {
    const gravelMat = new THREE.MeshStandardMaterial({
      color: 0x8a7f7a, roughness: 0.95, metalness: 0.0
    });
    const asphaltMat = new THREE.MeshStandardMaterial({
      color: 0x3a3a3a, roughness: 0.8, metalness: 0.1
    });

    if (!this.track || !this.track.points) return;

    const points = this.track.points;
    const curvatures = this.track.circuitLoader.computeCurvature(points);

    const runoffSections = [];
    const minCurvature = 0.015;
    const minCornerLength = 5;

    let inCorner = false;
    let cornerStart = 0;
    let maxCurvatureInSection = 0;

    for (let i = 0; i < points.length; i++) {
      const curvature = Math.abs(curvatures[i]);

      if (curvature > minCurvature && !inCorner) {
        inCorner = true;
        cornerStart = i;
        maxCurvatureInSection = curvature;
      } else if (curvature > minCurvature && inCorner) {
        maxCurvatureInSection = Math.max(maxCurvatureInSection, curvature);
      } else if (curvature <= minCurvature && inCorner) {
        const cornerLength = i - cornerStart;
        if (cornerLength >= minCornerLength) {
          runoffSections.push({
            start: cornerStart, end: i,
            maxCurvature: maxCurvatureInSection, length: cornerLength
          });
        }
        inCorner = false;
      }
    }

    runoffSections.forEach(section => {
      let apexIdx = section.start;
      let maxCurve = 0;
      for (let i = section.start; i <= section.end; i++) {
        const idx = i % points.length;
        if (Math.abs(curvatures[idx]) > maxCurve) {
          maxCurve = Math.abs(curvatures[idx]);
          apexIdx = idx;
        }
      }

      const exitIdx = Math.min(apexIdx + Math.floor(section.length * 0.6), points.length - 1);
      const exitPoint = points[exitIdx];

      const isHighSpeed = maxCurve < 0.03;
      const useGravel = !isHighSpeed && Math.random() > 0.3;

      const baseSize = 15 + maxCurve * 300;
      const width = Math.min(40, baseSize);
      const height = Math.min(50, baseSize * 1.5);

      const prevIdx = (exitIdx - 1 + points.length) % points.length;
      const nextIdx = (exitIdx + 1) % points.length;
      const prev = points[prevIdx];
      const next = points[nextIdx];

      const v1x = exitPoint.x - prev.x;
      const v1z = exitPoint.z - prev.z;
      const v2x = next.x - exitPoint.x;
      const v2z = next.z - exitPoint.z;
      const cross = v1x * v2z - v1z * v2x;

      const runoffOffset = width * 0.6;
      const offsetX = cross > 0 ? -v1z : v1z;
      const offsetZ = cross > 0 ? v1x : -v1x;
      const offsetLen = Math.sqrt(offsetX * offsetX + offsetZ * offsetZ) || 1;

      const runoffX = exitPoint.x + (offsetX / offsetLen) * runoffOffset;
      const runoffZ = exitPoint.z + (offsetZ / offsetLen) * runoffOffset;

      const trackAngle = Math.atan2(v2z, v2x);

      const runoffGeo = new THREE.PlaneGeometry(width, height);
      const runoff = new THREE.Mesh(runoffGeo, useGravel ? gravelMat : asphaltMat);
      runoff.rotation.x = -Math.PI / 2;
      runoff.rotation.z = trackAngle;
      runoff.position.set(runoffX, -0.04, runoffZ);
      runoff.receiveShadow = true;
      this.scene.add(runoff);
    });

    const additionalTraps = Math.min(3, Math.floor(runoffSections.length * 0.3));
    for (let i = 0; i < additionalTraps; i++) {
      const section = runoffSections[Math.floor(Math.random() * runoffSections.length)];
      const idx = section.start + Math.floor(Math.random() * section.length);
      const point = points[idx % points.length];

      const gx = point.x + (Math.random() - 0.5) * 30;
      const gz = point.z + (Math.random() - 0.5) * 30;
      if (this.track.isOnSurface(gx, -gz)) continue;

      const size = 20 + Math.random() * 15;
      const gravelGeo = new THREE.PlaneGeometry(size, size * 1.2);
      const gravel = new THREE.Mesh(gravelGeo, gravelMat);
      gravel.rotation.x = -Math.PI / 2;
      gravel.rotation.z = Math.random() * Math.PI;
      gravel.position.set(gx, -0.04, gz);
      gravel.receiveShadow = true;
      this.scene.add(gravel);
    }

    this.addTireBarriers(runoffSections, points);
  }

  addTireBarriers(runoffSections, points) {
    // Load tire textures for realistic appearance
    const loader = new THREE.TextureLoader();
    const tireAlbedo = loader.load('textures/06_tire_rubber/albedo.png');
    const tireNormal = loader.load('textures/06_tire_rubber/normal.png');
    const tireRoughness = loader.load('textures/06_tire_rubber/roughness.png');
    const tireAo = loader.load('textures/06_tire_rubber/ao.png');
    [tireAlbedo, tireNormal, tireRoughness, tireAo].forEach(t => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(1, 1);
    });
    tireAlbedo.colorSpace = THREE.SRGBColorSpace;

    const tireMat = new THREE.MeshStandardMaterial({
      map: tireAlbedo,
      normalMap: tireNormal,
      roughnessMap: tireRoughness,
      aoMap: tireAo,
      roughness: 0.95,
      metalness: 0.0
    });

    runoffSections.forEach(section => {
      if (section.maxCurvature < 0.025) {
        const idx = section.start + Math.floor(section.length * 0.7);
        const point = points[idx % points.length];
        const nextPoint = points[(idx + 1) % points.length];

        const angle = Math.atan2(nextPoint.z - point.z, nextPoint.x - point.x);
        const perpAngle = angle + Math.PI / 2;

        const prevIdx = (idx - 1 + points.length) % points.length;
        const prev = points[prevIdx];
        const v1x = point.x - prev.x;
        const v1z = point.z - prev.z;
        const v2x = nextPoint.x - point.x;
        const v2z = nextPoint.z - point.z;
        const cross = v1x * v2z - v1z * v2x;
        const side = cross > 0 ? 1 : -1;

        const barrierX = point.x + Math.cos(perpAngle) * side * 12;
        const barrierZ = point.z + Math.sin(perpAngle) * side * 12;

        if (this.track.isOnSurface(barrierX, -barrierZ)) return;
        if (this.track.getDistanceToTrackEdge && this.track.getDistanceToTrackEdge(barrierX, -barrierZ) < 5) return;

        const stackCount = 5 + Math.floor(Math.random() * 4);
        for (let i = 0; i < stackCount; i++) {
          const tx = barrierX + Math.cos(angle) * i * 1.2;  // Reduced spacing
          const tz = barrierZ + Math.sin(angle) * i * 1.2;
          if (this.track.isOnSurface(tx, -tz)) continue;

          for (let h = 0; h < 3; h++) {
            // Higher segment count for smoother tires
            const tireGeo = new THREE.TorusGeometry(0.6, 0.22, 12, 24);
            const tire = new THREE.Mesh(tireGeo, tireMat);
            tire.position.set(tx, h * 0.45 + 0.35, tz);
            tire.rotation.x = Math.PI / 2;
            tire.rotation.y = angle + (Math.random() - 0.5) * 0.2;
            tire.castShadow = true;
            tire.receiveShadow = true;
            this.scene.add(tire);
          }
        }
      }
    });
  }

  addEnvironment() {
    if (!this.track.barrierColliders) return;

    const envConfig = this.envConfig;
    const envZones = this.envZones || [];
    const startPos = this.track.getStartPosition();
    const leftBarrier = this.track.barrierColliders.left;
    const rightBarrier = this.track.barrierColliders.right;
    const allBarrierPoints = leftBarrier.concat(rightBarrier);

    const dummy = new THREE.Object3D();
    this._seedGrandstandBlockers(envZones, leftBarrier, rightBarrier);

    const distFromStart = (x, z) => {
      const dx = x - startPos.x;
      const dz = z - startPos.z;
      return Math.sqrt(dx * dx + dz * dz);
    };

    const minDistFromBarriers = (x, z) => {
      let min = Infinity;
      for (let i = 0; i < allBarrierPoints.length; i++) {
        const p = allBarrierPoints[i];
        const dx = x - p.x;
        const dz = z - p.z;
        const d = dx * dx + dz * dz;
        if (d < min) min = d;
      }
      return Math.sqrt(min);
    };
    this.game._minDistFromBarriers = minDistFromBarriers;

    // Trees
    const vc = envConfig.vegetation;
    const treeDensity = TREE_RENDERING_ENABLED ? vc.density * TREE_DENSITY_SCALE : 0;
    if (treeDensity > 0) {
      const maxTrees = 300;
      const treeCount = Math.floor(maxTrees * treeDensity);

      const trunkGeo = new THREE.CylinderGeometry(0.3, 0.5, 4, 6);
      const trunkMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(vc.trunkColor) });
      const sphereCanopyGeo = new THREE.SphereGeometry(2.5, 6, 5);
      const sphereCanopyMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(vc.canopyColor) });
      const coneCanopyGeo = new THREE.ConeGeometry(2.0, 6, 6);
      const coneCanopyMat = new THREE.MeshLambertMaterial({
        color: new THREE.Color(vc.canopyColor).offsetHSL(0, 0, -0.05)
      });
      const palmCanopyGeo = new THREE.ConeGeometry(3.5, 2.5, 5);
      const palmCanopyMat = new THREE.MeshLambertMaterial({
        color: new THREE.Color(vc.canopyColor).offsetHSL(0.05, 0, 0.05)
      });

      const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
      const sphereCanopyMesh = new THREE.InstancedMesh(sphereCanopyGeo, sphereCanopyMat, treeCount);
      const coneCanopyMesh = new THREE.InstancedMesh(coneCanopyGeo, coneCanopyMat, treeCount);
      const palmCanopyMesh = new THREE.InstancedMesh(palmCanopyGeo, palmCanopyMat, treeCount);
      trunkMesh.castShadow = true;
      sphereCanopyMesh.castShadow = true;
      coneCanopyMesh.castShadow = true;
      palmCanopyMesh.castShadow = true;

      const treePositions = [];

      const clusterCount = Math.ceil(12 * treeDensity);
      for (let c = 0; c < clusterCount; c++) {
        const trackIdx = Math.floor(Math.random() * leftBarrier.length);
        const trackPoint = leftBarrier[trackIdx];
        const opp = rightBarrier[Math.min(trackIdx, rightBarrier.length - 1)];

        const outX = trackPoint.x - opp.x;
        const outZ = trackPoint.z - opp.z;
        const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
        const nx = outX / outLen;
        const nz = outZ / outLen;

        const side = Math.random() > 0.5 ? 1 : -1;
        const distance = vc.minDistance + Math.random() * (vc.maxDistance - vc.minDistance);
        const clusterX = trackPoint.x + nx * side * distance;
        const clusterZ = trackPoint.z + nz * side * distance;

        if (distFromStart(clusterX, clusterZ) < 50) continue;
        if (minDistFromBarriers(clusterX, clusterZ) < vc.minDistance) continue;
        if (this._isVegetationPlacementBlocked(clusterX, clusterZ, 18)) continue;

        const treesInCluster = Math.ceil(vc.clusterSize * (0.5 + Math.random()));
        for (let t = 0; t < treesInCluster; t++) {
          const tx = clusterX + (Math.random() - 0.5) * 25;
          const tz = clusterZ + (Math.random() - 0.5) * 25;
          if (minDistFromBarriers(tx, tz) < vc.minDistance) continue;
          if (this._isVegetationPlacementBlocked(tx, tz, 18)) continue;
          treePositions.push({ x: tx, z: tz, scale: 0.7 + Math.random() * 0.6 });
        }
      }

      for (const side of ['left', 'right']) {
        const pts = side === 'left' ? leftBarrier : rightBarrier;
        const oppPts = side === 'left' ? rightBarrier : leftBarrier;
        const step = Math.max(6, Math.floor(18 / Math.max(treeDensity, 0.1)));

        for (let i = 0; i < pts.length - 1; i += step) {
          const p = pts[i];
          const opp = oppPts[Math.min(i, oppPts.length - 1)];
          if (distFromStart(p.x, p.z) < 60) continue;

          const outX = p.x - opp.x;
          const outZ = p.z - opp.z;
          const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
          const nx = outX / outLen;
          const nz = outZ / outLen;

          if (Math.random() < treeDensity) {
            const dist = vc.minDistance + Math.random() * 15;
            const tx = p.x + nx * dist;
            const tz = p.z + nz * dist;
            if (minDistFromBarriers(tx, tz) < vc.minDistance) continue;
            if (this._isVegetationPlacementBlocked(tx, tz, 18)) continue;
            treePositions.push({ x: tx, z: tz, scale: 0.7 + Math.random() * 0.5 });
          }
        }
      }

      while (treePositions.length > treeCount) {
        treePositions.splice(Math.floor(Math.random() * treePositions.length), 1);
      }

      const hiddenMatrix = new THREE.Matrix4().compose(
        new THREE.Vector3(0, -100, 0),
        new THREE.Quaternion(),
        new THREE.Vector3(0, 0, 0)
      );

      for (let i = 0; i < treeCount; i++) {
        if (i >= treePositions.length) {
          trunkMesh.setMatrixAt(i, hiddenMatrix);
          sphereCanopyMesh.setMatrixAt(i, hiddenMatrix);
          coneCanopyMesh.setMatrixAt(i, hiddenMatrix);
          palmCanopyMesh.setMatrixAt(i, hiddenMatrix);
          continue;
        }

        const tp = treePositions[i];
        const groundY = this.sampleGroundHeight(tp.x, tp.z);
        let baseY;
        if (Number.isFinite(groundY)) {
          baseY = groundY;
        } else {
          const terrainY = this.terrainHeightmap?.getAt?.(tp.x, tp.z);
          const elev = this.track.getElevationAt(tp.x, tp.z);
          baseY = Number.isFinite(terrainY) && terrainY > 0
            ? terrainY - 0.15
            : (elev ? elev.y : 0);
        }

        const isPalm = vc.canopyShape === 'fan';
        const trunkH = isPalm ? 6 : 4;

        dummy.position.set(tp.x, baseY + (trunkH / 2) * tp.scale, tp.z);
        dummy.scale.set(
          tp.scale * (isPalm ? 0.6 : 1),
          tp.scale * (isPalm ? 1.5 : 1),
          tp.scale * (isPalm ? 0.6 : 1)
        );
        dummy.rotation.y = Math.random() * Math.PI * 2;
        dummy.updateMatrix();
        trunkMesh.setMatrixAt(i, dummy.matrix);

        let shape = vc.canopyShape;
        if (shape === 'mixed') shape = Math.random() > 0.5 ? 'sphere' : 'cone';

        sphereCanopyMesh.setMatrixAt(i, hiddenMatrix);
        coneCanopyMesh.setMatrixAt(i, hiddenMatrix);
        palmCanopyMesh.setMatrixAt(i, hiddenMatrix);

        const canopyY = baseY + trunkH * tp.scale;
        dummy.scale.set(tp.scale, tp.scale, tp.scale);

        if (shape === 'fan') {
          dummy.position.set(tp.x, canopyY + 0.5 * tp.scale, tp.z);
          dummy.updateMatrix();
          palmCanopyMesh.setMatrixAt(i, dummy.matrix);
        } else if (shape === 'cone') {
          dummy.position.set(tp.x, canopyY + 2.5 * tp.scale, tp.z);
          dummy.updateMatrix();
          coneCanopyMesh.setMatrixAt(i, dummy.matrix);
        } else {
          dummy.position.set(tp.x, canopyY + 1.0 * tp.scale, tp.z);
          dummy.updateMatrix();
          sphereCanopyMesh.setMatrixAt(i, dummy.matrix);
        }
      }

      trunkMesh.instanceMatrix.needsUpdate = true;
      sphereCanopyMesh.instanceMatrix.needsUpdate = true;
      coneCanopyMesh.instanceMatrix.needsUpdate = true;
      palmCanopyMesh.instanceMatrix.needsUpdate = true;

      this.scene.add(trunkMesh, sphereCanopyMesh, coneCanopyMesh, palmCanopyMesh);
    }

    // Buildings
    const bc = envConfig.buildings;
    const buildingGeometries = [];

    // Same placement contract as vegetation, but for a footprint: no part of
    // a building on track/runoff/patches or within 3m of a wall. Samples the
    // center plus the footprint ring. Ground comes from the heightmap (the
    // centerline fallback is wrong hundreds of meters out).
    const structureBlocked = (bx, bz, halfW, halfD) => {
      const r = Math.hypot(halfW, halfD);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        if (this._isVegetationPlacementBlocked(bx + Math.cos(a) * r, bz + Math.sin(a) * r, 24)) return true;
      }
      return this._isVegetationPlacementBlocked(bx, bz, 24);
    };
    const structureGroundY = (bx, bz) => {
      const hy = this.terrainHeightmap?.getAt?.(bx, bz);
      if (Number.isFinite(hy) && hy > 0) return hy - 0.15;
      const elev = this.track?.getElevationAt?.(bx, bz);
      return elev ? elev.y : 0;
    };

    let cx = 0, cz = 0, bpCount = 0;
    for (const pts of [leftBarrier, rightBarrier]) {
      for (const p of pts) { cx += p.x; cz += p.z; bpCount++; }
    }
    cx /= bpCount;
    cz /= bpCount;

    const minBuildingDist = Math.max(bc.distance, 25);

    if (bc.distance < 100) {
      const step = Math.max(2, Math.floor(6 / Math.max(bc.density, 0.1)));
      for (const side of ['left', 'right']) {
        const pts = side === 'left' ? leftBarrier : rightBarrier;
        const oppPts = side === 'left' ? rightBarrier : leftBarrier;

        for (let i = 0; i < pts.length - 1; i += step) {
          if (distFromStart(pts[i].x, pts[i].z) < 40) continue;

          const p = pts[i];
          const opp = oppPts[Math.min(i, oppPts.length - 1)];
          const outX = p.x - opp.x;
          const outZ = p.z - opp.z;
          const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
          const nx = outX / outLen;
          const nz = outZ / outLen;

          const h = bc.minHeight + Math.random() * (bc.maxHeight - bc.minHeight);
          const w = 6 + Math.random() * 10;
          const d = 8 + Math.random() * 12;

          const bx = p.x + nx * (bc.distance + d / 2);
          const bz = p.z + nz * (bc.distance + d / 2);

          if (this.track.isOnSurface(bx, bz)) continue;
          if (this.track.getDistanceToTrackEdge(bx, bz) < Math.max(w, d) / 2 + 5) continue;
          if (structureBlocked(bx, bz, w / 2, d / 2)) continue;

          const boxGeo = new THREE.BoxGeometry(w, h, d);
          const m4 = new THREE.Matrix4();
          const segAngle = Math.atan2(
            pts[Math.min(i + 1, pts.length - 1)].z - p.z,
            pts[Math.min(i + 1, pts.length - 1)].x - p.x
          );
          const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -segAngle, 0));
          m4.compose(new THREE.Vector3(bx, structureGroundY(bx, bz) + h / 2 - 0.3, bz), q, new THREE.Vector3(1, 1, 1));
          boxGeo.applyMatrix4(m4);
          buildingGeometries.push(boxGeo);
        }
      }
    } else {
      const clusterCount = bc.clusterCount || 3;
      // Background clusters must land OUTSIDE the circuit: on large tracks
      // (Silverstone: ~1.8 km across) centroid + 400 m is still inside the lap,
      // which dropped a "background" facility cluster into the Becketts runoff.
      // Push clusters beyond the farthest barrier point from the centroid.
      let barrierMaxR = 0;
      for (const pts of [leftBarrier, rightBarrier]) {
        for (const p of pts) barrierMaxR = Math.max(barrierMaxR, Math.hypot(p.x - cx, p.z - cz));
      }
      const clusterDist = Math.max(bc.distance || 400, barrierMaxR + 80);
      for (let c = 0; c < clusterCount; c++) {
        const clusterAngle = (c * (360 / clusterCount)) * Math.PI / 180;
        const clusterX = cx + Math.cos(clusterAngle) * clusterDist;
        const clusterZ = cz + Math.sin(clusterAngle) * clusterDist;

        const numBuildings = 6 + Math.floor(Math.random() * 3);
        for (let b = 0; b < numBuildings; b++) {
          const w = 10 + Math.random() * 20;
          const h = bc.minHeight + Math.random() * (bc.maxHeight - bc.minHeight);
          const d = 10 + Math.random() * 10;

          const bx = clusterX + (Math.random() - 0.5) * (bc.clusterSpread || 60);
          const bz = clusterZ + (Math.random() - 0.5) * (bc.clusterSpread || 60);

          if (this.track.isOnSurface(bx, bz)) continue;
          if (this.track.getDistanceToTrackEdge(bx, bz) < Math.max(w, d) / 2 + 5) continue;
          if (structureBlocked(bx, bz, w / 2, d / 2)) continue;

          const boxGeo = new THREE.BoxGeometry(w, h, d);
          const m4 = new THREE.Matrix4();
          m4.compose(
            new THREE.Vector3(bx, structureGroundY(bx, bz) + h / 2 - 0.3, bz),
            new THREE.Quaternion(),
            new THREE.Vector3(1, 1, 1)
          );
          boxGeo.applyMatrix4(m4);
          buildingGeometries.push(boxGeo);
        }
      }
    }

    if (buildingGeometries.length > 0) {
      const merged = mergeGeometries(buildingGeometries);
      const bColor = bc.colors?.[0] || '#555566';
      const buildingMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(bColor) });
      const buildingMesh = new THREE.Mesh(merged, buildingMat);
      this.scene.add(buildingMesh);
      buildingGeometries.forEach(g => g.dispose());
    }

    // Ground Scatter
    const ac = envConfig.ambientDetails;
    if (ac.groundScatter && ac.groundScatter !== 'none' && ac.scatterDensity > 0) {
      const scatterCount = Math.floor(120 * ac.scatterDensity);
      let scatterGeo;
      if (ac.groundScatter === 'rocks') {
        scatterGeo = new THREE.DodecahedronGeometry(1, 0);
      } else {
        scatterGeo = new THREE.SphereGeometry(1, 5, 4);
      }
      const scatterMat = new THREE.MeshLambertMaterial({
        color: new THREE.Color(ac.scatterColor || '#666666')
      });
      const scatterMesh = new THREE.InstancedMesh(scatterGeo, scatterMat, scatterCount);

      let placed = 0;
      const [scaleMin, scaleMax] = ac.scatterScale || [0.5, 1.5];
      for (let attempt = 0; attempt < scatterCount * 3 && placed < scatterCount; attempt++) {
        const idx = Math.floor(Math.random() * leftBarrier.length);
        const p = leftBarrier[idx];
        const opp = rightBarrier[Math.min(idx, rightBarrier.length - 1)];
        const outX = p.x - opp.x;
        const outZ = p.z - opp.z;
        const outLen = Math.sqrt(outX * outX + outZ * outZ) || 1;
        const side = Math.random() > 0.5 ? 1 : -1;
        const dist = 20 + Math.random() * 150;
        const sx = p.x + (outX / outLen) * side * dist;
        const sz = p.z + (outZ / outLen) * side * dist;

        if (minDistFromBarriers(sx, sz) < 15) continue;
        if (this._isVegetationPlacementBlocked(sx, sz, 18)) continue;

        const scale = scaleMin + Math.random() * (scaleMax - scaleMin);
        dummy.position.set(sx, scale * 0.3, sz);
        dummy.scale.set(
          scale * (0.5 + Math.random()),
          scale * (0.3 + Math.random() * 0.7),
          scale * (0.5 + Math.random())
        );
        dummy.rotation.set(
          Math.random() * 0.3,
          Math.random() * Math.PI * 2,
          Math.random() * 0.3
        );
        dummy.updateMatrix();
        scatterMesh.setMatrixAt(placed, dummy.matrix);
        placed++;
      }

      const hiddenMatrix = new THREE.Matrix4().compose(
        new THREE.Vector3(0, -100, 0),
        new THREE.Quaternion(),
        new THREE.Vector3(0, 0, 0)
      );
      for (let i = placed; i < scatterCount; i++) {
        scatterMesh.setMatrixAt(i, hiddenMatrix);
      }
      scatterMesh.instanceMatrix.needsUpdate = true;
      this.scene.add(scatterMesh);
    }

    // Street Lights
    if (ac.streetLights) {
      const spacing = ac.streetLightSpacing || 25;
      const lightColor = new THREE.Color(ac.streetLightColor || '#ffeecc');
      const lightGeos = [];

      for (const pts of [leftBarrier, rightBarrier]) {
        for (let i = 0; i < pts.length; i += Math.floor(spacing / 2)) {
          const p = pts[i];
          if (this.track?.isOnTrack?.(p.x, p.z)) continue;
          if (this._isPitServiceCorridor(p.x, p.z, 90)) continue;

          const poleGeo = new THREE.CylinderGeometry(0.12, 0.15, 8, 6);
          const m4 = new THREE.Matrix4();
          m4.compose(
            new THREE.Vector3(p.x, 4, p.z),
            new THREE.Quaternion(),
            new THREE.Vector3(1, 1, 1)
          );
          poleGeo.applyMatrix4(m4);
          lightGeos.push(poleGeo);

          const lampGeo = new THREE.BoxGeometry(1.2, 0.3, 0.6);
          const m4b = new THREE.Matrix4();
          m4b.compose(
            new THREE.Vector3(p.x, 8.2, p.z),
            new THREE.Quaternion(),
            new THREE.Vector3(1, 1, 1)
          );
          lampGeo.applyMatrix4(m4b);
          lightGeos.push(lampGeo);
        }
      }

      if (lightGeos.length > 0) {
        const merged = mergeGeometries(lightGeos);
        const mat = new THREE.MeshLambertMaterial({ color: 0x555555 });
        this.scene.add(new THREE.Mesh(merged, mat));
        lightGeos.forEach(g => g.dispose());

        const lampCapGeos = [];
        for (const pts of [leftBarrier, rightBarrier]) {
          for (let i = 0; i < pts.length; i += Math.floor(spacing / 2)) {
            const p = pts[i];
            if (this.track?.isOnTrack?.(p.x, p.z)) continue;
            if (this._isPitServiceCorridor(p.x, p.z, 90)) continue;
            const capGeo = new THREE.PlaneGeometry(1.0, 0.5);
            const m4 = new THREE.Matrix4();
            m4.compose(
              new THREE.Vector3(p.x, 7.9, p.z),
              new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)),
              new THREE.Vector3(1, 1, 1)
            );
            capGeo.applyMatrix4(m4);
            lampCapGeos.push(capGeo);
          }
        }
        if (lampCapGeos.length > 0) {
          const mergedCaps = mergeGeometries(lampCapGeos);
          const capMat = new THREE.MeshBasicMaterial({ color: lightColor });
          this.scene.add(new THREE.Mesh(mergedCaps, capMat));
          lampCapGeos.forEach(g => g.dispose());
        }
      }
    }

    // Background terrain hills
    if (envConfig.terrain) {
      addBackgroundTerrain(this.scene, envConfig.terrain);
    }

    // Parking-lot generators use the authored zone list to avoid covering
    // hero structures, support areas, and roadways with repeated props.
    this._parkingLotExclusionZones = envZones;

    // Zones — surveyed tree lines join the env zones so they share the tree-billboard
    // bucketing/flush that addZones performs (calling addTreeLineZone outside addZones
    // would never flush the billboards).
    this.addZones([...envZones, ...this._buildSurveyedTreeZones()], leftBarrier, rightBarrier, cx, cz);

    // Surveyed trackside features (gantries + service roads) from the KML survey.
    this.addSurveyedTracksideZones();
  }

  // Surveyed tree lines → treeLine zones. Each authored polyline becomes TWO
  // laterally-offset single-row zones (a ~7 m band) so the line reads as a thicket
  // with volume — two rows survive the global TREE_DENSITY_SCALE row-thinning that
  // would collapse a single rowCount:2 zone back to one row.
  _buildSurveyedTreeZones() {
    const lines = this.track?.surveyedTreeLines;
    if (!Array.isArray(lines) || lines.length === 0) return [];
    const zones = [];
    for (const ln of lines) {
      if (!Array.isArray(ln.points) || ln.points.length < 2) continue;
      const variant = ln.variant && ln.variant !== 'oak'
        ? { texture: `/textures/vegetation/${ln.variant}.png` } : null;
      for (const offset of [-3.5, 3.5]) {
        zones.push({
          type: 'treeLine', name: ln.name, points: ln.points,
          rowCount: 1, distance: offset, spacing: 6, jitter: 3,
          heightMin: 9, heightMax: 15,
          ...(variant ? { texture: variant.texture } : {}),
        });
      }
    }
    return zones;
  }

  // Render surveyed gantries and service roads (circuits/<id>.survey.json) by
  // building the same zone objects addZones uses and reusing the gantry/roadway
  // renderers. Road points are draped to the terrain via getElevationAt.
  addSurveyedTracksideZones() {
    const gantries = this.track?.surveyedGantries;
    if (Array.isArray(gantries)) {
      const distToCenter = (p) => this.track?.getElevationAt ? this.track.getElevationAt(p.x, p.z).distance : 0;
      for (const g of gantries) {
        if (!g.left || !g.right) continue;
        let left = g.left, right = g.right, supportMode;
        if (g.oneSided) {
          // Cantilever: the support is the span end farther from the track; it
          // sits there (supportMode leftOnly) and the arm reaches over the track.
          if (distToCenter(g.right) > distToCenter(g.left)) { left = g.right; right = g.left; }
          supportMode = 'leftOnly';
        }
        this.addGantryZone({
          type: 'gantry', name: g.name, left, right, supportMode,
          style: 'sign', faces: 'both',
          panel: { height: 1.9, textureRatio: '5x1', backColor: '#111111' },
        });
      }
    }
    // Service roads are rendered as flat asphalt strips by generateSurveyedSurfaces
    // (surveyLocal.surfaces.serviceRoad), not as 3D roadway decks.
    this.addSurveyedBridges();
    this.addSurveyedStructures();
  }

  // Surveyed overpasses / land bridges (circuits/<id>.survey.json `bridges`): a
  // solid branded deck spanning the track at clearance height, with a grass earth
  // mound at each abutment (the banks the deck springs from). Each survey entry is
  // an edge-to-edge span (left/right = track edges).
  addSurveyedBridges() {
    const bridges = this.track?.surveyedBridges;
    if (!Array.isArray(bridges) || bridges.length === 0) return;
    for (const b of bridges) {
      if (Array.isArray(b.mounds) && b.mounds.length) this.addLandBridgeFromClouds(b);
      else if (b.left && b.right) this.addLandBridgeSpan(b);
    }
  }

  _elevAt(x, z) { return this.track?.getElevationAt ? this.track.getElevationAt(x, z).y : 0; }

  // PCA-fit an oriented footprint to a point cloud: centroid, principal axis, and
  // half-extents along/across that axis.
  _fitCloud(pts) {
    const n = pts.length;
    let cx = 0, cz = 0;
    for (const p of pts) { cx += p.x; cz += p.z; }
    cx /= n; cz /= n;
    let sxx = 0, sxz = 0, szz = 0;
    for (const p of pts) { const dx = p.x - cx, dz = p.z - cz; sxx += dx * dx; sxz += dx * dz; szz += dz * dz; }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    const ax = Math.cos(ang), az = Math.sin(ang), px = -az, pz = ax;
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (const p of pts) {
      const dx = p.x - cx, dz = p.z - cz;
      const u = dx * ax + dz * az, v = dx * px + dz * pz;
      uMin = Math.min(uMin, u); uMax = Math.max(uMax, u);
      vMin = Math.min(vMin, v); vMax = Math.max(vMax, v);
    }
    return { cx, cz, ang, ux: ax, uz: az, rx: (uMax - uMin) / 2, rz: (vMax - vMin) / 2 };
  }

  _bridgeMaterials() {
    return {
      deckMat: new THREE.MeshStandardMaterial({ color: 0x8f9398, roughness: 0.9, metalness: 0.0 }),
      grassMat: this._grassGroundMaterial(),
    };
  }

  // A material that reuses the world ground's grass textures so mounds blend with
  // the terrain. UVs are world-planar (see _addBridgeMound) at the ground's tile
  // size, so cloned maps use repeat (1,1). Falls back to flat green off-ground.
  _grassGroundMaterial() {
    if (this._moundGrassMat) return this._moundGrassMat;
    const gmat = this.game?.groundMesh?.material;
    const gmap = gmat && gmat.map;
    if (!gmap) {
      this._moundGrassTile = 12;
      this._moundGrassMat = new THREE.MeshStandardMaterial({ color: 0x5f7d3a, roughness: 0.97, metalness: 0.0, side: THREE.DoubleSide });
      return this._moundGrassMat;
    }
    const params = this.game.groundMesh.geometry.parameters || {};
    const rep = gmap.repeat.x || 1;
    this._moundGrassTile = params.width ? params.width / rep : 12; // metres per grass tile
    const clone = (t) => { if (!t) return null; const c = t.clone(); c.wrapS = c.wrapT = THREE.RepeatWrapping; c.repeat.set(1, 1); c.needsUpdate = true; return c; };
    this._moundGrassMat = new THREE.MeshStandardMaterial({
      color: gmat.color ? gmat.color.clone() : new THREE.Color(0xffffff),
      map: clone(gmap),
      normalMap: clone(gmat.normalMap),
      roughnessMap: clone(gmat.roughnessMap),
      roughness: gmat.roughness ?? 0.95,
      metalness: gmat.metalness ?? 0.0,
      side: THREE.DoubleSide,
    });
    return this._moundGrassMat;
  }

  // Branded facia material: the sponsor texture tiled along the deck at a fixed
  // real-world size (integer copies → even/centred, never cut mid-logo) rather than
  // one stretched copy across the whole span.
  _bridgeFaciaMaterial(b, len) {
    const base = this._getGantryPanelMaterial
      ? this._getGantryPanelMaterial({ panel: b?.panel, name: b?.name })
      : null;
    if (!base || !base.map) return new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.8, side: THREE.DoubleSide });
    const tile = (b && b.panel && b.panel.tileMeters) || 12; // metres per sponsor copy
    const copies = Math.max(1, Math.round(len / tile));
    const map = base.map.clone();
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(copies, 1);
    map.offset.set(0, 0);
    map.needsUpdate = true;
    return new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide });
  }

  // Solid branded deck spanning left→right at `clearance` above the ground, with a
  // branded facia on each traffic-facing side. Returns the deck top Y.
  _addBridgeDeck(group, left, right, deckWidth, clearance, mats, b) {
    const dx = right.x - left.x, dz = right.z - left.z;
    const len = Math.hypot(dx, dz);
    if (len < 2) return null;
    const ux = dx / len, uz = dz / len;
    const midX = (left.x + right.x) * 0.5, midZ = (left.z + right.z) * 0.5;
    const groundMax = Math.max(this._elevAt(left.x, left.z), this._elevAt(right.x, right.z));
    const deckThk = 1.6;
    const deckUnderY = groundMax + clearance;
    const deckTopY = deckUnderY + deckThk;
    const spanQuat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(1, 0, 0), new THREE.Vector3(ux, 0, uz));

    const deck = new THREE.Mesh(new THREE.BoxGeometry(len, deckThk, deckWidth), mats.deckMat);
    deck.position.set(midX, deckUnderY + deckThk * 0.5, midZ);
    deck.quaternion.copy(spanQuat);
    deck.castShadow = true; deck.receiveShadow = true;
    group.add(deck);

    const faciaH = 2.6;
    const faciaMat = this._bridgeFaciaMaterial(b, len);
    for (const sgn of [1, -1]) {
      const facia = new THREE.Mesh(new THREE.BoxGeometry(len, faciaH, 0.3), faciaMat);
      const off = new THREE.Vector3(0, deckTopY - faciaH * 0.5 + 0.4, sgn * (deckWidth * 0.5)).applyQuaternion(spanQuat);
      facia.position.set(midX + off.x, off.y, midZ + off.z);
      facia.quaternion.copy(spanQuat);
      group.add(facia);
    }
    return deckTopY;
  }

  // 2D convex hull (Andrew's monotone chain) over {x,z} points, CCW, no repeat.
  _convexHull2D(points) {
    const pts = points.map(p => ({ x: p.x, z: p.z })).sort((a, b) => a.x - b.x || a.z - b.z);
    if (pts.length < 3) return pts;
    const cross = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }

  // A grass earth mound built from the surveyed footprint. Base = the cloud's
  // convex hull (real outline); the surface lofts in concentric rings up to an apex
  // and tapers to ground at the hull edge all around (no wall). The apex is biased
  // toward the track (`toTrack`) so the track-facing side is short & steep and the
  // far side is a long gentle slope. Rises to ≈ deck level.
  _addBridgeMound(group, cloud, fit, peakY, grassMat, toTrack) {
    const hull = this._convexHull2D(cloud);
    if (hull.length < 3) return;
    const cx = fit.cx, cz = fit.cz;
    const baseY = this._elevAt(cx, cz);
    const peak = Math.max(2, peakY - baseY);
    const K = hull.length;

    let tx = toTrack ? toTrack.x : 0, tz = toTrack ? toTrack.z : 0;
    const tl = Math.hypot(tx, tz);
    if (tl > 1e-6) { tx /= tl; tz /= tl; } else { tx = 1; tz = 0; }
    // Footprint reach toward the track (for apex bias) and away from it (how far to
    // stretch the gentle back slope).
    let reachT = 0, reachF = 0;
    for (const h of hull) { const d = (h.x - cx) * tx + (h.z - cz) * tz; reachT = Math.max(reachT, d); reachF = Math.max(reachF, -d); }
    // Apex biased toward the track → short steep front, long gentle back.
    const bias = 0.45;
    const ax = cx + tx * bias * reachT, az = cz + tz * bias * reachT;

    // Ground boundary: the hull, pushed OUTWARD only on the far (anti-track) side so
    // the back slope runs out well beyond the surveyed points and blends to ground.
    const extMax = Math.max(6, reachF * 0.9);
    const B = hull.map(h => {
      let ox = h.x - cx, oz = h.z - cz; const ol = Math.hypot(ox, oz) || 1; ox /= ol; oz /= ol;
      const far = Math.max(0, ox * -tx + oz * -tz); // 1 directly behind, 0 at track/sides
      const ext = extMax * far * far;
      return { x: h.x + ox * ext, z: h.z + oz * ext };
    });

    const tile = this._moundGrassTile || 12; // world metres per grass tile
    const positions = [], uvs = [];
    const push = (x, y, z) => { positions.push(x, y, z); uvs.push(x / tile, z / tile); };

    // Rings scale the ground boundary toward the (biased) apex. Cosine profile is
    // flat at the top AND flat where it meets the ground (k=1 → 0 slope), so the
    // mound melts into the terrain instead of ending on a hard rim.
    const scales = [1.0, 0.82, 0.64, 0.46, 0.28, 0.12];
    const idx = (r, i) => r * K + i;
    for (const k of scales) {
      const y = baseY + peak * 0.5 * (1 + Math.cos(k * Math.PI));
      for (const b of B) push(ax + (b.x - ax) * k, y, az + (b.z - az) * k);
    }
    const apex = positions.length / 3;
    push(ax, baseY + peak, az);

    const faces = [];
    for (let r = 0; r < scales.length - 1; r++) {
      for (let i = 0; i < K; i++) {
        const j = (i + 1) % K;
        faces.push(idx(r, i), idx(r, j), idx(r + 1, j));
        faces.push(idx(r, i), idx(r + 1, j), idx(r + 1, i));
      }
    }
    const top = scales.length - 1;
    for (let i = 0; i < K; i++) faces.push(idx(top, i), idx(top, (i + 1) % K), apex);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2));
    geo.setIndex(faces);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, grassMat);
    mesh.receiveShadow = true; mesh.castShadow = true;
    mesh.userData.subsystem = 'structures';
    group.add(mesh);
  }

  // Cloud-authored land bridge: deck spans the gap between the two mound footprints
  // (over the track); each mound is a grass bank fitted to its surveyed cloud.
  addLandBridgeFromClouds(b) {
    const mounds = b.mounds
      .map(m => (m.ring && m.ring.length >= 3 ? { ring: m.ring, fit: this._fitCloud(m.ring) } : null))
      .filter(Boolean);
    if (mounds.length < 1) return;
    const group = new THREE.Group();
    group.name = b.name || 'Land bridge';
    group.userData.subsystem = 'structures';
    const mats = this._bridgeMaterials(b);

    const clearance = b.clearance || 6.5;
    const deckWidth = b.deckWidth || 11;
    let deckTopY = null, deckMid = null;
    if (mounds.length >= 2) {
      // Deck spans just the GAP between the mounds' inner (facing) edges, plus a
      // small embed into each bank — centred on the gap over the track. (Running
      // centroid→centroid skews toward the larger mound and looks off-centre.)
      const A = mounds[0], C = mounds[mounds.length - 1];
      const a = A.fit, c = C.fit;
      let dx = c.cx - a.cx, dz = c.cz - a.cz; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
      const reachToward = (ring, ox, oz, sx, sz) => { let r = -Infinity; for (const p of ring) r = Math.max(r, (p.x - ox) * sx + (p.z - oz) * sz); return r; };
      const rA = reachToward(A.ring, a.cx, a.cz, dx, dz);   // A's front edge toward C
      const rC = reachToward(C.ring, c.cx, c.cz, -dx, -dz); // C's front edge toward A
      const innerA = { x: a.cx + dx * rA, z: a.cz + dz * rA };
      const innerC = { x: c.cx - dx * rC, z: c.cz - dz * rC };
      const embed = 12; // tuck the deck ends well under each bank
      const deckL = { x: innerA.x - dx * embed, z: innerA.z - dz * embed };
      const deckR = { x: innerC.x + dx * embed, z: innerC.z + dz * embed };
      deckMid = { x: (innerA.x + innerC.x) / 2, z: (innerA.z + innerC.z) / 2 };
      deckTopY = this._addBridgeDeck(group, deckL, deckR, deckWidth, clearance, mats, b);
    } else if (b.deck && b.deck.length >= 2) {
      // Single mound: fall back to the road centerline's extent for the deck.
      const d0 = b.deck[0], d1 = b.deck[b.deck.length - 1];
      deckMid = { x: (d0.x + d1.x) / 2, z: (d0.z + d1.z) / 2 };
      deckTopY = this._addBridgeDeck(group, d0, d1, deckWidth, clearance, mats, b);
    }
    const peakY = deckTopY != null ? deckTopY : this._elevAt(mounds[0].fit.cx, mounds[0].fit.cz) + clearance + 1.6;
    // Each bank is tallest on the side facing the track (toward the deck midpoint).
    for (const m of mounds) {
      const toTrack = deckMid ? { x: deckMid.x - m.fit.cx, z: deckMid.z - m.fit.cz } : null;
      this._addBridgeMound(group, m.ring, m.fit, peakY, mats.grassMat, toTrack);
    }

    this.scene.add(group);
  }

  // Simple span-authored land bridge: a 2-point survey span across the track with
  // auto-generated abutment mounds (used when no mound clouds were surveyed).
  addLandBridgeSpan(b) {
    const left = b.left, right = b.right;
    const dx = right.x - left.x, dz = right.z - left.z;
    const spanLength = Math.hypot(dx, dz);
    if (spanLength < 2) return;
    const ux = dx / spanLength, uz = dz / spanLength;
    const group = new THREE.Group();
    group.name = b.name || 'Land bridge';
    group.userData.subsystem = 'structures';
    const mats = this._bridgeMaterials(b);
    const clearance = b.clearance || 6.5;
    const deckWidth = b.deckWidth || 10;
    const moundLen = b.moundLength || 22;
    const deckTopY = this._addBridgeDeck(group, left, right, deckWidth, clearance, mats, b);
    const peakY = deckTopY != null ? deckTopY : this._elevAt(left.x, left.z) + clearance + 1.6;
    // A mound centred outboard of each endpoint (inner edge meets the track edge).
    // Synthesize an elliptical footprint cloud so it flows through the same builder.
    const nx = -uz, nz = ux; // perpendicular (along travel)
    for (const end of [{ p: left, out: -1 }, { p: right, out: 1 }]) {
      const cx = end.p.x + ux * end.out * moundLen, cz = end.p.z + uz * end.out * moundLen;
      const rx = moundLen, rz = deckWidth * 1.6;
      const cloud = [];
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2, lx = Math.cos(a) * rx, lz = Math.sin(a) * rz;
        cloud.push({ x: cx + lx * ux + lz * nx, z: cz + lx * uz + lz * nz });
      }
      // Tallest on the track-facing side (toward the endpoint, i.e. −outward).
      this._addBridgeMound(group, cloud, { cx, cz }, peakY, mats.grassMat, { x: -end.out * ux, z: -end.out * uz });
    }
    this.scene.add(group);
  }

  // Surveyed trackside structures (circuits/<id>.survey.json `structures`):
  //   grandstand → tiered open stand fitted to an oriented box, facing the track
  //   building / garage → flat-roofed prism extruded from the footprint
  // All footprints are world-space and draped onto the terrain via getElevationAt.
  addSurveyedStructures() {
    const structures = this.track?.surveyedStructures;
    if (!Array.isArray(structures) || structures.length === 0) return;
    const elevAt = (x, z) => this.track?.getElevationAt ? this.track.getElevationAt(x, z).y : 0;
    const distAt = (x, z) => this.track?.getElevationAt ? this.track.getElevationAt(x, z).distance : 0;
    const group = new THREE.Group();
    group.name = 'SURVEYED_STRUCTURES';
    group.userData.subsystem = 'structures';

    // Barrier polylines (world-space) — grandstands must sit fully behind them.
    const CLEARANCE = 4; // metres of guaranteed gap between a stand and any wall
    const bset = this.track?.surveyedBarriers;
    const barrierLines = bset
      ? ['left', 'right', 'pit'].map(k => bset[k]).filter(a => Array.isArray(a) && a.length >= 2)
      : [];
    // Distance from (ox,oz) along ray dir (dx,dz) to the nearest barrier segment
    // it crosses, within tMax (Infinity if none). Used to find the wall in front
    // of a stand (toward the track) and ignore any wall behind/beside it.
    const rayHitBarrier = (ox, oz, dx, dz, tMax) => {
      let best = Infinity;
      for (const line of barrierLines) {
        for (let i = 0; i < line.length - 1; i++) {
          const ax = line[i].x, az = line[i].z, ex = line[i + 1].x - ax, ez = line[i + 1].z - az;
          const den = dx * ez - dz * ex;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((ax - ox) * ez - (az - oz) * ex) / den;
          const u = ((ax - ox) * dz - (az - oz) * dx) / den;
          if (t > 0 && t <= tMax && u >= 0 && u <= 1 && t < best) best = t;
        }
      }
      return best;
    };

    for (const s of structures) {
      // Deduplicate the closing vertex of the ring.
      const pts = s.ring.slice();
      while (pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z) < 1e-4) pts.pop();
      if (pts.length < 3) continue;
      let cx = 0, cz = 0;
      for (const p of pts) { cx += p.x; cz += p.z; }
      cx /= pts.length; cz /= pts.length;
      // Base elevation = lowest ground under the footprint so it sits flat, not floating.
      let baseY = Infinity;
      for (const p of pts) baseY = Math.min(baseY, elevAt(p.x, p.z));
      if (!Number.isFinite(baseY)) baseY = elevAt(cx, cz);

      if (s.kind === 'grandstand') {
        // Fit an oriented box: PCA principal axis (parallel to the stand length),
        // perpendicular = depth toward the track. Wonky 4-corner survey quads thus
        // collapse to a clean rectangle instead of an extruded parallelogram.
        let sxx = 0, sxz = 0, szz = 0;
        for (const p of pts) { const dx = p.x - cx, dz = p.z - cz; sxx += dx * dx; sxz += dx * dz; szz += dz * dz; }
        const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
        const ax = Math.cos(ang), az = Math.sin(ang);   // principal (length) axis
        const px = -az, pz = ax;                          // perpendicular (depth) axis
        let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
        for (const p of pts) {
          const dx = p.x - cx, dz = p.z - cz;
          const u = dx * ax + dz * az, v = dx * px + dz * pz;
          uMin = Math.min(uMin, u); uMax = Math.max(uMax, u);
          vMin = Math.min(vMin, v); vMax = Math.max(vMax, v);
        }
        const widthM = Math.max(10, uMax - uMin);
        // Clamp depth to a realistic stand size — complex multi-vertex footprints
        // (curved stands) otherwise PCA-fit to an oversized box that juts over walls.
        const depthM = Math.min(42, Math.max(8, vMax - vMin));
        // Face the perpendicular direction that points toward the track surface.
        const faceSign = distAt(cx + px * depthM, cz + pz * depthM) < distAt(cx - px * depthM, cz - pz * depthM) ? 1 : -1;
        const fx = px * faceSign, fz = pz * faceSign;     // facing dir (toward track)
        const halfW = widthM / 2, halfD = depthM / 2;
        // Barrier clearance: cast toward the track from across the stand's width and
        // find the nearest wall in front (ignoring any wall behind/beside it). If the
        // box (front face at +halfD) would sit within CLEARANCE of that wall, push the
        // whole stand straight back, away from the track, until it clears.
        if (barrierLines.length) {
          let vWall = Infinity;
          for (const t of [-0.6, 0, 0.6]) {
            const h = rayHitBarrier(cx + ax * (t * halfW), cz + az * (t * halfW), fx, fz, halfD + 80);
            if (h < vWall) vWall = h;
          }
          const push = Number.isFinite(vWall) ? Math.max(0, halfD + CLEARANCE - vWall) : 0;
          if (push > 0) {
            cx -= fx * push; cz -= fz * push;        // move away from the track
            baseY = Infinity;                         // re-drape at the new footprint
            for (let su = -1; su <= 1; su += 2) for (let sv = -1; sv <= 1; sv += 2) {
              baseY = Math.min(baseY, elevAt(cx + ax * su * halfW + fx * sv * halfD, cz + az * su * halfW + fz * sv * halfD));
            }
            if (!Number.isFinite(baseY)) baseY = elevAt(cx, cz);
          }
        }
        const tiers = Math.max(6, Math.min(18, Math.round(depthM / 2)));
        const gs = new Grandstand({
          width: widthM, depth: depthM, tiers,
          style: 'mayan_pyramid',
          primaryColor: '#d8d8d8', secondaryColor: '#9aa3ad', occupancy: 0,
        }).createGroup();
        gs.position.set(cx, baseY, cz);
        gs.rotation.y = Math.atan2(fx, fz); // local +Z (stand front) → facing dir
        group.add(gs);
      } else if (s.kind === 'tent') {
        const tent = this._buildSurveyedTent(pts, cx, cz, baseY);
        if (tent) group.add(tent);
      } else {
        const height = s.kind === 'garage' ? 6.5 : 9;
        const color = s.kind === 'garage' ? 0x9b9f9c : 0xb8bcc0;
        const mesh = this._extrudeFootprintPrism(pts, baseY, height, color);
        if (mesh) group.add(mesh);
      }
    }
    this.scene.add(group);
  }

  // A gabled marquee/hospitality tent fitted to a surveyed polygon footprint.
  // PCA-fits the footprint to a clean oriented rectangle (ridge along the long
  // axis), then builds low fabric walls + a peaked ridge roof in off-white.
  _buildSurveyedTent(pts, cx, cz, baseY) {
    // Oriented rectangle via PCA (same approach as grandstands).
    let sxx = 0, sxz = 0, szz = 0;
    for (const p of pts) { const dx = p.x - cx, dz = p.z - cz; sxx += dx * dx; sxz += dx * dz; szz += dz * dz; }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
    const ax = Math.cos(ang), az = Math.sin(ang);   // principal (length/ridge) axis
    const px = -az, pz = ax;                          // perpendicular (depth) axis
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (const p of pts) {
      const dx = p.x - cx, dz = p.z - cz;
      const u = dx * ax + dz * az, v = dx * px + dz * pz;
      uMin = Math.min(uMin, u); uMax = Math.max(uMax, u);
      vMin = Math.min(vMin, v); vMax = Math.max(vMax, v);
    }
    const width = Math.max(4, uMax - uMin);   // along ridge (local x)
    const depth = Math.max(4, vMax - vMin);   // across ridge (local z)
    if (!Number.isFinite(width) || !Number.isFinite(depth)) return null;
    const wallH = Math.min(5, Math.max(2.5, Math.min(width, depth) * 0.1));
    const roofH = Math.min(10, Math.max(3, Math.min(width, depth) * 0.28));

    const fabric = new THREE.MeshLambertMaterial({ color: 0xeeece3, side: THREE.DoubleSide });
    const g = new THREE.Group();
    g.userData.subsystem = 'structures';

    const walls = new THREE.Mesh(new THREE.BoxGeometry(width, wallH, depth), fabric);
    walls.position.y = wallH / 2;
    g.add(walls);

    // Gabled roof: ridge along local x at z=0, eaves at ±depth/2.
    const hw = width / 2, hd = depth / 2, y0 = wallH, ay = wallH + roofH;
    const T = (a, b, c) => [...a, ...b, ...c];
    const verts = new Float32Array([
      // long slope +z (two triangles)
      ...T([-hw, y0, hd], [hw, y0, hd], [hw, ay, 0]),
      ...T([-hw, y0, hd], [hw, ay, 0], [-hw, ay, 0]),
      // long slope -z
      ...T([hw, y0, -hd], [-hw, y0, -hd], [-hw, ay, 0]),
      ...T([hw, y0, -hd], [-hw, ay, 0], [hw, ay, 0]),
      // gable ends
      ...T([hw, y0, hd], [hw, y0, -hd], [hw, ay, 0]),
      ...T([-hw, y0, -hd], [-hw, y0, hd], [-hw, ay, 0]),
    ]);
    const roofGeo = new THREE.BufferGeometry();
    roofGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    roofGeo.computeVertexNormals();
    const roof = new THREE.Mesh(roofGeo, fabric);
    g.add(roof);

    // Local +x → world (ax,az): THREE rotationY maps local +x to (cosθ,-sinθ),
    // so θ = -ang. Base sits on the lowest ground under the footprint.
    g.position.set(cx, baseY, cz);
    g.rotation.y = -ang;
    return g;
  }

  // Flat-roofed prism from a world-space footprint ring (handles concave footprints
  // via ExtrudeGeometry/earcut). Base sits at baseY, roof at baseY+height.
  _extrudeFootprintPrism(pts, baseY, height, color) {
    const shape = new THREE.Shape();
    // Shape XY → world XZ after rotateX(-90): (sx, sy) with sy=-z keeps world z = +z.
    shape.moveTo(pts[0].x, -pts[0].z);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i].x, -pts[i].z);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, baseY, 0);
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide }));
    mesh.userData.subsystem = 'structures';
    return mesh;
  }

  addZones(zones, leftBarrier, rightBarrier, cx, cz) {
    if (!zones || zones.length === 0) return;

    // Hangars/storage blocks are collected and emitted together so all
    // instances of a variant share a single InstancedMesh (one draw call).
    const hangarZones = [];
    // Tree billboards across all zones bucket by texture, emitted once at the
    // end (few draw calls total) — see _collectTreeBillboards/_flushTreeBuckets.
    this._treeBuckets = new Map();

    for (const zone of zones) {
      if (zone?.enabled === false) continue;
      if (zone.type === 'hangar') { hangarZones.push(zone); continue; }
      if (zone.type === 'parkingLotSurface') {
        this.addParkingLotSurfaceZone(zone);
        continue;
      }
      if (zone.type === 'gantry') {
        this.addGantryZone(zone);
        continue;
      }
      if (zone.type === 'treeBillboardRow') {
        this.addTreeBillboardRowZone(zone, leftBarrier, rightBarrier);
        continue;
      }
      if (zone.type === 'treeLine') {
        this.addTreeLineZone(zone);
        continue;
      }
      if (zone.type === 'fenceScrim') {
        this.addFenceScrimZone(zone, leftBarrier, rightBarrier);
        continue;
      }
      if (zone.type === 'forestBand') {
        this.addForestBandZone(zone, leftBarrier, rightBarrier);
        continue;
      }
      if (zone.type === 'terrainPatch') {
        this.addTerrainPatchZone(zone);
        continue;
      }
      if (zone.type === 'terrainStripPatch') {
        this.addTerrainStripPatchZone(zone);
        continue;
      }

      // Direct x/z landmarks and grandstands don't use segmentRange.
      if (zone.x !== undefined && zone.z !== undefined) {
        if (zone.type === 'landmark') {
          this.addLandmarkZone(zone, leftBarrier, rightBarrier, 0, 0);
        } else if (zone.type === 'grandstand') {
          this.addGrandstandZone(zone, leftBarrier, rightBarrier, 0, 0);
        } else if (zone.type === 'viewingArea') {
          this.addViewingAreaZone(zone);
        } else if (zone.type === 'supportArea') {
          this.addSupportAreaZone(zone);
        }
        continue;
      }
      if (zone.points) {
        if (zone.type === 'roadway') {
          this.addRoadwayZone(zone);
        } else if (zone.type === 'perimeterParking') {
          this.addPerimeterParkingZone(zone);
        } else if (zone.type === 'perimeterFence') {
          this.addPerimeterFenceZone(zone);
        } else if (zone.type === 'warehouseRow') {
          this.addWarehouseRowZone(zone);
        } else if (zone.type === 'stadiumLightRow') {
          this.addStadiumLightRowZone(zone);
        } else if (zone.type === 'tracksidePropRow') {
          this.addTracksidePropRowZone(zone);
        }
        continue;
      }

      // Pit lane grandstands and pit buildings don't use segmentRange
      if (zone.type === 'grandstand' && zone.reference === 'pitLane') {
        this.addGrandstandZone(zone, leftBarrier, rightBarrier, 0, 0);
        continue;
      }
      if (zone.type === 'pitBuilding' && !zone.segmentRange) {
        this.addPitBuildingZone(zone, leftBarrier, rightBarrier, 0, 0);
        continue;
      }

      const startIdx = Math.floor(zone.segmentRange[0] * leftBarrier.length);
      const endIdx = Math.floor(zone.segmentRange[1] * leftBarrier.length);

      switch (zone.type) {
        case 'buildingWall':
          this.addBuildingWallZone(zone, leftBarrier, rightBarrier, startIdx, endIdx);
          break;
        case 'buildingRow':
          this.addBuildingRowZone(zone, leftBarrier, rightBarrier, startIdx, endIdx);
          break;
        case 'waterBody':
          this.addWaterBodyZone(zone, leftBarrier, rightBarrier, startIdx, endIdx);
          break;
        case 'landmark':
          this.addLandmarkZone(zone, leftBarrier, rightBarrier, startIdx, endIdx);
          break;
        case 'roadway':
          this.addRoadwayZone(zone);
          break;
        case 'grandstand':
          this.addGrandstandZone(zone, leftBarrier, rightBarrier, startIdx, endIdx);
          break;
        case 'pitBuilding':
          this.addPitBuildingZone(zone, leftBarrier, rightBarrier, startIdx, endIdx);
          break;
      }
    }

    if (hangarZones.length) this.addHangars(hangarZones);
    this._flushTreeBuckets();
  }

  // Outward (away-from-track) unit normal at a barrier point, derived from the
  // nearest centerline point. This is robust where the left/right barrier
  // arrays drift out of index-alignment (e.g. parallel straights that double
  // back), which makes the naive "point - opposite[sameIndex]" normal tilt onto
  // the racing surface. Returns null when no centerline is available.
}

Object.assign(
  EnvironmentRenderer.prototype,
  environmentZoneMethods,
  environmentBuildingMethods,
  environmentParkingLotMethods,
  environmentHangarMethods,
  environmentSharedPlacementMethods,
  environmentVegetationMethods,
  environmentTracksideExtrasMethods
);
