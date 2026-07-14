import { 
  CAR, CAR_DIMENSIONS, CAR_COLLISION, COLLISION_ZONES, BARRIER_PROPERTIES, 
  DAMAGE_PROFILES, PHYSICS, TIRE_COMPOUNDS, Vec3, normalizeDamageMode,
  TIRE_PHYSICS, TIRE_PRESSURE, AERODYNAMICS, VEHICLE_DYNAMICS, POWERTRAIN, BRAKING,
  TRACTION, FUEL, ERS_CONSTANTS, DAMAGE, WEATHER_PHYSICS
} from './physics/constants.js';
import * as damageMethods from './physics/damage.js';
import * as forcesMethods from './physics/forces.js';
import * as tireMethods from './physics/tires.js';
import * as impactRecoveryMethods from './physics/impact-recovery.js';
import * as aeroErsMethods from './physics/aero-ers.js';
import * as vehicleSystemMethods from './physics/vehicle-systems.js';
import {
  DEPLOY_MODES, ENERGY_2026, computeEnergyFlow, integrateBattery, shouldDisableStraightAero,
  AERO_MODES_2026, aeroFactors, advanceAeroTransition,
} from './physics/car-systems-2026.js';
export { 
  CAR, CAR_DIMENSIONS, CAR_COLLISION, COLLISION_ZONES, BARRIER_PROPERTIES, 
  DAMAGE_PROFILES, PHYSICS, TIRE_COMPOUNDS, Vec3, normalizeDamageMode,
  TIRE_PHYSICS, TIRE_PRESSURE, AERODYNAMICS, VEHICLE_DYNAMICS, POWERTRAIN, BRAKING,
  TRACTION, FUEL, ERS_CONSTANTS, DAMAGE, WEATHER_PHYSICS
} from './physics/constants.js';

