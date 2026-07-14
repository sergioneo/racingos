// Ghost domain types + small data-model helpers.
//
// RacingOS is plain JS, so the "types" are JSDoc typedefs (consumed by editors
// and as living documentation) plus a handful of pure helpers for ids and
// storage keys. Everything here is THREE-free and side-effect-free.
//
// A ghost is a recorded lap trajectory replayed as a translucent, non-collidable
// car. The on-disk record is `StoredGhost`: metadata (lap time, compatibility,
// roles) + frames (the sampled trajectory).

/**
 * @typedef {Object} GhostFrame
 * One sampled instant of a recorded lap.
 * @property {number} tMs            elapsed lap time in ms (sim/lap clock, resets at lap start)
 * @property {[number,number,number]} position world position [x,y,z] in metres (y = ground-accurate render height)
 * @property {[number,number,number,number]} quaternion orientation [x,y,z,w] (THREE convention)
 * @property {number} [yaw]          raw heading in radians (car.angle); kept for graphs/debug
 * @property {number} speedKph
 * @property {number} throttle       0..1
 * @property {number} brake          0..1
 * @property {number} steer          applied front-wheel angle in radians
 * @property {number} gear           integer (-1 reverse .. 8)
 * @property {number} [rpm]
 * @property {boolean} [ersDeploy]   true when actively deploying (deployMode beyond RECHARGE/OFF)
 * @property {number} [ersBatteryPct] 0..100
 * @property {string} [aeroMode]     'STANDARD' | 'LOW_DRAG_STRAIGHT'
 * @property {number} [distanceAlongLapM] racing-line metres into the lap (for position-aligned delta)
 * @property {number} [normalizedLapProgress] 0..1 progress into the lap
 */

/**
 * @typedef {Object} GhostCompatibility
 * Everything that, if changed, could make an old ghost an unfair/incorrect
 * reference. Used to mark stale ghosts incompatible when the sim changes.
 * @property {string} trackId
 * @property {string} trackVersion
 * @property {string} [layoutId]
 * @property {string} carId
 * @property {string} carVersion
 * @property {string} physicsVersion
 * @property {string} tireVersion
 * @property {string} surfaceVersion
 * @property {string} rulesetVersion
 * @property {string} weatherPreset
 * @property {string} [assistsHash]
 */

/**
 * @typedef {'personal_best'|'latest_clean'|'latest_invalid'|'history'|'imported'|'debug'} GhostSource
 */

/**
 * @typedef {'personal_best'|'latest_clean'|'latest_invalid'|'history'} GhostRole
 */

/**
 * @typedef {Object} GhostMetadata
 * @property {string} id
 * @property {string} [driverName]  driver code for imported laps (e.g. "ANT")
 * @property {number} [seasonYear]  season year for imported laps (e.g. 2025)
 * @property {GhostSource} source
 * @property {number} createdAtMs
 * @property {number} [sessionStartMs]  play-session start when this lap was recorded
 * @property {number} [sessionLapIndex] 1-based lap index within that play session
 * @property {number} lapTimeMs
 * @property {number[]} [sectorTimesMs]
 * @property {boolean} isClean
 * @property {string} [invalidReason]
 * @property {GhostCompatibility} compatibility
 * @property {string} bucketKey
 * @property {number} frameRateHz
 * @property {number} frameCount
 * @property {number} [trackLengthM]
 * @property {number} [lapStartDistanceM] racing-line distance where the lap began (delta anchor)
 */

/**
 * @typedef {Object} StoredGhost
 * @property {GhostMetadata} metadata
 * @property {'json-v1'|'packed-v1'} encoding
 * @property {GhostFrame[]} frames
 */

/**
 * @typedef {Object} GhostIndexEntry
 * Lightweight per-ghost listing entry (metadata only, no frames) tagged with the
 * roles it currently fills in its bucket.
 * @property {string} ghostId
 * @property {GhostRole[]} roles
 * @property {GhostMetadata} metadata
 */

/** Schema string for stored ghosts (follows the project's "name/vN" convention). */
export const GHOST_SCHEMA = 'racingos-ghost-lap/v1';

/** Frame encoding. Only json-v1 for now; packed-v1 reserved for future quantisation. */
export const GHOST_FRAME_ENCODING = 'json-v1';

/** Default ghost sampling rate (Hz). */
export const DEFAULT_SAMPLE_HZ = 20;

/** Higher-fidelity debug sampling rate (Hz). */
export const DEBUG_SAMPLE_HZ = 60;

/** Valid `metadata.source` values. */
export const GHOST_SOURCES = [
  'personal_best',
  'latest_clean',
  'latest_invalid',
  'history',
  'imported',
  'debug',
];

/** Roles a stored ghost can fill within its bucket (one ghost may hold several). */
export const GHOST_ROLES = ['personal_best', 'latest_clean', 'latest_invalid', 'history'];

/**
 * Stable, unique ghost id. Deterministic when `createdAtMs` and `suffix` are
 * supplied (used by tests); otherwise a random suffix keeps ids unique.
 * @param {{trackId:string, carId:string, lapTimeMs:number, createdAtMs:number, suffix?:string}} p
 * @returns {string}
 */
export function makeGhostId({ trackId, carId, lapTimeMs, createdAtMs, suffix }) {
  const tail = suffix != null ? suffix : Math.random().toString(36).slice(2, 8);
  return `${trackId}:${carId}:${lapTimeMs}:${createdAtMs}:${tail}`;
}

/**
 * Human label for whichever ghost is currently loaded, by provenance. Single
 * source of truth for the leaderboard row and the delta label so they can never
 * disagree about which ghost is being raced.
 *
 *   imported real telemetry -> "ANT 2025" (driver + season)
 *   recorded this session   -> "This Session (lap 4)"
 *   recorded a prior session-> "Your best (12/05)" (local DD/MM of createdAtMs)
 *
 * A ghost counts as "this session" when it was created at or after the live
 * session's start (`ctx.sessionStartMs`). Degrades to a generic label rather
 * than throwing on missing/partial metadata.
 *
 * @param {import('./ghost-types.js').GhostMetadata|null|undefined} meta
 * @param {{sessionStartMs?:number}} [ctx]
 * @returns {string}
 */
export function describeGhost(meta, ctx = {}) {
  if (!meta) return 'Ghost';

  if (meta.source === 'imported') {
    const name = meta.driverName;
    const year = meta.seasonYear;
    if (name && year) return `${name} ${year}`;
    if (name) return `${name}`;
    if (year) return `Imported lap (${year})`;
    return 'Imported lap';
  }

  const created = meta.createdAtMs;
  if (!Number.isFinite(created)) return 'Ghost';

  const sessionStartMs = ctx?.sessionStartMs;
  if (Number.isFinite(sessionStartMs) && created >= sessionStartMs) {
    const lap = meta.sessionLapIndex;
    return Number.isFinite(lap) ? `This Session (lap ${lap})` : 'This Session';
  }

  const d = new Date(created);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `Your best (${dd}/${mm})`;
}

/**
 * Storage bucket key. Deliberately broad — it omits the fine-grained version
 * fields (physics/tire/surface/track version, assists) so that
 * version-incompatible ghosts still group with their track/car/ruleset/weather
 * and remain listable; compatibility filtering happens after load.
 * @param {{trackId:string, layoutId?:string, carId:string, rulesetVersion:string, weatherPreset:string}} c
 * @returns {string}
 */
export function makeBucketKey({ trackId, layoutId, carId, rulesetVersion, weatherPreset }) {
  return `${trackId}|${layoutId || ''}|${carId}|${rulesetVersion}|${weatherPreset}`;
}
