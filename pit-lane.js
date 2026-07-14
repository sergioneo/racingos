import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as pitMarkerMethods from './pit/markers.js';
import * as pitWidthMethods from './pit/width.js';
import * as pitRenderingMethods from './pit/rendering.js';
import * as pitServiceVisualMethods from './pit/service-visuals.js';
import * as pitEdgesGeometryMethods from './pit/geometry-from-edges.js';
import { SafeBarrier } from './tecpro-barrier.js';

export class PitLane {
  constructor(pitLaneData, trackPoints, trackEdges = null, terrainSampler = null, barrierStyle = null) {
    // Circuit barrier style (tecpro/cap colors, sponsors) so pit barriers match
    // the trackside TecPro walls instead of falling back to SafeBarrier defaults.
    this.barrierStyle = barrierStyle || {};
    this.side = pitLaneData.side || 'right';
    this.referenceLine = pitLaneData.referenceLine || 'center';
    this.widthAnchor = pitLaneData.widthAnchor || 'center';
    this.widthAnchorStartDistance = pitLaneData.widthAnchorStartDistance ?? null;
    this.widthAnchorEndDistance = pitLaneData.widthAnchorEndDistance ?? null;
    this.widthAnchorTransitionDistance = pitLaneData.widthAnchorTransitionDistance || 20;
    this.widthAnchorInnerInset = pitLaneData.widthAnchorInnerInset || 0;
    this.width = pitLaneData.width || 8;
    this.entryWidth = pitLaneData.entryWidth || this.width;
    this.exitWidth = pitLaneData.exitWidth || this.width;
    this.fullWidthStartDistance = pitLaneData.fullWidthStartDistance ?? pitLaneData.wallStartDistance ?? 0;
    this.fullWidthEndDistance = pitLaneData.fullWidthEndDistance ?? pitLaneData.wallEndDistance ?? Infinity;
    this.exitWidthStartDistance = pitLaneData.exitWidthStartDistance ?? this.fullWidthEndDistance;
    this.exitWidthTransitionDistance = pitLaneData.exitWidthTransitionDistance ?? null;
    this.entryWidthHoldUntilDistance = pitLaneData.entryWidthHoldUntilDistance ?? null;
    this.entryWidthTransitionDistance = pitLaneData.entryWidthTransitionDistance || 30;
    this.entrySurfaceShoulder = pitLaneData.entrySurfaceShoulder || 0;
    this.exitSurfaceShoulder = pitLaneData.exitSurfaceShoulder || 0;
    this.halfWidth = this.width / 2;
    this.boxCount = pitLaneData.boxCount || 10;
    this.pitWallResampleSpacing = pitLaneData.pitWallResampleSpacing ?? 3;
    this.pitWallClearanceFromOuter = pitLaneData.pitWallClearanceFromOuter ?? null;
    this.clipPitWallGpsToWallDistance = pitLaneData.clipPitWallGpsToWallDistance || false;
    this.workingLaneStart = pitLaneData.workingLaneStart ?? 0.68;
    this.outerBarrierStartDistance = pitLaneData.outerBarrierStartDistance ?? 0;
    this.outerBarrierEntryOffset = pitLaneData.outerBarrierEntryOffset || 0;
    this.outerBarrierExitOffset = pitLaneData.outerBarrierExitOffset || 0;
    this.outerBarrierEntryOffsetHoldUntilDistance = pitLaneData.outerBarrierEntryOffsetHoldUntilDistance ?? null;
    this.outerBarrierEntryOffsetTransitionDistance = pitLaneData.outerBarrierEntryOffsetTransitionDistance || 30;
    this.outerBarrierEntryExtension = pitLaneData.outerBarrierEntryExtension || 0;
    this.outerBarrierExitExtension = pitLaneData.outerBarrierExitExtension || 0;
    this.outerBarrierEndDistance = pitLaneData.outerBarrierEndDistance ?? null;
    this.outerBarrierMinClearance = pitLaneData.outerBarrierMinClearance || 0;
    this.outerBarrierExitProfile = Array.isArray(pitLaneData.outerBarrierExitProfile)
      ? pitLaneData.outerBarrierExitProfile
        .map(point => ({
          distance: Number(point?.distance),
          offset: Number(point?.offset),
        }))
        .filter(point => Number.isFinite(point.distance) && Number.isFinite(point.offset))
        .sort((a, b) => a.distance - b.distance)
      : null;
    this.pitServiceApronColor = pitLaneData.pitServiceApronColor || null;
    this.pitServiceApronStartDistance = pitLaneData.pitServiceApronStartDistance ?? null;
    this.pitServiceApronEndDistance = pitLaneData.pitServiceApronEndDistance ?? null;
    this.pitServiceApronMaxGap = pitLaneData.pitServiceApronMaxGap ?? Infinity;
    this.pitExitApronColor = pitLaneData.pitExitApronColor || null;
    this.pitExitApronStartDistance = pitLaneData.pitExitApronStartDistance ?? null;
    this.pitExitApronEndDistance = pitLaneData.pitExitApronEndDistance ?? null;
    this.pitExitApronMaxGap = pitLaneData.pitExitApronMaxGap ?? Infinity;
    this.asphaltStyle = pitLaneData.asphaltStyle || {};
    this.trackHalfWidth = pitLaneData.trackHalfWidth || 7;
    this.trackPoints = trackPoints || [];
    this.trackEdges = trackEdges || null;
    this.terrainSampler = terrainSampler || null;
    this.surfaceAreas = [];
    this.entrySharedTrackEdgeEndDistance = pitLaneData.entrySharedTrackEdgeEndDistance ?? null;
    this.entrySharedTrackEdgeTransitionDistance = pitLaneData.entrySharedTrackEdgeTransitionDistance ?? 40;
    this.garageMainStraightAnchorStartDistance = pitLaneData.garageMainStraightAnchorStartDistance ?? null;
    this.garageMainStraightAnchorEndDistance = pitLaneData.garageMainStraightAnchorEndDistance ?? null;
    this.garageTrackSideClearanceFromMainTrack = pitLaneData.garageTrackSideClearanceFromMainTrack ?? null;
    this.garageMainStraightAnchorTransitionDistance = pitLaneData.garageMainStraightAnchorTransitionDistance ?? 25;

    // Pit lane centerline in track-local coords (x, z with z NOT negated)
    this.rawPoints = this._prepareCenterline(
      pitLaneData.points,
      pitLaneData.resampleSpacing || 0,
      pitLaneData.smoothIterations || 0
    );

    this.authoredPitWallPoints = Array.isArray(pitLaneData.pitWallPoints) && pitLaneData.pitWallPoints.length >= 2
      ? this._resampleOpenPolylinePreservingVertices(pitLaneData.pitWallPoints, this.pitWallResampleSpacing).map(p => ({
        x: p.x,
        z: -p.z,
        y: p.y || 0,
        type: 2,
      }))
      : null;

    this.edgesMode = pitLaneData.pitGeometry === 'edges' &&
      Array.isArray(pitLaneData.innerEdgePoints) && pitLaneData.innerEdgePoints.length >= 2 &&
      Array.isArray(pitLaneData.fastLaneOuterPoints) && pitLaneData.fastLaneOuterPoints.length >= 2;

    if (this.edgesMode) {
      // Surveyed-boundary mode: lane lofted between authored inner/outer edges.
      // No width profile, no entry/exit anchoring passes.
      this._buildFromEdges(pitLaneData);
    } else {
      // Convert to world coords (negate z)
      const authoredLine = this.rawPoints.map(p => ({
        x: p.x, z: -p.z, y: p.y || 0
      }));

      const anchorInnerEdge = this.referenceLine === 'outer' && this.widthAnchor === 'inner';
      const fastLaneCenterReference = this.referenceLine === 'fastLaneCenter' || this.referenceLine === 'fastLane';
      let centeredReferenceCenterline = null;
      this.centerline = this.referenceLine === 'inner' || this.referenceLine === 'outer'
        ? (anchorInnerEdge
          ? (() => {
            centeredReferenceCenterline = this._centerlineFromInnerReference(authoredLine, trackPoints, this.referenceLine);
            return this._centerlineFromInnerReference(authoredLine, trackPoints, this.referenceLine, this.width);
          })()
          : this._centerlineFromInnerReference(authoredLine, trackPoints, this.referenceLine))
        : authoredLine;

      // Compute normals and cumulative distances
      this._recomputeCenterlineMetrics();

      // Compute edge points after distance is known, so the lane can taper at
      // entry/exit instead of opening at full pit-box width immediately.
      if (anchorInnerEdge) {
        this._buildInnerAnchoredEdges(trackPoints, centeredReferenceCenterline);
      } else if (fastLaneCenterReference) {
        this._buildFastLaneCenteredEdges(trackPoints);
      } else {
        this._buildCenteredEdges();
      }
      this._assignInnerOuterEdges(trackPoints);
      this._anchorEntryToSharedTrackEdge();
      this._anchorExitToSharedTrackEdge();
    }

    // Define zones. Prefer authored distances so real pit layouts are not tied
    // to arbitrary percentages of a sparse centerline. In edges mode the
    // builder has already projected surveyed markers/anchors into these fields.
    this.entryEndDistance = pitLaneData.entryEndDistance ?? this.entryEndDistance ?? this.totalLength * 0.3;
    this.exitStartDistance = pitLaneData.exitStartDistance ?? this.exitStartDistance ?? this.totalLength * 0.7;
    this.wallStartDistance = pitLaneData.wallStartDistance ?? this.wallStartDistance ?? this.totalLength * 0.325;
    this.wallEndDistance = pitLaneData.wallEndDistance ?? this.wallEndDistance ?? this.totalLength * 0.675;
    this.garageStartDistance = pitLaneData.garageStartDistance ?? this.garageStartDistance ?? this.wallStartDistance;
    this.garageEndDistance = pitLaneData.garageEndDistance ?? this.garageEndDistance ?? this.wallEndDistance;
    this.entryOuterLineStartDistance = pitLaneData.entryOuterLineStartDistance ?? null;
    this.entryOuterLineEndDistance = pitLaneData.entryOuterLineEndDistance ?? null;
    this.pitServiceApronStartDistance = this.pitServiceApronStartDistance ?? this.wallStartDistance;
    this.pitServiceApronEndDistance = this.pitServiceApronEndDistance ?? this.wallEndDistance;
    this.pitExitApronStartDistance = this.pitExitApronStartDistance ?? this.wallEndDistance;
    this.pitExitApronEndDistance = this.pitExitApronEndDistance ?? this.totalLength;
    // Speed limit enforcement zone. These are the two timing lines real race
    // control uses: drivers may brake freely before pitSpeedStartDistance but
    // must be at or below the limit when crossing it, and must stay under until
    // pitSpeedEndDistance. Defaults match the existing entry/exit zone edges so
    // unmodified tracks behave identically to before.
    this.pitSpeedStartDistance = pitLaneData.pitSpeedStartDistance ?? this.entryEndDistance;
    this.pitSpeedEndDistance = pitLaneData.pitSpeedEndDistance ?? this.exitStartDistance;
    this.entryEndIdx = this._getIndexAtDistance(this.entryEndDistance);
    this.exitStartIdx = this._getIndexAtDistance(this.exitStartDistance);
    this.wallStartIdx = this._getIndexAtDistance(this.wallStartDistance);
    this.wallEndIdx = this._getIndexAtDistance(this.wallEndDistance);
    this.garageStartIdx = this._getIndexAtDistance(this.garageStartDistance);
    this.garageEndIdx = this._getIndexAtDistance(this.garageEndDistance);
    this.outerBarrierStartIdx = this._getIndexAtDistance(this.outerBarrierStartDistance);
    this.pitSpeedStartIdx = this._getIndexAtDistance(this.pitSpeedStartDistance);
    this.pitSpeedEndIdx = this._getIndexAtDistance(this.pitSpeedEndDistance);
    if (this._anchorGarageToMainStraight()) {
      this.entryEndIdx = this._getIndexAtDistance(this.entryEndDistance);
      this.exitStartIdx = this._getIndexAtDistance(this.exitStartDistance);
      this.wallStartIdx = this._getIndexAtDistance(this.wallStartDistance);
      this.wallEndIdx = this._getIndexAtDistance(this.wallEndDistance);
      this.garageStartIdx = this._getIndexAtDistance(this.garageStartDistance);
      this.garageEndIdx = this._getIndexAtDistance(this.garageEndDistance);
      this.outerBarrierStartIdx = this._getIndexAtDistance(this.outerBarrierStartDistance);
      this.pitSpeedStartIdx = this._getIndexAtDistance(this.pitSpeedStartDistance);
      this.pitSpeedEndIdx = this._getIndexAtDistance(this.pitSpeedEndDistance);
    }

    // Pit boxes: evenly spaced in the middle section
    this.pitBoxes = this._generatePitBoxes(this.boxCount);

    // Find connection points on the main track
    this._findTrackConnections(trackPoints);
  }

