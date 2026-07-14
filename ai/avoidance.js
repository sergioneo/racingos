import { findClosestBarrier } from './racing-line.js';
import { AI_WET_CONTROL } from '../physics/constants.js';
import { getSpatialAwareness, AWARENESS_STATES } from '../race/spatial-awareness.js';

export function updateAvoidance(car, allCars, dt, context = {}) {
  const carPos = car.position;
  const carAngle = car.angle;
  const cosA = Math.cos(carAngle);
  const sinA = Math.sin(carAngle);
  const wetControl = context.wetControl || null;
  const wetSeverity = wetControl?.severity || 0;
  const spatialAwareness = context.spatialAwareness || getSpatialAwareness(car, allCars, {
    scanRadius: 70,
    activeRadius: 30,
  });
  const awarenessState = spatialAwareness?.state || AWARENESS_STATES.CLEAR;
  const awarenessThreats = spatialAwareness?.threats || [];
  const primaryThreat = awarenessThreats[0] || null;

  let closestAhead = null;
  let closestDist = Infinity;
  let overtakeTargetInfo = null;
  let closestBehind = null;
  let closestBehindDist = Infinity;
  let closestStoppedBlocker = null;
  let closestStoppedBlockerDist = Infinity;

  // Step 2.5: Side-by-side detection
  this.carAlongsideLeft = false;
  this.carAlongsideRight = false;
  this.closestAheadDirectlyBlocking = false;
  this.closestAheadDiagonalNearby = false;
  this.closestAheadAvoidable = false;
  const continuingStaticBypass =
    this.staticObstacleBypassActive === true &&
    this.overtakeTarget &&
    this.overtakeTarget.getSpeed &&
    this.overtakeTarget.getSpeed() < 2 &&
    this.overtakeState !== 'following';
  this.staticObstacleBypass = continuingStaticBypass;
  this.staticObstaclePathOpen = continuingStaticBypass;

  for (const other of allCars) {
    if (other === car) continue;

    const dx = other.position.x - carPos.x;
    const dz = other.position.z - carPos.z;
    const forwardDist = dx * cosA + dz * sinA;
    const lateralDist = -dx * sinA + dz * cosA;

    if (this.overtakeTarget && other === this.overtakeTarget) {
      overtakeTargetInfo = { forwardDist, lateralDist };
    }

    const absLat = Math.abs(lateralDist);
    const dangerHalfWidth = 2.8;
    const alongsideForward = 12.0;
    const isDirectlyBlocking =
      forwardDist > 0 &&
      forwardDist < 36 &&
      absLat < dangerHalfWidth;
    const isDiagonalNearby =
      forwardDist > 0 &&
      forwardDist < alongsideForward &&
      absLat >= dangerHalfWidth &&
      absLat < 8.5;
    const isAheadButAvoidable =
      forwardDist > 0 &&
      forwardDist < 80 &&
      absLat >= dangerHalfWidth &&
      absLat < forwardDist * 0.45 + 4;

    if (isDirectlyBlocking || isDiagonalNearby || isAheadButAvoidable) {
      if (forwardDist < closestDist) {
        closestDist = forwardDist;
        closestAhead = {
          car: other,
          forwardDist,
          lateralDist,
          isDirectlyBlocking,
          isDiagonalNearby,
          isAheadButAvoidable,
        };
      }
    }

    if (isDirectlyBlocking && other.getSpeed() < 2 && forwardDist < 80) {
      if (forwardDist < closestStoppedBlockerDist) {
        closestStoppedBlockerDist = forwardDist;
        closestStoppedBlocker = { car: other, forwardDist, lateralDist };
      }
    }

    // Detect threats from behind
    if (forwardDist < 0 && forwardDist > -30 && Math.abs(lateralDist) < 5) {
      if (-forwardDist < closestBehindDist) {
        closestBehindDist = -forwardDist;
        closestBehind = { car: other, forwardDist, lateralDist };
      }
    }

    // Step 2.5: Detect cars alongside with a wider band so we leave room
    // before overlap instead of reacting after the door is already closed.
    if (Math.abs(forwardDist) < 5.5 && Math.abs(lateralDist) > 1.25 && Math.abs(lateralDist) < 7.25) {
      if (lateralDist < 0) {
        this.carAlongsideLeft = true;
      } else {
        this.carAlongsideRight = true;
      }
    }
  }

  this.closestAheadDist = closestAhead ? closestAhead.forwardDist : Infinity;
  this.closestAheadLateral = closestAhead ? closestAhead.lateralDist : 0;
  this.closestAheadSpeed = closestAhead ? closestAhead.car.getSpeed() : Infinity;
  this.closestBehindDist = closestBehind ? closestBehindDist : Infinity;
  this.closestAheadDirectlyBlocking = !!closestAhead?.isDirectlyBlocking;
  this.closestAheadDiagonalNearby = !!closestAhead?.isDiagonalNearby;
  this.closestAheadAvoidable = !!closestAhead?.isAheadButAvoidable;
  this.stoppedBlockerDist = closestStoppedBlocker ? closestStoppedBlocker.forwardDist : Infinity;

  this.targetLateralOffset = 0;

  const leftAwarenessThreat =
    spatialAwareness?.zones?.get('left') ||
    spatialAwareness?.zones?.get('front-left') ||
    spatialAwareness?.zones?.get('rear-left') ||
    null;
  const rightAwarenessThreat =
    spatialAwareness?.zones?.get('right') ||
    spatialAwareness?.zones?.get('front-right') ||
    spatialAwareness?.zones?.get('rear-right') ||
    null;
  const centerAwarenessThreat =
    spatialAwareness?.zones?.get('front') ||
    spatialAwareness?.zones?.get('rear') ||
    null;

  let awarenessYieldSide = 0;
  if (leftAwarenessThreat && !rightAwarenessThreat) {
    awarenessYieldSide = 1;
  } else if (rightAwarenessThreat && !leftAwarenessThreat) {
    awarenessYieldSide = -1;
  } else if (primaryThreat?.sideDist !== undefined) {
    awarenessYieldSide = primaryThreat.sideDist > 0 ? -1 : 1;
  }

  const awarenessNeedsSpace =
    awarenessState === AWARENESS_STATES.OVERLAPPED ||
    awarenessState === AWARENESS_STATES.PINCHED ||
    awarenessState === AWARENESS_STATES.THREE_WIDE ||
    (awarenessState === AWARENESS_STATES.APPROACHING &&
      primaryThreat &&
      primaryThreat.forwardDist > 0 &&
      primaryThreat.forwardDist < 28 &&
      primaryThreat.intensity > 0.38);

  if (awarenessNeedsSpace && awarenessYieldSide !== 0 && this.overtakeState === 'following' && !this.recoveryMode) {
    const awarenessPush =
      awarenessState === AWARENESS_STATES.PINCHED ? 2.8 :
      awarenessState === AWARENESS_STATES.OVERLAPPED ? 2.2 :
      awarenessState === AWARENESS_STATES.THREE_WIDE ? 1.2 :
      1.6;
    this.closeTrafficAvoidanceSide = awarenessYieldSide;
    this.closeTrafficAvoidanceTimer = Math.max(
      this.closeTrafficAvoidanceTimer,
      awarenessState === AWARENESS_STATES.PINCHED ? 1.2 : 0.9
    );
    this.targetLateralOffset = awarenessYieldSide * awarenessPush;
  } else if (awarenessState === AWARENESS_STATES.THREE_WIDE && this.overtakeState === 'following') {
    this.targetLateralOffset *= 0.25;
    this.closeTrafficAvoidanceTimer = Math.max(this.closeTrafficAvoidanceTimer, 0.6);
  } else if (centerAwarenessThreat && this.overtakeState === 'following' && !this.recoveryMode) {
    const centerYieldSide = centerAwarenessThreat.sideDist > 0 ? -1 : 1;
    this.targetLateralOffset = centerYieldSide * 1.1;
  }

  // Defensive driving — block inside line when faster car approaches
  if (
    closestBehind &&
    closestBehindDist < 20 &&
    this.overtakeState === 'following' &&
    wetSeverity <= AI_WET_CONTROL.THRESHOLDS.WET_RACECRAFT_LOCKOUT
  ) {
    const threatSpeed = closestBehind.car.getSpeed();
    if (threatSpeed > car.getSpeed() + 2 && this.personality.aggressiveness > 0.4) {
      // Step 2.11: Mirror-based defense — block the specific side attacker approaches from
      if (closestBehind.lateralDist !== undefined) {
        // Block the side the attacker is on
        const attackSide = closestBehind.lateralDist > 0 ? 1 : -1;
        this.targetLateralOffset = attackSide * 2.5;
      } else {
        // Fallback: use curvature to guess inside line
        let avgCurvature = 0;
        for (let i = 0; i < 10; i++) {
          const idx = (this.currentWaypoint + i) % this.racingLine.waypoints.length;
          avgCurvature += (this.racingLine.curvatures[idx] || 0);
        }
        this.targetLateralOffset = avgCurvature > 0 ? -2.5 : 2.5;
      }
    }

  }

  // Step 2.10: Defensive ERS deployment
  if (closestBehind && this.closestBehindDist < 10) {
    const behindCurvature = Math.abs(this.racingLine.curvatures[this.currentWaypoint] || 0);
    const speed = car.getSpeed();
    if (behindCurvature < 0.003 && speed > 50) {
      // Deploy ERS defensively on straights when being attacked
      this._defensiveERS = true;
    } else {
      this._defensiveERS = false;
    }
  } else {
    this._defensiveERS = false;
  }

  if (closestAhead) {
    // Gentle avoidance when close — prefer speed matching over big dodges.
    // Keep the chosen side briefly so dense traffic does not make us dart
    // left/right as the nearest car changes by a few centimeters.
    if (closestAhead.forwardDist < 18) {
      const desiredSide = closestAhead.lateralDist > 0 ? -1 : 1;
      const committedSide =
        this.closeTrafficAvoidanceTimer > 0 &&
        this.closeTrafficAvoidanceSide !== 0
          ? this.closeTrafficAvoidanceSide
          : desiredSide;
      this.closeTrafficAvoidanceSide = committedSide;
      this.closeTrafficAvoidanceTimer = Math.max(this.closeTrafficAvoidanceTimer, 1.0);
      this.targetLateralOffset = committedSide * 1.8;
    } else if (this.closeTrafficAvoidanceTimer > 0) {
      this.closeTrafficAvoidanceTimer = Math.max(0, this.closeTrafficAvoidanceTimer - dt);
      if (this.closeTrafficAvoidanceTimer === 0) {
        this.closeTrafficAvoidanceSide = 0;
      }
    }

    // Overtaking — zone-based (F1 consultant recommendation)
    const wpMeta = this.racingLine.waypointMeta[this.currentWaypoint];
    const curvature = Math.abs(this.racingLine.curvatures[this.currentWaypoint] || 0);

    // Determine track section type for overtaking
    let sectionType = 'NORMAL';
    let overtakeProbability = 1.0;

    const isStraight = curvature < 0.003;
    const isHeavyBraking = curvature > 0.008;
    const isChicane = wpMeta.cornerType === 'chicane';
    const isTechnical = wpMeta.cornerType === 'medium' && wpMeta.wallRisk > 0.3;

    if (isStraight && this.closestAheadDist < 40) {
      sectionType = 'OVERTAKE_ZONE';
      overtakeProbability = 1.5;
    } else if (isHeavyBraking && wpMeta.wallRisk > 0.4) {
      sectionType = 'BRAKING_ZONE';
      overtakeProbability = 1.3;
    } else if (isChicane || isTechnical) {
      sectionType = 'NO_OVERTAKE';
      overtakeProbability = 0.1;
    } else if (wpMeta.cornerType === 'sweeper' || wpMeta.cornerType === 'late_apex') {
      sectionType = 'EXIT_CRITICAL';
      overtakeProbability = 0.4;
    }

    // Distance-based no-overtake: scan ahead for risky corners within 120m
    let distToRisk = Infinity;
    let scanDist = 0;
    const wn = this.racingLine.waypoints.length;
    for (let k = 1; k < wn && scanDist < 120; k++) {
      const idx = (this.currentWaypoint + k) % wn;
      scanDist += this.racingLine.segmentLengths[(this.currentWaypoint + k - 1) % wn];
      const m = this.racingLine.waypointMeta[idx];
      if (Math.abs(this.racingLine.curvatures[idx]) > 0.008 || m.wallRisk > 0.4) {
        distToRisk = scanDist;
        break;
      }
    }

    // Step 2.9: Position-aware aggressiveness
    let positionMultiplier = 1.0;
    if (context.racePositions) {
      const totalCars = context.racePositions.length;
      const myPos = this._getRacePosition(context.racePositions, car);
      if (myPos > 0 && totalCars > 0) {
        if (myPos <= 3) {
          positionMultiplier = 0.6; // Leaders: reduce aggressiveness by 40%
        } else if (myPos > totalCars - 5) {
          positionMultiplier = 1.25; // Back of grid: increase by 25%
        }
      }
    }

    const wetOvertakeProbability =
      wetSeverity > AI_WET_CONTROL.THRESHOLDS.WET_RACECRAFT_LOCKOUT
        ? AI_WET_CONTROL.RACECRAFT.LOCKOUT_OVERTAKE_PROBABILITY
        : (wetSeverity > AI_WET_CONTROL.THRESHOLDS.WET_RACECRAFT_CAUTION
          ? AI_WET_CONTROL.RACECRAFT.CAUTION_OVERTAKE_PROBABILITY
          : 1);
    const effectiveAggression = this.personality.aggressiveness
      * (1 - wpMeta.wallRisk)
      * (wpMeta.barrierDist > 14 ? 1 : 0.25)
      * overtakeProbability
      * positionMultiplier
      * (wetControl?.overtakeAggressionMultiplier ?? 1)
      * wetOvertakeProbability;

    const stoppedObstacle = !!closestStoppedBlocker;
    if (
      stoppedObstacle &&
      !this.recoveryMode &&
      sectionType !== 'NO_OVERTAKE'
    ) {
      const maxOffset = 6.0;
      const leftPoint = {
        x: car.position.x + (-sinA) * 4,
        z: car.position.z + cosA * 4
      };
      const rightPoint = {
        x: car.position.x + sinA * 4,
        z: car.position.z + (-cosA) * 4
      };

      let leftRoom = Infinity;
      let rightRoom = Infinity;
      if (this.barriers) {
        leftRoom = findClosestBarrier(leftPoint.x, leftPoint.z, this.barriers).dist;
        rightRoom = findClosestBarrier(rightPoint.x, rightPoint.z, this.barriers).dist;
      }

      const leftOpen = leftRoom > 3.0 && !this.carAlongsideLeft;
      const rightOpen = rightRoom > 3.0 && !this.carAlongsideRight;
      if (leftOpen || rightOpen) {
        const side = leftOpen && (!rightOpen || leftRoom >= rightRoom) ? -1 : 1;
        this.staticObstacleBypass = true;
        this.staticObstaclePathOpen = true;
        this.staticObstacleBypassActive = true;
        this.overtakeState = 'committing';
        this.overtakeTarget = closestStoppedBlocker.car;
        this.overtakeTimer = 0;
        this.targetLateralOffset = side * maxOffset;
      }
    }

    // Step 2.4: Speed-delta check — need at least 3 m/s faster to initiate
    const hasSpeedAdvantage = car.getSpeed() > this.closestAheadSpeed + 3;

    if (this.overtakeState === 'following' &&
        !this.recoveryMode &&
        !this.benchmarkMode &&
        wetSeverity <= AI_WET_CONTROL.THRESHOLDS.WET_RACECRAFT_LOCKOUT &&
        sectionType !== 'NO_OVERTAKE' &&
        distToRisk > 120 &&
        hasSpeedAdvantage &&
        closestAhead.forwardDist < 30 &&
        closestAhead.forwardDist > 8 &&
        Math.random() < effectiveAggression * 0.02) {

      // Step 2.8: Smart overtake side selection
      const maxOffset = Math.min(4.0, Math.max(1.0, (wpMeta.barrierDist - 4.0) * 0.5));
      let overtakeSide;

      // Check barrier distance on both sides and which is inside for next corner
      const leftPoint = {
        x: car.position.x + (-sinA) * 4,
        z: car.position.z + cosA * 4
      };
      const rightPoint = {
        x: car.position.x + sinA * 4,
        z: car.position.z + (-cosA) * 4
      };

      let leftRoom = Infinity;
      let rightRoom = Infinity;
      if (this.barriers) {
        leftRoom = findClosestBarrier(leftPoint.x, leftPoint.z, this.barriers).dist;
        rightRoom = findClosestBarrier(rightPoint.x, rightPoint.z, this.barriers).dist;
      }

      // Find which side is inside for the next significant corner
      let nextCornerSign = 0;
      let nsd = 0;
      for (let k = 1; k < wn && nsd < 150; k++) {
        const idx = (this.currentWaypoint + k) % wn;
        nsd += this.racingLine.segmentLengths[(this.currentWaypoint + k - 1) % wn];
        const c = this.racingLine.signedCurvatures[idx];
        if (Math.abs(c) > 0.005) {
          nextCornerSign = Math.sign(c);
          break;
        }
      }

      // Score each side: more room is better, inside line for next corner is better
      const leftScore = leftRoom + (nextCornerSign > 0 ? 2 : 0);
      const rightScore = rightRoom + (nextCornerSign < 0 ? 2 : 0);

      if (leftScore > rightScore && leftRoom > 3) {
        overtakeSide = -1; // Go left
      } else if (rightRoom > 3) {
        overtakeSide = 1; // Go right
      } else {
        // Fallback: opposite side of target
        overtakeSide = closestAhead.lateralDist > 0 ? -1 : 1;
      }

      this.overtakeState = 'committing';
      this.overtakeTimer = 0;
      this.overtakeTarget = closestAhead.car;
      this.targetLateralOffset = overtakeSide * maxOffset;
    }
  } else if (this.closeTrafficAvoidanceTimer > 0) {
    this.closeTrafficAvoidanceTimer = Math.max(0, this.closeTrafficAvoidanceTimer - dt);
    if (this.closeTrafficAvoidanceTimer === 0) {
      this.closeTrafficAvoidanceSide = 0;
    }
  }

  // Abort overtake in recovery mode
  if (this.recoveryMode && this.overtakeState !== 'following') {
    this.overtakeState = 'following';
    this.overtakeTarget = null;
    this.targetLateralOffset = 0;
    this.staticObstacleBypassActive = false;
    this.staticObstacleBypass = false;
    this.staticObstaclePathOpen = false;
  }

  // Overtake state machine — cap offset by barrier distance
  const curMeta = this.racingLine.waypointMeta[this.currentWaypoint];
  const maxOvertakeOffset = this.staticObstacleBypass
    ? 6.0
    : Math.min(4.0, Math.max(1.0, (curMeta.barrierDist - 4.0) * 0.5));
  if (this.overtakeState === 'committing') {
    this.overtakeTimer += dt;
    this.targetLateralOffset = (this.lateralOffset > 0 ? 1 : -1) * maxOvertakeOffset;
    if (this.overtakeTimer > 3.0) {
      this.overtakeState = 'following';
      this.overtakeTarget = null;
    } else if (overtakeTargetInfo && overtakeTargetInfo.forwardDist < 2) {
      this.overtakeState = 'alongside';
    }
  } else if (this.overtakeState === 'alongside') {
    this.targetLateralOffset = (this.lateralOffset > 0 ? 1 : -1) * maxOvertakeOffset;
    if (!overtakeTargetInfo || overtakeTargetInfo.forwardDist < -5) {
      this.overtakeState = 'completing';
      this.overtakeTimer = 0;
      this.overtakeTarget = null;
    }
  } else if (this.overtakeState === 'completing') {
    this.overtakeTimer += dt;
    this.targetLateralOffset *= 0.95;
    if (this.overtakeTimer > 2.0) {
      this.overtakeState = 'following';
      this.staticObstacleBypassActive = false;
      this.staticObstacleBypass = false;
      this.staticObstaclePathOpen = false;
    }
  }

  // Step 2.5: Clamp lateral offset to avoid steering into alongside cars
  if (this.carAlongsideLeft && this.targetLateralOffset < -1) {
    this.targetLateralOffset = Math.max(this.targetLateralOffset, -1);
  }
  if (this.carAlongsideRight && this.targetLateralOffset > 1) {
    this.targetLateralOffset = Math.min(this.targetLateralOffset, 1);
  }

  // Smooth lateral offset — skipped during the opening-lap start phase, where the
  // lane model owns lateralOffset directly. Letting the reactive close-traffic
  // offset blend here is what collapsed the field back onto a single line.
  if (!this._startPhaseActive) {
    const lateralBlendRate = (this.staticObstacleBypass ? 4.0 : 2.0) * (wetControl?.racingLineRejoinMultiplier ?? 1);
    this.lateralOffset += (this.targetLateralOffset - this.lateralOffset) * lateralBlendRate * dt;
    const lateralLimit = this.staticObstacleBypass ? 6 : 5;
    this.lateralOffset = Math.max(-lateralLimit, Math.min(lateralLimit, this.lateralOffset));
  }
}

// Recovery state machine methods
