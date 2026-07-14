/**
 * physics/aero-ers.js — active-aero mode switching + ERS/battery orchestration (delegating
 * to car-systems-2026.js), extracted verbatim and re-installed on RaceCar.prototype via
 * Object.assign. Behaviour-preserving (this-bound as before).
 */

import { DEPLOY_MODES, ENERGY_2026, computeEnergyFlow, integrateBattery, shouldDisableStraightAero, AERO_MODES_2026, advanceAeroTransition } from './car-systems-2026.js';

export function setAeroMode(mode) {
    this.aeroMode = mode;
}
  
export function updateAero(inputs, dt) {
    // Safety gates: braking, or an intentional recharge (which locks out straight
    // aero — the core 2026 straight-speed-vs-battery-recovery tension) force the
    // car back into cornering aero regardless of the requested mode.
    if (inputs.brake > 0.1 || shouldDisableStraightAero(this.deployMode, this.rechargeActive)) {
      this.aeroMode = 'STANDARD';
    }

    const targetMode = this.aeroMode === 'LOW_DRAG_STRAIGHT'
      ? AERO_MODES_2026.STRAIGHT
      : AERO_MODES_2026.CORNERING;
    this.aeroTransition = advanceAeroTransition(this.aeroTransition, targetMode, dt);
}
  
export function getAeroMode() {
    return this.aeroMode;
}
  
export function getAeroTransition() {
    return this.aeroTransition;
}
  
export function updateERS(inputs, dt) {
    const speedKmh = this.getSpeed() * 3.6;

    // Resolve the deploy mode from current intents. MEDIUM is the default
    // race-pace state so the battery participates in baseline lap time, not just
    // attack moments. OVERTAKE > BOOST > RECHARGE > MEDIUM in priority.
    let mode;
    if (this.overtakeActive) mode = DEPLOY_MODES.OVERTAKE;
    else if (this.boostActive) mode = DEPLOY_MODES.BOOST;
    else if (this.rechargeActive) mode = DEPLOY_MODES.RECHARGE;
    else mode = DEPLOY_MODES.MEDIUM;
    this.deployMode = mode;

    const flow = computeEnergyFlow({
      deployMode: mode,
      speedKmh,
      throttle: inputs.throttle || 0,
      brake: inputs.brake || 0,
      batteryPct: this.getBatteryPercent(),
      // Straight aero engaged (and transitioned in) ⇒ deploy harder for top speed.
      straightAero: this.aeroMode === 'LOW_DRAG_STRAIGHT' && this.aeroTransition > 0.5,
    });

    this.ersDeployKW = flow.deployKW;
    this.ersHarvestKW = flow.harvestKW;
    this.batteryCharge = integrateBattery(this.batteryCharge, flow, dt, ENERGY_2026.BATTERY_CAPACITY_KWH);

    // Telemetry only: cumulative deploy this lap (no hard per-lap budget).
    this.ersLapUsedKWh += flow.deployKW * dt / 3600;
    this._ersLastThrottle = inputs.throttle;
}
  
export function getBatteryPercent() {
    return (this.batteryCharge / ENERGY_2026.BATTERY_CAPACITY_KWH) * 100;
}

  // Lap-energy methods retained for HUD/telemetry callers. The 2026 model uses a
  // continuous SOC economy (no hard per-lap budget), so these report battery state.
export function getLapEnergyPercent() {
    return this.getBatteryPercent();
}

export function getLapEnergyUsed() {
    return this.ersLapUsedKWh;
}

export function getLapEnergyRemaining() {
    return this.batteryCharge;
}

export function resetLapEnergy() {
    this.ersLapUsedKWh = 0;
}

export function setOvertake(active) {
    this.overtakeActive = active;
}

export function setBoost(active) {
    this.boostActive = active;
}

export function setRecharge(active) {
    this.rechargeActive = active;
}
  
export function isClipping() {
    return this.batteryCharge < 0.2;
}
