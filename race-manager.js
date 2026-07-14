import { getMandatoryPitPenaltyMs } from './race/race-strategy.js';
import { isKerbSurface } from './surface-detection.js';

export class RaceManager {
  constructor(game) {
    this.game = game;
  }

  resetRaceFlag() {
    this.game.raceFlag = null;
    this.game.raceWinner = null;
    this.game.checkeredFlagShown = false;
  }

  getEntryName(entry) {
    if (!entry) return '';
    if (entry.type === 'player') return 'YOU';
    return entry.driverCode || entry.car?.driverCode || 'AI';
  }

  setCheckeredFlag(leader, reason = 'approach') {
    const g = this.game;
    g.checkeredFlagShown = true;
    g.raceFlag = {
      type: 'checkered',
      message: 'CHECKERED FLAG',
      target: this.getEntryName(leader),
      shownAt: performance.now(),
    };

    console.warn('[race flag] CHECKERED FLAG', {
      reason,
      target: this.getEntryName(leader),
      lap: leader?.lapCount,
      wp: leader?.wp,
      lapDistance: leader?.lapDistance,
      signedDist: leader?.signedDist,
      progress: leader?.progress,
      raceLaps: g.raceLaps,
      totalLength: g.racingLine?.totalLength,
    });
    if (g.racePositions?.length) {
      console.table(g.racePositions.map((entry, index) => ({
        pos: index + 1,
        name: this.getEntryName(entry),
        lap: entry.lapCount,
        wp: entry.wp,
        lapDistance: Number(entry.lapDistance || 0).toFixed(1),
        signedDist: Number(entry.signedDist || 0).toFixed(1),
        progress: Number(entry.progress || 0).toFixed(1),
        started: entry.hasStartedLap,
        speed: Number(entry.speed || 0).toFixed(1),
      })));
    }
  }

  noteRaceFinisher(finisher) {
    const g = this.game;
    if (g.gameMode !== 'race' || g.raceWinner) return;

    g.raceWinner = {
      type: finisher.type,
      car: finisher.car || null,
      driverCode: this.getEntryName(finisher),
      penaltyMs: finisher.penaltyMs || 0,
      finishedAt: performance.now(),
    };
    this.setCheckeredFlag(finisher, 'finish');
  }

  getFinishStatus(position) {
    if (position === 1) return { label: 'WINNER', color: '#ffd700' };
    if (position <= 3) return { label: 'PODIUM', color: '#c0c0c0' };
    if (position <= 10) return { label: 'POINTS FINISH', color: '#00d2be' };
    return { label: 'CLASSIFIED', color: '#ffffff' };
  }

  getFinishTimingData(totalTime) {
    const g = this.game;
    const playerTiming = g.timeKeeper?.getPlayerTiming?.();
    const validTime = value => Number.isFinite(value) && value > 0;
    const format = ms => g.timeKeeper?.formatLapTime
      ? g.timeKeeper.formatLapTime(ms)
      : this.formatLapTime(ms);

    const bestLapTime = validTime(playerTiming?.bestLapTime)
      ? playerTiming.bestLapTime
      : g.bestLapTime;
    const finalLapTime = validTime(playerTiming?.lastLapTime)
      ? playerTiming.lastLapTime
      : g.lastLapTime;
    let sectorTimes = g.sectorTiming?.currentLapTimes || [null, null, null];
    if (Array.isArray(playerTiming?.sectorTimes)) {
      sectorTimes = playerTiming.sectorTimes;
    }
    if (Array.isArray(g.lastCompletedSectorTimes)) {
      sectorTimes = g.lastCompletedSectorTimes;
    }

    return {
      total: format(totalTime),
      bestLap: format(bestLapTime),
      finalLap: format(finalLapTime),
      sectorTimes,
      format,
    };
  }

