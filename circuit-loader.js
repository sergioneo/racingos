// Circuit loader from GeoJSON

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SafeBarrier } from './tecpro-barrier.js';
import { SURFACE_LAYERS } from './layers.js';
import { TrackMarkings } from './track-markings.js';
import * as barrierMethods from './track/barriers.js';
import * as meshMethods from './track/mesh.js';
import * as runoffMethods from './track/runoff.js';
import * as runoffOverrideMethods from './track/runoff-overrides.js';
import * as runoffPlanMethods from './track/runoff-plan.js';
import * as circuitAnalysisMethods from './track/circuit-analysis.js';
import * as circuitGeometryMethods from './track/circuit-geometry.js';
import * as geojsonConvertMethods from './track/geojson-convert.js';

export class CircuitLoader {
  constructor() {
    this.trackWidth = 14;
    this.safeBarrier = new SafeBarrier();
  }
  
  async loadCircuit(url) {
    const response = await fetch(url);
    const geojson = await response.json();
    // Optional surveyed-geometry sidecar (circuits/<id>.survey.json).
    let survey = null;
    const surveyFile = geojson.features?.[0]?.properties?.survey;
    if (surveyFile) {
      try {
        const base = url.replace(/[^/]*$/, '');
        const sResp = await fetch(base + surveyFile);
        if (sResp.ok) survey = await sResp.json();
      } catch (e) {
        console.warn(`Could not load survey sidecar ${surveyFile}:`, e);
      }
    }
    return this.parseGeoJSON(geojson, survey);
  }

  _buildCumulativeDistances(points) {
    const n = points.length;
    const segmentLengths = new Float64Array(n);
    const cumulative = new Float64Array(n + 1);
    let total = 0;

    for (let i = 0; i < n; i++) {
      const a = points[i];
      const b = points[(i + 1) % n];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      segmentLengths[i] = length;
      total += length;
      cumulative[i + 1] = total;
    }

    return { segmentLengths, cumulative, total };
  }

  _sampleCircularSeries(values, cumulative, total, distance) {
    if (!values || values.length === 0 || total <= 0) return 0;
    const n = values.length;
    const wrapped = ((distance % total) + total) % total;
    let hi = 1;

    while (hi < cumulative.length && cumulative[hi] < wrapped) {
      hi++;
    }

    const prevIdx = Math.max(0, hi - 1);
    const nextIdx = hi >= n ? 0 : hi;
    const prevDist = cumulative[prevIdx] || 0;
    const nextDist = hi >= n ? total : cumulative[hi];
    const span = Math.max(0.001, nextDist - prevDist);
    const t = Math.max(0, Math.min(1, (wrapped - prevDist) / span));
    return values[prevIdx] + (values[nextIdx] - values[prevIdx]) * t;
  }

  _clamp01(value) {
    return Math.max(0, Math.min(1, value));
  }

  _lerp(a, b, t) {
    return a + (b - a) * t;
  }

  _scanSpeedWindow(speeds, segmentLengths, startIdx, distance, direction, mode) {
    const n = speeds.length;
    let scanned = 0;
    let value = speeds[startIdx] || 0;

    for (let step = 0; step < n && scanned < distance; step++) {
      const idx = (startIdx + direction * step + n) % n;
      if (mode === 'max') {
        value = Math.max(value, speeds[idx] || 0);
      } else {
        value = Math.min(value, speeds[idx] || value);
      }

      const segIdx = direction > 0 ? idx : (idx - 1 + n) % n;
      scanned += segmentLengths[segIdx] || 5;
    }

    return value;
  }

  _scanMaxCurvatureAhead(curvature, segmentLengths, startIdx, distance) {
    const n = curvature.length;
    let scanned = 0;
    let value = Math.abs(curvature[startIdx] || 0);

    for (let step = 0; step < n && scanned < distance; step++) {
      const idx = (startIdx + step) % n;
      value = Math.max(value, Math.abs(curvature[idx] || 0));
      scanned += segmentLengths[idx] || 5;
    }

    return value;
  }

  _distanceToCornerStart(i, corner, segmentLengths) {
    const n = segmentLengths.length;
    let idx = i;
    let distance = 0;
    while (idx !== corner.startIdx && distance < 10000) {
      distance += segmentLengths[idx] || 5;
      idx = (idx + 1) % n;
    }
    return distance;
  }

