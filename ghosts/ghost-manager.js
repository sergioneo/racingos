// GhostManager — the high-level coordinator that wires the ghost subsystem into
// the Game. It owns the recorder, playback, storage and the visual, and exposes
// a small surface the game loop / UI call into.
//
// Strict isolation contract: the manager only READS the player car/track state
// and only WRITES to its own translucent visual + HUD readouts. It never adds
// anything to this.aiCars / collision lists / AI awareness, so ghosts cannot
// affect physics, AI, collisions, timing, or race results.
//
// Lifecycle (driven by the Game):
//   init()             once, after the scene + car + racingLine exist
//   onLapStarted()     when a timed lap begins (from startPlayerLapTrace)
//   recordFrame()      every render frame in the sim region (loop.js:314)
//   markInvalid()      when the lap is invalidated
//   onLapCompleted()   at lap completion (from completePlayerLapTrace)
//   updatePlayback()   every render frame in the visual region (after the car transform)
//   onSessionReset()   on reset/restart
//   dispose()          on teardown

import { DEFAULT_SAMPLE_HZ, describeGhost } from './ghost-types.js';
import { makeBucketKey } from './ghost-types.js';
import { parseFastF1Telemetry, buildImportedGhostFromParsed } from './fastf1-import.js';
import { GhostRecorder } from './ghost-recorder.js';
import { GhostPlayback } from './ghost-playback.js';
import { GhostStorage } from './ghost-storage.js';
import { getCurrentGhostCompatibility, tireCompoundFromAssistsHash } from './ghost-sim-version.js';
import {
  isGhostCompatible,
  explainGhostCompatibilityMismatch,
  summarizeGhostCompatibilityMismatch,
} from './ghost-compatibility.js';
import {
  createGhostCarVisual,
  applyGhostSampleToGroup,
  disposeGhostVisual,
  terrainPitchFromTrack,
  ghostQuaternion,
} from './ghost-visual.js';
import { ghostsEnabled } from './config.js';

const SELECTABLE_SOURCES = ['personal_best', 'latest_clean', 'latest_invalid'];

function nowMs() {
  return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
}

export class GhostManager {
  /** @param {import('../game.js').Game} game */
  constructor(game) {
    this.game = game;
    // Effective enable = dev feature flag AND the user's saved on/off preference
    // (toggled from the pause menu, persisted across sessions).
    this.enabled = ghostsEnabled() && this._loadEnabledPref();
    this._initialized = false;

    // Playback is off by default in full multi-car race mode (the positions board
    // is the reference there); on in practice/qualifying. Recording runs in all
    // non-spectator modes since it is cheap and mode-agnostic.
    this.recordEnabled = true;
    this.playbackEnabled = game?.gameMode !== 'race';
    this.ghostVisible = true;

    this.recorder = new GhostRecorder({ sampleHz: DEFAULT_SAMPLE_HZ });
    this.playback = new GhostPlayback();
    this.storage = new GhostStorage();
    this.visual = null;

    // Play-session provenance: stamped once at construction (page load) and used
    // to label a loaded ghost "This Session (lap X)" vs "Your best (DD/MM)".
    // Wall-clock based to compare against ghost.createdAtMs (also Date.now()).
    this._sessionStartMs = Date.now();
    this._sessionLapCount = 0;

    this.activeSource = 'personal_best';
    // Imported FastF1 ghosts are session-scoped (held in memory, not run through
    // PB retention so they can never claim personal_best). _activeImportId marks
    // the currently-raced import; null means a recorded role is active.
    this._importedGhosts = [];
    this._activeImportId = null;
    this._currentCompat = null;
    this._deltaMs = null;
    this._lastSaveResult = null;
    this._incompatibleReasons = null;

    /** Optional hook for a future uploader: onGhostSaved(storedGhost, plan). */
    this.onGhostSaved = null;
  }

  /** Construct compatibility snapshot from the live game/session. */
  _computeCompat() {
    const g = this.game;
    return getCurrentGhostCompatibility({
      trackId: g.selectedTrack?.id || g.track?.id || 'unknown',
      track: g.track,
      layoutId: g.selectedTrack?.layoutId || '',
      weatherPreset: g.carSetup?.weather || 'unknown',
      tcEnabled: g.carSetup?.tcEnabled,
      absEnabled: g.carSetup?.absEnabled,
      damageMode: g.carSetup?.damageMode,
      tireCompound: g.carSetup?.tireCompound,
    });
  }

