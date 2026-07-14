/**
 * physics/forces.js — RaceCar.calculateForces, extracted verbatim and installed back
 * onto RaceCar.prototype via Object.assign (the same mixin pattern as damage.js). This is
 * the tyre/engine/brake force model: per-tyre grip assembly, engine+ERS torque, traction
 * control, lateral-aware braking/ABS, Pacejka slip forces, longitudinal load transfer, the
 * combined-slip friction-circle cap, and the world-frame force/torque transform.
 *
 * Behaviour-preserving: body copied unchanged from physics.js; `this` binds to the RaceCar
 * instance exactly as before. Telemetry side-channels (lastFrontNormalLoad, etc.) are still
 * written on `this` for HUD/telemetry consumers.
 */

import { CAR, POWERTRAIN, BRAKING, TRACTION, TIRE_PHYSICS } from './constants.js';

export function calculateForces(inputs, speed, surfaceGrip = 1.0, surfaceRR = 1.0, surfaceLongGrip = surfaceGrip, surfaceSlipFalloff = 1.0) {
    // Handle per-tire surface grips (array) or single grip (backward compatibility)
    const grips = Array.isArray(surfaceGrip) ? surfaceGrip : [surfaceGrip, surfaceGrip, surfaceGrip, surfaceGrip];
    const longGrips = Array.isArray(surfaceLongGrip) ? surfaceLongGrip : [surfaceLongGrip, surfaceLongGrip, surfaceLongGrip, surfaceLongGrip];
    const rrs = Array.isArray(surfaceRR) ? surfaceRR : [surfaceRR, surfaceRR, surfaceRR, surfaceRR];
    const slipFalloffs = Array.isArray(surfaceSlipFalloff)
      ? surfaceSlipFalloff
      : [surfaceSlipFalloff, surfaceSlipFalloff, surfaceSlipFalloff, surfaceSlipFalloff];

    // Calculate per-tire grip based on tire compound, wear, temp, and surface
    // Apply suspension damage
    const tireGrips = [
      this.getTireGripForIndex(0) * grips[0] * this.getSuspensionStatus('FL'), // FL
      this.getTireGripForIndex(1) * grips[1] * this.getSuspensionStatus('FR'), // FR
      this.getTireGripForIndex(2) * grips[2] * this.getSuspensionStatus('RL'), // RL
      this.getTireGripForIndex(3) * grips[3] * this.getSuspensionStatus('RR')  // RR
    ];
    const tireLongGrips = [
      this.getTireGripForIndex(0) * longGrips[0] * this.getSuspensionStatus('FL'),
      this.getTireGripForIndex(1) * longGrips[1] * this.getSuspensionStatus('FR'),
      this.getTireGripForIndex(2) * longGrips[2] * this.getSuspensionStatus('RL'),
      this.getTireGripForIndex(3) * longGrips[3] * this.getSuspensionStatus('RR')
    ];

    // Average grip for front and rear axles
    let frontGrip = (tireGrips[0] + tireGrips[1]) * 0.5;
    let rearGrip = (tireGrips[2] + tireGrips[3]) * 0.5;
    let frontLongGrip = (tireLongGrips[0] + tireLongGrips[1]) * 0.5;
    let rearLongGrip = (tireLongGrips[2] + tireLongGrips[3]) * 0.5;
    const frontSlipFalloff = (slipFalloffs[0] + slipFalloffs[1]) * 0.5 * this.getAxlePressureEffect('front').slipFalloffMult;
    const rearSlipFalloff = (slipFalloffs[2] + slipFalloffs[3]) * 0.5 * this.getAxlePressureEffect('rear').slipFalloffMult;

    // Apply performance multiplier (for AI cars)
    frontGrip *= this.performanceMultiplier;
    rearGrip *= this.performanceMultiplier;
    frontLongGrip *= this.performanceMultiplier;
    rearLongGrip *= this.performanceMultiplier;

    // Average rolling resistance for front and rear (with wheel damage)
    const frontRR = (
      rrs[0] * this.getTireRollingResistance('FL') * this.getTirePressureEffectForIndex(0).rollingMult +
      rrs[1] * this.getTireRollingResistance('FR') * this.getTirePressureEffectForIndex(1).rollingMult
    ) * 0.5;
    const rearRR = (
      rrs[2] * this.getTireRollingResistance('RL') * this.getTirePressureEffectForIndex(2).rollingMult +
      rrs[3] * this.getTireRollingResistance('RR') * this.getTirePressureEffectForIndex(3).rollingMult
    ) * 0.5;
    // Pit lane speed limiter (80 km/h). This is a cap, not cruise control;
    // pit stop autopilot and player input still decide when to accelerate.
    if (this.pitLimiterActive) {
      const speedKmh = speed * 3.6;

      if (speedKmh >= 78) {
        // Too fast - cut throttle and apply brake proportionally
        const brakeAmount = Math.min(1, (speedKmh - 78) / 8);
        inputs = { ...inputs, throttle: 0, brake: Math.max(inputs.brake || 0, brakeAmount) };
      }
    }

    // Engine torque
    const rpmNorm = (this.rpm - CAR.IDLE_RPM) / (CAR.MAX_RPM - CAR.IDLE_RPM);
    const rn = Math.max(0, Math.min(1, rpmNorm));
    let torqueMult;
    if (rn < 0.28) torqueMult = rn / 0.28;
    else if (rn < 0.68) torqueMult = 1.0;
    else torqueMult = 1.0 - (rn - 0.68) / 0.32 * 0.28;

    // Apply engine damage
    const powerMult = this.getEffectivePower();
    const engineTorque = CAR.MAX_TORQUE * torqueMult * inputs.throttle * CAR.DRIVETRAIN_EFFICIENCY * this.performanceMultiplier * powerMult;

    // Add ERS power (convert kW to torque) with damage
    let ersTorque = 0;
    if (this.ersDeployKW > 0 && this.rpm > 0) {
      const ersPowerW = this.ersDeployKW * 1000 * this.components.ers.efficiency;
      ersTorque = ersPowerW / (this.rpm * Math.PI / 30);
    }

    const totalTorque = engineTorque + ersTorque;

    let gearRatio;
    if (this.gear === -1) {
      gearRatio = CAR.REVERSE_RATIO * CAR.FINAL_DRIVE;
    } else if (this.gear > 0) {
      gearRatio = CAR.GEAR_RATIOS[this.gear] * CAR.FINAL_DRIVE;
    } else {
      gearRatio = 0;
    }
    const wheelTorque = totalTorque * gearRatio;
    let driveForce = wheelTorque / CAR.TIRE_RADIUS;

    const downforce = this.getDownforce(speed);
    const frontDownforce = this.getFrontDownforce(speed);
    const rearDownforce = this.getRearDownforce(speed);
    const totalMass = this.getTotalMass();

    // Traction limit — realistic rear axle grip
    const rearNormalForce = Math.max(totalMass * 9.81 * 0.56 * 0.15,
      totalMass * 9.81 * 0.56 + rearDownforce + totalMass * (this._longAccel || 0) * CAR.CG_HEIGHT / CAR.WHEELBASE);
    const maxDrive = rearNormalForce * CAR.TIRE_GRIP * rearLongGrip;

    this.isWheelspinning = false;
    if (this.tcEnabled) {
      const tcLimit = maxDrive * 0.95;
      if (driveForce > tcLimit) driveForce = tcLimit;
      this.tcSlipRatio = Math.min(1, driveForce / maxDrive);
    } else {
      this.tcSlipRatio = maxDrive > 0 ? Math.min(1, driveForce / maxDrive) : 0;
      if (driveForce > maxDrive) {
        // Wheelspin: kinetic friction is ~70% of static — car still moves but
        // rear lateral grip drops, causing oversteer/spin if you're turning
        const excess = driveForce / maxDrive;
        driveForce = maxDrive * 0.7;
        this.tcSlipRatio = excess;
        this.isWheelspinning = true;
      }
    }

    // Braking — lateral-aware ABS/BBW reduces brake pressure when tires are
    // already providing lateral grip, preventing the friction circle from
    // stealing braking force unexpectedly.
    const lateralUsage = Math.abs(this.steerAngle) / CAR.MAX_STEER_ANGLE;
    const brakePressureLimit = 1.0 - 0.45 * this._smoothstep(0.1, 0.7, lateralUsage);
    let brakeForce = inputs.brake * brakePressureLimit * CAR.MAX_BRAKE_FORCE;
    let isLockingUp = false;

    if (speed > 0.5) {
      const brakeSurfaceGrip = (frontLongGrip + rearLongGrip) * 0.5;
      const maxBrake = (totalMass * 9.81 + downforce) * CAR.TIRE_GRIP * brakeSurfaceGrip * 0.95;

      if (this.absEnabled) {
        brakeForce = Math.min(brakeForce, maxBrake);
      } else {
        // No ABS: Allow lockup if braking too hard
        if (brakeForce > maxBrake * 1.1) {
          isLockingUp = true;
          // Lockup reduces braking effectiveness and causes flat spots
        }
        // Still cap at reasonable max to prevent physics explosions
        brakeForce = Math.min(brakeForce, maxBrake * 1.5);
      }
    }

    this.isLockingUp = isLockingUp;

    // Handbrake - locks rear wheels for drifting
    let handbrakeForce = 0;
    if (inputs.handbrake) {
      handbrakeForce = CAR.MAX_BRAKE_FORCE * BRAKING.HANDBRAKE_FORCE;
    }

    // Local velocity
    const cosA = Math.cos(this.angle);
    const sinA = Math.sin(this.angle);
    const vx = this.velocity.x * cosA + this.velocity.z * sinA;
    const vz = -this.velocity.x * sinA + this.velocity.z * cosA;

    // Direction used by brake & rolling-resistance forces. Unlike Math.sign(vx),
    // it fades to zero as the car approaches a standstill so the brakes can't
    // shove a stopped car backward (the old sign(vx || 1) applied a constant
    // backward force at vx = 0, which is what made low-speed/reverse feel wrong).
    const motionDir = Math.max(-1, Math.min(1, vx / 0.4));

    // Reverse speed cap: cut the backward drive force once the crawl reaches its
    // limit so auto-reverse never builds up toward forward-gear speeds.
    if (this.gear === -1 && -vx * 3.6 > POWERTRAIN.REVERSE.MAX_SPEED && driveForce < 0) {
      driveForce = 0;
    }

    // Body sideslip angle for aero stall
    this._bodySlipAngle = Math.atan2(Math.abs(vz), Math.max(Math.abs(vx), 1.0));

    // Slip angles with safe velocity to prevent instability at low speed
    const safeVx = Math.max(Math.abs(vx), 2.0);
    const frontSlip = Math.atan2(vz + this.angularVelocity * CAR.WHEELBASE * 0.5, safeVx) - this.steerAngle;
    const rearSlip = Math.atan2(vz - this.angularVelocity * CAR.WHEELBASE * 0.5, safeVx);

    // Dynamic load transfer from longitudinal acceleration
    const longTransfer = totalMass * (this._longAccel || 0) * CAR.CG_HEIGHT / CAR.WHEELBASE;
    const staticFront = totalMass * 9.81 * 0.44;
    const staticRear = totalMass * 9.81 * 0.56;
    const frontWeight = Math.max(staticFront * 0.15, staticFront + frontDownforce - longTransfer);
    const rearWeight = Math.max(staticRear * 0.15, staticRear + rearDownforce + longTransfer);
    this.lastStaticFrontLoad = staticFront;
    this.lastStaticRearLoad = staticRear;
    this.lastFrontNormalLoad = frontWeight;
    this.lastRearNormalLoad = rearWeight;
    this.lastLongitudinalLoadTransfer = longTransfer;
    this.lastFrontSlipAngle = frontSlip;
    this.lastRearSlipAngle = rearSlip;

    // Apply tire compound, wear, temperature, and surface grip
    // Use per-tire grip with CAR.TIRE_GRIP multiplier
    const frontEffectiveGrip = CAR.TIRE_GRIP * frontGrip;
    const rearEffectiveGrip = CAR.TIRE_GRIP * rearGrip;
    const frontEffectiveLongGrip = CAR.TIRE_GRIP * frontLongGrip;
    const rearEffectiveLongGrip = CAR.TIRE_GRIP * rearLongGrip;

    // Handbrake and wheelspin reduce rear grip
    let rearGripMult = 1.0;
    if (inputs.handbrake) rearGripMult = BRAKING.HANDBRAKE_REAR_GRIP;
    if (this.isWheelspinning) rearGripMult *= TRACTION.WHEELSPIN_GRIP_MULT;

    const shapeFactor = TIRE_PHYSICS.FORCE_SHAPE_FACTOR;
    const stiffness = TIRE_PHYSICS.SLIP_STIFFNESS;
    const frontSlipPenalty = this._surfaceSlipPenalty(frontSlip, frontSlipFalloff);
    const rearSlipPenalty = this._surfaceSlipPenalty(rearSlip, rearSlipFalloff);
    let Fyf = -frontWeight * frontEffectiveGrip * frontSlipPenalty * Math.sin(shapeFactor * Math.atan(stiffness * frontSlip));
    let Fyr = -rearWeight * rearEffectiveGrip * rearSlipPenalty * rearGripMult * Math.sin(shapeFactor * Math.atan(stiffness * rearSlip));

    // Longitudinal forces
    // Brake proportioning valve: cap rear brake to dynamic rear grip limit so
    // load transfer under hard braking can't push rnx past 1.0 and wipe Fyr.
    const rearBrakeLimit = rearWeight * rearEffectiveLongGrip * 0.85;
    const rearBrakeForce = Math.min(brakeForce * BRAKING.REAR_BIAS, rearBrakeLimit) + handbrakeForce;
    const Fxr = driveForce - rearBrakeForce * motionDir;
    const Fxf = -brakeForce * BRAKING.FRONT_BIAS * motionDir;

    // Rolling resistance with surface multiplier (per axle)
    const frontRRVal = CAR.ROLLING_RESISTANCE * frontRR;
    const rearRRVal = CAR.ROLLING_RESISTANCE * rearRR;
    let FxrFinal = Fxr - rearRRVal * rearWeight * motionDir;
    let FxfFinal = Fxf - frontRRVal * frontWeight * motionDir;

    // Combined-slip cap: superellipse (exponent > 2 gives more forgiveness
    // when both longitudinal and lateral forces are moderate)
    const COMBINED_SLIP_EXP = TIRE_PHYSICS.COMBINED_SLIP_EXPONENT;
    const frontMax = frontWeight * Math.min(frontEffectiveGrip, frontEffectiveLongGrip);
    const rearMax = rearWeight * Math.min(rearEffectiveGrip, rearEffectiveLongGrip);

    const fnx = Math.abs(FxfFinal) / (frontMax || 1);
    const fny = Math.abs(Fyf) / (frontMax || 1);
    const frontCombined = Math.pow(fnx, COMBINED_SLIP_EXP) + Math.pow(fny, COMBINED_SLIP_EXP);
    if (frontCombined > 1.0) {
      const scale = Math.pow(frontCombined, -1.0 / COMBINED_SLIP_EXP);
      FxfFinal *= scale;
      Fyf *= scale;
    }

    const rnx = Math.abs(FxrFinal) / (rearMax || 1);
    const rny = Math.abs(Fyr) / (rearMax || 1);
    const rearCombined = Math.pow(rnx, COMBINED_SLIP_EXP) + Math.pow(rny, COMBINED_SLIP_EXP);
    if (rearCombined > 1.0) {
      const scale = Math.pow(rearCombined, -1.0 / COMBINED_SLIP_EXP);
      FxrFinal *= scale;
      Fyr *= scale;
    }

    // Transform to world
    const steerCos = Math.cos(this.steerAngle);
    const steerSin = Math.sin(this.steerAngle);

    const fxWorld = (FxfFinal * steerCos - Fyf * steerSin + FxrFinal) * cosA -
                   (FxfFinal * steerSin + Fyf * steerCos + Fyr) * sinA;
    const fzWorld = (FxfFinal * steerCos - Fyf * steerSin + FxrFinal) * sinA +
                   (FxfFinal * steerSin + Fyf * steerCos + Fyr) * cosA;

    // Torque
    const torque = (Fyf * Math.cos(this.steerAngle) + FxfFinal * Math.sin(this.steerAngle)) *
                  CAR.WHEELBASE * 0.5 - Fyr * CAR.WHEELBASE * 0.5;

    return { x: fxWorld, z: fzWorld, torque };
}
