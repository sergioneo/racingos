import { collectPerformanceTelemetryCached } from './performance-telemetry.js';
import { buildTelemetryBlobParts } from './telemetry-serialize.js';
import { buildRacecraftTelemetry } from '../ai/racecraft-telemetry.js';

export function startTelemetry() {
    this.telemetryRecording = true;
    this.telemetryData = [];
    this.telemetryStartTime = performance.now();
    this.telemetryFrameCounter = 0;
    this.performanceTelemetryCache = { snapshot: null, lastCollectedAt: -Infinity };
  }

export function stopTelemetry() {
    this.telemetryRecording = false;
    this.downloadTelemetry();
  }

export function finalizeTelemetryRecording(endReason = 'session_end') {
    if (!this.telemetryRecording) return false;

    try {
      this.recordTelemetryFrame();
    } catch (error) {
      console.warn('Unable to capture final telemetry frame:', error);
    }

    this.telemetryRecording = false;
    this.downloadTelemetry({ endReason });
    return true;
  }

export function recordTelemetryFrame() {
    const t = (performance.now() - this.telemetryStartTime) / 1000;
    const car = this.car;
    
    // Get FPS from HUD if available
    const fps = this.hudManager?._fpsCurrent || 60;
    const getTrackLegality = (physics) => {
      const x = physics.position.x;
      const z = physics.position.z;
      const tirePositions = physics.getTirePositions ? physics.getTirePositions() : [];
      const tireSurfaces = tirePositions.map(pos =>
        this.track.getSurfaceAt ? this.track.getSurfaceAt(pos.x, pos.z) : 'unknown'
      );
      const tireOnTrack = tirePositions.map(pos =>
        this.track.isOnTrack ? this.track.isOnTrack(pos.x, pos.z) : null
      );
      const wheelsOffCount = tireOnTrack.filter(onTrack => onTrack === false).length;

      return {
        centerSurface: this.track.getSurfaceAt ? this.track.getSurfaceAt(x, z) : 'unknown',
        centerOnTrack: this.track.isOnTrack ? this.track.isOnTrack(x, z) : null,
        centerDistanceToEdge: this.track.getDistanceToTrackEdge
          ? +this.track.getDistanceToTrackEdge(x, z).toFixed(2)
          : null,
        tireSurfaces,
        tireOnTrack,
        wheelsOffCount,
        allWheelsOut: tireOnTrack.length > 0 && wheelsOffCount === tireOnTrack.length,
      };
    };
    const playerTrack = getTrackLegality(car);
    // The per-frame performance/FPS/render snapshot is the heaviest part of a
    // frame and is unrelated to racecraft. Gate it off by default (set
    // aiDebugOptions.perfTelemetry to re-enable for FPS work). Keeping it off
    // shrinks files massively and removes the finish-time serialization OOM.
    let performanceSnapshot = null;
    if (this.aiDebugOptions?.perfTelemetry) {
      performanceSnapshot = collectPerformanceTelemetryCached({
        fps,
        scene: this.scene,
        renderer: this.renderer,
        car,
        aiCars: this.aiCars || [],
        particleEffects: this.particleEffects,
        weatherSystem: this.weatherSystem,
        track: this.track,
        selectedTrack: this.selectedTrack,
        carGroup: this.carGroup,
        timings: this.performanceTimingSnapshot,
      }, this.performanceTelemetryCache, performance.now());
    }

    // Nearest AI to the player, in the player's frame — shows how the AI behaves
    // around YOU (crowding, dive-bombs) without cross-referencing every AI row.
    let playerNearby = null;
    if (this.aiCars && this.aiCars.length) {
      const cosA = Math.cos(car.angle);
      const sinA = Math.sin(car.angle);
      let best = null;
      let bestDist = Infinity;
      for (const aiCar of this.aiCars) {
        if (aiCar.physics?.isDestroyed) continue;
        const dx = aiCar.physics.position.x - car.position.x;
        const dz = aiCar.physics.position.z - car.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < bestDist) { bestDist = dist; best = { aiCar, dx, dz, dist }; }
      }
      if (best) {
        const forward = best.dx * cosA + best.dz * sinA;
        const lateral = -best.dx * sinA + best.dz * cosA;
        const side = Math.abs(forward) >= Math.abs(lateral)
          ? (forward >= 0 ? 'ahead' : 'behind')
          : (lateral >= 0 ? 'right' : 'left');
        const targetAi = best.aiCar.ai?.overtakeTarget;
        playerNearby = {
          driver: best.aiCar.driverCode,
          dist: +best.dist.toFixed(1),
          forward: +forward.toFixed(1),
          lateral: +lateral.toFixed(1),
          side,
          theirState: best.aiCar.ai?.overtakeState || null,
          targetingPlayer: targetAi ? !targetAi.driverCode : false,
        };
      }
    }

    const frame = {
      t,
      fps,
      ...(performanceSnapshot ? { performance: performanceSnapshot } : {}),
      player: {
        x: +car.position.x.toFixed(1),
        z: +car.position.z.toFixed(1),
        speed: +car.getSpeedKmh().toFixed(1),
        angle: +car.angle.toFixed(3),
        angularVel: +car.angularVelocity.toFixed(3),
        throttle: +car.lastThrottle.toFixed(2),
        brake: +car.lastBrake.toFixed(2),
        steer: +car.steerAngle.toFixed(3),
        gear: car.gear,
        rpm: Math.round(car.rpm),
        fuel: +car.fuel.toFixed(1),
        tireWear: car.tireWear.map(w => +w.toFixed(1)),
        tireTemp: car.tireTemp.map(t => Math.round(t)),
        tirePressureCold: {
          front: +(car.tirePressureCold?.front ?? 23).toFixed(1),
          rear: +(car.tirePressureCold?.rear ?? 21.5).toFixed(1),
        },
        tirePressureHot: car.getTireHotPressures ? car.getTireHotPressures().map(p => +p.toFixed(1)) : null,
        damage: Math.round(car.damage),
        components: car.components ? {
          frontWing:  Math.round(car.components.frontWing?.damage  ?? 0),
          rearWing:   Math.round(car.components.rearWing?.damage   ?? 0),
          floor:      Math.round(car.components.floor?.damage      ?? 0),
          engine:     Math.round(car.components.engine?.damage     ?? 0),
          gearbox:    Math.round(car.components.gearbox?.damage    ?? 0),
          chassis:    Math.round(car.components.chassis?.damage    ?? 0),
          susp: {
            FL: Math.round(car.components.suspension?.FL?.damage ?? 0),
            FR: Math.round(car.components.suspension?.FR?.damage ?? 0),
            RL: Math.round(car.components.suspension?.RL?.damage ?? 0),
            RR: Math.round(car.components.suspension?.RR?.damage ?? 0),
          },
          suspBroken:     ['FL','FR','RL','RR'].filter(c => car.components.suspension?.[c]?.broken),
          wheelPunctured: ['FL','FR','RL','RR'].filter(c => car.components.wheels?.[c]?.punctured),
          fwDetached: !!car.components.frontWing?.detached,
          rwDetached: !!car.components.rearWing?.detached,
        } : null,
        effectivePower: car.getEffectivePower ? +car.getEffectivePower().toFixed(2) : null,
        ersCharge: Math.round(car.getBatteryPercent()),
        ersDeployKW: Math.round(car.ersDeployKW || 0),
        ersHarvestKW: Math.round(car.ersHarvestKW || 0),
        deployMode: car.deployMode || null,
        ersClipping: car.isClipping ? car.isClipping() : false,
        aeroMode: car.aeroMode,
        lap: this.playerLapCount,
        nearby: playerNearby,
        ...playerTrack,
      },
      ai: []
    };

    if (this.aiCars) {
      for (const aiCar of this.aiCars) {
        const p = aiCar.physics;
        const inputs = aiCar.lastInputs || {};
        const ai = aiCar.ai;
        const debug = ai.lastDebug || {};
        const targetSpeedMps = debug.targetSpeed || 0;
        const lineTargetSpeedMps = this.racingLine?.targetSpeeds?.[ai.currentWaypoint] || 0;
        const lineTargetSpeedKmh = lineTargetSpeedMps * 3.6;
        const runtimeTargetSpeedKmh = targetSpeedMps * 3.6;
        const aiTrack = getTrackLegality(p);
        frame.ai.push({
          driver: aiCar.driverCode,
          x: +p.position.x.toFixed(1),
          z: +p.position.z.toFixed(1),
          speed: +p.getSpeedKmh().toFixed(1),
          angle: +p.angle.toFixed(3),
          throttle: +(inputs.throttle || 0).toFixed(2),
          brake: +(inputs.brake || 0).toFixed(2),
          steer: +(inputs.steer || 0).toFixed(3),
          gear: p.gear,
          tirePressureHot: p.getTireHotPressures ? p.getTireHotPressures().map(psi => +psi.toFixed(1)) : null,
          lap: aiCar.lapCount,
          wp: ai.currentWaypoint,
          targetSpeed: +targetSpeedMps.toFixed(1),
          targetSpeedMps: +targetSpeedMps.toFixed(2),
          targetSpeedKmh: +runtimeTargetSpeedKmh.toFixed(1),
          lineTargetSpeedKmh: +lineTargetSpeedKmh.toFixed(1),
          speedVsLineTargetKmh: +(p.getSpeedKmh() - lineTargetSpeedKmh).toFixed(1),
          targetVsLineTargetKmh: +(runtimeTargetSpeedKmh - lineTargetSpeedKmh).toFixed(1),
          latOffset: +ai.lateralOffset.toFixed(2),
          deviation: +(debug.deviation || 0).toFixed(2),
          damage: Math.round(p.damage),
          racecraft: buildRacecraftTelemetry(ai),
          ...aiTrack,
          debug: this.aiDebugOptions.debugTelemetry ? {
            actualSpeedKmh: +(debug.actualSpeedKmh || 0).toFixed(1),
            lineTargetSpeedKmh: +(debug.lineTargetSpeedKmh || 0).toFixed(1),
            speedErrorKmh: +(debug.speedErrorKmh || 0).toFixed(1),
            targetSpeedBeforeFloorKmh: +(debug.targetSpeedBeforeFloorKmh || 0).toFixed(1),
            runtimeTargetFloorKmh: +(debug.runtimeTargetFloorKmh || 0).toFixed(1),
            runtimeTargetFloorApplied: !!debug.runtimeTargetFloorApplied,
            runtimeTargetFloorMode: debug.runtimeTargetFloorMode || 'none',
            closestAheadDist: Number.isFinite(debug.closestAheadDist) ? +debug.closestAheadDist.toFixed(1) : null,
            closestAheadSpeedKmh: debug.closestAheadSpeedKmh === null || debug.closestAheadSpeedKmh === undefined
              ? null
              : +debug.closestAheadSpeedKmh.toFixed(1),
            brakingDistanceRemaining: debug.brakingDistanceRemaining === null || debug.brakingDistanceRemaining === undefined
              ? null
              : +debug.brakingDistanceRemaining.toFixed(1),
            predictedStoppingDistance: debug.predictedStoppingDistance === null || debug.predictedStoppingDistance === undefined
              ? null
              : +debug.predictedStoppingDistance.toFixed(1),
            brakingTargetSpeedKmh: debug.brakingTargetSpeedKmh === null || debug.brakingTargetSpeedKmh === undefined
              ? null
              : +debug.brakingTargetSpeedKmh.toFixed(1),
            requestedBrake: +(debug.requestedBrake || 0).toFixed(2),
            brakeAfterTrail: +(debug.brakeAfterTrail || 0).toFixed(2),
            brakeBeforeRotationPriority: +(debug.brakeBeforeRotationPriority || 0).toFixed(2),
            rotationPriorityActive: !!debug.rotationPriorityActive,
            rotationPriorityCandidate: !!debug.rotationPriorityCandidate,
            trailBrakeEntryActive: !!debug.trailBrakeEntryActive,
            trailBrakeReleaseActive: !!debug.trailBrakeReleaseActive,
            trailBrakeDistanceToApex: debug.trailBrakeDistanceToApex === null || debug.trailBrakeDistanceToApex === undefined
              ? null
              : +debug.trailBrakeDistanceToApex.toFixed(1),
            trailBrakeApexIdx: debug.trailBrakeApexIdx ?? null,
            trailBrakeProgress: +(debug.trailBrakeProgress || 0).toFixed(2),
            trailBrakeTargetFloorKmh: +(debug.trailBrakeTargetFloorKmh || 0).toFixed(1),
            trailBrakeSuppressRecovery: !!debug.trailBrakeSuppressRecovery,
            trailBrakeBrakeCap: debug.trailBrakeBrakeCap === null || debug.trailBrakeBrakeCap === undefined
              ? null
              : +debug.trailBrakeBrakeCap.toFixed(2),
            trailBrakeBrakeCapApplied: !!debug.trailBrakeBrakeCapApplied,
            trailBrakeLookaheadActive: !!debug.trailBrakeLookaheadActive,
            trailBrakeApexBias: +(debug.trailBrakeApexBias || 0).toFixed(2),
            finalBrake: +(debug.finalBrake || 0).toFixed(2),
            requestedSteer: +(debug.requestedSteer || 0).toFixed(3),
            finalSteer: +(debug.finalSteer || 0).toFixed(3),
            effectiveSteerEstimate: +(p.lastEffectiveSteerInput || 0).toFixed(3),
            brakeSteerReduction: +(p.lastBrakeSteerReduction || 0).toFixed(3),
            lateralError: debug.lateralError === null || debug.lateralError === undefined ? null : +debug.lateralError.toFixed(2),
            yawAngleErrorDeg: +(debug.yawAngleErrorDeg || 0).toFixed(1),
            yawRateErrorDeg: +(debug.yawRateErrorDeg || 0).toFixed(1),
            trackForwardDot: +(debug.trackForwardDot || 0).toFixed(3),
            lookAheadDist: debug.lookAheadDist === null || debug.lookAheadDist === undefined ? null : +debug.lookAheadDist.toFixed(1),
            lookDistance: debug.lookDistance === null || debug.lookDistance === undefined ? null : +debug.lookDistance.toFixed(1),
            lookIdx: debug.lookIdx ?? null,
            targetCurvature: debug.targetCurvature === null || debug.targetCurvature === undefined ? null : +debug.targetCurvature.toFixed(5),
            waypointDelta: debug.waypointDelta || 0,
            waypointJump: !!debug.waypointJump,
            steerSaturated: !!debug.steerSaturated,
            steerSaturationMs: debug.steerSaturationMs || 0,
            cornerRecoveryCandidate: !!debug.cornerRecoveryCandidate,
            aiDt: +(aiCar.lastAIDt || 0).toFixed(4),
            physicsDt: +(aiCar.lastPhysicsDt || 0).toFixed(4),
            physicsSteps: aiCar.lastPhysicsSteps || 0,
            distanceToPlayer: +(aiCar.lastDistanceToPlayer || 0).toFixed(1),
            lodTier: aiCar.lastLODTier || 'unknown',
          } : undefined,
        });
      }
    }

    // Add flag data. Flag timestamps are normalized to seconds-since-recording-
    // start (matching frame `t`) — raw performance.now() ms can't be aligned to
    // the telemetry timeline, which was the yellow-flag logging bug.
    if (this.flagController) {
      const yellowState = this.flagController.getYellowState();
      const toSeconds = (ms) =>
        (Number.isFinite(ms) && ms > 0 ? +((ms - this.telemetryStartTime) / 1000).toFixed(2) : null);
      const loc = yellowState.incidentLocation;
      frame.flags = {
        yellow: {
          active: this.flagController.isYellowActive(),
          fullCourse: this.flagController.isFullCourseYellow(),
          type: yellowState.type,
          // sectors only meaningful for local yellows; full-course → null (not an
          // ambiguous empty array).
          sectors: yellowState.type === 'local' ? Array.from(yellowState.sectors) : null,
          cause: yellowState.cause,
          deployedAt: toSeconds(yellowState.deployedAt),
          incidentLocation: loc ? { x: +loc.x.toFixed(1), z: +loc.z.toFixed(1) } : null,
          incidentLapDistance: Number.isFinite(yellowState.incidentLapDistance)
            ? +yellowState.incidentLapDistance.toFixed(1)
            : null,
          activeIncidentCount: this.flagController.incidents?.size ?? 0,
        },
        blueFlags: this.flagController.getActiveBlueFlags().map(f => ({
          carId: f.carId,
          shownAt: toSeconds(f.shownAt),
          acknowledged: f.acknowledged,
        })),
      };
    }

    // Add race state
    frame.race = {
      gameMode: this.gameMode,
      lapState: this.lapState,
      playerLap: this.playerLapCount,
      raceFlag: this.raceFlag ? {
        type: this.raceFlag.type,
        message: this.raceFlag.message,
        target: this.raceFlag.target,
      } : null,
    };

    // Add race positions if available
    if (this.racePositions && this.racePositions.length > 0) {
      frame.race.positions = this.racePositions.map((p, i) => ({
        position: i + 1,
        type: p.type,
        driverCode: p.driverCode || p.car?.driverCode || 'UNK',
        lapCount: p.lapCount,
        dnf: p.dnf || false,
      }));
    }

    this.telemetryData.push(frame);
  }