  /**
   * The lap clock base (ms): the game's lapStartTime, which the game shifts on
   * pause via applyPauseDelta so `now - base` stays correct across pauses. Uses a
   * finite check (not `||`) because lapStartTime can legitimately be 0.
   */
  _lapClockBaseMs() {
    const t = this.game?.lapStartTime;
    return Number.isFinite(t) ? t : nowMs();
  }

  _ensureVisual() {
    if (this.visual || !this.game?.carVisualTemplate || !this.game?.scene) return;
    this.visual = createGhostCarVisual(this.game.carVisualTemplate);
    if (this.visual) this.game.scene.add(this.visual);
  }

  _loadEnabledPref() {
    try {
      return localStorage.getItem('racingos_ghost_enabled') !== '0';
    } catch {
      return true;
    }
  }

  _saveEnabledPref(on) {
    try {
      localStorage.setItem('racingos_ghost_enabled', on ? '1' : '0');
    } catch {
      /* storage unavailable — preference just won't persist */
    }
  }

  /** Initialise storage, build the visual, and load the active reference ghost. */
  async init() {
    if (!this.enabled) return;
    try {
      await this.storage.init();
      this._currentCompat = this._computeCompat();
      this._ensureVisual();
      await this.loadGhostBySource(this.activeSource);
      this._initialized = true;
    } catch (err) {
      console.warn('[ghosts] init failed:', err?.message || err);
    }
  }

  // --- Recording -----------------------------------------------------------

  onLapStarted() {
    if (!this.enabled || !this.recordEnabled || this.game?.spectatorMode) return;
    this._currentCompat = this._computeCompat();
    this.recorder.startLap({
      compatibility: this._currentCompat,
      trackLengthM: this.game?.racingLine?.totalLength || this.game?.track?.length || null,
    });
  }

  recordFrame() {
    if (!this.enabled || !this.recordEnabled || !this.recorder.isRecording()) return;
    const g = this.game;
    if (!g || g.spectatorMode || g.lapState !== 'racing' || !g.playerHasStartedLap || !g.car) return;
    const tMs = nowMs() - this._lapClockBaseMs();
    const frame = this._buildFrame();
    if (frame) this.recorder.update(tMs, frame);
  }

  markInvalid(reason = 'invalid') {
    if (this.recorder.isRecording()) this.recorder.markInvalid(reason);
  }

  async onLapCompleted({ lapTimeMs, sectorTimesMs } = {}) {
    if (!this.enabled || !this.recordEnabled || !this.recorder.isRecording()) return;

    // Fold the game's own off-track accounting + DNF/wreck into validity.
    if (!this._deriveClean()) this.recorder.markInvalid('off_track');

    this._sessionLapCount += 1;
    const stored = this.recorder.finishLap({
      lapTimeMs,
      sectorTimesMs,
      driverName: this.game?.playerName || undefined,
      createdAtMs: Date.now(),
      sessionStartMs: this._sessionStartMs,
      sessionLapIndex: this._sessionLapCount,
    });
    if (!stored) return;

    try {
      const plan = await this.storage.persistCompletedLap(stored);
      this._lastSaveResult = {
        ok: true,
        saved: plan.saveNewGhost,
        id: stored.metadata.id,
        isClean: stored.metadata.isClean,
        persistent: this.storage.isAvailable(),
      };
      if (typeof this.onGhostSaved === 'function') {
        try { this.onGhostSaved(stored, plan); } catch { /* listener errors must not break the lap */ }
      }
      // Refresh the active reference so the next lap races the updated ghost.
      // If an import is active it stays active (recorded laps never clobber it).
      await this._reloadActive();
    } catch (err) {
      this._lastSaveResult = { ok: false, error: err?.message || String(err) };
      console.warn('[ghosts] persist failed:', err?.message || err);
    }
  }

  /** True if the just-completed lap should count as clean. */
  _deriveClean() {
    const g = this.game;
    if (g?.car?.dnf || g?.car?.isWrecked || g?.car?.isDestroyed) return false;
    const v = g?.playerLapTrace?.validity;
    if (!v) return true;
    // "Clean" = never had all four wheels off the track during the lap.
    return (v.allWheelsOutSamples || 0) === 0;
  }

