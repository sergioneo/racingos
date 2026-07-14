/** hud/timing.js — lap/sector timing + practice/quali timing card + delta row (HUDManager mixin, verbatim). */

import { lookupReferenceTime, toLapDistance, buildReferenceSamples } from '../game/lap-delta.js';

export function formatLapTime(ms) {
    if (!ms || ms === Infinity) return '--:--.---';
    const totalMs = Math.floor(ms);
    const minutes = Math.floor(totalMs / 60000);
    const seconds = Math.floor((totalMs % 60000) / 1000);
    const millis = totalMs % 1000;
    return `${minutes}:${seconds.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

export function formatSectorTime(ms) {
    if (!ms || ms === Infinity) return '--.-';
    return (ms / 1000).toFixed(1);
}

export function _sectorColorClass(color) {
    if (color === 'purple') return '#b000ff';
    if (color === 'green') return '#00c853';
    if (color === 'yellow') return '#f4c20d';
    if (color === 'white') return '#888888';
    return '#303030';
}

export function _gradeSectorTime(state, index, time) {
    const prevPersonalBest = state.bestSectorTimes[index];
    const previous = state.previousSectorTimes[index];
    const g = this.game;

    // Update personal best
    if (!Number.isFinite(prevPersonalBest) || time < prevPersonalBest) {
      state.bestSectorTimes[index] = time;
    }

    // Update session best (covers all drivers including AI)
    if (!g.sessionBestSectorTimes) g.sessionBestSectorTimes = [Infinity, Infinity, Infinity];
    const prevSessionBest = g.sessionBestSectorTimes[index];
    if (!Number.isFinite(prevSessionBest) || time < prevSessionBest) {
      g.sessionBestSectorTimes[index] = time;
    }

    // No previous lap yet → white (first lap, just setting baseline)
    if (!Number.isFinite(previous)) return 'white';

    if (!Number.isFinite(prevSessionBest) || time < prevSessionBest) return 'purple';
    if (!Number.isFinite(prevPersonalBest) || time < prevPersonalBest) return 'green';
    return 'yellow';
}

export function _ensureSectorTimingState() {
    const g = this.game;
    const now = performance.now();
    const lapStartTime = g.playerHasStartedLap ? g.lapStartTime : 0;
    const existing = g.sectorTiming;
    if (existing && existing.lapStartTime === lapStartTime) {
      return existing;
    }

    // Start a fresh lap display with sector 1 active. The TimeKeeper owns
    // progression and will fill in sector times as boundaries are crossed.
    const previousSectorTimes = existing?.previousSectorTimes || [null, null, null];
    const bestSectorTimes = existing?.bestSectorTimes || [Infinity, Infinity, Infinity];
    g.sectorTiming = {
      lapStartTime,
      currentSector: 1,
      currentLapTimes: previousSectorTimes.slice(),
      currentColors: existing?.currentColors?.slice() || [null, null, null],
      bestSectorTimes,
      previousSectorTimes,
      completedElapsed: 0,
      lastDistance: this._getPlayerLapDistance(),
      updatedAt: now,
    };
    return g.sectorTiming;
}

export function _getPlayerLapDistance() {
    const g = this.game;
    let waypoint = g.playerWaypoint ??
      g.racePositions?.find(entry => entry.type === 'player')?.wp ??
      g.racePositions?.[0]?.wp ??
      0;

    if (g.car && g.racingLine && g.findNearestWaypoint) {
      waypoint = g.findNearestWaypoint(
        g.car.position.x,
        g.car.position.z,
        g.racingLine,
        waypoint || 0
      );
      g.playerWaypoint = waypoint;
    }

    return g.getRaceLapDistance
      ? g.getRaceLapDistance(waypoint)
      : g.racingLine?.cumulativeDistances?.[waypoint] || 0;
}

export function updatePracticeTimingCard() {
    const g = this.game;
    const card = document.getElementById('practice-timing-card');
    const positionsList = document.getElementById('hud-positions-list');
    if (!card) return false;

    const enabled = !g.spectatorMode && (g.gameMode === 'solo_practice' || g.gameMode === 'qualifying');
    card.style.display = enabled ? 'block' : 'none';
    if (!enabled) return false;

    if (positionsList) positionsList.style.display = 'none';

    const state = this._ensureSectorTimingState();
    const currentEl = document.getElementById('practice-current-time');
    const lastEl = document.getElementById('practice-last-time');
    const bestEl = document.getElementById('practice-best-time');
    const statusEl = document.getElementById('practice-status-label');
    const sessionEl = document.getElementById('practice-session-label');
    const lapEl = document.getElementById('practice-lap-label');

    if (sessionEl) sessionEl.textContent = g.gameMode === 'qualifying' ? 'QUALIFYING' : 'PRACTICE';
    if (lapEl) lapEl.textContent = `LAP ${(g.playerLapCount || 0) + 1}`;

    if (currentEl) {
      if (g.lapState === 'racing' && g.playerHasStartedLap) {
        currentEl.textContent = this.formatLapTime(performance.now() - g.lapStartTime);
        currentEl.style.color = '#fff';
      } else {
        currentEl.textContent = '--:--.---';
        currentEl.style.color = '#f4c20d';
      }
    }
    if (lastEl) lastEl.textContent = g.lastLapTime > 0 ? this.formatLapTime(g.lastLapTime) : '--:--.---';
    if (bestEl) bestEl.textContent = g.bestLapTime < Infinity ? this.formatLapTime(g.bestLapTime) : '--:--.---';
    if (statusEl) {
      statusEl.textContent = g.lapState === 'racing' && g.playerHasStartedLap
        ? `S${state.currentSector}`
        : 'WAITING';
    }

    for (let i = 0; i < 3; i++) {
      const valueEl = document.getElementById(`practice-sector-${i + 1}`);
      const boxEl = document.querySelector(`.practice-sector[data-sector="${i + 1}"]`);
      const completedTime = state.currentLapTimes[i];
      const hasCompletedTime = completedTime !== null;
      if (valueEl) valueEl.textContent = hasCompletedTime ? this.formatSectorTime(completedTime) : '--.-';
      if (boxEl) {
        const isActive = g.lapState === 'racing' && g.playerHasStartedLap && state.currentSector === i + 1;
        boxEl.style.background = hasCompletedTime
          ? this._sectorColorClass(state.currentColors[i])
          : (isActive ? '#f3f3f3' : '#303030');
        boxEl.style.color = hasCompletedTime || isActive ? '#111' : '#fff';
      }
    }

    this._updateGhostRow();
    this._updateDeltaRow();

    return true;
}

  // The cyan "who am I racing" row: names the loaded ghost (This Session / Your
  // best / imported driver) and shows its lap time. Reads the same label the
  // delta row uses, so the two never disagree about which ghost.
export function _updateGhostRow() {
    const g = this.game;
    const row = document.getElementById('practice-ghost-row');
    if (!row) return;
    const nameEl = document.getElementById('practice-ghost-name');
    const lapEl = document.getElementById('practice-ghost-laptime');

    const gm = g.ghostManager;
    const info = gm && gm.enabled ? gm.getActiveGhostLabel() : null;
    const ghost = gm?.playback?.getGhost?.();

    if (info && info.text && ghost) {
      row.style.display = 'block';
      row.style.borderLeftColor = '#35d0ff';
      // Note different tyres (e.g. "· SOFT") so a cross-compound comparison is clear.
      if (nameEl) {
        nameEl.style.color = '#35d0ff';
        nameEl.textContent = info.conditionNote ? `${info.text}  ·  ${info.conditionNote}` : info.text;
      }
      if (lapEl) { lapEl.style.fontSize = '12px'; lapEl.textContent = this.formatLapTime(ghost.metadata.lapTimeMs); }
      return;
    }
    // A ghost exists but is from a different simulation (physics/track/car). This
    // is rare; show a short muted note on one line (no lap time to overflow).
    if (info && info.incompatibleReason) {
      row.style.display = 'block';
      row.style.borderLeftColor = '#666';
      if (nameEl) { nameEl.style.color = '#999'; nameEl.textContent = `unavailable — ${info.incompatibleReason}`; }
      if (lapEl) lapEl.textContent = '';
      return;
    }
    row.style.display = 'none';
}

  // Live delta, compared at equal track position. Prefers the loaded ghost as the
  // reference (labelled with which ghost); falls back to the session-best lap
  // trace when no ghost is loaded.
export function _updateDeltaRow() {
    const g = this.game;
    const row = document.getElementById('practice-delta-row');
    const valueEl = document.getElementById('practice-delta-value');
    const labelEl = document.getElementById('practice-delta-label');
    if (!row || !valueEl) return;

    const onFlyingLap = g.lapState === 'racing' && g.playerHasStartedLap;

    // Ghost reference takes precedence when one is loaded.
    const gm = g.ghostManager;
    const ghostInfo = gm && gm.enabled ? gm.getActiveGhostLabel() : null;
    const ghostLoaded = !!(ghostInfo && ghostInfo.text && gm?.playback?.getGhost?.());

    let delta = null;
    if (ghostLoaded) {
      if (labelEl) labelEl.textContent = `Δ vs ${ghostInfo.text}`;
      // getDeltaMs is player − ghost in ms, updated each frame during playback.
      if (onFlyingLap && ghostInfo.deltaMs != null) delta = ghostInfo.deltaMs / 1000;
    } else {
      if (labelEl) labelEl.textContent = 'DELTA';
      const reference = g.bestPlayerLapTrace?.samples;
      const hasReference = Array.isArray(reference) && reference.length >= 2;
      if (hasReference && onFlyingLap) {
        const total = g.racingLine?.totalLength || 0;
        const startD = reference[0].distance;
        // Build the monotonic reference once per new best lap (cached by identity).
        if (this._deltaRefSource !== g.bestPlayerLapTrace) {
          this._deltaRefSource = g.bestPlayerLapTrace;
          this._deltaRefNorm = buildReferenceSamples(reference, total);
        }
        const curInto = toLapDistance(this._getPlayerLapDistance(), startD, total);
        const refTime = lookupReferenceTime(this._deltaRefNorm, curInto);
        if (refTime !== null) {
          delta = (performance.now() - g.lapStartTime) / 1000 - refTime;
        }
      }
    }

    if (delta === null) {
      row.style.display = 'none';
      return;
    }

    row.style.display = 'block';

    // Throttle the numeric refresh so the milliseconds stay legible rather than
    // blurring at the frame rate. Visibility above stays responsive.
    const now = performance.now();
    if (now - (this._deltaLastRenderMs || 0) < 250) return;
    this._deltaLastRenderMs = now;

    const ahead = delta <= 0;
    const sign = ahead ? '−' : '+';
    const accent = ahead ? '#2ecc71' : '#ff5b5b';
    valueEl.textContent = `${sign}${Math.abs(delta).toFixed(3)}`;
    valueEl.style.color = accent;
    row.style.borderLeftColor = accent;
    row.style.background = ahead ? 'rgba(46,204,113,0.12)' : 'rgba(255,91,91,0.12)';
}

export function updateRaceSectors() {
    const g = this.game;
    const raceSectorsEl = document.getElementById('race-sectors');
    if (!raceSectorsEl) return;

    // Only show in race mode (not qualifying/practice)
    const show = !g.spectatorMode && g.gameMode === 'race' && g.lapState === 'racing';
    raceSectorsEl.style.display = show ? 'block' : 'none';
    if (!show) return;

    const state = this._ensureSectorTimingState();
    
    // Update sector times and colors
    for (let i = 0; i < 3; i++) {
      const valueEl = document.getElementById(`race-sector-${i + 1}`);
      const boxEl = document.querySelector(`.race-sector[data-sector="${i + 1}"]`);
      
      if (valueEl) {
        const time = state.currentLapTimes[i];
        const hasTime = time !== null && time !== Infinity;
        valueEl.textContent = hasTime ? this.formatSectorTime(time) : '--.-';
      }
      
      if (boxEl) {
        const hasCompletedTime = state.currentLapTimes[i] !== null;
        const isActive = state.currentSector === i + 1;
        const color = hasCompletedTime ? state.currentColors[i] : null;
        
        boxEl.style.background = hasCompletedTime
          ? this._sectorColorClass(color)
          : (isActive ? '#f3f3f3' : '#303030');
        boxEl.style.color = hasCompletedTime || isActive ? '#111' : '#fff';
        
        const valueEl = boxEl.querySelector('div:last-child');
        if (valueEl) {
          valueEl.style.color = hasCompletedTime || isActive ? '#111' : '#fff';
        }
      }
    }
}

