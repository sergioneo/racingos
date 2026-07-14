import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SafeBarrier } from '../tecpro-barrier.js';
import { SURFACE_LAYERS } from '../layers.js';
import { TrackMarkings } from '../track-markings.js';
import { generateKerbs, buildAuthoredKerbs, findKerbVolumeAt } from './kerb-generator.js';
import { ASPHALT_MATERIAL, ASPHALT_TEXTURE_SCALE, createAsphaltMaterial, createAsphaltWearTexture } from './asphalt-material.js';
import { createAuthoredSurfaceAreas } from './authored-surfaces.js';
import { densifyClosedPolyline, computeCenterlineEdges } from './polyline-utils.js';
import { applyPitWidening } from './pit-widening.js';
import { RUBBER_LINE, createRubberProfile, createRubberBandGeometry, createRubberBandMesh, createMarbleDebrisMesh, createRubberStreakMesh } from './rubber.js';


const DEBUG_TRACK_RUBBER = false;

// Build per-point left/right half-width arrays from surveyed trackWidthReference
// cross-sections. Each ref's two endpoints are projected onto the centerline normal
// to get the local left (+normal) and right (−normal) edge offsets; total is capped
// at `cap` (trackWidth) and each half clamped to a sane range. The profile is
// interpolated between the (clustered) anchors and blended back to the uniform
// `halfWidth` over BLEND metres outside the anchored span. Returns nulls if no refs.
function buildWidthProfile(points, refs, halfWidth, cap) {
  if (!Array.isArray(refs) || refs.length === 0) return { leftHalfArr: null, rightHalfArr: null };
  const n = points.length;
  const cum = new Array(n); cum[0] = 0;
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
  const total = cum[n - 1] + Math.hypot(points[0].x - points[n - 1].x, points[0].z - points[n - 1].z);
  const nearestIdx = (P) => { let bi = 0, bd = Infinity; for (let i = 0; i < n; i++) { const d = (points[i].x - P.x) ** 2 + (points[i].z - P.z) ** 2; if (d < bd) { bd = d; bi = i; } } return bi; };
  const normalAt = (i) => { const a = points[i], b = points[(i + 1) % n]; const tx = b.x - a.x, tz = b.z - a.z, tl = Math.hypot(tx, tz) || 1; return { nx: -tz / tl, nz: tx / tl }; };
  const anchors = [];
  for (const r of refs) {
    const mid = { x: (r.a.x + r.b.x) / 2, z: (r.a.z + r.b.z) / 2 };
    const i = nearestIdx(mid); const { nx, nz } = normalAt(i); const o = points[i];
    const offA = (r.a.x - o.x) * nx + (r.a.z - o.z) * nz;
    const offB = (r.b.x - o.x) * nx + (r.b.z - o.z) * nz;
    let lh = Math.max(offA, offB), rh = -Math.min(offA, offB);
    if (lh + rh > cap) { const k = cap / (lh + rh); lh *= k; rh *= k; }
    lh = Math.max(1.5, Math.min(11, lh)); rh = Math.max(1.5, Math.min(11, rh));
    anchors.push({ s: cum[i], lh, rh });
  }
  anchors.sort((a, b) => a.s - b.s);
  const sMin = anchors[0].s, sMax = anchors[anchors.length - 1].s, BLEND = 40;
  const arcDist = (s1, s2) => { const d = Math.abs(s1 - s2); return Math.min(d, total - d); };
  const sample = (s) => {
    if (s >= sMin && s <= sMax) {
      let lo = anchors[0], hi = anchors[anchors.length - 1];
      for (let k = 0; k < anchors.length - 1; k++) { if (s >= anchors[k].s && s <= anchors[k + 1].s) { lo = anchors[k]; hi = anchors[k + 1]; break; } }
      const t = hi.s > lo.s ? (s - lo.s) / (hi.s - lo.s) : 0;
      return { lh: lo.lh + (hi.lh - lo.lh) * t, rh: lo.rh + (hi.rh - lo.rh) * t };
    }
    let near = anchors[0], nd = arcDist(s, anchors[0].s);
    for (const an of anchors) { const d = arcDist(s, an.s); if (d < nd) { nd = d; near = an; } }
    if (nd <= BLEND) { const w = 1 - nd / BLEND; return { lh: halfWidth + (near.lh - halfWidth) * w, rh: halfWidth + (near.rh - halfWidth) * w }; }
    return { lh: halfWidth, rh: halfWidth };
  };
  const leftHalfArr = new Array(n), rightHalfArr = new Array(n);
  for (let i = 0; i < n; i++) { const pr = sample(cum[i]); leftHalfArr[i] = pr.lh; rightHalfArr[i] = pr.rh; }
  return { leftHalfArr, rightHalfArr };
}

function buildAdditionalSurveyedBarriers(circuit, points) {
  const overrides = circuit.properties?.runoffOverridesLocal || [];
  const direct = overrides.filter(o =>
    o.barrierOnly === true &&
    o.directBarrier === true &&
    Array.isArray(o.outerEdgePoints) &&
    o.outerEdgePoints.length >= 2
  );
  if (direct.length === 0) return null;

  const nearestCenterlineY = (x, z) => {
    let y = 0;
    let bestD = Infinity;
    for (const p of points) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        y = p.y || 0;
      }
    }
    return y;
  };

  const result = {};
  for (const override of direct) {
    const key = override.side === -1 ? 'right' : 'left';
    if (!result[key]) result[key] = [];
    result[key].push(override.outerEdgePoints.map(p => ({
      x: p.x,
      z: -p.z,
      y: nearestCenterlineY(p.x, p.z),
      type: override.barrierType || 2,
    })));
  }
  return result;
}


