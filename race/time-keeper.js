/**
 * TimeKeeper - Centralized lap timing and sector management
 * Handles lap counting, lap times, sector times, and best laps for player and AI
 */

export class TimeKeeper {
  constructor(game) {
    this.game = game;
    this.reset();
  }

  reset() {
    // Player timing
    this.player = {
      lapCount: 0,
      lapStartTime: 0,
      lastLapTime: 0,
      bestLapTime: Infinity,
      hasStartedLap: false,
      prevSignedDist: null,
      sectorTimes: [null, null, null],
      currentLapTimes: [null, null, null],
      currentColors: [null, null, null],
      bestSectorTimes: [Infinity, Infinity, Infinity],
      previousSectorTimes: [null, null, null],
      currentSector: 1,
      lapStartDistance: 0,
      completedElapsed: 0,
      lastDistance: 0,
      sectorTimingUpdatedAt: 0,
    };

    // AI timing - Map of driverCode -> timing data
    this.aiDrivers = new Map();

    // Session-wide best sector times (all drivers)
    if (this.game) this.game.sessionBestSectorTimes = [Infinity, Infinity, Infinity];
  }

  applyPauseDelta(pauseMs) {
    if (!pauseMs || pauseMs <= 0) return;

    const shift = (value) => (typeof value === 'number' && value > 0 ? value + pauseMs : value);

    this.player.lapStartTime = shift(this.player.lapStartTime);
    this.player.sectorTimingUpdatedAt = shift(this.player.sectorTimingUpdatedAt);

    for (const timing of this.aiDrivers.values()) {
      timing.lapStartTime = shift(timing.lapStartTime);
    }
  }

  /**
   * Initialize AI driver timing
   */
  initAIDriver(driverCode) {
    if (!this.aiDrivers.has(driverCode)) {
      this.aiDrivers.set(driverCode, {
        lapCount: 0,
        lapStartTime: 0,
        lastLapTime: 0,
        bestLapTime: Infinity,
        hasStartedLap: false,
        prevSignedDist: null,
      });
    }
  }

  /**
   * Reset player timing (for new session)
   */
  resetPlayer() {
    this.player.lapCount = 0;
    this.player.lapStartTime = 0;
    this.player.lastLapTime = 0;
    this.player.bestLapTime = Infinity;
    this.player.hasStartedLap = false;
    this.player.prevSignedDist = null;
    this.player.sectorTimes = [null, null, null];
    this.player.currentLapTimes = [null, null, null];
    this.player.currentColors = [null, null, null];
    this.player.bestSectorTimes = [Infinity, Infinity, Infinity];
    this.player.previousSectorTimes = [null, null, null];
    this.player.currentSector = 1;
    this.player.lapStartDistance = 0;
    this.player.completedElapsed = 0;
    this.player.lastDistance = 0;
  }

