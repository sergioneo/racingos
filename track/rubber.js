/**
 * track/rubber.js — tyre-rubber / marbles / streak rendering (canvas textures + meshes)
 + the RUBBER_LINE tuning constants, extracted verbatim from track/mesh.js. Browser render
 * only (createTrackMesh path; not built in the headless buildTrackLayout path).
 */

import * as THREE from 'three';
import { SURFACE_LAYERS } from '../layers.js';

export const RUBBER_LINE = {
  MIN_WIDTH_METERS: 2.7,
  MAX_WIDTH_METERS: 8.5,
  EDGE_SOFTNESS_METERS: 1.2,
  STRAIGHT_OPACITY: 0.08,
  CORNER_OPACITY: 0.52,
  CURVATURE_START: 0.006,
  CURVATURE_FULL: 0.062,
  INSIDE_OFFSET_METERS: 0.55,
  LAYER_OFFSET: 0.002,
};

export function createRubberProfile(points, curvature, signedCurvatures = null, meta = null) {
  const rawCurveSignal = points.map((point, index) => Math.max(0, Math.min(1,
    (Math.abs(curvature[index]) - RUBBER_LINE.CURVATURE_START)
    / (RUBBER_LINE.CURVATURE_FULL - RUBBER_LINE.CURVATURE_START)
  )));

  return points.map((point, index) => {
    const prev = points[(index - 1 + points.length) % points.length];
    const next = points[(index + 1) % points.length];
    const incomingX = point.x - prev.x;
    const incomingZ = point.z - prev.z;
    const outgoingX = next.x - point.x;
    const outgoingZ = next.z - point.z;
    const crossProductSign = Math.sign(incomingX * outgoingZ - incomingZ * outgoingX);

    // Prefer signed curvature from optimized line; fall back to cross-product sign
    const turnSide = signedCurvatures
      ? Math.sign(signedCurvatures[index])
      : crossProductSign;

    const curveSignal = rawCurveSignal[index];
    let seasonalSignal = curveSignal;
    let sessionSignal = curveSignal;
    for (let offset = -6; offset <= 6; offset++) {
      const nearbySignal = rawCurveSignal[(index + offset + points.length) % points.length];
      seasonalSignal = Math.max(seasonalSignal, nearbySignal * Math.max(0, 1 - Math.abs(offset) / 8));
      sessionSignal = Math.max(sessionSignal, nearbySignal * Math.max(0, 1 - Math.abs(offset) / 3));
    }

    const cornerPhase = meta?.[index]?.cornerPhase ?? null;
    const cornerType  = meta?.[index]?.cornerType  ?? null;

    // Phase-specific signals — drive exit/entry geometry passes
    const exitSignal  = cornerPhase === 'exit'  ? sessionSignal : sessionSignal * 0.15;
    const entrySignal = cornerPhase === 'entry' ? sessionSignal : sessionSignal * 0.10;

    return {
      curveSignal,
      seasonalSignal,
      sessionSignal,
      exitSignal,
      entrySignal,
      turnSide,
      cornerType,
      insideOffset: turnSide * curveSignal * RUBBER_LINE.INSIDE_OFFSET_METERS,
      opacity: RUBBER_LINE.STRAIGHT_OPACITY
        + sessionSignal * (RUBBER_LINE.CORNER_OPACITY - RUBBER_LINE.STRAIGHT_OPACITY),
      width: RUBBER_LINE.MIN_WIDTH_METERS
        + sessionSignal * (RUBBER_LINE.MAX_WIDTH_METERS - RUBBER_LINE.MIN_WIDTH_METERS),
    };
  });
}