  /** Build a ghost frame from the authoritative player car + track. */
  _buildFrame() {
    const g = this.game;
    const car = g.car;
    const track = g.track;
    const x = car.position.x;
    const z = car.position.z;
    const yaw = car.angle;

    const elev = track?.getElevationAt ? track.getElevationAt(x, z) : null;
    const groundY = Number.isFinite(elev?.y) ? elev.y : (car.position.y || 0);
    const y = groundY + (g.carGroundOffset || 0.35);
    const pitch = terrainPitchFromTrack(track, x, z, yaw);

    let dist;
    const total = g.racingLine?.totalLength || null;
    if (g.racingLine && g.findNearestWaypoint) {
      const wp = g.findNearestWaypoint(x, z, g.racingLine, g.playerWaypoint || 0);
      dist = g.getRaceLapDistance ? g.getRaceLapDistance(wp) : undefined;
    }

    return {
      position: [x, y, z],
      quaternion: ghostQuaternion(yaw, pitch),
      yaw,
      speedKph: car.getSpeedKmh ? car.getSpeedKmh() : 0,
      throttle: car.lastThrottle || 0,
      brake: car.lastBrake || 0,
      steer: car.steerAngle || 0,
      gear: car.gear,
      rpm: Math.round(car.rpm || 0),
      ersDeploy: !!(car.overtakeActive || car.boostActive),
      ersBatteryPct: car.getBatteryPercent ? car.getBatteryPercent() : null,
      aeroMode: car.aeroMode,
      distanceAlongLapM: Number.isFinite(dist) ? dist : undefined,
      normalizedLapProgress: Number.isFinite(dist) && total ? dist / total : undefined,
    };
  }

  // --- Playback ------------------------------------------------------------

  updatePlayback() {
    if (!this.enabled || !this.playbackEnabled) return;
    this._ensureVisual();
    if (!this.visual) return;

    const g = this.game;
    const racing = g && g.lapState === 'racing' && g.playerHasStartedLap && !g.spectatorMode;
    if (!this.playback.hasGhost() || !this.ghostVisible || !racing) {
      this.visual.visible = false;
      this._deltaMs = null;
      return;
    }

    const tMs = nowMs() - this._lapClockBaseMs();
    const sample = this.playback.sample(tMs);
    if (!sample) {
      this.visual.visible = false;
      return;
    }
    applyGhostSampleToGroup(this.visual, sample);
    this.visual.visible = true;
    this._updateDelta(tMs);
  }

  _updateDelta(playerElapsedMs) {
    const g = this.game;
    if (!g.racingLine || !g.findNearestWaypoint || !g.getRaceLapDistance) {
      this._deltaMs = null;
      return;
    }
    const wp = g.findNearestWaypoint(g.car.position.x, g.car.position.z, g.racingLine, g.playerWaypoint || 0);
    const dist = g.getRaceLapDistance(wp);
    const ghostT = this.playback.getReferenceTimeMsAtDistance(dist);
    this._deltaMs = ghostT == null ? null : playerElapsedMs - ghostT;
  }

  // --- Active-ghost selection ---------------------------------------------

  /**
   * Load the ghost holding `source` (personal_best / latest_clean / latest_invalid)
   * for the current session, if compatible. Records why if an incompatible ghost
   * exists so the UI can explain it.
   * @param {string} source
   */
  async loadGhostBySource(source) {
    if (!this.enabled) return;
    this._activeImportId = null; // switching to a recorded role deactivates imports
    this.activeSource = SELECTABLE_SOURCES.includes(source) ? source : 'personal_best';
    this._currentCompat = this._computeCompat();
    this._incompatibleReasons = null;
    this._incompatibleSummary = null;
    try {
      const ghost = await this.storage.getGhostByRole(this._currentCompat, this.activeSource);
      if (ghost) {
        this.playback.loadGhost(ghost);
      } else {
        this.playback.unloadGhost();
        // Is there a same-role ghost that is merely incompatible? Explain it.
        const entries = await this.storage.listGhostsForBucket(makeBucketKey(this._currentCompat));
        const entry = entries.find((e) => e.roles.includes(this.activeSource));
        if (entry && !isGhostCompatible(entry.metadata.compatibility, this._currentCompat)) {
          this._incompatibleReasons = explainGhostCompatibilityMismatch(entry.metadata.compatibility, this._currentCompat);
          this._incompatibleSummary = summarizeGhostCompatibilityMismatch(entry.metadata.compatibility, this._currentCompat);
        }
      }
    } catch (err) {
      console.warn('[ghosts] load failed:', err?.message || err);
      this.playback.unloadGhost();
    }
  }