  /**
   * Check finish line crossing for player
   * Returns true if lap was completed
   */
  checkPlayerFinishLine() {
    const g = this.game;
    if (!g.car || !g.track || g.spectatorMode) return false;
    if (g.lapState !== 'racing' && !(g.gameMode === 'qualifying' && g.lapState === 'waiting')) return false;

    // Check pit lane
    if (g.pitStopManager) {
      const pitState = g.pitStopManager.getState('player');
      if (pitState && pitState.pitState !== 'RACING') return false;
    }

    const finishLine = g.track.getFinishLine ? g.track.getFinishLine() : null;
    const startPos = finishLine?.position || g.track.getStartPosition();
    const startAngle = finishLine?.angle ?? g.track.getStartAngle();
    const dx = g.car.position.x - startPos.x;
    const dz = g.car.position.z - startPos.z;
    const signedDist = g.track.getLineSignedDistance
      ? g.track.getLineSignedDistance('finish', g.car.position)
      : dx * Math.cos(startAngle) + dz * Math.sin(startAngle);
    const lateralDist = g.track.getLineLateralDistance
      ? g.track.getLineLateralDistance('finish', g.car.position)
      : Math.abs(-dx * Math.sin(startAngle) + dz * Math.cos(startAngle));

    // Initialize prevSignedDist if null
    if (this.player.prevSignedDist === null) {
      this.player.prevSignedDist = signedDist;
    }

    // Auto-start lap if not started after 3 seconds (practice modes only)
    if (g.gameMode !== 'race' && g.gameMode !== 'qualifying' && 
        !this.player.hasStartedLap && this.player.lapStartTime > 0) {
      const timeSinceStart = performance.now() - this.player.lapStartTime;
      if (timeSinceStart > 3000) {
        this.player.hasStartedLap = true;
        this.player.lapStartTime = performance.now();
        g.startPlayerLapTrace?.('auto_start');
        console.log('Lap timer auto-started');
      }
    }

    // Check for finish line crossing (negative to positive)
    if (this.player.prevSignedDist !== null && this.player.prevSignedDist < 0 && signedDist >= 0) {
      const MAX_DETECTION_WIDTH = 60;
      if (lateralDist > MAX_DETECTION_WIDTH) {
        this.player.prevSignedDist = signedDist;
        return false;
      }

      // Only check isOnTrack in race mode
      if (g.track.isOnTrack && g.gameMode === 'race') {
        if (!g.track.isOnTrack(g.car.position.x, g.car.position.z)) {
          this.player.prevSignedDist = signedDist;
          return false;
        }
      }

      if (!this.player.hasStartedLap) {
        // First time crossing - start first lap
        g.lapState = 'racing';
        this.player.hasStartedLap = true;
        this.player.lapStartTime = performance.now();
        this.player.lapStartDistance = this.getPlayerLapDistance();
        g.raceStartTime = this.player.lapStartTime;
        this.player.lapCount = 0;
        this.player.lastLapTime = 0;
        this.player.sectorTimes = [null, null, null];
        this.player.bestSectorTimes = [Infinity, Infinity, Infinity];
        this.player.previousSectorTimes = [Infinity, Infinity, Infinity];
        this.player.currentSector = 1;
        this.player.completedElapsed = 0;
        if (g.car && g.car.resetLapEnergy) {
          g.car.resetLapEnergy();
        }
        g.startPlayerLapTrace?.('finish_line');
        console.log('Lap timer started');
      } else {
        // Complete lap
        this.player.lastLapTime = performance.now() - this.player.lapStartTime;

        // Minimum lap time check
        const minLapTime = g.gameMode === 'race' ? 5000 : 3000;
        if (this.player.lastLapTime > minLapTime) {
          this.player.bestLapTime = Math.min(this.player.bestLapTime, this.player.lastLapTime);
          g.completePlayerLapTrace?.(this.player.lastLapTime, 'finish_line');
          this.player.lapStartTime = performance.now();
          this.player.lapStartDistance = this.getPlayerLapDistance();
          this.player.lapCount++;
          g.startPlayerLapTrace?.('finish_line');
          if (g.car && g.car.resetLapEnergy) {
            g.car.resetLapEnergy();
          }
          console.log(`Lap ${this.player.lapCount} completed: ${this.formatLapTime(this.player.lastLapTime)}`);

          // Check for race finish
          if (g.gameMode === 'race' && this.player.lapCount >= g.raceLaps && !g.raceFinished) {
            return true; // Signal race finished
          }
        } else {
          console.log(`Lap too short: ${Math.floor(this.player.lastLapTime)}ms (min: ${minLapTime}ms)`);
        }
      }
    }
    
    this.player.prevSignedDist = signedDist;
    return false;
  }

