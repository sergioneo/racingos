/**
 * Flag Controller - Centralized race flag management
 * Handles yellow flags, blue flags, and safety car procedures
 */

// Dev logging for flag events. Off by default — a chaotic start (many crash deployments,
// blue flags to lapped cars) floods the console. Flip to true when debugging flags.
const FLAG_LOG = false;

export class FlagController {
  constructor(game) {
    this.game = game;
    
    // Yellow flag state
    this.yellowFlag = {
      type: null, // 'local', 'full', null
      sectors: new Set(), // affected sector indices for local yellows
      cause: null, // 'crash', 'stopped-car', 'debris'
      deployedAt: 0,
      incidentLocation: null,
      incidentLapDistance: null,
      incidentCar: null,
    };
    
    // Blue flag state (per car)
    this.blueFlags = new Map(); // carId -> { shownAt, fasterCar, acknowledged }
    
    // Incident tracking for automatic yellow flag deployment
    this.incidents = new Map(); // carId -> { stoppedAt, position, sector, lapDistance, zones, severity }
    
    // Configuration
    this.config = {
      yellow: {
        localSpeedLimit: 0.8,        // 80% of normal speed
        fullCourseSpeedLimit: 0.6,   // 60% of normal speed
        minStopTime: 0.4,            // Seconds near-stopped before yellow
        minSlowTime: 1.0,            // Seconds dangerously slow before yellow
        raceStartGraceTime: 2.0,     // Seconds after lights out before incident checks
        autoClearTime: 30.0,         // Seconds before auto-clear
        slowSpeedThreshold: 25,      // km/h below which a car is a rolling hazard
        clearSpeedThreshold: 40,     // km/h above which an undamaged car is safe again
        crashDamageThreshold: 12,    // Damage % to consider crashed
        crashSpeedThreshold: 45,     // km/h below which damaged car triggers yellow
        mobileClearDistance: 60,     // m a flagged car must travel to count as mobile (limping, not a stationary hazard) -> clear its yellow
        localWindowMeters: 120,      // Approximate span used when bucketing a local yellow
      },
      blue: {
        lapDifference: 1,            // Laps ahead to trigger blue
        checkInterval: 1000,         // ms between blue flag checks
        lastCheck: 0,
      },
    };
  }
  
  /**
   * Update flag controller - called every frame
   */
  update() {
    const now = performance.now();
    
    // Check for incidents that may require yellow flags
    this.checkIncidents();
    
    // Check for blue flag conditions
    if (now - this.config.blue.lastCheck > this.config.blue.checkInterval) {
      this.checkBlueFlags();
      this.config.blue.lastCheck = now;
    }
    
    // Auto-clear old yellows if incident resolved
    this.checkAutoClear();
  }
  
  /**
   * Reset all flags
   */
  reset() {
    this.yellowFlag = {
      type: null,
      sectors: new Set(),
      cause: null,
      deployedAt: 0,
      incidentLocation: null,
      incidentLapDistance: null,
      incidentCar: null,
    };
    this.blueFlags.clear();
    this.incidents.clear();
  }
  
  // ==================== YELLOW FLAG METHODS ====================
  
