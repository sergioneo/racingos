/**
 * DeterministicSimulator - Extended HeadlessSimulator for testing
 * 
 * Provides:
 * - Seeded random number generation for full reproducibility
 * - Manual car positioning by waypoint or coordinates
 * - Fixed personality overrides
 * - Enhanced telemetry capture for assertions
 */

import { HeadlessSimulator } from '../headless.js';

// Simple seeded PRNG (mulberry32)
function createSeededRandom(seed) {
  return function() {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export class DeterministicSimulator extends HeadlessSimulator {
  constructor(trackId, options = {}) {
    super(trackId, options);
    
    this.testSeed = options.seed || 12345;
    this.originalRandom = Math.random;
    this.scenario = options.scenario || null;
    
    // Enhanced telemetry for testing
    this.aiStateHistory = [];
    this.checkpointResults = [];
  }
  
  async init() {
    // Install seeded random before initialization
    if (this.options.deterministic) {
      const rng = createSeededRandom(this.testSeed);
      Math.random = rng;
    }
    
    await super.init();
    
    // Apply scenario-specific setup if provided
    if (this.scenario) {
      await this.applyScenario(this.scenario);
      this.updatePositions();
      this.recordTelemetry();
    }
  }
  
  async applyScenario(scenario) {
    // Override weather for determinism
    if (this.weatherSystem && scenario.weather) {
      // Weather is already initialized, but we can set static conditions
    }
    
    // Reposition cars according to scenario
    if (scenario.cars) {
      this.repositionCars(scenario.cars);
    }
  }
  
  repositionCars(carConfigs) {
    // Clear existing cars
    this.physics = [];
    this.aiDrivers = [];
    this.staticScenarioCars = [];
    
    // Create cars at specified positions
    for (let i = 0; i < carConfigs.length; i++) {
      const config = carConfigs[i];
      
      const aiCar = new this.CarPhysics();
      
      // Set position
      if (config.position) {
        const pos = this.resolvePosition(config.position);
        aiCar.position.x = pos.x;
        aiCar.position.z = pos.z;
        aiCar.angle = pos.angle;
      }
      
      // Set initial speed
      if (config.speed !== undefined) {
        const speedMs = config.speed / 3.6;
        aiCar.velocity.x = Math.cos(aiCar.angle) * speedMs;
        aiCar.velocity.z = Math.sin(aiCar.angle) * speedMs;
      }

      if (config.angleOffset !== undefined) {
        aiCar.angle += config.angleOffset;
      }
      
      // Configure car
      aiCar.setTireCompound(config.tireCompound || 'MEDIUM');
      if (config.tirePressure) {
        aiCar.setTirePressure(config.tirePressure.front, config.tirePressure.rear);
      }
      aiCar.setFuel(config.fuel || 50);
      aiCar.setDamageMode('none');

      if (config.static) {
        this.physics.push(aiCar);
        this.staticScenarioCars.push({
          physics: aiCar,
          driverCode: config.code || `STATIC${i}`,
          driverName: config.name || `Static Car ${i}`,
          teamName: config.team || 'Scenario Obstacle',
        });
        continue;
      }
      
      // Create AI with personality
      let personality;
      if (config.personality) {
        // Use provided personality as base, fill in defaults
        personality = this.createTestPersonality(config, i);
      } else {
        // Generate from driver code or use default
        const driver = config.code ? this.getDriverByCode(config.code) : null;
        personality = driver 
          ? this.generateDriverPersonalityFromDriver(driver, i, 'hard')
          : this.generateDriverPersonality(i, 'hard');
      }
      
      const ai = new this.AIDriver(this.racingLine, personality, this.track.barrierColliders);
      if (config.scriptedInputs) {
        const originalUpdate = ai.update.bind(ai);
        ai.update = (...args) => {
          const physics = args[0];
          const scripted = this.resolveScriptedInputs(config.scriptedInputs, {
            car: aiCar,
            physics,
            driverCode: config.code || `CAR${i}`,
            time: this.time,
            frame: this.frame,
          });
          const replace = config.scriptedInputMode === 'replace' || scripted.steer !== undefined;
          const base = replace ? {
            throttle: 0,
            brake: 0,
            steer: 0,
            handbrake: false,
            overtake: false,
            boost: false,
          } : originalUpdate(...args);

          return { ...base, ...scripted };
        };
      }
      
      // Set initial waypoint
      if (config.position && config.position.waypoint !== undefined) {
        ai.currentWaypoint = config.position.waypoint % this.racingLine.waypoints.length;
      } else {
        ai.currentWaypoint = this.findNearestWaypoint(
          aiCar.position.x,
          aiCar.position.z,
          this.racingLine,
          0
        );
      }
      
      // Initialize driver state
      const initialSignedDist = this.track.getLineSignedDistance
        ? this.track.getLineSignedDistance('finish', aiCar.position)
        : 0;
      
      this.physics.push(aiCar);
      this.aiDrivers.push({
        physics: aiCar,
        ai: ai,
        lapCount: 0,
        prevSignedDist: initialSignedDist,
        lapStartTime: this.time,
        hasStartedLap: true,
        flyingLapPhase: 'timed',
        timedLapStartTime: 0,
        warmupStartTime: null,
        warmupDuration: null,
        lastLapTransitionTime: -Infinity,
        driverCode: config.code || `CAR${i}`,
        driverName: config.name || `Driver ${i}`,
        teamName: config.team || 'Test Team',
        bestLapTime: null,
        lastLapTime: null,
        maxSpeed: 0,
        totalDistance: 0,
        lastPosition: { x: aiCar.position.x, z: aiCar.position.z },
        lastProgressAlong: this.racingLine.cumulativeDistances[ai.currentWaypoint] || 0,
        progressStallTime: 0,
        physicsUpdateCounter: 0,
        physicsUpdateInterval: 1,
        aiDtAccum: 0,
        lastAIDt: 0,
        lastAIUpdated: false,
        lastInputs: null,
      });
    }
  }
  
  resolvePosition(posSpec) {
    if (posSpec.x !== undefined && posSpec.z !== undefined) {
      // Absolute coordinates
      return {
        x: posSpec.x,
        z: posSpec.z,
        angle: posSpec.angle || 0
      };
    }
    
    if (posSpec.waypoint !== undefined) {
      // Waypoint-based positioning
      const wpIdx = posSpec.waypoint % this.racingLine.waypoints.length;
      const wp = this.racingLine.waypoints[wpIdx];
      const nextWp = this.racingLine.waypoints[(wpIdx + 1) % this.racingLine.waypoints.length];
      
      // Calculate track direction
      const angle = Math.atan2(nextWp.z - wp.z, nextWp.x - wp.x);
      
      // Apply lateral offset (perpendicular to track direction)
      const lateralOffset = posSpec.lateralOffset || 0;
      const perpAngle = angle + Math.PI / 2;
      const x = wp.x + Math.cos(perpAngle) * lateralOffset;
      const z = wp.z + Math.sin(perpAngle) * lateralOffset;
      
      return { x, z, angle };
    }
    
    if (posSpec.distance !== undefined) {
      // Distance along track
      const targetDist = posSpec.distance % this.racingLine.totalLength;
      let accumDist = 0;
      let wpIdx = 0;
      
      for (let i = 0; i < this.racingLine.cumulativeDistances.length - 1; i++) {
        if (this.racingLine.cumulativeDistances[i + 1] > targetDist) {
          wpIdx = i;
          break;
        }
      }
      
      return this.resolvePosition({ 
        waypoint: wpIdx, 
        lateralOffset: posSpec.lateralOffset 
      });
    }
    
    // Default to start position
    return {
      x: this.track.startPosition.x,
      z: this.track.startPosition.z,
      angle: this.track.startAngle
    };
  }
  
  createTestPersonality(config, index) {
    // Start with generated personality or defaults
    const base = config.code 
      ? this.generateDriverPersonalityFromDriver(
          this.getDriverByCode(config.code) || { code: config.code, name: config.name, team: config.team, country: '', number: index },
          index,
          'hard'
        )
      : this.generateDriverPersonality(index, 'hard');
    
    // Override with provided values
    return {
      ...base,
      ...config.personality,
      driverCode: config.code || base.driverCode,
      driverName: config.name || base.driverName,
      teamName: config.team || base.teamName,
    };
  }

  resolveScriptedInputs(scriptedInputs, context) {
    if (typeof scriptedInputs === 'function') {
      return scriptedInputs(context) || {};
    }

    if (Array.isArray(scriptedInputs)) {
      const phase = scriptedInputs.find(step => {
        if (step.untilTime !== undefined) return context.time <= step.untilTime;
        if (step.untilSpeedKmh !== undefined) return context.physics.getSpeedKmh() <= step.untilSpeedKmh;
        if (step.aboveSpeedKmh !== undefined) return context.physics.getSpeedKmh() >= step.aboveSpeedKmh;
        return true;
      });
      return phase?.inputs || phase || {};
    }

    return scriptedInputs || {};
  }
  
  step(dt) {
    super.step(dt);
    
    // Capture AI state for testing
    if (this.frame % 5 === 0) { // Every 5 frames
      this.captureAIState();
    }
    
    // Check scenario checkpoints
    if (this.scenario && this.scenario.checkpoints) {
      this.evaluateCheckpoints();
    }
  }
  
  captureAIState() {
    const state = {
      time: this.time,
      frame: this.frame,
      cars: this.aiDrivers.map(aiCar => ({
        driverCode: aiCar.driverCode,
        position: { x: aiCar.physics.position.x, z: aiCar.physics.position.z },
        speed: aiCar.physics.getSpeedKmh(),
        angle: aiCar.physics.angle,
        waypoint: aiCar.ai.currentWaypoint,
        lateralOffset: aiCar.ai.lateralOffset,
        targetLateralOffset: aiCar.ai.targetLateralOffset,
        overtakeState: aiCar.ai.overtakeState,
        overtakeTarget: aiCar.ai.overtakeTarget ? aiCar.driverCode : null,
        closestAheadDist: aiCar.ai.closestAheadDist,
        closestBehindDist: aiCar.ai.closestBehindDist,
        carAlongsideLeft: aiCar.ai.carAlongsideLeft,
        carAlongsideRight: aiCar.ai.carAlongsideRight,
        recoveryMode: aiCar.ai.recoveryMode,
        inputs: aiCar.lastInputs,
      }))
    };
    this.aiStateHistory.push(state);
  }
  
  evaluateCheckpoints() {
    for (const checkpoint of this.scenario.checkpoints) {
      if (checkpoint.evaluated) continue;
      
      const shouldEvaluate = checkpoint.atTime !== undefined
        ? this.time >= checkpoint.atTime
        : checkpoint.atFrame !== undefined
        ? this.frame >= checkpoint.atFrame
        : false;
      
      if (shouldEvaluate) {
        try {
          const result = checkpoint.assert({
            cars: this.aiDrivers,
            positions: this.racePositions,
            events: this.events,
            time: this.time,
            telemetry: this.telemetry,
          });
          this.checkpointResults.push({
            description: checkpoint.description,
            passed: !!result,
            time: this.time,
          });
        } catch (e) {
          this.checkpointResults.push({
            description: checkpoint.description,
            passed: false,
            error: e.message,
            time: this.time,
          });
        }
        checkpoint.evaluated = true;
      }
    }
  }
  
  async run() {
    try {
      // Reseed at the simulation boundary so the sim's RNG stream is independent of how
      // many Math.random() calls track/render SETUP consumed during init(). Setup
      // consumption is order-dependent across configs run in one process (canvas-texture
      // generators in circuit-loader draw from the global RNG, and a texture cache makes
      // the draw count depend on which tracks loaded earlier). Reseeding here makes the
      // simulation a pure function of (seed, config) — order-independent. The deeper fix
      // (render setup must not touch the sim RNG) is tracked in test/baselines/README.md.
      if (this.options.deterministic) {
        Math.random = createSeededRandom(this.testSeed);
      }

      const results = await super.run();

      // Restore original random
      if (this.options.deterministic) {
        Math.random = this.originalRandom;
      }
      
      // Add test-specific data to results
      return {
        ...results,
        aiStateHistory: this.aiStateHistory,
        checkpointResults: this.checkpointResults,
        seed: this.testSeed,
      };
    } catch (e) {
      // Ensure random is restored even on error
      if (this.options.deterministic) {
        Math.random = this.originalRandom;
      }
      throw e;
    }
  }
  
  getResults() {
    const results = super.getResults();
    
    // Add AI state summary
    results.aiStateHistory = this.aiStateHistory;
    results.checkpointResults = this.checkpointResults;
    
    return results;
  }
}