  /** Re-apply whatever reference is currently active (import or recorded role). */
  async _reloadActive() {
    if (this._activeImportId) {
      const g = this._importedGhosts.find((x) => x.metadata.id === this._activeImportId);
      if (g) { this.playback.loadGhost(g); return; }
      this._activeImportId = null; // vanished — fall back to the recorded role
    }
    await this.loadGhostBySource(this.activeSource);
  }

  /**
   * The ordered list of references the user can cycle through: any imported laps
   * for this session first, then the recorded roles.
   * @returns {Array<{kind:'import'|'role', id?:string, source?:string}>}
   */
  _referenceCycle() {
    const imports = this._importedGhosts.map((g) => ({ kind: 'import', id: g.metadata.id }));
    const roles = SELECTABLE_SOURCES.map((source) => ({ kind: 'role', source }));
    return [...imports, ...roles];
  }

  /** Cycle the active ghost reference (Shift+G): imports, then recorded roles. */
  async cycleSource() {
    const cycle = this._referenceCycle();
    if (cycle.length === 0) return null;
    // Find where we are now.
    let idx = this._activeImportId
      ? cycle.findIndex((r) => r.kind === 'import' && r.id === this._activeImportId)
      : cycle.findIndex((r) => r.kind === 'role' && r.source === this.activeSource);
    if (idx < 0) idx = 0;
    const next = cycle[(idx + 1) % cycle.length];
    if (next.kind === 'import') {
      this.selectImport(next.id);
      return 'imported';
    }
    await this.loadGhostBySource(next.source);
    return next.source;
  }

  /** Make an already-imported ghost the active reference. */
  selectImport(id) {
    const g = this._importedGhosts.find((x) => x.metadata.id === id);
    if (!g) return false;
    this._activeImportId = id;
    this.playback.loadGhost(g);
    this._incompatibleReasons = null;
    return true;
  }

  /**
   * Import a FastF1 telemetry lap (already parsed JSON) and make it the active
   * ghost. Throws an Error with a user-facing message on any problem so the UI
   * can surface it as a toast.
   * @param {any} json parsed contents of an uploaded FastF1 file
   * @returns {Promise<{ok:true, id:string, label:string}>}
   */
  async importGhostFromJson(json) {
    if (!this.enabled) await this.setEnabled(true);
    const g = this.game;
    const parsed = parseFastF1Telemetry(json); // throws with a friendly message

    const currentTrackId = g?.selectedTrack?.id || g?.track?.id || null;
    if (!parsed.trackId) {
      throw new Error('Unrecognised circuit in this telemetry file.');
    }
    if (currentTrackId && parsed.trackId !== currentTrackId) {
      throw new Error(`This lap is from the ${parsed.eventName}. Load that circuit to race it.`);
    }
    if (!g?.racingLine?.waypoints?.length) {
      throw new Error('Track not ready for import yet — try again once on track.');
    }

    const groundOffset = g.carGroundOffset || 0.35;
    const stored = buildImportedGhostFromParsed(parsed, {
      loop: g.racingLine.waypoints.map((w) => ({ x: w.x, z: w.z })),
      totalLength: g.racingLine.totalLength || g.track?.length || null,
      getElevationY: (x, z) => {
        const e = g.track?.getElevationAt ? g.track.getElevationAt(x, z) : null;
        const gy = Number.isFinite(e?.y) ? e.y : 0;
        return gy + groundOffset;
      },
      makeQuaternion: (x, z, yaw) => ghostQuaternion(yaw, terrainPitchFromTrack(g.track, x, z, yaw)),
      distanceAlongLap: (x, z) => {
        const wp = g.findNearestWaypoint(x, z, g.racingLine, 0);
        return g.getRaceLapDistance ? g.getRaceLapDistance(wp) : 0;
      },
      compatibility: this._computeCompat(),
      createdAtMs: Date.now(),
    });

    // Replace any prior import of the same lap; keep it in memory for the session.
    this._importedGhosts = this._importedGhosts.filter((x) => x.metadata.id !== stored.metadata.id);
    this._importedGhosts.push(stored);
    this.selectImport(stored.metadata.id);

    return { ok: true, id: stored.metadata.id, label: describeGhost(stored.metadata, { sessionStartMs: this._sessionStartMs }) };
  }

