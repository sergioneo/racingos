/**
 * physics/impact-recovery.js — crash/impact recovery (registration, severity, drag/yaw
 * damping, impact-state update), extracted verbatim from physics.js and re-installed on
 * RaceCar.prototype via Object.assign. Behaviour-preserving (this-bound as before).
 * collision-response.js drives these through the RaceCar interface (registerImpactRecovery).
 */

import { CAR_DIMENSIONS, VEHICLE_DYNAMICS } from './constants.js';

export function registerImpactRecovery({
    severity = 0,
    speedKmh = 0,
    normalSpeedKmh = speedKmh,
    tangentSpeedKmh = 0,
    source = 'impact',
    normal = null,
    contactPoint = null,
  } = {}) {
    const impact = Math.max(0, Math.min(1, severity));
    if (impact <= 0) return;

    const cfg = VEHICLE_DYNAMICS.IMPACT_RECOVERY;
    const speedFactor = Math.max(0, Math.min(1, ((speedKmh || 0) - 18) / 150));
    const duration = cfg.DURATION_MIN + (cfg.DURATION_MAX - cfg.DURATION_MIN) * Math.max(impact, speedFactor * 0.8);

    this.impactState.timer = Math.max(this.impactState.timer || 0, duration);
    this.impactState.duration = Math.max(this.impactState.duration || 0, duration);
    this.impactState.severity = Math.max(this.impactState.severity || 0, impact);
    this.impactState.lastSpeedKmh = Math.max(this.impactState.lastSpeedKmh || 0, speedKmh || 0);
    this.impactState.source = source;

    const contactSide = contactPoint
      ? Math.max(-1, Math.min(1, contactPoint.z / (CAR_DIMENSIONS.WIDTH * 0.5 || 1)))
      : 0;
    const normalBias = normal ? Math.max(-1, Math.min(1, normal.x * Math.cos(this.angle) + normal.z * Math.sin(this.angle))) : 0;
    const pitchKick = Math.max(0.15, Math.min(1, (normalSpeedKmh || speedKmh || 0) / 120)) * cfg.VISUAL_PITCH_KICK * impact;
    const rollKick = (contactSide || Math.sign(tangentSpeedKmh || 0) || 1) * cfg.VISUAL_ROLL_KICK * impact;
    this.visualImpactPitch += -Math.sign(normalBias || 1) * pitchKick;
    this.visualImpactRoll += rollKick;
    this.visualImpactPitch = Math.max(-0.035, Math.min(0.035, this.visualImpactPitch));
    this.visualImpactRoll = Math.max(-0.060, Math.min(0.060, this.visualImpactRoll));
}

export function _getImpactRecoverySeverity() {
    const state = this.impactState;
    if (!state || state.timer <= 0 || state.duration <= 0) return 0;
    const age = 1 - state.timer / state.duration;
    const decay = Math.pow(Math.max(0, 1 - age), VEHICLE_DYNAMICS.IMPACT_RECOVERY.SEVERITY_DECAY);
    return Math.max(0, Math.min(1, state.severity * decay));
}

export function _getDamageDragSeverity() {
    const damage = Math.max(0, Math.min(100, this.damage || 0)) / 100;
    const wheelDamage = this.components?.wheels
      ? Object.values(this.components.wheels).reduce((max, wheel) => Math.max(max, (wheel.damage || 0) / 100, wheel.punctured ? 0.7 : 0, wheel.detached ? 1 : 0), 0)
      : 0;
    const suspensionDamage = this.components?.suspension
      ? Object.values(this.components.suspension).reduce((max, suspension) => Math.max(max, (suspension.damage || 0) / 100, suspension.broken ? 1 : 0), 0)
      : 0;
    return Math.max(damage * 0.65, wheelDamage, suspensionDamage * 0.85, this.isWrecked ? 1 : 0);
}