export class RaceCar {
  constructor() {
    this.position = new Vec3(0, 0.35, -20);
    this.velocity = new Vec3();
    this.acceleration = new Vec3();
    
    this.angle = 0;
    this.angularVelocity = 0;

    this.rpm = CAR.IDLE_RPM;
    this.gear = 1;
    this._reverseHoldTime = 0;
    this.steerAngle = 0;
    this.lastThrottle = 0;
    this.lastBrake = 0;
    this.lastHandbrake = false;
    this.lastRequestedSteerInput = 0;
    this.lastEffectiveSteerInput = 0;
    this.lastBrakeSteerReduction = 0;
    this.lastRequestedSteerInput = 0;
    this.lastEffectiveSteerInput = 0;
    this.lastBrakeSteerReduction = 0;
    
    // Component-based damage system
    this.components = {
      // Aerodynamic components (affect downforce/drag)
      frontWing: { damage: 0, maxDamage: 100, detached: false },
      rearWing: { damage: 0, maxDamage: 100, detached: false },
      floor: { damage: 0, maxDamage: 100, detached: false },
      nose: { damage: 0, maxDamage: 100, detached: false },
      
      // Mechanical components (affect handling/performance)
      suspension: {
        FL: { damage: 0, maxDamage: 100, broken: false },
        FR: { damage: 0, maxDamage: 100, broken: false },
        RL: { damage: 0, maxDamage: 100, broken: false },
        RR: { damage: 0, maxDamage: 100, broken: false }
      },
      
      // Wheels (can puncture or detach)
      wheels: {
        FL: { damage: 0, punctured: false, detached: false },
        FR: { damage: 0, punctured: false, detached: false },
        RL: { damage: 0, punctured: false, detached: false },
        RR: { damage: 0, punctured: false, detached: false }
      },
      
      // Power unit components
      engine: { damage: 0, maxDamage: 100, powerLoss: 0 },
      ers: { damage: 0, maxDamage: 100, efficiency: 1.0 },
      gearbox: { damage: 0, maxDamage: 100, shiftDelay: 0 },
      
      // Safety/structural
      halo: { damage: 0, maxDamage: 100, compromised: false },
      chassis: { damage: 0, maxDamage: 100, integrity: 1.0 }
    };
    
    // Backward compatibility
    this.damage = 0; // 0-100% (calculated from components)
    this.isDestroyed = false;
    this.isWrecked = false;
    this._lastBarrierDamageTime = 0;
    this.damageMode = 'some';
    
    // DNF (Did Not Finish) tracking
    this.dnf = false;
    this.dnfLap = 0;
    this.dnfReason = '';
    
    // Driving aids
    this.absEnabled = true;
    this.tcEnabled = true;
    this.tcSlipRatio = 0; // for HUD display
    this.isLockingUp = false;
    
    // Performance multiplier (for AI cars to simulate different team performance)
    this.performanceMultiplier = 1.0;
    
    // Tire system
    this.tireCompound = 'MEDIUM';
    this.tireWear = [0, 0, 0, 0]; // FL, FR, RL, RR (0-100%)
    this.tireTemp = new Array(4).fill(TIRE_COMPOUNDS.MEDIUM.blanketTemp); // Celsius, from blankets
    this.tirePressureCold = {
      front: TIRE_PRESSURE.DEFAULT_COLD.FRONT,
      rear: TIRE_PRESSURE.DEFAULT_COLD.REAR,
    };
    
    // Weather effects
    this.weatherGripMultiplier = 1.0;
    this.aquaplaningRisk = 0.0;
    
    // Fuel system
    this.fuel = 50; // kg (start with 50kg, ~25 laps)
    this.maxFuel = 110; // kg (regulation max)
    this.fuelConsumptionRate = 1.8; // kg per lap at race pace
    
    // Active Aero (2026: Cornering/Straight via CarSystems2026)
    this.aeroMode = 'STANDARD';
    this.aeroTransition = 0;

    // ERS / battery (2026: continuous SOC economy, MEDIUM default deploy)
    this.batteryCharge = ENERGY_2026.BATTERY_CAPACITY_KWH; // kWh (start full)
    this.ersDeployKW = 0;
    this.ersHarvestKW = 0;
    this.deployMode = DEPLOY_MODES.MEDIUM; // default race-pace deployment
    this.overtakeActive = false;
    this.boostActive = false;
    this.rechargeActive = false;
    this.pitLimiterActive = false;

    // Cumulative deploy this lap (telemetry only; no hard per-lap budget in 2026)
    this.ersLapUsedKWh = 0;
    this._ersLastThrottle = 0;

    this.mass = CAR.MASS;
    this.inertia = this._computeYawInertia();
    this._inertiaFrameCounter = 0;

    // Dynamic load transfer state
    this._longAccel = 0;
    this._prevVForward = 0;

    // Aero stall state
    this._bodySlipAngle = 0;

    // Crash/contact recovery state. Normal driving does not arm this; collision
    // response and serious damage use it to add short-lived scrub and yaw damping.
    this.impactState = {
      timer: 0,
      duration: 0,
      severity: 0,
      lastSpeedKmh: 0,
      source: null,
    };
    this.visualImpactPitch = 0;
    this.visualImpactRoll = 0;

    // Performance optimization: cache for aero calculations
    this._cachedAero = null;
    this._aeroCacheFrame = -1;

    // Performance optimization: throttle tire updates
    this._tireUpdateCounter = 0;
    this._tireUpdateInterval = 3; // Update every 3 frames instead of every sub-step

    // Performance optimization: pre-allocated tire position objects (object pooling)
    this._tirePositions = [
      { x: 0, z: 0 },
      { x: 0, z: 0 },
      { x: 0, z: 0 },
      { x: 0, z: 0 }
    ];
  }
  
  _computeYawInertia() {
    const components = CAR.MASS_DISTRIBUTION;
    let totalStaticMass = 0;
    let cgXSum = 0;
    for (const c of components) {
      totalStaticMass += c.mass;
      cgXSum += c.mass * c.x;
    }
    const totalMass = totalStaticMass + this.fuel;
    const combinedCgX = (cgXSum + CAR.FUEL_CG_X * this.fuel) / totalMass;

    let Iy = 0;
    for (const c of components) {
      const r = c.x - combinedCgX;
      Iy += c.mass * r * r;
    }
    const fuelR = CAR.FUEL_CG_X - combinedCgX;
    Iy += this.fuel * fuelR * fuelR;

    const wheelMass = CAR.WHEEL_MASS;
    Iy += 4 * wheelMass * CAR.WHEEL_LATERAL_OFFSET * CAR.WHEEL_LATERAL_OFFSET;
    return Iy;
  }

  getYawInertia() {
    return this.inertia;
  }

  getSpeed() {
    return Math.sqrt(this.velocity.x * this.velocity.x + this.velocity.z * this.velocity.z);
  }
  
  getSpeedKmh() {
    return this.getSpeed() * 3.6;
  }

  getTotalMass() {
    return CAR.MASS + this.fuel;
  }

