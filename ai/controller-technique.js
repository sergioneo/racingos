import { findNearestWaypoint } from './waypoints.js';
import { findClosestBarrier } from './racing-line.js';

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

export function _computeExitConfidence(car, state) {
    const cfg = this.racingLine.exitThrottleConfig || {};
    const speed = state.speed || 0;
    const activeZone = state.exitingCorner || state.meta?.cornerPhase === 'exit' ||
      (state.speedError > 5 && state.maxCurvAhead < 0.006);
    const absLat = Math.abs(state.lateralError || 0);
    const absPrevLat = Math.abs(state.previousLateralError ?? state.lateralError ?? 0);
    const lateralErrorDelta = state.lateralErrorDelta ?? (absLat - absPrevLat);
    const lateralErrorShrinking = lateralErrorDelta < -0.04 || absLat < (cfg.lateralGoodMeters ?? 1.0);

    const yawTolerance = (cfg.yawToleranceBase ?? 0.65) + speed * (cfg.yawToleranceSpeedScale ?? 0.009);
    const yawStable = (state.yawError || 0) < yawTolerance;

    const steeringTolerance = cfg.steeringUnwindTolerance ?? 0.015;
    const steeringUnwinding = state.steerMag <= state.previousSteerMag + steeringTolerance
      || state.steerMag < (cfg.lowSteerSafe ?? 0.08);

    const currentWallDist = this.nearestBarrierDist;
    const currentWallMinimum = cfg.currentWallMinimum ?? 6.0;
    const wallMarginSafe = currentWallDist > currentWallMinimum;

    const projected = activeZone || cfg.projectOutsideExitZones
      ? this._projectExitPath(car, state)
      : { minWallDistance: Infinity, minWallTime: 0, maxLineError: 0, maxLineErrorTime: 0 };
    const requiredMargin = cfg.projectedWallMargin ?? (4.5 + Math.min(2.5, speed / 45));
    const projectedWallSafe = projected.minWallDistance > requiredMargin;

    const lineLimit = this._exitLineErrorLimit(state.meta, cfg);
    const lineSafe = absLat < lineLimit;
    const projectedLineLimit = cfg.projectedLineLimit ?? (lineLimit + 0.75);
    const projectedLineSafe = projected.maxLineError < projectedLineLimit;

    const nextBrake = this._distanceToNextBrakeZone(state);
    const requiredNextPhaseDistance = cfg.nextPhaseTimeHorizon
      ? speed * cfg.nextPhaseTimeHorizon
      : speed * 1.2;
    const nextPhaseSafe = nextBrake.distance > Math.max(cfg.minNextBrakeDistance ?? 35, requiredNextPhaseDistance);

    const safetyGate = wallMarginSafe && projectedWallSafe;
    const performanceGate = lineSafe && projectedLineSafe && yawStable && lateralErrorShrinking && nextPhaseSafe;
    const steeringScore = steeringUnwinding ? 1 : 0.55;
    const lineScore = clamp01(1 - absLat / Math.max(0.1, lineLimit));
    const projectedLineScore = clamp01(1 - projected.maxLineError / Math.max(0.1, projectedLineLimit));
    const yawScore = clamp01(1 - (state.yawError || 0) / Math.max(0.1, yawTolerance));
    const nextPhaseScore = clamp01((nextBrake.distance - requiredNextPhaseDistance) / Math.max(20, requiredNextPhaseDistance));
    const performanceGateScore = (
      lineScore * 0.30 +
      projectedLineScore * 0.30 +
      yawScore * 0.20 +
      (lateralErrorShrinking ? 1 : 0) * 0.10 +
      steeringScore * 0.05 +
      nextPhaseScore * 0.05
    );
    const value = safetyGate && performanceGate ? performanceGateScore : 0;

    return {
      value,
      activeZone,
      lateralError: state.lateralError,
      lateralErrorDelta,
      lateralErrorShrinking,
      yawError: state.yawError,
      yawStable,
      yawTolerance,
      steeringDelta: state.steerMag - state.previousSteerMag,
      steeringUnwinding,
      projectedWallDistance: projected.minWallDistance,
      projectedWallTime: projected.minWallTime,
      projectedWallSafe,
      requiredProjectedWallMargin: requiredMargin,
      projectedLineError: projected.maxLineError,
      projectedLineErrorTime: projected.maxLineErrorTime,
      projectedLineLimit,
      projectedLineSafe,
      lineErrorLimit: lineLimit,
      lineSafe,
      currentWallDistance: currentWallDist,
      wallMarginSafe,
      safetyGate,
      performanceGate,
      performanceGateScore,
      distanceToNextBrake: nextBrake.distance,
      nextBrakeWaypoint: nextBrake.waypoint,
      nextBrakeReason: nextBrake.reason,
      requiredNextPhaseDistance,
      nextPhaseSafe,
    };
  }