  /**
   * Check finish line crossing for AI driver
   */
  checkAIFinishLine(aiCar) {
    const g = this.game;
    if (!aiCar || !aiCar.physics || g.spectatorMode) return;

    const driverCode = aiCar.driverCode;
    this.initAIDriver(driverCode);
    const timing = this.aiDrivers.get(driverCode);

    const finishLine = g.track.getFinishLine ? g.track.getFinishLine() : null;
    const startPos = finishLine?.position || g.track.getStartPosition();
    const startAngle = finishLine?.angle ?? g.track.getStartAngle();
    const dx = aiCar.physics.position.x - startPos.x;
    const dz = aiCar.physics.position.z - startPos.z;
    const signedDist = g.track.getLineSignedDistance
      ? g.track.getLineSignedDistance('finish', aiCar.physics.position)
      : dx * Math.cos(startAngle) + dz * Math.sin(startAngle);

    if (timing.prevSignedDist === null) {
      timing.prevSignedDist = signedDist;
    }

    if (timing.prevSignedDist < 0 && signedDist >= 0) {
      const lateralDist = g.track.getLineLateralDistance
        ? g.track.getLineLateralDistance('finish', aiCar.physics.position)
        : Math.abs(-dx * Math.sin(startAngle) + dz * Math.cos(startAngle));
      if (lateralDist > 40) {
        timing.prevSignedDist = signedDist;
        return;
      }

      if (!timing.hasStartedLap) {
        timing.hasStartedLap = true;
        timing.lapStartTime = performance.now();
        aiCar.lapCount = 0;
      } else {
        const lapTime = performance.now() - timing.lapStartTime;
        const minLapTime = g.gameMode === 'race' ? 5000 : 3000;
        if (lapTime > minLapTime) {
          timing.lastLapTime = lapTime;
          timing.bestLapTime = Math.min(timing.bestLapTime, lapTime);
          timing.lapStartTime = performance.now();
          aiCar.lapCount++;
          aiCar.lastLapTime = lapTime;
          aiCar.bestLapTime = timing.bestLapTime;
          
          if (g.gameMode === 'race' && aiCar.lapCount >= g.raceLaps && !aiCar.physics.dnf) {
            aiCar.physics.dnf = true;
            aiCar.physics.dnfLap = aiCar.lapCount;
          }
        }
      }
    }
    timing.prevSignedDist = signedDist;
  }

  /**
   * Get sector for a distance along track
   */
  getSectorForDistance(distance) {
    const g = this.game;
    if (!g.racingLine || !g.racingLine.totalLength) return 1;
    
    const totalLength = g.racingLine.totalLength;
    const normalizedDist = ((distance % totalLength) + totalLength) % totalLength;
    const sector2 = g.track?.lines?.sector2;
    const sector3 = g.track?.lines?.sector3;
    if (sector2 && sector3) {
      const sourceLength = g.track?.length || totalLength;
      const scale = sourceLength > 0 ? totalLength / sourceLength : 1;
      if (normalizedDist < sector2.distance * scale) return 1;
      if (normalizedDist < sector3.distance * scale) return 2;
      return 3;
    }
    const sector = Math.floor((normalizedDist / totalLength) * 3) + 1;
    return Math.max(1, Math.min(3, sector));
  }

  /**
   * Get lap-relative sector for the current lap, starting at the supplied anchor.
   */
  getLapSectorForDistance(distance, lapStartDistance = 0) {
    const g = this.game;
    const totalLength = g.racingLine?.totalLength || g.track?.length || 0;
    if (!Number.isFinite(distance) || totalLength <= 0) return '?';

    const sourceLength = g.track?.length || totalLength;
    const scale = sourceLength > 0 ? totalLength / sourceLength : 1;
    const wrap = value => ((value % totalLength) + totalLength) % totalLength;
    const lapDistance = wrap(distance - lapStartDistance);

    const sector2 = g.track?.lines?.sector2;
    const sector3 = g.track?.lines?.sector3;
    if (sector2 && sector3) {
      const split2 = wrap((sector2.distance * scale) - lapStartDistance);
      const split3 = wrap((sector3.distance * scale) - lapStartDistance);
      const ordered = [split2, split3].sort((a, b) => a - b);
      if (lapDistance < ordered[0]) return 1;
      if (lapDistance < ordered[1]) return 2;
      return 3;
    }

    const splits = g.track?.sectorSplits || [];
    const split2 = splits.find(split => split.sector === 2);
    const split3 = splits.find(split => split.sector === 3);
    if (split2 && split3) {
      const s2 = wrap((split2.distance * scale) - lapStartDistance);
      const s3 = wrap((split3.distance * scale) - lapStartDistance);
      const ordered = [s2, s3].sort((a, b) => a - b);
      if (lapDistance < ordered[0]) return 1;
      if (lapDistance < ordered[1]) return 2;
      return 3;
    }

    return Math.min(3, Math.floor((lapDistance / totalLength) * 3) + 1);
  }

