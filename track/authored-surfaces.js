import * as THREE from 'three';
import { SURFACE_LAYERS } from '../layers.js';
import { ASPHALT_MATERIAL, ASPHALT_TEXTURE_SCALE, createAsphaltMaterial } from './asphalt-material.js';

const KNOWN_SURFACES = new Set([
  'asphalt', 'asphalt_runoff', 'service_asphalt',
  'painted_apron', 'anti_cut_paint', 'painted_runoff',
  'flat_kerb', 'sawtooth_kerb', 'sausage_kerb', 'kerb',
  'turf', 'grass', 'gravel', 'deep_gravel',
]);

function normalizeSurface(surface) {
  if (KNOWN_SURFACES.has(surface)) return surface;
  return surface === 'asphalt' ? 'asphalt' : 'painted_apron';
}

function createSurfaceMaterial(surface, style, asphaltStyle) {
  const isAsphalt = surface === 'asphalt' || surface === 'service_asphalt';
  return createAsphaltMaterial({
    color: style.color || (isAsphalt ? (asphaltStyle.color || ASPHALT_MATERIAL.COLOR) : ASPHALT_MATERIAL.COLOR),
    roughness: style.roughness ?? asphaltStyle.roughness,
    metalness: style.metalness ?? asphaltStyle.metalness,
    normalScale: style.normalScale ?? asphaltStyle.normalScale,
    envMapIntensity: style.envMapIntensity ?? asphaltStyle.envMapIntensity,
    useAlbedoMap: false,
    repeatX: 1,
    repeatY: 1,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}

function createSurfaceMesh(surface, asphaltStyle) {
  const vertices = [];
  const uvs = [];
  const indices = [];
  const metersPerRepeat = surface.metersPerRepeat
    || asphaltStyle.metersPerRepeat
    || ASPHALT_TEXTURE_SCALE.METERS_PER_REPEAT;

  const el = surface.edgeLines;
  if (Array.isArray(el) && el.length === 2 && el[0]?.length >= 2 && el[0].length === el[1].length) {
    // Centerline strips (service roads): indexed quad-strip between the paired
    // left/right edge lines. Earcut on the strip's outline ring is NOT safe here —
    // where a road bends around near itself (Silverstone final chicane) the ring
    // self-intersects and earcut fills across the fold with long rogue triangles,
    // so the rendered surface dived far below the local vertices.
    const [L, R] = el;
    // Lateral subdivision (~3.5 m columns): where a road crosses the track
    // OBLIQUELY one cross-section straddles the edge — with only 2 columns the
    // quad ramps from terrain level straight down to the -3 m hide-dip across the
    // full width, cutting through the ground. Extra columns give the per-vertex
    // dip (track.js re-drape) support across the width as well.
    const width = Math.hypot(R[0].x - L[0].x, R[0].z - L[0].z);
    const cols = Math.min(7, Math.max(2, Math.ceil(width / 3.5) + 1));
    for (let i = 0; i < L.length; i++) {
      for (let c = 0; c < cols; c++) {
        const t = c / (cols - 1);
        const x = L[i].x + (R[i].x - L[i].x) * t;
        const z = L[i].z + (R[i].z - L[i].z) * t;
        const yL = L[i].y || L[i].elevation || 0;
        const yR = R[i].y || R[i].elevation || 0;
        vertices.push(x, z, yL + (yR - yL) * t);
        uvs.push(x / metersPerRepeat, -z / metersPerRepeat);
      }
    }
    for (let i = 0; i < L.length - 1; i++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = i * cols + c, b = a + 1, d = a + cols, e = d + 1;
        indices.push(a, b, d, b, e, d);
      }
    }
  } else {
    const contour = surface.points.map(point => new THREE.Vector2(point.x, point.z));
    const triangles = THREE.ShapeUtils.triangulateShape(contour, []);

    surface.points.forEach(point => {
      vertices.push(point.x, point.z, point.y || point.elevation || 0);
      uvs.push(point.x / metersPerRepeat, -point.z / metersPerRepeat);
    });

    triangles.forEach(triangle => {
      indices.push(triangle[0], triangle[1], triangle[2]);
    });
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.rotateX(-Math.PI / 2);

  const normalizedSurface = normalizeSurface(surface.surface);
  const mesh = new THREE.Mesh(
    geometry,
    createSurfaceMaterial(normalizedSurface, surface, asphaltStyle)
  );
  if (normalizedSurface === 'service_asphalt') {
    // Render before the main track (renderOrder 2) with depthWrite:false so the main
    // track always overwrites wherever they overlap — no Y-gap precision needed.
    mesh.material.depthWrite = false;
    mesh.position.y = SURFACE_LAYERS.TRACK_ASPHALT - 0.001;
    mesh.renderOrder = 1.5;
  } else {
    mesh.position.y = surface.overridesTrack
      ? SURFACE_LAYERS.TRACK_ASPHALT + 0.002
      : SURFACE_LAYERS.ASPHALT_RUNOFF + 0.004;
    mesh.renderOrder = surface.overridesTrack ? 2.1 : 1.6;
  }
  mesh.receiveShadow = true;
  mesh.userData.renderSurface = {
    kind: surface.name || normalizedSurface,
    source: 'track/authored-surfaces.js:createAuthoredSurfaceAreas',
  };
  return mesh;
}

function pointToSegmentDistanceSq(px, pz, ax, az, bx, bz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq > 0
    ? Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq))
    : 0;
  const qx = ax + abx * t;
  const qz = az + abz * t;
  const dx = px - qx;
  const dz = pz - qz;
  return dx * dx + dz * dz;
}

