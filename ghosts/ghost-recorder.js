// GhostRecorder — fixed-rate sampling of an in-progress lap.
//
// Pure (THREE/DOM-free) so it is unit-testable in plain Node and reusable from
// both the browser and a deterministic harness. The caller drives it:
//   startLap()  when a timed lap begins
//   update(tMs, frame)  every render frame with the lap clock + a built frame
//   markInvalid(reason) when the lap is invalidated (recording continues)
//   finishLap() / cancel() at lap end / reset
// It never touches physics — it only stores copies of the frames it is given.

import {
  DEFAULT_SAMPLE_HZ,
  GHOST_FRAME_ENCODING,
  makeGhostId,
  makeBucketKey,
} from './ghost-types.js';

export class GhostRecorder {
  /** @param {{sampleHz?:number}} [opts] */
  constructor({ sampleHz = DEFAULT_SAMPLE_HZ, maxFrames = 24000 } = {}) {
    this.sampleHz = sampleHz > 0 ? sampleHz : DEFAULT_SAMPLE_HZ;
    this.sampleIntervalMs = 1000 / this.sampleHz;
    // Safety cap so a lap that starts but never completes (car parked/stuck) can't
    // grow the buffer without bound. 24000 frames ≈ 20 min at 20 Hz.
    this.maxFrames = maxFrames;
    this._reset();
  }

  _reset() {
    this.recording = false;
    this.frames = [];
    this.compatibility = null;
    this.trackLengthM = null;
    this.lapStartDistanceM = null;
    this.invalid = false;
    this.invalidReason = null;
    this._lastSampleMs = -Infinity;
  }

  /**
   * Begin recording a fresh lap, discarding any in-progress recording.
   * @param {{compatibility:import('./ghost-types.js').GhostCompatibility,
   *          trackLengthM?:number, lapStartDistanceM?:number}} p
   */
  startLap({ compatibility, trackLengthM = null, lapStartDistanceM = null }) {
    this._reset();
    this.recording = true;
    this.compatibility = compatibility || null;
    this.trackLengthM = trackLengthM;
    this.lapStartDistanceM = lapStartDistanceM;
  }

  /**
   * Offer a frame at lap-elapsed time `tMs`. Stored only when at least one
   * sample interval has passed since the last stored frame (or it is the first
   * frame). A large dt jump adds a single sample, never a backfilled flood.
   * @param {number} tMs lap-elapsed time in ms
   * @param {import('./ghost-types.js').GhostFrame} frame
   * @param {boolean} [force] store regardless of cadence (e.g. final frame)
   */
  update(tMs, frame, force = false) {
    if (!this.recording || !frame || !Number.isFinite(tMs)) return;
    if (this.frames.length >= this.maxFrames) return; // safety cap on a never-completing lap
    if (!force && this.frames.length > 0 && tMs - this._lastSampleMs < this.sampleIntervalMs) return;

    const stored = { ...frame, tMs };
    this.frames.push(stored);
    this._lastSampleMs = tMs;

    if (this.lapStartDistanceM == null && Number.isFinite(frame.distanceAlongLapM)) {
      this.lapStartDistanceM = frame.distanceAlongLapM;
    }
  }

  /**
   * Flag the lap invalid (e.g. track limits). Recording deliberately continues
   * so a "latest invalid/debug" ghost can still be produced.
   * @param {string} reason
   */
  markInvalid(reason) {
    if (!this.recording) return;
    if (!this.invalid) {
      this.invalid = true;
      this.invalidReason = reason || 'invalid';
    }
  }

  /**
   * Finalise into a StoredGhost, or null if there is no usable lap (not
   * recording, or fewer than 2 frames). Resets the recorder afterwards.
   * @param {{lapTimeMs:number, sectorTimesMs?:number[], isClean?:boolean,
   *          driverName?:string, createdAtMs:number, idSuffix?:string,
   *          sessionStartMs?:number, sessionLapIndex?:number}} p
   * @returns {import('./ghost-types.js').StoredGhost|null}
   */
  finishLap({ lapTimeMs, sectorTimesMs, isClean, driverName, createdAtMs, idSuffix, sessionStartMs, sessionLapIndex }) {
    if (!this.recording || this.frames.length < 2 || !Number.isFinite(lapTimeMs)) {
      this._reset();
      return null;
    }

    const clean = isClean != null ? !!isClean : !this.invalid;
    const compat = this.compatibility || {};
    const bucketKey = makeBucketKey({
      trackId: compat.trackId,
      layoutId: compat.layoutId,
      carId: compat.carId,
      rulesetVersion: compat.rulesetVersion,
      weatherPreset: compat.weatherPreset,
    });
    const id = makeGhostId({
      trackId: compat.trackId,
      carId: compat.carId,
      lapTimeMs,
      createdAtMs,
      suffix: idSuffix,
    });

    /** @type {import('./ghost-types.js').StoredGhost} */
    const stored = {
      metadata: {
        id,
        driverName: driverName || undefined,
        source: clean ? 'latest_clean' : 'latest_invalid',
        createdAtMs,
        sessionStartMs: Number.isFinite(sessionStartMs) ? sessionStartMs : undefined,
        sessionLapIndex: Number.isFinite(sessionLapIndex) ? sessionLapIndex : undefined,
        lapTimeMs,
        sectorTimesMs: sectorTimesMs || undefined,
        isClean: clean,
        invalidReason: clean ? undefined : this.invalidReason || 'invalid',
        compatibility: compat,
        bucketKey,
        frameRateHz: this.sampleHz,
        frameCount: this.frames.length,
        trackLengthM: this.trackLengthM ?? undefined,
        lapStartDistanceM: this.lapStartDistanceM ?? undefined,
      },
      encoding: GHOST_FRAME_ENCODING,
      frames: this.frames,
    };

    this._reset();
    return stored;
  }

  /** Abort the in-progress recording without producing a ghost. */
  cancel() {
    this._reset();
  }

  /** @returns {number} frames captured so far this lap. */
  getCurrentFrameCount() {
    return this.frames.length;
  }

  /**
   * A snapshot of the in-progress recording for live preview, or null.
   * @returns {import('./ghost-types.js').StoredGhost|null}
   */
  getPreviewGhost() {
    if (!this.recording || this.frames.length === 0) return null;
    return {
      metadata: {
        id: 'preview',
        source: 'debug',
        createdAtMs: 0,
        lapTimeMs: 0,
        isClean: !this.invalid,
        invalidReason: this.invalid ? this.invalidReason : undefined,
        compatibility: this.compatibility || {},
        bucketKey: '',
        frameRateHz: this.sampleHz,
        frameCount: this.frames.length,
        trackLengthM: this.trackLengthM ?? undefined,
        lapStartDistanceM: this.lapStartDistanceM ?? undefined,
      },
      encoding: GHOST_FRAME_ENCODING,
      frames: this.frames,
    };
  }

  /** @returns {boolean} */
  isRecording() {
    return this.recording;
  }
}