  /**
   * Check for incidents that require yellow flags
   */
  checkIncidents() {
    if (!this.game.racePositions || this.game.gameMode !== 'race') return;
    
    // Don't deploy yellows before race starts or during formation
    if (this.game.lapState !== 'racing') return;
    
    // Give the grid launch a short grace period, but do not mask lap-1
    // incidents for so long that traffic reaches a crash before flags appear.
    const raceTime = (performance.now() - (this.game.raceStartTime || 0)) / 1000;
    if (raceTime < this.config.yellow.raceStartGraceTime) return;
    
    const now = performance.now() / 1000; // Convert to seconds
    const carsToCheck = [];
    
    // Collect all cars (player + AI)
    if (this.game.car && !this.game.spectatorMode) {
      carsToCheck.push({
        car: this.game.car,
        entry: { type: 'player', lapCount: this.game.playerLapCount || 0 }
      });
    }
    
    for (const entry of this.game.racePositions) {
      if (entry.type === 'ai' && entry.car) {
        carsToCheck.push({ car: entry.car.physics, entry });
      }
    }
    
    // Check each car for incident conditions
    for (const { car, entry } of carsToCheck) {
      if (!car || !car.position) continue;
      if (this.isCarInActivePitStop(car, entry)) continue;

      const carId = car.id || car;

      // Car has been cleared by marshals — remove its incident entry so the
      // yellow flag can clear, then skip all further hazard checks.
      if (car.clearedFromTrack) {
        if (this.incidents.has(carId)) {
          this.incidents.delete(carId);
          this.rebuildYellowZones();
        }
        continue;
      }
      const speed = car.getSpeedKmh ? car.getSpeedKmh() : 0;
      const position = car.position;
      const damage = car.damage || 0;
      const lapDistance = this.getLapDistanceForPosition(position);
      
      // Check if car is stopped, dangerously slow, or damaged enough to be a hazard.
      const isStopped = speed < 5;
      const isSlowHazard = speed < this.config.yellow.slowSpeedThreshold;
      const isCrashed = damage > this.config.yellow.crashDamageThreshold &&
                        speed < this.config.yellow.crashSpeedThreshold;
      
      if (isStopped || isSlowHazard || isCrashed) {
        // A damaged car that keeps CIRCULATING (limping but still moving) is not
        // a stationary hazard. Once it has proven it is mobile, stop holding a
        // yellow for it — otherwise the yellow's own speed caps keep it under the
        // clear threshold forever (the self-sustaining roaming-yellow bug). The
        // exemption ends only if the car actually stops again (genuine hazard).
        if (car._yellowMobileExempt) {
          if (isStopped) {
            car._yellowMobileExempt = false;
          } else {
            if (this.incidents.has(carId)) {
              this.incidents.delete(carId);
              this.rebuildYellowZones();
            }
            continue;
          }
        }

        // Car is in incident state
        if (!this.incidents.has(carId)) {
          // New incident
          this.incidents.set(carId, {
            stoppedAt: now,
            position: { x: position.x, z: position.z },
            lastPos: { x: position.x, z: position.z },
            mobilePath: 0,
            sector: this.getSectorForPosition(position),
            lapDistance,
            zones: this.getYellowZonesForLapDistance(lapDistance),
            severity: isCrashed ? 'crash' : (isStopped ? 'stopped' : 'slow'),
            car: car,
            entry: entry,
          });
        } else {
          // Update existing incident
          const incident = this.incidents.get(carId);

          // Accumulate how far the car has travelled while flagged. A stationary
          // wreck accumulates ~0; a circulating limper accumulates quickly — once
          // it passes mobileClearDistance, treat it as mobile, drop the incident,
          // and exempt it until it stops again. Breaks the roaming-yellow loop.
          const moved = Math.hypot(position.x - incident.lastPos.x, position.z - incident.lastPos.z);
          incident.mobilePath += moved;
          incident.lastPos = { x: position.x, z: position.z };
          if (!isStopped && incident.mobilePath > this.config.yellow.mobileClearDistance) {
            car._yellowMobileExempt = true;
            this.incidents.delete(carId);
            this.rebuildYellowZones();
            continue;
          }

          incident.position = { x: position.x, z: position.z };
          incident.sector = this.getSectorForPosition(position);
          incident.lapDistance = lapDistance;
          incident.zones = this.getYellowZonesForLapDistance(lapDistance);
          if (isCrashed) {
            incident.severity = 'crash';
          } else if (isStopped && incident.severity !== 'crash') {
            incident.severity = 'stopped';
          }
          const stoppedDuration = now - incident.stoppedAt;
          
          // Deploy yellow flag if the hazard persists long enough. Damaged
          // cars deploy fastest; near-stopped cars should not wait multiple
          // seconds because following traffic is already arriving.
          const requiredStopTime =
            incident.severity === 'crash' ? 0.2 :
            incident.severity === 'stopped' ? this.config.yellow.minStopTime :
            this.config.yellow.minSlowTime;
          if (stoppedDuration > requiredStopTime) {
            const cause =
              incident.severity === 'crash' ? 'crash' :
              incident.severity === 'stopped' ? 'stopped-car' :
              'slow-car';
            this.deployLocalYellow(incident.sector, cause, incident.position, car, incident.lapDistance, incident.zones);
          }
        }
      } else {
        // Car is moving again - clear incident once it is safely back up to
        // speed. This hysteresis avoids yellow flag flapping around thresholds.
        if (this.incidents.has(carId) && speed > this.config.yellow.clearSpeedThreshold) {
          this.incidents.delete(carId);
          this.rebuildYellowZones();
        }
        // Fully recovered to racing pace — re-arm hazard detection.
        car._yellowMobileExempt = false;
      }
    }
    
    // Check for escalation to full course yellow
    this.checkYellowEscalation();
  }

