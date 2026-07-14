/**
 * physics/tires.js — tyre model methods (pressure, wear, temperature, grip, compound),
 * extracted verbatim from physics.js and re-installed on RaceCar.prototype via Object.assign
 * (honest-mixin pattern). Behaviour-preserving: bodies unchanged, this-bound as before.
 */

import { TIRE_PHYSICS, TIRE_PRESSURE, TIRE_COMPOUNDS, WEATHER_PHYSICS } from './constants.js';

export function setTirePressure(frontPsi, rearPsi = frontPsi) {
    const frontRange = TIRE_PRESSURE.RANGE.FRONT;
    const rearRange = TIRE_PRESSURE.RANGE.REAR;
    const front = Number(frontPsi);
    const rear = Number(rearPsi);
    this.tirePressureCold = {
      front: Math.max(frontRange.MIN, Math.min(frontRange.MAX, Number.isFinite(front) ? front : TIRE_PRESSURE.DEFAULT_COLD.FRONT)),
      rear: Math.max(rearRange.MIN, Math.min(rearRange.MAX, Number.isFinite(rear) ? rear : TIRE_PRESSURE.DEFAULT_COLD.REAR)),
    };
}

export function getTireColdPressureForIndex(index) {
    return index < 2 ? this.tirePressureCold.front : this.tirePressureCold.rear;
}

export function getTireHotPressureForIndex(index) {
    const coldPsi = this.getTireColdPressureForIndex(index);
    const tempRise = (this.tireTemp[index] ?? TIRE_PRESSURE.TEMP_BASELINE) - TIRE_PRESSURE.TEMP_BASELINE;
    const hotPsi = coldPsi + tempRise * TIRE_PRESSURE.TEMP_RISE_PER_DEG_C;
    return Math.max(TIRE_PRESSURE.DISPLAY.MIN_HOT, Math.min(TIRE_PRESSURE.DISPLAY.MAX_HOT, hotPsi));
}

export function getTireHotPressures() {
    return [0, 1, 2, 3].map(i => this.getTireHotPressureForIndex(i));
}

export function getTirePressureEffectForIndex(index) {
    const compound = TIRE_COMPOUNDS[this.tireCompound] || TIRE_COMPOUNDS.MEDIUM;
    const eff = TIRE_PRESSURE.EFFECT;
    const defaultCold = index < 2 ? TIRE_PRESSURE.DEFAULT_COLD.FRONT : TIRE_PRESSURE.DEFAULT_COLD.REAR;
    const optimalHot = defaultCold + (compound.optimalTemp - TIRE_PRESSURE.TEMP_BASELINE) * TIRE_PRESSURE.TEMP_RISE_PER_DEG_C;
    const delta = this.getTireHotPressureForIndex(index) - optimalHot;
    const low = Math.max(0, -delta);
    const high = Math.max(0, delta);
    const gripMult = Math.max(eff.MIN_GRIP_MULT, Math.min(eff.MAX_GRIP_MULT,
      1 + low * eff.GRIP_LOW_PER_PSI - high * eff.GRIP_HIGH_PER_PSI - Math.abs(delta) * eff.GRIP_ABS_PENALTY_PER_PSI
    ));
    const rollingMult = Math.max(eff.MIN_ROLLING_MULT, Math.min(eff.MAX_ROLLING_MULT,
      1 + low * eff.ROLLING_PER_PSI - high * eff.ROLLING_PER_PSI
    ));
    const warmupMult = Math.max(eff.MIN_WARMUP_MULT, Math.min(eff.MAX_WARMUP_MULT,
      1 + low * eff.WARMUP_LOW_PER_PSI - high * eff.WARMUP_HIGH_PER_PSI
    ));
    const wearMult = Math.max(eff.MIN_WEAR_MULT, Math.min(eff.MAX_WEAR_MULT,
      1 + low * eff.WEAR_LOW_PER_PSI + high * eff.WEAR_HIGH_PER_PSI + Math.abs(delta) * eff.WEAR_ABS_PER_PSI
    ));
    const steeringDamping = Math.max(eff.MIN_STEERING_DAMPING, Math.min(eff.MAX_STEERING_DAMPING,
      1 + low * eff.STEERING_LOW_DAMPING_PER_PSI - high * eff.STEERING_HIGH_RESPONSE_PER_PSI
    ));
    const slipFalloffMult = Math.max(eff.MIN_SLIP_FALLOFF_MULT, Math.min(eff.MAX_SLIP_FALLOFF_MULT,
      1 + high * eff.SLIP_FALLOFF_HIGH_PER_PSI + low * eff.SLIP_FALLOFF_LOW_PER_PSI
    ));

    return { delta, gripMult, rollingMult, warmupMult, wearMult, steeringDamping, slipFalloffMult };
}