function distanceSqToPolyline(point, polyline) {
  if (!Array.isArray(polyline) || polyline.length < 2) return Infinity;
  let best = Infinity;
  const closed = polyline.length > 2;
  const segmentCount = closed ? polyline.length : polyline.length - 1;
  for (let i = 0; i < segmentCount; i++) {
    const a = polyline[i];
    const b = polyline[(i + 1) % polyline.length];
    const d = pointToSegmentDistanceSq(point.x, point.z, a.x, a.z, b.x, b.z);
    if (d < best) best = d;
  }
  return best;
}

function interpolatePoint(a, b, t) {
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    y: (a.y || a.elevation || 0) + ((b.y || b.elevation || 0) - (a.y || a.elevation || 0)) * t,
    elevation: (a.elevation || a.y || 0) + ((b.elevation || b.y || 0) - (a.elevation || a.y || 0)) * t,
  };
}

function splitLineOutsideMainTrack(line, mainTrackCenterline, trackHalfWidth, clearance = 0) {
  if (!Array.isArray(line) || line.length < 2 || !Array.isArray(mainTrackCenterline) || !Number.isFinite(trackHalfWidth)) {
    return [line];
  }

  const threshold = trackHalfWidth + clearance;
  const thresholdSq = threshold * threshold;
  const insideTrack = (point) => distanceSqToPolyline(point, mainTrackCenterline) <= thresholdSq;
  const boundaryPoint = (a, b, aInside) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      const midInside = insideTrack(interpolatePoint(a, b, mid));
      if (midInside === aInside) lo = mid;
      else hi = mid;
    }
    return interpolatePoint(a, b, hi);
  };

  const result = [];
  let current = [];
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i];
    const b = line[i + 1];
    const aInside = insideTrack(a);
    const bInside = insideTrack(b);

    if (!aInside && current.length === 0) current.push(a);

    if (!aInside && !bInside) {
      current.push(b);
    } else if (!aInside && bInside) {
      current.push(boundaryPoint(a, b, false));
      if (current.length >= 2) result.push(current);
      current = [];
    } else if (aInside && !bInside) {
      current = [boundaryPoint(a, b, true), b];
    } else if (current.length >= 2) {
      result.push(current);
      current = [];
    }
  }

  if (current.length >= 2) result.push(current);
  return result;
}

function createSurfaceEdgeLineMesh(surface, options = {}) {
  const mainTrackCenterline = options.mainTrackCenterline || null;
  const trackHalfWidth = options.trackHalfWidth ?? null;
  const lineWidth = options.width ?? surface.lineWidth ?? 0.18;
  const clipClearance = surface.mainTrackLineClearance ?? (lineWidth / 2 + 0.12);
  const edgeLineSets = Array.isArray(surface.edgeLines)
    ? surface.edgeLines
      .filter(line => Array.isArray(line) && line.length >= 2)
      .flatMap(line => splitLineOutsideMainTrack(line, mainTrackCenterline, trackHalfWidth, clipClearance))
      .filter(line => line.length >= 2)
      .map(line => ({ points: line, closed: false }))
    : [];
  const lineSets = edgeLineSets.length > 0
    ? edgeLineSets
    : (surface.type === 'authoredSurfaceCenterline' ? [] : [{ points: surface.points || [], closed: true }]);
  if (lineSets.length === 0) return null;

  const width = lineWidth;
  const halfWidth = width / 2;
  const vertices = [];
  const uvs = [];
  const indices = [];
  let vertexIndex = 0;

  for (const lineSet of lineSets) {
    const points = lineSet.points;
    const segmentCount = lineSet.closed ? points.length : points.length - 1;
    if (segmentCount < 1) continue;
    for (let i = 0; i < segmentCount; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;

      const nx = -dz / len;
      const nz = dx / len;
      const ay = a.y || a.elevation || 0;
      const by = b.y || b.elevation || 0;

      vertices.push(
        a.x + nx * halfWidth, a.z + nz * halfWidth, ay,
        a.x - nx * halfWidth, a.z - nz * halfWidth, ay,
        b.x + nx * halfWidth, b.z + nz * halfWidth, by,
        b.x - nx * halfWidth, b.z - nz * halfWidth, by,
      );
      uvs.push(0, 0, 1, 0, 0, len / 8, 1, len / 8);
      indices.push(
        vertexIndex, vertexIndex + 2, vertexIndex + 1,
        vertexIndex + 1, vertexIndex + 2, vertexIndex + 3,
      );
      vertexIndex += 4;
    }
  }

  if (indices.length === 0) return null;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.rotateX(-Math.PI / 2);

  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(options.color || surface.lineColor || '#ffffff'),
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    })
  );
  mesh.position.y = SURFACE_LAYERS.ROAD_MARKINGS + 0.012;
  mesh.renderOrder = 4.6;
  mesh.userData.renderSurface = {
    kind: `${surface.name || surface.surface || 'service'}_edge_markings`,
    source: 'track/authored-surfaces.js:createSurfaceEdgeLineMesh',
  };
  return mesh;
}