export function _projectExitPath(car, state) {
    const horizons = this.racingLine.exitThrottleConfig?.projectionHorizons || [0.25, 0.5, 0.75, 1.0];
    const yawRate = car.angularVelocity || 0;
    let minWallDistance = Infinity;
    let minWallTime = 0;
    let maxLineError = 0;
    let maxLineErrorTime = 0;

    for (const t of horizons) {
      let x, z;
      if (Math.abs(yawRate) < 0.001) {
        x = car.position.x + Math.cos(car.angle) * state.speed * t;
        z = car.position.z + Math.sin(car.angle) * state.speed * t;
      } else {
        const radius = state.speed / yawRate;
        const nextAngle = car.angle + yawRate * t;
        x = car.position.x + radius * (Math.sin(nextAngle) - Math.sin(car.angle));
        z = car.position.z - radius * (Math.cos(nextAngle) - Math.cos(car.angle));
      }
      const dist = this.barriers ? findClosestBarrier(x, z, this.barriers).dist : Infinity;
      if (dist < minWallDistance) {
        minWallDistance = dist;
        minWallTime = t;
      }
      const lineError = this._projectedLineError(x, z);
      if (lineError > maxLineError) {
        maxLineError = lineError;
        maxLineErrorTime = t;
      }
    }

    return { minWallDistance, minWallTime, maxLineError, maxLineErrorTime };
  }

export function _projectedLineError(x, z) {
    const idx = findNearestWaypoint(x, z, this.racingLine, this.currentWaypoint);
    const waypoints = this.racingLine.waypoints;
    const n = waypoints.length;
    if (!n) return Infinity;

    let minDist = Infinity;
    for (let offset = -2; offset <= 2; offset++) {
      const aIdx = (idx + offset + n) % n;
      const bIdx = (aIdx + 1) % n;
      const a = waypoints[aIdx];
      const b = waypoints[bIdx];
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      const t = lenSq > 0
        ? clamp01(((x - a.x) * dx + (z - a.z) * dz) / lenSq)
        : 0;
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      minDist = Math.min(minDist, Math.hypot(x - px, z - pz));
    }
    return minDist;
  }

export function _exitLineErrorLimit(meta, cfg) {
    if (cfg.lineErrorLimits?.[meta?.cornerType || 'straight'] !== undefined) {
      return cfg.lineErrorLimits[meta?.cornerType || 'straight'];
    }
    if (meta?.cornerType === 'chicane') return 0.8;
    if (meta?.cornerType === 'sweeper') return 1.2;
    if (meta?.cornerType === 'medium') return 1.5;
    return 2.0;
  }

export function _distanceToNextBrakeZone(state) {
    const n = this.racingLine.waypoints.length;
    const maxScan = state.speed * 1.8 + 120;
    let dist = 0;
    let prevSpeed = state.targetSpeed || state.speed || 0;
    for (let k = 1; k < n && dist < maxScan; k++) {
      const prevIdx = (this.currentWaypoint + k - 1) % n;
      const idx = (this.currentWaypoint + k) % n;
      dist += this.racingLine.segmentLengths[prevIdx] || 5;
      const target = this.racingLine.targetSpeeds[idx] || prevSpeed;
      const meta = this.racingLine.waypointMeta[idx] || {};
      if (target < prevSpeed - 6) {
        return { distance: dist, waypoint: idx, reason: 'speed_drop' };
      }
      if (dist > 20 && meta.cornerPhase === 'entry' && Math.abs(this.racingLine.curvatures[idx] || 0) > 0.006) {
        return { distance: dist, waypoint: idx, reason: 'corner_entry' };
      }
      prevSpeed = target;
    }
    return { distance: Infinity, waypoint: null, reason: 'none' };
  }
  