export function startPlayerLapTrace(source = 'unknown') {
    if (this.spectatorMode || !this.car) return;

    this.playerLapTraceFrameCounter = 0;
    this.playerLapTrace = {
      schema: 'racingos-player-reference-lap/v1',
      purpose: 'human_reference_for_ai_refinement',
      track: this.selectedTrack?.id || 'unknown',
      trackName: this.selectedTrack?.name || this.track?.name || 'unknown',
      mode: this.gameMode,
      lap: (this.playerLapCount || 0) + 1,
      startedAt: new Date().toISOString(),
      startSource: source,
      startTimeMs: this.lapStartTime || performance.now(),
      sectorSplits: this.track?.sectorSplits || [],
      trackLines: this.track?.lines || {},
      trackLength: this.racingLine?.totalLength || this.track?.length || null,
      samples: [],
      validity: {
        wheelsOffSamples: 0,
        allWheelsOutSamples: 0,
        offTrackCenterSamples: 0,
        maxWheelsOff: 0,
      },
    };
    this.recordPlayerLapTraceFrame(true);
    // Ghosts: start a fresh ghost recording on the same lap-start boundary
    // (covers authored, qualifying and waypoint-fallback paths via this funnel).
    this.ghostManager?.onLapStarted();
  }

export function completePlayerLapTrace(lapTime, source = 'unknown') {
    if (!this.playerLapTrace || !Number.isFinite(lapTime)) return;

    this.recordPlayerLapTraceFrame(true);
    const trace = this.playerLapTrace;
    trace.lapTime = lapTime;
    trace.lapTimeSeconds = +(lapTime / 1000).toFixed(3);
    trace.completedAt = new Date().toISOString();
    trace.completeSource = source;
    trace.sampleCount = trace.samples.length;

    if (trace.sampleCount > 2 && lapTime < (this.bestPlayerLapTrace?.lapTime ?? Infinity)) {
      this.bestPlayerLapTrace = JSON.parse(JSON.stringify(trace));
      console.log(`Captured new best reference lap: ${this.raceManager.formatLapTime(lapTime)} (${trace.sampleCount} samples)`);
    }

    // Ghosts: finalise + persist the just-completed lap. Reads trace.validity
    // (still set here) to classify clean/invalid, so this MUST run before the
    // trace is cleared below. Fire-and-forget (IndexedDB write is async).
    this.ghostManager?.onLapCompleted({ lapTimeMs: lapTime, sectorTimesMs: this.lastCompletedSectorTimes });

    this.playerLapTrace = null;
  }