  getFinishGapText(playerIndex, positions) {
    if (playerIndex <= 0 || !positions?.length) return 'Leader';

    const leader = positions[0];
    const player = positions[playerIndex];
    if (!leader || !player) return 'Classified';

    const progressGap = Math.max(0, (leader.progress || 0) - (player.progress || 0));
    const avgSpeed = Math.max(25, Math.min(95, ((leader.speed || 0) + (player.speed || 0)) / 2 || 60));
    const seconds = progressGap / avgSpeed;
    if (!Number.isFinite(seconds) || seconds <= 0) return 'Classified';
    return seconds < 10 ? `+${seconds.toFixed(3)}` : `+${seconds.toFixed(1)}`;
  }

  setFinishText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  renderFinishSectors(timing) {
    const container = document.getElementById('finish-sectors');
    if (!container) return;
    container.innerHTML = '';

    for (let i = 0; i < 3; i++) {
      const value = timing.sectorTimes?.[i];
      const row = document.createElement('div');
      row.style.cssText = [
        'display:flex',
        'align-items:center',
        'justify-content:space-between',
        'gap:10px',
        'padding:8px 9px',
        'background:rgba(255,255,255,0.06)',
        'border:1px solid rgba(255,255,255,0.08)',
        'border-radius:4px',
      ].join(';');

      const label = document.createElement('span');
      label.textContent = `S${i + 1}`;
      label.style.cssText = 'color:#888;font-size:10px;font-weight:900;';

      const time = document.createElement('span');
      time.textContent = Number.isFinite(value) && value > 0
        ? (value / 1000).toFixed(1)
        : '--.-';
      time.style.cssText = 'color:#fff;font-size:14px;font-weight:900;';

      row.append(label, time);
      container.appendChild(row);
    }
  }

  renderFinishClassification(playerIndex, positions, timing) {
    const container = document.getElementById('finish-classification');
    if (!container) return;
    container.innerHTML = '';

    if (!positions?.length || playerIndex < 0) {
      const empty = document.createElement('div');
      empty.textContent = 'Classification unavailable';
      empty.style.cssText = 'padding:12px 18px;color:#777;font-size:12px;font-weight:800;';
      container.appendChild(empty);
      return;
    }

    let start = Math.max(0, playerIndex - 2);
    let end = Math.min(positions.length, start + 5);
    start = Math.max(0, end - 5);

    for (let idx = start; idx < end; idx++) {
      const entry = positions[idx];
      const isPlayer = entry.type === 'player';
      const row = document.createElement('div');
      row.style.cssText = [
        'display:grid',
        'grid-template-columns:42px 1fr 96px 76px 84px',
        'gap:10px',
        'align-items:center',
        'padding:8px 18px',
        'background:' + (isPlayer ? 'rgba(225,6,0,0.22)' : 'transparent'),
        'border-top:1px solid rgba(255,255,255,0.06)',
        'font-size:12px',
        'font-weight:800',
      ].join(';');

      const bestLap = isPlayer
        ? timing.bestLap
        : this.formatLapTime(entry.bestLap || entry.car?.bestLapTime);
      const gap = idx === 0 ? 'Leader' : this.getFinishGapText(idx, positions);
      const penalty = Number.isFinite(entry.penaltyMs) && entry.penaltyMs > 0
        ? `+${(entry.penaltyMs / 1000).toFixed(1)}s`
        : '--';

      const cells = [
        `P${idx + 1}`,
        this.getEntryName(entry),
        bestLap,
        gap,
        penalty,
      ];
      for (let cellIdx = 0; cellIdx < cells.length; cellIdx++) {
        const cell = document.createElement('div');
        cell.textContent = cells[cellIdx];
          cell.style.cssText = [
            'font-variant-numeric:tabular-nums',
            cellIdx === 0 ? 'color:#999;' : '',
            cellIdx === 1 ? `color:${isPlayer ? '#fff' : '#ddd'};` : '',
            cellIdx >= 2 ? 'color:#aaa;text-align:right;font-size:11px;' : '',
        ].join('');
        row.appendChild(cell);
      }

      container.appendChild(row);
    }
  }

