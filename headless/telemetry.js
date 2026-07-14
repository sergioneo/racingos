/** headless/telemetry.js — recordTelemetry per-car snapshot, HeadlessSimulator mixin (verbatim). */


import { collectPerformanceTelemetryCached } from '../game/performance-telemetry.js';
import { buildRacecraftTelemetry } from '../ai/racecraft-telemetry.js';
export function recordTelemetry() {
    const snapshot = {
      time: this.time,
      frame: this.frame,
      cars: []
    };
    const getTrackLegality = (physics) => {
      const x = physics.position.x;
      const z = physics.position.z;
      const tirePositions = physics.getTirePositions ? physics.getTirePositions() : [];
      const tireSurfaces = tirePositions.map(pos => this.getSurfaceAt(pos.x, pos.z));
      const tireOnTrack = tirePositions.map(pos => this.isOnTrack(pos.x, pos.z));
      const wheelsOffCount = tireOnTrack.filter(onTrack => onTrack === false).length;

      return {
        centerSurface: this.getSurfaceAt(x, z),
        centerOnTrack: this.isOnTrack(x, z),
        centerDistanceToEdge: this.surfaceDetector
          ? +this.surfaceDetector.getDistanceToTrackEdge(x, z).toFixed(2)
          : null,
        tireSurfaces,
        tireOnTrack,
        wheelsOffCount,
        allWheelsOut: tireOnTrack.length > 0 && wheelsOffCount === tireOnTrack.length,
      };
    };
    // Performance snapshot gated off by default (parity with browser) — keeps
    // telemetry files lean. Enable via options.perfTelemetry when profiling.
    if (this.options.perfTelemetry) {
      snapshot.performance = collectPerformanceTelemetryCached({
        fps: null,
        scene: null,
        renderer: null,
        aiCars: this.aiDrivers,
        weatherSystem: this.weatherSystem,
        track: this.track,
        selectedTrack: null,
        carGroup: null,
      }, this.performanceTelemetryCache, this.time * 1000);
    }
    
    // AI cars
    for (const aiCar of this.aiDrivers) {
      const wp = aiCar.ai.currentWaypoint;
      const wpPos = this.racingLine.waypoints[wp];
      const carX = aiCar.physics.position.x;
      const carZ = aiCar.physics.position.z;
      const targetSpeedMps = aiCar.ai.lastDebug?.targetSpeed || 0;
      const lineTargetSpeedMps = this.racingLine.targetSpeeds?.[wp] || 0;
      const lineTargetSpeedKmh = lineTargetSpeedMps * 3.6;
      const runtimeTargetSpeedKmh = targetSpeedMps * 3.6;
      const trackLegality = getTrackLegality(aiCar.physics);
      const velocityHeading = Math.atan2(aiCar.physics.velocity.z, aiCar.physics.velocity.x);
      let headingDelta = velocityHeading - aiCar.physics.angle;
      while (headingDelta > Math.PI) headingDelta -= Math.PI * 2;
      while (headingDelta < -Math.PI) headingDelta += Math.PI * 2;
      snapshot.cars.push({
        driver: aiCar.driverCode,
        racecraft: buildRacecraftTelemetry(aiCar.ai),
        latOffset: +aiCar.ai.lateralOffset.toFixed(2),
        damage: Math.round(aiCar.physics.damage || 0),
        x: carX,
        z: carZ,
        angle: aiCar.physics.angle,
        angularVelocity: aiCar.physics.angularVelocity,
        velocityHeading,
        headingDelta,
        speed: aiCar.physics.getSpeedKmh(),
        targetSpeedKmh: +runtimeTargetSpeedKmh.toFixed(1),
        lineTargetSpeedKmh: +lineTargetSpeedKmh.toFixed(1),
        speedVsLineTargetKmh: +(aiCar.physics.getSpeedKmh() - lineTargetSpeedKmh).toFixed(1),
        targetVsLineTargetKmh: +(runtimeTargetSpeedKmh - lineTargetSpeedKmh).toFixed(1),
        lap: aiCar.lapCount,
        flyingLapPhase: aiCar.flyingLapPhase,
        waypoint: wp,
        wpX: wpPos ? wpPos.x : 0,
        wpZ: wpPos ? wpPos.z : 0,
        surface: this.getSurfaceAt(carX, carZ),
        tirePressureHot: aiCar.physics.getTireHotPressures ? aiCar.physics.getTireHotPressures().map(psi => +psi.toFixed(1)) : null,
        ...trackLegality,
        aiDt: aiCar.lastAIDt,
        aiThinkUpdated: aiCar.lastAIUpdated,
        aiThinkSkip: this.options.aiThinkSkip,
        physicsDt: aiCar.lastPhysicsDt,
        physicsSteps: aiCar.lastPhysicsSteps,
        lodTier: aiCar.lastLODTier,
        effectiveSteerEstimate: aiCar.physics.lastEffectiveSteerInput,
        brakeSteerReduction: aiCar.physics.lastBrakeSteerReduction,
        bodySlipAngle: aiCar.physics._bodySlipAngle || 0,
        frontSlipAngle: aiCar.physics.lastFrontSlipAngle || 0,
        rearSlipAngle: aiCar.physics.lastRearSlipAngle || 0,
        staticFrontLoad: aiCar.physics.lastStaticFrontLoad || null,
        staticRearLoad: aiCar.physics.lastStaticRearLoad || null,
        frontNormalLoad: aiCar.physics.lastFrontNormalLoad || null,
        rearNormalLoad: aiCar.physics.lastRearNormalLoad || null,
        longitudinalLoadTransfer: aiCar.physics.lastLongitudinalLoadTransfer || 0,
        aeroMode: aiCar.physics.getAeroMode ? aiCar.physics.getAeroMode() : aiCar.physics.aeroMode,
        aeroTransition: aiCar.physics.getAeroTransition ? +aiCar.physics.getAeroTransition().toFixed(3) : null,
        ersDeployKW: +(aiCar.physics.ersDeployKW || 0).toFixed(1),
        batteryPct: aiCar.physics.getBatteryPercent ? +aiCar.physics.getBatteryPercent().toFixed(1) : null,
        lapEnergyPct: aiCar.physics.getLapEnergyPercent ? +aiCar.physics.getLapEnergyPercent().toFixed(1) : null,
        debug: this.options.debugTelemetry ? aiCar.ai.lastDebug : undefined,
      });
    }
    
    this.telemetry.push(snapshot);
}
  