// Build authored kerbs for BOTH the race track and the pit lane. Track kerbs
// project onto the closed track centerline; pit kerbs (lane:'pit') project onto
// the resampled pit-lane centerline as an OPEN path. Results are merged so the
// caller gets one combined {kerbVolumes, kerbAIMetadata, kerbZones}.
function buildAuthoredKerbsAllLanes(meshCtx, authoredKerbs, circuit, points, normals, curvature, speeds, barrierColliders, trackId, trackGroup, edgeHalf = null) {
  const trackKerbs = authoredKerbs.filter(k => (k.lane || 'track') !== 'pit');
  const pitKerbs = authoredKerbs.filter(k => k.lane === 'pit');

  const merged = { kerbVolumes: [], kerbAIMetadata: [], kerbZones: [] };
  const absorb = (r) => {
    if (!r) return;
    merged.kerbVolumes.push(...r.kerbVolumes);
    merged.kerbAIMetadata.push(...r.kerbAIMetadata);
    merged.kerbZones.push(...r.kerbZones);
  };

  if (trackKerbs.length > 0) {
    absorb(buildAuthoredKerbs(
      {
        authoredKerbs: trackKerbs, points, normals, speeds, curvatures: curvature,
        barrierColliders, trackId, trackWidth: meshCtx.trackWidth, loop: true,
        elevationSampler: circuit.terrainSurfaceSampler || null, drapeToGround: true,
        edgeHalf,
      },
      trackGroup
    ));
  }

  const pitPath = circuit.pitLane?.points;
  if (pitKerbs.length > 0 && Array.isArray(pitPath) && pitPath.length > 1) {
    const pitCenter = meshCtx.resampleOpenPolyline(pitPath, 3);
    const pitNormals = meshCtx.calculateNormals(pitCenter);
    absorb(buildAuthoredKerbs(
      {
        authoredKerbs: pitKerbs, points: pitCenter, normals: pitNormals,
        speeds: [], curvatures: [], barrierColliders: null, trackId,
        trackWidth: circuit.pitLane.width || 10, loop: false, honorTracedOffset: true,
      },
      trackGroup
    ));
  } else if (pitKerbs.length > 0) {
    console.warn(`Authored kerbs: ${pitKerbs.length} pit kerb(s) skipped — no pit-lane path for ${trackId}`);
  }

  return merged;
}

export async function buildTrackLayout(circuit, trackGroup = { add() {} }) {
  const points = circuit.points;
  const edgeLayout = this._buildTrackEdges(points, circuit.pitLane || null);
  const curvature = this.computeCurvature(points);
  const trackId = circuit.properties?.trackId || circuit.properties?.id || null;
  const optimizedSpeedProfile = await this._loadOptimizedSpeedProfile(trackId, points);
  const speeds = optimizedSpeedProfile?.speeds || this.calculateSpeedProfile(points, curvature);
  const corners = this.classifyCorners(points, curvature, speeds);
  const chicanes = this.detectChicanes(corners, points);
  const trackType = circuit.properties?.trackType || 'permanent';
  const runoffPlan = this.buildRunoffPlan(
    points,
    edgeLayout.normals,
    curvature,
    speeds,
    corners,
    trackType,
    circuit.properties?.runoffOverridesLocal || [],
    circuit.properties?.wallGapLeft || null,
    circuit.properties?.wallGapRight || null
  );
  this._terrainConformSampler = circuit.terrainPatchSampler || null;
  this._terrainSurfaceSampler = circuit.terrainSurfaceSampler || null;
  this._authoredCorridors = (circuit.properties?.authoredSurfacesLocal || [])
    .filter(s => Array.isArray(s.points) && s.points.length >= 2)
    .map(s => ({ pts: s.points, halfWidth: (s.widthMeters || 10) / 2 }));
  const barrierColliders = this.generateBarriers(
    points,
    edgeLayout.normals,
    trackGroup,
    speeds,
    trackType,
    edgeLayout.barrierLeftPoints,
    edgeLayout.barrierRightPoints,
    edgeLayout.barrierOpenings,
    runoffPlan,
    circuit.properties?.barrierStyle || null,
    circuit.terrainPatchSampler || null,
    true,
    null,
    buildAdditionalSurveyedBarriers(circuit, points)
  );
  const runoffAreas = this.generateRunoffAreas(
    points,
    edgeLayout.normals,
    curvature,
    speeds,
    corners,
    chicanes,
    trackType,
    trackGroup,
    circuit.properties?.runoffStyle || null,
    circuit.properties?.trackSurfaceStyle || null,
    runoffPlan
  );
  runoffAreas.push(...createAuthoredSurfaceAreas(
    circuit.properties?.authoredSurfacesLocal || [],
    trackGroup,
    circuit.properties?.trackSurfaceStyle || {},
    circuit.points || null,
    circuit.terrainSurfaceSampler || null,
    this.trackWidth / 2
  ));

  const authoredKerbs = circuit.properties?.authoredKerbsLocal || [];
  const edgeHalf = (edgeLayout.leftPoints && edgeLayout.rightPoints) ? {
    left: edgeLayout.leftPoints.map((lp, i) => Math.hypot(lp.x - points[i].x, lp.z - points[i].z)),
    right: edgeLayout.rightPoints.map((rp, i) => Math.hypot(rp.x - points[i].x, rp.z - points[i].z)),
  } : null;
  const kerbResult = authoredKerbs.length > 0
    ? buildAuthoredKerbsAllLanes(
        this, authoredKerbs, circuit, points, edgeLayout.normals, curvature, speeds, barrierColliders, trackId, trackGroup, edgeHalf
      )
    : generateKerbs(
        {
          points,
          normals: edgeLayout.normals,
          curvatures: curvature,
          speeds,
          corners,
          chicanes,
          barrierColliders,
          runoffAreas,
          trackId,
          trackType,
          trackWidth: this.trackWidth,
          elevationSampler: circuit.terrainSurfaceSampler || null,
        },
        trackGroup
      );

  return {
    points,
    curvature,
    speeds,
    corners,
    chicanes,
    trackType,
    runoffPlan,
    barrierColliders,
    runoffAreas,
    kerbVolumes: kerbResult.kerbVolumes,
    kerbAIMetadata: kerbResult.kerbAIMetadata,
    kerbZones: kerbResult.kerbZones,
    ...edgeLayout,
  };
}

