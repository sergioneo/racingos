// Ghost compatibility checks.
//
// A stored ghost is only a fair, correct reference while every version + driving
// condition matches the current session. Incompatible ghosts are still listed
// (so the user can see/clear them) but are never auto-loaded as the active
// reference, and the UI can explain *why* they are incompatible.
//
// THREE-free, side-effect-free.

/**
 * The compatibility fields that must all match, with human-friendly labels.
 * Order controls the order of explanation strings.
 * @type {Array<[keyof import('./ghost-types.js').GhostCompatibility, string]>}
 */
// NOTE: `assistsHash` (tyre compound + TC + ABS + damage mode) is deliberately
// NOT here. Those are the user's per-session setup choices — changing tyres or
// toggling an assist is normal and should not hide or split a recorded ghost. It
// still lives in the stored compatibility snapshot (so the HUD can note "on
// SOFT" when the ghost's tyres differ), it just isn't part of the fair-reference
// gate. Only genuine simulation changes below invalidate an old ghost.
const COMPAT_FIELDS = [
  ['trackId', 'Track'],
  ['trackVersion', 'Track version'],
  ['layoutId', 'Track layout'],
  ['carId', 'Car'],
  ['carVersion', 'Car/systems version'],
  ['physicsVersion', 'Physics'],
  ['tireVersion', 'Tyre model'],
  ['surfaceVersion', 'Surface model'],
  ['rulesetVersion', 'Ruleset'],
  ['weatherPreset', 'Weather'],
];

/** The compatibility keys that gate a ghost being a fair reference. */
export const COMPAT_KEYS = COMPAT_FIELDS.map(([key]) => key);

/**
 * True only when the ghost's compatibility snapshot matches the current one on
 * every important field. Missing/garbage input is treated as incompatible.
 * @param {import('./ghost-types.js').GhostCompatibility|null|undefined} ghostCompat
 * @param {import('./ghost-types.js').GhostCompatibility|null|undefined} currentCompat
 * @returns {boolean}
 */
export function isGhostCompatible(ghostCompat, currentCompat) {
  if (!ghostCompat || !currentCompat) return false;
  for (const [key] of COMPAT_FIELDS) {
    if (String(ghostCompat[key] ?? '') !== String(currentCompat[key] ?? '')) return false;
  }
  return true;
}

/**
 * Human-readable list of the fields that differ between a ghost and the current
 * session (empty when fully compatible). Each entry reads e.g.
 * "Physics changed (physics-2026-000 -> physics-2026-001)".
 * @param {import('./ghost-types.js').GhostCompatibility|null|undefined} ghostCompat
 * @param {import('./ghost-types.js').GhostCompatibility|null|undefined} currentCompat
 * @returns {string[]}
 */
export function explainGhostCompatibilityMismatch(ghostCompat, currentCompat) {
  if (!ghostCompat || !currentCompat) {
    return ['Ghost or session compatibility data is missing'];
  }
  const reasons = [];
  for (const [key, label] of COMPAT_FIELDS) {
    const was = String(ghostCompat[key] ?? '');
    const now = String(currentCompat[key] ?? '');
    if (was !== now) {
      reasons.push(`${label} changed (${was || '?'} -> ${now || '?'})`);
    }
  }
  return reasons;
}

/**
 * A short, user-facing summary of why a ghost is incompatible — just the field
 * labels that changed (no raw version hashes), joined for a HUD line. Empty
 * string when compatible. E.g. "Physics changed" or "Track, Physics changed".
 * @param {import('./ghost-types.js').GhostCompatibility|null|undefined} ghostCompat
 * @param {import('./ghost-types.js').GhostCompatibility|null|undefined} currentCompat
 * @returns {string}
 */
export function summarizeGhostCompatibilityMismatch(ghostCompat, currentCompat) {
  if (!ghostCompat || !currentCompat) return 'unavailable';
  const changed = [];
  for (const [key, label] of COMPAT_FIELDS) {
    if (String(ghostCompat[key] ?? '') !== String(currentCompat[key] ?? '')) {
      changed.push(label);
    }
  }
  return changed.length ? `${changed.join(', ')} changed` : '';
}