  isCarInActivePitStop(car, entry) {
    const pitStopManager = this.game.pitStopManager;
    if (!pitStopManager) return false;

    const candidates = [];
    if (entry?.type === 'player') candidates.push('player');
    if (entry?.driverCode) candidates.push(entry.driverCode);
    if (entry?.car?.driverCode) candidates.push(entry.car.driverCode);
    if (car?.driverCode) candidates.push(car.driverCode);
    if (car?.id) candidates.push(car.id);

    for (const id of candidates) {
      const state = pitStopManager.getState?.(id);
      if (state && state.pitState && state.pitState !== 'RACING') return true;
    }

    return false;
  }
  
  /**
   * Deploy local yellow flag in a specific sector
   */
  deployLocalYellow(sector, cause, location, car = null, lapDistance = null, zones = null) {
    const zoneSet = zones instanceof Set
      ? new Set(zones)
      : new Set(Array.isArray(zones) ? zones : [sector]);

    // If full course yellow already active, don't add local
    if (this.yellowFlag.type === 'full') {
      return;
    }

    // Avoid restarting the timer for the same incident footprint.
    if (this.yellowFlag.type === 'local' && this.yellowFlag.sectors.size > 0) {
      const sameZones =
        this.yellowFlag.sectors.size === zoneSet.size &&
        [...zoneSet].every(zone => this.yellowFlag.sectors.has(zone));
      const sameLapDistance =
        Number.isFinite(lapDistance) && Number.isFinite(this.yellowFlag.incidentLapDistance)
          ? Math.abs(lapDistance - this.yellowFlag.incidentLapDistance) < 2
          : false;
      if (sameZones && sameLapDistance) {
        this.yellowFlag.incidentLocation = location;
        this.yellowFlag.incidentLapDistance = Number.isFinite(lapDistance) ? lapDistance : this.yellowFlag.incidentLapDistance;
        this.yellowFlag.incidentCar = car;
        return;
      }
    }

    if (FLAG_LOG) console.warn(`[FLAG] LOCAL YELLOW deployed in sector ${sector}, cause: ${cause}`);

    this.yellowFlag.type = 'local';
    this.yellowFlag.sectors = zoneSet;
    this.yellowFlag.cause = cause;
    this.yellowFlag.deployedAt = performance.now();
    this.yellowFlag.incidentLocation = location;
    this.yellowFlag.incidentLapDistance = Number.isFinite(lapDistance) ? lapDistance : null;
    this.yellowFlag.incidentCar = car;

    // Trigger HUD update
    if (this.game.hudManager) {
      this.game.hudManager.updateFlagDisplay();
    }
  }
  
  /**
   * Deploy full course yellow
   */
  deployFullCourseYellow(cause, location) {
    if (this.yellowFlag.type === 'full') return;
    
    if (FLAG_LOG) console.warn(`[FLAG] FULL COURSE YELLOW deployed, cause: ${cause}`);
    
    this.yellowFlag.type = 'full';
    this.yellowFlag.sectors.clear(); // Full course affects all sectors
    this.yellowFlag.cause = cause;
    this.yellowFlag.deployedAt = performance.now();
    this.yellowFlag.incidentLocation = location;
    this.yellowFlag.incidentLapDistance = this.getLapDistanceForPosition(location);
    
    // Trigger HUD update
    if (this.game.hudManager) {
      this.game.hudManager.updateFlagDisplay();
    }
  }
  
  /**
   * Check if yellow should escalate to full course
   */
  checkYellowEscalation() {
    if (this.yellowFlag.type === 'full') return;

    // Escalate when enough zones are simultaneously flagged (~25% of track, min 2).
    const zoneCount = this._getZoneCount();
    const escalationThreshold = Math.max(2, Math.ceil(zoneCount / 4));
    if (this.yellowFlag.sectors.size >= escalationThreshold) {
      this.deployFullCourseYellow('multiple-incidents', this.yellowFlag.incidentLocation);
      return;
    }
    
    // Escalate if any incident is a major crash
    for (const incident of this.incidents.values()) {
      if (incident.severity === 'crash') {
        const car = incident.car;
        if (car && car.damage > 60) {
          this.deployFullCourseYellow('major-crash', incident.position);
          return;
        }
      }
    }
  }
  