export async function createTrackMesh(circuit, scene) {
  const trackGroup = new THREE.Group();
  const points = circuit.points;  // Already smoothed in parseGeoJSON
  const trackId = circuit.properties?.trackId || circuit.properties?.id || null;
  const trackSurfaceStyle = circuit.properties?.trackSurfaceStyle || {};
  
  // Calculate approximate track length for proper UV scaling
  let trackLength = 0;
  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    trackLength += Math.sqrt((p2.x - p1.x) ** 2 + (p2.z - p1.z) ** 2);
  }
  
  const trackMat = createAsphaltMaterial({
    color: trackSurfaceStyle.color || ASPHALT_MATERIAL.COLOR,
    roughness: trackSurfaceStyle.roughness,
    metalness: trackSurfaceStyle.metalness,
    normalScale: trackSurfaceStyle.normalScale,
    envMapIntensity: trackSurfaceStyle.envMapIntensity,
    useAlbedoMap: trackSurfaceStyle.useAlbedoMap ?? false,
    repeatX: trackSurfaceStyle.acrossRepeat || ASPHALT_TEXTURE_SCALE.ACROSS_REPEAT,
    repeatY: trackLength / (trackSurfaceStyle.metersPerRepeat || ASPHALT_TEXTURE_SCALE.METERS_PER_REPEAT),
  });
  const asphaltWearMap = createAsphaltWearTexture(trackSurfaceStyle.wearIntensity ?? 0.2);
  if (asphaltWearMap) {
    trackMat.map = asphaltWearMap;
    trackMat.needsUpdate = true;
  }
  
  // Build track using BufferGeometry (triangle strip)
  // This handles complex tracks better than ShapeGeometry with holes
  const vertices = [];
  const indices = [];
  const uvs = [];
  
  const halfWidth = this.trackWidth / 2;

  // Variable / asymmetric width from surveyed cross-section references
  // (geojson trackWidthReference): each reference's two endpoints project onto the
  // centerline to give the local left/right edge offset. Build a per-point profile,
  // blending back to the uniform half-width away from the references. Fixes sections
  // where a uniform width hangs the track onto a wall.
  // Cap is a mis-trace guard only, NOT the nominal width: surveyed references are
  // allowed to be wider than trackWidth (e.g. Silverstone's 16 m Village complex on
  // a 14 m nominal track). 22 m matches buildWidthProfile's 11 m per-side clamp.
  const { leftHalfArr, rightHalfArr } = buildWidthProfile(points, circuit.properties?.widthReferencesLocal, halfWidth, Math.max(this.trackWidth, 22));

  // Calculate left and right edge points, and store normals for barrier placement
  // Use points for smooth visual mesh
  const { normals, leftPoints, rightPoints } = computeCenterlineEdges(points, halfWidth, leftHalfArr, rightHalfArr);
  const barrierOpenings = [];

  // Visual track edges stay at the authored racing surface width. Barrier
  // placement can expand separately around pit lanes so walls/runoff are
  // outside the pit complex without turning the main straight into asphalt.
  const barrierLeftPoints = leftPoints.map(p => ({ ...p }));
  const barrierRightPoints = rightPoints.map(p => ({ ...p }));

  // Widen the track on the pit side to keep barriers/runoff outside the pit lane.
  // This is intentionally driven by lateral distance from the main centerline;
  // using raw nearest-point distance makes sparse pit lanes create blobby asphalt.
  applyPitWidening({
    points, pitLane: circuit.pitLane, leftPoints, rightPoints,
    barrierLeftPoints, barrierRightPoints, normals, halfWidth,
    barrierOpenings, resampleOpenPolyline: this.resampleOpenPolyline.bind(this),
  });
  
  // Build triangle strip in XY plane (will rotate to XZ later)
  const cumulativeDistances = [0];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const current = points[i];
    cumulativeDistances[i] = cumulativeDistances[i - 1] + Math.hypot(current.x - prev.x, current.z - prev.z);
  }

  for (let i = 0; i < points.length; i++) {
    const left = leftPoints[i];
    const right = rightPoints[i];
    const v = trackLength > 0 ? cumulativeDistances[i] / trackLength : i / points.length;
    
    // Left vertex (x, y in 2D shape = x, z in world)
    // After rotateX(-PI/2), the 3rd component becomes world Y
    vertices.push(left.x, left.z, left.y);
    uvs.push(0, v);
    
    // Right vertex
    vertices.push(right.x, right.z, right.y);
    uvs.push(1, v);
  }
  
  // Create indices for triangle strip (with wrap-around)
  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    
    // First triangle
    indices.push(i * 2, next * 2, i * 2 + 1);
    // Second triangle
    indices.push(i * 2 + 1, next * 2, next * 2 + 1);
  }
  
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  
  // Rotate to lie flat on XZ plane
  geo.rotateX(-Math.PI / 2);
  
  const mesh = new THREE.Mesh(geo, trackMat);
  mesh.material.side = THREE.DoubleSide;
  mesh.position.y = SURFACE_LAYERS.TRACK_ASPHALT;
  mesh.receiveShadow = true;
  mesh.renderOrder = 2; // Render after runoffs (1), before kerbs (3)
  mesh.userData.renderSurface = {
    kind: 'track_asphalt',
    source: 'track/mesh.js:createTrackMesh',
  };
  trackGroup.add(mesh);

  const curvature = this.computeCurvature(points);
  // Prefer optimized racing-line curvatures — centerline curvature misses corners
  // where the optimal line cuts inside (e.g. Miami T1).
  const optimizedForRubber = await this._loadOptimizedSpeedProfile(trackId, points);
  const rubberCurvature = optimizedForRubber?.curvatures ?? curvature;
  const rubberProfile = createRubberProfile(
    points, rubberCurvature,
    optimizedForRubber?.signedCurvatures ?? null,
    optimizedForRubber?.meta ?? null,
  );
  if (DEBUG_TRACK_RUBBER) {
    // Rubber band geometry with solid magenta — no alpha map, confirms strip placement
    const sessionGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances);
    const debugMat = new THREE.MeshBasicMaterial({
      color: 0xff00ff,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const debugMesh = new THREE.Mesh(sessionGeo, debugMat);
    debugMesh.position.y = SURFACE_LAYERS.TRACK_ASPHALT + RUBBER_LINE.LAYER_OFFSET + 0.001;
    debugMesh.renderOrder = 2.5;
    trackGroup.add(debugMesh);
    console.log('[track-rubber-debug] strip geometry added', {
      trackId,
      samples: rubberProfile.length,
      signalRange: {
        min: Number(Math.min(...rubberProfile.map(s => s.sessionSignal)).toFixed(3)),
        max: Number(Math.max(...rubberProfile.map(s => s.sessionSignal)).toFixed(3)),
      },
    });
  } else {
    const undercoatGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 1.2,
      widthAdd: 4.0,
      insideOffsetScale: 0.2,
    });
    const seasonalGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0.94,
      insideOffsetScale: 0.78,
    });
    const sessionGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances);
    const summarize = key => {
      const values = rubberProfile.map(sample => sample[key]);
      return {
        min: Number(Math.min(...values).toFixed(3)),
        max: Number(Math.max(...values).toFixed(3)),
      };
    };
    console.log('[track-rubber] creating accumulation layers', {
      trackId,
      samples: rubberProfile.length,
      trackLength: Number(trackLength.toFixed(1)),
      curveSignal: summarize('curveSignal'),
      seasonalSignal: summarize('seasonalSignal'),
      sessionSignal: summarize('sessionSignal'),
      heights: {
        undercoat: SURFACE_LAYERS.TRACK_ASPHALT + 0.001,
        seasonal: SURFACE_LAYERS.TRACK_ASPHALT + 0.002,
        session: SURFACE_LAYERS.TRACK_ASPHALT + RUBBER_LINE.LAYER_OFFSET + 0.001,
      },
    });
    // Wide corner flood: broad diffuse darkening covering the full track width at corners.
    const floodGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0.0, widthAdd: 20.0, insideOffsetScale: 0,
    });
    // B-line variation bands: fixed 4m either side of centerline, each with its own
    // lateral wave so they snake independently instead of looking like parallel copies.
    const bLineLGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0.5, widthAdd: 2.5, lateralOffsetAdd: 4.0, insideOffsetScale: 0,
      lateralWave: 0.85, waveFreq: 0.031, wavePhase: 0,
    });
    const bLineRGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0.5, widthAdd: 2.5, lateralOffsetAdd: -4.0, insideOffsetScale: 0,
      lateralWave: 0.70, waveFreq: 0.027, wavePhase: 2.1,
    });
    // Exit/run-wide bands — pushed further out to track edges where cars go wide.
    const exitLGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0.35, widthAdd: 2.8, lateralOffsetAdd: 9.5, insideOffsetScale: 0,
      lateralWave: 1.2, waveFreq: 0.019, wavePhase: 1.3,
    });
    const exitRGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0.35, widthAdd: 2.8, lateralOffsetAdd: -9.5, insideOffsetScale: 0,
      lateralWave: 0.9, waveFreq: 0.023, wavePhase: 3.7,
    });
    // Outer smear bands at the very edge of the track — faint, chaotic rubber from cars going wide.
    const outerSmearLGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0.25, widthAdd: 2.0, lateralOffsetAdd: 6.5, insideOffsetScale: 0,
      lateralWave: 1.8, waveFreq: 0.041, wavePhase: 0.7,
    });
    const outerSmearRGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0.25, widthAdd: 2.0, lateralOffsetAdd: -6.5, insideOffsetScale: 0,
      lateralWave: 1.5, waveFreq: 0.037, wavePhase: 2.9,
    });
    // Straight groove: faint center-track darkening where everyone runs the same line.
    const straightGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0.0, widthAdd: 4.0, insideOffsetScale: 0,
    });

    trackGroup.add(
      createRubberBandMesh(floodGeo, rubberProfile, 'flood', SURFACE_LAYERS.TRACK_ASPHALT + 0.0005, 2.06, 0.14),
      createRubberBandMesh(undercoatGeo, rubberProfile, 'undercoat', SURFACE_LAYERS.TRACK_ASPHALT + 0.001, 2.1),
      createRubberBandMesh(seasonalGeo, rubberProfile, 'seasonal', SURFACE_LAYERS.TRACK_ASPHALT + 0.002, 2.15),
      createRubberBandMesh(sessionGeo, rubberProfile, 'session', SURFACE_LAYERS.TRACK_ASPHALT + RUBBER_LINE.LAYER_OFFSET + 0.001, 2.2),
      createRubberBandMesh(bLineLGeo, rubberProfile, 'variation', SURFACE_LAYERS.TRACK_ASPHALT + 0.0025, 2.21, 0.40),
      createRubberBandMesh(bLineRGeo, rubberProfile, 'variation', SURFACE_LAYERS.TRACK_ASPHALT + 0.0025, 2.22, 0.28),
      createRubberBandMesh(exitLGeo, rubberProfile, 'exit', SURFACE_LAYERS.TRACK_ASPHALT + 0.0015, 2.13, 0.30),
      createRubberBandMesh(exitRGeo, rubberProfile, 'exit', SURFACE_LAYERS.TRACK_ASPHALT + 0.0015, 2.14, 0.38),
      createRubberBandMesh(outerSmearLGeo, rubberProfile, 'variation', SURFACE_LAYERS.TRACK_ASPHALT + 0.001, 2.12, 0.22),
      createRubberBandMesh(outerSmearRGeo, rubberProfile, 'variation', SURFACE_LAYERS.TRACK_ASPHALT + 0.001, 2.11, 0.18),
      createRubberBandMesh(straightGeo, rubberProfile, 'straight', SURFACE_LAYERS.TRACK_ASPHALT + 0.0005, 2.08),
    );

    // Racing-line band: follows the actual optimized path (cuts inside at corners, distinct from centerline).
    const rlData = await this._loadRacingLinePoints(trackId, points);
    if (rlData) {
      const { points: rlPts, curvatures: rlCurv, signedCurvatures: rlSigned } = rlData;
      const rlNormals = this.calculateNormals(rlPts);
      const rlCumDist = [0];
      for (let i = 1; i < rlPts.length; i++) {
        const dx = rlPts[i].x - rlPts[i - 1].x;
        const dz = rlPts[i].z - rlPts[i - 1].z;
        rlCumDist.push(rlCumDist[i - 1] + Math.sqrt(dx * dx + dz * dz));
      }
      const rlTrackLength = rlCumDist[rlCumDist.length - 1];
      const rlProfile = createRubberProfile(
        rlPts,
        rlCurv ?? this.computeCurvature(rlPts),
        rlSigned ?? null,
        null,
      );
      const rlGeo = createRubberBandGeometry(rlPts, rlNormals, rlProfile, rlTrackLength, rlCumDist, {
        widthScale: 0.7, widthAdd: 1.2,
      });
      trackGroup.add(createRubberBandMesh(rlGeo, rlProfile, 'racingline', SURFACE_LAYERS.TRACK_ASPHALT + RUBBER_LINE.LAYER_OFFSET + 0.003, 2.26, 0.55));
    }
    const marbleLeftGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0,
      widthAdd: 1.35,
      insideOffsetScale: 0.4,
      lateralOffsetAdd: 3.7,
    });
    const marbleRightGeo = createRubberBandGeometry(points, normals, rubberProfile, trackLength, cumulativeDistances, {
      widthScale: 0,
      widthAdd: 1.35,
      insideOffsetScale: 0.4,
      lateralOffsetAdd: -3.7,
    });
    trackGroup.add(
      createMarbleDebrisMesh(marbleLeftGeo, rubberProfile, 2.05),
      createMarbleDebrisMesh(marbleRightGeo, rubberProfile, 2.05)
    );
    const streakMesh = createRubberStreakMesh(points, normals, rubberProfile);
    if (streakMesh) trackGroup.add(streakMesh);
  }

  const disableBarcelonaTrackPaint = trackId === 'barcelona';
  const standardEdgeMarkings = circuit.properties?.edgeLineMarkings !== false;
  const edgeLineOpenings = circuit.properties?.edgeLineOpenings || [];

  // Add white line delimiters at track edges (use smoothed points for visual)
  if (standardEdgeMarkings) {
    this.addTrackDelimiters(leftPoints, rightPoints, trackGroup, edgeLineOpenings, circuit.properties?.edgeLineStyle || null);
  }

  // Compute curvature and speed profile before kerbs — kerb type depends on both.
  const optimizedSpeedProfile = await this._loadOptimizedSpeedProfile(circuit.properties?.trackId, points);
  const speeds = optimizedSpeedProfile?.speeds || this.calculateSpeedProfile(points, curvature);
  const corners = this.classifyCorners(points, curvature, speeds);
  const chicanes = this.detectChicanes(corners, points);
  
  // Get track type from circuit properties or default to permanent
  const trackType = circuit.properties?.trackType || 'permanent';
  
  console.log(`Track analysis: ${corners.length} corners, ${chicanes.length} chicanes, type: ${trackType}`);
  console.log(`Speed range: ${Math.min(...speeds).toFixed(0)} - ${Math.max(...speeds).toFixed(0)} km/h`);

  // Generate barriers based on speed and track analysis
  // Use original points for barriers (not smoothed points)
  const barrierNormals = this.calculateNormals(points);
  const runoffPlan = this.buildRunoffPlan(
    points,
    barrierNormals,
    curvature,
    speeds,
    corners,
    trackType,
    circuit.properties?.runoffOverridesLocal || [],
    circuit.properties?.wallGapLeft || null,
    circuit.properties?.wallGapRight || null
  );

  this._terrainConformSampler = circuit.terrainPatchSampler || null;
  this._terrainSurfaceSampler = circuit.terrainSurfaceSampler || null;
  this._authoredCorridors = (circuit.properties?.authoredSurfacesLocal || [])
    .filter(s => Array.isArray(s.points) && s.points.length >= 2)
    .map(s => ({ pts: s.points, halfWidth: (s.widthMeters || 10) / 2 }));
  // Fully surveyed tracks draw their walls from the traced polylines, run through
  // the real barrier pipeline (armco/tecpro + catch fence + sponsors). The
  // procedural per-side pass still runs to supply the AI/racing-line clearance
  // colliders, but its own wall meshes are skipped in favour of the surveyed ones.
  const sbAll = circuit.properties?.surveyLocal?.barriers;
  const hasSurveyedBarriers = !!sbAll?.left;
  // The pit wall is drawn by the PitLane (proper pit-wall look). When a pit lane
  // exists, don't also render the surveyed pit barrier as a generic wall — that
  // produced a double wall along the pit straight.
  const surveyedBarriers = hasSurveyedBarriers
    ? (circuit.pitLane ? { left: sbAll.left, right: sbAll.right } : sbAll)
    : null;
  const barrierColliders = this.generateBarriers(
    points, barrierNormals, trackGroup, speeds, trackType,
    barrierLeftPoints, barrierRightPoints, barrierOpenings, runoffPlan,
    circuit.properties?.barrierStyle || null,
    circuit.terrainPatchSampler || null,
    true,
    surveyedBarriers,
    buildAdditionalSurveyedBarriers(circuit, points)
  );

  // Generate runoff after barriers so repaired barrier ranges can force
  // conservative escape areas out to the corrected wall path. On surveyed tracks
  // the procedural runoff meshes are discarded (sink group) — the surveyed
  // polygons drive visuals — but the returned runoffAreas still feed surface
  // detection / physics until that is migrated to the survey too.
  const surveyedSurfaces = hasSurveyedBarriers ? circuit.properties?.surveyLocal?.surfaces : null;
  const runoffMeshTarget = surveyedSurfaces ? new THREE.Group() : trackGroup;
  const runoffAreas = this.generateRunoffAreas(
    points, normals, curvature, speeds, corners, chicanes, trackType, runoffMeshTarget,
    circuit.properties?.runoffStyle || null,
    circuit.properties?.trackSurfaceStyle || null,
    runoffPlan
  );
  runoffAreas.push(...createAuthoredSurfaceAreas(
    circuit.properties?.authoredSurfacesLocal || [],
    trackGroup,
    circuit.properties?.trackSurfaceStyle || {},
    circuit.points || null,
    circuit.terrainSurfaceSampler || null,
    this.trackWidth / 2
  ));
  if (surveyedSurfaces) {
    // Elevation sampler matching track.js getElevationAt / barrier draping: the
    // smooth centerline within 10 m, fading to the heightmap past 10 m, weighted
    // by pin proximity (unsurveyed areas follow the exact track elevation).
    const clW = points.map(p => ({ x: p.x, z: -p.z, y: p.y || 0 }));
    const hm = circuit.terrainHeightmap;
    const pins = circuit.properties?.surveyLocal?.pins || [];
    const pinConf = (x, z) => {
      if (!pins.length) return 0;
      let nd2 = Infinity;
      for (const p of pins) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < nd2) nd2 = d; }
      return 1 - Math.max(0, Math.min(1, (Math.sqrt(nd2) - 55) / (130 - 55)));
    };
    const elevAt = (wx, wz) => {
      let bd = Infinity, cy = 0;
      for (const p of clW) { const d = (p.x - wx) ** 2 + (p.z - wz) ** 2; if (d < bd) { bd = d; cy = p.y; } }
      const dist = Math.sqrt(bd);
      if (dist <= 10 || !hm) return cy;
      const ty = hm.getAt(wx, wz);
      if (ty <= 0) return cy;
      // Pin proximity near the track; ramp fully to the heightmap far out so the
      // surfaces match the world ground there (no z-fight on far/large polygons).
      const w = Math.min(1, (dist - 10) / 8)
        * Math.max(pinConf(wx, wz), Math.min(1, Math.max(0, (dist - 60) / 60)));
      return cy * (1 - w) + ty * w;
    };
    this.generateSurveyedSurfaces(surveyedSurfaces, trackGroup, elevAt);
  }

  // Kerb system v2: authored kerbs (per-track) override procedural generation.
  const authoredKerbs2 = circuit.properties?.authoredKerbsLocal || [];
  // Per-centerline-index edge half-widths (variable track width) so authored kerbs
  // snap to the real edge instead of a constant trackWidth/2.
  const edgeHalf2 = {
    left: leftPoints.map((lp, i) => Math.hypot(lp.x - points[i].x, lp.z - points[i].z)),
    right: rightPoints.map((rp, i) => Math.hypot(rp.x - points[i].x, rp.z - points[i].z)),
  };
  const { kerbVolumes, kerbAIMetadata, kerbZones } = authoredKerbs2.length > 0
    ? buildAuthoredKerbsAllLanes(
        this, authoredKerbs2, circuit, points, normals, curvature, speeds, barrierColliders, trackId, trackGroup, edgeHalf2
      )
    : generateKerbs(
        {
          points, normals, curvatures: curvature, speeds, corners, chicanes,
          barrierColliders, runoffAreas, trackId, trackType,
          trackWidth: this.trackWidth,
          elevationSampler: circuit.terrainSurfaceSampler || null,
        },
        trackGroup
      );

  const lines = circuit.properties?.trackLines || {};
  const finishLine = lines.finish;
  const startLine = lines.start || finishLine;
  const gridOrigin = lines.gridOrigin || startLine;
  const startX = startLine?.position?.x ?? points[0].x;
  const startZ = startLine?.position?.z ?? -points[0].z;
  const startY = startLine?.position?.y ?? points[0].y ?? 0;
  const angle = startLine?.angle ?? -Math.atan2(points[1].z - points[0].z, points[1].x - points[0].x);
  
  // Starting lights gantry
  const startingLights = this.createStartingLights(startX, startZ, startY, angle, trackGroup);

  // Add procedural track markings (center lines, grid, safety car lines)
  if (!disableBarcelonaTrackPaint) {
    const markings = new TrackMarkings(trackGroup, points, normals, curvature, speeds, corners, runoffPlan);
    markings.generateAllMarkings({
      finishPoint: finishLine?.position || { x: startX, z: startZ },
      finishAngle: finishLine?.angle ?? angle,
      startPoint: startLine?.position || { x: startX, z: startZ },
      startAngle: startLine?.angle ?? angle,
      gridPoint: gridOrigin?.position || startLine?.position || { x: startX, z: startZ },
      gridAngle: gridOrigin?.angle ?? startLine?.angle ?? angle,
    });
    markings.addBrakeDistanceSigns();
  }

  scene.add(trackGroup);
  return {
    group: trackGroup,
    startPoint: gridOrigin?.position || { x: startX, z: startZ },
    startAngle: gridOrigin?.angle ?? angle,
    lines,
    barrierColliders,
    points: points,
    leftPoints: leftPoints,
    rightPoints: rightPoints,
    startingLights: startingLights,
    runoffAreas: runoffAreas,
    corners: corners,
    chicanes: chicanes,
    speeds: speeds,
    kerbVolumes: kerbVolumes,
    kerbAIMetadata: kerbAIMetadata,
    kerbZones: kerbZones,
    pitLaneData: circuit.pitLane || null,
  };
}

