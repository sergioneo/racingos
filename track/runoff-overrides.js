export function _findNearestTrackIndex(points, target) {
  if (!target) return -1;

  let bestIdx = -1;
  let bestDistSq = Infinity;
  for (let i = 0; i < points.length; i++) {
    const dx = points[i].x - target.x;
    const dz = points[i].z - target.z;
    const distSq = dx * dx + dz * dz;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function _distanceAlongTrack(cumulative, total, fromIdx, toIdx) {
  let dist = cumulative[toIdx] - cumulative[fromIdx];
  if (dist < 0) dist += total;
  return dist;
}

export function _interpolatePolyline(points, t) {
  if (!Array.isArray(points) || points.length === 0) return null;
  if (points.length === 1) return points[0];

  const lengths = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const len = Math.hypot(points[i + 1].x - points[i].x, points[i + 1].z - points[i].z);
    lengths.push(len);
    total += len;
  }
  if (total <= 0) return points[0];

  let target = this._clamp01(t) * total;
  for (let i = 0; i < lengths.length; i++) {
    if (target <= lengths[i] || i === lengths.length - 1) {
      const localT = lengths[i] > 0 ? target / lengths[i] : 0;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * localT,
        z: points[i].z + (points[i + 1].z - points[i].z) * localT,
      };
    }
    target -= lengths[i];
  }

  return points[points.length - 1];
}

export function _nearestPointOnPolyline(polyline, target) {
  let best = polyline[0];
  let bestD = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i], b = polyline[i + 1];
    const abx = b.x - a.x, abz = b.z - a.z;
    const len2 = abx * abx + abz * abz;
    let t = len2 > 1e-9 ? ((target.x - a.x) * abx + (target.z - a.z) * abz) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = a.x + abx * t, pz = a.z + abz * t;
    const d = (target.x - px) ** 2 + (target.z - pz) ** 2;
    if (d < bestD) { bestD = d; best = { x: px, z: pz }; }
  }
  return best;
}

export function _lerpPoint(a, b, t) {
  const clamped = this._clamp01(t);
  return {
    x: a.x + (b.x - a.x) * clamped,
    z: a.z + (b.z - a.z) * clamped,
  };
}

export function _runoffOuterPoint(points, normals, index, side, width) {
  const p = points[index];
  const nm = normals[index];
  const halfWidth = this.trackWidth / 2;
  return {
    x: p.x + nm.nx * (halfWidth + width) * side,
    z: p.z + nm.nz * (halfWidth + width) * side,
  };
}

export function _ensureRunoffOuterPoint(points, normals, plan, index, side, width) {
  if (plan.outerPoints?.[index]) return;
  if (!(width > 0.05)) return;
  plan.outerPoints[index] = {
    ...this._runoffOuterPoint(points, normals, index, side, width),
    generated: true,
  };
}

export function _runoffElevationDrop(gradeProfile, distanceMeters, totalWidthMeters) {
  if (!gradeProfile) return 0;

  const distance = Math.max(0, distanceMeters);
  const totalWidth = Math.max(0.001, totalWidthMeters || distance);
  const crossSlope = Math.max(0, gradeProfile.crossSlope || 0);
  const maxDrop = gradeProfile.maxDropMeters ?? Infinity;

  if (gradeProfile.mode === 'engineered_runoff') {
    const shelfWidth = Math.max(0, gradeProfile.wallShelfWidthMeters || 1.5);
    const outerCorridorWidth = Math.max(0, gradeProfile.outerCorridorWidthMeters || 6.0);
    const swaleDepth = Math.max(0, gradeProfile.swaleDepthMeters || 0.8);
    const corridorExponent = Math.max(1, gradeProfile.curveExponent || 2.2);

    const shelfStart = Math.max(0, totalWidth - shelfWidth);
    const corridorStart = Math.max(0, shelfStart - outerCorridorWidth);
    const shallowDrop = Math.min(corridorStart * crossSlope, maxDrop);
    const shelfDrop = Math.min(shallowDrop + swaleDepth, maxDrop);

    if (distance <= corridorStart) {
      return Math.min(distance * crossSlope, shallowDrop);
    }
    if (distance <= shelfStart) {
      const span = Math.max(0.001, shelfStart - corridorStart);
      const t = Math.max(0, Math.min(1, (distance - corridorStart) / span));
      const eased = Math.pow(t, corridorExponent);
      return shallowDrop + (shelfDrop - shallowDrop) * eased;
    }
    return shelfDrop;
  }

  const totalDrop = Math.min(totalWidth * crossSlope, maxDrop);
  const normalized = Math.max(0, Math.min(1, distance / totalWidth));
  const eased = Math.pow(normalized, gradeProfile.curveExponent ?? 1);
  return {
    drop: totalDrop * eased,
  }.drop;
}

export function _applyOuterPointGrade(point, trackPoint, gradeProfile, distanceMeters, totalWidthMeters = distanceMeters) {
  if (!point || !gradeProfile) return point;
  const drop = this._runoffElevationDrop(gradeProfile, distanceMeters, totalWidthMeters);
  return {
    ...point,
    y: (trackPoint?.y ?? 0) - drop,
  };
}