  /** Toggle ghost visibility (G). */
  toggleVisible() {
    this.ghostVisible = !this.ghostVisible;
    if (this.visual && !this.ghostVisible) this.visual.visible = false;
    return this.ghostVisible;
  }

  /**
   * Turn the whole ghost subsystem on/off (pause-menu toggle). Persists the
   * choice; lazily initialises (storage + visual + load) the first time it is
   * switched on, and hides/stops everything when switched off.
   * @param {boolean} on
   */
  async setEnabled(on) {
    on = !!on;
    this._saveEnabledPref(on);
    if (on) {
      this.enabled = true;
      if (!this._initialized) await this.init();
    } else {
      this.enabled = false;
      this.recorder.cancel();
      if (this.visual) this.visual.visible = false;
    }
  }
  setRecordEnabled(on) { this.recordEnabled = !!on; if (!on) this.recorder.cancel(); }
  setPlaybackEnabled(on) { this.playbackEnabled = !!on; if (!on && this.visual) this.visual.visible = false; }

  async listAvailableGhosts() {
    const trackId = this.game?.selectedTrack?.id || this.game?.track?.id;
    if (!trackId) return [];
    return this.storage.listGhostsForTrack({ trackId });
  }

  /** Clear all ghosts for the current track and drop the active reference. */
  async clearCurrentTrack() {
    const trackId = this.game?.selectedTrack?.id || this.game?.track?.id;
    if (!trackId) return;
    await this.storage.clearTrack(trackId);
    this.playback.unloadGhost();
    if (this.visual) this.visual.visible = false;
  }

  // --- Reset / teardown ----------------------------------------------------

  onSessionReset() {
    this.recorder.cancel();
    this._deltaMs = null;
    if (this.visual) this.visual.visible = false;
  }

  /** @returns {number|null} live delta to the active ghost in ms (player - ghost). */
  getDeltaMs() {
    return this._deltaMs;
  }

  /**
   * Label + live delta for whichever ghost is currently loaded, for the HUD row.
   * Returns null when the subsystem is off or nothing is loaded and there's no
   * incompatible ghost to explain.
   * @returns {{text:string|null, deltaMs:number|null, conditionNote:string|null, incompatibleReason:string|null}|null}
   */
  getActiveGhostLabel() {
    if (!this.enabled) return null;
    const ghost = this.playback.getGhost?.();
    if (ghost) {
      // Note the ghost's tyres when they differ from the current session's, so
      // a cross-compound comparison is clearly flagged (not treated as unfair).
      const ghostTire = tireCompoundFromAssistsHash(ghost.metadata?.compatibility?.assistsHash);
      const curTire = this.game?.carSetup?.tireCompound
        ? String(this.game.carSetup.tireCompound).toUpperCase()
        : tireCompoundFromAssistsHash(this._currentCompat?.assistsHash);
      const conditionNote = ghostTire && curTire && ghostTire !== curTire ? ghostTire : null;
      return {
        text: describeGhost(ghost.metadata, { sessionStartMs: this._sessionStartMs }),
        deltaMs: this._deltaMs,
        conditionNote,
        incompatibleReason: null,
      };
    }
    if (this._incompatibleSummary) {
      return { text: null, deltaMs: null, conditionNote: null, incompatibleReason: this._incompatibleSummary };
    }
    return null;
  }

  /** Snapshot for the debug overlay. */
  getDebugStatus() {
    const ghost = this.playback.getGhost?.();
    return {
      enabled: this.enabled,
      recording: this.recorder.isRecording(),
      recordFrames: this.recorder.getCurrentFrameCount(),
      playbackEnabled: this.playbackEnabled,
      ghostVisible: this.ghostVisible,
      hasGhost: this.playback.hasGhost(),
      activeSource: this.activeSource,
      activeGhostId: ghost?.metadata?.id || null,
      ghostLapTimeMs: ghost?.metadata?.lapTimeMs || null,
      ghostLapClean: ghost?.metadata?.isClean ?? null,
      deltaMs: this._deltaMs,
      lastSave: this._lastSaveResult,
      storagePersistent: this.storage.isAvailable(),
      incompatibleReasons: this._incompatibleReasons,
    };
  }

  dispose() {
    try { if (this.visual) disposeGhostVisual(this.visual); } catch { /* ignore */ }
    this.visual = null;
    this.recorder.cancel();
    this.playback.unloadGhost();
    try { this.storage.close(); } catch { /* ignore */ }
  }
}