export function recordPlayerLapTraceFrame(force = false) {
    if (!this.playerLapTrace || !this.car || !this.playerHasStartedLap) return;
    if (!force && ++this.playerLapTraceFrameCounter % 3 !== 0) return;

    const car = this.car;
    const waypoint = this.racingLine && this.findNearestWaypoint
      ? this.findNearestWaypoint(car.position.x, car.position.z, this.racingLine, this.playerWaypoint || 0)
      : (this.playerWaypoint || 0);
    this.playerWaypoint = waypoint;

    const distance = this.getRaceLapDistance ? this.getRaceLapDistance(waypoint) : 0;
    const linePoint = this.racingLine?.waypoints?.[waypoint] || null;
    const tirePositions = car.getTirePositions ? car.getTirePositions() : [];
    const tireOnTrack = tirePositions.map(pos =>
      this.track?.isOnTrack ? this.track.isOnTrack(pos.x, pos.z) : null
    );
    const wheelsOffCount = tireOnTrack.filter(onTrack => onTrack === false).length;
    const centerOnTrack = this.track?.isOnTrack ? this.track.isOnTrack(car.position.x, car.position.z) : null;
    const allWheelsOut = tireOnTrack.length > 0 && wheelsOffCount === tireOnTrack.length;

    if (wheelsOffCount > 0) this.playerLapTrace.validity.wheelsOffSamples++;
    if (allWheelsOut) this.playerLapTrace.validity.allWheelsOutSamples++;
    if (centerOnTrack === false) this.playerLapTrace.validity.offTrackCenterSamples++;
    this.playerLapTrace.validity.maxWheelsOff = Math.max(this.playerLapTrace.validity.maxWheelsOff, wheelsOffCount);

    const dx = linePoint ? car.position.x - linePoint.x : 0;
    const dz = linePoint ? car.position.z - linePoint.z : 0;
    this.playerLapTrace.samples.push({
      t: +((performance.now() - this.playerLapTrace.startTimeMs) / 1000).toFixed(3),
      distance: +distance.toFixed(2),
      sector: this.getSectorForDistance ? this.getSectorForDistance(distance) : null,
      waypoint,
      x: +car.position.x.toFixed(2),
      z: +car.position.z.toFixed(2),
      speedKmh: +car.getSpeedKmh().toFixed(1),
      angle: +car.angle.toFixed(4),
      throttle: +(car.lastThrottle || 0).toFixed(3),
      brake: +(car.lastBrake || 0).toFixed(3),
      steer: +(car.steerAngle || 0).toFixed(4),
      gear: car.gear,
      rpm: Math.round(car.rpm || 0),
      aeroMode: car.aeroMode,
      ersCharge: car.getBatteryPercent ? Math.round(car.getBatteryPercent()) : null,
      racingLine: linePoint ? {
        x: +linePoint.x.toFixed(2),
        z: +linePoint.z.toFixed(2),
        deviation: +Math.hypot(dx, dz).toFixed(2),
        targetSpeedKmh: +((this.racingLine.targetSpeeds?.[waypoint] || 0) * 3.6).toFixed(1),
        curvature: +(this.racingLine.curvatures?.[waypoint] || 0).toFixed(6),
      } : null,
      legality: {
        centerSurface: this.track?.getSurfaceAt ? this.track.getSurfaceAt(car.position.x, car.position.z) : 'unknown',
        centerOnTrack,
        centerDistanceToEdge: this.track?.getDistanceToTrackEdge
          ? +this.track.getDistanceToTrackEdge(car.position.x, car.position.z).toFixed(2)
          : null,
        tireOnTrack,
        wheelsOffCount,
        allWheelsOut,
      },
    });
  }