export function _midpointTrackIndex(startIdx, endIdx, segmentLengths, cumulative, total) {
  const span = this._distanceAlongTrack(cumulative, total, startIdx, endIdx);
  const halfSpan = span / 2;
  let idx = startIdx;
  let distance = 0;
  for (let guard = 0; guard <= segmentLengths.length; guard++) {
    if (distance >= halfSpan) return idx;
    distance += segmentLengths[idx] || 5;
    idx = (idx + 1) % segmentLengths.length;
  }
  return startIdx;
}

export function _buildBandWidthControls(band, points, startIdx, endIdx, segmentLengths, cumulative, total) {
  if (!Array.isArray(band.widthPoints) || band.widthPoints.length === 0) return null;

  const spanDistance = Math.max(1, this._distanceAlongTrack(cumulative, total, startIdx, endIdx));
  const controls = band.widthPoints
    .map(widthPoint => {
      const idx = this._findNearestTrackIndex(points, widthPoint.point);
      if (idx < 0) return null;
      return {
        distance: Math.max(0, Math.min(spanDistance, this._distanceAlongTrack(cumulative, total, startIdx, idx))),
        widthMeters: Number(widthPoint.widthMeters) || 0,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.distance - b.distance);

  if (controls.length === 0) return null;
  return controls;
}

export function _sampleBandWidth(controls, fallbackWidth, distanceFromStart) {
  if (!Array.isArray(controls) || controls.length === 0) return fallbackWidth || 0;
  if (distanceFromStart <= controls[0].distance) return controls[0].widthMeters;

  for (let i = 1; i < controls.length; i++) {
    const prev = controls[i - 1];
    const next = controls[i];
    if (distanceFromStart <= next.distance) {
      const span = Math.max(0.001, next.distance - prev.distance);
      const t = (distanceFromStart - prev.distance) / span;
      return prev.widthMeters + (next.widthMeters - prev.widthMeters) * t;
    }
  }

  return controls[controls.length - 1].widthMeters;
}

export function _applyRunoffOverrides(points, normals, runoffPlan, runoffOverrides, segmentLengths, cumulative, total) {
  if (!Array.isArray(runoffOverrides) || runoffOverrides.length === 0) return;

  for (const override of runoffOverrides) {
    const side = override.side === -1 ? -1 : 1;
    const plan = runoffPlan.sides[side];
    if (!plan) continue;

    let apexIdx = this._findNearestTrackIndex(points, override.apexPoint);
    let startIdx = this._findNearestTrackIndex(points, override.startPoint);
    let endIdx = this._findNearestTrackIndex(points, override.endPoint);

    if (apexIdx < 0 && startIdx < 0 && endIdx < 0) continue;

    if (apexIdx >= 0 && (startIdx < 0 || endIdx < 0)) {
      const before = override.beforeMeters ?? 90;
      const after = override.afterMeters ?? 140;
      if (startIdx < 0) {
        startIdx = apexIdx;
        let backDistance = 0;
        while (backDistance < before) {
          const prevIdx = (startIdx - 1 + points.length) % points.length;
          backDistance += segmentLengths[prevIdx] || 5;
          startIdx = prevIdx;
        }
      }

      if (endIdx < 0) {
        endIdx = apexIdx;
        let forwardDistance = 0;
        while (forwardDistance < after) {
          forwardDistance += segmentLengths[endIdx] || 5;
          endIdx = (endIdx + 1) % points.length;
        }
      }
    }

    if (startIdx < 0 || endIdx < 0) continue;
    if (apexIdx < 0) apexIdx = this._midpointTrackIndex(startIdx, endIdx, segmentLengths, cumulative, total);
    if (override.barrierOnly === true && override.directBarrier === true) continue;

    const startToEnd = this._distanceAlongTrack(cumulative, total, startIdx, endIdx);
    const endToStart = this._distanceAlongTrack(cumulative, total, endIdx, startIdx);
    if (endToStart < startToEnd) {
      const tmp = startIdx;
      startIdx = endIdx;
      endIdx = tmp;
    }

    const spanDistance = Math.max(1, this._distanceAlongTrack(cumulative, total, startIdx, endIdx));
    const apexDistance = Math.max(
      0,
      Math.min(spanDistance, this._distanceAlongTrack(cumulative, total, startIdx, apexIdx))
    );
    const minWidth = override.edgeRunoffWidthMeters ?? 12;
    const singleOuterApex = override.outerEdgePoints?.length === 1
      ? override.outerEdgePoints[0]
      : null;
    const singleOuterStart = singleOuterApex
      ? this._runoffOuterPoint(points, normals, startIdx, side, minWidth)
      : null;
    const singleOuterEnd = singleOuterApex
      ? this._runoffOuterPoint(points, normals, endIdx, side, minWidth)
      : null;
    const barrierOnly = override.barrierOnly === true;
    const bandWidthControls = !barrierOnly && Array.isArray(override.bands)
      ? override.bands.map(band => this._buildBandWidthControls(band, points, startIdx, endIdx, segmentLengths, cumulative, total))
      : null;
    const overrideWidthControls = barrierOnly ? null : this._buildBandWidthControls(override, points, startIdx, endIdx, segmentLengths, cumulative, total);
    let idx = startIdx;
    let distanceFromStart = 0;
    for (let guard = 0; guard <= points.length; guard++) {
      let taper;
      if (apexDistance > 0 && distanceFromStart <= apexDistance) {
        taper = Math.sin((distanceFromStart / apexDistance) * (Math.PI / 2));
      } else if (spanDistance > apexDistance) {
        taper = Math.cos(((distanceFromStart - apexDistance) / (spanDistance - apexDistance)) * (Math.PI / 2));
      } else {
        taper = 1;
      }
      taper = this._clamp01(taper);

      let resolvedBands = null;
      let targetWidth = overrideWidthControls
        ? this._sampleBandWidth(overrideWidthControls, override.runoffWidthMeters, distanceFromStart)
        : minWidth + (override.runoffWidthMeters - minWidth) * taper;
      if (!barrierOnly && override.bands?.length >= 2) {
        resolvedBands = override.bands.map((band, bandIndex) => ({
          ...band,
          explicitSurface: band.surface != null,
          widthPoints: undefined,
          widthMeters: this._sampleBandWidth(bandWidthControls?.[bandIndex], band.widthMeters, distanceFromStart),
        })).filter(band => band.widthMeters > 0.05);
        targetWidth = resolvedBands.reduce((sum, band) => sum + band.widthMeters, 0);
      }

      if (!barrierOnly) {
        plan.widths[idx] = override.replaceExistingWidths
          ? targetWidth
          : Math.max(plan.widths[idx], targetWidth);
        if (resolvedBands?.length >= 1) {
          plan.bands[idx] = resolvedBands;
          plan.types[idx] = resolvedBands[0].surface || 'asphalt_runoff';
          plan.explicitSurfaces[idx] = resolvedBands.some(band => band.explicitSurface) ? 1 : 0;
        } else {
          plan.types[idx] = override.surface || 'asphalt_runoff';
          plan.explicitSurfaces[idx] = override.surface != null ? 1 : 0;
        }
      }
      plan.risk[idx] = Math.min(plan.risk[idx] || 0, override.risk ?? 0.08);
      plan.barrierTypes[idx] = override.barrierType;
      let gradeProfile = null;
      if (override.gradeToOuterEdge) {
        gradeProfile = {
          mode: override.elevationProfile || 'linear',
          crossSlope: Math.max(0, Number(override.crossSlope) || 0.06),
          maxDropMeters: Math.max(0, Number(override.maxOuterDropMeters) || 3.0),
          curveExponent: Math.max(1, Number(override.gradeCurveExponent) || 2.2),
          outerCorridorWidthMeters: Math.max(0, Number(override.outerCorridorWidthMeters) || 6.0),
          wallShelfWidthMeters: Math.max(0, Number(override.wallShelfWidthMeters) || 1.5),
          swaleDepthMeters: Math.max(0, Number(override.swaleDepthMeters) || 0.8),
        };
        plan.gradeProfiles[idx] = gradeProfile;
      }
      if (override.outerEdgePoints?.length >= 2) {
        // Project the track point onto the authored wall polyline. Arc-fraction
        // interpolation desynchronizes around tight corners (track arc and wall
        // arc advance at different rates), drifting the barrier tens of meters
        // off the surveyed line.
        plan.outerPoints[idx] = override.outerEdgePairing === 'progress'
          ? this._interpolatePolyline(override.outerEdgePoints, distanceFromStart / spanDistance)
          : this._nearestPointOnPolyline(override.outerEdgePoints, points[idx]);
      } else if (singleOuterApex) {
        if (apexDistance > 0 && distanceFromStart <= apexDistance) {
          plan.outerPoints[idx] = this._lerpPoint(singleOuterStart, singleOuterApex, distanceFromStart / apexDistance);
        } else if (spanDistance > apexDistance) {
          plan.outerPoints[idx] = this._lerpPoint(
            singleOuterApex,
            singleOuterEnd,
            (distanceFromStart - apexDistance) / (spanDistance - apexDistance)
          );
        } else {
          plan.outerPoints[idx] = singleOuterApex;
        }
      } else {
        // Authored runoff widths should also define the barrier envelope even when no
        // explicit outer-edge polyline was authored; otherwise the barrier repair pass
        // can shortcut inward through wide runoff sections.
        this._ensureRunoffOuterPoint(points, normals, plan, idx, side, targetWidth);
      }
      if (plan.outerPoints[idx] && gradeProfile) {
        plan.outerPoints[idx] = this._applyOuterPointGrade(
          plan.outerPoints[idx],
          points[idx],
          gradeProfile,
          targetWidth,
          targetWidth
        );
      }
      if (override.protected) plan.protected[idx] = 1;

      if (idx === endIdx) break;
      distanceFromStart += segmentLengths[idx] || 5;
      idx = (idx + 1) % points.length;
    }
  }
}
