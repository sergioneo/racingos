import { findClosestBarrier } from './racing-line.js';
import { findNearestWaypoint } from './waypoints.js';
import * as avoidanceMethods from './avoidance.js';
import * as recoveryMethods from './recovery.js';
import * as techniqueMethods from './controller-technique.js';
import { AI_WET_CONTROL } from '../physics/constants.js';
import { getSpatialAwareness, AWARENESS_STATES } from '../race/spatial-awareness.js';
import { DEFAULT_CONTROLLER_CONFIG, mergeConfig, runtimeCorneringLimit } from './controller-config.js';
import { computeWetControl } from './wet-control.js';
import * as controllerGeometryMethods from './controller-geometry.js';

// ==================== AIDriver ====================

// SOC below which the AI engages RECHARGE (lift-and-coast harvest) — but only
// when it is NOT attacking or defending, since those need deployment. With the
// 2026 MEDIUM economy sustaining ~40-56% SOC, this is a recovery safety net that
// fires mainly after sustained OVERTAKE use, not in clean running.
export const AI_RECHARGE_SOC_PCT = 20;

export function shouldAIRecharge(batteryPct, { overtake = false, defensive = false, overtakeState = null } = {}) {
  if (overtake || defensive) return false;
  if (overtakeState === 'committing' || overtakeState === 'alongside') return false;
  return batteryPct < AI_RECHARGE_SOC_PCT;
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

// Opening-lap lane model (Part A). Cars hold their real grid corridor and only
// ease toward the racing line through a genuinely clear gap ahead — never
// collapse single-file onto the line, never move into occupied space. Grid order
// is NOT protected: a blocked car fans to open air to pass before T1.
const START = {
  maxDistance: 600,   // m of lap-1 distance the lane model governs
  holdGap: 16,        // m; a car closer than this ahead means the path is blocked
  convergeRate: 1.1,  // per-second easing of lane->line when the path ahead is clear
  fanRate: 2.5,       // m/s lateral drift toward open air when blocked
  laneMax: 5.5,       // m max |lane| offset (further bounded by barrier room)
  queueDecel: 20,     // m/s^2 braking margin for traffic-aware queue braking into T1
};

export class AIDriver {
  constructor(racingLine, personality, barrierColliders = null) {
    this.racingLine = racingLine;
    this.personality = personality;
    this.barriers = barrierColliders;
    this.cfg = mergeConfig(DEFAULT_CONTROLLER_CONFIG, racingLine.controllerConfig);

    this.currentWaypoint = 0;
    this.lateralOffset = 0;
    this.targetLateralOffset = 0;

    this.overtakeState = 'following';
    this.overtakeTimer = 0;
    this.overtakeTarget = null;
    this.overtakeAllowed = true; // false only under yellow/blue lockout (set each tick)

    this.closestAheadDist = Infinity;
    this.closestAheadSpeed = Infinity;
    this.closestBehindDist = Infinity;
    this.closeTrafficAvoidanceSide = 0;
    this.closeTrafficAvoidanceTimer = 0;
    this.spatialAwareness = null;

    this.currentMistake = null;
    this.lastMistakeTime = -10; // Step 2.3: Mistake cooldown

    this.recoveryMode = false;
    this.nearestBarrierDist = Infinity;
    this.previousThrottle = 0;
    this.benchmarkMode = false;

    // Step 2.5: Side-by-side car awareness
    this.carAlongsideLeft = false;
    this.carAlongsideRight = false;

    // Recovery state machine
    this.recoveryState = 'NORMAL'; // NORMAL, OFF_TRACK, RECOVERING, REJOINING
    this.recoveryTimer = 0;
    this.stuckTimer = 0;
    this.reverseTimer = 0;

    // Chicane gate system — staged targets for chicane navigation
    this.chicaneGates = this._buildChicaneGates();
    this.cornerEntryInfo = this._buildCornerEntryInfo();
    this.trailBrakeEntry = null;
    this.activeChicane = null;   // index into chicaneGates, or null
    this.chicanePhase = 0;       // current gate index within active chicane
    const metaEntries = racingLine.waypointMeta || [];
    const riskyMetaCount = metaEntries.filter(meta => (meta.wallRisk || 0) > 0.08).length;
    const maxWallRisk = metaEntries.reduce((max, meta) => Math.max(max, meta.wallRisk || 0), 0);
    this.denseWallRiskTrack =
      riskyMetaCount / Math.max(1, metaEntries.length || 1) > 0.1 ||
      maxWallRisk > 0.4;

    // Race start launch parameters
    const baseReaction = 0.18 + (1 - this.personality.skillLevel) * 0.12;
    const jitter = (Math.random() - 0.5) * 0.10;
    this.launchReactionTime = Math.max(0.15, baseReaction + jitter);
    this.launchTimer = 0;
    this.hasLaunched = false;
    this.startPhaseDistance = 0;
    this.startPhaseLateralBias = 0;
    this.lastWaypointJump = 0;
    this.steerSaturationTime = 0;
    this.steerSaturationSectionTime = 0;
  }

  update(car, allCars, dt, context = {}) {
    this._dt = dt;
    const benchmarkMode = context.benchmarkMode || this.benchmarkMode || false;
    this.benchmarkMode = benchmarkMode;

    // Track accumulated time for mistake cooldowns
    this.time = (this.time || 0) + dt;

    // Calculate trackForwardDot for orientation awareness
    this.updateTrackForwardDot(car);

    // Recovery state machine - DISABLED for now
    // The basic recovery system needs more work
    // Using headless teleport as fallback for now
    /*
    if (this.recoveryState !== 'NORMAL') {
      return this.updateRecovery(car, allCars, dt, context);
    }
    
    this.checkRecoveryEntry(car, dt);
    
    if (this.recoveryState !== 'NORMAL') {
      return this.updateRecovery(car, allCars, dt, context);
    }
    */
    
    // Find position on racing line
    const previousWaypoint = this.currentWaypoint;
    this.currentWaypoint = findNearestWaypoint(
      car.position.x, 
      car.position.z, 
      this.racingLine, 
      this.currentWaypoint
    );
    const rawWaypointDelta = Math.abs(this.currentWaypoint - previousWaypoint);
    this.lastWaypointJump = Math.min(rawWaypointDelta, this.racingLine.waypoints.length - rawWaypointDelta);
    
    // Update chicane phase tracking
    this._updateChicanePhase();

    // Compute lateral deviation from racing line for chicane speed reduction
    const nearWpPos = this.racingLine.waypoints[this.currentWaypoint];
    const latDeviation = Math.sqrt(
      (car.position.x - nearWpPos.x) ** 2 + (car.position.z - nearWpPos.z) ** 2
    );

    // Get target speed — recompute backward pass from the car's actual
    // position to compensate for coarse waypoint spacing. Without this,
    // the AI doesn't see braking zones until it's past the waypoint.
    const n = this.racingLine.waypoints.length;
    const speed = car.getSpeed();
    const lineTargetSpeed = this.racingLine.targetSpeeds[this.currentWaypoint];
    const carTargetSpeedMultiplier = this.personality.carPerformance?.targetSpeed ?? 1.0;
    const wetControl = computeWetControl(context.weather, car.tireCompound, this.personality.skillLevel);
    let targetSpeed = lineTargetSpeed * carTargetSpeedMultiplier;
    let targetSpeedBeforeFloor = lineTargetSpeed;
    let runtimeTargetFloor = lineTargetSpeed;
    let runtimeTargetFloorApplied = false;
    let runtimeTargetFloorMode = 'none';
    let firstCornerTargetFloor = 0;
    let firstCornerTargetFloorApplied = false;
    // Runtime braking anticipation — pure physics, no conservative padding.
    // brakingMargins and wallRiskBraking removed: the racing line's backward
    // pass already solved the braking ramp; multiplying wpSpeed down causes the
    // controller to brake earlier and harder than the profile requires.
    // The turn-in curvature scan is kept: at 350 km/h the car covers a 5m
    // waypoint gap in ~50ms, not enough to react to profile drops without an
    // early signal from upcoming curvature.
    let distAhead = 0;
    let brakingDistanceRemaining = null;
    let predictedStoppingDistance = null;
    let brakingTargetSpeed = null;
    for (let k = 1; k <= 30; k++) {
      const prevIdx = (this.currentWaypoint + k - 1) % n;
      const idx = (this.currentWaypoint + k) % n;
      distAhead += this.racingLine.segmentLengths[prevIdx];
      const profileWpSpeed = this.racingLine.targetSpeeds[idx];
      let wpSpeed = profileWpSpeed;

      wpSpeed *= wetControl.brakingSpeedMultiplier;

      // Turn-in scan: look 30m past each lookahead waypoint to find the max
      // curvature approaching. Caps wpSpeed so the car isn't still at straight-
      // line speed when it hits high curvature.
      const upMeta = this.racingLine.waypointMeta[idx];
      let maxUpCurv = Math.abs(this.racingLine.curvatures[idx] || 0);
      let scanD = 0;
      for (let j = 1; j <= 6 && scanD < 30; j++) {
        const si = (idx + j) % n;
        scanD += this.racingLine.segmentLengths[(idx + j - 1) % n];
        const c = Math.abs(this.racingLine.curvatures[si] || 0);
        if (c > maxUpCurv) maxUpCurv = c;
      }
      const prevTgt = targetSpeed;
      if (maxUpCurv > 0.002) {
        const maxTurnInSpeed = runtimeCorneringLimit(maxUpCurv, upMeta, this.denseWallRiskTrack, this.cfg);
        const turnInFloor = profileWpSpeed * (this.cfg.turnInLimit?.profileFloor ?? 0);
        wpSpeed = Math.min(wpSpeed, Math.max(maxTurnInSpeed, turnInFloor));
      }

      const decel = (this.cfg.decel.base + this.cfg.decel.aeroScale * (wpSpeed / 97) * (wpSpeed / 97)) * wetControl.decelMultiplier;
      if (speed > wpSpeed && brakingDistanceRemaining === null) {
        brakingDistanceRemaining = distAhead;
        predictedStoppingDistance =
          ((speed * speed - wpSpeed * wpSpeed) / Math.max(0.1, 2 * decel)) *
          wetControl.brakingDistanceMultiplier;
        brakingTargetSpeed = wpSpeed;
      }
      const effectiveDistAhead = distAhead / wetControl.brakingDistanceMultiplier;
      const allowable = Math.sqrt(wpSpeed * wpSpeed + 2 * decel * effectiveDistAhead);
      if (allowable < targetSpeed) {
        targetSpeed = allowable;
      }
    }

    // Compute deviation from racing line
    const nearWp = this.racingLine.waypoints[this.currentWaypoint];
    const devX = car.position.x - nearWp.x;
    const devZ = car.position.z - nearWp.z;
    const deviation = Math.sqrt(devX * devX + devZ * devZ);

    // Per-waypoint risk metadata (precomputed for pace/overtaking decisions)
    const meta = this.racingLine.waypointMeta[this.currentWaypoint];
    const cornerEntryInfo = this.cornerEntryInfo[this.currentWaypoint] || null;
    let trailBrakeEntryActive = false;
    let trailBrakeProgress = 0;
    let trailBrakeTargetFloor = 0;
    let trailBrakeBrakeCap = null;
    let trailBrakeReleaseActive = false;
    let trailBrakeSuppressRecovery = false;

    // Corner type specific behavior
    // The precomputed speed profile already bakes in curvature-based cornering
    // limits via the 3-pass algorithm. Runtime adjustments should be small
    // corrections, not large reductions that stack on top.
    const wallRiskyMeta = this.cfg.wallRiskyPerWaypoint
      ? (meta.wallRisk || 0) > 0.08
      : this.denseWallRiskTrack || (meta.wallRisk || 0) > 0.08;
    const cm = this.cfg.cornerMultipliers;
    if (meta.cornerType === 'chicane') {
      targetSpeed *= wallRiskyMeta ? cm.chicane.nearWall : cm.chicane.open;
      this.targetLateralOffset *= 0.5;

      // Lap 1: only add caution after the opening phase
      if (!benchmarkMode && context.lapCount === 0 && this.startPhaseDistance >= 800) {
        targetSpeed *= 0.98;
      }

      // Steering gain reduction during chicane transitions
      if (meta.cornerPhase === 'entry' || meta.cornerPhase === 'apex') {
        this.inChicaneTransition = true;
      } else {
        this.inChicaneTransition = false;
      }
    } else {
      this.inChicaneTransition = false;
    }

    if (meta.cornerType === 'hairpin') {
      targetSpeed *= wallRiskyMeta ? cm.hairpin.nearWall : cm.hairpin.open;
    } else if (meta.cornerType === 'late_apex') {
      if (meta.cornerPhase === 'entry') {
        targetSpeed *= wallRiskyMeta ? cm.lateApex.nearWall : cm.lateApex.open;
      }
    } else if (meta.cornerType === 'sweeper') {
      targetSpeed *= wallRiskyMeta ? cm.sweeper.nearWall : cm.sweeper.open;
    } else if (meta.cornerType === 'medium') {
      targetSpeed *= wallRiskyMeta ? cm.medium.nearWall : cm.medium.open;
    }

    // Runtime spatial barrier search — car's ACTUAL position, not waypoint
    this.nearestBarrierDist = Infinity;
    if (this.barriers) {
      const barrier = findClosestBarrier(car.position.x, car.position.z, this.barriers);
      this.nearestBarrierDist = barrier.dist;

      // Only slow down when very close to a wall — the racing line already
      // maintains safe clearance. Softer curve to avoid stalling in chicanes.
      const closeWallLimit = wallRiskyMeta ? this.cfg.closeWallLimit.nearWall : this.cfg.closeWallLimit.open;
      if (barrier.dist < closeWallLimit) {
        targetSpeed *= Math.min(1, Math.max(0.5, (barrier.dist - 1) / (closeWallLimit - 1)));
      }
      if (
        wetControl.severity > AI_WET_CONTROL.THRESHOLDS.WET_CAUTION &&
        barrier.dist < AI_WET_CONTROL.THRESHOLDS.CLOSE_WALL_DISTANCE_M
      ) {
        const wallT = clamp01(
          (AI_WET_CONTROL.THRESHOLDS.CLOSE_WALL_DISTANCE_M - barrier.dist) /
          AI_WET_CONTROL.THRESHOLDS.CLOSE_WALL_RANGE_M
        );
        const wallCaps = AI_WET_CONTROL.WALL_SPEED_CAPS;
        const wetWallCap =
          lerp(wallCaps.FAR_DRY_MS, wallCaps.FAR_WET_MS, wetControl.severity) * (1 - wallT) +
          lerp(wallCaps.CLOSE_DRY_MS, wallCaps.CLOSE_WET_MS, wetControl.severity) * wallT;
        targetSpeed = Math.min(targetSpeed, wetWallCap);
      }
    }

    if (cornerEntryInfo) {
      trailBrakeProgress = clamp01(1 - cornerEntryInfo.distanceToApex / 55);
      const clearTraffic =
        !Number.isFinite(this.closestAheadDist) ||
        this.closestAheadDist > 30 ||
        this.overtakeState !== 'following';
      const nearLineSpeed =
        speed <= lineTargetSpeed * 1.20 &&
        speed >= lineTargetSpeed * 0.60;
      const onIntendedLine = deviation < 10.0;
      const wallEmergency = this.nearestBarrierDist < 2.5;
      const actualOverspeed = speed > lineTargetSpeed * 1.20;
      trailBrakeEntryActive =
        cornerEntryInfo.distanceToApex < 85 &&
        cornerEntryInfo.distanceToApex >= -18 &&
        nearLineSpeed &&
        onIntendedLine &&
        clearTraffic &&
        !wallEmergency &&
        !actualOverspeed &&
        !this.carAlongsideLeft &&
        !this.carAlongsideRight;
      trailBrakeReleaseActive =
        trailBrakeEntryActive &&
        cornerEntryInfo.distanceToApex <= 35;
      trailBrakeSuppressRecovery = false;
    }

    // Current-point turn-in limit: don't accelerate into curvature the car
    // can't handle. The braking lookahead only limits speed at future waypoints;
    // this limits the current target so the car doesn't floor the throttle
    // into an ongoing curve (e.g. Serraglio after Ascari chicane exit).
    const curCurvature = Math.abs(this.racingLine.curvatures[this.currentWaypoint] || 0);
    if (curCurvature > 0.002) {
      const maxCurSpeed = runtimeCorneringLimit(curCurvature, meta, this.denseWallRiskTrack, this.cfg);
      const currentLimitFloor = lineTargetSpeed * (this.cfg.turnInLimit?.currentProfileFloor ?? 0);
      targetSpeed = Math.min(targetSpeed, Math.max(maxCurSpeed, currentLimitFloor));
    }

    // Deviation-based speed reduction: if the car is off the racing line,
    // limit speed. More aggressive when also in a curve — being 6m off-line
    // on a straight is fine, but 6m off-line in a turn means imminent wall contact.
    const devThresh = this.cfg.deviationThresholds || [3, 5, 8];
    const devPenalty = this.cfg.deviationPenalties || { lowCurve: 0.85, lowStraight: 0.95, midCurve: 0.7, midStraight: 0.85, highCurve: 0.5, highStraight: 0.65 };
    const isCurving = curCurvature > 0.005;
    if (deviation > devThresh[2]) {
      targetSpeed *= isCurving ? devPenalty.highCurve : devPenalty.highStraight;
      if (!this._deviationHits) this._deviationHits = { low: 0, mid: 0, high: 0 };
      this._deviationHits.high++;
    } else if (deviation > devThresh[1]) {
      targetSpeed *= isCurving ? devPenalty.midCurve : devPenalty.midStraight;
      if (!this._deviationHits) this._deviationHits = { low: 0, mid: 0, high: 0 };
      this._deviationHits.mid++;
    } else if (deviation > devThresh[0]) {
      targetSpeed *= isCurving ? devPenalty.lowCurve : devPenalty.lowStraight;
      if (!this._deviationHits) this._deviationHits = { low: 0, mid: 0, high: 0 };
      this._deviationHits.low++;
    }

    // Recovery mode — when far off the racing line
    if (deviation > 14 || this.nearestBarrierDist < 2.0) {
      this.recoveryMode = true;
    } else if (deviation < 5 && this.nearestBarrierDist > 5) {
      this.recoveryMode = false;
    }

    if (this.recoveryMode) {
      targetSpeed *= wetControl.severity > AI_WET_CONTROL.THRESHOLDS.WET_CAUTION ? wetControl.recoverySpeedMultiplier : 0.6;
      this.lateralOffset = 0;
      this.targetLateralOffset = 0;
      this.overtakeState = 'following';
      this.overtakeTarget = null;
    }

    // Risk-adjusted pace — small reduction near walls (precomputed line already avoids them)
    const riskPace = 1 - meta.wallRisk * this.cfg.riskPace;
    targetSpeed *= riskPace;
    const strategyMultiplier = Number(context.raceStrategy?.paceMultiplier) || 1;
    targetSpeed *= strategyMultiplier;

    // Corner-entry overshoot prevention
    let maxCurvAhead = 0;
    const curCurv = Math.abs(this.racingLine.curvatures[this.currentWaypoint] || 0);
    for (let k = 0; k < 20 && k < n; k++) {
      maxCurvAhead = Math.max(maxCurvAhead, Math.abs(this.racingLine.curvatures[(this.currentWaypoint + k) % n] || 0));
    }
    const ceThresh = this.cfg.cornerEntryThresholds || [6.0, 4.0];
    // Only fire if the car is on a low-curvature section (straight or gentle curve)
    // approaching a tighter corner. Suppress at chicane transitions where curCurv
    // is still significant — the car is mid-corner, not on a genuine straight.
    const cornerEntryMaxCurCurv = this.cfg.cornerEntryMaxCurCurv ?? 0.006;
    const isCornerEntry = maxCurvAhead > 0.008 && curCurv < maxCurvAhead * 0.6 && curCurv < cornerEntryMaxCurCurv;
    if (
      wetControl.severity > AI_WET_CONTROL.THRESHOLDS.WET_CAUTION &&
      maxCurvAhead > AI_WET_CONTROL.THRESHOLDS.CORNER_ENTRY_CURVATURE
    ) {
      const entryGuard = AI_WET_CONTROL.CORNER_ENTRY_GUARD;
      targetSpeed *= lerp(entryGuard.DRY, entryGuard.WET, wetControl.severity);
    }
    if (isCornerEntry && deviation > ceThresh[0]) {
      targetSpeed *= wetControl.severity > AI_WET_CONTROL.THRESHOLDS.WET_CAUTION ? 0.7 * wetControl.cornerMultiplier : 0.7;
      if (!this._speedStats) this._speedStats = { totalTarget: 0, totalActual: 0, samples: 0, wallBrakes: 0, recoveryTicks: 0, cornerEntryHits: 0 };
      this._speedStats.cornerEntryHits++;
    } else if (isCornerEntry && deviation > ceThresh[1] && meta.wallRisk > 0.2) {
      targetSpeed *= wetControl.severity > AI_WET_CONTROL.THRESHOLDS.WET_CAUTION ? 0.85 * wetControl.cornerMultiplier : 0.85;
      if (!this._speedStats) this._speedStats = { totalTarget: 0, totalActual: 0, samples: 0, wallBrakes: 0, recoveryTicks: 0, cornerEntryHits: 0 };
      this._speedStats.cornerEntryHits++;
    }

    const curvature = Math.abs(this.racingLine.curvatures[this.currentWaypoint] || 0);
    // Skill and braking confidence: blend toward 1.0 so the penalty is smaller
    // than the raw personality values. The precomputed speed profile is already
    // close to the physical limit — drivers should be slightly below it, not 25%+ below.
    const nearWallPace = this.denseWallRiskTrack || (meta.wallRisk || 0) > 0.08 || this.nearestBarrierDist < 8;
    const skillFactor = nearWallPace
      ? 0.5 + 0.5 * this.personality.skillLevel
      : 0.7 + 0.3 * this.personality.skillLevel;
    const cornerFactor = curvature > 0.005
      ? (nearWallPace
        ? 0.5 + 0.5 * this.personality.brakingConfidence
        : 0.75 + 0.25 * this.personality.brakingConfidence)
      : 1.0;
    targetSpeed = targetSpeed * skillFactor * cornerFactor;

    // Floor: never target below ~30 km/h to avoid getting stuck in chicanes
    targetSpeed = Math.max(targetSpeed, 8.0);

    const firstCornerFloor = this.cfg.firstCornerTargetFloor;
    const progressDistance = this.racingLine.cumulativeDistances?.[this.currentWaypoint] || 0;
    if (
      firstCornerFloor?.enabled === true &&
      progressDistance >= (firstCornerFloor.startDistance ?? 0) &&
      progressDistance <= (firstCornerFloor.endDistance ?? 0) &&
      !this.recoveryMode &&
      (!Number.isFinite(this.closestAheadDist) || this.closestAheadDist > (firstCornerFloor.minTrafficGap ?? 35)) &&
      this.nearestBarrierDist > (firstCornerFloor.minBarrierDist ?? 4.5)
    ) {
      const floorFromLine = lineTargetSpeed * (firstCornerFloor.lineMultiplier ?? 0.85);
      const floorAbsolute = (firstCornerFloor.minSpeedKmh ?? 0) / 3.6;
      firstCornerTargetFloor = Math.max(floorFromLine, floorAbsolute);
      if (targetSpeed < firstCornerTargetFloor) {
        targetSpeed = firstCornerTargetFloor;
        firstCornerTargetFloorApplied = true;
      }
    }

    // Tire degradation — reduce cornering speed as tires wear
    if (car.tireWear) {
      const avgWear = (car.tireWear[0] + car.tireWear[1] + car.tireWear[2] + car.tireWear[3]) / 4;
      if (avgWear > 30 && curvature > 0.005) {
        targetSpeed *= 1 - (avgWear - 30) / 200;
      }
    }

    // Runtime target shaping is a bounded modifier on the precomputed racing
    // line, not an independent speed planner. Traffic and wall emergency logic
    // below may still slow further, but normal corner caution should not invent
    // a second profile 50%+ slower than the optimized line.
    targetSpeedBeforeFloor = targetSpeed;
    const runtimeCollapseRatio = lineTargetSpeed > 0 ? targetSpeed / lineTargetSpeed : 1;
    trailBrakeTargetFloor = 0;
    const floorConfig = this.cfg.runtimeTargetFloor || {};
    const clearRuntimeFloorTraffic =
      !Number.isFinite(this.closestAheadDist) ||
      this.closestAheadDist > (floorConfig.minTrafficGap ?? 35) ||
      this.overtakeState !== 'following';
    let targetFloorMultiplier = 0;
    if (
      floorConfig.enabled === true &&
      !this.recoveryMode &&
      clearRuntimeFloorTraffic &&
      deviation < (floorConfig.maxDeviation ?? 5.5) &&
      this.nearestBarrierDist > (floorConfig.minBarrierDist ?? 3.0) &&
      maxCurvAhead <= (floorConfig.maxCurvAhead ?? Infinity) &&
      (meta.wallRisk || 0) <= (floorConfig.maxWallRisk ?? Infinity)
    ) {
      if (curCurvature > (floorConfig.tightCurvature ?? 0.018)) {
        targetFloorMultiplier = floorConfig.tightMultiplier ?? 0.80;
      } else if (curCurvature > (floorConfig.cornerCurvature ?? 0.006)) {
        targetFloorMultiplier = floorConfig.cornerMultiplier ?? 0.86;
      } else {
        targetFloorMultiplier = floorConfig.straightMultiplier ?? 0.92;
      }

      const wallRisk = meta.wallRisk || 0;
      if (wallRisk > (floorConfig.wallRiskRelaxAbove ?? 0.55)) {
        const excess = wallRisk - (floorConfig.wallRiskRelaxAbove ?? 0.55);
        targetFloorMultiplier -= excess * (floorConfig.wallRiskRelaxScale ?? 0.16);
      }
      targetFloorMultiplier = Math.max(
        floorConfig.minMultiplier ?? 0.72,
        Math.min(floorConfig.maxMultiplier ?? 0.95, targetFloorMultiplier)
      );
      if (targetFloorMultiplier <= 0) {
        targetFloorMultiplier = 0;
      }
    }

    const openingCornerTargetGuard =
      this.currentWaypoint >= 30 &&
      this.currentWaypoint <= 55 &&
      lineTargetSpeed < 62;
    const runtimeFloorEligible =
      openingCornerTargetGuard &&
      !this.recoveryMode &&
      runtimeCollapseRatio < 0.75 &&
      speed <= lineTargetSpeed + 5 &&
      maxCurvAhead > 0.02 &&
      deviation < 14 &&
      this.nearestBarrierDist > 8 &&
      (meta.wallRisk || 0) <= 0.05;
    if (runtimeFloorEligible) {
      targetFloorMultiplier = Math.max(targetFloorMultiplier, 0.75);
    }
    runtimeTargetFloor = lineTargetSpeed * targetFloorMultiplier;
    if (targetFloorMultiplier > 0 && targetSpeed < runtimeTargetFloor) {
      targetSpeed = runtimeTargetFloor;
      runtimeTargetFloorApplied = true;
      runtimeTargetFloorMode = runtimeFloorEligible ? 'opening_corner' : 'clean_air';
    } else if (targetFloorMultiplier <= 0) {
      runtimeTargetFloorMode = 'ineligible';
    }

    const wetTargetMultiplier = curvature > 0.004 || meta.cornerType
      ? wetControl.cornerMultiplier
      : wetControl.targetMultiplier;
    const wetTargetCap = Math.max(8.0, lineTargetSpeed * carTargetSpeedMultiplier * wetTargetMultiplier);
    targetSpeed = Math.min(targetSpeed, wetTargetCap);

    const spatialAwareness = getSpatialAwareness(car, allCars, {
      scanRadius: 70,
      activeRadius: 30,
    });
    this.spatialAwareness = spatialAwareness;
    const awarenessState = spatialAwareness?.state || AWARENESS_STATES.CLEAR;
    const primaryAwarenessThreat = spatialAwareness?.threats?.[0] || null;
    const inTrafficRightsBattle =
      awarenessState === AWARENESS_STATES.APPROACHING ||
      awarenessState === AWARENESS_STATES.OVERLAPPED ||
      awarenessState === AWARENESS_STATES.PINCHED ||
      awarenessState === AWARENESS_STATES.THREE_WIDE;
    if (inTrafficRightsBattle && this.overtakeState === 'following' && !this.recoveryMode) {
      let awarenessSpeedMultiplier = 1.0;
      if (awarenessState === AWARENESS_STATES.THREE_WIDE) {
        awarenessSpeedMultiplier = 0.92;
      } else if (awarenessState === AWARENESS_STATES.PINCHED) {
        awarenessSpeedMultiplier = 0.84;
      } else if (awarenessState === AWARENESS_STATES.OVERLAPPED) {
        awarenessSpeedMultiplier = 0.9;
      } else if (primaryAwarenessThreat?.forwardDist > 0 && primaryAwarenessThreat.forwardDist < 28) {
        awarenessSpeedMultiplier = 0.96;
      }
      targetSpeed *= awarenessSpeedMultiplier;
    }

    // The opening-lap lane model (start block below) fully owns lateral position
    // during the start phase; flag it so updateAvoidance does not drag cars back
    // onto a single line with its reactive close-traffic offset.
    this._startPhaseActive = car.lapCount === 0 && this.startPhaseDistance < START.maxDistance && this.hasLaunched;

    // Avoidance and overtaking
    this.updateAvoidance(car, allCars, dt, { ...context, wetControl, spatialAwareness });

    // Speed matching — slow to match car ahead when following
    if (
      this.closestAheadDist < 30 &&
      this.overtakeState === 'following' &&
      this.closestAheadDirectlyBlocking
    ) {
      const safeGap = (5 + speed * this.personality.reactionTime) * wetControl.followingGapMultiplier;
      if (this.closestAheadDist < 6) {
        targetSpeed = Math.min(targetSpeed, this.closestAheadSpeed * 0.65);
      } else if (this.closestAheadDist < safeGap) {
        targetSpeed = Math.min(targetSpeed, this.closestAheadSpeed * 0.9);
      } else {
        targetSpeed = Math.min(targetSpeed, this.closestAheadSpeed);
      }
    } else if (this.staticObstacleBypass && this.staticObstaclePathOpen) {
      // Avoiding a static obstruction is not car-following: preserve enough
      // motion to drive around it instead of speed-matching to zero.
      const closeBypassCap = this.stoppedBlockerDist < 8 ? 3.0 : 5.5;
      targetSpeed = Math.max(2.5, Math.min(targetSpeed, closeBypassCap));
    } else if (
      this.closestAheadDiagonalNearby &&
      this.closestAheadSpeed < 2 &&
      this.closestAheadDist < 8
    ) {
      // A diagonal stopped car is nearby traffic, not a lane blocker. Keep
      // moving, but cap launch speed until the car is clearly past it.
      targetSpeed = Math.max(8, Math.min(targetSpeed, 18));
    }

    // Part B — traffic-aware braking on the opening lap. The T1 carnage is an
    // accordion: the back of the field arrives at the braking zone at 200+ km/h
    // while the front is already slowing, then piles in. Look ahead up to our
    // braking distance for the slowest car IN OUR PATH and cap speed so we can
    // decelerate to it — i.e. brake for the QUEUE forming ahead, not just for the
    // corner's own speed (which a 230 km/h backmarker sees far too late).
    if (car.lapCount === 0 && this.startPhaseDistance < START.maxDistance) {
      // Approaching the corner every car converges to the same apex, so widen the
      // "in path" width to brake for cross-lane cars too — otherwise a spread-out
      // backmarker sees clear track, carries 200+ into the merge and piles in.
      let upC = 0;
      for (let i = 1; i <= 30; i++) {
        const c = Math.abs(this.racingLine.curvatures[(this.currentWaypoint + i) % n] || 0);
        if (c > upC) upC = c;
      }
      const latThresh = upC > 0.006 ? 10.0 : 3.0;
      const cosA = Math.cos(car.angle), sinA = Math.sin(car.angle);
      const lookAhead = Math.max(35, speed * 2.4);
      for (const other of allCars) {
        if (other === car) continue;
        const dx = other.position.x - car.position.x;
        const dz = other.position.z - car.position.z;
        const fwd = dx * cosA + dz * sinA;
        if (fwd <= 2 || fwd > lookAhead) continue;
        const lat = -dx * sinA + dz * cosA;
        if (Math.abs(lat) > latThresh) continue; // not converging into our path
        const gap = Math.max(0, fwd - 6); // car-length buffer
        const vOther = other.getSpeed ? other.getSpeed() : 0;
        const vSafe = Math.sqrt(vOther * vOther + 2 * START.queueDecel * gap);
        if (vSafe < targetSpeed) targetSpeed = vSafe;
      }
      // Boxed in (car ahead AND alongside) → yield a touch more to slot in.
      if (this.closestAheadDist < 18 && (this.carAlongsideLeft || this.carAlongsideRight)) {
        targetSpeed = Math.min(targetSpeed, Math.max(this.closestAheadSpeed, 6) * 0.8);
      }
    }

    // Step 2.6: Dirty air model — lose grip in corners when following closely
    if (this.closestAheadDist < 15 && curvature > 0.005) {
      const dirtyAirFactor = 1 - 0.08 * (1 - this.closestAheadDist / 15);
      targetSpeed *= dirtyAirFactor;
    }

    // Step 2.7: Slipstream benefit — speed boost on straights when following
    if (this.closestAheadDist < 20 && curvature < 0.003 && speed > 40) {
      const slipstreamFactor = 1 + 0.04 * (1 - this.closestAheadDist / 20);
      targetSpeed *= slipstreamFactor;
    }

    // Aero mode switching — keep low-drag trim on clear high-speed straights,
    // then return to standard downforce as braking zones approach.
    let maxUpcomingCurvature = 0;
    const aeroLookahead = speed > 65 ? 26 : 20;
    for (let i = 0; i < aeroLookahead; i++) {
      const idx = (this.currentWaypoint + i) % n;
      const c = Math.abs(this.racingLine.curvatures[idx] || 0);
      if (c > maxUpcomingCurvature) maxUpcomingCurvature = c;
    }
    if (maxUpcomingCurvature < 0.012 && speed > 40) {
      if (car.setAeroMode) car.setAeroMode('LOW_DRAG_STRAIGHT');
    } else {
      if (car.setAeroMode) car.setAeroMode('STANDARD');
    }

    // Gradient awareness
    const gradient = context.gradient || 0;
    if (gradient > 0.02) {
      targetSpeed *= 1 + gradient * 1.5;
    } else if (gradient < -0.02) {
      targetSpeed *= 1 + gradient * 2;
    }

    this.trailBrakeEntry = {
      active: trailBrakeEntryActive,
      info: cornerEntryInfo,
      progress: trailBrakeProgress,
      releaseActive: trailBrakeReleaseActive,
      targetFloor: trailBrakeTargetFloor,
      suppressRecovery: trailBrakeSuppressRecovery,
      brakeCap: null,
      brakeCapApplied: false,
    };

    // Calculate steering
    let steer = this.calculateSteering(car);
    const wetSteerLimit = wetControl.severity > AI_WET_CONTROL.THRESHOLDS.WET_ACTIVE ? wetControl.steeringLimitMultiplier : 1;
    if (wetSteerLimit < 1) {
      steer = clamp(steer, -wetSteerLimit, wetSteerLimit);
    }

    // Detect race start/launch condition
    const numWaypoints = this.racingLine.waypoints.length;
    const isNearStartLine = this.currentWaypoint < 15 || this.currentWaypoint > numWaypoints - 15;
    const isRaceStart = context.lapState === 'racing' && 
                       speed < 15 && 
                       isNearStartLine && 
                       car.lapCount === 0 &&
                       !this.hasLaunched;
    
    // Handle launch reaction time
    if (isRaceStart && !this.hasLaunched) {
      if (!this.launchTimer) {
        this.launchTimer = context.raceTime || performance.now();
      }
      const timeSinceLaunch = ((context.raceTime || performance.now()) - this.launchTimer) / 1000;
      // Grid-proportional launch stagger: the back of the field gets away slightly
      // later (concertina effect) so 20 cars don't arrive at the Turn 1 braking
      // zone in a single block — the dominant source of opening-lap contact.
      // ~0.05 s per grid row (pole = 0). No-ops where gridPosition isn't plumbed.
      const gridStagger = (context.gridPosition ? context.gridPosition - 1 : 0) * 0.05;
      if (timeSinceLaunch < this.launchReactionTime + gridStagger) {
        return {
          throttle: 0,
          brake: 0.3,
          steer: 0,
          handbrake: false,
          overtake: false,
          boost: false
        };
      } else {
        this.hasLaunched = true;
      }
    }

    // Start phase (Part A): lane model. Hold the real grid corridor down the
    // straight (do NOT collapse onto the racing line); fan to open air to pass
    // when blocked; converge to the line only when approaching the corner and
    // only through a clear gap. Never steer into a car already alongside.
    if (car.lapCount === 0 && this.startPhaseDistance < START.maxDistance) {
      this.startPhaseDistance += speed * dt;

      const bDist = this.racingLine.waypointMeta?.[this.currentWaypoint]?.barrierDist ?? 8;
      const laneMax = Math.min(START.laneMax, Math.max(1.5, bDist - 2));

      // Seed the lane from the car's actual corridor (perpendicular offset of the
      // grid slot from the racing line), once, on the first start-phase frame.
      if (!this._startLaneInit) {
        this._startLaneInit = true;
        const a = this.racingLine.waypoints[this.currentWaypoint];
        const b = this.racingLine.waypoints[(this.currentWaypoint + 1) % numWaypoints];
        const tgx = b.x - a.x, tgz = b.z - a.z;
        const tgl = Math.hypot(tgx, tgz) || 1;
        const perpLX = -tgz / tgl, perpLZ = tgx / tgl;
        const corridor = (car.position.x - a.x) * perpLX + (car.position.z - a.z) * perpLZ;
        this.startLane = clamp(corridor, -laneMax, laneMax);
      }

      // Only converge to the racing line when the first corner is within reach —
      // NOT whenever the path is momentarily clear (that re-created single file).
      let upCurv = 0;
      for (let i = 1; i <= 30; i++) {
        const c = Math.abs(this.racingLine.curvatures[(this.currentWaypoint + i) % numWaypoints] || 0);
        if (c > upCurv) upCurv = c;
      }
      const nearCorner = upCurv > 0.006;
      const blocked = this.closestAheadDist < START.holdGap;

      if (nearCorner) {
        // Approaching the corner: ease to the line, but only through a clear gap;
        // if blocked, hold the lane and queue rather than barging onto the line.
        if (!blocked) this.startLane -= this.startLane * Math.min(1, START.convergeRate * dt);
      } else if (blocked) {
        // Straight & blocked: fan to open air on the side away from the car ahead
        // to find a gap / make a pass (grid order is not protected).
        const aheadOnLeft = (this.closestAheadLateral || 0) < 0;
        if (aheadOnLeft && !this.carAlongsideRight) this.startLane = Math.min(laneMax, this.startLane + START.fanRate * dt);
        else if (!aheadOnLeft && !this.carAlongsideLeft) this.startLane = Math.max(-laneMax, this.startLane - START.fanRate * dt);
      }
      // else: straight & clear → HOLD the lane (no single-file collapse).

      let lane = clamp(this.startLane, -laneMax, laneMax);
      if (this.carAlongsideLeft && lane < this.lateralOffset) lane = this.lateralOffset;
      if (this.carAlongsideRight && lane > this.lateralOffset) lane = this.lateralOffset;

      this.startLane = lane;
      this.lateralOffset = lane;
    }

    // Yellow flag handling - reduce speed and disable overtaking
    if (this.game && this.game.flagController) {
      const flagController = this.game.flagController;
      if (flagController.isYellowActive()) {
        const yellowState = flagController.getYellowState();
        
        if (yellowState.type === 'full') {
          // Full course yellow - significant speed reduction, no overtaking
          targetSpeed *= 0.6;
          this.overtakeAllowed = false;
        } else if (yellowState.type === 'local') {
          // Local yellow - only affect cars in the flagged zone or the one
          // immediately ahead (look-ahead so cars slow before entering the zone).
          const carSector = flagController.getSectorForPosition(car.position);
          const rl = this.game.racingLine;
          const zoneCount = rl ? Math.max(12, Math.round((rl.totalLength || 5000) / 250)) : 12;
          const nextSector = (carSector + 1) % zoneCount;
          const affected = flagController.isYellowInSector(carSector) ||
                           flagController.isYellowInSector(nextSector);
          if (affected) {
            targetSpeed *= 0.65;
            if (yellowState.incidentLocation) {
              const dx = yellowState.incidentLocation.x - car.position.x;
              const dz = yellowState.incidentLocation.z - car.position.z;
              const forwardDist = dx * Math.cos(car.angle) + dz * Math.sin(car.angle);
              if (forwardDist > -10 && forwardDist < 160) {
                const capKmh = forwardDist < 35 ? 35 : (forwardDist < 80 ? 55 : 85);
                targetSpeed = Math.min(targetSpeed, capKmh / 3.6);
              }
            }
            this.overtakeAllowed = false;
          }
        }
      } else {
        this.overtakeAllowed = true;
      }
    }

    // Blue flag handling - check flag controller
    if (this.game && this.game.flagController) {
      const blueFlag = this.game.flagController.getBlueFlag(car);
      if (blueFlag) {
        // Move off racing line to let faster car through
        const fasterCar = blueFlag.fasterCar;
        if (fasterCar && fasterCar.position) {
          const lateralDiff = fasterCar.position.x - car.position.x;
          this.targetLateralOffset = lateralDiff > 0 ? -3.5 : 3.5;
        }
        // Reduce throttle to yield
        targetSpeed *= 0.85;
        
        // Acknowledge blue flag
        if (Math.abs(this.targetLateralOffset) > 2) {
          this.game.flagController.acknowledgeBlueFlag(car);
        }
      }
    }

    // Throttle/brake controller
    const speedError = targetSpeed - speed;
    let throttle = 0;
    let brake = 0;
    const steerMag = Math.abs(steer);
    const yawRate = Math.abs(car.angularVelocity || 0);
    const steeringDebug = this.lastSteeringDebug || {};
    const signedLateralError = steeringDebug.lateralError || 0;
    const prevLatError = this.prevSignedLateralError ?? signedLateralError;
    const lateralErrorDelta = (Math.abs(signedLateralError) - Math.abs(prevLatError)) / (dt * 60);
    const prevControlSteerMag = this.prevControlSteerMag ?? steerMag;
    const steeringDelta = (steerMag - prevControlSteerMag) / (dt * 60);
    const expectedYawRateSigned = speed * (this.racingLine.signedCurvatures[this.currentWaypoint] || 0);
    const yawError = Math.abs((car.angularVelocity || 0) - expectedYawRateSigned);
    const yawAngleErrorForControl = Math.acos(Math.max(-1, Math.min(1, this.trackForwardDot || 1)));

    if (speedError < -2) {
      brake = Math.min(1.0, -speedError / 8);
      // Trail braking: reduce brake as steering increases during turn-in
      if (!context.disableAITrailBrakeReduction && steerMag > 0.2 && curvature > 0.005) {
        brake *= 1 - steerMag * 0.5;
      }
      brake *= wetControl.brakeInputMultiplier;
    } else if (speedError < 0) {
      throttle = 0.15;
    } else if (speedError < 3) {
      throttle = 0.4 + speedError * 0.15;
    } else {
      throttle = Math.min(1.0, 0.7 + speedError / 15);
    }
    const throttleCommand = throttle;
    const requestedBrake = speedError < -2 ? Math.min(1.0, -speedError / 8) : 0;
    const brakeAfterTrail = brake;
    let rotationPriorityActive = false;
    let rotationPriorityCandidate = false;
    let brakeBeforeRotationPriority = brake;
    let trailBrakeEntryActiveDebug = !!this.trailBrakeEntry?.active;
    let trailBrakeBrakeCapApplied = false;
    const nearLinePace = speed <= lineTargetSpeed + 3;
    const rotationDemandHigh = maxCurvAhead > 0.02 && steerMag > 0.55;
    const rotationLagging =
      yawAngleErrorForControl > 0.10 ||
      lateralErrorDelta > 0.01 ||
      (steerMag > 0.95 && yawAngleErrorForControl > 0.05);
    if (!this.recoveryMode && nearLinePace && rotationDemandHigh && rotationLagging && requestedBrake > 0.7 && brake > 0.15) {
      rotationPriorityCandidate = true;
    }
    const throttleDebug = {
      command: throttleCommand,
      afterFriction: throttleCommand,
      afterYaw: throttleCommand,
      afterExit: throttleCommand,
      afterSlew: throttleCommand,
      frictionCap: 1,
      yawSuppression: 1,
      exitCap: 1,
      maxThrottleRise: null,
      wallEmergency: false,
    };

    // Friction circle — slightly stricter near walls
    const frictionCoeff = this.cfg.frictionCircle.base + meta.wallRisk * this.cfg.frictionCircle.wallScale;
    const frictionCap = Math.sqrt(Math.max(0, 1 - steerMag * steerMag * frictionCoeff));
    throttle = Math.min(throttle, frictionCap);
    throttleDebug.frictionCap = frictionCap;
    throttleDebug.afterFriction = throttle;
    
    // Yaw-rate-sensitive throttle suppression (F1 consultant recommendation)
    // Critical for Roggia chicane and kerb strikes
    // If yaw rate is high, suppress throttle to prevent spin
    // Consultant: "If abs(yawRate) > threshold then throttleCap *= 0.5"
    // Roggia issue: kerb launch → suspension unload → yaw spike → recovery failure
    const yawThreshold = this.cfg.yawSuppression?.threshold ?? 1.5;
    const yawScale = this.cfg.yawSuppression?.scale ?? 0.3;
    const yawFloor = this.cfg.yawSuppression?.floor ?? 0.4;
    if (yawRate > yawThreshold) {
      const yawSuppression = Math.max(yawFloor, 1 - (yawRate - yawThreshold) * yawScale);
      throttle *= yawSuppression;
      throttleDebug.yawSuppression = yawSuppression;
    }
    if (
      wetControl.severity > AI_WET_CONTROL.THRESHOLDS.WET_ACTIVE &&
      steerMag > wetSteerLimit * AI_WET_CONTROL.THRESHOLDS.HIGH_STEER_FRACTION
    ) {
      throttle *= wetControl.highSteerThrottleMultiplier;
      throttleDebug.wetHighSteerThrottle = wetControl.highSteerThrottleMultiplier;
    }
    throttle *= wetControl.throttleCapMultiplier;
    throttleDebug.wetThrottleCap = wetControl.throttleCapMultiplier;
    throttleDebug.afterYaw = throttle;

    // Corner-exit throttle ramp — don't jump to full throttle while still unwinding
    // Consultant: "Throttle should depend on steering UNWIND RATE and yaw stability"
    // "This will dramatically improve Parabolica exits"
    // Consultant: "if (exitingCorner && steeringReducing && yawStable) allow aggressive throttle; else throttleCap *= 0.7"
    const upcomingIdx = Math.min(this.currentWaypoint + 8, n - 1);
    const upcomingCurv = Math.abs(this.racingLine.curvatures[upcomingIdx] || 0);
    const exitingCorner = curvature > 0.006 && upcomingCurv < curvature * 0.65;
    const exitThrottleConfig = this.racingLine.exitThrottleConfig || {};
    const exitThrottleEnabled = !!this.racingLine.exitThrottleControl;
    const exitConfidence = (exitThrottleEnabled || context.debugTelemetry)
      ? this._computeExitConfidence(car, {
      speed,
      steerMag,
      previousSteerMag: prevControlSteerMag,
      lateralError: signedLateralError,
      previousLateralError: prevLatError,
      lateralErrorDelta,
      yawError,
      exitingCorner,
      speedError,
      targetSpeed,
      maxCurvAhead,
      meta,
    })
      : null;
    const confidenceThreshold = exitThrottleConfig.threshold ?? 0.75;
    const confidenceBlend = exitThrottleEnabled
      ? clamp01(((exitConfidence?.value ?? 0) - confidenceThreshold) / Math.max(0.001, 1 - confidenceThreshold))
      : 0;

    if (exitingCorner) {
      const riskyExit = (meta.wallRisk || 0) > 0.08 || this.nearestBarrierDist < 8;
      let exitCap = (riskyExit ? this.cfg.exitCap.riskyBase : this.cfg.exitCap.openBase) + (riskyExit ? (1 - this.cfg.exitCap.riskyBase) : (1 - this.cfg.exitCap.openBase)) * Math.min(1, Math.max(0, 1 - steerMag / 0.85));
      exitCap *= Math.min(1, Math.max(0, 1 - yawRate / 2.5));
      exitCap *= 1 - meta.wallRisk * this.cfg.exitCap.wallScale;
      
      // Consultant: Parabolica - throttle based on steering UNWIND RATE
      // Track if steering is decreasing (unwinding)
      if (!this.prevSteerMag) this.prevSteerMag = 0;
      const steerUnwindRate = (this.prevSteerMag - steerMag) / (dt * 60);
      this.prevSteerMag = steerMag;
      
      // F1 Consultant: Parabolica specific logic
      // "Throttle should depend on steering unwind rate not just angle"
      const steeringReducing = steerUnwindRate > 0.005;
      const yawStable = yawRate < 1.2;
      const isLateApex = meta.cornerType === 'late_apex'; // Parabolica, Lesmo 2
      
      if (exitingCorner && steeringReducing && yawStable) {
        // Good - steering is unwinding and car is stable
        // Allow aggressive throttle ramp
        if (isLateApex) {
          exitCap *= 1.15; // Parabolica/Lesmo 2 can use more throttle when stable
        } else {
          exitCap *= 1.1;
        }
      } else {
        // Still steering significantly or yaw unstable - be conservative
        // Especially important for Parabolica exit
        // Consultant: "else throttleCap *= 0.7"
        exitCap *= riskyExit ? 0.7 : 0.75;
        
        // Extra conservative for late apex corners (Parabolica)
        if (isLateApex && steerMag > 0.25) {
          exitCap *= 0.85;
        }
      }

      if (confidenceBlend > 0) {
        const relaxScale = exitThrottleConfig.exitCapRelaxScale ?? 0.65;
        exitCap += (1 - exitCap) * confidenceBlend * relaxScale;
      }
      
      throttle = Math.min(throttle, exitCap);
      throttleDebug.exitCap = exitCap;
    } else {
      // Not exiting - reset steer mag tracking
      this.prevSteerMag = steerMag;
    }
    throttleDebug.afterExit = throttle;

    // Throttle slew-rate: prevent instant throttle jumps
    // F1 consultant: Real drivers don't jump 20% → 100% instantly, especially at corner exits
    // Stricter near walls, with steering, and based on grip
    let maxThrottleRise = this.cfg.throttleSlew.base - meta.wallRisk * this.cfg.throttleSlew.wallScale;
    
    // Race start — instant full throttle, TC handles grip
    const isLaunch = isRaceStart && speed < 50;
    if (isLaunch) {
      maxThrottleRise = 1.0;
    } else {
      // Reduce rise rate with steering angle (combined slip)
      const slewSteerScale = this.cfg.throttleSlew.steerScale ?? 0.8;
      const slewSteerFloor = this.cfg.throttleSlew.steerFloor ?? 0.3;
      maxThrottleRise *= Math.max(slewSteerFloor, 1 - steerMag * slewSteerScale);

      if (meta.cornerType === 'hairpin') {
        maxThrottleRise *= this.cfg.throttleSlew.hairpinScale ?? 0.7;
      }

      if (meta.cornerPhase === 'exit') {
        maxThrottleRise *= this.cfg.throttleSlew.exitScale ?? 0.85;
      }
      
      // Slightly stricter when very close to walls
      if (this.nearestBarrierDist < 3) {
        maxThrottleRise *= 0.7;
      }

      maxThrottleRise *= wetControl.throttleSlewMultiplier;
    }

    const exitAccelerationZone = exitingCorner ||
      meta.cornerPhase === 'exit' ||
      (speedError > 5 && maxCurvAhead < 0.006 && this.nearestBarrierDist > 6);
    if (confidenceBlend > 0 && exitAccelerationZone) {
      const slewScale = exitThrottleConfig.slewRelaxScale ?? 0.45;
      const aggressiveRise = Math.min(
        exitThrottleConfig.maxAggressiveSlew ?? 0.16,
        maxThrottleRise * (exitThrottleConfig.aggressiveSlewMultiplier ?? 1.6)
      );
      maxThrottleRise += (aggressiveRise - maxThrottleRise) * confidenceBlend * slewScale;
    }
    
    throttle = Math.min(throttle, this.previousThrottle + maxThrottleRise * dt * 60);
    throttleDebug.maxThrottleRise = maxThrottleRise;
    throttleDebug.afterSlew = throttle;
    this.previousThrottle = throttle;

    // Brake-if-wall-ahead raycast — emergency override
    // Use racing line tangent direction (not car.angle) so corners don't trigger false
    // positives from the car's nose pointing at the outer wall mid-turn.
    if (this.barriers && speed > 8) {
      const curvHere = Math.abs(this.racingLine.curvatures[this.currentWaypoint] || 0);
      const curvScale = 1 / (1 + curvHere * 100);
      const nextWpIdx = (this.currentWaypoint + 1) % this.racingLine.waypoints.length;
      const wp = this.racingLine.waypoints[this.currentWaypoint];
      const wpNext = this.racingLine.waypoints[nextWpIdx];
      const rlDx = wpNext.x - wp.x;
      const rlDz = wpNext.z - wp.z;
      const rlLen = Math.sqrt(rlDx * rlDx + rlDz * rlDz) || 1;
      const fwdX = rlDx / rlLen;
      const fwdZ = rlDz / rlLen;
      const checkDist = Math.max(10, Math.min(25, speed * 0.8) * curvScale);
      let wallCloseCount = 0;
      for (let d = 3; d <= checkDist; d += 3) {
        const px = car.position.x + fwdX * d;
        const pz = car.position.z + fwdZ * d;
        const b = findClosestBarrier(px, pz, this.barriers);
        if (b.dist < 2) {
          wallCloseCount++;
          if (wallCloseCount >= 2) {
            brake = Math.max(brake, 0.9);
            throttle = 0;
            throttleDebug.wallEmergency = true;
            break;
          }
        } else {
          wallCloseCount = 0;
        }
      }
    }

    // Occasional mistakes — suppressed in recovery and benchmark modes
    // F1 Consultant: Mistakes should correlate with pressure, dirty air, tire wear, fuel load, corner difficulty, recent mistakes
    // Common: front lock-up, exit oversteer, missed apex, wheelspin over kerb
    // Rare: full spins, catastrophic wall hits

    let mistakeChance = 0;
    const raceTime = context.raceTime || this.time || 0;
    if (!this.recoveryMode && !this.benchmarkMode) {
      const baseChance = (1 - this.personality.skillLevel) * 0.0008;

      // Correlate with conditions
      let conditionMultiplier = 1.0;

      // Pressure from cars nearby
      if (this.closestAheadDist < 15 || this.closestBehindDist < 15) {
        conditionMultiplier *= 1.8;
      }

      // Dirty air (following closely)
      if (this.closestAheadDist < 10) {
        conditionMultiplier *= 1.5;
      }

      // Tire wear
      if (car.tireWear) {
        const avgWear = (car.tireWear[0] + car.tireWear[1] + car.tireWear[2] + car.tireWear[3]) / 4;
        if (avgWear > 50) {
          conditionMultiplier *= 1 + (avgWear - 50) / 100;
        }
      }

      // Corner difficulty
      if (meta.cornerType === 'chicane' || meta.wallRisk > 0.4) {
        conditionMultiplier *= 1.6;
      }

      // Step 2.9: Position-aware pressure — back of grid more mistake-prone
      if (context.racePositions) {
        const totalCars = context.racePositions.length;
        const myPos = this._getRacePosition(context.racePositions, car);
        if (myPos > 0 && totalCars > 0) {
          const positionRatio = myPos / totalCars;
          if (positionRatio > 0.75) {
            conditionMultiplier *= 1.15; // Back of grid: slightly more mistake-prone
          }
        }
      }

      // Consistency factor
      conditionMultiplier *= (2 - this.personality.consistency);
      conditionMultiplier *= wetControl.mistakeMultiplier;

      // Step 2.1: Scale by dt to be framerate-independent
      mistakeChance = baseChance * conditionMultiplier * dt * 60;
    }

    // Step 2.3: Enforce 5-second cooldown between mistakes
    const timeSinceLastMistake = raceTime - this.lastMistakeTime;
    if (!this.currentMistake && timeSinceLastMistake > 5 && Math.random() < mistakeChance) {
      // Step 2.2: Context-specific mistakes — build types/weights dynamically
      const types = [];
      const weights = [];

      // lockup: only when braking significantly
      if (brake > 0.3) {
        types.push('lockup');
        weights.push(0.3);
      }

      // oversteer: only when throttle applied in a corner
      if (throttle > 0.4 && curvature > 0.005) {
        types.push('oversteer');
        weights.push(0.25);
      }

      // lateBrake: only approaching a braking zone (curvature ahead > 0.008)
      if (maxCurvAhead > 0.008) {
        types.push('lateBrake');
        weights.push(0.25);
      }

      // wideExit: only in a corner
      if (curvature > 0.005) {
        types.push('wideExit');
        weights.push(0.2);
      }

      // snap: only fast corner entry
      if (curvature > 0.008 && speed > 30) {
        types.push('snap');
        weights.push(0.15);
      }

      // Only trigger if there are contextually valid mistake types
      if (types.length > 0) {
        // Normalize weights
        const totalWeight = weights.reduce((a, b) => a + b, 0);
        let rand = Math.random() * totalWeight;
        let typeIdx = 0;
        for (let i = 0; i < weights.length; i++) {
          rand -= weights[i];
          if (rand <= 0) {
            typeIdx = i;
            break;
          }
        }

        this.currentMistake = {
          type: types[typeIdx],
          severity: 0.2 + Math.random() * 0.5,
          duration: 0.3 + Math.random() * 0.8,
          elapsed: 0
        };
        this.lastMistakeTime = raceTime;
      }
    }
    if (this.currentMistake) {
      const m = this.currentMistake;
      m.elapsed += dt;
      const t = m.elapsed / m.duration;
      if (m.type === 'lateBrake') {
        brake *= (1 - m.severity * (1 - t));
      } else if (m.type === 'wideExit') {
        this.lateralOffset += m.severity * 2 * Math.sin(t * Math.PI);
      } else if (m.type === 'snap') {
        steer += m.severity * 0.15 * Math.sin(t * Math.PI * 4);
        steer = Math.max(-1, Math.min(1, steer));
      } else if (m.type === 'lockup') {
        // Front lock-up: reduced braking, slight steering impact
        brake *= (1 - m.severity * 0.6 * (1 - t));
        steer *= (1 - m.severity * 0.3);
      } else if (m.type === 'oversteer') {
        // Exit oversteer: counter-steer and throttle modulation
        steer += m.severity * 0.2 * Math.sin(t * Math.PI);
        throttle *= (1 - m.severity * 0.4 * Math.sin(t * Math.PI));
      }
      if (m.elapsed >= m.duration) this.currentMistake = null;
    }

    // Damage awareness - component based
    const totalDamage = car.damage;
    if (totalDamage > 15) {
      // Base reduction from overall damage
      const damageReduction = 1 - (totalDamage - 15) / 150;
      throttle *= damageReduction;
      
      // Additional reductions based on specific component damage
      if (car.components) {
        // Front wing damage = understeer, brake earlier
        const fwDamage = car.components.frontWing.damage;
        if (fwDamage > 30) {
          brake *= (1 + fwDamage / 200); // Brake earlier/more
        }
        
        // Rear wing damage = oversteer, be more cautious on throttle
        const rwDamage = car.components.rearWing.damage;
        if (rwDamage > 30) {
          throttle *= (1 - rwDamage / 300);
        }
        
        // Engine damage = less power
        const engineDamage = car.components.engine.damage;
        if (engineDamage > 20) {
          throttle *= (1 - engineDamage / 250);
        }
        
        // Suspension damage = unstable, drive more carefully
        let maxSuspensionDamage = 0;
        for (const wheel of ['FL', 'FR', 'RL', 'RR']) {
          maxSuspensionDamage = Math.max(maxSuspensionDamage, car.components.suspension[wheel].damage);
        }
        if (maxSuspensionDamage > 40) {
          throttle *= 0.85;
          brake *= 1.15;
        }
      }
      
      if (totalDamage > 35) {
        this.overtakeState = 'following';
        this.overtakeTarget = null;
      }
    }

    // ERS management
    const batteryPct = car.getBatteryPercent ? car.getBatteryPercent() : 50;
    let overtake = false;
    if (this.overtakeAllowed === false) {
      overtake = false;
    } else if (this.overtakeState === 'committing' || this.overtakeState === 'alongside') {
      overtake = true;
    } else if (this._defensiveERS && batteryPct > 30) {
      // Step 2.10: Defensive ERS deployment when being attacked on straights
      overtake = true;
    } else if (batteryPct > 80 && curvature < 0.005 && speed > 50) {
      overtake = true;
    }

    // RECHARGE (lift-and-coast harvest) when SOC is low and we are not attacking
    // or defending. Mutually exclusive with deploy by construction.
    const recharge = shouldAIRecharge(batteryPct, {
      overtake,
      defensive: this._defensiveERS,
      overtakeState: this.overtakeState,
    });

    if (!this._speedStats) this._speedStats = { totalTarget: 0, totalActual: 0, samples: 0, wallBrakes: 0, recoveryTicks: 0, cornerEntryHits: 0, wallBrakeDists: [], distBuckets: {} };
    this._speedStats.totalTarget += targetSpeed;
    this._speedStats.totalActual += speed;
    this._speedStats.samples++;
    if (throttleDebug.wallEmergency) {
      this._speedStats.wallBrakes++;
      const wbDist = this.racingLine.cumulativeDistances ? this.racingLine.cumulativeDistances[this.currentWaypoint] : this.currentWaypoint * 5;
      this._speedStats.wallBrakeDists.push(Math.round(wbDist));
    }
    if (this.recoveryMode) this._speedStats.recoveryTicks++;
    // Per-200m bucket: track actual speed and profile target for gap analysis
    const _curDist = this.racingLine.cumulativeDistances ? this.racingLine.cumulativeDistances[this.currentWaypoint] : this.currentWaypoint * 5;
    const _bucket = Math.floor(_curDist / 200) * 200;
    if (!this._speedStats.distBuckets[_bucket]) this._speedStats.distBuckets[_bucket] = { actualSum: 0, profileSum: 0, n: 0 };
    const _profileSpeed = this.racingLine.targetSpeeds ? this.racingLine.targetSpeeds[this.currentWaypoint] : targetSpeed;
    this._speedStats.distBuckets[_bucket].actualSum += speed;
    this._speedStats.distBuckets[_bucket].profileSum += _profileSpeed;
    this._speedStats.distBuckets[_bucket].n++;

    const steeringDebugFinal = this.lastSteeringDebug || {};
    const yawAngleError = Math.acos(Math.max(-1, Math.min(1, this.trackForwardDot || 1)));
    const yawAngleErrorDeg = yawAngleError * 180 / Math.PI;
    const yawRateErrorDeg = yawError * 180 / Math.PI;
    const cornerRecoveryCandidate = deviation > 4 && yawAngleErrorDeg > 8 && speed * 3.6 > targetSpeed * 3.6 + 15;
    if (steerMag > 0.9) {
      this.steerSaturationTime += dt;
      this.steerSaturationSectionTime += dt;
    } else {
      this.steerSaturationSectionTime = 0;
    }

    this.lastDebug = {
      waypoint: this.currentWaypoint,
      waypointDelta: this.lastWaypointJump,
      waypointJump: this.lastWaypointJump > 5,
      speed,
      actualSpeedKmh: speed * 3.6,
      lineTargetSpeed,
      lineTargetSpeedKmh: lineTargetSpeed * 3.6,
      targetSpeed,
      targetSpeedKmh: targetSpeed * 3.6,
      targetSpeedBeforeFloor,
      targetSpeedBeforeFloorKmh: targetSpeedBeforeFloor * 3.6,
      runtimeTargetFloor,
      runtimeTargetFloorKmh: runtimeTargetFloor * 3.6,
      runtimeTargetFloorApplied,
      runtimeTargetFloorMode,
      wet: {
        wetness: wetControl.wetness,
        waterDepth: wetControl.waterDepth,
        rainIntensity: wetControl.rainIntensity,
        severity: wetControl.severity,
        tireFit: wetControl.tireFit,
        targetMultiplier: wetControl.targetMultiplier,
        cornerMultiplier: wetControl.cornerMultiplier,
        decelMultiplier: wetControl.decelMultiplier,
        brakingSpeedMultiplier: wetControl.brakingSpeedMultiplier,
        brakingDistanceMultiplier: wetControl.brakingDistanceMultiplier,
        throttleCapMultiplier: wetControl.throttleCapMultiplier,
        throttleSlewMultiplier: wetControl.throttleSlewMultiplier,
        steeringLimitMultiplier: wetControl.steeringLimitMultiplier,
        highSteerThrottleMultiplier: wetControl.highSteerThrottleMultiplier,
        recoverySpeedMultiplier: wetControl.recoverySpeedMultiplier,
        racingLineRejoinMultiplier: wetControl.racingLineRejoinMultiplier,
        followingGapMultiplier: wetControl.followingGapMultiplier,
        mistakeMultiplier: wetControl.mistakeMultiplier,
        overtakeAggressionMultiplier: wetControl.overtakeAggressionMultiplier,
        compound: car.tireCompound,
      },
      firstCornerTargetFloor,
      firstCornerTargetFloorKmh: firstCornerTargetFloor * 3.6,
      firstCornerTargetFloorApplied,
      closestAheadDist: this.closestAheadDist,
      closestAheadSpeedKmh: Number.isFinite(this.closestAheadSpeed) ? this.closestAheadSpeed * 3.6 : null,
      speedError,
      speedErrorKmh: speedError * 3.6,
      brakingDistanceRemaining,
      predictedStoppingDistance,
      brakingTargetSpeed,
      brakingTargetSpeedKmh: brakingTargetSpeed !== null ? brakingTargetSpeed * 3.6 : null,
      throttle,
      requestedThrottle: throttleCommand,
      brake,
      requestedBrake,
      brakeAfterTrail,
      brakeBeforeRotationPriority,
      rotationPriorityActive,
      rotationPriorityCandidate,
      trailBrakeEntryActive: trailBrakeEntryActiveDebug,
      trailBrakeReleaseActive: !!this.trailBrakeEntry?.releaseActive,
      trailBrakeDistanceToApex: this.trailBrakeEntry?.info?.distanceToApex ?? null,
      trailBrakeApexIdx: this.trailBrakeEntry?.info?.apexIdx ?? null,
      trailBrakeProgress: this.trailBrakeEntry?.progress ?? 0,
      trailBrakeTargetFloor,
      trailBrakeTargetFloorKmh: trailBrakeTargetFloor * 3.6,
      trailBrakeSuppressRecovery,
      trailBrakeBrakeCap,
      trailBrakeBrakeCapApplied,
      trailBrakeLookaheadActive: !!steeringDebugFinal.trailBrakeLookaheadActive,
      trailBrakeApexBias: steeringDebugFinal.trailBrakeApexBias || 0,
      finalBrake: brake,
      steer,
      requestedSteer: steeringDebugFinal.steerCmd ?? steer,
      finalSteer: steer,
      curvature,
      maxCurvAhead,
      deviation,
      latDeviation,
      lateralError: steeringDebugFinal.lateralError ?? null,
      nearestBarrierDist: this.nearestBarrierDist,
      recoveryMode: this.recoveryMode,
      cornerRecoveryCandidate,
      steerSaturated: steerMag > 0.9,
      steerSaturationMs: Math.round(this.steerSaturationSectionTime * 1000),
      cornerType: meta.cornerType || null,
      cornerPhase: meta.cornerPhase || null,
      wallRisk: meta.wallRisk || 0,
      barrierDist: meta.barrierDist ?? null,
      activeChicane: this.activeChicane,
      chicanePhase: this.chicanePhase,
      lateralOffset: this.lateralOffset,
      targetLateralOffset: this.targetLateralOffset,
      throttleStages: throttleDebug,
      exitConfidence,
      lateralErrorDelta,
      yawError,
      yawRateError: yawError,
      yawRateErrorDeg,
      yawAngleError,
      yawAngleErrorDeg,
      trackForwardDot: this.trackForwardDot,
      steeringDelta,
      lookIdx: steeringDebugFinal.lookIdx ?? null,
      lookAheadDist: steeringDebugFinal.lookAheadDist ?? null,
      lookDistance: steeringDebugFinal.lookDistance ?? null,
      targetCurvature: steeringDebugFinal.lookIdx !== undefined
        ? Math.abs(this.racingLine.curvatures[steeringDebugFinal.lookIdx] || 0)
        : null,
      lookahead: steeringDebugFinal,
    };
    this.prevSignedLateralError = signedLateralError;
    this.prevControlSteerMag = steerMag;

    return {
      throttle,
      brake,
      steer,
      handbrake: false,
      overtake,
      boost: false,
      recharge
    };
  }

  _updateChicanePhase() {
    const wp = this.currentWaypoint;
    const n = this.racingLine.waypoints.length;

    // Check if we're in any chicane zone
    let foundChicane = null;
    for (let ci = 0; ci < this.chicaneGates.length; ci++) {
      const ch = this.chicaneGates[ci];
      // Check with wrapping
      const distFromStart = ((wp - ch.startIdx) + n) % n;
      const chicaneLen = ((ch.endIdx - ch.startIdx) + n) % n;
      if (distFromStart <= chicaneLen) {
        foundChicane = ci;
        break;
      }
    }

    if (foundChicane === null) {
      this.activeChicane = null;
      this.chicanePhase = 0;
      return;
    }

    const chicane = this.chicaneGates[foundChicane];
    if (this.activeChicane !== foundChicane) {
      this.activeChicane = foundChicane;
      this.chicanePhase = 0;
    }
    this.chicanePhase = Math.min(this.chicanePhase, chicane.gates.length - 1);

    // Advance phase: move to next gate when we pass the current gate's waypoint
    const currentGate = chicane.gates[this.chicanePhase];
    if (currentGate) {
      const distPastGate = ((wp - currentGate.waypointIdx) + n) % n;
      const advanceWaypoints = currentGate.type === 'apex' ? 0 : 3;
      // Apex targets must release immediately after the car passes them;
      // holding them for several waypoints makes tight exits over-rotate.
      if (distPastGate > advanceWaypoints && distPastGate < n / 2) {
        if (this.chicanePhase < chicane.gates.length - 1) {
          this.chicanePhase++;
        }
      }
    }
  }

  // Step 2.9: Get AI's race position (1-indexed)
  _getRacePosition(racePositions, car) {
    if (!racePositions) return 0;
    for (let i = 0; i < racePositions.length; i++) {
      const entry = racePositions[i];
      const entryPhysics = entry.car ? entry.car.physics : null;
      if (entryPhysics === car) return i + 1;
    }
    return 0;
  }
}

Object.assign(AIDriver.prototype, avoidanceMethods, recoveryMethods, techniqueMethods, controllerGeometryMethods);
