/**
 * physics/vehicle-systems.js — engine RPM/gearbox model (updateEngine) and surface-grip/
 * steering helpers (_surfaceSlipPenalty, _averageSurfaceProperty, _surfaceSteeringMultiplier,
 * _steeringCurveMultiplier), extracted verbatim and re-installed on RaceCar.prototype via
 * Object.assign. Behaviour-preserving (this-bound as before).
 */

import { CAR, POWERTRAIN } from './constants.js';

export function updateEngine(throttle, speed, dt) {
    // Correct RPM calculation from wheel speed
    const wheelCirc = 2 * Math.PI * CAR.TIRE_RADIUS;
    const wheelRpm = (speed / wheelCirc) * 60;
    
    if (this.gear !== 0) {
      const ratio = this.gear === -1 ? 
        CAR.REVERSE_RATIO * CAR.FINAL_DRIVE : 
        CAR.GEAR_RATIOS[this.gear] * CAR.FINAL_DRIVE;
      const targetRpm = Math.abs(wheelRpm * ratio);
      
      // Smooth RPM changes
      this.rpm += (targetRpm - this.rpm) * 0.12;
      
      // Engine can rev above wheel speed when accelerating
      if (throttle > 0.1 && this.rpm < CAR.MAX_RPM * 0.95) {
        const powerRpm = CAR.IDLE_RPM + (CAR.MAX_RPM - CAR.IDLE_RPM) * throttle;
        this.rpm = Math.max(this.rpm, powerRpm * 0.5);
      }
    } else {
      this.rpm = CAR.IDLE_RPM;
    }
    
    this.rpm = Math.max(CAR.IDLE_RPM, Math.min(CAR.MAX_RPM, this.rpm));
    
    // Auto gearbox - realistic shift points
    const speedKmh = Math.abs(speed) * 3.6;
    const upshift = [0, 85, 125, 165, 210, 255, 280, 315];
    const downshift = [0, 50, 90, 130, 175, 220, 265, 290];
    
    // Handle reverse gear
    const REV = POWERTRAIN.REVERSE;
    if (this.gear === -1) {
      this._reverseHoldTime = 0;
      // Stay in reverse until the car has crawled to a stop and the throttle
      // pedal (up) is pressed — that re-engages 1st gear and drives forward.
      if (speedKmh < REV.EXIT_SPEED && this.lastThrottle > REV.EXIT_THROTTLE && this.lastBrake < REV.EXIT_BRAKE) {
        this.gear = 1;
      }
    } else if (this.gear >= 1) {
      // Forward gears
      if (this.gear < 8 && speedKmh > upshift[this.gear]) {
        this.gear++;
      } else if (this.gear > 1 && speedKmh < downshift[this.gear - 1]) {
        this.gear--;
      }
      if (speedKmh < 4 && this.gear > 1) this.gear = 1;

      // Engage reverse after holding the brake briefly at a near-stop, so a
      // hard stop doesn't snap straight into reverse the instant you halt.
      if (speedKmh < REV.ENGAGE_SPEED && this.lastBrake > REV.ENGAGE_BRAKE && this.gear === 1) {
        this._reverseHoldTime += dt;
        if (this._reverseHoldTime >= REV.ENGAGE_HOLD_TIME) {
          this.gear = -1;
          this._reverseHoldTime = 0;
        }
      } else {
        this._reverseHoldTime = 0;
      }
    }
}
  
export function _surfaceSlipPenalty(slipAngle, falloff = 1.0) {
    if (falloff <= 1.0) return 1.0;
    const t = this._smoothstep(0.10, 0.45, Math.abs(slipAngle));
    return Math.max(0.65, 1.0 - (falloff - 1.0) * 1.4 * t);
}

export function _averageSurfaceProperty(surface, property, fallback = 1.0) {
    if (Array.isArray(surface)) {
      if (surface.length === 0) return fallback;
      const total = surface.reduce((sum, s) => sum + (s?.[property] ?? fallback), 0);
      return total / surface.length;
    }
    return surface?.[property] ?? fallback;
}

export function _surfaceSteeringMultiplier(surface, speedKmh, weather = null) {
    const wetness = Math.max(0, Math.min(1, weather?.wetness ?? this.currentWeather?.wetness ?? 0));
    const multiplierFor = s => {
      if (!s) return 1.0;
      const dryMultiplier = this._steeringCurveMultiplier(s.steeringBySpeed, speedKmh, s.steeringMultiplier ?? null);
      if (wetness <= 0 || !s.wetSteeringBySpeed) return dryMultiplier;

      const wetMultiplier = this._steeringCurveMultiplier(s.wetSteeringBySpeed, speedKmh, dryMultiplier);
      return dryMultiplier + (wetMultiplier - dryMultiplier) * wetness;
    };

    if (Array.isArray(surface)) {
      if (surface.length === 0) return 1.0;
      return surface.reduce((sum, s) => sum + multiplierFor(s), 0) / surface.length;
    }
    return multiplierFor(surface);
}

export function _steeringCurveMultiplier(curve, speedKmh, fallback) {
    if (!Array.isArray(curve) || curve.length === 0) {
      return Number.isFinite(fallback) ? fallback : 1.0;
    }

    const points = curve
      .filter(point => Number.isFinite(point.speedKmh) && Number.isFinite(point.multiplier))
      .sort((a, b) => a.speedKmh - b.speedKmh);
    if (points.length === 0) return Number.isFinite(fallback) ? fallback : 1.0;
    if (speedKmh <= points[0].speedKmh) return points[0].multiplier;

    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (speedKmh <= b.speedKmh) {
        const t = (speedKmh - a.speedKmh) / (b.speedKmh - a.speedKmh);
        return a.multiplier + (b.multiplier - a.multiplier) * t;
      }
    }

    return points[points.length - 1].multiplier;
}