  _prepareCenterline(points, spacing, smoothIterations) {
    let prepared = points ? points.map(p => ({ ...p })) : [];
    if (spacing > 0) {
      prepared = this._resampleOpenPolyline(prepared, spacing);
    }
    for (let i = 0; i < smoothIterations; i++) {
      prepared = this._smoothOpenPolyline(prepared);
    }
    return prepared;
  }

  _resampleOpenPolyline(points, spacing) {
    if (!points || points.length < 2 || spacing <= 0) return points || [];

    const cumulative = [0];
    for (let i = 1; i < points.length; i++) {
      cumulative.push(cumulative[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z));
    }

    const total = cumulative[cumulative.length - 1];
    if (total <= spacing) return points.slice();

    const result = [];
    const count = Math.max(2, Math.ceil(total / spacing));
    for (let s = 0; s <= count; s++) {
      const dist = Math.min(total, (s / count) * total);
      let i = 1;
      while (i < cumulative.length && cumulative[i] < dist) i++;
      const prevDist = cumulative[i - 1];
      const nextDist = cumulative[i];
      const t = nextDist > prevDist ? (dist - prevDist) / (nextDist - prevDist) : 0;
      const a = points[i - 1];
      const b = points[i];
      result.push({
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t,
      });
    }

    return result;
  }