export function getAxlePressureEffect(axle) {
    const indexes = axle === 'front' ? [0, 1] : [2, 3];
    const a = this.getTirePressureEffectForIndex(indexes[0]);
    const b = this.getTirePressureEffectForIndex(indexes[1]);
    return {
      delta: (a.delta + b.delta) * 0.5,
      gripMult: (a.gripMult + b.gripMult) * 0.5,
      rollingMult: (a.rollingMult + b.rollingMult) * 0.5,
      warmupMult: (a.warmupMult + b.warmupMult) * 0.5,
      wearMult: (a.wearMult + b.wearMult) * 0.5,
      steeringDamping: (a.steeringDamping + b.steeringDamping) * 0.5,
      slipFalloffMult: (a.slipFalloffMult + b.slipFalloffMult) * 0.5,
    };
}
  
export function updateTireWear(inputs, dt, slipFront, slipRear, surface) {
    const compound = TIRE_COMPOUNDS[this.tireCompound] || TIRE_COMPOUNDS.MEDIUM;
    const baseWear = compound.degradation;
    const wear = TIRE_PHYSICS.WEAR;
    
    // Wear from slip angles
    const slipWear = (Math.abs(slipFront) + Math.abs(slipRear)) * wear.SLIP_MULTIPLIER;
    
    // Wear from wheel spin (throttle)
    const spinWear = Math.max(0, inputs.throttle - wear.SPIN_THRESHOLD) * wear.SPIN_MULTIPLIER;
    
    // Wear from braking
    const brakeWear = inputs.brake * wear.BRAKE_MULTIPLIER;
    
    // Temperature effect on wear
    const avgTemp = (this.tireTemp[0] + this.tireTemp[1] + this.tireTemp[2] + this.tireTemp[3]) / 4;
    const tempDiff = Math.abs(avgTemp - compound.optimalTemp);
    const tempMult = tempDiff > compound.tempWindow ? 
      1 + (tempDiff - compound.tempWindow) * wear.TEMP_MULTIPLIER : 1.0;
    
    // Handle per-tire surfaces or single surface
    const surfaces = Array.isArray(surface) ? surface : [surface, surface, surface, surface];
    
    for (let i = 0; i < 4; i++) {
      const surf = surfaces[i];
      // Surface multiplier - grass and gravel cause much more wear
      const surfMult = TIRE_PHYSICS.WEAR.SURFACE_MULTIPLIERS;
      const surfaceMult = (surf === 'asphalt' || surf === 'asphalt_runoff') ? surfMult.ASPHALT :
                         (surf === 'kerb' || surf === 'flat_kerb' || surf === 'sawtooth_kerb' || surf === 'sausage_kerb') ? surfMult.KERB :
                         (surf === 'painted_apron' || surf === 'painted_runoff') ? surfMult.PAINTED_APRON :
                         surf === 'anti_cut_paint' ? surfMult.ANTI_CUT :
                         (surf === 'gravel' || surf === 'deep_gravel') ? surfMult.GRAVEL : surfMult.GRASS;
      
      const pressureWear = this.getTirePressureEffectForIndex(i).wearMult;
      const wearRate = baseWear * (1 + slipWear + spinWear + brakeWear) * surfaceMult * tempMult * pressureWear;
      
      // Apply wear (front tires wear more from steering, rears from power)
      if (i < 2) {
        // Front tires
        this.tireWear[i] = Math.min(100, this.tireWear[i] + wearRate * dt * (1 + Math.abs(slipFront) * wear.FRONT_SLIP_BIAS));
      } else {
        // Rear tires
        this.tireWear[i] = Math.min(100, this.tireWear[i] + wearRate * dt * (1 + spinWear));
      }
    }
}
  