export function _applyImpactRecoveryDamping(dt) {
    if (dt <= 0) return;

    const cfg = VEHICLE_DYNAMICS.IMPACT_RECOVERY;
    const speed = this.getSpeed();
    if (speed < 0.05) return;

    const cosA = Math.cos(this.angle);
    const sinA = Math.sin(this.angle);
    let localForward = this.velocity.x * cosA + this.velocity.z * sinA;
    let localLateral = -this.velocity.x * sinA + this.velocity.z * cosA;
    const slip = Math.atan2(Math.abs(localLateral), Math.max(Math.abs(localForward), 0.5));
    const speedSideways = this._smoothstep(cfg.SIDEWAYS_SPEED_START, cfg.SIDEWAYS_SPEED_START + 20, speed);
    const tireModelSideways = this._smoothstep(cfg.SIDEWAYS_START, cfg.SIDEWAYS_FULL, slip) * speedSideways;
    const standaloneSideways = this._smoothstep(0.55, cfg.SIDEWAYS_FULL, slip) * speedSideways;
    const impactSeverity = this._getImpactRecoverySeverity();
    const damageSeverity = this._getDamageDragSeverity();
    const sidewaysSeverity = Math.max(
      standaloneSideways,
      tireModelSideways * Math.max(impactSeverity, damageSeverity)
    );
    const recoverySeverity = Math.max(impactSeverity, damageSeverity * 0.55, sidewaysSeverity);

    if (recoverySeverity <= 0.001 && sidewaysSeverity <= 0.001) return;

    const generalDamping =
      cfg.LINEAR_DAMPING * impactSeverity +
      cfg.DAMAGED_LINEAR_DAMPING * damageSeverity +
      cfg.SIDEWAYS_LINEAR_DAMPING * sidewaysSeverity;
    const lateralDamping =
      cfg.LATERAL_SCRUB * Math.max(sidewaysSeverity, impactSeverity * 0.4) +
      cfg.LATERAL_SCRUB * 0.35 * damageSeverity;

    const generalRetain = Math.exp(-generalDamping * dt);
    const lateralRetain = Math.exp(-lateralDamping * dt);
    localForward *= generalRetain;
    localLateral *= generalRetain * lateralRetain;

    this.velocity.x = localForward * cosA - localLateral * sinA;
    this.velocity.z = localForward * sinA + localLateral * cosA;

    if (speed > 0.1 && (impactSeverity > 0.05 || damageSeverity > 0.2 || sidewaysSeverity > 0.6)) {
      const decel = (5.5 * impactSeverity + 4.0 * damageSeverity + 7.5 * sidewaysSeverity) * dt;
      const newSpeed = Math.max(0, this.getSpeed() - decel);
      const scale = newSpeed / Math.max(0.001, this.getSpeed());
      this.velocity.x *= scale;
      this.velocity.z *= scale;
    }
}

export function _applyImpactYawDamping(dt) {
    if (dt <= 0) return;
    const cfg = VEHICLE_DYNAMICS.IMPACT_RECOVERY;
    const impactSeverity = this._getImpactRecoverySeverity();
    const damageSeverity = this._getDamageDragSeverity();
    const speed = this.getSpeed();
    const sidewaysSeverity = speed > 0.1
      ? this._smoothstep(0.55, cfg.SIDEWAYS_FULL, this._bodySlipAngle || 0)
      : 0;
    const yawDamping = cfg.YAW_DAMPING * impactSeverity + cfg.DAMAGED_YAW_DAMPING * damageSeverity + cfg.YAW_DAMPING * 0.45 * sidewaysSeverity;
    if (yawDamping > 0) {
      this.angularVelocity *= Math.exp(-yawDamping * dt);
    }
    const maxYaw = impactSeverity > 0.6 || damageSeverity > 0.8
      ? cfg.MAX_SEVERE_ANGULAR_VELOCITY
      : cfg.MAX_ANGULAR_VELOCITY;
    this.angularVelocity = Math.max(-maxYaw, Math.min(maxYaw, this.angularVelocity));
}

export function _updateImpactState(dt) {
    const cfg = VEHICLE_DYNAMICS.IMPACT_RECOVERY;
    if (this.impactState?.timer > 0) {
      this.impactState.timer = Math.max(0, this.impactState.timer - dt);
      if (this.impactState.timer <= 0) {
        this.impactState.duration = 0;
        this.impactState.severity = 0;
        this.impactState.lastSpeedKmh = 0;
        this.impactState.source = null;
      }
    }
    const visualRetain = Math.exp(-cfg.VISUAL_DECAY * dt);
    this.visualImpactPitch *= visualRetain;
    this.visualImpactRoll *= visualRetain;
}