  _resampleOpenPolylinePreservingVertices(points, spacing) {
    if (!points || points.length < 2 || spacing <= 0) return points ? points.map(p => ({ ...p })) : [];

    const result = [{ ...points[0] }];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const segments = Math.max(1, Math.ceil(len / spacing));
      for (let s = 1; s <= segments; s++) {
        const t = s / segments;
        result.push({
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t,
          y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t,
        });
      }
    }

    return result;
  }

  _smoothOpenPolyline(points) {
    if (!points || points.length < 4) return points || [];
    const smoothed = [points[0]];
    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      const next = points[i + 1];
      smoothed.push({
        x: prev.x * 0.25 + curr.x * 0.5 + next.x * 0.25,
        z: prev.z * 0.25 + curr.z * 0.5 + next.z * 0.25,
        y: (prev.y || 0) * 0.25 + (curr.y || 0) * 0.5 + (next.y || 0) * 0.25,
      });
    }
    smoothed.push(points[points.length - 1]);
    return smoothed;
  }

  _centerlineFromInnerReference(innerLine, trackPoints, referenceLine = 'inner', fixedWidth = null) {
    if (!innerLine || innerLine.length < 2) return innerLine || [];

    const normals = this._calculateNormals(innerLine);
    const cumulative = [0];
    for (let i = 1; i < innerLine.length; i++) {
      cumulative.push(cumulative[i - 1] + Math.hypot(
        innerLine[i].x - innerLine[i - 1].x,
        innerLine[i].z - innerLine[i - 1].z
      ));
    }
    const totalLength = cumulative[cumulative.length - 1] || 1;
    const worldTrack = (trackPoints || []).map(p => ({ x: p.x, z: -p.z }));

    const widthAtDistance = (dist) => {
      if (this.entryWidthHoldUntilDistance !== null) {
        if (dist < this.entryWidthHoldUntilDistance) return this.entryWidth;
        const transitionEnd = this.entryWidthHoldUntilDistance + Math.max(1, this.entryWidthTransitionDistance);
        if (dist < transitionEnd) {
          const t = Math.max(0, Math.min(1, (dist - this.entryWidthHoldUntilDistance) / Math.max(1, this.entryWidthTransitionDistance)));
          const eased = t * t * (3 - 2 * t);
          return this.entryWidth + (this.width - this.entryWidth) * eased;
        }
        if (dist < this.exitWidthStartDistance) return this.width;
      }

      if (dist < this.fullWidthStartDistance) {
        const t = Math.max(0, Math.min(1, dist / Math.max(1, this.fullWidthStartDistance)));
        const eased = t * t * (3 - 2 * t);
        return this.entryWidth + (this.width - this.entryWidth) * eased;
      }

      if (dist > this.exitWidthStartDistance) {
        const transitionDistance = this.exitWidthTransitionDistance ?? (totalLength - this.exitWidthStartDistance);
        const t = Math.max(0, Math.min(1, (dist - this.exitWidthStartDistance) / Math.max(1, transitionDistance)));
        const eased = t * t * (3 - 2 * t);
        return this.width + (this.exitWidth - this.width) * eased;
      }

      return this.width;
    };

    const midIdx = Math.floor(innerLine.length / 2);
    const mid = innerLine[midIdx];
    const midNormal = normals[midIdx];
    const midHalfWidth = (fixedWidth ?? widthAtDistance(cumulative[midIdx])) / 2;
    const candidateA = {
      x: mid.x + midNormal.nx * midHalfWidth,
      z: mid.z + midNormal.nz * midHalfWidth,
    };
    const candidateB = {
      x: mid.x - midNormal.nx * midHalfWidth,
      z: mid.z - midNormal.nz * midHalfWidth,
    };
    const sign = this._distanceToPolyline(candidateA, worldTrack) > this._distanceToPolyline(candidateB, worldTrack) ? 1 : -1;

    const referenceDirection = referenceLine === 'outer' ? -1 : 1;

    return innerLine.map((p, i) => {
      const halfWidth = (fixedWidth ?? widthAtDistance(cumulative[i])) / 2;
      return {
        x: p.x + normals[i].nx * halfWidth * sign * referenceDirection,
        z: p.z + normals[i].nz * halfWidth * sign * referenceDirection,
        y: p.y || 0,
      };
    });
  }

  _distanceToPolyline(point, polyline) {
    if (!polyline || polyline.length < 2) return Infinity;
    let minDist = Infinity;
    for (let i = 0; i < polyline.length - 1; i++) {
      const d = this._distToSegment(point.x, point.z, polyline[i], polyline[i + 1]);
      if (d < minDist) minDist = d;
    }
    return minDist;
  }

  _getWidthAtDistance(dist) {
    // Edges mode: width is measured between the surveyed edges per station,
    // not synthesized from a profile.
    if (this.stationWidths && this.cumulativeDistances) {
      const cum = this.cumulativeDistances;
      for (let i = 1; i < cum.length; i++) {
        if (cum[i] >= dist) {
          const t = cum[i] > cum[i - 1] ? (dist - cum[i - 1]) / (cum[i] - cum[i - 1]) : 0;
          return this.stationWidths[i - 1] + (this.stationWidths[i] - this.stationWidths[i - 1]) * Math.max(0, Math.min(1, t));
        }
      }
      return this.stationWidths[this.stationWidths.length - 1];
    }

    if (this.entryWidthHoldUntilDistance !== null) {
      if (dist < this.entryWidthHoldUntilDistance) return this.entryWidth;
      const transitionEnd = this.entryWidthHoldUntilDistance + Math.max(1, this.entryWidthTransitionDistance);
      if (dist < transitionEnd) {
        const t = Math.max(0, Math.min(1, (dist - this.entryWidthHoldUntilDistance) / Math.max(1, this.entryWidthTransitionDistance)));
        const eased = t * t * (3 - 2 * t);
        return this.entryWidth + (this.width - this.entryWidth) * eased;
      }
      if (dist < this.exitWidthStartDistance) return this.width;
    }

    if (dist < this.fullWidthStartDistance) {
      const t = Math.max(0, Math.min(1, dist / Math.max(1, this.fullWidthStartDistance)));
      const eased = t * t * (3 - 2 * t);
      return this.entryWidth + (this.width - this.entryWidth) * eased;
    }

    if (dist > this.exitWidthStartDistance) {
      const transitionDistance = this.exitWidthTransitionDistance ?? (this.totalLength - this.exitWidthStartDistance);
      const t = Math.max(0, Math.min(1, (dist - this.exitWidthStartDistance) / Math.max(1, transitionDistance)));
      const eased = t * t * (3 - 2 * t);
      return this.width + (this.exitWidth - this.width) * eased;
    }

    return this.width;
  }

  _calculateNormals(points) {
    const normals = [];
    const n = points.length;
    for (let i = 0; i < n; i++) {
      let dx, dz;
      if (i === 0) {
        dx = points[1].x - points[0].x;
        dz = points[1].z - points[0].z;
      } else if (i === n - 1) {
        dx = points[n - 1].x - points[n - 2].x;
        dz = points[n - 1].z - points[n - 2].z;
      } else {
        dx = points[i + 1].x - points[i - 1].x;
        dz = points[i + 1].z - points[i - 1].z;
      }
      const len = Math.sqrt(dx * dx + dz * dz) || 1;
      normals.push({ nx: -dz / len, nz: dx / len });
    }
    return normals;
  }

  _generatePitBoxes(count) {
    const boxes = [];
    const startDist = this.garageStartDistance;
    const endDist = this.garageEndDistance;
    const spacing = (endDist - startDist) / (count + 1);

    for (let i = 0; i < count; i++) {
      const dist = startDist + spacing * (i + 1);
      const edges = this.innerEdge && this.outerEdge ? this._getLaneEdgesAtDistance(dist) : null;
      const pos = edges ? this._lerpPoint(edges.separator, edges.outer, 0.5) : this._getPositionAtDistance(dist);
      boxes.push({ position: pos, index: i, distance: dist });
    }
    return boxes;
  }

  _getPositionAtDistance(dist) {
    for (let i = 1; i < this.cumulativeDistances.length; i++) {
      if (this.cumulativeDistances[i] >= dist) {
        const prevDist = this.cumulativeDistances[i - 1];
        const t = (dist - prevDist) / (this.cumulativeDistances[i] - prevDist);
        const p0 = this.centerline[i - 1];
        const p1 = this.centerline[i];
        return {
          x: p0.x + (p1.x - p0.x) * t,
          z: p0.z + (p1.z - p0.z) * t,
          y: (p0.y + p1.y) * 0.5,
        };
      }
    }
    return { ...this.centerline[this.centerline.length - 1] };
  }

  _getIndexAtDistance(dist) {
    for (let i = 0; i < this.cumulativeDistances.length; i++) {
      if (this.cumulativeDistances[i] >= dist) return i;
    }
    return this.cumulativeDistances.length - 1;
  }

  _findTrackConnections(trackPoints) {
    if (!trackPoints || trackPoints.length === 0) {
      this.entryTrackIndex = 0;
      this.exitTrackIndex = 0;
      return;
    }

    // World-space track points (z negated)
    const worldTrack = trackPoints.map(p => ({ x: p.x, z: -p.z }));

    const entryPt = this.centerline[0];
    const exitPt = this.centerline[this.centerline.length - 1];

    let minEntryDist = Infinity, minExitDist = Infinity;
    this.entryTrackIndex = 0;
    this.exitTrackIndex = 0;

    for (let i = 0; i < worldTrack.length; i++) {
      const dx1 = worldTrack[i].x - entryPt.x;
      const dz1 = worldTrack[i].z - entryPt.z;
      const d1 = dx1 * dx1 + dz1 * dz1;
      if (d1 < minEntryDist) { minEntryDist = d1; this.entryTrackIndex = i; }

      const dx2 = worldTrack[i].x - exitPt.x;
      const dz2 = worldTrack[i].z - exitPt.z;
      const d2 = dx2 * dx2 + dz2 * dz2;
      if (d2 < minExitDist) { minExitDist = d2; this.exitTrackIndex = i; }
    }

    this.trackConnectionIndices = [];
    if (this.entryTrackIndex <= this.exitTrackIndex) {
      for (let i = this.entryTrackIndex; i <= this.exitTrackIndex; i++) this.trackConnectionIndices.push(i);
    } else {
      for (let i = this.entryTrackIndex; i < worldTrack.length; i++) this.trackConnectionIndices.push(i);
      for (let i = 0; i <= this.exitTrackIndex; i++) this.trackConnectionIndices.push(i);
    }
  }

  _logStartLineCrossSection() {
    if (!this.trackPoints || this.trackPoints.length < 2 || !this.innerEdge) return;

    const start = this.trackPoints[0];
    const next = this.trackPoints[1];
    const dx = next.x - start.x;
    const dz = -(next.z - start.z);
    const len = Math.sqrt(dx * dx + dz * dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const startWorld = { x: start.x, z: -start.z, y: start.y || 0 };

    const candidates = [
      {
        side: 'left',
        point: {
          x: startWorld.x + nx * this.trackHalfWidth,
          z: startWorld.z + nz * this.trackHalfWidth,
        },
      },
      {
        side: 'right',
        point: {
          x: startWorld.x - nx * this.trackHalfWidth,
          z: startWorld.z - nz * this.trackHalfWidth,
        },
      },
    ];

    const nearestToPit = candidates
      .map(candidate => {
        const nearest = this._getNearestCenterlineSample(candidate.point.x, candidate.point.z);
        return { ...candidate, distanceToPitCenter: nearest.distance, pitDistanceAlong: nearest.distanceAlong };
      })
      .sort((a, b) => a.distanceToPitCenter - b.distanceToPitCenter)[0];

    const nearestPit = this._getNearestCenterlineSample(nearestToPit.point.x, nearestToPit.point.z);
    const pitIdx = Math.max(0, Math.min(this.innerEdge.length - 1, nearestPit.segmentIndex));
    const pitEdge = this.innerEdge[pitIdx];
    const edgeGap = Math.hypot(pitEdge.x - nearestToPit.point.x, pitEdge.z - nearestToPit.point.z);

    console.log('Miami pit start cross-section:', {
      startLineCenter: {
        x: Number(startWorld.x.toFixed(2)),
        z: Number(startWorld.z.toFixed(2)),
      },
      trackHalfWidth: this.trackHalfWidth,
      pitSideTrackEdge: {
        side: nearestToPit.side,
        x: Number(nearestToPit.point.x.toFixed(2)),
        z: Number(nearestToPit.point.z.toFixed(2)),
      },
      nearestPitDistanceAlong: Number(nearestPit.distanceAlong.toFixed(1)),
      nearestPitCenterDistance: Number(nearestPit.distance.toFixed(2)),
      pitInnerEdgeAtNearestSample: {
        index: pitIdx,
        x: Number(pitEdge.x.toFixed(2)),
        z: Number(pitEdge.z.toFixed(2)),
      },
      trackEdgeToPitInnerEdgeGap: Number(edgeGap.toFixed(2)),
      configured: {
        wallStartDistance: this.wallStartDistance,
        wallEndDistance: this.wallEndDistance,
        garageStartDistance: this.garageStartDistance,
        garageEndDistance: this.garageEndDistance,
        pitServiceApronStartDistance: this.pitServiceApronStartDistance,
        pitServiceApronEndDistance: this.pitServiceApronEndDistance,
        pitServiceApronMaxGap: this.pitServiceApronMaxGap,
      },
    });
  }

  // Set up pit wall collider between the track and pit lane
  modifyBarriers(barrierColliders, trackPoints) {
    this._assignInnerOuterEdges(trackPoints);

    this.pitWallColliders = [];
    if (this.authoredPitWallPoints) {
      this.pitWallColliders = this._clipPitWallPointsToConfiguredSection(
        this._projectAuthoredPitWallPoints()
      );
    } else {
      // Build pit wall collider along the pit box section only.
      // White lines cover entry/exit zones, barriers only where pit boxes are.
      for (let i = this.wallStartIdx; i <= this.wallEndIdx; i++) {
        this.pitWallColliders.push({
          x: this.innerEdge[i].x,
          z: this.innerEdge[i].z,
          y: this.innerEdge[i].y || 0,
          type: 2,
        });
      }
    }

    if (this.terrainSampler) {
      this.pitWallColliders = this.pitWallColliders.map(point => {
        const sampledY = this.terrainSampler(point.x, point.z, point.y || 0);
        return {
          ...point,
          y: Number.isFinite(sampledY) ? sampledY : (point.y || 0),
        };
      });
    }
    
    // Add pit wall to barrier colliders so racing line optimizer knows about it
    if (this.pitWallColliders.length > 0 && barrierColliders) {
      // Pit wall is on the inner side of the pit lane
      // For right-side pit lane, pit wall is on the right side of track
      // For left-side pit lane, pit wall is on the left side of track
      const targetSide = this.side === 'right' ? 'right' : 'left';
      if (barrierColliders[targetSide]) {
        // Add pit wall points to the appropriate side
        barrierColliders[targetSide] = barrierColliders[targetSide].concat(this.pitWallColliders);
      }
    }
    
    console.log(`Pit lane: pit wall with ${this.pitWallColliders.length} points${this.authoredPitWallPoints ? ' from authored GPS path' : ''}, white lines at entry/exit`);
    this._logStartLineCrossSection();
  }

  _projectAuthoredPitWallPoints() {
    if (!this.authoredPitWallPoints) return [];
    if (this.pitWallClearanceFromOuter === null) {
      return this.authoredPitWallPoints.map(p => ({ ...p }));
    }

    return this.authoredPitWallPoints.map(p => {
      const nearest = this._getNearestCenterlineSample(p.x, p.z);
      const edges = this._getLaneEdgesAtDistance(nearest.distanceAlong);
      const outer = edges.outer;
      const inner = edges.inner;
      const dx = inner.x - outer.x;
      const dz = inner.z - outer.z;
      const len = Math.hypot(dx, dz) || 1;
      const laneWidth = this._getWidthAtDistance(nearest.distanceAlong);
      const clearance = Math.max(0, Math.min(laneWidth, this.pitWallClearanceFromOuter));
      return {
        x: outer.x + (dx / len) * clearance,
        z: outer.z + (dz / len) * clearance,
        y: p.y || outer.y || 0,
        type: 2,
      };
    });
  }

  _clipPitWallPointsToConfiguredSection(points) {
    if (!this.clipPitWallGpsToWallDistance || !points || points.length < 2) return points || [];

    return points.filter(point => {
      const nearest = this._getNearestCenterlineSample(point.x, point.z);
      return nearest.distanceAlong >= this.wallStartDistance &&
        nearest.distanceAlong <= this.wallEndDistance;
    });
  }

  _anchorEntryToSharedTrackEdge() {
    if (this.entrySharedTrackEdgeEndDistance === null || !this.trackEdges || !this.innerEdge || !this.outerEdge) return;

    const trackEdge = this.side === 'left'
      ? this.trackEdges.leftPoints
      : this.trackEdges.rightPoints;
    if (!trackEdge || trackEdge.length < 2) return;

    const sharedEdgeIsLeft = this.side === 'right';
    const sharedEdge = sharedEdgeIsLeft ? this.leftPoints : this.rightPoints;
    const oppositeEdge = sharedEdgeIsLeft ? this.rightPoints : this.leftPoints;
    const newShared = [];
    const newOpposite = [];
    const newCenter = [];
    const transition = Math.max(1, this.entrySharedTrackEdgeTransitionDistance);

    for (let i = 0; i < sharedEdge.length; i++) {
      const dist = this.cumulativeDistances[i] || 0;
      let factor = 0;
      if (dist <= this.entrySharedTrackEdgeEndDistance) {
        factor = 1;
      } else if (dist < this.entrySharedTrackEdgeEndDistance + transition) {
        const t = (dist - this.entrySharedTrackEdgeEndDistance) / transition;
        factor = 1 - (t * t * (3 - 2 * t));
      }

      const shared = sharedEdge[i];
      const opposite = oppositeEdge[i];
      const width = Math.hypot(opposite.x - shared.x, opposite.z - shared.z);
      let anchoredShared = shared;

      if (factor > 0) {
        const trackPoint = this._getNearestTrackEdgePoint(shared, trackEdge);
        if (trackPoint) {
          anchoredShared = this._lerpPoint(shared, trackPoint, factor);
        }
      }

      const originalDx = opposite.x - shared.x;
      const originalDz = opposite.z - shared.z;
      const originalLen = Math.hypot(originalDx, originalDz) || 1;
      let anchoredOpposite = {
        x: anchoredShared.x + (originalDx / originalLen) * width,
        z: anchoredShared.z + (originalDz / originalLen) * width,
        y: anchoredShared.y || 0,
      };

      if (factor > 0) {
        const trackCenter = this._getNearestTrackCenterPoint(anchoredShared);
        if (trackCenter) {
          const centerDx = trackCenter.x - anchoredShared.x;
          const centerDz = trackCenter.z - anchoredShared.z;
          const centerLen = Math.hypot(centerDx, centerDz) || 1;
          const blendDx = (originalDx / originalLen) * (1 - factor) + (centerDx / centerLen) * factor;
          const blendDz = (originalDz / originalLen) * (1 - factor) + (centerDz / centerLen) * factor;
          const blendLen = Math.hypot(blendDx, blendDz) || 1;
          anchoredOpposite = {
            x: anchoredShared.x + (blendDx / blendLen) * width,
            z: anchoredShared.z + (blendDz / blendLen) * width,
            y: anchoredShared.y || 0,
          };
        }
      }

      newShared.push(anchoredShared);
      newOpposite.push(anchoredOpposite);
      newCenter.push(this._lerpPoint(anchoredShared, anchoredOpposite, 0.5));
    }

    this.leftPoints = sharedEdgeIsLeft ? newShared : newOpposite;
    this.rightPoints = sharedEdgeIsLeft ? newOpposite : newShared;
    this.centerline = newCenter;
    this._recomputeCenterlineMetrics();
    this._assignInnerOuterEdges(this.trackPoints);
  }

  _anchorExitToSharedTrackEdge() {
    if (!this.trackEdges || !this.innerEdge || !this.outerEdge) return;

    const trackEdge = this.side === 'left'
      ? this.trackEdges.leftPoints
      : this.trackEdges.rightPoints;
    if (!trackEdge || trackEdge.length < 2) return;

    const sharedEdgeIsLeft = this.side === 'right';
    const sharedEdge = sharedEdgeIsLeft ? this.leftPoints : this.rightPoints;
    const oppositeEdge = sharedEdgeIsLeft ? this.rightPoints : this.leftPoints;
    const newShared = [];
    const newOpposite = [];
    const newCenter = [];
    const transition = Math.max(1, this.exitWidthTransitionDistance ?? this.entrySharedTrackEdgeTransitionDistance ?? 30);
    const anchorStart = Math.max(0, (this.exitStartDistance ?? this.totalLength) - transition);
    const anchorEnd = this.totalLength;

    for (let i = 0; i < sharedEdge.length; i++) {
      const dist = this.cumulativeDistances[i] || 0;
      let factor = 0;
      if (dist >= anchorEnd) {
        factor = 1;
      } else if (dist > anchorStart) {
        const t = (dist - anchorStart) / Math.max(1, anchorEnd - anchorStart);
        factor = t * t * (3 - 2 * t);
      }

      const shared = sharedEdge[i];
      const opposite = oppositeEdge[i];
      const width = Math.hypot(opposite.x - shared.x, opposite.z - shared.z);
      let anchoredShared = shared;

      if (factor > 0) {
        const trackPoint = this._getNearestTrackEdgePoint(shared, trackEdge);
        if (trackPoint) {
          anchoredShared = this._lerpPoint(shared, trackPoint, factor);
        }
      }

      const originalDx = opposite.x - shared.x;
      const originalDz = opposite.z - shared.z;
      const originalLen = Math.hypot(originalDx, originalDz) || 1;
      const anchoredOpposite = {
        x: anchoredShared.x + (originalDx / originalLen) * width,
        z: anchoredShared.z + (originalDz / originalLen) * width,
        y: anchoredShared.y || 0,
      };

      newShared.push(anchoredShared);
      newOpposite.push(anchoredOpposite);
      newCenter.push(this._lerpPoint(anchoredShared, anchoredOpposite, 0.5));
    }

    this.leftPoints = sharedEdgeIsLeft ? newShared : newOpposite;
    this.rightPoints = sharedEdgeIsLeft ? newOpposite : newShared;
    this.centerline = newCenter;
    this._recomputeCenterlineMetrics();
    this._assignInnerOuterEdges(this.trackPoints);
  }

  _getNearestTrackEdgePoint(point, trackEdge) {
    let best = null;
    for (let i = 0; i < trackEdge.length; i++) {
      const a = {
        x: trackEdge[i].x,
        z: -trackEdge[i].z,
        y: trackEdge[i].y || 0,
      };
      const b0 = trackEdge[(i + 1) % trackEdge.length];
      const b = {
        x: b0.x,
        z: -b0.z,
        y: b0.y || 0,
      };
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 0.0001) continue;
      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lenSq));
      const x = a.x + dx * t;
      const z = a.z + dz * t;
      const y = a.y + (b.y - a.y) * t;
      const distance = Math.hypot(point.x - x, point.z - z);
      if (!best || distance < best.distance) best = { x, z, y, distance };
    }
    return best;
  }

  _getNearestTrackCenterPoint(point) {
    if (!this.trackPoints || this.trackPoints.length < 2) return null;

    let best = null;
    for (let i = 0; i < this.trackPoints.length; i++) {
      const a = {
        x: this.trackPoints[i].x,
        z: -this.trackPoints[i].z,
        y: this.trackPoints[i].y || 0,
      };
      const b0 = this.trackPoints[(i + 1) % this.trackPoints.length];
      const b = {
        x: b0.x,
        z: -b0.z,
        y: b0.y || 0,
      };
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 0.0001) continue;
      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lenSq));
      const x = a.x + dx * t;
      const z = a.z + dz * t;
      const y = a.y + (b.y - a.y) * t;
      const distance = Math.hypot(point.x - x, point.z - z);
      if (!best || distance < best.distance) best = { x, z, y, distance };
    }
    return best;
  }

  _anchorGarageToMainStraight() {
    if (this.garageTrackSideClearanceFromMainTrack === null ||
      !this.trackPoints || this.trackPoints.length < 2 ||
      !this.leftPoints || !this.rightPoints) {
      return false;
    }

    const start = {
      x: this.trackPoints[0].x,
      z: -this.trackPoints[0].z,
      y: this.trackPoints[0].y || 0,
    };
    const next = {
      x: this.trackPoints[1].x,
      z: -this.trackPoints[1].z,
      y: this.trackPoints[1].y || 0,
    };
    const dx = next.x - start.x;
    const dz = next.z - start.z;
    const len = Math.hypot(dx, dz) || 1;
    const ux = dx / len;
    const uz = dz / len;
    const nx = -uz;
    const nz = ux;
    const signedLateral = (point) => (point.x - start.x) * nx + (point.z - start.z) * nz;
    const along = (point) => (point.x - start.x) * ux + (point.z - start.z) * uz;
    const midpointIdx = this._getIndexAtDistance((this.garageStartDistance + this.garageEndDistance) * 0.5);
    const leftLat = signedLateral(this.leftPoints[midpointIdx]);
    const rightLat = signedLateral(this.rightPoints[midpointIdx]);
    const leftIsTrackSide = Math.abs(leftLat) < Math.abs(rightLat);
    const trackSideEdge = leftIsTrackSide ? this.leftPoints : this.rightPoints;
    const outerEdge = leftIsTrackSide ? this.rightPoints : this.leftPoints;
    const sideSign = signedLateral(trackSideEdge[midpointIdx]) >= 0 ? 1 : -1;
    const targetTrackSideLateral = sideSign * (this.trackHalfWidth + this.garageTrackSideClearanceFromMainTrack);
    const anchorStart = this.garageMainStraightAnchorStartDistance ?? this.garageStartDistance;
    const anchorEnd = this.garageMainStraightAnchorEndDistance ?? this.garageEndDistance;
    const transition = Math.max(0.001, this.garageMainStraightAnchorTransitionDistance);

    const newTrackSide = [];
    const newOuter = [];
    const newCenter = [];
    for (let i = 0; i < trackSideEdge.length; i++) {
      const dist = this.cumulativeDistances[i] || 0;
      let factor = 0;
      if (dist >= anchorStart && dist <= anchorEnd) {
        factor = 1;
      } else if (dist > anchorStart - transition && dist < anchorStart) {
        const t = (dist - (anchorStart - transition)) / transition;
        factor = t * t * (3 - 2 * t);
      } else if (dist > anchorEnd && dist < anchorEnd + transition) {
        const t = ((anchorEnd + transition) - dist) / transition;
        factor = t * t * (3 - 2 * t);
      }

      const trackSide = trackSideEdge[i];
      const otherSide = outerEdge[i];
      const laneWidth = Math.hypot(otherSide.x - trackSide.x, otherSide.z - trackSide.z);
      const s = along(trackSide);
      const anchoredTrackSide = {
        x: start.x + ux * s + nx * targetTrackSideLateral,
        z: start.z + uz * s + nz * targetTrackSideLateral,
        y: trackSide.y || 0,
      };
      const anchoredOuter = {
        x: start.x + ux * s + nx * (targetTrackSideLateral + sideSign * laneWidth),
        z: start.z + uz * s + nz * (targetTrackSideLateral + sideSign * laneWidth),
        y: otherSide.y || trackSide.y || 0,
      };
      const finalTrackSide = this._lerpPoint(trackSide, anchoredTrackSide, factor);
      const finalOuter = this._lerpPoint(otherSide, anchoredOuter, factor);
      newTrackSide.push(finalTrackSide);
      newOuter.push(finalOuter);
      newCenter.push(this._lerpPoint(finalTrackSide, finalOuter, 0.5));
    }

    this.leftPoints = leftIsTrackSide ? newTrackSide : newOuter;
    this.rightPoints = leftIsTrackSide ? newOuter : newTrackSide;
    this.centerline = newCenter;
    this._recomputeCenterlineMetrics();
    this._assignInnerOuterEdges(this.trackPoints);
    return true;
  }

  // Zone detection
  isInPitLane(x, z) {
    return this._distToCenterline(x, z) < this.halfWidth + 2;
  }

  isInPitEntry(x, z) {
    for (let i = 0; i < this.entryEndIdx && i < this.centerline.length - 1; i++) {
      if (this._distToSegment(x, z, this.centerline[i], this.centerline[i + 1]) < this.halfWidth + 3) {
        return true;
      }
    }
    return false;
  }

  isInPitExit(x, z) {
    for (let i = this.exitStartIdx; i < this.centerline.length - 1; i++) {
      if (this._distToSegment(x, z, this.centerline[i], this.centerline[i + 1]) < this.halfWidth + 3) {
        return true;
      }
    }
    return false;
  }

  // Check if position is in the speed limit enforcement zone (between the two timing lines)
  isInSpeedLimitZone(x, z) {
    if (!this.isInPitLane(x, z)) return false;
    for (let i = this.pitSpeedStartIdx; i < this.pitSpeedEndIdx && i < this.centerline.length - 1; i++) {
      if (this._distToSegment(x, z, this.centerline[i], this.centerline[i + 1]) < this.halfWidth + 3) {
        return true;
      }
    }
    return false;
  }

  getDebugInfo(x, z) {
    const nearest = this._getNearestCenterlineSample(x, z);
    const geometryHalfWidth = this._getWidthAtDistance(nearest.distanceAlong) / 2;
    const shoulder = this._getSurfaceShoulderAtDistance(nearest.distanceAlong);
    const renderHalfWidth = geometryHalfWidth + shoulder;
    const fastLaneHalfWidth = Math.max(0, geometryHalfWidth * this.workingLaneStart);

    return {
      totalLength: this.totalLength,
      distanceAlong: nearest.distanceAlong,
      centerDistance: nearest.distance,
      lateral: nearest.lateral,
      geometryHalfWidth,
      renderHalfWidth,
      shoulder,
      fastLaneHalfWidth,
      segmentIndex: nearest.segmentIndex,
      insideGeometry: Math.abs(nearest.lateral) <= geometryHalfWidth,
      insideRenderedSurface: Math.abs(nearest.lateral) <= renderHalfWidth,
    };
  }

  getNearestPitBox(x, z) {
    let nearest = null;
    let minDist = Infinity;
    for (const box of this.pitBoxes) {
      const dx = box.position.x - x;
      const dz = box.position.z - z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < minDist) {
        minDist = d;
        nearest = box;
      }
    }
    return { box: nearest, distance: minDist };
  }

  _distToCenterline(x, z) {
    let minDist = Infinity;
    for (let i = 0; i < this.centerline.length - 1; i++) {
      const d = this._distToSegment(x, z, this.centerline[i], this.centerline[i + 1]);
      if (d < minDist) minDist = d;
    }
    return minDist;
  }

  _getNearestCenterlineSample(px, pz) {
    let best = {
      distance: Infinity,
      lateral: 0,
      distanceAlong: 0,
      segmentIndex: 0,
    };

    for (let i = 0; i < this.centerline.length - 1; i++) {
      const a = this.centerline[i];
      const b = this.centerline[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq === 0) continue;

      const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (pz - a.z) * dz) / lenSq));
      const projX = a.x + dx * t;
      const projZ = a.z + dz * t;
      const offX = px - projX;
      const offZ = pz - projZ;
      const dist = Math.sqrt(offX * offX + offZ * offZ);
      if (dist >= best.distance) continue;

      const len = Math.sqrt(lenSq) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      best = {
        distance: dist,
        lateral: offX * nx + offZ * nz,
        distanceAlong: (this.cumulativeDistances[i] || 0) + len * t,
        segmentIndex: i,
      };
    }

    return best;
  }

  _distToSegment(px, pz, a, b) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    if (lenSq === 0) return Math.sqrt((px - a.x) ** 2 + (pz - a.z) ** 2);
    let t = ((px - a.x) * dx + (pz - a.z) * dz) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const projX = a.x + t * dx, projZ = a.z + t * dz;
    return Math.sqrt((px - projX) ** 2 + (pz - projZ) ** 2);
  }

  // Rendering

}

Object.assign(PitLane.prototype, pitMarkerMethods, pitWidthMethods, pitRenderingMethods, pitServiceVisualMethods, pitEdgesGeometryMethods);