export function updateTireTemp(inputs, dt, speed, slipFront, slipRear) {
    const compound = TIRE_COMPOUNDS[this.tireCompound] || TIRE_COMPOUNDS.MEDIUM;
    const speedKmh = speed * 3.6;
    const temp = TIRE_PHYSICS.TEMP;
    
    for (let i = 0; i < 4; i++) {
      const isFront = i < 2;
      const slip = isFront ? slipFront : slipRear;
      
      // Heat generation from friction
      const frictionHeat = Math.abs(slip) * speedKmh * temp.FRICTION_MULTIPLIER;
      
      // Heat from brakes (front more than rear)
      const brakeHeat = isFront ? inputs.brake * temp.BRAKE_HEAT_FRONT : inputs.brake * temp.BRAKE_HEAT_REAR;
      
      // Heat from carcass flex (speed dependent)
      const flexHeat = speedKmh * temp.FLEX_MULTIPLIER;
      
      // Base operating temperature from friction
      const baseHeat = speedKmh * temp.BASE_MULTIPLIER;
      
      // Cooling from airflow
      const cooling = (speedKmh / temp.AIR_COOLING_SPEED_DIV) * (this.tireTemp[i] - temp.AIR_TEMP) * temp.AIR_COOLING_MULTIPLIER;
      
      // Natural cooling to ambient
      const ambientCooling = (this.tireTemp[i] - temp.BASE_CARCASS_TEMP) * temp.NATURAL_COOLING;
      
      // Update temperature
      const pressureWarmup = this.getTirePressureEffectForIndex(i).warmupMult;
      const heatInput = (frictionHeat + brakeHeat + flexHeat + baseHeat) * compound.warmupRate * pressureWarmup;
      this.tireTemp[i] += (heatInput - cooling - ambientCooling) * dt;
      this.tireTemp[i] = Math.max(temp.MIN, Math.min(temp.MAX, this.tireTemp[i]));
    }
}
  
export function getTireGrip() {
    const compound = TIRE_COMPOUNDS[this.tireCompound] || TIRE_COMPOUNDS.MEDIUM;
    const wear = TIRE_PHYSICS.WEAR;
    const temp = TIRE_PHYSICS.TEMP;
    
    // Wear effect
    const avgWear = this.tireWear.reduce((a, b) => a + b) / 4;
    const wearFactor = 1 - (avgWear / 100) * wear.GRIP_LOSS_AT_100_PCT;
    
    // Temperature effect
    const avgTemp = this.tireTemp.reduce((a, b) => a + b) / 4;
    const tempDiff = Math.abs(avgTemp - compound.optimalTemp);
    const tempFactor = tempDiff > compound.tempWindow ?
      Math.max(temp.MIN_GRIP_FACTOR, 1 - (tempDiff - compound.tempWindow) * temp.GRIP_LOSS_PER_DEG) : 1.0;
    
    return compound.grip * wearFactor * tempFactor;
}

  // Get grip for a specific tire index (0=FL, 1=FR, 2=RL, 3=RR)