  updatePlayerFinishClassification() {
    const g = this.game;
    const totalLength = g.racingLine?.totalLength || 0;
    const completedProgress = totalLength > 0
      ? (g.raceLaps || 0) * totalLength
      : (g.playerLapCount || 0);

    const playerEntry = {
      key: 'player',
      type: 'player',
      progress: completedProgress,
      lapCount: g.playerLapCount || g.raceLaps || 0,
      hasStartedLap: true,
      lapDistance: 0,
      signedDist: g.getStartLineSignedDistance && g.car?.position
        ? g.getStartLineSignedDistance(g.car.position)
        : 0,
      wp: g.playerWaypoint || 0,
      speed: g.car?.getSpeed ? g.car.getSpeed() : 0,
      bestLap: g.bestLapTime === Infinity ? null : g.bestLapTime,
      dnf: false,
      dnfLap: 0,
    };

    const positions = Array.isArray(g.racePositions)
      ? g.racePositions.filter(entry => entry.type !== 'player')
      : [];

    positions.push(playerEntry);
    positions.sort((a, b) => {
      if (!a.dnf && !b.dnf) return b.progress - a.progress;
      if (!a.dnf && b.dnf) return -1;
      if (a.dnf && !b.dnf) return 1;
      if (a.lapCount !== b.lapCount) return b.lapCount - a.lapCount;
      return b.progress - a.progress;
    });

    g.racePositions = positions;
  }

  captureCompletedSectorTimes(lapTime) {
    const g = this.game;
    const source = Array.isArray(g.sectorTiming?.currentLapTimes)
      ? g.sectorTiming.currentLapTimes
      : [];
    const sectors = [0, 1, 2].map(index => {
      const value = source[index];
      return Number.isFinite(value) && value > 0 ? value : null;
    });

    if (!Number.isFinite(lapTime) || lapTime <= 0) {
      g.lastCompletedSectorTimes = sectors;
      return;
    }

    const knownTotal = sectors.reduce((total, value) => (
      Number.isFinite(value) ? total + value : total
    ), 0);
    const missingIndex = sectors.findIndex(value => !Number.isFinite(value));
    if (missingIndex !== -1) {
      sectors[missingIndex] = Math.max(0, lapTime - knownTotal);
    }

    g.lastCompletedSectorTimes = sectors;
  }