  /**
   * Get current sector for player
   */
  getCurrentSector() {
    const g = this.game;
    if (!g.racingLine || !g.car) return '?';
    
    const playerWaypoint = g.playerWaypoint ?? 0;
    const distance = g.getRaceLapDistance ? 
      g.getRaceLapDistance(playerWaypoint) : 
      (g.racingLine.cumulativeDistances[playerWaypoint] || 0);
    
    return this.getLapSectorForDistance(distance, this.player.lapStartDistance || 0);
  }

  /**
   * Update sector timing
   */
  updateSectorTiming() {
    const g = this.game;
    const now = performance.now();
    const lapStartTime = g.playerHasStartedLap ? g.lapStartTime : 0;
    const lapDistance = this.getPlayerLapDistance();
    const currentSector = this.getLapSectorForDistance(lapDistance, this.player.lapStartDistance || 0);

    // Reset sector timing if lap start time changed
    if (this.player.lapStartTime !== lapStartTime) {
      let previousSectorTimes = this.player.currentLapTimes || this.player.previousSectorTimes || [null, null, null];
      
      // If we have a completed lap, save sector times
      if (this.player.lapStartTime > 0 && g.lastLapTime > 0) {
        previousSectorTimes = this.player.currentLapTimes.slice();
        let totalTime = 0;
        for (const time of previousSectorTimes) {
          if (Number.isFinite(time)) totalTime += time;
        }
        // Fill in missing sector times
        for (let i = 0; i < previousSectorTimes.length; i++) {
          if (previousSectorTimes[i] === null) {
            const remainingTime = Math.max(0, g.lastLapTime - totalTime);
            previousSectorTimes[i] = remainingTime;
            this.gradeSectorTime(i, remainingTime);
            break;
          }
        }
      }

      this.player.lapStartTime = lapStartTime;
      this.player.currentSector = 1;
      this.player.lapStartDistance = lapDistance;
      this.player.sectorTimes = [null, null, null];
      this.player.currentLapTimes = previousSectorTimes.slice();
      this.player.currentColors = [null, null, null];
      this.player.bestSectorTimes = this.player.bestSectorTimes || [Infinity, Infinity, Infinity];
      this.player.previousSectorTimes = previousSectorTimes;
      this.player.completedElapsed = 0;
      this.player.lastDistance = lapDistance;
      this.player.sectorTimingUpdatedAt = now;
      g.sectorTiming = {
        lapStartTime,
        currentSector: this.player.currentSector,
        currentLapTimes: this.player.currentLapTimes.slice(),
        currentColors: this.player.currentColors.slice(),
        bestSectorTimes: this.player.bestSectorTimes.slice(),
        previousSectorTimes: this.player.previousSectorTimes.slice(),
        lapStartDistance: this.player.lapStartDistance,
        completedElapsed: this.player.completedElapsed,
        lastDistance: lapDistance,
        updatedAt: now,
      };
      return;
    }

    // Update sector progression
    if (g.lapState === 'racing' && g.playerHasStartedLap && currentSector !== '?' && currentSector > this.player.currentSector) {
      const elapsed = now - this.player.lapStartTime;
      for (let s = this.player.currentSector; s < currentSector; s++) {
        const sectorIdx = s - 1;
        if (this.player.sectorTimes[sectorIdx] === null) {
          const sectorTime = Math.max(0, elapsed - this.player.completedElapsed);
          this.player.sectorTimes[sectorIdx] = sectorTime;
          this.player.currentLapTimes[sectorIdx] = sectorTime;
          this.player.currentColors[sectorIdx] = this.gradeSectorTime(sectorIdx, sectorTime);
          this.player.completedElapsed += sectorTime;
          if (sectorIdx === 1) this.player.currentLapTimes[2] = null;
        }
      }
      this.player.currentSector = currentSector;
    }

    this.player.lastDistance = lapDistance;
    this.player.sectorTimingUpdatedAt = now;
    g.sectorTiming = {
      lapStartTime: this.player.lapStartTime,
      currentSector: this.player.currentSector,
      currentLapTimes: this.player.currentLapTimes.slice(),
      currentColors: this.player.currentColors.slice(),
      bestSectorTimes: this.player.bestSectorTimes.slice(),
      previousSectorTimes: this.player.previousSectorTimes.slice(),
      lapStartDistance: this.player.lapStartDistance,
      completedElapsed: this.player.completedElapsed,
      lastDistance: lapDistance,
      updatedAt: now,
    };
  }