export function getTireGripForIndex(index) {
    const compound = TIRE_COMPOUNDS[this.tireCompound] || TIRE_COMPOUNDS.MEDIUM;
    const wear = TIRE_PHYSICS.WEAR;
    const temp = TIRE_PHYSICS.TEMP;
    
    // Individual tire wear effect
    const wearFactor = 1 - (this.tireWear[index] / 100) * wear.GRIP_LOSS_AT_100_PCT;
    
    // Individual tire temperature effect
    const tempDiff = Math.abs(this.tireTemp[index] - compound.optimalTemp);
    const tempFactor = tempDiff > compound.tempWindow ?
      Math.max(temp.MIN_GRIP_FACTOR, 1 - (tempDiff - compound.tempWindow) * temp.GRIP_LOSS_PER_DEG) : 1.0;
    
    let grip = compound.grip * wearFactor * tempFactor * this.getTirePressureEffectForIndex(index).gripMult;
    
    // Apply weather effects if available
    if (this.currentWeather) {
      const wetness = this.currentWeather.wetness || 0;
      const wp = WEATHER_PHYSICS;
      
      // Compound-specific wet weather performance
      let wetGripFactor = 1.0;
      if (compound.name === 'Soft' || compound.name === 'Medium' || compound.name === 'Hard') {
        // Slicks: catastrophic in wet
        const s = wp.SLICKS;
        if (wetness < s.THRESHOLD_1) {
          wetGripFactor = 1.0;
        } else if (wetness < s.THRESHOLD_2) {
          wetGripFactor = s.BASE_GRIP_1 - (wetness - s.THRESHOLD_1) * s.FALLOFF_1;
        } else {
          wetGripFactor = s.BASE_GRIP_2 - (wetness - s.THRESHOLD_2) * s.FALLOFF_2;
        }
      } else if (compound.name === 'Inter') {
        // Inters: optimal at 0.3-0.6 wetness
        const i = wp.INTERMEDIATES;
        if (wetness < i.THRESHOLD_1) {
          wetGripFactor = i.BASE_GRIP_1 + wetness * i.MULTIPLIER_1;
        } else if (wetness < i.THRESHOLD_2) {
          wetGripFactor = i.OPTIMAL_GRIP - Math.abs(wetness - i.OPTIMAL_WETNESS) * i.FALLOFF;
        } else {
          wetGripFactor = i.BASE_GRIP_2 - (wetness - i.THRESHOLD_2) * i.FALLOFF_2;
        }
      } else if (compound.name === 'Wet') {
        // Wets: best in heavy rain
        const w = wp.WETS;
        if (wetness < w.THRESHOLD) {
          wetGripFactor = w.BASE_GRIP + wetness * w.MULTIPLIER;
        } else {
          wetGripFactor = w.OPTIMAL_GRIP + Math.min(w.MAX_BONUS, (wetness - w.THRESHOLD) * w.BONUS_RATE);
        }
      }
      
      grip *= Math.max(wp.MIN_GRIP_FACTOR, wetGripFactor);
      
      // Aquaplaning check
      const speed = this.getSpeed() * 3.6; // km/h
      const waterDepth = this.currentWeather.waterDepth || 0;
      const aqua = wp.AQUAPLANING;
      if (waterDepth > aqua.WATER_DEPTH_THRESHOLD && speed > aqua.SPEED_THRESHOLD) {
        const sensitivity = (compound.name === 'Soft' || compound.name === 'Medium' || compound.name === 'Hard') ? aqua.SENSITIVITY.SLICKS :
                           compound.name === 'Inter' ? aqua.SENSITIVITY.INTER : aqua.SENSITIVITY.WET;
        const speedFactor = Math.pow((speed - aqua.SPEED_THRESHOLD) / aqua.SPEED_DENOMINATOR, 2);
        const depthFactor = (waterDepth - aqua.WATER_DEPTH_THRESHOLD) / aqua.DEPTH_DENOMINATOR;
        const aquaplaningRisk = Math.max(0, Math.min(1, speedFactor * depthFactor * sensitivity));
        
        if (aquaplaningRisk > aqua.RISK_THRESHOLD) {
          grip *= (1 - aquaplaningRisk * aqua.GRIP_LOSS);
        }
      }
    }
    
    return grip;
}
  
export function setTireCompound(compound) {
    this.tireCompound = compound;
    this.tireWear = [0, 0, 0, 0];
    const blanketTemp = (TIRE_COMPOUNDS[compound] || TIRE_COMPOUNDS.MEDIUM).blanketTemp;
    this.tireTemp = new Array(4).fill(blanketTemp);
}
