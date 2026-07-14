export const PIT_STATES = {
  RACING: 'RACING',
  PIT_ENTRY: 'PIT_ENTRY',
  PIT_LANE: 'PIT_LANE',
  STOPPING: 'STOPPING',
  STOPPED: 'STOPPED',
  PIT_EXIT: 'PIT_EXIT',
};

// Team to pit box mapping (each team gets 2 adjacent boxes)
const TEAM_PIT_BOXES = {
  'Titan Dynamics': [0, 1],
  'Scuderia Aurora': [2, 3],
  'Nova Racing': [4, 5],
  'Zenith Motorsport': [6, 7],
  'Emerald GP': [8, 9],
  'Atlas Motorsport': [10, 11],
  'Orion Racing': [12, 13],
  'Pulse Academy Racing': [14, 15],
  'Forge Competition': [16, 17],
  'Falcon Racing': [18, 19],
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function normalizeAngle(angle) {
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

function smoothstep(edge0, edge1, value) {
  if (edge0 === edge1) return value >= edge1 ? 1 : 0;
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export class PitStopManager {
  constructor(pitLane, game = null) {
    this.pitLane = pitLane;
    this.game = game;
    this.cars = new Map(); // carId -> pit state object
    this.pitBoxMarker = null; // Visual marker for player's pit box
    this.stoppingZone = null; // Visual stopping zone
    this._traceLastFrameAt = new Map();
  }

  registerCar(carId, physicsCar, boxIndex = -1, teamName = null) {
    this.cars.set(carId, {
      carId,
      physics: physicsCar,
      pitState: PIT_STATES.RACING,
      pitRequested: false,
      pitBoxIndex: boxIndex >= 0 ? boxIndex : this._assignBox(carId, teamName),
      stopTimer: 0,
      stopDuration: 2.5,
      releaseHoldTimer: 0,
      wingChange: false,
      handoverTimer: 0,
      handoverDuration: 0.7,
      lastExitSteer: 0,
      newCompound: null,
      compoundsUsed: new Set([physicsCar.tireCompound]),
      totalStops: 0,
      teamName: teamName,
      pitLaneAlong: null,
      pitZoneLossTimer: 0,
    });
    this._trace(carId, 'register', this.cars.get(carId), {
      boxIndex: this.cars.get(carId)?.pitBoxIndex,
      teamName,
      compound: physicsCar.tireCompound,
    });
  }

  _isTraceEnabled() {
    return true;
  }

  _nowMs() {
    return globalThis.performance?.now?.() ?? Date.now();
  }

  _round(value, digits = 2) {
    return Number.isFinite(value) ? Number(value.toFixed(digits)) : value;
  }

  _zoneSnapshot(state) {
    const car = state?.physics;
    const pitLane = this.pitLane;
    if (!car || !pitLane) return {};

    const x = car.position.x;
    const z = car.position.z;
    const nearest = pitLane._getNearestCenterlineSample
      ? pitLane._getNearestCenterlineSample(x, z)
      : null;
    const box = pitLane.pitBoxes?.[state.pitBoxIndex];
    const along = nearest?.distanceAlong;
    const distanceToBoxAlong = box && Number.isFinite(along)
      ? box.distance - along
      : null;
    const boxDist = box
      ? Math.hypot(box.position.x - x, box.position.z - z)
      : null;

    return {
      x: this._round(x, 1),
      z: this._round(z, 1),
      speedKmh: this._round(car.getSpeedKmh ? car.getSpeedKmh() : car.getSpeed?.() * 3.6, 1),
      entry: pitLane.isInPitEntry?.(x, z) || false,
      lane: pitLane.isInPitLane?.(x, z) || false,
      exit: pitLane.isInPitExit?.(x, z) || false,
      speedZone: pitLane.isInSpeedLimitZone?.(x, z) || false,
      along: this._round(along, 1),
      trackedAlong: this._round(state.pitLaneAlong, 1),
      boxDistanceAlong: this._round(distanceToBoxAlong, 1),
      boxDist: this._round(boxDist, 1),
      lateral: this._round(nearest?.lateral, 2),
      centerDistance: this._round(nearest?.distance, 2),
    };
  }

  _trace(carId, event, state, extra = {}) {
    if (!this._isTraceEnabled()) return;
    const payload = {
      event,
      carId,
      pitState: state?.pitState,
      requested: !!state?.pitRequested,
      compound: state?.newCompound || null,
      box: state?.pitBoxIndex,
      handoverTimer: this._round(state?.handoverTimer, 3),
      handoverFraction: this._round(this.getHandoverFraction(carId), 3),
      zoneLossTimer: this._round(state?.pitZoneLossTimer, 3),
      stopTimer: this._round(state?.stopTimer, 3),
      totalStops: state?.totalStops,
      ...this._zoneSnapshot(state),
      ...extra,
    };
    console.log('[PIT TRACE]', payload);
  }

  _traceFrame(carId, event, state, extra = {}, intervalMs = 250) {
    if (!this._isTraceEnabled()) return;
    const key = `${carId}:${event}`;
    const now = this._nowMs();
    const previous = this._traceLastFrameAt.get(key) || 0;
    if (now - previous < intervalMs) return;
    this._traceLastFrameAt.set(key, now);
    this._trace(carId, event, state, extra);
  }

  _setPitState(state, nextState, reason = '') {
    if (state.pitState === nextState) return;
    const prevState = state.pitState;
    state.pitState = nextState;
    state.pitZoneLossTimer = 0;
    this._trace(state.carId, 'state-change', state, { from: prevState, to: nextState, reason });
  }

  _assignBox(carId, teamName = null) {
    // Team-based assignment
    if (teamName && TEAM_PIT_BOXES[teamName]) {
      const boxes = TEAM_PIT_BOXES[teamName];
      // Check if first box is taken, use second if available
      for (const boxIdx of boxes) {
        let taken = false;
        for (const [id, state] of this.cars) {
          if (state.pitBoxIndex === boxIdx) {
            taken = true;
            break;
          }
        }
        if (!taken) return boxIdx;
      }
      // Both boxes taken, return first
      return boxes[0];
    }
    
    // Fallback: assign boxes sequentially
    let idx = 0;
    for (const [id] of this.cars) {
      if (id === carId) return idx % this.pitLane.pitBoxes.length;
      idx++;
    }
    return this.cars.size % this.pitLane.pitBoxes.length;
  }

  getPitBoxForTeam(teamName, carIndex = 0) {
    const boxes = TEAM_PIT_BOXES[teamName];
    if (!boxes) return 0;
    return boxes[Math.min(carIndex, boxes.length - 1)];
  }

  requestPit(carId, compound) {
    const state = this.cars.get(carId);
    if (!state) return;
    state.pitRequested = true;
    state.newCompound = compound;
    this._trace(carId, 'request', state, { requestedCompound: compound });
  }

  cancelPit(carId) {
    const state = this.cars.get(carId);
    if (!state || state.pitState !== PIT_STATES.RACING) return;
    state.pitRequested = false;
    state.newCompound = null;
    this._trace(carId, 'cancel', state);
  }

  getState(carId) {
    return this.cars.get(carId) || null;
  }

  isInPit(carId) {
    const state = this.cars.get(carId);
    return state && state.pitState !== PIT_STATES.RACING;
  }

  update(dt) {
    for (const [carId, state] of this.cars) {
      this._updateCar(carId, state, dt);
    }
    
    // Update pit box marker for player
    this._updatePitBoxMarker(dt);
  }

  _updatePitBoxMarker(dt) {
    if (!this.pitLane) return;

    const playerState = this.cars.get('player');
    if (!playerState) return;

    const car = playerState.physics;
    const pos = car.position;
    const distance = this.getDistanceToPitBox('player', pos.x, pos.z);
    const pitState = playerState.pitState;

    if (this.pitBoxMarker) {
      if (this.pitBoxMarker.update) {
        this.pitBoxMarker.update(dt, distance);
      }
      const markerVisible = pitState === PIT_STATES.PIT_LANE ||
                            pitState === PIT_STATES.STOPPING ||
                            pitState === PIT_STATES.PIT_ENTRY;
      if (this.pitBoxMarker.group) {
        this.pitBoxMarker.group.visible = markerVisible;
      }
    }

    if (this.stoppingZone && this.stoppingZone.update) {
      this.stoppingZone.update(distance, pitState);
    }

    this._updateServiceVisuals(dt, playerState);
  }

  _updateServiceVisuals(dt, playerState) {
    const scene = this.pitLane._pitMarkerScene;
    if (!scene) return;

    const pitState = playerState.pitState;

    if (pitState === PIT_STATES.STOPPED) {
      // Create visuals on first STOPPED frame
      if (!playerState.serviceVisuals) {
        playerState.serviceVisuals = this.pitLane.createPitServiceCrew(
          playerState.pitBoxIndex, scene
        );
        playerState._serviceVisualsTimer = 0;
      }
      if (playerState.serviceVisuals) {
        playerState.serviceVisuals.show();
        const initial = playerState.stopTimerInitial || playerState.stopDuration;
        const progress = Math.max(0, 1 - playerState.stopTimer / initial);
        // Once service timer done but still in STOPPED (safe release hold), show lollipop as green
        if (playerState.stopTimer <= 0) {
          playerState.serviceVisuals.release();
        }
        playerState.serviceVisuals.update(dt, progress);
      }
    } else if (pitState === PIT_STATES.PIT_EXIT) {
      // Keep visible briefly after release (lollipop shows GO)
      if (playerState.serviceVisuals) {
        playerState.serviceVisuals.release();
        playerState.serviceVisuals.update(dt, 1);
        playerState._serviceVisualsTimer = (playerState._serviceVisualsTimer || 0) + dt;
        if (playerState._serviceVisualsTimer > 1.2) {
          playerState.serviceVisuals.dispose();
          playerState.serviceVisuals = null;
          playerState._serviceVisualsTimer = 0;
        }
      }
    } else {
      // Any other state: clean up if present
      if (playerState.serviceVisuals) {
        playerState.serviceVisuals.dispose();
        playerState.serviceVisuals = null;
        playerState._serviceVisualsTimer = 0;
      }
    }
  }

  getDistanceToPitBox(carId, x, z) {
    const state = this.cars.get(carId);
    if (!state || !this.pitLane) return Infinity;
    
    const box = this.pitLane.pitBoxes[state.pitBoxIndex];
    if (!box) return Infinity;
    
    const dx = box.position.x - x;
    const dz = box.position.z - z;
    return Math.sqrt(dx * dx + dz * dz);
  }

  _getDistanceAlong(x, z) {
    return this.pitLane?._getNearestCenterlineSample
      ? this.pitLane._getNearestCenterlineSample(x, z).distanceAlong
      : 0;
  }

  _getTrackedDistanceAlong(state, x, z) {
    const along = this._getDistanceAlong(x, z);
    if (!Number.isFinite(along)) return 0;
    if (
      state.pitState === PIT_STATES.PIT_ENTRY ||
      state.pitState === PIT_STATES.PIT_LANE ||
      state.pitState === PIT_STATES.STOPPING ||
      state.pitState === PIT_STATES.PIT_EXIT
    ) {
      const previous = Number.isFinite(state.pitLaneAlong) ? state.pitLaneAlong : along;
      // Nearest-centerline projection can jump backward near overlapping
      // pit geometry. Keep active pit progress mostly monotonic so the car
      // never decides to reverse to a missed garage.
      state.pitLaneAlong = Math.max(along, previous - 2);
      return state.pitLaneAlong;
    }
    state.pitLaneAlong = null;
    return along;
  }

  _getPitLanePointAtDistance(distance, lane = 'service') {
    if (!this.pitLane?._getLaneEdgesAtDistance || !this.pitLane?._getPositionAtDistance) {
      return null;
    }

    const clampedDistance = clamp(distance, 0, this.pitLane.totalLength || distance);
    const edges = this.pitLane._getLaneEdgesAtDistance(clampedDistance);
    if (!edges) return this.pitLane._getPositionAtDistance(clampedDistance);

    if (typeof lane === 'number') return this.pitLane._lerpPoint(edges.inner, edges.outer, lane);
    if (lane === 'fast') return this.pitLane._lerpPoint(edges.inner, edges.outer, 0.36);
    if (lane === 'center') {
      return this.pitLane._getPositionAtDistance(clampedDistance);
    }
    return this.pitLane._lerpPoint(edges.inner, edges.outer, 0.84);
  }

  _getAssignedBoxPoint(state) {
    const box = this.pitLane?.pitBoxes?.[state.pitBoxIndex];
    if (!box) return null;
    return this._getPitLanePointAtDistance(box.distance, 'service') || box.position;
  }

  _getEntryBlendWindow(boxDistance) {
    const pitWidth = this.pitLane?.width || 8;
    const idealLength = clamp(pitWidth * 6, 50, 90);
    const availableBeforeBox = Math.max(18, boxDistance - (this.pitLane?.entryEndDistance || 0));
    const blendLength = clamp(Math.min(idealLength, availableBeforeBox - 8), 30, 120);
    return {
      start: Math.max(0, boxDistance - blendLength),
      end: Math.max(0, boxDistance - 20),
    };
  }

  _getExitBlendWindow(boxDistance) {
    const totalLength = this.pitLane?.totalLength || boxDistance + 50;
    return {
      start: Math.min(totalLength, boxDistance + 15),
      end: Math.min(totalLength, boxDistance + 50),
    };
  }

  _getEntryLaneFraction(boxDistance, distanceAlong) {
    const window = this._getEntryBlendWindow(boxDistance);
    return 0.36 + (0.84 - 0.36) * smoothstep(window.start, window.end, distanceAlong);
  }

  _getExitLaneFraction(boxDistance, distanceAlong) {
    const window = this._getExitBlendWindow(boxDistance);
    return 0.84 + (0.36 - 0.84) * smoothstep(window.start, window.end, distanceAlong);
  }

  _getThrottleBrakeForTarget(car, targetSpeedKmh) {
    const speedKmh = car.getSpeedKmh ? Math.abs(car.getSpeedKmh()) : Math.abs(car.getSpeed() * 3.6);
    const target = Math.max(0, targetSpeedKmh);

    if (target < 1) {
      return { throttle: 0, brake: speedKmh > 0.8 ? 1 : 0.7 };
    }

    if (speedKmh > target + 3) {
      return {
        throttle: 0,
        brake: clamp((speedKmh - target) / 24, 0.12, 1),
      };
    }

    if (speedKmh < target - 4) {
      return {
        throttle: clamp(0.18 + (target - speedKmh) / 45, 0.18, 0.62),
        brake: 0,
      };
    }

    return { throttle: 0.12, brake: 0 };
  }

  _steerToward(car, target) {
    if (!target) return 0;
    const dx = target.x - car.position.x;
    const dz = target.z - car.position.z;
    const desiredAngle = Math.atan2(dz, dx);
    const angleError = normalizeAngle(desiredAngle - car.angle);
    return clamp(angleError / (Math.PI / 3), -1, 1);
  }

  _getApproachInput(state) {
    const car = state.physics;
    const box = this.pitLane?.pitBoxes?.[state.pitBoxIndex];
    if (!box) return null;

    const along = this._getTrackedDistanceAlong(state, car.position.x, car.position.z);
    const distanceToBoxAlong = box.distance - along;
    const lookahead = clamp(car.getSpeed() * 0.85 + 10, 10, 24);
    const targetDistance = Math.min(box.distance, along + lookahead);
    const laneFraction = this._getEntryLaneFraction(box.distance, targetDistance);
    const target = distanceToBoxAlong <= 12
      ? this._getAssignedBoxPoint(state)
      : this._getPitLanePointAtDistance(targetDistance, laneFraction);

    let targetSpeedKmh;
    if (state.pitState === PIT_STATES.PIT_ENTRY) {
      // In the entry zone, prioritize stabilizing/slowing; do not accelerate
      // to the limiter line while the car is still committing to the chute.
      const entryEndDistance = this.pitLane.entryEndDistance ?? (this.pitLane.totalLength * 0.3);
      const distanceToSpeedZone = Math.max(0, entryEndDistance - along);
      const brakingTarget = Math.sqrt(distanceToSpeedZone * 12) * 3.6;
      targetSpeedKmh = clamp(brakingTarget, 45, 85);
    } else {
      // In PIT_LANE (speed-limit zone), stay on the limiter in the fast lane
      // until the final garage approach. The separate STOPPING state handles
      // the crawl into the box once we are close enough.
      if (distanceToBoxAlong > 30) {
        targetSpeedKmh = 78;
      } else if (distanceToBoxAlong > 0) {
        const brakingTargetMs = Math.sqrt(distanceToBoxAlong * 10.0);
        targetSpeedKmh = clamp(brakingTargetMs * 3.6, 8, 62);
      } else {
        targetSpeedKmh = 0;
      }
    }

    const control = this._getThrottleBrakeForTarget(car, targetSpeedKmh);
    return {
      throttle: control.throttle,
      brake: control.brake,
      steer: this._steerToward(car, target),
      handbrake: false,
    };
  }

  _getStoppingInput(state) {
    const car = state.physics;
    const target = this._getAssignedBoxPoint(state);
    const distance = target
      ? Math.hypot(target.x - car.position.x, target.z - car.position.z)
      : 0;
    const targetSpeedKmh = distance > 1.4 ? clamp(distance * 4.0, 3, 18) : 0;
    const control = this._getThrottleBrakeForTarget(car, targetSpeedKmh);
    return {
      throttle: control.throttle,
      brake: control.brake,
      steer: this._steerToward(car, target),
      handbrake: false,
    };
  }

  _getExitInput(state) {
    const car = state.physics;
    const box = this.pitLane?.pitBoxes?.[state.pitBoxIndex];
    const along = this._getTrackedDistanceAlong(state, car.position.x, car.position.z);
    const lookahead = clamp(car.getSpeed() * 0.9 + 10, 10, 24);
    const targetDistance = along + lookahead;
    const laneFraction = box ? this._getExitLaneFraction(box.distance, targetDistance) : 0.36;
    const target = this._getPitLanePointAtDistance(targetDistance, laneFraction);

    // Hold limiter speed while still in the speed-limit zone, then ramp up
    // once the car is genuinely on pit exit and the limiter has released.
    const exitStart = this.pitLane?.exitStartDistance ?? (this.pitLane?.totalLength * 0.7);
    const totalLength = this.pitLane?.totalLength ?? (exitStart + 50);
    const exitZoneLength = Math.max(1, totalLength - exitStart);
    const distancePastExit = clamp(along - exitStart, 0, exitZoneLength);
    const exitFraction = distancePastExit / exitZoneLength;
    const inSpeedLimitZone = this.pitLane?.isInSpeedLimitZone?.(car.position.x, car.position.z);
    const targetSpeedKmh = inSpeedLimitZone
      ? 78
      : 80 + 80 * exitFraction; // 80 → 160 km/h over exit zone

    const control = this._getThrottleBrakeForTarget(car, targetSpeedKmh);
    return {
      throttle: control.throttle,
      brake: control.brake,
      steer: this._steerToward(car, target),
      handbrake: false,
    };
  }

  _updateCar(carId, state, dt) {
    const car = state.physics;
    const x = car.position.x;
    const z = car.position.z;
    const speed = car.getSpeed();
    const pitLane = this.pitLane;

    // Pit limiter enforces only within the speed limit zone (after the timing line).
    // The braking zone before that line is intentionally unprotected — drivers brake into it.
    const inSpeedLimitZone = pitLane.isInSpeedLimitZone(x, z);
    const shouldHaveLimiter = inSpeedLimitZone;

    if (shouldHaveLimiter && !car.pitLimiterActive) {
      car.setPitLimiter(true);
      state._pitSpeedViolated = false; // reset per zone entry
      this._trace(carId, 'limiter-on', state);
    } else if (!shouldHaveLimiter && car.pitLimiterActive) {
      car.setPitLimiter(false);
      this._trace(carId, 'limiter-off', state);
    }

    // Speed violation detection: report once per zone entry if over the limit
    if (inSpeedLimitZone && !state._pitSpeedViolated) {
      const speedKmh = car.getSpeedKmh ? Math.abs(car.getSpeedKmh()) : Math.abs(car.getSpeed() * 3.6);
      if (speedKmh > 80) {
        state._pitSpeedViolated = true;
        this.game?.raceStewards?.report({
          type: 'pit_speeding',
          carId,
          data: { speedKmh: Math.round(speedKmh), limitKmh: 80 },
          lapNumber: car.lapCount || 0,
        });
      }
    }

    if (state.pitRequested || state.pitState !== PIT_STATES.RACING || state.handoverTimer > 0) {
      this._traceFrame(carId, 'update', state, { dt: this._round(dt, 4) });
    }

    switch (state.pitState) {
      case PIT_STATES.RACING:
        if (state.handoverTimer > 0) state.handoverTimer -= dt;
        if (state.pitRequested) {
          // A request should only commit when the car is actually in the
          // authored pit-entry funnel. Generic pit-lane proximity can overlap
          // the racing surface near pit exit, especially just after S/F.
          if (pitLane.isInPitEntry(x, z)) {
            this._setPitState(state, PIT_STATES.PIT_ENTRY, 'requested inside entry');
          } else if (pitLane.isInSpeedLimitZone(x, z) && !pitLane.isInPitExit(x, z)) {
            const box = pitLane.pitBoxes[state.pitBoxIndex];
            const distanceAlong = this._getTrackedDistanceAlong(state, x, z);
            if (box && box.distance - distanceAlong > 8) {
              this._setPitState(state, PIT_STATES.PIT_LANE, 'requested in speed zone before box');
            } else {
              this._traceFrame(carId, 'request-wait-after-box', state, {
                boxDistanceAlong: this._round(box ? box.distance - distanceAlong : null, 1),
              }, 500);
            }
          } else {
            this._traceFrame(carId, 'request-wait-zone', state, {
              reason: pitLane.isInPitExit(x, z) ? 'in-exit' : 'not-entry-or-speed-zone',
            }, 500);
          }
        }
        break;

      case PIT_STATES.PIT_ENTRY:
        if (pitLane.isInPitLane(x, z)) {
          const laneSample = pitLane._getNearestCenterlineSample
            ? pitLane._getNearestCenterlineSample(x, z)
            : null;
          const securelyInLane = !laneSample ||
            Math.abs(laneSample.lateral || 0) < Math.max(1, (pitLane.halfWidth || 4) - 0.75);
          const distanceAlong = this._getTrackedDistanceAlong(state, x, z);
          if (!pitLane.isInPitEntry(x, z) || (securelyInLane && distanceAlong > 25)) {
            this._setPitState(state, PIT_STATES.PIT_LANE, 'entry settled into pit lane');
          }
        }
        // Pit-entry geometry can flicker near authored joins. Do not cancel
        // on a single bad frame; otherwise assist can release while the car is
        // still pointed at pit-entry furniture.
        if (!pitLane.isInPitEntry(x, z) && !pitLane.isInPitLane(x, z)) {
          state.pitZoneLossTimer = (state.pitZoneLossTimer || 0) + dt;
          this._traceFrame(carId, 'entry-zone-loss', state, {
            lossTimer: this._round(state.pitZoneLossTimer, 3),
          }, 150);
          if (state.pitZoneLossTimer > 1.0) {
            const approachInputs = this._getApproachInput(state);
            state.lastExitSteer = approachInputs?.steer || 0;
            state.handoverTimer = Math.max(state.handoverTimer || 0, 0.8);
            this._setPitState(state, PIT_STATES.RACING, 'entry zone lost for >1s');
            state.pitRequested = false;
            this._trace(carId, 'request-cleared', state, { reason: 'entry miss abort' });
          }
        } else {
          if (state.pitZoneLossTimer > 0) {
            this._trace(carId, 'entry-zone-recovered', state, {
              previousLossTimer: this._round(state.pitZoneLossTimer, 3),
            });
          }
          state.pitZoneLossTimer = 0;
        }
        break;

      case PIT_STATES.PIT_LANE: {
        const box = pitLane.pitBoxes[state.pitBoxIndex];
        const distanceAlong = this._getTrackedDistanceAlong(state, x, z);
        const distanceToBox = this.getDistanceToPitBox(carId, x, z);
        const distanceToBoxAlong = box ? box.distance - distanceAlong : Infinity;
        if (box && distanceToBoxAlong < -8) {
          this._setPitState(state, PIT_STATES.PIT_EXIT, 'missed/passed assigned box');
        } else if (box && ((distanceToBoxAlong >= -2 && distanceToBoxAlong < 8) || distanceToBox < 5.5)) {
          this._setPitState(state, PIT_STATES.STOPPING, 'arrived at assigned box');
        }
        break;
      }

      case PIT_STATES.STOPPING: {
        const box = pitLane.pitBoxes[state.pitBoxIndex];
        const distanceToBox = this.getDistanceToPitBox(carId, x, z);
        if (speed < 0.5 && distanceToBox < 4.5) {
          this._setPitState(state, PIT_STATES.STOPPED, 'stationary in box');
          // Base stop + front wing change if significantly damaged or detached
          const fw = car.components?.frontWing;
          state.wingChange = fw && (fw.detached || fw.damage > 40);
          state.stopTimer = state.stopDuration + (state.wingChange ? 8 : 0);
          state.stopTimerInitial = state.stopTimer;
          this._trace(carId, 'service-start', state, {
            wingChange: !!state.wingChange,
            stopTimer: this._round(state.stopTimer, 3),
          });
        } else if (box) {
          const distanceAlong = this._getTrackedDistanceAlong(state, x, z);
          if (box.distance - distanceAlong < -8) {
            this._setPitState(state, PIT_STATES.PIT_EXIT, 'passed box without stopping');
          }
        }
        break;
      }

      case PIT_STATES.STOPPED:
        if (state.stopTimer > 0) {
          state.stopTimer -= dt;
        } else {
          // Service complete — hold for safe release if another car is approaching
          state.releaseHoldTimer += dt;
          const unsafe = state.releaseHoldTimer < 2.0 && this._isUnsafeToRelease(carId, state);
          if (!unsafe) {
            if (state.newCompound) {
              car.setTireCompound(state.newCompound);
              state.compoundsUsed.add(state.newCompound);
            }
            if (state.wingChange && car.components?.frontWing) {
              car.components.frontWing.damage = 0;
              car.components.frontWing.detached = false;
            }
            state.wingChange = false;
            state.totalStops++;
            state.releaseHoldTimer = 0;
            this._setPitState(state, PIT_STATES.PIT_EXIT, 'service complete release');
            state.pitRequested = false;
            this._trace(carId, 'request-cleared', state, { reason: 'service complete' });
          } else {
            this._traceFrame(carId, 'release-held', state, {
              releaseHoldTimer: this._round(state.releaseHoldTimer, 3),
            }, 250);
          }
        }
        break;

      case PIT_STATES.PIT_EXIT: {
        // Track last steer output for handover blending
        const exitInputs = this._getExitInput(state);
        if (exitInputs) state.lastExitSteer = exitInputs.steer;
        if (!pitLane.isInPitLane(x, z)) {
          // Start handover fade — player control blends back in over handoverDuration
          state.handoverTimer = state.handoverDuration;
          this._setPitState(state, PIT_STATES.RACING, 'left pit lane exit');
          state.newCompound = null;
          state.pitRequested = false;
          this._trace(carId, 'compound-cleared', state);
        }
        break;
      }
    }
  }

  _isUnsafeToRelease(carId, state) {
    const box = this.pitLane?.pitBoxes?.[state.pitBoxIndex];
    if (!box) return false;
    for (const [otherId, otherState] of this.cars) {
      if (otherId === carId) continue;
      if (otherState.pitState !== PIT_STATES.PIT_LANE && otherState.pitState !== PIT_STATES.PIT_ENTRY) continue;
      const otherAlong = this._getDistanceAlong(otherState.physics.position.x, otherState.physics.position.z);
      const distanceToBox = box.distance - otherAlong;
      // Danger: approaching car is within 25 m behind to 5 m ahead of this box
      if (distanceToBox > -5 && distanceToBox < 25) return true;
    }
    return false;
  }

  // Get override inputs for pit lane autopilot.
  getInputOverride(carId) {
    const state = this.cars.get(carId);
    if (!state) return null;

    if (state.pitState === PIT_STATES.PIT_ENTRY || state.pitState === PIT_STATES.PIT_LANE) {
      const input = this._getApproachInput(state);
      this._traceFrame(carId, 'input-approach', state, {
        throttle: this._round(input?.throttle, 3),
        brake: this._round(input?.brake, 3),
        steer: this._round(input?.steer, 3),
      }, 250);
      return input;
    }
    if (state.pitState === PIT_STATES.STOPPING) {
      const input = this._getStoppingInput(state);
      this._traceFrame(carId, 'input-stopping', state, {
        throttle: this._round(input?.throttle, 3),
        brake: this._round(input?.brake, 3),
        steer: this._round(input?.steer, 3),
      }, 250);
      return input;
    }
    if (state.pitState === PIT_STATES.STOPPED) {
      const input = { throttle: 0, brake: 1, steer: 0, handbrake: false };
      this._traceFrame(carId, 'input-stopped', state, input, 500);
      return input;
    }
    if (state.pitState === PIT_STATES.PIT_EXIT) {
      const input = this._getExitInput(state);
      this._traceFrame(carId, 'input-exit', state, {
        throttle: this._round(input?.throttle, 3),
        brake: this._round(input?.brake, 3),
        steer: this._round(input?.steer, 3),
      }, 250);
      return input;
    }
    // Handover fade: return last autopilot target so game.js can blend toward player inputs
    if (state.pitState === PIT_STATES.RACING && state.handoverTimer > 0) {
      const input = { throttle: 0.25, brake: 0, steer: state.lastExitSteer || 0, handbrake: false };
      this._traceFrame(carId, 'input-handover', state, {
        throttle: this._round(input.throttle, 3),
        brake: this._round(input.brake, 3),
        steer: this._round(input.steer, 3),
      }, 250);
      return input;
    }
    return null;
  }

  // Returns 1 during active pit states (full override), fades 1→0 during handover, 0 after.
  getHandoverFraction(carId) {
    const state = this.cars.get(carId);
    if (!state) return 0;
    if (state.pitState === PIT_STATES.PIT_ENTRY) return 0.75;
    if (state.pitState !== PIT_STATES.RACING) return 1;
    if (state.handoverTimer <= 0) return 0;
    return clamp(state.handoverTimer / state.handoverDuration, 0, 1);
  }

  // Get pit box world position for a car
  getPitBoxPosition(carId) {
    const state = this.cars.get(carId);
    if (!state) return null;
    const box = this.pitLane.pitBoxes[state.pitBoxIndex];
    return box ? box.position : null;
  }

  getStopProgress(carId) {
    const state = this.cars.get(carId);
    if (!state || state.pitState !== PIT_STATES.STOPPED) return -1;
    const duration = Math.max(0.001, state.stopTimerInitial || state.stopDuration);
    return clamp(1 - (state.stopTimer / duration), 0, 1);
  }
}
