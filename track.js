// Track generation

import * as THREE from 'three';
import { CircuitLoader } from './circuit-loader.js';
import { SurfaceDetector } from './surface-detection.js';
import { PitLane } from './pit-lane.js';
import { SURFACE_LAYERS } from './layers.js';
import { TerrainHeightmap } from './environment/terrain.js';
import { createTerrainPatchSampler } from './track/terrain-patch-sampler.js';

export class Track {
  constructor(scene, trackData = null) {
    this.scene = scene;
    this.circuitLoader = new CircuitLoader();
    this.trackData = trackData;
    this.ready = this.createTrack();
  }
  
  async createTrack() {
    try {
      const trackFile = this.trackData?.file || './circuits/monza.geojson';
      const trackType = this.trackData?.trackType || 'permanent';
      const circuit = await this.circuitLoader.loadCircuit(trackFile);
      console.log(`Loaded circuit: ${circuit.name} (${circuit.length}m)`);
      // Add track type to circuit properties
      circuit.properties = circuit.properties || {};
      circuit.properties.trackType = trackType;
      circuit.properties.trackId = this.trackData?.id || null;
      this.properties = circuit.properties;
      this.length = circuit.length || circuit.properties.length || 0;
      this.sectorSplits = circuit.properties.sectorSplitsLocal || [];

      // Apply terrain heightmap to circuit centerline so all downstream geometry
      // (track mesh, barriers, runoff areas) sits on the real terrain surface.
      // circuit-loader z is not negated; terrain grid uses negated z — hence -p.z.
      const hm = await TerrainHeightmap.load(this.trackData?.id || null);
      this.terrainHeightmap = hm || null;
      circuit.terrainHeightmap = hm || null; // for createTrackMesh surface draping
      this._surveyPins = circuit.properties?.surveyLocal?.pins || null;
      const patchSampler = createTerrainPatchSampler(this.trackData?.envZones);
      const isSurveyed = !!circuit.properties?.surveyLocal?.barriers?.left;
      if (hm) {
        // Pin-blended elevation: smooth centerline within 10 m, fading to the
        // heightmap past 10 m weighted by pin proximity (unsurveyed areas stay on
        // the track elevation). The car (getElevationAt), the world-ground conform,
        // and all surveyed geometry sample this SAME field so they sit flush.
        // Surveyed tracks normally keep their smooth authored centerline. But when
        // the authored centerline elevation is unreliable (spotty), `trustPinElevation`
        // conforms the centerline to the pin-built heightmap instead — so the track,
        // barriers, surfaces, and ground all share the SAME pin elevation field. MUST
        // run BEFORE clW is captured below (and before getElevationAt's worldCenterline
        // is built), or the wall/surface re-drape reads the pre-conform centerline and
        // sinks relative to the conformed track/ground. Verified by
        // scripts/repro-wall-elevation.mjs (buggy order: 20 sinks; this order: 0).
        if (!isSurveyed || circuit.properties?.trustPinElevation) {
          for (const p of circuit.points) {
            const ty = hm.getAt(p.x, -p.z);
            if (ty > 0) p.y = ty;
          }
        }
        // elevAtWorld takes world coords (z negated); elevAtTrack takes track coords.
        const clW = circuit.points.map(p => ({ x: p.x, z: -p.z, y: p.y || 0 }));
        const elevAtWorld = (wx, wz) => {
          let bd = Infinity, cy = 0;
          for (const p of clW) { const d = (p.x - wx) ** 2 + (p.z - wz) ** 2; if (d < bd) { bd = d; cy = p.y; } }
          const dist = Math.sqrt(bd);
          if (dist <= 10) return cy;
          const ty = hm.getAt(wx, wz);
          if (ty <= 0) return cy;
          // Blend centerline -> heightmap. Near the track, gate by pin proximity
          // (no pins => stay on the track elevation, no float at the edge). Far
          // from the track (past the runoff), ramp fully to the heightmap so
          // surfaces match the world ground there — otherwise the two drift to
          // near-coplanar and z-fight.
          const w = Math.min(1, (dist - 10) / 8)
            * Math.max(this._pinConfidence(wx, wz), Math.min(1, Math.max(0, (dist - 60) / 60)));
          return cy * (1 - w) + ty * w;
        };
        const elevAtTrack = (tx, tz) => elevAtWorld(tx, -tz);
        // Pit-wall sampler uses the SMOOTH heightmap grid (matches the pit lane
        // surface, also draped to hm) rather than the nearest-point field which
        // terraces along the lane.
        if (isSurveyed) this._surveyElevAt = (x, z) => hm.getAt(x, z);

        // Surveyed barriers are world-space; re-drape to the shared field.
        const sv = circuit.properties?.surveyLocal;
        if (sv?.barriers) {
          const redrape = (pts) => {
            if (!Array.isArray(pts)) return;
            for (const p of pts) { const y = elevAtWorld(p.x, p.z); p.y = y; p.elevation = y; }
          };
          redrape(sv.barriers.left); redrape(sv.barriers.right); redrape(sv.barriers.pit);
          // Runoff surfaces are tessellated + draped in createTrackMesh.
        }
        // Pit lane, pit wall, and authored surfaces (incl. surveyed service roads):
        // on surveyed tracks use the pin-blended field so they sit flush with the
        // track/ground instead of floating on the raw heightmap; else heightmap
        // (or terrain patch) as before.
        const drapeTrackPt = (p) => {
          const ty = isSurveyed ? elevAtTrack(p.x, p.z) : (patchSampler?.(p.x, -p.z) ?? hm.getAt(p.x, -p.z));
          if (ty > 0) { p.y = ty; p.elevation = ty; }
        };
        // The pit lane is a long road — drape it (and its wall) to the SMOOTH
        // heightmap grid, not the nearest-centerline field (which snaps between
        // different centerline points along the lane and terraces the elevation).
        const drapePitPt = (p) => {
          const ty = isSurveyed ? hm.getAt(p.x, -p.z) : (patchSampler?.(p.x, -p.z) ?? hm.getAt(p.x, -p.z));
          if (ty > 0) { p.y = ty; p.elevation = ty; }
        };
        if (Array.isArray(circuit.pitLane?.points)) for (const p of circuit.pitLane.points) drapePitPt(p);
        if (Array.isArray(circuit.pitLane?.pitWallPoints)) for (const p of circuit.pitLane.pitWallPoints) drapePitPt(p);
        if (Array.isArray(circuit.properties?.authoredSurfacesLocal)) {
          for (const surface of circuit.properties.authoredSurfacesLocal) {
            for (const p of surface.points || []) drapeTrackPt(p);
          }
        }
        console.log(`[terrain] applied heightmap to ${circuit.points.length} centerline points`);
      }
      circuit.terrainHeightmap = hm || null;

      // Barrier base elevations — see generateBarriers:
      //  1. terrain patch zones (authored survey terrain) are authoritative
      //     for barriers standing inside them;
      //  2. elsewhere on heightmap tracks, rescue any barrier whose
      //     track-extruded height has drifted far from the local ground —
      //     barrier repair/shortcut passes relocate points long distances
      //     while keeping the elevation of their original source index,
      //     which buries (or floats) walls by meters.
      circuit.terrainPatchSampler = (patchSampler || hm)
        ? (x, z, extrudedY) => {
          const py = patchSampler?.(x, z);
          if (py != null) return py;
          if (hm) {
            const gy = hm.getAt(x, z);
            if (gy > 0 && Number.isFinite(extrudedY) && Math.abs(extrudedY - gy) > 0.75) return gy;
          }
          return null;
        }
        : null;

      // Single canonical terrain-height function (track-coord input, world
      // internally: world z = -track z). The runoff mesh, the authored road
      // surfaces, and the under-road clamp all sample THIS so they agree on
      // the ground height — otherwise each renders at a slightly different
      // height on a slope and z-fights.
      circuit.terrainSurfaceSampler = (patchSampler || hm)
        ? (tx, tz) => {
          const py = patchSampler?.(tx, -tz);
          if (py != null) return py;
          if (hm) { const gy = hm.getAt(tx, -tz); if (gy > 0) return gy; }
          return null;
        }
        : null;

      const result = await this.circuitLoader.createTrackMesh(circuit, this.scene);
      this.trackGroup = result.group;
      this.trackGroup.name = 'TRACK_GROUP';
      this.trackGroup.userData.subsystem = 'track';
      this.mesh = this.trackGroup;
      this.lines = result.lines || {};
      this.startPoint = result.startPoint;
      this.startAngle = result.startAngle;
      this.barrierColliders = result.barrierColliders;
      // Surveyed physical walls (real positions, well behind the runoff). Used for
      // collision/visuals only; the racing line & track-limits stay on the 11 m
      // edge via barrierColliders. Set only when the left wall (the closed loop)
      // is present so collision never falls into an empty surveyed branch.
      const surveyedBarriers = circuit.properties?.surveyLocal?.barriers;
      this.surveyedBarriers = surveyedBarriers?.left ? surveyedBarriers : null;
      this.points = result.points;
      this.leftPoints = result.leftPoints;
      this.rightPoints = result.rightPoints;
      this.startingLights = result.startingLights;
      this.runoffAreas = result.runoffAreas || [];
      this.terrainPatches = [];
      this.corners = result.corners || [];
      this.chicanes = result.chicanes || [];
      this.kerbVolumes = result.kerbVolumes || null;
      this.kerbAIMetadata = result.kerbAIMetadata || [];
      this.kerbZones = result.kerbZones || [];

      // Surveyed surface polygons → authoritative off-track grip (colored apron =
      // grippy asphalt runoff, plus gravel/grass traps). Boundary polygons are
      // world-space; the off-track default is asphalt runoff (Spielberg ground).
      const svSurf = circuit.properties?.surveyLocal?.surfaces;
      this.surveyedSurfaces = svSurf ? [
        ...(svSurf.coloredAsphalt || []).map(s => ({ polygon: s.points, surface: 'asphalt_runoff' })),
        ...(svSurf.gravel || []).map(s => ({ polygon: s.points, surface: 'gravel' })),
        ...(svSurf.grass || []).map(s => ({ polygon: s.points, surface: 'grass' })),
      ] : null;
      this.surveyedGantries = circuit.properties?.surveyLocal?.gantries || null;
      this.surveyedBridges = circuit.properties?.surveyLocal?.bridges || null;
      this.surveyedServiceRoads = circuit.properties?.surveyLocal?.serviceRoads || null;
      this.surveyedStructures = circuit.properties?.surveyLocal?.structures || null;
      this.surveyedTreeLines = circuit.properties?.surveyLocal?.treeLines || null;

      // Create pit lane if data is available
      this.pitLane = null;
      if (result.pitLaneData) {
        const pitTerrainSampler = (x, z, fallback = 0) => {
          const patchY = patchSampler?.(x, z);
          if (Number.isFinite(patchY)) return patchY;
          // Surveyed tracks: pin-blended field (matches the pit lane surface),
          // not raw heightmap which floats the wall where the two diverge.
          if (this._surveyElevAt) {
            const ey = this._surveyElevAt(x, z);
            if (Number.isFinite(ey)) return ey;
          }
          if (hm) {
            const terrainY = hm.getAt(x, z);
            if (terrainY > 0) return terrainY;
          }
          return fallback;
        };
        this.pitLane = new PitLane(result.pitLaneData, this.points, {
          leftPoints: this.leftPoints,
          rightPoints: this.rightPoints,
        }, pitTerrainSampler, this.properties?.barrierStyle || null);
        this.pitLane.modifyBarriers(this.barrierColliders, this.points);
        this.pitLane.createMeshes(this.scene);
        if (Array.isArray(this.pitLane.surfaceAreas)) {
          this.runoffAreas.push(...this.pitLane.surfaceAreas);
        }
      }

      // Create surface detector with track data
      this.surfaceDetector = new SurfaceDetector(this);
      if (this.trackData?.id) {
        this.surfaceDetector.loadSegmentationMap(this.trackData.id);
      }
      
      // Precompute world-space centerline for elevation queries
      // Convert from circuit-loader coords to game world coords
      // circuit-loader: (x, z) where z is 2D y
      // world: (x, z) where z = -original_z, y = elevation
      if (this.points && this.points.length > 0) {
        this.worldCenterline = this.points.map(p => ({
          x: p.x,
          z: -p.z,
          y: p.y || 0
        }));
      }

      // Re-drape the surveyed runoff surfaces through the EXACT getElevationAt the
      // world-ground conform uses (they were built with an equivalent-but-not-
      // identical sampler — nearest-point vs nearest-segment — which diverged ~0.1 m
      // and z-fought the ground). Now both share one field: surface = getElevationAt
      // + offset, ground = getElevationAt − gap → a constant clean gap everywhere.
      if (this._surveyPins && this.trackGroup) {
        const redrapeMesh = (mesh, off) => {
          const pos = mesh.geometry?.attributes?.position;
          if (!pos) return;
          for (let i = 0; i < pos.count; i++) {
            pos.setY(i, this.getElevationAt(pos.getX(i), pos.getZ(i)).y + off);
          }
          pos.needsUpdate = true;
          mesh.geometry.computeVertexNormals();
        };
        const group = this.trackGroup.getObjectByName('SURVEYED_RUNOFF');
        if (group) for (const mesh of group.children) redrapeMesh(mesh, mesh.userData?.surfaceYOffset || 0);

        // Service roads: where a road crosses the racing line it must not clip the
        // CAR. The service_asphalt material already renders under the track
        // (depthWrite:false, renderOrder 1.5), so where the road is on the main
        // track we dip it well BELOW the track surface (and thus below the car) —
        // the track hides it. Off the track it sits at terrain level. (isOnMainTrack
        // is robust at track folds where nearest-centerline / raycast were not.)
        const det = this.surfaceDetector;
        // Replica of the world-ground mesh interpolation (game/scene-setup.js plane:
        // 5000 m / 320 segments; displaceTerrain surveyed path: node y = ge − GAP).
        // The elevation field has steep knees near the road corridor, and the coarse
        // ground triangles chord ABOVE the curved field there by up to ~1 m — any road
        // draped to the field alone (ge, hm, or max of both) still surfaced below the
        // RENDERED ground. So off-track the road must clear the ground's own chords.
        const GROUND_GRID = 5000 / 320;
        const GROUND_GAP = 0.15;
        const groundNodeY = (nx, nz) => Math.max(0, this.getElevationAt(nx, nz).y - GROUND_GAP);
        const groundChordY = (x, z) => {
          const x0 = Math.floor((x + 2500) / GROUND_GRID) * GROUND_GRID - 2500;
          const z0 = Math.floor((z + 2500) / GROUND_GRID) * GROUND_GRID - 2500;
          const tx = (x - x0) / GROUND_GRID, tz = (z - z0) / GROUND_GRID;
          return groundNodeY(x0, z0) * (1 - tx) * (1 - tz)
            + groundNodeY(x0 + GROUND_GRID, z0) * tx * (1 - tz)
            + groundNodeY(x0, z0 + GROUND_GRID) * (1 - tx) * tz
            + groundNodeY(x0 + GROUND_GRID, z0 + GROUND_GRID) * tx * tz;
        };
        this.trackGroup.traverse(obj => {
          const kind = obj.userData?.renderSurface?.kind;
          if (!kind || !/service/i.test(kind) || !obj.geometry) return;
          const isMarking = /marking/i.test(kind);
          const pos = obj.geometry.attributes.position;
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i), z = pos.getZ(i);
            const onTrack = det?.isOnMainTrack?.(x, z);
            const ge = this.getElevationAt(x, z).y;
            let y;
            if (onTrack) {
              // Hide-dip must RAMP with depth inside the track edge: a binary off/-3
              // dip made the connecting triangles descend through the terrain OUTSIDE
              // the edge (buried road band at crossings, e.g. the final chicane).
              // Flat through a 2 m edge band, then down to -3 under the racing line.
              const depth = this.getDistanceToTrackEdge(x, z);
              const dip = (Number.isFinite(depth) && depth > 2) ? Math.min(3.0, 0.05 + (depth - 2) * 0.75) : 0.05;
              y = ge - dip;
            } else {
              // 8 cm above the rendered ground's bilinear chord (bilinear vs the
              // plane's two-triangle split differs by less than that margin), and
              // never below the field itself. Markings ride 15 mm above the body.
              y = Math.max(ge - 0.05, groundChordY(x, z) + 0.08) + (isMarking ? 0.015 : 0);
            }
            pos.setY(i, y);
          }
          pos.needsUpdate = true;
          obj.geometry.computeVertexNormals();
        });

        // Kerbs (body + rubber overlay): re-drape onto the SAME getElevationAt field
        // as the runoff above so they sit on the surface instead of the flat
        // centerline elevation. Each vertex keeps its stored height-above-ground.
        this.trackGroup.traverse(obj => {
          if (!obj.userData?.kerbDrapeToGround) return;
          const offs = obj.userData.terrainDrapeOffsets;
          const pos = obj.geometry?.attributes?.position;
          if (!offs || !pos || offs.length !== pos.count) return;
          for (let i = 0; i < pos.count; i++) {
            pos.setY(i, this.getElevationAt(pos.getX(i), pos.getZ(i)).y + offs[i]);
          }
          pos.needsUpdate = true;
          obj.geometry.computeVertexNormals();
        });
      }
    } catch (error) {
      console.warn('Failed to load circuit, using fallback oval:', error);
      this.createOvalTrack();
    }
  }
  
  createOvalTrack() {
    const trackGroup = new THREE.Group();
    trackGroup.name = 'TRACK_GROUP';
    trackGroup.userData.subsystem = 'track';
    const trackWidth = 14;
    const trackMat = new THREE.MeshLambertMaterial({ color: 0x2a2a2a });
    
    const bottomStraight = new THREE.Mesh(
      new THREE.PlaneGeometry(200, trackWidth),
      trackMat
    );
    bottomStraight.rotation.x = -Math.PI / 2;
    bottomStraight.position.set(0, SURFACE_LAYERS.TRACK_ASPHALT, 0);
    bottomStraight.receiveShadow = true;
    trackGroup.add(bottomStraight);
    
    const topStraight = new THREE.Mesh(
      new THREE.PlaneGeometry(200, trackWidth),
      trackMat
    );
    topStraight.rotation.x = -Math.PI / 2;
    topStraight.position.set(0, SURFACE_LAYERS.TRACK_ASPHALT, 260);
    topStraight.receiveShadow = true;
    trackGroup.add(topStraight);
    
    const rightTurn = new THREE.Mesh(
      new THREE.RingGeometry(93, 107, 32, 1, -Math.PI/2, Math.PI),
      trackMat
    );
    rightTurn.rotation.x = -Math.PI / 2;
    rightTurn.position.set(100, SURFACE_LAYERS.TRACK_ASPHALT, 130);
    rightTurn.receiveShadow = true;
    trackGroup.add(rightTurn);
    
    const leftTurn = new THREE.Mesh(
      new THREE.RingGeometry(93, 107, 32, 1, Math.PI/2, Math.PI),
      trackMat
    );
    leftTurn.rotation.x = -Math.PI / 2;
    leftTurn.position.set(-100, SURFACE_LAYERS.TRACK_ASPHALT, 130);
    leftTurn.receiveShadow = true;
    trackGroup.add(leftTurn);
    
    for (let i = 0; i < 10; i++) {
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.04, 0.7),
        new THREE.MeshLambertMaterial({ color: i % 2 ? 0x000000 : 0xffffff })
      );
      box.position.set(-7 + i * 1.4, SURFACE_LAYERS.START_BOXES, -10);
      box.receiveShadow = true;
      trackGroup.add(box);
    }
    
    this.scene.add(trackGroup);
    this.trackGroup = trackGroup;
    this.mesh = trackGroup;
    this.startPoint = { x: 0, z: -10 };
    this.startAngle = 0;
    this.lines = this.createFallbackLines(this.startPoint, this.startAngle);
    this.points = [];
    this.leftPoints = [];
    this.rightPoints = [];
    this.barrierColliders = { left: [], right: [] };
  }
  
  getStartPosition() {
    const gridOrigin = this.getGridOrigin();
    if (gridOrigin?.position) return gridOrigin.position;
    if (this.startPoint) return this.startPoint;
    return { x: 0, z: -10 };
  }
  
  getStartAngle() {
    const gridOrigin = this.getGridOrigin();
    return gridOrigin?.angle ?? this.startAngle ?? 0;
  }

  createFallbackLines(position, angle) {
    const line = {
      name: 'finish',
      waypointIndex: 0,
      segmentIndex: 0,
      distance: 0,
      position: { ...position },
      normal: { x: Math.cos(angle), z: Math.sin(angle) },
      angle,
      source: 'fallback',
    };
    return {
      finish: line,
      start: { ...line, name: 'start' },
      gridOrigin: {
        ...line,
        name: 'gridOrigin',
        position: {
          ...line.position,
          x: line.position.x + Math.sin(angle) * 3.5,
          z: line.position.z - Math.cos(angle) * 3.5,
        },
        source: 'fallback-pole-offset',
      },
      sector1: { ...line, name: 'sector1', sector: 1 },
    };
  }

  getLine(name) {
    return this.lines?.[name] || null;
  }

  getFinishLine() {
    return this.getLine('finish') || this.createFallbackLines(this.startPoint || { x: 0, z: -10 }, this.startAngle || 0).finish;
  }

  getStartLine() {
    return this.getLine('start') || this.getFinishLine();
  }

  getGridOrigin() {
    return this.getLine('gridOrigin') || this.getStartLine();
  }

  hasAuthoredFinishLine() {
    const finish = this.getLine('finish');
    return !!finish && finish.source !== 'fallback' && finish.source !== 'fallback-first-point';
  }

  getLineSignedDistance(name, position) {
    const line = this.getLine(name) || (name === 'finish' ? this.getFinishLine() : this.getStartLine());
    if (!line?.position || !position) return 0;
    const nx = line.normal?.x ?? Math.cos(line.angle || 0);
    const nz = line.normal?.z ?? Math.sin(line.angle || 0);
    return (position.x - line.position.x) * nx + (position.z - line.position.z) * nz;
  }

  getLineLateralDistance(name, position) {
    const line = this.getLine(name) || (name === 'finish' ? this.getFinishLine() : this.getStartLine());
    if (!line?.position || !position) return 0;
    const angle = line.angle || 0;
    const dx = position.x - line.position.x;
    const dz = position.z - line.position.z;
    return Math.abs(-dx * Math.sin(angle) + dz * Math.cos(angle));
  }
  
  getColliders() {
    return this.barrierColliders || { left: [], right: [] };
  }
  
  // Check if point is inside track boundaries using ray casting
  isOnTrack(x, z) {
    if (this.surfaceDetector) {
      return this.surfaceDetector.isOnTrack(x, z);
    }
    // Fallback if surface detector not initialized
    if (!this.leftPoints || !this.rightPoints || this.leftPoints.length === 0) return true;
    
    // Create polygon from track edges (don't modify originals)
    // Note: leftPoints/rightPoints are in original coords, but car is in world coords (z negated)
    // So we need to negate z when comparing
    const poly = [];
    for (const p of this.leftPoints) {
      poly.push({ x: p.x, z: -p.z });
    }
    for (let i = this.rightPoints.length - 1; i >= 0; i--) {
      const p = this.rightPoints[i];
      poly.push({ x: p.x, z: -p.z });
    }
    
    // Ray casting algorithm
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, zi = poly[i].z;
      const xj = poly[j].x, zj = poly[j].z;
      
      const intersect = ((zi > z) !== (zj > z)) &&
        (x < (xj - xi) * (z - zi) / (zj - zi) + xi);
      if (intersect) inside = !inside;
    }
    
    return inside;
  }
  
  isOnSurface(x, z) {
    if (this.surfaceDetector) {
      return this.surfaceDetector.isOnSurface(x, z);
    }
    return this.isOnTrack(x, z);
  }

  // Get distance from point to track edge (for kerb detection)
  getDistanceToTrackEdge(x, z) {
    if (this.surfaceDetector) {
      return this.surfaceDetector.getDistanceToTrackEdge(x, z);
    }
    // Fallback if surface detector not initialized
    if (!this.leftPoints || !this.rightPoints) return Infinity;
    
    let minDist = Infinity;
    
    // Check distance to left edge
    for (let i = 0; i < this.leftPoints.length - 1; i++) {
      const p1 = this.leftPoints[i];
      const p2 = this.leftPoints[i + 1];
      const dist = this.pointToLineDistance(x, z, p1.x, -p1.z, p2.x, -p2.z);
      if (dist < minDist) minDist = dist;
    }
    
    // Check distance to right edge
    for (let i = 0; i < this.rightPoints.length - 1; i++) {
      const p1 = this.rightPoints[i];
      const p2 = this.rightPoints[i + 1];
      const dist = this.pointToLineDistance(x, z, p1.x, -p1.z, p2.x, -p2.z);
      if (dist < minDist) minDist = dist;
    }
    
    return minDist;
  }

  // Calculate shortest distance from point to line segment
  pointToLineDistance(px, pz, x1, z1, x2, z2) {
    const A = px - x1;
    const B = pz - z1;
    const C = x2 - x1;
    const D = z2 - z1;
    
    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    let param = -1;
    if (lenSq !== 0) param = dot / lenSq;
    
    let xx, zz;
    if (param < 0) {
      xx = x1;
      zz = z1;
    } else if (param > 1) {
      xx = x2;
      zz = z2;
    } else {
      xx = x1 + param * C;
      zz = z1 + param * D;
    }
    
    const dx = px - xx;
    const dz = pz - zz;
    return Math.sqrt(dx * dx + dz * dz);
  }

  // Point-in-polygon test
  pointInPolygon(x, z, polygon) {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].x, zi = polygon[i].z;
      const xj = polygon[j].x, zj = polygon[j].z;
      
      const intersect = ((zi > z) !== (zj > z)) &&
        (x < (xj - xi) * (z - zi) / (zj - zi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  // Get surface type at position
  getSurfaceAt(x, z) {
    if (this.surfaceDetector) {
      return this.surfaceDetector.getSurfaceAt(x, z);
    }
    // Fallback if surface detector not initialized
    if (this.isOnTrack(x, z)) {
      // Check if on kerb (within 1.5m of track edge)
      const distToEdge = this.getDistanceToTrackEdge(x, z);
      if (distToEdge < 1.5) {
        return 'kerb';
      }
      return 'asphalt';
    }
    
    // Check runoff areas using polygon test
    if (this.runoffAreas && this.runoffAreas.length > 0) {
      for (const area of this.runoffAreas) {
        if (this.pointInPolygon(x, z, area.polygon)) {
          return area.surface;
        }
      }
    }
    
    // Fallback to simplified distance-based detection
    const distFromCenter = this.getDistanceFromTrack(x, z);
    if (distFromCenter > 20 && distFromCenter < 50) {
      return 'gravel';
    }
    
    return 'grass';
  }
  
  // Get distance from track centerline
  getDistanceFromTrack(x, z) {
    if (!this.points) return 0;
    
    let minDist = Infinity;
    for (const p of this.points) {
      const dx = x - p.x;
      const dz = z - p.z;
      const dist = Math.sqrt(dx * dx + dz * dz);
      if (dist < minDist) minDist = dist;
    }
    return minDist;
  }
  
  // Get elevation at world position (x, z)
  // Returns { y, gradient, segmentIndex }
  // 1 where a surveyed pin is within PIN_NEAR, fading to 0 past PIN_FAR. Mirrors
  // the weighting in tools/build-terrain-from-pins.mjs so the car, the surfaces,
  // and the ground all trust the heightmap only where the survey actually has
  // elevation data, and the exact track elevation everywhere else.
  _pinConfidence(x, z) {
    const pins = this._surveyPins;
    if (!pins || pins.length === 0) return 0;
    let nd2 = Infinity;
    for (const p of pins) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < nd2) nd2 = d; }
    const nd = Math.sqrt(nd2);
    const PIN_NEAR = 55, PIN_FAR = 130;
    return 1 - Math.max(0, Math.min(1, (nd - PIN_NEAR) / (PIN_FAR - PIN_NEAR)));
  }

  getElevationAt(x, z, hint = 0) {
    if (Array.isArray(this.terrainPatches) && this.terrainPatches.length > 0) {
      // Only the track ribbon itself (and pit lane) overrides a terrain patch.
      // Runoff aprons inside a patch must follow the patch terrain — falling
      // back to the centerline spline there leaves them at track height and
      // creates cliffs against the surrounding patch ground.
      const onTrackProper = this.surfaceDetector
        ? (this.surfaceDetector.isOnMainTrack(x, z) || this.surfaceDetector.isInPitLaneSurface(x, z))
        : false;
      for (const patch of this.terrainPatches) {
        if (!patch?.polygon || !this.pointInPolygon(x, z, patch.polygon)) continue;
        if (onTrackProper) continue;
        const y = patch.sample?.(x, z);
        if (!Number.isFinite(y)) continue;
        const eps = patch.sampleSpacing || 0.75;
        const yx1 = patch.sample?.(x + eps, z);
        const yx0 = patch.sample?.(x - eps, z);
        const yz1 = patch.sample?.(x, z + eps);
        const yz0 = patch.sample?.(x, z - eps);
        const slopeX = Number.isFinite(yx1) && Number.isFinite(yx0) ? (yx1 - yx0) / (2 * eps) : 0;
        const slopeZ = Number.isFinite(yz1) && Number.isFinite(yz0) ? (yz1 - yz0) / (2 * eps) : 0;
        return {
          y,
          gradient: 0,
          slopeX,
          slopeZ,
          segmentIndex: 0,
          distance: 0,
          tangentX: 0,
          tangentZ: 0,
          source: 'terrain_patch',
        };
      }
    }

    if (!this.worldCenterline || this.worldCenterline.length === 0) {
      return { y: 0, gradient: 0, segmentIndex: 0, distance: Infinity };
    }
    
    const points = this.worldCenterline;
    const n = points.length;
    
    let bestDist = Infinity;
    let bestIdx = 0;
    let bestT = 0;

    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = points[i];
      const b = points[j];

      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const apx = x - a.x;
      const apz = z - a.z;

      const abLenSq = abx * abx + abz * abz;
      if (abLenSq < 0.0001) continue;

      let t = (apx * abx + apz * abz) / abLenSq;
      t = Math.max(0, Math.min(1, t));

      const cx = a.x + t * abx;
      const cz = a.z + t * abz;

      const dx = x - cx;
      const dz = z - cz;
      const dist = dx * dx + dz * dz;

      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
        bestT = t;
      }
    }
    
    // Catmull-Rom spline interpolation for elevation.
    // Linear interpolation between centerline points produces C0 continuity —
    // height is continuous but the gradient (dY/dX) jumps at every segment
    // join, which manifests as a staircase feel when driving over elevation
    // changes.  Catmull-Rom uses the previous and next control points to
    // compute smooth tangents, giving C1 continuity (smooth gradients) without
    // altering the stored elevation values.
    const i0 = (bestIdx - 1 + n) % n;
    const i1 = bestIdx;
    const i2 = (bestIdx + 1) % n;
    const i3 = (bestIdx + 2) % n;
    const p0 = points[i0].y, p1 = points[i1].y;
    const p2 = points[i2].y, p3 = points[i3].y;
    const t = bestT, t2 = t * t, t3 = t2 * t;
    const y = 0.5 * (
      2 * p1 +
      (-p0 + p2) * t +
      (2*p0 - 5*p1 + 4*p2 - p3) * t2 +
      (-p0 + 3*p1 - 3*p2 + p3) * t3
    );

    // Gradient: Catmull-Rom dy/dt divided by segment arc length.
    const a = points[i1];
    const b = points[i2];
    const dydt = 0.5 * (
      (-p0 + p2) +
      2 * (2*p0 - 5*p1 + 4*p2 - p3) * t +
      3 * (-p0 + 3*p1 - 3*p2 + p3) * t2
    );
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen = Math.sqrt(dx * dx + dz * dz) || 1;
    let gradient = dydt / segLen;
    
    // Cap gradient to prevent physics glitches from noisy data
    const MAX_GRADIENT = 0.12; // 12% max grade
    gradient = Math.max(-MAX_GRADIENT, Math.min(MAX_GRADIENT, gradient));
    
    const distFromTrack = Math.sqrt(bestDist);

    // Off-track, follow the surveyed terrain heightmap instead of extending the
    // centerline elevation flat sideways. The heightmap is blended to the
    // centerline within 15 m, so fading to it past 10 m is seamless and keeps the
    // car on the same surface as the ground/runoff meshes.
    let outY = y;
    // Surveyed tracks only: off-track, follow the pin terrain where pins are
    // nearby, else keep the exact track elevation. DEM-heightmap tracks (no
    // survey pins) keep their original centerline behavior here.
    if (this.terrainHeightmap && this._surveyPins && distFromTrack > 10) {
      const ty = this.terrainHeightmap.getAt(x, z);
      if (ty > 0) {
        // Pin proximity near the track; ramp fully to the heightmap far out so the
        // car/surfaces sit on the same surface as the world ground (no z-fight).
        const w = Math.min(1, (distFromTrack - 10) / 8)
          * Math.max(this._pinConfidence(x, z), Math.min(1, Math.max(0, (distFromTrack - 60) / 60)));
        outY = y * (1 - w) + ty * w;
      }
    }

    return {
      y: outY,
      gradient,
      segmentIndex: bestIdx,
      distance: distFromTrack,
      tangentX: dx / segLen,
      tangentZ: dz / segLen,
    };
  }

  // Alias for getElevationAt (for backward compatibility)
  getSlopeAt(x, z, hint = 0) {
    const result = this.getElevationAt(x, z, hint);
    return { elevation: result.y, gradient: result.gradient, segmentIndex: result.segmentIndex, distance: result.distance };
  }

  // Get the closest point on the centerline with position and angle
  getClosestPointOnCenterline(x, z) {
    if (!this.worldCenterline || this.worldCenterline.length === 0) {
      return { x: 0, z: 0, angle: 0, segmentIndex: 0 };
    }
    
    const points = this.worldCenterline;
    const n = points.length;
    
    let bestDist = Infinity;
    let bestIdx = 0;
    let bestT = 0;
    let bestX = 0;
    let bestZ = 0;

    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = points[i];
      const b = points[j];

      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const apx = x - a.x;
      const apz = z - a.z;

      const abLenSq = abx * abx + abz * abz;
      if (abLenSq < 0.0001) continue;

      let t = (apx * abx + apz * abz) / abLenSq;
      t = Math.max(0, Math.min(1, t));

      const cx = a.x + t * abx;
      const cz = a.z + t * abz;

      const dx = x - cx;
      const dz = z - cz;
      const dist = dx * dx + dz * dz;

      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
        bestT = t;
        bestX = cx;
        bestZ = cz;
      }
    }

    // Calculate track angle at this point
    const a = points[bestIdx];
    const b = points[(bestIdx + 1) % n];
    const angle = Math.atan2(b.z - a.z, b.x - a.x);

    return { 
      x: bestX, 
      z: bestZ, 
      angle: angle, 
      segmentIndex: bestIdx,
      distance: Math.sqrt(bestDist)
    };
  }
}
