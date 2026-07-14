// GhostPlayback — turns a StoredGhost into a render-ready sample for a given
// lap-elapsed time, and answers "what time was the ghost here?" for the delta.
//
// Time-indexed playback: the ghost is placed where it was at the same elapsed
// lap time, so when the player is further along the track at the same elapsed
// time, the player is ahead. Position lerps, orientation slerps, continuous
// telemetry lerps, and discrete values (gear, ERS deploy, aero mode) hold the
// previous frame. Pure (THREE/DOM-free).

import { lerp, lerpAngle, lerpVec3, catmullRomVec3, slerpQuat } from './ghost-math.js';
import { buildReferenceSamples, lookupReferenceTime, toLapDistance } from '../game/lap-delta.js';

/**
 * @typedef {Object} GhostPlaybackSample
 * @property {[number,number,number]} position
 * @property {[number,number,number,number]} quaternion
 * @property {number} yaw
 * @property {number} speedKph
 * @property {number} throttle
 * @property {number} brake
 * @property {number} steer
 * @property {number} gear
 * @property {number} rpm
 * @property {boolean} ersDeploy
 * @property {number} ersBatteryPct
 * @property {string} aeroMode
 * @property {number} tMs           clamped query time
 * @property {number} alpha         interpolation fraction between the two frames
 * @property {boolean} finished     true once past the last frame
 */

export class GhostPlayback {
  constructor() {
    this._ghost = null;
    this._frames = null;
    this._refSamples = null; // {distance(into-lap), t(ms)} for distance->time delta
    this._anchorDistance = null;
    this._totalLength = null;
  }

  /**
   * Load a StoredGhost for playback.
   * @param {import('./ghost-types.js').StoredGhost|null} ghost
   */
  loadGhost(ghost) {
    if (!ghost || !Array.isArray(ghost.frames) || ghost.frames.length === 0) {
      this.unloadGhost();
      return;
    }
    this._ghost = ghost;
    this._frames = ghost.frames;
    this._totalLength = ghost.metadata?.trackLengthM ?? null;

    // Build a monotonic distance->time reference (ms) for the live delta, reusing
    // the lap-delta wrap-unwrapping logic so authored tracks (finish line not at
    // distance 0) work correctly.
    const haveDistances = this._frames.every((f) => Number.isFinite(f.distanceAlongLapM));
    if (haveDistances) {
      this._anchorDistance = this._frames[0].distanceAlongLapM;
      this._refSamples = buildReferenceSamples(
        this._frames.map((f) => ({ distance: f.distanceAlongLapM, t: f.tMs })),
        this._totalLength,
      );
    } else {
      this._anchorDistance = null;
      this._refSamples = null;
    }
  }

  unloadGhost() {
    this._ghost = null;
    this._frames = null;
    this._refSamples = null;
    this._anchorDistance = null;
    this._totalLength = null;
  }

  /** @returns {boolean} */
  hasGhost() {
    return !!this._frames && this._frames.length > 0;
  }

  /** @returns {number} duration of the recorded lap in ms (last frame tMs). */
  getDurationMs() {
    if (!this.hasGhost()) return 0;
    return this._frames[this._frames.length - 1].tMs;
  }

  /** @returns {import('./ghost-types.js').StoredGhost|null} */
  getGhost() {
    return this._ghost;
  }

  /**
   * Sample the ghost at lap-elapsed time `tMs`. Clamped to the recorded range:
   * before the first frame it stages at the start; after the last it holds the
   * finish (with `finished:true`). Returns null when no ghost is loaded.
   * @param {number} tMs
   * @returns {GhostPlaybackSample|null}
   */
  sample(tMs) {
    if (!this.hasGhost() || !Number.isFinite(tMs)) return null;
    const frames = this._frames;
    const last = frames.length - 1;

    if (tMs <= frames[0].tMs) return this._frameToSample(frames[0], frames[0].tMs, 0, false);
    if (tMs >= frames[last].tMs) return this._frameToSample(frames[last], frames[last].tMs, 1, true);

    // Binary search for the last frame with tMs <= query.
    let lo = 0;
    let hi = last;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (frames[mid].tMs <= tMs) lo = mid;
      else hi = mid - 1;
    }
    const a = frames[lo];
    const b = frames[Math.min(lo + 1, last)];
    const span = b.tMs - a.tMs;
    const frac = span > 0 ? (tMs - a.tMs) / span : 0;

    // Catmull-Rom through the surrounding samples for a smooth (kink-free) path
    // when neighbours exist; linear fallback at the very ends.
    const position = lo > 0 && lo + 1 < last
      ? catmullRomVec3(frames[lo - 1].position, a.position, b.position, frames[lo + 2].position, frac)
      : lerpVec3(a.position, b.position, frac);

    return {
      position,
      quaternion: slerpQuat(a.quaternion, b.quaternion, frac),
      yaw: a.yaw != null && b.yaw != null ? lerpAngle(a.yaw, b.yaw, frac) : (a.yaw ?? 0),
      speedKph: lerp(a.speedKph ?? 0, b.speedKph ?? 0, frac),
      throttle: lerp(a.throttle ?? 0, b.throttle ?? 0, frac),
      brake: lerp(a.brake ?? 0, b.brake ?? 0, frac),
      steer: lerp(a.steer ?? 0, b.steer ?? 0, frac),
      // Discrete values hold the previous (earlier) frame.
      gear: a.gear,
      rpm: lerp(a.rpm ?? 0, b.rpm ?? 0, frac),
      ersDeploy: !!a.ersDeploy,
      ersBatteryPct: lerp(a.ersBatteryPct ?? 0, b.ersBatteryPct ?? 0, frac),
      aeroMode: a.aeroMode,
      tMs,
      alpha: frac,
      finished: false,
    };
  }

  _frameToSample(f, tMs, alpha, finished) {
    return {
      position: [f.position[0], f.position[1], f.position[2]],
      quaternion: [f.quaternion[0], f.quaternion[1], f.quaternion[2], f.quaternion[3]],
      yaw: f.yaw ?? 0,
      speedKph: f.speedKph ?? 0,
      throttle: f.throttle ?? 0,
      brake: f.brake ?? 0,
      steer: f.steer ?? 0,
      gear: f.gear,
      rpm: f.rpm ?? 0,
      ersDeploy: !!f.ersDeploy,
      ersBatteryPct: f.ersBatteryPct ?? 0,
      aeroMode: f.aeroMode,
      tMs,
      alpha,
      finished,
    };
  }

  /**
   * The ghost lap's elapsed time (ms) at a given absolute racing-line distance,
   * for computing the live delta vs the player. Returns null when there is no
   * distance data or the distance is outside the recorded range.
   * @param {number} absoluteDistanceM
   * @returns {number|null}
   */
  getReferenceTimeMsAtDistance(absoluteDistanceM) {
    if (!this._refSamples || this._anchorDistance == null) return null;
    if (!Number.isFinite(absoluteDistanceM)) return null;
    const into = toLapDistance(absoluteDistanceM, this._anchorDistance, this._totalLength);
    return lookupReferenceTime(this._refSamples, into);
  }
}