export function calculateSteering(car) {
    const wp = this.racingLine.waypoints;
    const n = wp.length;
    const speed = car.getSpeed();
    const curv = Math.abs(this.racingLine.curvatures[this.currentWaypoint] || 0);
    const meta = this.racingLine.waypointMeta[this.currentWaypoint];

    // --- Compute far target (standard speed-based lookahead) ---
    const lookaheadCfg = this.cfg.lookahead || {};
    const curvReduce = Math.max(
      lookaheadCfg.curvatureMinScale ?? 0.75,
      1 / (1 + curv * (lookaheadCfg.curvatureScale ?? 15))
    );
    const speedLookahead = Math.min(
      lookaheadCfg.max ?? 90,
      Math.max(lookaheadCfg.min ?? 25, speed * (lookaheadCfg.speedScale ?? 0.9))
    );
    let lookAheadDist = speedLookahead * curvReduce;
    const trailBrakeEntry = this.trailBrakeEntry;
    const trailBrakeBeforeApex = false; // Telemetry-only until behavior passes headless validation.

    if (meta && meta.cornerType === 'sweeper') {
      lookAheadDist *= lookaheadCfg.sweeperScale ?? 1.2;
    }
    if ((meta?.wallRisk || 0) > (lookaheadCfg.wallRiskThreshold ?? 0.45)) {
      lookAheadDist *= lookaheadCfg.nearWallScale ?? 1.0;
    }
    if (trailBrakeBeforeApex) {
      lookAheadDist = Math.min(lookAheadDist, speedLookahead * curvReduce * 0.75);
    }

    // Clamp lookahead to chicane gate if active (consultant recommendation #3)
    let maxLookIdx = -1;
    let nearWeight = 0;
    if (this.activeChicane !== null) {
      const chicane = this.chicaneGates[this.activeChicane];
      const gate = chicane.gates[this.chicanePhase];
      if (gate) {
        maxLookIdx = gate.maxTargetIdx % n;
        nearWeight = gate.nearWeight;
      }
    }

    let lookIdx = this.currentWaypoint;
    let distAccum = 0;
    while (distAccum < lookAheadDist && distAccum < 150) {
      const nextIdx = (lookIdx + 1) % n;
      // Don't let far target skip past the current chicane gate
      if (maxLookIdx >= 0) {
        const distToMax = ((maxLookIdx - this.currentWaypoint) + n) % n;
        const distToNext = ((nextIdx - this.currentWaypoint) + n) % n;
        if (distToNext > distToMax) break;
      }
      distAccum += this.racingLine.segmentLengths[lookIdx];
      lookIdx = nextIdx;
      if (lookIdx === this.currentWaypoint) break;
    }

    // Far target point with lateral offset
    const farTarget = wp[lookIdx];
    const nextLookIdx = (lookIdx + 1) % n;
    const tdx = wp[nextLookIdx].x - farTarget.x;
    const tdz = wp[nextLookIdx].z - farTarget.z;
    const tLen = Math.sqrt(tdx * tdx + tdz * tdz) || 1;
    const perpX = -tdz / tLen;
    const perpZ = tdx / tLen;
    const farX = farTarget.x + perpX * this.lateralOffset;
    const farZ = farTarget.z + perpZ * this.lateralOffset;

    let steerX = farX;
    let steerZ = farZ;

    // --- Blend with near target for chicanes (consultant recommendation #2) ---
    if (this.activeChicane !== null && nearWeight > 0) {
      const chicane = this.chicaneGates[this.activeChicane];
      const gate = chicane.gates[this.chicanePhase];
      if (gate) {
        const nearX = gate.x;
        const nearZ = gate.z;
        steerX = nearWeight * nearX + (1 - nearWeight) * farX;
        steerZ = nearWeight * nearZ + (1 - nearWeight) * farZ;
      }
    }

    let trailBrakeApexBias = 0;
    if (trailBrakeBeforeApex && trailBrakeEntry.info?.apexPoint) {
      trailBrakeApexBias = 0.2;
      steerX = (1 - trailBrakeApexBias) * steerX + trailBrakeApexBias * trailBrakeEntry.info.apexPoint.x;
      steerZ = (1 - trailBrakeApexBias) * steerZ + trailBrakeApexBias * trailBrakeEntry.info.apexPoint.z;
    }

    const dx = steerX - car.position.x;
    const dz = steerZ - car.position.z;
    const targetAngle = Math.atan2(dz, dx);
    let angleError = targetAngle - car.angle;
    while (angleError > Math.PI) angleError -= 2 * Math.PI;
    while (angleError < -Math.PI) angleError += 2 * Math.PI;

    // Curvature feedforward
    const lookCurv = this.racingLine.signedCurvatures[lookIdx] || 0;
    const ffGain = 1.5 + Math.min(1.0, speed / 70);
    const feedForward = ffGain * Math.atan(3.6 * lookCurv);

    // Lateral error correction — pull the car back toward the racing line.
    // Compute signed perpendicular distance from car to the racing line
    // at the nearest waypoint. Positive = car is to the left of the line.
    const cwp = this.currentWaypoint;
    const nearPt = wp[cwp];
    const nextPt = wp[(cwp + 1) % n];
    const lineDx = nextPt.x - nearPt.x;
    const lineDz = nextPt.z - nearPt.z;
    const lineLen = Math.sqrt(lineDx * lineDx + lineDz * lineDz) || 1;
    // Perpendicular (left-pointing normal of the line direction)
    const perpNx = -lineDz / lineLen;
    const perpNz = lineDx / lineLen;
    // Signed distance: positive = car is on the left side of the line
    const carDx = car.position.x - nearPt.x;
    const carDz = car.position.z - nearPt.z;
    const lateralError = carDx * perpNx + carDz * perpNz;

    // Lateral correction gain — only activates above a dead zone (2m) to
    // prevent oscillation from small tracking errors on fast sections.
    // Stronger at low speed (where the car can actually correct), gentle
    // at high speed (where small corrections cause instability).
    const absLatErr = Math.abs(lateralError);
    let lateralCorrection = 0;
    if (absLatErr > 2) {
      const speedScale = Math.max(0.65, speed / 45);
      let Kl = 0.045 / speedScale;

      // When the car is wide near a wall, the pure-pursuit angle can still be
      // nearly straight ahead. Bias steering back toward the line before the
      // wall-ahead brake has to save the car.
      if (this.nearestBarrierDist < 8) {
        const wallGain = 1 + Math.min(1.5, (8 - this.nearestBarrierDist) / 4);
        Kl *= wallGain;
      }
      if (meta?.wallRisk > 0.2) {
        Kl *= 1 + meta.wallRisk;
      }

      lateralCorrection = -Kl * (lateralError - Math.sign(lateralError) * 1.5);
      lateralCorrection = Math.max(-0.7, Math.min(0.7, lateralCorrection));
    }

    // PD / hybrid controller
    let Kp = this.recoveryMode ? 2.5 : 2.0;
    const speedFactor = Math.min(1, speed / 20);
    const Kd = 0.4 * speedFactor;

    if (this.inChicaneTransition) Kp *= 0.9;
    if (meta && meta.cornerType === 'sweeper') Kp *= 0.80;

    let controllerMode = this.racingLine.steeringController || 'purePursuit';
    let headingError = angleError;
    let stanleyCorrection = 0;
    let yawDamping = Kd * car.angularVelocity;

    if (controllerMode === 'hybridStanley' && !this.recoveryMode) {
      const cfg = this.racingLine.steeringConfig || {};
      const targetIdx = Math.min((cwp + (cfg.headingLookaheadWaypoints || 3)) % n, n - 1);
      const headingPt = wp[targetIdx];
      const headingNext = wp[(targetIdx + 1) % n];
      const pathHeading = Math.atan2(headingNext.z - headingPt.z, headingNext.x - headingPt.x);
      headingError = pathHeading - car.angle;
      while (headingError > Math.PI) headingError -= 2 * Math.PI;
      while (headingError < -Math.PI) headingError += 2 * Math.PI;

      let stanleyGain = cfg.stanleyGain ?? 1.1;
      if (meta?.cornerPhase === 'exit') stanleyGain *= cfg.exitGainScale ?? 0.75;
      if (meta?.wallRisk > 0.2 || this.nearestBarrierDist < 7) stanleyGain *= cfg.wallGainScale ?? 0.65;

      const deadband = cfg.deadband ?? 0.8;
      const effectiveLat = Math.abs(lateralError) > deadband
        ? lateralError - Math.sign(lateralError) * deadband
        : 0;
      stanleyCorrection = -Math.atan((stanleyGain * effectiveLat) / (speed + (cfg.speedSoftening ?? 18)));
      const stanleyLimit = cfg.stanleyLimit ?? 0.28;
      stanleyCorrection = Math.max(-stanleyLimit, Math.min(stanleyLimit, stanleyCorrection));

      Kp = cfg.headingKp ?? 1.25;
      if (this.inChicaneTransition) Kp *= cfg.chicaneHeadingScale ?? 0.85;
      yawDamping = (cfg.yawDamping ?? 0.34) * speedFactor * car.angularVelocity;
    }

    // In chicanes, add steering rate limiting (consultant recommendation #4)
    let steerCmd = feedForward + Kp * headingError + lateralCorrection + stanleyCorrection - yawDamping;
    steerCmd = Math.max(-1, Math.min(1, steerCmd));

    if (this.activeChicane !== null) {
      const maxSteerRate = this.racingLine.chicaneSteerRate || 3.0;
      const prevSteer = this._lastSteerCmd || 0;
      const maxDelta = maxSteerRate * (this._dt || 1 / 60);
      steerCmd = Math.max(prevSteer - maxDelta, Math.min(prevSteer + maxDelta, steerCmd));
    }
    this._lastSteerCmd = steerCmd;

    this.lastSteeringDebug = {
      lookIdx,
      lookAheadDist,
      lookDistance: distAccum,
      steerX,
      steerZ,
      angleError,
      feedForward,
      lateralError,
      lateralCorrection,
      headingError,
      stanleyCorrection,
      controllerMode,
      steerCmd,
      trailBrakeLookaheadActive: trailBrakeBeforeApex,
      trailBrakeApexBias,
    };

    return steerCmd;
  }