  finishPlayerRace() {
    const g = this.game;
    if (g.gameMode !== 'race' || g.raceFinished) return;

    this.noteRaceFinisher({ type: 'player' });
    g.raceFinished = true;
    g.lapState = 'finished';
    // Best-effort final standings/penalties — must never prevent telemetry
    // from saving or hard-fail the finish (each stage is independently guarded).
    try {
      this.updatePlayerFinishClassification();
      if (Array.isArray(g.aiCars) && g.raceStewards) {
        for (const aiCar of g.aiCars) {
          const stewardPenaltyMs = g.raceStewards.servePenalty(aiCar.driverCode) ?? 0;
          const mandatoryPenaltyMs = getMandatoryPitPenaltyMs(g.raceStrategy, g.raceLaps, g.pitStopManager?.getState(aiCar.driverCode)?.totalStops || 0);
          const penaltyMs = stewardPenaltyMs + mandatoryPenaltyMs;
          aiCar.finishPenaltyMs = penaltyMs;
          const entry = (g.racePositions || []).find(item => item.driverCode === aiCar.driverCode);
          if (entry) entry.penaltyMs = penaltyMs;
        }
      }
    } catch (error) {
      console.error('Race finish: standings/penalty computation failed:', error);
    }

    // Save telemetry unconditionally — losing the recording on finish is the
    // worst outcome. downloadTelemetry has its own guards, but wrap anyway.
    try {
      g.finalizeTelemetryRecording?.('race_finish');
    } catch (error) {
      console.error('Race finish: telemetry finalize failed:', error);
    }

    // Finish-screen rendering must never crash the page / freeze the session.
    try {
      const penaltyMs = (g.raceStewards?.servePenalty('player') ?? 0) + getMandatoryPitPenaltyMs(g.raceStrategy, g.raceLaps, g.pitStopManager?.getState('player')?.totalStops || 0);
      const totalTime = (performance.now() - g.raceStartTime) + penaltyMs;
      const positions = g.racePositions || [];
      const playerIndex = positions.findIndex(e => e.type === 'player');
      const playerPos = playerIndex >= 0 ? playerIndex + 1 : 1;
      const status = this.getFinishStatus(playerPos);
      const timing = this.getFinishTimingData(totalTime);
      const finishEl = document.getElementById('race-finish');
      if (finishEl) {
        this.setFinishText('finish-track', g.selectedTrack?.circuit || g.selectedTrack?.name || 'Grand Prix');
        this.setFinishText('finish-laps', `LAP ${g.raceLaps}/${g.raceLaps}`);
        this.setFinishText('finish-status', status.label);
        this.setFinishText('finish-position', `P${playerPos}`);
        this.setFinishText('finish-gap', this.getFinishGapText(playerIndex, positions));
        this.setFinishText('finish-time', timing.total);
        this.setFinishText('finish-best', timing.bestLap);
        this.setFinishText('finish-final-lap', timing.finalLap);

        const heroEl = document.getElementById('finish-hero');
        const statusEl = document.getElementById('finish-status');
        const positionEl = document.getElementById('finish-position');
        if (heroEl) heroEl.style.borderTop = `4px solid ${status.color}`;
        if (statusEl) statusEl.style.color = status.color;
        if (positionEl) positionEl.style.color = status.color;

        this.renderFinishSectors(timing);
        this.renderFinishClassification(playerIndex, positions, timing);

        // Update prompts based on input method
        const exitEl = document.getElementById('finish-exit-prompt');
        if (exitEl && g.input) {
          if (g.input.isGamepadActive()) {
            const gamepadType = g.input.getGamepadType();
            if (gamepadType === 'ps5') {
              exitEl.innerHTML = '<strong>PS</strong> to exit';
            } else {
              exitEl.innerHTML = '<strong>Back</strong> to exit';
            }
          } else {
            exitEl.innerHTML = 'Press <strong>ESC</strong> to exit';
          }
          exitEl.style.cursor = 'pointer';
          exitEl.onclick = () => g.exitEndSession();
        }

        finishEl.classList.remove('hidden');
      }
    } catch (error) {
      console.error('Race finish: finish-screen render failed:', error);
    }
  }

  updateRaceFlags() {
    const g = this.game;
    if (g.gameMode !== 'race' || !g.racePositions?.length || !g.racingLine?.totalLength) return;
    if (g.checkeredFlagShown) return;

    const leader = g.racePositions[0];
    const totalLength = g.racingLine.totalLength;
    const leaderSpeed = Number.isFinite(leader.speed) ? leader.speed : 0;
    const finalApproachDistance = Math.max(150, leaderSpeed * 2.0);
    const lapDistance = Number.isFinite(leader.lapDistance)
      ? leader.lapDistance
      : (((leader.progress || 0) % totalLength) + totalLength) % totalLength;
    const remaining = totalLength - lapDistance;

    if (
      (leader.lapCount || 0) === g.raceLaps - 1 &&
      leader.hasStartedLap !== false &&
      leader.signedDist < 0 &&
      remaining >= 0 &&
      remaining <= finalApproachDistance
    ) {
      this.setCheckeredFlag(leader, 'final-approach');
    }
  }

