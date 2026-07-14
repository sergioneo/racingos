/** headless/cars-setup.js — createRacingLineFromTrack, createCars, unstickCar, HeadlessSimulator mixin (verbatim). */

import { selectAIPitStrategy } from '../race/race-strategy.js';

export async function createRacingLineFromTrack() {
    const curvatures = this.track.circuitLoader.computeCurvature(this.track.points);
    this.racingLine = await this.createRacingLine(this.track.points, curvatures, this.track.barrierColliders, {
      verbose: false,
      trackId: this.trackId,
      optimizedLinePath: this.options.optimizedLine || null,
      trackLimits: {
        leftPoints: this.track.leftPoints,
        rightPoints: this.track.rightPoints,
      }
    });
    console.log(`Racing line created: ${this.racingLine.waypoints.length} waypoints, ${this.racingLine.totalLength.toFixed(0)}m`);
    
    // Phase 1: Evaluate the racing line
    if (this.evaluateLine) {
      const evaluation = this.evaluateLine(this.racingLine, this.track.barrierColliders, null, {
        trackLimits: {
          leftPoints: this.track.leftPoints,
          rightPoints: this.track.rightPoints,
        }
      });
      console.log(`Lap Time: ${evaluation.lapTime.toFixed(3)}s, Avg Speed: ${(evaluation.avgSpeed * 3.6).toFixed(1)} km/h`);
      console.log(`Penalties: ${evaluation.penalties.total.toFixed(4)}, Score: ${evaluation.totalScore.toFixed(3)}`);
    }
}
  
export function createCars() {
    const startPos = this.track.getStartPosition();
    const startAngle = this.track.getStartAngle();
    
    // Get driver pool for AI selection
    let selectedDrivers;
    if (this.options.driver) {
      const codes = this.options.driver.split(',');
      selectedDrivers = [];
      for (const code of codes) {
        const driver = this.getDriverByCode(code.toUpperCase());
        if (driver) selectedDrivers.push(driver);
        else console.warn(`Unknown driver code: ${code}`);
      }
      while (selectedDrivers.length < this.options.aiCount) {
        selectedDrivers.push(selectedDrivers[selectedDrivers.length - 1]);
      }
    } else {
      const playerTeam = this.options.playerTeam || null;
      selectedDrivers = this.getRandomDriverPool(this.options.aiCount, playerTeam, []);
    }
    
    // Create AI cars
    for (let i = 0; i < selectedDrivers.length; i++) {
      const gridPos = i + 1; // Grid positions start at 1
      const gridPosition = this.getGridPosition(startPos, startAngle, gridPos);
      
      const personality = this.generateDriverPersonalityFromDriver(selectedDrivers[i], i, this.options.difficulty);

      const aiCar = new this.CarPhysics();
      // Stamp the driver code on the physics object so spatial-awareness and the
      // racecraft telemetry can identify the car (overtakeTarget points at this
      // physics object). Parity with the browser path (game/ai-setup.js). Without
      // this, every overtakeTarget serialized as the 'PLAYER' fallback.
      aiCar.driverCode = personality.driverCode;
      aiCar.position.x = gridPosition.x;
      aiCar.position.z = gridPosition.z;
      aiCar.angle = gridPosition.angle;
      aiCar.setTireCompound(this.options.tireCompound || ['SOFT', 'MEDIUM', 'HARD'][i % 3]);
      aiCar.setTirePressure(this.options.frontPressure, this.options.rearPressure);
      aiCar.setFuel(this.options.fuelLoad || (50 + Math.random() * 20));
      aiCar.setDamageMode(this.options.damageMode);
      const ai = new this.AIDriver(this.racingLine, personality, this.track.barrierColliders);
      
      // Initialize waypoint based on grid position
      ai.currentWaypoint = this.findNearestWaypoint(
        gridPosition.x,
        gridPosition.z,
        this.racingLine,
        0
      );

      this.physics.push(aiCar);
      const initialSignedDist = this.track.getLineSignedDistance('finish', aiCar.position);
      
      this.aiDrivers.push({
        physics: aiCar,
        ai: ai,
        gridPosition: gridPos,
        lapCount: 0,
        prevSignedDist: initialSignedDist,
        lapStartTime: this.time,
        hasStartedLap: !this.options.flyingLap,
        flyingLapPhase: this.options.flyingLap ? 'launch' : 'timed',
        timedLapStartTime: null,
        warmupStartTime: null,
        warmupDuration: null,
        lastLapTransitionTime: -Infinity,
        driverCode: personality.driverCode,
        driverName: personality.driverName,
        teamName: personality.teamName,
        raceStrategy: selectAIPitStrategy({
          track: this.track,
          weather: this.weatherSystem?.getCurrentConditions?.() || null,
          teamName: personality.teamName,
          difficulty: this.options.difficulty || 'hard',
          aiIndex: i,
          playerStrategy: this.raceStrategy,
        }),
        bestLapTime: null,
        lastLapTime: null,
        maxSpeed: 0,
        totalDistance: 0,
        lastPosition: { x: aiCar.position.x, z: aiCar.position.z },
        lastProgressAlong: this.racingLine.cumulativeDistances[ai.currentWaypoint] || 0,
        progressStallTime: 0,
        sectorCheckDist: -1,
        currentSectorIdx: 0,
        sectorSplitTimes: [0, 0],
        bestSectors: null,
        bestLapSectors: null,
        lastLapSectors: null,
        // Performance optimization: LOD tracking for physics updates
        physicsUpdateCounter: 0,
        physicsUpdateInterval: 1, // 1 = every frame, 2 = every 2nd frame, etc.
        aiDtAccum: 0,
        lastAIDt: 0,
        lastAIUpdated: false,
        lastInputs: null,
      });
    }
    
    console.log(`Created ${this.physics.length} AI cars`);
}

export function unstickCar(car, ai) {
    const wp = this.findNearestWaypoint(car.position.x, car.position.z, this.racingLine, ai.currentWaypoint);
    const ahead = (wp + 5) % this.racingLine.waypoints.length;
    const target = this.racingLine.waypoints[ahead];
    const next = this.racingLine.waypoints[(ahead + 2) % this.racingLine.waypoints.length];
    car.position.x = target.x;
    car.position.z = target.z;
    car.angle = Math.atan2(next.z - target.z, next.x - target.x);
    car.velocity.x = 0;
    car.velocity.z = 0;
    car.angularVelocity = 0;
    car.damage = Math.max(0, car.damage - 10);
    ai.currentWaypoint = ahead;
}