  // Calculate world positions of all 4 tires
  // Returns: [{x, z}, {x, z}, {x, z}, {x, z}] for FL, FR, RL, RR
  // Uses pre-allocated objects to avoid garbage collection
  getTirePositions() {
    const halfWheelbase = CAR.WHEELBASE * 0.5;
    const halfTrack = CAR.TRACK_WIDTH * 0.5;
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);
    const px = this.position.x;
    const pz = this.position.z;
    
    // FL
    this._tirePositions[0].x = px + halfWheelbase * cos - (-halfTrack) * sin;
    this._tirePositions[0].z = pz + halfWheelbase * sin + (-halfTrack) * cos;
    
    // FR
    this._tirePositions[1].x = px + halfWheelbase * cos - halfTrack * sin;
    this._tirePositions[1].z = pz + halfWheelbase * sin + halfTrack * cos;
    
    // RL
    this._tirePositions[2].x = px + (-halfWheelbase) * cos - (-halfTrack) * sin;
    this._tirePositions[2].z = pz + (-halfWheelbase) * sin + (-halfTrack) * cos;
    
    // RR
    this._tirePositions[3].x = px + (-halfWheelbase) * cos - halfTrack * sin;
    this._tirePositions[3].z = pz + (-halfWheelbase) * sin + halfTrack * cos;
    
