/**
 * Collision Steward — fault classification for car-to-car contact.
 *
 * The overlap model is the dominant signal, matching modern FIA practice:
 * if Car B's front axle is meaningfully alongside Car A before turn-in,
 * Car A must leave room. Otherwise Car A can take the normal racing line.
 *
 * Factors used (in rough priority order):
 *   1. Relative position (overlap — was there a side-by-side situation?)
 *   2. Impact direction (rear-end vs side vs front)
 *   3. Relative closing speed
 *   4. Brake input (hard braking at impact → likely misjudged)
 *   5. Rejoin flag (just returned from off-track → unsafe rejoin)
 */

const HALF_CAR_LENGTH = 2.5; // half of ~5 m car length

/**
 * @param {object} opts
 * @param {object} opts.playerCar    - physics car for the player
 * @param {object} opts.otherCar     - physics car for the other driver
 * @param {number} opts.fromPlayerNx - collision normal X, pointing FROM player TO other
 * @param {number} opts.fromPlayerNz - collision normal Z, pointing FROM player TO other
 * @param {number} opts.relSpeed     - relative speed at contact (km/h)
 * @param {boolean} [opts.playerRejoining] - player just returned from off-track
 *
 * @returns {{ classification: string, fault: 'player'|'other'|null }}
 *   classification: 'RACING_INCIDENT' | 'AVOIDABLE_CONTACT' | 'CAUSING_COLLISION' | 'SEVERE_CAUSING_COLLISION'
 *   fault: who carries responsibility (null = shared / no action)
 */
export function classifyCollision({ playerCar, otherCar, fromPlayerNx, fromPlayerNz, relSpeed, playerRejoining = false }) {
  // Very slow contact — parking lot, concertina. No action.
  if (relSpeed < 12) return { classification: 'RACING_INCIDENT', fault: null };

  const cos = Math.cos(playerCar.angle);
  const sin = Math.sin(playerCar.angle);

  // Longitudinal component of impact normal in player's frame.
  // +1 → impact is ahead of player (player's front hitting something).
  // −1 → impact is behind player (something hit player from behind).
  const longitudinal = fromPlayerNx * cos + fromPlayerNz * sin;

  // Where is the other car relative to player, projected onto player's heading?
  // Positive → other car is ahead of player.
  const relAhead = (otherCar.position.x - playerCar.position.x) * cos +
                   (otherCar.position.z - playerCar.position.z) * sin;

  // Overlap: other car's centre is within ±1 car-length of player's centre.
  const overlap = Math.abs(relAhead) < HALF_CAR_LENGTH;

  const playerBraking = (playerCar.lastBrake || 0) > 0.4;

  // ── Unsafe rejoin ────────────────────────────────────────────────────────
  if (playerRejoining) {
    const cls = relSpeed > 35 ? 'SEVERE_CAUSING_COLLISION' : 'CAUSING_COLLISION';
    return { classification: cls, fault: 'player' };
  }

  // ── Other car rear-ended player ──────────────────────────────────────────
  // Impact is behind player AND other car was behind player.
  if (longitudinal < -0.5 && relAhead < -HALF_CAR_LENGTH) {
    if (playerBraking) {
      // Player braked hard; other car misjudged — their fault.
      const cls = relSpeed > 35 ? 'CAUSING_COLLISION' : 'AVOIDABLE_CONTACT';
      return { classification: cls, fault: 'other' };
    }
    return { classification: 'RACING_INCIDENT', fault: 'other' };
  }

  // ── Player rear-ended other car ──────────────────────────────────────────
  // Impact is ahead of player AND other car was ahead of player.
  if (longitudinal > 0.5 && relAhead > HALF_CAR_LENGTH) {
    if (relSpeed > 40) return { classification: 'CAUSING_COLLISION', fault: 'player' };
    if (relSpeed > 20) return { classification: 'AVOIDABLE_CONTACT', fault: 'player' };
    return { classification: 'RACING_INCIDENT', fault: null };
  }

  // ── Side-by-side / overlap contact ──────────────────────────────────────
  if (overlap) {
    // Both had track rights — classic racing incident.
    if (relSpeed > 50) return { classification: 'AVOIDABLE_CONTACT', fault: null };
    return { classification: 'RACING_INCIDENT', fault: null };
  }

  // ── Player moved laterally into other car without established overlap ─────
  // This covers: divebombs that missed the apex, closing the door on a car
  // that hadn't yet earned overlap.
  if (relSpeed > 35) return { classification: 'CAUSING_COLLISION', fault: 'player' };
  if (relSpeed > 18) return { classification: 'AVOIDABLE_CONTACT', fault: 'player' };
  return { classification: 'RACING_INCIDENT', fault: null };
}