export function createRubberLineAlphaTexture(profile, layer) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 2048;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width, canvas.height);

  for (let y = 0; y < canvas.height; y++) {
    const longitudinal = y / canvas.height;
    const sample = profile[Math.min(profile.length - 1, Math.floor(longitudinal * profile.length))];
    const opacity = layer === 'undercoat'
      ? 0.05 + Math.pow(sample.seasonalSignal, 0.7) * 0.08
      : layer === 'seasonal'
        ? Math.pow(Math.max(0, sample.seasonalSignal), 0.65) * 0.42
        : layer === 'exit'
          ? Math.pow(Math.max(0, sample.exitSignal ?? sample.sessionSignal), 0.6) * 0.38
          : layer === 'straight'
            ? 0.18 * Math.max(0, 1 - sample.curveSignal * 4)
            : layer === 'variation'
              ? Math.pow(Math.max(0, sample.sessionSignal), 0.4) * 0.55 + 0.03
              : layer === 'flood'
                ? 0.05 + Math.pow(Math.max(0, sample.seasonalSignal), 0.5) * 0.28
                : layer === 'racingline'
                  ? Math.pow(Math.max(0, sample.sessionSignal), 0.45) * 0.52
                  : Math.pow(Math.max(0, sample.sessionSignal), 0.6) * 0.42;
    const flow =
      0.78 +
      0.14 * Math.sin(longitudinal * Math.PI * 18) +
      0.08 * Math.sin(longitudinal * Math.PI * 47);

    for (let x = 0; x < canvas.width; x++) {
      const across = Math.abs((x / (canvas.width - 1)) * 2 - 1);
      const softEdge = Math.min(0.95, RUBBER_LINE.EDGE_SOFTNESS_METERS / (sample.width / 2));
      const featherStart = Math.max(0.05, 1 - softEdge);
      const feather = across <= featherStart
        ? 1
        : Math.max(0, 1 - (across - featherStart) / Math.max(0.001, 1 - featherStart));
      const grain =
        0.88 +
        0.08 * Math.sin((x * 12.9898 + y * 78.233) * 0.017) +
        0.04 * Math.sin((x * 4.721 + y * 23.117) * 0.061);
      const skipStreaks =
        0.80
        + 0.28 * Math.max(0, Math.sin(x * 0.38 + y * 0.075))
        + 0.18 * Math.max(0, Math.sin(x * 0.71 - y * 0.043 + 1.4));
      const alpha = Math.max(0, Math.min(255, 255 * opacity * feather * flow * grain * skipStreaks));
      const idx = (y * canvas.width + x) * 4;
      image.data[idx] = alpha;
      image.data[idx + 1] = alpha;
      image.data[idx + 2] = alpha;
      image.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

export function createRubberBandGeometry(points, normals, profile, trackLength, cumulativeDistances, {
  widthScale = 1,
  widthAdd = 0,
  insideOffsetScale = 1,
  lateralOffsetAdd = 0,
  lateralWave = 0,
  waveFreq = 0.04,
  wavePhase = 0,
} = {}) {
  const vertices = [];
  const indices = [];
  const uvs = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const normal = normals[i];
    const sample = profile[i];
    const halfWidth = (sample.width * widthScale + widthAdd) / 2;
    const wave = lateralWave > 0 ? lateralWave * Math.sin(i * waveFreq + wavePhase) : 0;
    const lateralOffset = sample.insideOffset * insideOffsetScale + lateralOffsetAdd + wave;
    const centerX = point.x + normal.nx * lateralOffset;
    const centerZ = point.z + normal.nz * lateralOffset;
    const v = cumulativeDistances[i] / trackLength;

    vertices.push(centerX + normal.nx * halfWidth, centerZ + normal.nz * halfWidth, point.y);
    uvs.push(0, v);
    vertices.push(centerX - normal.nx * halfWidth, centerZ - normal.nz * halfWidth, point.y);
    uvs.push(1, v);
  }
  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    indices.push(i * 2, next * 2, i * 2 + 1);
    indices.push(i * 2 + 1, next * 2, next * 2 + 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export function createDebugCornerStripGeometry(points, normals, profile, centerIndex, halfSpan = 24) {
  const vertices = [];
  const indices = [];
  const uvs = [];
  const wrap = idx => (idx + points.length) % points.length;
  const steps = halfSpan * 2;

  for (let step = 0; step <= steps; step++) {
    const idx = wrap(centerIndex - halfSpan + step);
    const point = points[idx];
    const normal = normals[idx];
    const sample = profile[idx];
    const progress = step / steps;
    const width = 10.0; // fixed wide strip — visibility debug only
    const centerX = point.x;
    const centerZ = point.z;
    const halfWidth = width / 2;

    vertices.push(
      centerX + normal.nx * halfWidth,
      centerZ + normal.nz * halfWidth,
      point.y,
      centerX - normal.nx * halfWidth,
      centerZ - normal.nz * halfWidth,
      point.y
    );
    uvs.push(0, progress, 1, progress);

    if (step > 0) {
      const prev = (step - 1) * 2;
      const current = step * 2;
      indices.push(prev, prev + 1, current, current, prev + 1, current + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export function createRubberBandMesh(geometry, profile, layer, height, renderOrder, opacityOverride = null) {
  const defaultOpacity = layer === 'session' ? 0.40
    : layer === 'seasonal' ? 0.30
    : layer === 'variation' ? 0.48
    : layer === 'exit' ? 0.35
    : layer === 'straight' ? 0.38
    : 0.20;
  const material = new THREE.MeshBasicMaterial({
    color: 0x2A1E14,
    alphaMap: createRubberLineAlphaTexture(profile, layer),
    transparent: true,
    opacity: opacityOverride ?? defaultOpacity,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = height;
  mesh.renderOrder = renderOrder;
  mesh.userData.renderSurface = {
    kind: `track_rubber_${layer}`,
    source: 'track/mesh.js:createRubberBandMesh',
  };
  return mesh;
}

export function createMarbleDebrisTexture(profile) {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 2048;
  const ctx = canvas.getContext('2d');
  let seed = 0x4d415242;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (let y = 0; y < canvas.height; y += 4) {
    const sample = profile[Math.min(profile.length - 1, Math.floor((y / canvas.height) * profile.length))];
    const density = 0.08 + sample.seasonalSignal * 0.36;
    for (let x = 4; x < canvas.width - 4; x += 4) {
      if (random() > density) continue;
      const radius = 0.45 + random() * 1.15;
      ctx.globalAlpha = 0.22 + random() * 0.3;
      ctx.fillStyle = random() > 0.36 ? '#8b8377' : '#3c3b38';
      ctx.beginPath();
      ctx.arc(x + (random() - 0.5) * 2.6, y + (random() - 0.5) * 2.6, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createMarbleDebrisMesh(geometry, profile, renderOrder) {
  const material = new THREE.MeshBasicMaterial({
    map: createMarbleDebrisTexture(profile),
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = SURFACE_LAYERS.TRACK_ASPHALT + 0.0015;
  mesh.renderOrder = renderOrder;
  mesh.userData.renderSurface = {
    kind: 'track_rubber_marbles',
    source: 'track/mesh.js:createMarbleDebrisMesh',
  };
  return mesh;
}

export function createTireMarkAlphaTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width, canvas.height);

  for (let y = 0; y < canvas.height; y++) {
    const along = y / (canvas.height - 1);
    const tailFade = along < 0.68 ? 1 : Math.max(0, 1 - (along - 0.68) / 0.32);
    for (let x = 0; x < canvas.width; x++) {
      const across = Math.abs((x / (canvas.width - 1)) * 2 - 1);
      const edgeFade = across < 0.78 ? 1 : Math.max(0, 1 - (across - 0.78) / 0.22);
      const irregularity =
        0.86
        + 0.1 * Math.sin(x * 0.74 + y * 0.19)
        + 0.07 * Math.sin(x * 1.31 - y * 0.08);
      const alpha = Math.max(0, Math.min(255, 255 * tailFade * edgeFade * irregularity));
      const index = (y * canvas.width + x) * 4;
      image.data[index] = alpha;
      image.data[index + 1] = alpha;
      image.data[index + 2] = alpha;
      image.data[index + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createRubberStreakMesh(points, normals, profile) {
  const vertices = [];
  const indices = [];
  const uvs = [];
  let seed = 0x52554242;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  const samplePath = (startIdx, distance) => {
    let idx = startIdx;
    let remaining = distance;
    while (remaining > 0) {
      const nextIdx = (idx + 1) % points.length;
      const segmentLength = Math.hypot(points[nextIdx].x - points[idx].x, points[nextIdx].z - points[idx].z);
      if (remaining <= segmentLength || segmentLength < 0.001) {
        const t = segmentLength < 0.001 ? 0 : remaining / segmentLength;
        const nx = normals[idx].nx + (normals[nextIdx].nx - normals[idx].nx) * t;
        const nz = normals[idx].nz + (normals[nextIdx].nz - normals[idx].nz) * t;
        const normalLength = Math.hypot(nx, nz) || 1;
        return {
          point: {
            x: points[idx].x + (points[nextIdx].x - points[idx].x) * t,
            z: points[idx].z + (points[nextIdx].z - points[idx].z) * t,
            y: (points[idx].y || 0) + ((points[nextIdx].y || 0) - (points[idx].y || 0)) * t,
          },
          normal: { nx: nx / normalLength, nz: nz / normalLength },
          insideOffset: profile[idx].insideOffset + (profile[nextIdx].insideOffset - profile[idx].insideOffset) * t,
        };
      }
      remaining -= segmentLength;
      idx = nextIdx;
    }
    return { point: points[startIdx], normal: normals[startIdx], insideOffset: profile[startIdx].insideOffset };
  };

  const addStrip = (startIdx, length, lateralOffset, width, phase, endLateralOffset = lateralOffset) => {
    const sampleCount = Math.max(2, Math.ceil(length / 0.9));
    const stripStart = vertices.length / 3;
    const halfWidth = width / 2;
    for (let step = 0; step <= sampleCount; step++) {
      const progress = step / sampleCount;
      const { point, normal, insideOffset } = samplePath(startIdx, progress * length);
      const wander = Math.sin(progress * Math.PI * 2.4 + phase) * 0.08
        + Math.sin(progress * Math.PI * 5.2 + phase * 0.63) * 0.025;
      const baseLateral = lateralOffset + (endLateralOffset - lateralOffset) * progress;
      const offset = baseLateral + insideOffset + wander;
      const centerX = point.x + normal.nx * offset;
      const centerZ = point.z + normal.nz * offset;

      vertices.push(
        centerX + normal.nx * halfWidth,
        centerZ + normal.nz * halfWidth,
        point.y,
        centerX - normal.nx * halfWidth,
        centerZ - normal.nz * halfWidth,
        point.y
      );
      uvs.push(0, progress, 1, progress);
      if (step > 0) {
        const prev = stripStart + (step - 1) * 2;
        const current = stripStart + step * 2;
        indices.push(prev, prev + 1, current, current, prev + 1, current + 1);
      }
    }
  };

  const peaks = profile
    .map((sample, index) => ({ index, signal: sample.curveSignal }))
    .filter(({ index, signal }) =>
      signal > 0.28
      && signal >= profile[(index - 1 + profile.length) % profile.length].curveSignal
      && signal >= profile[(index + 1) % profile.length].curveSignal
    )
    .sort((a, b) => b.signal - a.signal);
  const incidents = [];
  for (const candidate of peaks) {
    const separated = incidents.every(({ index }) => {
      const distance = Math.abs(index - candidate.index);
      return Math.min(distance, profile.length - distance) > 10;
    });
    if (separated) incidents.push(candidate);
    if (incidents.length >= 22) break;
  }

  for (const { index, signal } of incidents) {
    // Corner-type multiplier for braking length
    const ctype = profile[index]?.cornerType;
    const typeScale = ctype === 'hairpin' ? 1.4
      : ctype === 'chicane' ? 0.7
      : ctype === 'sweeper' ? 0.5
      : 1.0;

    const brakingIdx = (index - 3 + points.length) % points.length;
    const brakingLength = (5 + random() * (4 + signal * 4)) * typeScale;
    const phase = random() * Math.PI * 2;
    const axleOffset = (random() - 0.5) * 0.46;
    const rearHalfTrack = 0.8;
    addStrip(brakingIdx, brakingLength, axleOffset - rearHalfTrack, 0.36, phase);
    addStrip(brakingIdx, brakingLength, axleOffset + rearHalfTrack, 0.36, phase + 0.35);

    const frontHalfTrack = 0.76;
    addStrip(brakingIdx, brakingLength * 0.82, axleOffset - frontHalfTrack, 0.29, phase + 0.7);
    addStrip(brakingIdx, brakingLength * 0.82, axleOffset + frontHalfTrack, 0.29, phase + 1.05);

    const exitIdx = (index + 2 + points.length) % points.length;
    const exitLength = 3.5 + random() * 4.5;
    const exitOffset = axleOffset + (random() - 0.5) * 0.34;
    addStrip(exitIdx, exitLength, exitOffset - rearHalfTrack, 0.42, phase + 1.6);
    addStrip(exitIdx, exitLength, exitOffset + rearHalfTrack, 0.42, phase + 1.95);

    // Entry braking marks: front-axle lockup streaks starting well before the apex
    if (ctype !== 'sweeper') {
      const entryOffset = 7 + Math.floor(random() * 4);
      const entryIdx = (index - entryOffset + points.length) % points.length;
      const entryLength = (8 + random() * (6 + signal * 5)) * typeScale;
      const entryLateral = (random() - 0.5) * 0.30;
      addStrip(entryIdx, entryLength, entryLateral - frontHalfTrack, 0.27, phase + 2.1);
      addStrip(entryIdx, entryLength, entryLateral + frontHalfTrack, 0.27, phase + 2.45);
    }

    // B-line streaks: tire marks at the outer variation-band positions
    const bSide = random() > 0.5 ? 1 : -1;
    const bLateral = bSide * (3.2 + random() * 1.4);
    const bLineIdx = (index - 1 + points.length) % points.length;
    const bLineLength = (6 + random() * 8) * typeScale;
    addStrip(bLineIdx, bLineLength, bLateral - rearHalfTrack, 0.30, phase + 4.2);
    addStrip(bLineIdx, bLineLength, bLateral + rearHalfTrack, 0.30, phase + 4.5);

    // Crossing mark: drifts laterally across the track, crossing multiple bands
    {
      const crossDir = random() > 0.5 ? 1 : -1;
      const crossStart = crossDir * (4.5 + random() * 2.0);
      const crossEnd = -crossDir * (3.0 + random() * 2.5);
      const crossLength = 18 + random() * 16;
      const crossIdx = (brakingIdx - 3 + points.length) % points.length;
      addStrip(crossIdx, crossLength, crossStart, 0.40, phase + 5.1, crossEnd);
      // Second wider crossing sweep
      addStrip((crossIdx + 2) % points.length, crossLength * 0.85, crossEnd * 0.7, 0.55, phase + 5.8, crossStart * 0.6);
    }

    // Wide arc sweeps: broad rubber smears spanning the whole corner
    const sweepIdx = (index - 4 + points.length) % points.length;
    const sweepLength = 30 + random() * 22;
    const sweepLateral = (random() - 0.5) * 3.0;
    addStrip(sweepIdx, sweepLength, sweepLateral, 2.0 + random() * 1.2, phase + 6.3);
    if (signal > 0.45) {
      addStrip((sweepIdx + 3) % points.length, sweepLength * 0.75, sweepLateral + (random() - 0.5) * 4.0, 1.6 + random() * 1.0, phase + 7.1);
    }
  }

  // Scatter pass: extra marks at medium-signal corners between major incidents
  for (let i = 0; i < points.length; i += Math.floor(18 + random() * 22)) {
    const sample = profile[i];
    if (sample.curveSignal < 0.18) continue;
    const nearUsed = incidents.some(({ index }) => {
      const dist = Math.abs(index - i);
      return Math.min(dist, points.length - dist) < 14;
    });
    if (nearUsed) continue;
    const lat = (random() * 10 - 5);
    const len = 5 + random() * 8;
    addStrip(i, len, lat, 0.26, random() * Math.PI * 2);
    if (random() > 0.5) {
      addStrip(i, len * 0.7, lat + (random() > 0.5 ? 1.6 : -1.6), 0.22, random() * Math.PI * 2);
    }
  }

  if (vertices.length === 0) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.rotateX(-Math.PI / 2);

  const material = new THREE.MeshBasicMaterial({
    color: 0x181210,
    alphaMap: createTireMarkAlphaTexture(),
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = SURFACE_LAYERS.TRACK_ASPHALT + RUBBER_LINE.LAYER_OFFSET + 0.001;
  mesh.renderOrder = 2.3;
  mesh.userData.renderSurface = {
    kind: 'track_rubber_streaks',
    source: 'track/mesh.js:createRubberStreakMesh',
  };
  return mesh;
}