    return this._tirePositions;
  }
  
  update(inputs, dt, surface = null, gradientInput = 0, weather = null, options = {}) {
    // Store weather for use in grip calculations
    this.currentWeather = weather;
    
    // Invalidate aero cache at start of each frame (cache is per-frame)
    this._cachedAero = null;
    
    if (this.isWrecked) {
      inputs = {
        ...inputs,
        throttle: 0,
        boost: false,
        overtake: false,
        steer: inputs.steer * 0.45,
        handbrake: false
      };
    }

    // Store RAW pedals for gearbox logic. The gear state machine in updateEngine
    // reads these (up = throttle, down = brake) so its shift transitions stay in
    // physical-pedal terms regardless of the reverse remapping below.
    this.lastThrottle = inputs.throttle;
    this.lastBrake = inputs.brake;
    this.lastHandbrake = !!inputs.handbrake;

    // Arcade auto-reverse: once in reverse gear the brake pedal (down) drives
    // backward and the throttle pedal (up) brakes. Everything downstream of here
    // (engine RPM, longitudinal forces) uses these effective pedals; the gear
    // transitions above keep using the raw pedals.
    const driveInputs = this.gear === -1
      ? { ...inputs, throttle: inputs.brake, brake: inputs.throttle }
      : inputs;
    
    // Update fuel (consumption based on throttle and RPM)
    const fuelUsed = inputs.throttle * (this.rpm / CAR.MAX_RPM) * FUEL.CONSUMPTION_COEFF * dt * FUEL.TIME_MULTIPLIER;
    this.fuel = Math.max(0, this.fuel - fuelUsed);
    
    // Update active aero
    this.updateAero(inputs, dt);
    
    // Update ERS system
    this.updateERS(inputs, dt);
    
    const speedKmh = this.getSpeed() * 3.6;
    const surfaceSteeringMultiplier = this._surfaceSteeringMultiplier(surface, speedKmh, weather);
    const surfaceYawRecovery = this._averageSurfaceProperty(surface, 'yawRecoveryMultiplier', 1.0);
    const surfaceDragMultiplier = this._averageSurfaceProperty(surface, 'drag', 1.0);
    const surfaceSpeedDrag = this._averageSurfaceProperty(surface, 'speedDrag', 0.0);
    const surfaceSpeedDrag2 = this._averageSurfaceProperty(surface, 'speedDrag2', 0.0);
    const surfaceBogDecel = this._averageSurfaceProperty(surface, 'bogDecel', 0.0);
    const pressureSteeringDamping = this.getAxlePressureEffect('front').steeringDamping;
    const brakeSteerReduction = options.disableBrakeSteerReduction ? 0 : inputs.brake *
      this._smoothstep(
        VEHICLE_DYNAMICS.BRAKE_STEER.INPUT_RANGE[0], 
        VEHICLE_DYNAMICS.BRAKE_STEER.INPUT_RANGE[1], 
        inputs.brake
      ) *
      this._smoothstep(
        VEHICLE_DYNAMICS.BRAKE_STEER.SPEED_RANGE[0], 
        VEHICLE_DYNAMICS.BRAKE_STEER.SPEED_RANGE[1], 
        speedKmh
      );
    const effectiveSteerInput = inputs.steer *
      (1.0 - brakeSteerReduction * VEHICLE_DYNAMICS.BRAKE_STEER.MAX_REDUCTION) /
      pressureSteeringDamping *
      surfaceSteeringMultiplier;
    this.lastRequestedSteerInput = inputs.steer;
    this.lastEffectiveSteerInput = effectiveSteerInput;
    this.lastBrakeSteerReduction = brakeSteerReduction;

    let maxSteerAngle;
    if (Number.isFinite(options.maxSteerAngleOverride)) {
      maxSteerAngle = options.maxSteerAngleOverride;
    } else if (options.disableSpeedSensitiveSteering) {
      maxSteerAngle = CAR.MAX_STEER_ANGLE;
    } else {
      // Speed-sensitive steering using lookup table
      const steerTable = VEHICLE_DYNAMICS.STEER_ANGLE_BY_SPEED;
      maxSteerAngle = steerTable[steerTable.length - 1].angle;
      for (let i = 0; i < steerTable.length - 1; i++) {
        if (speedKmh < steerTable[i + 1].speed) {
          maxSteerAngle = steerTable[i].angle;
          break;
        }
      }
    }
    
    const targetSteer = effectiveSteerInput * maxSteerAngle;
    const steerSpeed = VEHICLE_DYNAMICS.STEER_SPEED * dt;
    const steerDiff = targetSteer - this.steerAngle;
    if (Math.abs(steerDiff) > steerSpeed) {
      this.steerAngle += Math.sign(steerDiff) * steerSpeed;
    } else {
      this.steerAngle = targetSteer;
    }
    if (Math.abs(inputs.steer) < VEHICLE_DYNAMICS.STEER_DEADZONE) {
      this.steerAngle *= VEHICLE_DYNAMICS.STEER_RETURN_DAMPING;
    }
    
    // Apply handling imbalance from damage (car pulls to one side)
    // Subtle effect — noticeable but easily correctable with steering input.
    // Only significant when damage is substantial (>30% asymmetry).
    const imbalance = this.getHandlingImbalance();
    if (Math.abs(imbalance) > VEHICLE_DYNAMICS.DAMAGE_IMBALANCE_THRESHOLD) {
      const speedFactor = Math.min(1, this.getSpeed() / VEHICLE_DYNAMICS.DAMAGE_SPEED_FACTOR);
      this.steerAngle += imbalance * VEHICLE_DYNAMICS.DAMAGE_PULL_MULTIPLIER * speedFactor;
    }
    
    const speed = this.getSpeed();
    
    // Engine & gearbox
    this.updateEngine(driveInputs.throttle, speed, dt);
    
    // Surface properties - handle both single surface and per-tire surfaces
    let surfaceGrips, surfaceLongGrips, surfaceRRs, surfaceSlipFalloffs;
    if (Array.isArray(surface)) {
      // Per-tire surfaces
      surfaceGrips = surface.map(s => s ? (s.gripLat ?? s.grip ?? 1.0) : 1.0);
      surfaceLongGrips = surface.map(s => s ? (s.gripLong ?? s.grip ?? 1.0) : 1.0);
      surfaceRRs = surface.map(s => s ? s.rollingResistance : 1.0);
      surfaceSlipFalloffs = surface.map(s => s ? (s.slipFalloff ?? 1.0) : 1.0);
    } else {
      // Single surface (backward compatibility)
      const grip = surface ? (surface.gripLat ?? surface.grip ?? 1.0) : 1.0;
      const longGrip = surface ? (surface.gripLong ?? surface.grip ?? 1.0) : 1.0;
      const rr = surface ? surface.rollingResistance : 1.0;
      const slipFalloff = surface ? (surface.slipFalloff ?? 1.0) : 1.0;
      surfaceGrips = grip;
      surfaceLongGrips = longGrip;
      surfaceRRs = rr;
      surfaceSlipFalloffs = slipFalloff;
    }
    
    // Calculate forces
    const forces = this.calculateForces(driveInputs, speed, surfaceGrips, surfaceRRs, surfaceLongGrips, surfaceSlipFalloffs);

    // Aerodynamics
    const aero = this.calculateAerodynamics(speed);
    forces.x += aero.dragX;
    forces.z += aero.dragZ;

    if (speed > 0.1 && (surfaceSpeedDrag > 0 || surfaceSpeedDrag2 > 0 || surfaceBogDecel > 0 || surfaceDragMultiplier > 1.0)) {
      const surfaceDecel = surfaceBogDecel
        + (surfaceSpeedDrag + Math.max(0, surfaceDragMultiplier - 1.0) * 0.006) * speed
        + surfaceSpeedDrag2 * speed * speed;
      const surfaceDragForce = this.getTotalMass() * surfaceDecel;
      forces.x -= surfaceDragForce * this.velocity.x / speed;
      forces.z -= surfaceDragForce * this.velocity.z / speed;
    }

    // Update physics (include fuel weight)
    const totalMass = this.getTotalMass();
    this.acceleration.x = forces.x / totalMass;
    this.acceleration.z = forces.z / totalMass;

    this.velocity.x += this.acceleration.x * dt;
    this.velocity.z += this.acceleration.z * dt;

    this._applyImpactRecoveryDamping(dt);
    
    // Apply slope forces (gravity component along slope)
    // Positive gradient = uphill, negative = downhill
    const gradient = typeof gradientInput === 'number'
      ? gradientInput
      : (gradientInput?.gradient ?? 0);
    const slopeX = gradientInput?.slopeX;
    const slopeZ = gradientInput?.slopeZ;
    if (Number.isFinite(slopeX) && Number.isFinite(slopeZ) && (Math.abs(slopeX) > 1e-6 || Math.abs(slopeZ) > 1e-6)) {
      this.velocity.x += (-PHYSICS.GRAVITY * slopeX) * dt;
      this.velocity.z += (-PHYSICS.GRAVITY * slopeZ) * dt;
    } else if (gradient !== 0) {
      const tangentX = gradientInput?.tangentX;
      const tangentZ = gradientInput?.tangentZ;
      if (Number.isFinite(tangentX) && Number.isFinite(tangentZ)) {
        const slopeAccel = -PHYSICS.GRAVITY * gradient;
        this.velocity.x += tangentX * slopeAccel * dt;
        this.velocity.z += tangentZ * slopeAccel * dt;
      } else {
        const slopeForce = -totalMass * PHYSICS.GRAVITY * gradient;
        this.velocity.x += (slopeForce * Math.cos(this.angle) / totalMass) * dt;
        this.velocity.z += (slopeForce * Math.sin(this.angle) / totalMass) * dt;
      }
    }
    
    // Store pre-move state for swept barrier CCD.
    // Only on the first sub-step so the sweep covers the full frame, not just 1/N of it.
    if (!options.skipCCDStore) {
      if (!this._prevPos) this._prevPos = { x: 0, z: 0 };
      this._prevPos.x = this.position.x;
      this._prevPos.z = this.position.z;
      this._prevAngle = this.angle;
    }

    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // Track longitudinal acceleration for dynamic load transfer
    const cosAngle = Math.cos(this.angle);
    const sinAngle = Math.sin(this.angle);
    const vForward = this.velocity.x * cosAngle + this.velocity.z * sinAngle;
    if (dt > 0) {
      const rawAccel = (vForward - this._prevVForward) / dt;
      this._longAccel = this._longAccel * VEHICLE_DYNAMICS.LONG_ACCEL_FILTER + rawAccel * VEHICLE_DYNAMICS.LONG_ACCEL_NEW;
    }
    this._prevVForward = vForward;

    // Recalculate yaw inertia periodically (fuel changes slowly)
    if (++this._inertiaFrameCounter >= VEHICLE_DYNAMICS.INERTIA_UPDATE_RATE) {
      this._inertiaFrameCounter = 0;
      this.inertia = this._computeYawInertia();
    }

    // Update tire wear and temperature
    const cosA = cosAngle;
    const sinA = sinAngle;
    const vx = this.velocity.x * cosA + this.velocity.z * sinA;
    const vz = -this.velocity.x * sinA + this.velocity.z * cosA;
    const safeVx = Math.max(Math.abs(vx), TIRE_PHYSICS.SLIP_MIN_VELOCITY);
    const frontSlip = Math.atan2(vz + this.angularVelocity * CAR.WHEELBASE * 0.5, safeVx) - this.steerAngle;
    const rearSlip = Math.atan2(vz - this.angularVelocity * CAR.WHEELBASE * 0.5, safeVx);
    
    // Store for use in tire wear/temp calculations
    this._lastFrontSlip = frontSlip;
    this._lastRearSlip = rearSlip;
    
    // Determine surface types for tire wear
    let surfaceTypes;
    if (Array.isArray(surface)) {
      surfaceTypes = surface.map(s => {
        if (!s) return 'asphalt';
        if (s.type) return s.type;
        if ((s.grip ?? s.gripLat ?? 1.0) >= 0.85) return 'asphalt';
        if (s.grip > 0.5) return 'kerb';
        if (s.grip > 0.2) return 'grass';
        return 'gravel';
      });
    } else {
      if (surface?.type) {
        surfaceTypes = surface.type;
      } else {
        const surfaceGrip = surface ? (surface.grip ?? surface.gripLat ?? 1.0) : 1.0;
        const surfaceType = surfaceGrip >= 0.85 ? 'asphalt' : surfaceGrip > 0.5 ? 'kerb' : surfaceGrip > 0.2 ? 'grass' : 'gravel';
        surfaceTypes = surfaceType;
      }
    }
    
    // Throttle tire updates for performance (update every N frames, scale dt accordingly)
    if (++this._tireUpdateCounter >= this._tireUpdateInterval) {
      this._tireUpdateCounter = 0;
      // Scale dt to account for skipped frames
      const scaledDt = dt * this._tireUpdateInterval;
      this.updateTireWear(inputs, scaledDt, frontSlip, rearSlip, surfaceTypes);
      this.updateTireTemp(inputs, scaledDt, speed, frontSlip, rearSlip);
    }
    
    // Angular
    const angularAcc = forces.torque / this.inertia;
    this.angularVelocity += angularAcc * dt;
    // Framerate-independent angular damping
    const angularDamping = Math.exp(-VEHICLE_DYNAMICS.ANGULAR_DAMPING * surfaceYawRecovery * dt);
    this.angularVelocity *= angularDamping;
    this._applyImpactYawDamping(dt);
    this.angle += this.angularVelocity * dt;

    this._updateImpactState(dt);
  }

  calculateAerodynamics(speed) {
    const dragCoeff = CAR.DRAG_COEFF * aeroFactors(this.aeroTransition).dragMult;

    const slip = this._bodySlipAngle || 0;
    const yawDragMult = 1 + Math.sin(Math.min(slip, Math.PI * 0.5)) * 2.5;
    const drag = 0.5 * CAR.AIR_DENSITY * dragCoeff * CAR.FRONTAL_AREA * yawDragMult * speed * speed;
    let dragX = 0, dragZ = 0;
    if (speed > 0.1) {
      dragX = -drag * this.velocity.x / speed;
      dragZ = -drag * this.velocity.z / speed;
    }
    return { dragX, dragZ };
  }
  
  _getAeroEfficiency() {
    const slip = this._bodySlipAngle || 0;
    if (slip < 0.14) return 1.0;
    const cos = Math.cos(Math.min(slip, 1.4) * 1.1);
    return Math.max(0.05, cos * cos);
  }

  getDownforce(speed) {
    const downforceMult = aeroFactors(this.aeroTransition).downforceMult;
    const aero = this.getEffectiveAero();
    const effectiveDownforceMult = downforceMult * (aero.front + aero.rear) * 0.5;
    return CAR.DOWNFORCE_COEFF * effectiveDownforceMult * speed * speed * this._getAeroEfficiency();
  }

  getFrontDownforce(speed) {
    const f = aeroFactors(this.aeroTransition);
    const aero = this.getEffectiveAero();
    // Straight mode shifts the downforce split rearward for high-speed stability.
    const frontShare = AERODYNAMICS.FRONT_DISTRIBUTION + f.frontBalanceShift;
    return CAR.DOWNFORCE_COEFF * f.downforceMult * aero.front * speed * speed * frontShare * this._getAeroEfficiency();
  }

  getRearDownforce(speed) {
    const f = aeroFactors(this.aeroTransition);
    const aero = this.getEffectiveAero();
    const rearShare = AERODYNAMICS.REAR_DISTRIBUTION - f.frontBalanceShift;
    return CAR.DOWNFORCE_COEFF * f.downforceMult * aero.rear * speed * speed * rearShare * this._getAeroEfficiency();
  }
  
  reset() {
    this.position.set(0, 0, 0);
    this.velocity.set(0, 0, 0);
    this.angle = 0;
    this.angularVelocity = 0;
    this.rpm = CAR.IDLE_RPM;
    this.gear = 1;
    this._reverseHoldTime = 0;
    this.steerAngle = 0;
    this.lastThrottle = 0;
    this.lastBrake = 0;
    this.lastHandbrake = false;
    
    // Reset damage system
    this.damage = 0;
    this.isDestroyed = false;
    this.isWrecked = false;
    this._lastBarrierDamageTime = 0;
    
    // Reset DNF status
    this.dnf = false;
    this.dnfLap = 0;
    this.dnfReason = '';
    this.components = {
      frontWing: { damage: 0, maxDamage: 100, detached: false },
      rearWing: { damage: 0, maxDamage: 100, detached: false },
      floor: { damage: 0, maxDamage: 100, detached: false },
      nose: { damage: 0, maxDamage: 100, detached: false },
      suspension: {
        FL: { damage: 0, maxDamage: 100, broken: false },
        FR: { damage: 0, maxDamage: 100, broken: false },
        RL: { damage: 0, maxDamage: 100, broken: false },
        RR: { damage: 0, maxDamage: 100, broken: false }
      },
      wheels: {
        FL: { damage: 0, punctured: false, detached: false },
        FR: { damage: 0, punctured: false, detached: false },
        RL: { damage: 0, punctured: false, detached: false },
        RR: { damage: 0, punctured: false, detached: false }
      },
      engine: { damage: 0, maxDamage: 100, powerLoss: 0 },
      ers: { damage: 0, maxDamage: 100, efficiency: 1.0 },
      gearbox: { damage: 0, maxDamage: 100, shiftDelay: 0 },
      halo: { damage: 0, maxDamage: 100, compromised: false },
      chassis: { damage: 0, maxDamage: 100, integrity: 1.0 }
    };
    
    // Keep tire compound but reset wear and temp to its garage blanket temperature.
    this.tireWear = [0, 0, 0, 0];
    const blanketTemp = (TIRE_COMPOUNDS[this.tireCompound] || TIRE_COMPOUNDS.MEDIUM).blanketTemp;
    this.tireTemp = new Array(4).fill(blanketTemp);
    // Reset fuel
    this.fuel = 50;
    // Reset physics state
    this._longAccel = 0;
    this._prevVForward = 0;
    this._bodySlipAngle = 0;
    this.impactState = {
      timer: 0,
      duration: 0,
      severity: 0,
      lastSpeedKmh: 0,
      source: null,
    };
    this.visualImpactPitch = 0;
    this.visualImpactRoll = 0;
    this.inertia = this._computeYawInertia();
    this._inertiaFrameCounter = 0;
    // Reset aero
    this.aeroMode = 'STANDARD';
    this.aeroTransition = 0;
    // Reset ERS
    this.batteryCharge = ENERGY_2026.BATTERY_CAPACITY_KWH;
    this.ersDeployKW = 0;
    this.ersHarvestKW = 0;
    this.deployMode = DEPLOY_MODES.MEDIUM;
    this.overtakeActive = false;
    this.boostActive = false;
    this.rechargeActive = false;
    this.pitLimiterActive = false;
    this.ersLapUsedKWh = 0;
    this._ersLastThrottle = 0;
  }

  setFuel(amount) {
    this.fuel = Math.max(0, Math.min(this.maxFuel, amount));
  }

  setDamageMode(mode) {
    this.damageMode = normalizeDamageMode(mode);
  }

  getDamageProfile() {
    return DAMAGE_PROFILES[normalizeDamageMode(this.damageMode)];
  }

  setPitLimiter(active) {
    this.pitLimiterActive = active;
  }

  setABS(enabled) {
    this.absEnabled = enabled;
  }
  
  getABS() {
    return this.absEnabled;
  }

  setTC(enabled) {
    this.tcEnabled = enabled;
  }

  getTC() {
    return this.tcEnabled;
  }

  getTCSlip() {
    return this.tcSlipRatio;
  }
  
  // Component-based damage system
  
  getEffectiveAero() {
    // Return cached result if available (cache is invalidated each frame in update())
    if (this._cachedAero) {
      return this._cachedAero;
    }
    
    // Calculate downforce coefficients with damage
    let frontDownforceMult = 1.0;
    let rearDownforceMult = 1.0;
    let dragMult = 1.0;
    
    // Front wing damage affects front downforce and increases drag
    const fwDamage = this.components.frontWing.damage / 100;
    if (this.components.frontWing.detached) {
      frontDownforceMult *= 0.2; // 80% loss if detached
      dragMult *= 1.15;
    } else {
      frontDownforceMult *= (1 - fwDamage * 0.6);
      dragMult *= (1 + fwDamage * 0.2);
    }
    
    // Rear wing damage affects rear downforce and drag
    const rwDamage = this.components.rearWing.damage / 100;
    if (this.components.rearWing.detached) {
      rearDownforceMult *= 0.3; // 70% loss if detached
      dragMult *= 1.1;
    } else {
      rearDownforceMult *= (1 - rwDamage * 0.5);
      dragMult *= (1 + rwDamage * 0.15);
    }
    
    // Floor damage affects both
    const floorDamage = this.components.floor.damage / 100;
    frontDownforceMult *= (1 - floorDamage * 0.3);
    rearDownforceMult *= (1 - floorDamage * 0.3);
    dragMult *= (1 + floorDamage * 0.1);
    
    // Nose damage can affect front wing mounting
    const noseDamage = this.components.nose.damage / 100;
    if (noseDamage > 0.7) {
      frontDownforceMult *= 0.8; // Additional loss if nose badly damaged
    }
    
    // Cache the result for this frame
    this._cachedAero = {
      front: frontDownforceMult,
      rear: rearDownforceMult,
      drag: dragMult
    };
    
    return this._cachedAero;
  }
  
  _smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  getEffectivePower() {
    const engineDamage = this.components.engine.damage / 100;
    const ersEfficiency = this.components.ers.efficiency;
    // Scale the power penalty by damageScale so gentler modes (e.g. 'some' = 0.5)
    // still feel impaired but not unraceable from moderate engine damage.
    const penaltyScale = Math.min(1.0, this.getDamageProfile().damageScale ?? 1.0);
    let powerMult = 1.0 - (engineDamage * 0.8 * penaltyScale);
    powerMult *= (0.7 + ersEfficiency * 0.3);
    return Math.max(0.2, powerMult);
  }
  
  getHandlingImbalance() {
    // Calculate steering pull from asymmetric damage
    let leftDamage = 0;
    let rightDamage = 0;
    
    // Suspension damage
    leftDamage += this.components.suspension.FL.damage;
    leftDamage += this.components.suspension.RL.damage;
    rightDamage += this.components.suspension.FR.damage;
    rightDamage += this.components.suspension.RR.damage;
    
    // Wheel damage
    leftDamage += this.components.wheels.FL.damage * 0.5;
    leftDamage += this.components.wheels.RL.damage * 0.5;
    rightDamage += this.components.wheels.FR.damage * 0.5;
    rightDamage += this.components.wheels.RR.damage * 0.5;
    
    // Broken suspension creates strong pull
    if (this.components.suspension.FL.broken) leftDamage += 100;
    if (this.components.suspension.RL.broken) leftDamage += 100;
    if (this.components.suspension.FR.broken) rightDamage += 100;
    if (this.components.suspension.RR.broken) rightDamage += 100;
    
    // Punctured tires
    if (this.components.wheels.FL.punctured) leftDamage += 50;
    if (this.components.wheels.RL.punctured) leftDamage += 50;
    if (this.components.wheels.FR.punctured) rightDamage += 50;
    if (this.components.wheels.RR.punctured) rightDamage += 50;
    
    // Normalize to -1 to 1 range (negative = pull left, positive = pull right)
    const diff = (rightDamage - leftDamage) / 400; // 400 = max possible diff
    return Math.max(-1, Math.min(1, diff));
  }
  
  getSuspensionStatus(wheel) {
    // Returns grip multiplier for a wheel based on suspension damage
    const suspension = this.components.suspension[wheel];
    const wheelComp = this.components.wheels[wheel];
    
    if (wheelComp.detached) return 0; // No grip if wheel is gone
    if (suspension.broken) return 0.1; // Minimal grip if suspension broken
    
    const damage = suspension.damage / 100;
    let gripMult = 1.0 - (damage * 0.5); // Up to 50% grip loss
    
    if (wheelComp.punctured) {
      gripMult *= 0.4; // Puncture severely reduces grip
    }
    
    return Math.max(0.1, gripMult);
  }
  
  getTireRollingResistance(wheel) {
    // Punctured or damaged wheels have higher rolling resistance
    const wheelComp = this.components.wheels[wheel];
    let resistance = 1.0;
    
    if (wheelComp.punctured) {
      resistance *= 3.0; // Puncture triples rolling resistance
    }
    
    if (wheelComp.detached) {
      resistance *= 10.0; // Dragging on ground
    }
    
    const damage = wheelComp.damage / 100;
    resistance *= (1 + damage);
    
    return resistance;
  }
  
}

Object.assign(RaceCar.prototype, damageMethods, forcesMethods, tireMethods, impactRecoveryMethods, aeroErsMethods, vehicleSystemMethods);