  /**
   * Grade sector time (purple/green/yellow)
   */
  gradeSectorTime(sectorIdx, time) {
    const prevBest = this.player.bestSectorTimes[sectorIdx];
    const prevTime = this.player.previousSectorTimes[sectorIdx];

    if (!Number.isFinite(prevBest) || time < prevBest) {
      this.player.bestSectorTimes[sectorIdx] = time;
    }

    if (!Number.isFinite(prevTime)) return 'white';
    if (!Number.isFinite(prevBest) || time < prevBest) return 'purple';
    if (time < prevTime) return 'green';
    return 'yellow';
  }

  /**
   * Get player lap distance
   */
  getPlayerLapDistance() {
    const g = this.game;
    let wp = g.playerWaypoint ?? 0;
    
    if (g.car && g.racingLine && g.findNearestWaypoint) {
      wp = g.findNearestWaypoint(g.car.position.x, g.car.position.z, g.racingLine, wp || 0);
      g.playerWaypoint = wp;
    }
    
    return g.getRaceLapDistance ? 
      g.getRaceLapDistance(wp) : 
      (g.racingLine.cumulativeDistances[wp] || 0);
  }

  /**
   * Get timing data for player
   */
  getPlayerTiming() {
    return {
      lapCount: this.player.lapCount,
      lapStartTime: this.player.lapStartTime,
      lastLapTime: this.player.lastLapTime,
      bestLapTime: this.player.bestLapTime,
      hasStartedLap: this.player.hasStartedLap,
      sectorTimes: this.player.sectorTimes.slice(),
      currentLapTimes: this.player.currentLapTimes.slice(),
      bestSectorTimes: this.player.bestSectorTimes.slice(),
      currentSector: this.player.currentSector,
    };
  }

  /**
   * Get timing data for AI driver
   */
  getAITiming(driverCode) {
    return this.aiDrivers.get(driverCode) || null;
  }

  /**
   * Get best lap time for driver
   */
  getBestLap(driverCode) {
    if (driverCode === 'PLAYER' || !driverCode) {
      return this.player.bestLapTime;
    }
    const timing = this.aiDrivers.get(driverCode);
    return timing ? timing.bestLapTime : Infinity;
  }

  /**
   * Format lap time as M:SS.mmm
   */
  formatLapTime(ms) {
    if (!ms || ms === Infinity) return '--:--.---';
    const totalMs = Math.floor(ms);
    const minutes = Math.floor(totalMs / 60000);
    const seconds = Math.floor((totalMs % 60000) / 1000);
    const milliseconds = totalMs % 1000;
    return `${minutes}:${seconds.toString().padStart(2, '0')}.${milliseconds.toString().padStart(3, '0')}`;
  }

  /**
   * Format sector time as SS.s
   */
  formatSectorTime(ms) {
    if (!ms || ms === Infinity) return '--.-';
    return (ms / 1000).toFixed(1);
  }

  /**
   * Get sector color class
   */
  getSectorColorClass(color) {
    switch (color) {
      case 'purple': return '#b000ff';
      case 'green': return '#00c853';
      case 'yellow': return '#f4c20d';
      default: return '#303030';
    }
  }
}