  /**
   * Check if yellow flags should be auto-cleared
   */
  checkAutoClear() {
    if (!this.yellowFlag.type) return;

    // If no active incidents remain, clear immediately.
    if (this.incidents.size === 0) {
      this.clearYellowFlags();
      return;
    }
    
    // Also auto-clear after timeout even if incidents remain (safety fallback)
    const now = performance.now();
    const elapsed = (now - this.yellowFlag.deployedAt) / 1000;
    if (elapsed > this.config.yellow.autoClearTime) {
      if (FLAG_LOG) console.warn('[FLAG] Auto-clearing yellow flag after timeout');
      this.clearYellowFlags();
    }
  }
  
  /**
   * Check if a sector should be cleared (no more incidents in that sector)
   */
  checkSectorClear(sector) {
    if (!this.yellowFlag.type || this.yellowFlag.type === 'full') return;
    this.rebuildYellowZones();
  }

  rebuildYellowZones() {
    if (!this.yellowFlag.type || this.yellowFlag.type === 'full') return;

    const zones = new Set();
    for (const incident of this.incidents.values()) {
      if (incident?.zones instanceof Set && incident.zones.size > 0) {
        for (const zone of incident.zones) zones.add(zone);
      } else if (Number.isFinite(incident?.sector)) {
        zones.add(incident.sector);
      }
    }

    this.yellowFlag.sectors = zones;
    if (zones.size === 0) {
      this.clearYellowFlags();
    } else if (this.game.hudManager) {
      this.game.hudManager.updateFlagDisplay();
    }
  }

  /**
   * Clear all yellow flags
   */
  clearYellowFlags() {
    if (!this.yellowFlag.type) return;
    
    if (FLAG_LOG) console.warn('[FLAG] Yellow flags cleared');
    
    this.yellowFlag.type = null;
    this.yellowFlag.sectors.clear();
    this.yellowFlag.cause = null;
    this.yellowFlag.deployedAt = 0;
    this.yellowFlag.incidentLocation = null;
    this.yellowFlag.incidentLapDistance = null;
    this.yellowFlag.incidentCar = null;
    
    // Trigger HUD update
    if (this.game.hudManager) {
      this.game.hudManager.updateFlagDisplay();
    }
  }
  
  /**
   * Get zone index for a world position by finding the nearest racing-line
   * waypoint and mapping its cumulative distance to a zone.
   *
   * Zone count is derived from track length (~250 m per zone, min 12).
   * This replaces the old hardcoded 3-sector split.
   */
  getSectorForPosition(position) {
    const rl = this.game.racingLine;
    if (!rl || !rl.waypoints || !rl.cumulativeDistances) return 0;

    const waypoints = rl.waypoints;
    const totalLength = rl.totalLength || 5000;
    const zoneCount = Math.max(12, Math.round(totalLength / 250));
    const x = position.x;
    const z = position.z;

    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      const dx = x - wp.x;
      const dz = z - wp.z;
      const d = dx * dx + dz * dz;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    const progress = rl.cumulativeDistances[bestIdx] / totalLength;
    return Math.min(zoneCount - 1, Math.floor(progress * zoneCount));
  }

  _getZoneCount() {
    const rl = this.game.racingLine;
    return rl ? Math.max(12, Math.round((rl.totalLength || 5000) / 250)) : 12;
  }
  
  /**
   * Check if yellow flag is active in a sector
   */
  isYellowInSector(sector) {
    if (!this.yellowFlag.type) return false;
    if (this.yellowFlag.type === 'full') return true;
    return this.yellowFlag.sectors.has(sector);
  }
  
  /**
   * Check if any yellow flag is active
   */
  isYellowActive() {
    return this.yellowFlag.type !== null;
  }
  
  /**
   * Check if full course yellow is active
   */
  isFullCourseYellow() {
    return this.yellowFlag.type === 'full';
  }
  
  /**
   * Get current yellow flag state
   */
  getYellowState() {
    return {
      type: this.yellowFlag.type,
      sectors: new Set(this.yellowFlag.sectors),
      cause: this.yellowFlag.cause,
      deployedAt: this.yellowFlag.deployedAt,
      incidentLocation: this.yellowFlag.incidentLocation,
      incidentLapDistance: this.yellowFlag.incidentLapDistance,
    };
  }

  getLapDistanceForPosition(position) {
    const rl = this.game?.racingLine;
    if (!rl?.waypoints?.length || !position) return null;

    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < rl.waypoints.length; i++) {
      const wp = rl.waypoints[i];
      const dx = position.x - wp.x;
      const dz = position.z - wp.z;
      const d = dx * dx + dz * dz;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }

    return this.game.getRaceLapDistance?.(bestIdx) ?? rl.cumulativeDistances?.[bestIdx] ?? null;
  }

  getYellowZonesForLapDistance(lapDistance, windowMeters = this.config.yellow.localWindowMeters) {
    const rl = this.game?.racingLine;
    if (!rl?.waypoints?.length || !Number.isFinite(lapDistance)) return new Set();

    const totalLength = rl.totalLength || 0;
    if (totalLength <= 0) return new Set();

    const zoneCount = this._getZoneCount();
    const zoneLength = totalLength / zoneCount;
    const wrap = value => ((value % totalLength) + totalLength) % totalLength;
    const center = wrap(lapDistance);
    const halfWindow = Math.max(15, (windowMeters || 0) * 0.5);
    const zones = new Set();

    for (let zone = 0; zone < zoneCount; zone++) {
      const zoneCenter = (zone + 0.5) * zoneLength;
      const delta = Math.abs(zoneCenter - center);
      const wrappedDelta = Math.min(delta, totalLength - delta);
      if (wrappedDelta <= halfWindow + zoneLength * 0.5) {
        zones.add(zone);
      }
    }

    if (zones.size === 0) {
      zones.add(Math.min(zoneCount - 1, Math.floor(center / zoneLength)));
    }

    return zones;
  }
  
  // ==================== BLUE FLAG METHODS ====================
  
  /**
   * Check for blue flag conditions
   */
  checkBlueFlags() {
    const positions = this.game.racePositions;
    if (!positions || positions.length < 2) return;
    
    // Don't check blue flags before race starts
    if (this.game.lapState !== 'racing') return;
    
    // Clear old blue flags
    const now = performance.now();
    for (const [carId, flag] of this.blueFlags.entries()) {
      if (now - flag.lastShown > 5000) { // 5 seconds without update
        this.blueFlags.delete(carId);
      }
    }
    
    // Check each car for blue flag conditions
    for (let i = 0; i < positions.length; i++) {
      const entry = positions[i];
      const car = entry.car || entry.physics;
      if (!car) continue;
      
      // Check if any car ahead has lapped this car
      for (let j = 0; j < i; j++) {
        const aheadEntry = positions[j];
        const lapDiff = aheadEntry.lapCount - entry.lapCount;
        
        if (lapDiff > this.config.blue.lapDifference) {
          // Car ahead has lapped this car
          this.issueBlueFlag(car, aheadEntry.car || aheadEntry.physics, aheadEntry);
          break;
        }
      }
    }
  }
  
  /**
   * Issue blue flag to a car
   */
  issueBlueFlag(car, fasterCar, fasterEntry) {
    const carId = car.id || car;
    
    if (!this.blueFlags.has(carId)) {
      if (FLAG_LOG) console.warn(`[FLAG] BLUE FLAG issued to ${carId}`);
      this.blueFlags.set(carId, {
        shownAt: performance.now(),
        lastShown: performance.now(),
        fasterCar: fasterCar,
        fasterEntry: fasterEntry,
        acknowledged: false,
      });
      
      // Trigger HUD update if it's the player
      if (car === this.game.car && this.game.hudManager) {
        this.game.hudManager.updateFlagDisplay();
      }
    } else {
      // Update existing flag
      const flag = this.blueFlags.get(carId);
      flag.lastShown = performance.now();
      flag.fasterCar = fasterCar;
      flag.fasterEntry = fasterEntry;
    }
  }
  
  /**
   * Clear blue flag for a car
   */
  clearBlueFlag(car) {
    const carId = car.id || car;
    if (this.blueFlags.has(carId)) {
      this.blueFlags.delete(carId);
      
      // Trigger HUD update if it's the player
      if (car === this.game.car && this.game.hudManager) {
        this.game.hudManager.updateFlagDisplay();
      }
    }
  }
  
  /**
   * Acknowledge blue flag (car is yielding)
   */
  acknowledgeBlueFlag(car) {
    const carId = car.id || car;
    const flag = this.blueFlags.get(carId);
    if (flag) {
      flag.acknowledged = true;
    }
  }
  
  /**
   * Check if car has blue flag
   */
  hasBlueFlag(car) {
    const carId = car.id || car;
    return this.blueFlags.has(carId);
  }
  
  /**
   * Get blue flag for a car
   */
  getBlueFlag(car) {
    const carId = car.id || car;
    return this.blueFlags.get(carId) || null;
  }
  
  /**
   * Get all active blue flags (for debugging)
   */
  getActiveBlueFlags() {
    return Array.from(this.blueFlags.entries()).map(([carId, flag]) => ({
      carId,
      ...flag,
    }));
  }
}
