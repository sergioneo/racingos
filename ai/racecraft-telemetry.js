/**
 * ai/racecraft-telemetry.js — snapshot of an AIDriver's live racecraft
 * (decision-making) state for telemetry: overtaking state machine + spacing /
 * collision-avoidance signals. Read-only; shared by browser (game/telemetry.js)
 * and headless (headless/telemetry.js) so both record identical fields.
 *
 * All values come straight off the AIDriver instance (ai/avoidance.js,
 * ai/controller.js). overtakeTarget is a physics car object → serialize it as
 * its driverCode, or 'PLAYER' for the human car (which has no driverCode).
 */

function gap(v) {
  return Number.isFinite(v) ? +v.toFixed(1) : null;
}

/**
 * @param {object|null} ai  an AIDriver instance
 * @returns {object|null}   compact racecraft state, or null if no AI
 */
export function buildRacecraftTelemetry(ai) {
  if (!ai) return null;
  const target = ai.overtakeTarget;
  const aheadSpeed = ai.closestAheadSpeed;
  const mistake = ai.currentMistake;
  return {
    // --- overtaking state machine ---
    state: ai.overtakeState || 'following',           // following|committing|alongside|completing
    target: target ? (target.driverCode || 'PLAYER') : null,
    timer: +(ai.overtakeTimer || 0).toFixed(2),
    allowed: ai.overtakeAllowed !== false,            // false only under yellow/blue lockout
    staticBypass: !!ai.staticObstacleBypass,
    // --- spacing / collision avoidance ---
    aheadDist: gap(ai.closestAheadDist),
    aheadSpeedKmh: Number.isFinite(aheadSpeed) ? +(aheadSpeed * 3.6).toFixed(1) : null,
    behindDist: gap(ai.closestBehindDist),
    alongsideLeft: !!ai.carAlongsideLeft,
    alongsideRight: !!ai.carAlongsideRight,
    directlyBlocking: !!ai.closestAheadDirectlyBlocking,
    diagonalNearby: !!ai.closestAheadDiagonalNearby,
    avoidable: !!ai.closestAheadAvoidable,
    targetLatOffset: +(ai.targetLateralOffset || 0).toFixed(2),
    closeTrafficSide: ai.closeTrafficAvoidanceSide || 0,  // -1 | 0 | 1
    // --- context ---
    defensiveERS: !!ai._defensiveERS,
    recoveryMode: !!ai.recoveryMode,
    mistake: mistake ? { type: mistake.type, severity: +(mistake.severity || 0).toFixed(2) } : null,
  };
}
