export function _runoffActivationForCorner(i, corner, segmentLengths, preEntryStart = 50) {
  if (!corner) return 0;

  const signedDistance = this._signedDistanceFromCornerStart(i, corner, segmentLengths);
  if (signedDistance < -preEntryStart) return 0;

  const apexDistance = Math.max(20, this._distanceToCornerApex(i, corner, segmentLengths));
  const progress = this._clamp01((signedDistance + preEntryStart) / (preEntryStart + apexDistance));
  return progress * progress * (3 - 2 * progress);
}

export function _smoothRunoffPlanWidths(widths, segmentLengths, windowDistance = 60) {
  const n = widths.length;
  const smoothed = new Float64Array(n);

  for (let i = 0; i < n; i++) {
    let sum = widths[i];
    let weight = 1;

    for (const direction of [1, -1]) {
      let scanned = 0;
      for (let step = 1; step < n && scanned < windowDistance; step++) {
        const idx = (i + direction * step + n) % n;
        const segIdx = direction > 0 ? (idx - 1 + n) % n : idx;
        scanned += segmentLengths[segIdx] || 5;
        const t = this._clamp01(1 - scanned / windowDistance);
        if (t <= 0) continue;
        sum += widths[idx] * t;
        weight += t;
      }
    }

    smoothed[i] = sum / weight;
  }

  return smoothed;
}

export function _limitRunoffPlanForNearbyTrack(points, normals, runoffPlan) {
  const n = points.length;
  const halfWidth = this.trackWidth / 2;

  for (const side of [1, -1]) {
    const plan = runoffPlan.sides[side];
    for (let i = 0; i < n; i++) {
      if (plan.protected?.[i]) continue;

      const p = points[i];
      const nm = normals[i];
      const bx = p.x + nm.nx * (halfWidth + plan.widths[i]) * side;
      const bz = p.z + nm.nz * (halfWidth + plan.widths[i]) * side;
      let minDist = Infinity;

      for (let j = 0; j < n; j++) {
        const idxDiff = Math.min(Math.abs(j - i), n - Math.abs(j - i));
        if (idxDiff < 30) continue;

        const op = points[j];
        const dist = Math.hypot(bx - op.x, bz - op.z);
        if (dist < minDist) minDist = dist;
      }

      if (minDist < 25) {
        const maxRunoff = Math.max(2, minDist - halfWidth - 3);
        plan.widths[i] = Math.min(plan.widths[i], maxRunoff);
      }
    }
  }
}

export function buildRunoffPlan(points, normals, curvature, speeds, corners, trackType = 'permanent', runoffOverrides = [], wallGapLeft = null, wallGapRight = null) {
  const n = points.length;
  const { segmentLengths, cumulative, total } = this._buildCumulativeDistances(points);
  const isStreet = trackType === 'street';
  const minRunoff = isStreet ? 3 : 4;
  const maxRunoff = isStreet ? 16 : 32;
  const runoffPlan = {
    trackType,
    speedSource: speeds?.source || null,
    sides: {
      1: { widths: new Float64Array(n), types: new Array(n), explicitSurfaces: new Uint8Array(n), risk: new Float64Array(n), barrierTypes: new Uint8Array(n), protected: new Uint8Array(n), outerPoints: new Array(n), bands: new Array(n), gradeProfiles: new Array(n) },
      [-1]: { widths: new Float64Array(n), types: new Array(n), explicitSurfaces: new Uint8Array(n), risk: new Float64Array(n), barrierTypes: new Uint8Array(n), protected: new Uint8Array(n), outerPoints: new Array(n), bands: new Array(n), gradeProfiles: new Array(n) }
    }
  };

  for (const side of [1, -1]) {
    const plan = runoffPlan.sides[side];
    for (let i = 0; i < n; i++) {
      const approachSpeed = this._scanSpeedWindow(speeds, segmentLengths, i, 200, -1, 'max');
      const cornerSpeed = this._scanSpeedWindow(speeds, segmentLengths, i, 150, 1, 'min');
      const brakingDelta = Math.max(0, approachSpeed - cornerSpeed);
      const forwardCurvature = this._scanMaxCurvatureAhead(curvature, segmentLengths, i, 90);
      const escapeCorner = this._findEscapeCorner(i, corners, segmentLengths, 160);
      const isOutside = escapeCorner ? side !== escapeCorner.direction : false;
      const activation = this._runoffActivationForCorner(i, escapeCorner, segmentLengths, isStreet ? 45 : 60);

      const brakingRisk = this._clamp01((brakingDelta - 70) / 150);
      const kineticRisk = this._clamp01((approachSpeed - 180) / 150);
      const curvatureRisk = this._clamp01((forwardCurvature - 0.008) / 0.06);
      const outsideRisk = isOutside ? 1.0 : 0.35;
      const hybridBoost = brakingDelta > 115 && approachSpeed > 255 ? 1.35 : 1.0;
      const rawRisk = (
        0.45 * brakingRisk +
        0.30 * kineticRisk +
        0.15 * curvatureRisk +
        0.10 * outsideRisk
      ) * hybridBoost;
      const targetRisk = this._clamp01(rawRisk);
      const risk = this._clamp01(targetRisk * activation);

      plan.risk[i] = risk;
      plan.widths[i] = this._lerp(minRunoff, maxRunoff, risk);
      if (risk > 0.42 || (isStreet && risk > 0.28)) {
        plan.types[i] = 'asphalt_runoff';
      } else if (!isStreet && isOutside && risk > 0.22 && cornerSpeed < 170) {
        plan.types[i] = 'gravel';
      } else {
        plan.types[i] = isStreet ? 'asphalt' : 'grass';
      }
    }

    plan.widths = this._smoothRunoffPlanWidths(plan.widths, segmentLengths, 70);
  }

  this._applyRunoffOverrides(points, normals, runoffPlan, runoffOverrides, segmentLengths, cumulative, total);
  this._applyWallGapOverrides(runoffPlan, wallGapLeft, wallGapRight);
  this._limitRunoffPlanForNearbyTrack(points, normals, runoffPlan);
  return runoffPlan;
}

export function _applyWallGapOverrides(runoffPlan, wallGapLeft, wallGapRight) {
  const gapArrays = { 1: wallGapLeft, [-1]: wallGapRight };
  for (const side of [1, -1]) {
    const gaps = gapArrays[side];
    if (!gaps) continue;
    const plan = runoffPlan.sides[side];
    for (let i = 0; i < gaps.length && i < plan.widths.length; i++) {
      if (gaps[i] > 0 && !plan.outerPoints?.[i]) {
        plan.widths[i] = gaps[i];
        plan.protected[i] = 1;
      }
    }
  }
}
