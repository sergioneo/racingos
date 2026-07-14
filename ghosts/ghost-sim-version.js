// Single source of truth for simulation versions, and the builder that snapshots
// the current session into a ghost's `GhostCompatibility`.
//
// Why this exists: a ghost recorded against one version of the physics/tyres/
// ruleset/surface/car is only a *fair, correct* reference while those are
// unchanged. RacingOS has no version constants today, so these are manual:
// BUMP the relevant string whenever you change that subsystem in a way that
// alters lap times or trajectories, and old ghosts will be flagged incompatible
// (listed, but not auto-loaded as the active reference).
//
// THREE-free and side-effect-free.

/**
 * Manually-maintained version stamps. Bump on meaningful changes:
 *  - physicsVersion: handling/grip/aero/integration changes (see physics/, sim-core/)
 *  - tireVersion:    TIRE_COMPOUNDS grip/degradation/temperature model
 *  - rulesetVersion: track-limits/penalty/finish-line/lap-validity rules
 *  - surfaceVersion: surface classification / off-track / kerb behaviour
 *  - carVersion:     car model + 2026 ERS/active-aero systems
 */
export const SIM_VERSIONS = {
  physicsVersion: 'physics-2026-001',
  tireVersion: 'tire-2026-001',
  rulesetVersion: 'rules-2026-001',
  surfaceVersion: 'surface-2026-001',
  carVersion: 'gfc26-001',
};

/** There is a single car model; livery/team is cosmetic and not a compat factor. */
export const CAR_ID = 'gfc26';

/**
 * Resolve a track's version string.
 * Prefers an explicit `properties.version` (authored in circuit GeoJSON). Falls
 * back to a cheap geometry proxy (rounded racing length) so a substantive layout
 * edit changes the version without any expensive hashing. Returns 'unknown' for
 * a missing/empty track rather than throwing.
 * @param {{properties?:{version?:string|number}, length?:number}|null|undefined} track
 * @returns {string}
 */
export function resolveTrackVersion(track) {
  if (!track) return 'unknown';
  const explicit = track.properties && track.properties.version;
  if (explicit != null && explicit !== '') return String(explicit);
  if (Number.isFinite(track.length)) return `len:${Math.round(track.length)}`;
  return 'unknown';
}

/**
 * Deterministic, order-independent hash of the driving assists/setup that affect
 * pace. Same inputs -> same string; any change -> different string.
 * @param {{tcEnabled?:boolean, absEnabled?:boolean, damageMode?:string, tireCompound?:string}} a
 * @returns {string}
 */
export function computeAssistsHash(a = {}) {
  const tc = a.tcEnabled ? 1 : 0;
  const abs = a.absEnabled ? 1 : 0;
  const dmg = String(a.damageMode || 'some');
  const tire = String(a.tireCompound || 'MEDIUM').toUpperCase();
  return `tc${tc}-abs${abs}-dmg${dmg}-tire${tire}`;
}

/**
 * Extract the tyre compound from an assists hash (e.g. "…-tireSOFT" -> "SOFT"),
 * or null if absent. Lets the HUD note when a ghost's tyres differ from the
 * current session's.
 * @param {string|null|undefined} hash
 * @returns {string|null}
 */
export function tireCompoundFromAssistsHash(hash) {
  const m = /(?:^|-)tire([A-Za-z0-9_]+)/.exec(String(hash ?? ''));
  return m ? m[1].toUpperCase() : null;
}

/**
 * Build the full `GhostCompatibility` snapshot for the current session.
 * Accepts a plain context (no Game dependency) so it is unit-testable; the
 * GhostManager supplies this from the live Game.
 * @param {{
 *   trackId:string, track?:object, trackVersion?:string, layoutId?:string,
 *   weatherPreset:string, tcEnabled?:boolean, absEnabled?:boolean,
 *   damageMode?:string, tireCompound?:string
 * }} ctx
 * @returns {import('./ghost-types.js').GhostCompatibility}
 */
export function getCurrentGhostCompatibility(ctx) {
  const trackVersion = ctx.trackVersion != null ? ctx.trackVersion : resolveTrackVersion(ctx.track);
  return {
    trackId: ctx.trackId,
    trackVersion,
    layoutId: ctx.layoutId || '',
    carId: CAR_ID,
    carVersion: SIM_VERSIONS.carVersion,
    physicsVersion: SIM_VERSIONS.physicsVersion,
    tireVersion: SIM_VERSIONS.tireVersion,
    surfaceVersion: SIM_VERSIONS.surfaceVersion,
    rulesetVersion: SIM_VERSIONS.rulesetVersion,
    weatherPreset: ctx.weatherPreset,
    assistsHash: computeAssistsHash({
      tcEnabled: ctx.tcEnabled,
      absEnabled: ctx.absEnabled,
      damageMode: ctx.damageMode,
      tireCompound: ctx.tireCompound,
    }),
  };
}
