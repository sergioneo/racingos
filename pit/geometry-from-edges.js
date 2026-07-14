// Pit-lane geometry built directly from surveyed boundary polylines
// (pitGeometry: "edges") instead of a reference line + width profile.
//
// Inputs (track-local coords from circuit-loader, written by
// tools/import-pit-kml.mjs):
//   innerEdgePoints     - track-side paved edge / white line, entry tip -> exit tip
//   fastLaneOuterPoints - fast-lane outer boundary (the fast/slow divider)
//   garageFrontPoints   - garage building frontage line (working-lane outer limit)
//   trackEdgePoints     - surveyed main-track edge on the pit side (apron pairing)
//   distanceAnchorPoints- named points projected onto the built centerline to
//                         produce zone distances (entryEndDistance, ...)
//
// The lane surface is the ruled surface between inner and outer edges; the
// outer edge follows the fast-lane boundary on entry/exit roads and opens to
// the garage frontage through the garage section. No width function, no taper
// knobs: tapers exist because the surveyed edges converge.

function nearestPointOnPolyline(point, polyline) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lenSq));
    const x = a.x + dx * t;
    const z = a.z + dz * t;
    const d = Math.hypot(point.x - x, point.z - z);
    if (d < bestD) {
      bestD = d;
      best = { x, z, y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t, distance: d };
    }
  }
  return best;
}

function rayPolylineIntersection(origin, dir, polyline, maxDistance) {
  let best = null;
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const denom = dir.x * ez - dir.z * ex;
    if (Math.abs(denom) < 1e-9) continue;
    const dx = a.x - origin.x;
    const dz = a.z - origin.z;
    const t = (dx * ez - dz * ex) / denom;
    const u = (dx * dir.z - dz * dir.x) / denom;
    if (t <= 0 || t > maxDistance || u < 0 || u > 1) continue;
    if (!best || t < best.t) {
      best = {
        t,
        x: origin.x + dir.x * t,
        z: origin.z + dir.z * t,
        y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * u,
      };
    }
  }
  return best;
}

function projectDistanceAlong(point, polyline, cumulative) {
  let best = { distance: Infinity, along: 0 };
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i];
    const b = polyline[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lenSq));
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const d = Math.hypot(point.x - px, point.z - pz);
    if (d < best.distance) {
      best = { distance: d, along: cumulative[i] + Math.sqrt(lenSq) * t };
    }
  }
  return best.along;
}

const smoothstep = t => t * t * (3 - 2 * t);

function extendOpenPolylineEndpoints(points, beforeDistance = 0, afterDistance = 0) {
  if (!Array.isArray(points) || points.length < 2) return points;
  const extended = points.map(p => ({ ...p }));
  const extendEnd = (idx, neighborIdx, distance) => {
    if (!Number.isFinite(distance) || distance <= 0) return;
    const p = extended[idx];
    const n = extended[neighborIdx];
    const dx = p.x - n.x;
    const dz = p.z - n.z;
    const len = Math.hypot(dx, dz) || 1;
    p.x += (dx / len) * distance;
    p.z += (dz / len) * distance;
  };
  extendEnd(0, 1, beforeDistance);
  extendEnd(extended.length - 1, extended.length - 2, afterDistance);
  return extended;
}