export function downloadBestLapTrace() {
    if (!this.bestPlayerLapTrace) {
      console.warn('No completed best reference lap captured yet.');
      return;
    }

    const payload = {
      ...this.bestPlayerLapTrace,
      exportedAt: new Date().toISOString(),
      note: 'Human reference lap for AI/racing-line refinement. Do not use as a literal optimized line without smoothing, legality checks, and speed-profile regeneration.',
    };
    const json = JSON.stringify(payload);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reference-lap-${payload.track}-${payload.lapTimeSeconds.toFixed(3)}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

export function downloadTelemetry(options = {}) {
    if (this.telemetryData.length === 0) return;

    const fpsSamples = this.telemetryData
      .map(frame => frame.performance?.fps ?? frame.fps)
      .filter(value => Number.isFinite(value));
    const timingKeys = ['frameMs', 'simulationMs', 'playerMs', 'aiMs', 'uiMs', 'renderMs'];
    const timingSummary = {};
    for (const key of timingKeys) {
      const values = this.telemetryData
        .map(frame => frame.performance?.timings?.[key])
        .filter(value => Number.isFinite(value));
      if (values.length > 0) {
        timingSummary[key] = {
          min: +Math.min(...values).toFixed(3),
          avg: +(values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3),
          max: +Math.max(...values).toFixed(3),
        };
      }
    }
    const summary = fpsSamples.length > 0 ? {
      fps: {
        min: Math.min(...fpsSamples),
        avg: +(fpsSamples.reduce((sum, value) => sum + value, 0) / fpsSamples.length).toFixed(1),
        max: Math.max(...fpsSamples),
      },
      timings: timingSummary,
      peakRender: this.telemetryData.reduce((best, frame) => {
        const render = frame.performance?.renderer;
        if (!render) return best;
        return {
          calls: Math.max(best.calls, render.calls ?? 0),
          triangles: Math.max(best.triangles, render.triangles ?? 0),
          geometries: Math.max(best.geometries, render.geometries ?? 0),
          textures: Math.max(best.textures, render.textures ?? 0),
        };
      }, { calls: 0, triangles: 0, geometries: 0, textures: 0 }),
    } : null;

    const frames = this.telemetryData;
    const meta = {
      track: this.selectedTrack?.id || 'unknown',
      date: new Date().toISOString(),
      endedAt: new Date().toISOString(),
      endReason: options.endReason || 'manual',
      duration: +frames[frames.length - 1].t.toFixed(2),
      frames: frames.length,
      sampleRate: '10Hz',
      performanceSummary: summary,
    };

    try {
      // Stream per-frame JSON into Blob chunks — never materialize one giant
      // string. That single JSON.stringify allocation over the full-race array
      // was the race-finish crash (OOM / RangeError: Invalid string length);
      // mid-race downloads only worked because the dataset was smaller.
      const parts = buildTelemetryBlobParts(meta, frames);
      const blob = new Blob(parts, { type: 'application/json' });
      console.log(`Telemetry export: ${frames.length} frames, ${(blob.size / 1048576).toFixed(1)} MB (${meta.endReason})`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `telemetry-${meta.track}-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error(`Telemetry download failed (${frames.length} frames):`, error);
    } finally {
      this.telemetryData = [];
    }
  }