  _distanceForwardBetweenIndices(fromIdx, toIdx, segmentLengths) {
    const n = segmentLengths.length;
    let idx = fromIdx;
    let distance = 0;
    while (idx !== toIdx && distance < 10000) {
      distance += segmentLengths[idx] || 5;
      idx = (idx + 1) % n;
    }
    return distance;
  }

  _signedDistanceFromCornerStart(i, corner, segmentLengths) {
    if (this._cornerContainsIndex(corner, i)) {
      return this._distanceForwardBetweenIndices(corner.startIdx, i, segmentLengths);
    }

    const distanceToStart = this._distanceForwardBetweenIndices(i, corner.startIdx, segmentLengths);
    const distanceFromEnd = this._distanceForwardBetweenIndices((corner.endIdx + 1) % segmentLengths.length, i, segmentLengths);
    return distanceToStart <= distanceFromEnd ? -distanceToStart : distanceFromEnd;
  }

  _distanceToCornerApex(i, corner, segmentLengths) {
    const apexIdx = corner.apexIdx ?? corner.startIdx;
    return this._distanceForwardBetweenIndices(corner.startIdx, apexIdx, segmentLengths);
  }

  _cornerContainsIndex(corner, i) {
    return corner.startIdx <= corner.endIdx
      ? i >= corner.startIdx && i <= corner.endIdx
      : i >= corner.startIdx || i <= corner.endIdx;
  }

  _findEscapeCorner(i, corners, segmentLengths, lookaheadDistance = 160) {
    let bestCorner = null;
    let bestDistance = Infinity;

    for (const corner of corners) {
      if (this._cornerContainsIndex(corner, i)) {
        return corner;
      }

      const distance = this._distanceToCornerStart(i, corner, segmentLengths);
      if (distance <= lookaheadDistance && distance < bestDistance) {
        bestCorner = corner;
        bestDistance = distance;
      }
    }

    return bestCorner;
  }

  async _loadOptimizedSpeedProfile(trackId, points) {
    if (!trackId || !points || points.length < 2) return null;

    let data = null;
    try {
      if (typeof fetch === 'function') {
        const response = await fetch(`./circuits/${trackId}-optimized.json`);
        if (response.ok) {
          data = await response.json();
        }
      }
    } catch (err) {
      // Fall through to the Node.js path below.
    }

    if (!data && typeof process !== 'undefined' && process.versions?.node) {
      try {
        const fs = await import('fs');
        const path = await import('path');
        const url = await import('url');
        const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
        const filePath = path.join(__dirname, 'circuits', `${trackId}-optimized.json`);
        if (fs.existsSync(filePath)) {
          data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        }
      } catch (err) {
        return null;
      }
    }

    const racingLine = data?.racingLine;
    if (!racingLine?.targetSpeeds?.length || !racingLine?.cumulativeDistances?.length) {
      return null;
    }

    const sourceSpeeds = racingLine.targetSpeeds;
    const sourceCumulative = racingLine.cumulativeDistances;
    const sourceTotal = racingLine.totalLength || sourceCumulative[sourceCumulative.length - 1];
    if (!sourceTotal || sourceTotal <= 0) return null;

    const targetDistances = this._buildCumulativeDistances(points);
    const speeds = new Float64Array(points.length);
    for (let i = 0; i < points.length; i++) {
      const targetDistance = targetDistances.total > 0
        ? (targetDistances.cumulative[i] / targetDistances.total) * sourceTotal
        : 0;
      speeds[i] = this._sampleCircularSeries(sourceSpeeds, sourceCumulative, sourceTotal, targetDistance) * 3.6;
    }

    let curvatures = null;
    if (racingLine.curvatures?.length) {
      const sourceCurvatures = racingLine.curvatures;
      curvatures = new Float64Array(points.length);
      for (let i = 0; i < points.length; i++) {
        const targetDistance = targetDistances.total > 0
          ? (targetDistances.cumulative[i] / targetDistances.total) * sourceTotal
          : 0;
        curvatures[i] = this._sampleCircularSeries(sourceCurvatures, sourceCumulative, sourceTotal, targetDistance);
      }
    }

    let signedCurvatures = null;
    if (racingLine.signedCurvatures?.length) {
      const sourceSigned = racingLine.signedCurvatures;
      signedCurvatures = new Float64Array(points.length);
      for (let i = 0; i < points.length; i++) {
        const targetDistance = targetDistances.total > 0
          ? (targetDistances.cumulative[i] / targetDistances.total) * sourceTotal
          : 0;
        signedCurvatures[i] = this._sampleCircularSeries(sourceSigned, sourceCumulative, sourceTotal, targetDistance);
      }
    }

    // Nearest-neighbour resample of per-waypoint metadata (categorical — no interpolation)
    let meta = null;
    if (racingLine.waypointMeta?.length) {
      const sourceMeta = racingLine.waypointMeta;
      const sourceLen = sourceCumulative.length;
      meta = new Array(points.length);
      for (let i = 0; i < points.length; i++) {
        const targetDistance = targetDistances.total > 0
          ? (targetDistances.cumulative[i] / targetDistances.total) * sourceTotal
          : 0;
        // Binary search for nearest source waypoint
        let lo = 0, hi = sourceLen - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (sourceCumulative[mid] < targetDistance) lo = mid + 1;
          else hi = mid;
        }
        const m = sourceMeta[lo] ?? {};
        meta[i] = { cornerPhase: m.cornerPhase ?? null, cornerType: m.cornerType ?? null };
      }
    }