export function createAuthoredSurfaceAreas(surfaces, trackGroup, asphaltStyle = {}, terrainSampler = null, surfaceHeightSampler = null, trackHalfWidth = null) {
  if (!Array.isArray(surfaces) || surfaces.length === 0) return [];

  const sampleTerrainHeight = (x, z, fallback = 0) => {
    if (!terrainSampler) return fallback;
    if (Array.isArray(terrainSampler) && terrainSampler.length > 0) {
      let best = null;
      let bestDistSq = Infinity;
      for (const p of terrainSampler) {
        const dx = p.x - x;
        const dz = p.z - z;
        const distSq = dx * dx + dz * dz;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          best = p;
        }
      }
      return Number.isFinite(best?.y) ? best.y : fallback;
    }
    const sampled = typeof terrainSampler === 'function'
      ? terrainSampler(x, z)
      : terrainSampler.getAt?.(x, z);
    return Number.isFinite(sampled) ? sampled : fallback;
  };

  return surfaces
    .filter(surface => Array.isArray(surface.points) && surface.points.length >= 3)
    .map(surface => {
      const normalizedSurface = normalizeSurface(surface.surface);
      const surfacePoints = surface.points.map(point => {
        const fallbackY = point.y || point.elevation || 0;
        // Service roads must sit on the SAME terrain height the runoff mesh
        // conforms to (the canonical surfaceHeightSampler), not the nearest
        // track-centerline height — on a slope those differ and the road
        // z-fights with / sinks under the gravel draped around it.
        let terrainY = fallbackY;
        if (normalizedSurface === 'service_asphalt') {
          const surveyed = surfaceHeightSampler ? surfaceHeightSampler(point.x, point.z) : null;
          terrainY = Number.isFinite(surveyed) ? surveyed : sampleTerrainHeight(point.x, point.z, fallbackY);
        }
        return {
          ...point,
          y: terrainY,
          elevation: terrainY,
        };
      });
      const surfaceEdgeLines = Array.isArray(surface.edgeLines)
        ? surface.edgeLines.map(line => line.map(point => {
          const fallbackY = point.y || point.elevation || 0;
          let terrainY = fallbackY;
          if (normalizedSurface === 'service_asphalt') {
            const surveyed = surfaceHeightSampler ? surfaceHeightSampler(point.x, point.z) : null;
            terrainY = Number.isFinite(surveyed) ? surveyed : sampleTerrainHeight(point.x, point.z, fallbackY);
          }
          return { ...point, y: terrainY, elevation: terrainY };
        }))
        : null;
      if (typeof document !== 'undefined' && trackGroup?.add) {
        trackGroup.add(createSurfaceMesh({ ...surface, points: surfacePoints, edgeLines: surfaceEdgeLines || surface.edgeLines }, asphaltStyle));
        if (normalizedSurface === 'service_asphalt' && surface.lineMarkings !== false && surface.markings !== false) {
          const lineMesh = createSurfaceEdgeLineMesh({
            ...surface,
            points: surfacePoints,
            edgeLines: surfaceEdgeLines,
            surface: normalizedSurface,
          }, {
            mainTrackCenterline: Array.isArray(terrainSampler) ? terrainSampler : null,
            trackHalfWidth,
          });
          if (lineMesh) trackGroup.add(lineMesh);
        }
      }

      return {
        name: surface.name || null,
        polygon: surfacePoints.map(point => ({ x: point.x, z: -point.z })),
        surface: normalizedSurface,
        grip: surface.grip ?? (normalizedSurface === 'asphalt' ? 1.0 : (normalizedSurface === 'service_asphalt' || normalizedSurface === 'asphalt_runoff' ? 0.95 : 0.9)),
        authored: true,
        overridesTrack: surface.overridesTrack === true,
      };
    });
}