  formatLapTime(ms) {
    if (!ms || ms === Infinity) return '--:--.---';
    const totalMs = Math.floor(ms);
    const minutes = Math.floor(totalMs / 60000);
    const seconds = Math.floor((totalMs % 60000) / 1000);
    const millis = totalMs % 1000;
    return `${minutes}:${seconds.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
  }

  getDominantSurface(surfaces) {
    if (surfaces.includes('gravel') || surfaces.includes('deep_gravel')) return 'gravel';
    if (surfaces.includes('grass') || surfaces.includes('turf')) return 'grass';
    if (surfaces.some(s => isKerbSurface(s))) return 'kerb';
    return 'asphalt';
  }

  turnOffAllLights() {
    if (!this.game.startingLights) return;
    for (const panel of this.game.startingLights) {
      for (const light of panel) {
        light.material.color.setHex(0x330000);
        light.material.emissive.setHex(0x000000);
        light.material.emissiveIntensity = 0;
      }
    }
  }

  updateLightSequence() {
    const g = this.game;
    if (g.lapState === 'countdown' && g.startingLights) {
      const elapsed = performance.now() - g.lightSequenceStart;

      if (g.lightsLit < 5 && elapsed > g.lightsLit * 1000) {
        const panel = g.startingLights[g.lightsLit];
        for (const light of panel) {
          light.material.color.setHex(0xff0000);
          light.material.emissive.setHex(0xff0000);
          light.material.emissiveIntensity = 1.5;
        }
        g.lightsLit++;
      }

      if (g.lightsLit === 5 && elapsed > 5000 + g.lightsOutDelay) {
        this.turnOffAllLights();
        g.lapState = 'racing';
        g.lapStartTime = performance.now();
        g.raceStartTime = performance.now();
        
        // Vibrate controller on race start
        if (g.input) {
          g.input.vibrateRaceStart();
        }
        
        g.prevSignedDist = g.track.getLineSignedDistance
          ? g.track.getLineSignedDistance('finish', g.car.position)
          : 0;
        
        // Initialize AI cars' lap counters and prevSignedDist
        if (g.aiCars) {
          for (const aiCar of g.aiCars) {
            aiCar.prevSignedDist = g.track.getLineSignedDistance
              ? g.track.getLineSignedDistance('finish', aiCar.physics.position)
              : 0;
            aiCar.lapCount = 0;
            aiCar.hasStartedLap = true;
            aiCar.lapStartTime = performance.now();
            aiCar.lastLapTime = null;
            aiCar.bestLapTime = null;
          }
        }
        
        g.playerLapCount = 0;
        g.playerWaypoint = 0;
        g.raceFinished = false;
        this.resetRaceFlag();
        g.playerHasStartedLap = true;
      }
    }
  }

  checkFinishLineCrossing() {
    const g = this.game;
    if (
      g.lapState !== 'racing' &&
      !(g.gameMode === 'qualifying' && g.lapState === 'waiting')
    ) return;
    if (g.spectatorMode) return;



    const finishLine = g.track.getFinishLine ? g.track.getFinishLine() : null;
    const sp = finishLine?.position || g.track.getStartPosition();
    const sa = finishLine?.angle ?? g.track.getStartAngle();
    const dx = g.car.position.x - sp.x;
    const dz = g.car.position.z - sp.z;

    const signedDist = g.track.getLineSignedDistance
      ? g.track.getLineSignedDistance('finish', g.car.position)
      : dx * Math.cos(sa) + dz * Math.sin(sa);
    const lateralDist = g.track.getLineLateralDistance
      ? g.track.getLineLateralDistance('finish', g.car.position)
      : Math.abs(-dx * Math.sin(sa) + dz * Math.cos(sa));

    // Initialize prevSignedDist if null
    if (g.prevSignedDist === null) {
      g.prevSignedDist = signedDist;
    }

    // Auto-start lap if not started after 3 seconds of racing. Time trial
    // waits for the actual start-line crossing instead.
    if (g.gameMode !== 'race' && g.gameMode !== 'qualifying' && !g.playerHasStartedLap && g.lapStartTime > 0) {
      const timeSinceStart = performance.now() - g.lapStartTime;
      if (timeSinceStart > 3000) {
        g.playerHasStartedLap = true;
        g.lapStartTime = performance.now();
        console.log('Lap timer auto-started');
      }
    }

    // The solo-practice waypoint-wrap fallback (game.js) owns the reference-lap
    // trace on legacy tracks without an authored finish line. Everywhere else
    // (qualifying, authored-track solo practice) this detector owns it, so the
    // trace is started/completed here to avoid double-handling.
    const waypointFallbackOwnsTrace =
      g.gameMode === 'solo_practice' && !(g.track?.hasAuthoredFinishLine?.());

    // Check for finish line crossing (negative to positive)
    if (g.prevSignedDist !== null && g.prevSignedDist < 0 && signedDist >= 0) {
      const MAX_DETECTION_WIDTH = 60; // Increased from 40
      if (lateralDist > MAX_DETECTION_WIDTH) {
        g.prevSignedDist = signedDist;
        return;
      }

      // Only check isOnTrack if the track has that method and we're being strict
      // In practice mode, be more lenient. Allow pit lane crossings too.
      if (g.track.isOnTrack && g.gameMode === 'race') {
        const inPitLane = g.pitStopManager?.pitLane?.isInPitLane(g.car.position.x, g.car.position.z);
        if (!inPitLane && !g.track.isOnTrack(g.car.position.x, g.car.position.z)) {
          g.prevSignedDist = signedDist;
          return;
        }
      }

      if (!g.playerHasStartedLap) {
        // First time crossing the finish line - start the first lap.
        g.lapState = 'racing';
        g.playerHasStartedLap = true;
        g.lapStartTime = performance.now();
        g.raceStartTime = g.lapStartTime;
        g.playerLapCount = 0;
        g.lastLapTime = 0;
        g.sectorTiming = null;
        if (g.car && g.car.resetLapEnergy) {
          g.car.resetLapEnergy();
        }
        // Begin recording the first flying lap as the reference-lap trace.
        if (!waypointFallbackOwnsTrace) g.startPlayerLapTrace?.('finish_line');
        console.log('Lap timer started');
      } else {
        g.lastLapTime = performance.now() - g.lapStartTime;
        // Minimum lap time to prevent false triggers (3 seconds for practice, 5 for race)
        const minLapTime = g.gameMode === 'race' ? 15000 : 3000;
        if (g.lastLapTime > minLapTime) {
          g.bestLapTime = Math.min(g.bestLapTime, g.lastLapTime);
          this.captureCompletedSectorTimes(g.lastLapTime);
          // Complete the finished lap's trace (promotes to bestPlayerLapTrace
          // when it is a new session best) before the clock resets below.
          if (!waypointFallbackOwnsTrace) g.completePlayerLapTrace?.(g.lastLapTime, 'finish_line');
          g.lapStartTime = performance.now();
          g.playerLapCount++;
          // Reset ERS lap energy budget
          if (g.car && g.car.resetLapEnergy) {
            g.car.resetLapEnergy();
          }
          // Begin recording the next lap for the live delta.
          if (!waypointFallbackOwnsTrace) g.startPlayerLapTrace?.('finish_line');
          console.log(`Lap ${g.playerLapCount} completed: ${this.formatLapTime(g.lastLapTime)}`);

          // Only finish race in race mode with laps completed
          if (g.gameMode === 'race' && g.playerLapCount >= g.raceLaps && !g.raceFinished) {
            this.finishPlayerRace();
          }
        } else {
          console.log(`Lap too short: ${Math.floor(g.lastLapTime)}ms (min: ${minLapTime}ms)`);
        }
      }
    }
    g.prevSignedDist = signedDist;
  }

  showDNFScreen(reason, detail = '') {
    const g = this.game;
    g.finalizeTelemetryRecording?.('dnf');

    let dnfOverlay = document.getElementById('dnf-overlay');
    if (!dnfOverlay) {
      dnfOverlay = document.createElement('div');
      dnfOverlay.id = 'dnf-overlay';
      dnfOverlay.style.cssText = `
        position: fixed;
        inset: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        background: linear-gradient(90deg, rgba(0,0,0,0.94), rgba(12,12,14,0.88));
        z-index: 3000;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        color: white;
      `;
      dnfOverlay.innerHTML = `
        <div style="width:min(760px,calc(100vw - 36px));background:rgba(5,5,7,0.94);border:1px solid rgba(255,255,255,0.14);border-radius:6px;box-shadow:0 24px 72px rgba(0,0,0,0.58);overflow:hidden;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;padding:14px 18px;background:#f4f4f4;color:#111;">
            <div style="min-width:0;">
              <div style="font-size:11px;font-weight:900;letter-spacing:2px;color:#ff6600;">SESSION OVER</div>
              <div id="dnf-track" style="font-size:18px;font-weight:900;letter-spacing:.4px;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">GRAND PRIX</div>
            </div>
            <div id="dnf-laps" style="flex:0 0 auto;font-size:12px;font-weight:900;color:#444;text-align:right;">LAP --/--</div>
          </div>

          <div style="display:grid;grid-template-columns:minmax(180px,280px) minmax(0,1fr);border-top:4px solid #ff6600;">
            <div id="dnf-hero" style="padding:24px 22px;background:#111;border-right:1px solid rgba(255,255,255,0.1);">
              <div style="font-size:12px;font-weight:900;letter-spacing:2px;color:#ff6600;margin-bottom:10px;">DID NOT FINISH</div>
              <div style="font-size:86px;line-height:.9;font-weight:900;color:#ff6600;font-variant-numeric:tabular-nums;">DNF</div>
              <div id="dnf-status" style="font-size:12px;color:#aaa;font-weight:800;margin-top:14px;">Retired</div>
            </div>

            <div style="display:grid;grid-template-rows:auto 1fr;">
              <div style="display:grid;grid-template-columns:repeat(2,1fr);border-bottom:1px solid rgba(255,255,255,0.1);">
                <div style="padding:16px 18px;border-right:1px solid rgba(255,255,255,0.08);">
                  <div style="font-size:9px;color:#777;font-weight:900;letter-spacing:1.4px;">STATUS</div>
                  <div style="font-size:24px;font-weight:900;margin-top:5px;color:#ff6600;">RETIRED</div>
                </div>
                <div style="padding:16px 18px;">
                  <div style="font-size:9px;color:#777;font-weight:900;letter-spacing:1.4px;">CLASSIFICATION</div>
                  <div id="dnf-position" style="font-size:24px;font-weight:900;margin-top:5px;font-variant-numeric:tabular-nums;">DNF</div>
                </div>
              </div>

              <div style="padding:18px;">
                <div style="color:#777;font-size:10px;font-weight:900;letter-spacing:1.5px;margin-bottom:10px;">RETIREMENT REASON</div>
                <div id="dnf-reason" style="min-height:84px;padding:14px 16px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.08);border-radius:4px;color:#ddd;font-size:14px;font-weight:800;line-height:1.45;">Your car is too damaged to continue</div>
                <div style="color:#777;font-size:10px;font-weight:900;letter-spacing:1.5px;margin:14px 0 10px;">LAST INCIDENT</div>
                <div id="dnf-detail" style="min-height:54px;padding:12px 16px;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);border-radius:4px;color:#bfbfbf;font-size:13px;font-weight:700;line-height:1.45;">No further detail available</div>
              </div>
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px 18px;background:#0b0b0d;border-top:1px solid rgba(255,255,255,0.1);font-size:11px;color:#777;font-weight:800;">
            <button onclick="window.__racingOSActiveGame?.downloadTelemetry?.()" style="padding:6px 14px;background:#1a1a2e;border:1px solid rgba(255,255,255,0.2);border-radius:4px;color:#aaa;font:inherit;font-size:11px;cursor:pointer;">&#x2193; Download Telemetry</button>
            <button id="dnf-menu" style="padding:0;background:transparent;border:0;color:#aaa;font:inherit;font-weight:900;cursor:pointer;">Press <strong style="color:#fff;">ESC</strong> to exit</button>
          </div>
        </div>
      `;
      document.body.appendChild(dnfOverlay);

      document.getElementById('dnf-menu').onclick = () => {
        g.exitEndSession();
      };
    }
    
    // Update reason text
    const reasonEl = document.getElementById('dnf-reason');
    if (reasonEl) {
      reasonEl.textContent = reason || 'Your car is too damaged to continue';
    }
    const detailEl = document.getElementById('dnf-detail');
    if (detailEl) {
      detailEl.textContent = detail || 'No further detail available';
    }
    this.setFinishText('dnf-track', g.selectedTrack?.circuit || g.selectedTrack?.name || 'Grand Prix');
    const currentLap = Math.min((g.playerLapCount || 0) + 1, g.raceLaps || 1);
    this.setFinishText('dnf-laps', `LAP ${currentLap}/${g.raceLaps || '--'}`);
    const playerIndex = (g.racePositions || []).findIndex(entry => entry.type === 'player');
    this.setFinishText('dnf-position', playerIndex >= 0 ? `P${playerIndex + 1}` : 'DNF');
    
    dnfOverlay.style.display = 'flex';
  }

  showCrashScreen() {
    const g = this.game;
    let crashOverlay = document.getElementById('crash-overlay');
    if (!crashOverlay) {
      crashOverlay = document.createElement('div');
      crashOverlay.id = 'crash-overlay';
      crashOverlay.style.cssText = `
        position: absolute;
        top: 0;
        left: 0;
        width: 100vw;
        height: 100vh;
        background: rgba(0, 0, 0, 0.85);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 3000;
        backdrop-filter: blur(10px);
      `;
      crashOverlay.innerHTML = `
        <div style="text-align: center; max-width: 500px; padding: 40px;">
          <h2 style="color: #ff0000; font-size: 36px; margin: 0 0 12px 0; font-weight: 900; letter-spacing: 2px;">CRASH</h2>
          <p style="color: #999; font-size: 16px; margin: 0 0 32px 0; font-weight: 400;">Your car is too damaged to continue</p>
          <div style="display: flex; gap: 12px; justify-content: center;">
            <button id="crash-reset" style="
              padding: 14px 32px;
              font-size: 14px;
              font-weight: 700;
              color: #fff;
              background: #ff0000;
              border: none;
              border-radius: 6px;
              cursor: pointer;
              text-transform: uppercase;
              letter-spacing: 1px;
            ">Reset Car (R)</button>
            <button id="crash-menu" style="
              padding: 14px 32px;
              font-size: 14px;
              font-weight: 700;
              color: #fff;
              background: #333;
              border: 1px solid #555;
              border-radius: 6px;
              cursor: pointer;
              text-transform: uppercase;
              letter-spacing: 1px;
            ">Track Menu (ESC)</button>
          </div>
        </div>
      `;
      document.body.appendChild(crashOverlay);

      document.getElementById('crash-reset').onclick = () => {
        crashOverlay.remove();
        g.car.reset();
        const startPos = g.track.getStartPosition();
        g.car.position.x = startPos.x;
        g.car.position.z = startPos.z;
        g.car.angle = g.track.getStartAngle();
        g.lapState = 'idle';
        g.prevSignedDist = null;
        g.playerHasStartedLap = false;
        g.playerDnfTime = null;
        g.dnfScreenShown = false;
        // Ghosts: abandon any in-progress recording on crash-reset, mirroring
        // the keyboard reset path so the recorder is not left mid-lap.
        g.ghostManager?.onSessionReset();
        this.resetRaceFlag();
        this.turnOffAllLights();
      };
      document.getElementById('crash-menu').onclick = () => {
        crashOverlay.remove();
        window.returnToTrackSelector();
      };
    }
  }
}