    return {
      speeds,
      curvatures,
      signedCurvatures,
      meta,
      source: 'optimized',
      trackId
    };
  }

  async _loadRacingLinePoints(trackId, centerlinePoints) {
    if (!trackId || !centerlinePoints?.length) return null;
    try {
      let data = null;
      if (typeof fetch === 'function') {
        const resp = await fetch(`./circuits/${trackId}-optimized.json`);
        if (resp.ok) data = await resp.json();
      }
      if (!data && typeof process !== 'undefined' && process.versions?.node) {
        const fs = await import('fs');
        const path = await import('path');
        const url = await import('url');
        const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
        const fp = path.join(__dirname, 'circuits', `${trackId}-optimized.json`);
        if (fs.existsSync(fp)) data = JSON.parse(fs.readFileSync(fp, 'utf8'));
      }
      const rl = data?.racingLine;
      if (!rl?.waypoints?.length) return null;
      // Assign elevation from nearest centerline point
      const wps = rl.waypoints.map(wp => {
        let bestDist = Infinity, bestY = 0;
        for (const cp of centerlinePoints) {
          const d = (wp.x - cp.x) ** 2 + (wp.z - cp.z) ** 2;
          if (d < bestDist) { bestDist = d; bestY = cp.y || 0; }
        }
        return { x: wp.x, y: bestY, z: wp.z };
      });
      return { points: wps, curvatures: rl.curvatures ?? null, signedCurvatures: rl.signedCurvatures ?? null };
    } catch (e) {
      return null;
    }
  }

  parseGeoJSON(geojson, survey = null) {
    // Extract coordinates from LineString
    const feature = geojson.features[0];
    const coords = feature.geometry.coordinates;
    const properties = feature.properties;

    // Per-track surveyed width override (e.g. spielberg.survey.json: 11 m).
    if (Number.isFinite(properties.trackWidth) && properties.trackWidth > 0) {
      this.trackWidth = properties.trackWidth;
    }

    // Extract optional per-point wall gaps before convertGPSToLocal discards extra elements
    const rawWallGaps = coords.map(c => ({
      left: c.length > 3 && c[3] > 0 ? c[3] : 0,
      right: c.length > 4 && c[4] > 0 ? c[4] : 0,
    }));
    const hasWallGaps = rawWallGaps.some(g => g.left > 0 || g.right > 0);

    // Convert GPS coordinates to local X/Z
    const points = this.convertGPSToLocal(coords, properties.length);

    // Smooth points for better track geometry
    const smoothed = this.smoothPointsForRender(points);

    // Apply additional elevation smoothing to remove GPS noise
    const elevationSmoothed = this.smoothElevation(smoothed);

    // Resample wall gaps from original coordinates to smoothed point count
    let wallGapLeft = null;
    let wallGapRight = null;
    if (hasWallGaps) {
      const rawLeft = rawWallGaps.map(g => g.left);
      const rawRight = rawWallGaps.map(g => g.right);
      const origLeft = this._interpolateWallGaps(rawLeft);
      const origRight = this._interpolateWallGaps(rawRight);
      wallGapLeft = this._resampleWallGapsToSmoothed(origLeft, rawLeft, points, elevationSmoothed);
      wallGapRight = this._resampleWallGapsToSmoothed(origRight, rawRight, points, elevationSmoothed);
    }

    // Ensure track is properly closed (first and last points must match)
    // Smoothing can introduce a gap at the start/finish line
    if (elevationSmoothed.length > 1) {
      elevationSmoothed[elevationSmoothed.length - 1] = { ...elevationSmoothed[0] };
    }

    // Extract pit lane feature if present
    let pitLaneData = null;
    const pitFeature = geojson.features.find(f => f.properties?.type === 'pitlane');
    if (pitFeature) {
      const pitCoords = pitFeature.geometry.coordinates;
      const pitPoints = this.convertGPSToLocal(pitCoords, null, coords[0], properties.length, coords);
      const trackHeightAt = (x, z) => {
        let best = null;
        let bestDistSq = Infinity;
        for (const trackPoint of points) {
          const dx = trackPoint.x - x;
          const dz = trackPoint.z - z;
          const distSq = dx * dx + dz * dz;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            best = trackPoint;
          }
        }
        return best?.y ?? 0;
      };
      for (const p of pitPoints) {
        const y = trackHeightAt(p.x, p.z);
        p.y = y;
        p.elevation = y;
      }
      const pitWallGps = pitFeature.properties.pitWallGps || null;
      const defaultPitWallElevation = coords[0]?.[2] || 0;
      const pitWallPoints = Array.isArray(pitWallGps) && pitWallGps.length >= 2
        ? this.convertGPSToLocal(
          pitWallGps.map(p => [
            p[0],
            p[1],
            p.length > 2 ? p[2] : defaultPitWallElevation,
          ]),
          null,
          coords[0],
          properties.length,
          coords
        )
        .map(p => {
          const y = trackHeightAt(p.x, p.z);
          return { ...p, y, elevation: y };
        })
        : null;

      // Surveyed-boundary pit geometry (pitGeometry: "edges"), written by
      // tools/import-pit-kml.mjs. Each layer is a GPS polyline converted with
      // the same transform as the main track.
      const pitEdgesGps = pitFeature.properties.pitEdges || null;
      const convertPitGpsLine = arr => Array.isArray(arr) && arr.length >= 2
        ? this.convertGPSToLocal(
          arr.map(p => [p[0], p[1], p.length > 2 ? p[2] : defaultPitWallElevation]),
          null,
          coords[0],
          properties.length,
          coords
        )
        : null;
      const innerEdgePoints = pitEdgesGps ? convertPitGpsLine(pitEdgesGps.innerGps) : null;
      const fastLaneOuterPoints = pitEdgesGps ? convertPitGpsLine(pitEdgesGps.fastLaneOuterGps) : null;
      const garageFrontPoints = pitEdgesGps ? convertPitGpsLine(pitEdgesGps.garageFrontGps) : null;
      const trackEdgePoints = pitEdgesGps ? convertPitGpsLine(pitEdgesGps.trackEdgeGps) : null;
      const entryOuterBarrierPoints = pitEdgesGps ? convertPitGpsLine(pitEdgesGps.entryOuterBarrierGps) : null;
      const exitOuterBarrierPoints = pitEdgesGps ? convertPitGpsLine(pitEdgesGps.exitOuterBarrierGps) : null;
      let distanceAnchorPoints = null;
      const anchorsGps = pitFeature.properties.pitDistanceAnchorsGps || null;
      if (anchorsGps && typeof anchorsGps === 'object') {
        distanceAnchorPoints = {};
        for (const [key, coord] of Object.entries(anchorsGps)) {
          if (!Array.isArray(coord) || coord.length < 2) continue;
          const converted = convertPitGpsLine([coord, coord]);
          if (converted && converted.length > 0) distanceAnchorPoints[key] = converted[0];
        }
      }

      pitLaneData = {
        pitGeometry: pitFeature.properties.pitGeometry || null,
        innerEdgePoints,
        fastLaneOuterPoints,
        garageFrontPoints,
        trackEdgePoints,
        entryOuterBarrierPoints,
        exitOuterBarrierPoints,
        distanceAnchorPoints,
        garageOpenTransitionDistance: pitFeature.properties.garageOpenTransitionDistance ?? null,
        garageFrontEntryExtension: pitFeature.properties.garageFrontEntryExtension ?? null,
        garageFrontExitExtension: pitFeature.properties.garageFrontExitExtension ?? null,
        points: pitPoints,
        pitWallPoints,
        side: pitFeature.properties.side || 'right',
        referenceLine: pitFeature.properties.referenceLine || 'center',
        widthAnchor: pitFeature.properties.widthAnchor || null,
        widthAnchorStartDistance: pitFeature.properties.widthAnchorStartDistance ?? null,
        widthAnchorEndDistance: pitFeature.properties.widthAnchorEndDistance ?? null,
        widthAnchorTransitionDistance: pitFeature.properties.widthAnchorTransitionDistance ?? null,
        widthAnchorInnerInset: pitFeature.properties.widthAnchorInnerInset ?? null,
        width: pitFeature.properties.width || 8,
        entryWidth: pitFeature.properties.entryWidth || null,
        exitWidth: pitFeature.properties.exitWidth || null,
        fullWidthStartDistance: pitFeature.properties.fullWidthStartDistance || null,
        fullWidthEndDistance: pitFeature.properties.fullWidthEndDistance || null,
        exitWidthStartDistance: pitFeature.properties.exitWidthStartDistance || null,
        exitWidthTransitionDistance: pitFeature.properties.exitWidthTransitionDistance || null,
        entryWidthHoldUntilDistance: pitFeature.properties.entryWidthHoldUntilDistance || null,
        entryWidthTransitionDistance: pitFeature.properties.entryWidthTransitionDistance || null,
        entrySurfaceShoulder: pitFeature.properties.entrySurfaceShoulder || 0,
        exitSurfaceShoulder: pitFeature.properties.exitSurfaceShoulder || 0,
        resampleSpacing: pitFeature.properties.resampleSpacing || null,
        smoothIterations: pitFeature.properties.smoothIterations || 0,
        entryEndDistance: pitFeature.properties.entryEndDistance || null,
        exitStartDistance: pitFeature.properties.exitStartDistance || null,
        pitSpeedStartDistance: pitFeature.properties.pitSpeedStartDistance ?? null,
        pitSpeedEndDistance: pitFeature.properties.pitSpeedEndDistance ?? null,
        wallStartDistance: pitFeature.properties.wallStartDistance || null,
        wallEndDistance: pitFeature.properties.wallEndDistance || null,
        entryOuterLineStartDistance: pitFeature.properties.entryOuterLineStartDistance ?? null,
        entryOuterLineEndDistance: pitFeature.properties.entryOuterLineEndDistance ?? null,
        entrySharedTrackEdgeEndDistance: pitFeature.properties.entrySharedTrackEdgeEndDistance ?? null,
        entrySharedTrackEdgeTransitionDistance: pitFeature.properties.entrySharedTrackEdgeTransitionDistance ?? null,
        pitWallResampleSpacing: pitFeature.properties.pitWallResampleSpacing ?? null,
        pitWallClearanceFromOuter: pitFeature.properties.pitWallClearanceFromOuter ?? null,
        clipPitWallGpsToWallDistance: pitFeature.properties.clipPitWallGpsToWallDistance || false,
        garageStartDistance: pitFeature.properties.garageStartDistance || null,
        garageEndDistance: pitFeature.properties.garageEndDistance || null,
        garageMainStraightAnchorStartDistance: pitFeature.properties.garageMainStraightAnchorStartDistance ?? null,
        garageMainStraightAnchorEndDistance: pitFeature.properties.garageMainStraightAnchorEndDistance ?? null,
        garageTrackSideClearanceFromMainTrack: pitFeature.properties.garageTrackSideClearanceFromMainTrack ?? null,
        garageMainStraightAnchorTransitionDistance: pitFeature.properties.garageMainStraightAnchorTransitionDistance ?? null,
        boxCount: pitFeature.properties.boxCount || null,
        workingLaneStart: pitFeature.properties.workingLaneStart || null,
        outerBarrierStartDistance: pitFeature.properties.outerBarrierStartDistance ?? null,
        outerBarrierEntryOffset: pitFeature.properties.outerBarrierEntryOffset || 0,
        outerBarrierExitOffset: pitFeature.properties.outerBarrierExitOffset || 0,
        outerBarrierEntryOffsetHoldUntilDistance: pitFeature.properties.outerBarrierEntryOffsetHoldUntilDistance || null,
        outerBarrierEntryOffsetTransitionDistance: pitFeature.properties.outerBarrierEntryOffsetTransitionDistance || null,
        outerBarrierEntryExtension: pitFeature.properties.outerBarrierEntryExtension || 0,
        outerBarrierExitExtension: pitFeature.properties.outerBarrierExitExtension || 0,
        outerBarrierEndDistance: pitFeature.properties.outerBarrierEndDistance || null,
        outerBarrierMinClearance: pitFeature.properties.outerBarrierMinClearance || 0,
        outerBarrierExitProfile: pitFeature.properties.outerBarrierExitProfile || null,
        pitServiceApronColor: pitFeature.properties.pitServiceApronColor || null,
        pitServiceApronStartDistance: pitFeature.properties.pitServiceApronStartDistance || null,
        pitServiceApronEndDistance: pitFeature.properties.pitServiceApronEndDistance || null,
        pitServiceApronMaxGap: pitFeature.properties.pitServiceApronMaxGap || null,
        pitExitApronColor: pitFeature.properties.pitExitApronColor || null,
        pitExitApronStartDistance: pitFeature.properties.pitExitApronStartDistance || null,
        pitExitApronEndDistance: pitFeature.properties.pitExitApronEndDistance || null,
        pitExitApronMaxGap: pitFeature.properties.pitExitApronMaxGap || null,
        asphaltStyle: properties.trackSurfaceStyle || null,
        trackHalfWidth: this.trackWidth / 2,
        trackWidening: pitFeature.properties.trackWidening || null,
      };
    }

    const runoffOverridesLocal = this.convertRunoffOverridesToLocal(
      properties.runoffOverrides || [],
      coords,
      properties.length
    );
    const authoredSurfacesLocal = this.convertAuthoredSurfacesToLocal(
      geojson.features,
      coords,
      properties.length,
      elevationSmoothed
    );
    const authoredKerbsLocal = this.convertAuthoredKerbsToLocal(
      geojson.features,
      coords,
      properties.length,
      elevationSmoothed
    );
    const widthReferencesLocal = this.convertWidthReferencesToLocal(
      geojson.features,
      coords,
      properties.length
    );
    const sectorSplitsLocal = this.convertSectorSplitsToLocal(
      properties.sectorSplits || [],
      coords,
      properties.length,
      elevationSmoothed
    );
    const trackLines = this.convertTrackLinesToLocal(
      properties.lines || {},
      coords,
      properties.length,
      elevationSmoothed,
      sectorSplitsLocal
    );
    const turnsLocal = this.convertTurnsToLocal(
      properties.turns || [],
      coords,
      properties.length,
      elevationSmoothed
    );

    // Surveyed full-track geometry (circuits/<id>.survey.json, written by
    // tools/import-track-kml.mjs). All layers are GPS, projected with the same
    // transform as the centerline. Line/polygon vertices carry no elevation
    // (Google Earth exports alt=0 for paths/polygons), so 2D geometry is draped
    // from the surveyed elevation pins.
    let surveyLocal = null;
    if (survey && typeof survey === 'object') {
      surveyLocal = this.convertSurveyToLocal(survey, coords, properties.length, elevationSmoothed);
    }

    return {
      name: properties.Name || 'Circuit',
      location: properties.Location || '',
      length: properties.length || 0,
      points: elevationSmoothed,
      properties: {
        ...properties,
        runoffOverridesLocal,
        authoredSurfacesLocal,
        authoredKerbsLocal,
        widthReferencesLocal,
        sectorSplitsLocal,
        trackLines,
        turnsLocal,
        wallGapLeft,
        wallGapRight,
        surveyLocal,
      },
      pitLane: pitLaneData,
    };
  }

  // Project a surveyed KML sidecar into local coordinates, draping elevation
  // from the surveyed pins. Returns null-safe sub-objects so consumers can
  // feature-detect (e.g. properties.surveyLocal?.barriers?.left).
}

Object.assign(
  CircuitLoader.prototype,
  runoffMethods,
  runoffOverrideMethods,
  runoffPlanMethods,
  barrierMethods,
  meshMethods,
  circuitAnalysisMethods,
  circuitGeometryMethods,
  geojsonConvertMethods
);