export function _buildFromEdges(data) {
  const toWorld = pts => pts.map(p => ({ x: p.x, z: -p.z, y: p.y || 0 }));
  const innerRaw = toWorld(data.innerEdgePoints);
  const sepRaw = toWorld(data.fastLaneOuterPoints);
  const garageLineRaw = Array.isArray(data.garageFrontPoints) && data.garageFrontPoints.length >= 2
    ? toWorld(data.garageFrontPoints)
    : null;
  const garageLine = garageLineRaw
    ? extendOpenPolylineEndpoints(
      garageLineRaw,
      data.garageFrontEntryExtension ?? 0,
      data.garageFrontExitExtension ?? 0
    )
    : null;
  this.trackEdgeRefPoints = Array.isArray(data.trackEdgePoints) && data.trackEdgePoints.length >= 2
    ? toWorld(data.trackEdgePoints)
    : null;
  this.authoredEntryOuterBarrierPoints = Array.isArray(data.entryOuterBarrierPoints) && data.entryOuterBarrierPoints.length >= 2
    ? toWorld(data.entryOuterBarrierPoints)
    : null;
  this.authoredExitOuterBarrierPoints = Array.isArray(data.exitOuterBarrierPoints) && data.exitOuterBarrierPoints.length >= 2
    ? toWorld(data.exitOuterBarrierPoints)
    : null;

  const spacing = data.resampleSpacing || 3;
  const smoothIterations = data.smoothIterations || 0;
  let inner = this._resampleOpenPolyline(innerRaw, spacing);
  for (let i = 0; i < smoothIterations; i++) inner = this._smoothOpenPolyline(inner);
  let sepSource = sepRaw;
  for (let i = 0; i < smoothIterations; i++) sepSource = this._smoothOpenPolyline(sepSource);

  // Pair the separator laterally: cast each inner station's normal at the
  // separator polyline. Arc-length pairing slides longitudinally when the two
  // traces have different shapes, which skews every cross-section.
  const innerNormals = this._calculateNormals(inner);
  const midIdx = Math.floor(inner.length / 2);
  const midNearest = nearestPointOnPolyline(inner[midIdx], sepSource);
  const normalSign = ((midNearest.x - inner[midIdx].x) * innerNormals[midIdx].nx +
    (midNearest.z - inner[midIdx].z) * innerNormals[midIdx].nz) >= 0 ? 1 : -1;
  const crossDirAt = (i) => ({
    x: innerNormals[i].nx * normalSign,
    z: innerNormals[i].nz * normalSign,
  });
  const sep = inner.map((p, i) => {
    const hit = rayPolylineIntersection(p, crossDirAt(i), sepSource, 30);
    if (hit) return { x: hit.x, z: hit.z, y: hit.y };
    const nearest = nearestPointOnPolyline(p, sepSource);
    return { x: nearest.x, z: nearest.z, y: nearest.y };
  });

  // Elevation: surveyed traces carry no usable altitude (KML clamps to ground,
  // and pins may sit on wall tops). Base every station on the nearest main
  // track elevation, then let the terrain sampler override where terrain
  // patches exist.
  const sampleY = (p) => {
    const trackNearest = this._getNearestTrackCenterPoint(p);
    const base = trackNearest ? trackNearest.y : (p.y || 0);
    if (this.terrainSampler) {
      const sampled = this.terrainSampler(p.x, p.z, base);
      if (Number.isFinite(sampled)) return sampled;
    }
    return base;
  };
  for (const p of inner) p.y = sampleY(p);
  for (const p of sep) p.y = sampleY(p);
  if (this.trackEdgeRefPoints) {
    for (const p of this.trackEdgeRefPoints) p.y = sampleY(p);
  }
  if (this.authoredEntryOuterBarrierPoints) {
    for (const p of this.authoredEntryOuterBarrierPoints) p.y = sampleY(p);
  }
  if (this.authoredExitOuterBarrierPoints) {
    for (const p of this.authoredExitOuterBarrierPoints) p.y = sampleY(p);
  }
  if (this.authoredPitWallPoints) {
    for (const p of this.authoredPitWallPoints) p.y = sampleY(p);
  }

  // Provisional arc length along the inner edge, used to scope the garage span
  // while the outer edge is being built.
  const innerCum = [0];
  for (let i = 1; i < inner.length; i++) {
    innerCum.push(innerCum[i - 1] + Math.hypot(inner[i].x - inner[i - 1].x, inner[i].z - inner[i - 1].z));
  }

  let garageStartAlongInner = null;
  let garageEndAlongInner = null;
  if (garageLine) {
    const a = projectDistanceAlong(garageLine[0], inner, innerCum);
    const b = projectDistanceAlong(garageLine[garageLine.length - 1], inner, innerCum);
    garageStartAlongInner = Math.min(a, b);
    garageEndAlongInner = Math.max(a, b);
  }

  // Outer edge: fast-lane boundary on entry/exit roads, garage frontage through
  // the garage span, blended over a short transition at each end.
  const garageBlend = data.garageOpenTransitionDistance || 10;
  const maxWorkingDepth = 45;
  const outer = [];
  for (let i = 0; i < inner.length; i++) {
    const sepDist = Math.hypot(sep[i].x - inner[i].x, sep[i].z - inner[i].z) || 1;
    const dir = crossDirAt(i);

    let factor = 0;
    if (garageLine && garageStartAlongInner !== null) {
      const d = innerCum[i];
      if (d >= garageStartAlongInner && d <= garageEndAlongInner) {
        factor = 1;
      } else if (d > garageStartAlongInner - garageBlend && d < garageStartAlongInner) {
        factor = smoothstep((d - (garageStartAlongInner - garageBlend)) / garageBlend);
      } else if (d > garageEndAlongInner && d < garageEndAlongInner + garageBlend) {
        factor = smoothstep(((garageEndAlongInner + garageBlend) - d) / garageBlend);
      }
    }

    let outerPt = { x: sep[i].x, z: sep[i].z, y: sep[i].y };
    if (factor > 0) {
      const hit = rayPolylineIntersection(inner[i], dir, garageLine, maxWorkingDepth);
      if (hit && hit.t > sepDist) {
        outerPt = {
          x: sep[i].x + (hit.x - sep[i].x) * factor,
          z: sep[i].z + (hit.z - sep[i].z) * factor,
          y: sep[i].y,
        };
      }
    }
    outer.push(outerPt);
  }

  this.centerline = inner.map((p, i) => ({
    x: (p.x + outer[i].x) * 0.5,
    z: (p.z + outer[i].z) * 0.5,
    y: (p.y + (outer[i].y || 0)) * 0.5,
  }));
  this._recomputeCenterlineMetrics();

  if (this.side === 'right') {
    this.leftPoints = inner;
    this.rightPoints = outer;
  } else {
    this.leftPoints = outer;
    this.rightPoints = inner;
  }
  this.separatorPoints = sep;
  this.stationWidths = inner.map((p, i) => Math.hypot(outer[i].x - p.x, outer[i].z - p.z));
  this._assignInnerOuterEdges(this.trackPoints);

  // Geometry-wide width figures for zone slop and legacy consumers.
  const maxWidth = Math.max(...this.stationWidths);
  this.width = maxWidth;
  this.halfWidth = maxWidth / 2;

  const project = (pt) => this._getNearestCenterlineSample(pt.x, pt.z).distanceAlong;

  if (garageLine) {
    const a = project(garageLine[0]);
    const b = project(garageLine[garageLine.length - 1]);
    this.garageStartDistance = Math.min(a, b);
    this.garageEndDistance = Math.max(a, b);
  }

  if (this.authoredPitWallPoints && this.authoredPitWallPoints.length >= 2) {
    const a = project(this.authoredPitWallPoints[0]);
    const b = project(this.authoredPitWallPoints[this.authoredPitWallPoints.length - 1]);
    this.wallStartDistance = Math.min(a, b);
    this.wallEndDistance = Math.max(a, b);
  }

  if (data.distanceAnchorPoints) {
    for (const [key, point] of Object.entries(data.distanceAnchorPoints)) {
      if (!point || !Number.isFinite(point.x)) continue;
      this[key] = project({ x: point.x, z: -point.z });
    }
  }

  console.log('Pit lane (edges mode):', {
    stations: this.centerline.length,
    totalLength: Number(this.totalLength.toFixed(1)),
    widthRange: [
      Number(Math.min(...this.stationWidths).toFixed(2)),
      Number(maxWidth.toFixed(2)),
    ],
    garage: [
      Number((this.garageStartDistance ?? -1).toFixed(1)),
      Number((this.garageEndDistance ?? -1).toFixed(1)),
    ],
    wall: [
      Number((this.wallStartDistance ?? -1).toFixed(1)),
      Number((this.wallEndDistance ?? -1).toFixed(1)),
    ],
  });
  return true;
}