export function createStartingLights(startX, startZ, startY, angle, trackGroup) {
  const trackWidth = this.trackWidth;

  // Position gantry forward by 3m from start line
  const fwdX = startX + Math.cos(angle) * 3;
  const fwdZ = startZ + Math.sin(angle) * 3;
  
  const pillarOffsetLeft = -(trackWidth / 2 + 1.5);
  const pillarOffsetRight = (trackWidth / 2 + 1.5);
  const gantryHeight = 8.5;
  const gantryWidth = trackWidth + 3;

  // Materials
  const steelMat = new THREE.MeshStandardMaterial({ 
    color: 0x2a2a2a,
    roughness: 0.6,
    metalness: 0.7
  });
  const darkMat = new THREE.MeshStandardMaterial({ 
    color: 0x1a1a1a,
    roughness: 0.8,
    metalness: 0.2
  });

  // Base plates for pillars
  const basePlateGeo = new THREE.BoxGeometry(1.5, 0.2, 1.5);
  const basePlateMat = new THREE.MeshStandardMaterial({ 
    color: 0x3a3a3a,
    roughness: 0.7,
    metalness: 0.5
  });

  const leftBase = new THREE.Mesh(basePlateGeo, basePlateMat);
  leftBase.position.set(
    fwdX - Math.sin(angle) * pillarOffsetLeft,
    0.1,
    fwdZ + Math.cos(angle) * pillarOffsetLeft
  );
  leftBase.rotation.y = -angle;
  leftBase.castShadow = true;
  leftBase.receiveShadow = true;
  trackGroup.add(leftBase);

  const rightBase = new THREE.Mesh(basePlateGeo, basePlateMat);
  rightBase.position.set(
    fwdX - Math.sin(angle) * pillarOffsetRight,
    0.1,
    fwdZ + Math.cos(angle) * pillarOffsetRight
  );
  rightBase.rotation.y = -angle;
  rightBase.castShadow = true;
  rightBase.receiveShadow = true;
  trackGroup.add(rightBase);

  // Truss-style pillars (4 vertical members with cross-bracing)
  // Posts extend from Y=0 (buried) to startY+gantryHeight so they always
  // reach the ground regardless of how elevated the track surface is.
  const pillarPositions = [
    { x: pillarOffsetLeft, z: 0 },
    { x: pillarOffsetRight, z: 0 }
  ];
  const postTotalHeight = startY + gantryHeight;
  const postCenterY = postTotalHeight / 2;

  for (const pos of pillarPositions) {
    const px = fwdX - Math.sin(angle) * pos.x;
    const pz = fwdZ + Math.cos(angle) * pos.x;

    // 4 corner posts for each pillar
    const postGeo = new THREE.BoxGeometry(0.15, postTotalHeight, 0.15);
    const postOffsets = [
      { x: -0.25, z: -0.25 },
      { x: 0.25, z: -0.25 },
      { x: -0.25, z: 0.25 },
      { x: 0.25, z: 0.25 }
    ];

    for (const offset of postOffsets) {
      const post = new THREE.Mesh(postGeo, steelMat);
      const offsetX = -Math.sin(angle) * offset.x + Math.cos(angle) * offset.z;
      const offsetZ = Math.cos(angle) * offset.x + Math.sin(angle) * offset.z;
      post.position.set(
        px + offsetX,
        postCenterY,
        pz + offsetZ
      );
      post.rotation.y = -angle;
      post.castShadow = true;
      trackGroup.add(post);
    }

    // Cross-bracing (X pattern every 2m above track level) - flat plates aligned with gantry
    for (let h = 1; h < gantryHeight; h += 2) {
      for (let i = 0; i < 2; i++) {
        const braceGeo = new THREE.BoxGeometry(0.08, Math.sqrt(0.5*0.5 + 2*2), 0.02);
        const brace = new THREE.Mesh(braceGeo, steelMat);
        const braceX = px;
        const braceZ = pz;
        brace.position.set(braceX, startY + h + 1, braceZ);
        brace.rotation.y = -angle;
        brace.rotation.z = (i === 0 ? 1 : -1) * Math.atan2(2, 0.5);
        brace.castShadow = true;
        trackGroup.add(brace);
      }
    }
  }

  // Main truss crossbar (top and bottom chords with web members)
  const topChordGeo = new THREE.BoxGeometry(gantryWidth, 0.25, 0.25);
  const topChord = new THREE.Mesh(topChordGeo, steelMat);
  topChord.position.set(fwdX, startY + gantryHeight + 0.3, fwdZ);
  topChord.rotation.y = -angle - Math.PI / 2;
  topChord.castShadow = true;
  trackGroup.add(topChord);

  const bottomChordGeo = new THREE.BoxGeometry(gantryWidth, 0.25, 0.25);
  const bottomChord = new THREE.Mesh(bottomChordGeo, steelMat);
  bottomChord.position.set(fwdX, startY + gantryHeight - 0.5, fwdZ);
  bottomChord.rotation.y = -angle - Math.PI / 2;
  bottomChord.castShadow = true;
  trackGroup.add(bottomChord);

  // Vertical web members - flat plates aligned with gantry
  const webCount = 12;
  for (let i = 0; i <= webCount; i++) {
    const t = (i / webCount - 0.5) * gantryWidth;
    const webGeo = new THREE.BoxGeometry(0.12, 0.8, 0.02);
    const web = new THREE.Mesh(webGeo, steelMat);
    const wx = fwdX - Math.sin(angle) * t;
    const wz = fwdZ + Math.cos(angle) * t;
    web.position.set(wx, startY + gantryHeight - 0.1, wz);
    web.rotation.y = -angle - Math.PI / 2;
    web.castShadow = true;
    trackGroup.add(web);
  }

  // Diagonal web members - flat plates aligned with gantry
  for (let i = 0; i < webCount; i++) {
    const t1 = (i / webCount - 0.5) * gantryWidth;
    const t2 = ((i + 1) / webCount - 0.5) * gantryWidth;
    const midT = (t1 + t2) / 2;
    const diagLen = Math.sqrt(Math.pow(gantryWidth / webCount, 2) + 0.8 * 0.8);
    
    const diagGeo = new THREE.BoxGeometry(0.1, diagLen, 0.02);
    const diag = new THREE.Mesh(diagGeo, steelMat);
    const dx = fwdX - Math.sin(angle) * midT;
    const dz = fwdZ + Math.cos(angle) * midT;
    diag.position.set(dx, startY + gantryHeight - 0.1, dz);
    diag.rotation.y = -angle - Math.PI / 2;
    diag.rotation.z = Math.atan2(gantryWidth / webCount, 0.8);
    diag.castShadow = true;
    trackGroup.add(diag);
  }

  // GFC logo panel (centered)
  const logoGeo = new THREE.PlaneGeometry(3, 0.8);
  const logoCanvas = document.createElement('canvas');
  logoCanvas.width = 512;
  logoCanvas.height = 128;
  const logoCtx = logoCanvas.getContext('2d');
  logoCtx.fillStyle = '#ffffff';
  logoCtx.fillRect(0, 0, 512, 128);
  logoCtx.fillStyle = '#000000';
  logoCtx.font = 'bold 72px Arial';
  logoCtx.textAlign = 'center';
  logoCtx.textBaseline = 'middle';
  logoCtx.fillText('GFC', 256, 64);
  const logoTex = new THREE.CanvasTexture(logoCanvas);
  const logoMat = new THREE.MeshBasicMaterial({ map: logoTex, side: THREE.DoubleSide });
  const logoPanel = new THREE.Mesh(logoGeo, logoMat);
  logoPanel.position.set(fwdX, startY + gantryHeight + 0.5, fwdZ);
  logoPanel.rotation.y = -angle - Math.PI / 2;
  trackGroup.add(logoPanel);

  // 5 light panels with improved housings
  const startingLights = [];
  const panelSpacing = gantryWidth / 6;
  const panelY = startY + gantryHeight - 1.2;

  for (let p = 0; p < 5; p++) {
    const panelOffset = (p - 2) * panelSpacing;
    const panelX = fwdX - Math.sin(angle) * panelOffset;
    const panelZ = fwdZ + Math.cos(angle) * panelOffset;

    // Panel housing with visor
    const housingGroup = new THREE.Group();
    
    // Main housing box
    const housingGeo = new THREE.BoxGeometry(1.6, 1.0, 0.4);
    const housing = new THREE.Mesh(housingGeo, darkMat);
    housing.position.set(0, 0, 0);
    housing.castShadow = true;
    housingGroup.add(housing);
    
    // Sun visor/hood on top
    const visorGeo = new THREE.BoxGeometry(1.7, 0.08, 0.5);
    const visor = new THREE.Mesh(visorGeo, darkMat);
    visor.position.set(0, 0.54, -0.05);
    visor.rotation.x = -0.2;
    visor.castShadow = true;
    housingGroup.add(visor);
    
    // Side visors
    for (const side of [-1, 1]) {
      const sideVisorGeo = new THREE.BoxGeometry(0.08, 1.08, 0.5);
      const sideVisor = new THREE.Mesh(sideVisorGeo, darkMat);
      sideVisor.position.set(side * 0.84, 0, -0.05);
      sideVisor.rotation.y = side * 0.15;
      sideVisor.castShadow = true;
      housingGroup.add(sideVisor);
    }
    
    housingGroup.position.set(panelX, panelY, panelZ);
    housingGroup.rotation.y = -angle + Math.PI / 2;
    trackGroup.add(housingGroup);

    // 4 LED lights per panel (2x2 grid) with emissive materials
    const panelLights = [];
    const lightGeo = new THREE.SphereGeometry(0.18, 16, 16);

    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        // Off state: dark red, On state: bright red with emissive
        const lightMat = new THREE.MeshStandardMaterial({ 
          color: 0x330000,
          emissive: 0x000000,
          emissiveIntensity: 0,
          roughness: 0.2,
          metalness: 0.1
        });
        const light = new THREE.Mesh(lightGeo, lightMat);

        const lx = (col - 0.5) * 0.48;
        const ly = (row - 0.5) * 0.38;
        const frontOffset = 0.24;

        light.position.set(
          panelX - Math.sin(angle) * lx - Math.cos(angle) * frontOffset,
          panelY + ly,
          panelZ + Math.cos(angle) * lx - Math.sin(angle) * frontOffset
        );
        light.rotation.y = -angle + Math.PI / 2;
        light.castShadow = false;

        trackGroup.add(light);
        panelLights.push(light);
      }
    }

    startingLights.push(panelLights);
  }

  // Add TV camera mounts on each end
  for (const side of [-1, 1]) {
    const camOffset = side * (gantryWidth / 2 - 0.5);
    const camX = fwdX - Math.sin(angle) * camOffset;
    const camZ = fwdZ + Math.cos(angle) * camOffset;
    
    const mountGeo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
    const mount = new THREE.Mesh(mountGeo, darkMat);
    mount.position.set(camX, startY + gantryHeight - 0.8, camZ);
    mount.rotation.y = -angle;
    mount.castShadow = true;
    trackGroup.add(mount);
    
    const camGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.25);
    const camMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a });
    const camera = new THREE.Mesh(camGeo, camMat);
    camera.position.set(camX, startY + gantryHeight - 0.8, camZ);
    camera.rotation.x = Math.PI / 2;
    camera.rotation.z = -angle - side * 0.3;
    camera.castShadow = true;
    trackGroup.add(camera);
  }

  return startingLights;
}

export function addTrackDelimiters(leftPoints, rightPoints, trackGroup, lineOpenings = [], edgeStyle = null) {
  // White line delimiters at the track edges (track limits). Default is a single
  // 25cm white ribbon per side, laid from the track edge inward. A circuit can
  // supply `edgeLineStyle.stripes` (e.g. Miami's white | cyan | white) to render
  // a multi-stripe band; stripes are stacked from the edge toward track center.
  const lineY = 0.02; // Slightly above track surface
  const stripes = (edgeStyle?.stripes?.length)
    ? edgeStyle.stripes.map(s => ({ width: s.width ?? 0.12, color: new THREE.Color(s.color ?? 0xffffff) }))
    : [{ width: 0.25, color: new THREE.Color(0xffffff) }];
  // `outward: true` lays the band from the track edge toward the wall/runoff so
  // it doesn't eat into the racing surface (kerbs then fit against the edge).
  const dirSign = edgeStyle?.outward ? -1 : 1;
  // How far the innermost stripe reaches back onto the track to stay flush
  // against the (slightly narrower) sampled asphalt edge.
  const inset = edgeStyle?.inset ?? 0;

  const denseLeftPoints = densifyClosedPolyline(leftPoints.map((p, idx) => ({ ...p, sourceIndex: idx })), 1.5);
  const denseRightPoints = densifyClosedPolyline(rightPoints.map((p, idx) => ({ ...p, sourceIndex: idx })), 1.5);

  const isOpenAtIndex = (side, idx) => lineOpenings.some(opening => {
    if (opening.side !== side) return false;
    if (opening.startIdx <= opening.endIdx) {
      return idx >= opening.startIdx && idx <= opening.endIdx;
    }
    return idx >= opening.startIdx || idx <= opening.endIdx;
  });

  const makeMaterial = (color) => new THREE.MeshLambertMaterial({
    color,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  // Build every stripe for one edge. sideSign flips the inward normal; sideId
  // (1 = left, -1 = right) selects the matching line openings.
  const buildSide = (densePoints, sideSign, sideId) => {
    const n = densePoints.length;
    // Precompute each point's position + inward normal once, shared by stripes.
    const pts = [];
    for (let i = 0; i < n; i++) {
      const p = densePoints[i];
      const next = densePoints[(i + 1) % n];
      const prev = densePoints[(i - 1 + n) % n];
      const dx1 = p.x - prev.x;
      const dz1 = p.z - prev.z;
      const len1 = Math.sqrt(dx1 * dx1 + dz1 * dz1) || 1;
      const dx2 = next.x - p.x;
      const dz2 = next.z - p.z;
      const len2 = Math.sqrt(dx2 * dx2 + dz2 * dz2) || 1;
      const avgDx = dx1 / len1 + dx2 / len2;
      const avgDz = dz1 / len1 + dz2 / len2;
      const avgLen = Math.sqrt(avgDx * avgDx + avgDz * avgDz) || 1;
      pts.push({
        x: p.x,
        z: p.z,
        y: (p.y || 0) + lineY,
        nx: sideSign * dirSign * (avgDz / avgLen),
        nz: sideSign * dirSign * (-avgDx / avgLen),
      });
    }

    let offset = 0;
    let firstStripe = true;
    for (const stripe of stripes) {
      // Extend the innermost stripe back toward the track by `inset` so it stays
      // flush against the asphalt edge (which is sampled slightly narrower than
      // trackWidth/2) without pushing the other stripes onto the racing surface.
      const o0 = firstStripe ? offset - inset : offset;
      const o1 = offset + stripe.width;
      firstStripe = false;
      const vertices = [];
      const uvs = [];
      const indices = [];
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        vertices.push(p.x + p.nx * o0, p.z + p.nz * o0, p.y);
        uvs.push(0, i / n);
        vertices.push(p.x + p.nx * o1, p.z + p.nz * o1, p.y);
        uvs.push(1, i / n);
      }
      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        const sourceIndex = densePoints[i].sourceIndex ?? i;
        const nextSourceIndex = densePoints[next].sourceIndex ?? next;
        if (isOpenAtIndex(sideId, sourceIndex) || isOpenAtIndex(sideId, nextSourceIndex)) continue;
        const i2 = i * 2;
        const n2 = next * 2;
        indices.push(i2, n2, i2 + 1);
        indices.push(i2 + 1, n2, n2 + 1);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      geo.rotateX(-Math.PI / 2);

      const mesh = new THREE.Mesh(geo, makeMaterial(stripe.color));
      mesh.receiveShadow = true;
      mesh.renderOrder = 4; // Render after kerbs (3)
      trackGroup.add(mesh);

      offset = o1;
    }
  };

  buildSide(denseLeftPoints, 1, 1);
  buildSide(denseRightPoints, -1, -1);
}
