/** headless/lap-timing.js — handleLapCrossing, getRaceProgress, updatePositions, HeadlessSimulator mixin (verbatim). */

import { getMandatoryPitPenaltyMs } from '../race/race-strategy.js';

export function handleLapCrossing(aiCar, source) {
    // Start-line and waypoint fallback detection can fire on the same crossing.
    if (this.time - (aiCar.lastLapTransitionTime ?? -Infinity) < 1.0) return;

    if (this.options.flyingLap) {
      if (!aiCar.hasStartedLap) {
        aiCar.hasStartedLap = true;
        aiCar.flyingLapPhase = 'warmup';
        aiCar.warmupStartTime = this.time;
        aiCar.lapStartTime = this.time;
        aiCar.lastLapTransitionTime = this.time;
        this.events.push({
          time: this.time,
          type: 'flying_lap_warmup_started',
          driver: aiCar.driverCode,
          source,
        });
        return;
      }

      if (aiCar.flyingLapPhase !== 'timed') {
        aiCar.flyingLapPhase = 'timed';
        aiCar.timedLapStartTime = this.time;
        aiCar.warmupDuration = aiCar.warmupStartTime != null
          ? this.time - aiCar.warmupStartTime
          : null;
        aiCar.lapStartTime = this.time;
        aiCar.lastLapTransitionTime = this.time;
        this.events.push({
          time: this.time,
          type: 'flying_lap_started',
          driver: aiCar.driverCode,
          source,
          warmupDuration: aiCar.warmupDuration,
        });
        return;
      }
    } else if (!aiCar.hasStartedLap) {
      aiCar.hasStartedLap = true;
      aiCar.lapStartTime = this.time;
      aiCar.lastLapTransitionTime = this.time;
      return;
    }

    const lapTime = this.time - aiCar.lapStartTime;
    // Minimum lap time validation (5 seconds)
    if (lapTime > 5.0) {
      aiCar.lapCount++;
      aiCar.lastLapTime = lapTime;
      aiCar.lapStartTime = this.time;
      aiCar.lastLapTransitionTime = this.time;
      // Reset ERS lap energy budget
      if (aiCar.physics && aiCar.physics.resetLapEnergy) {
        aiCar.physics.resetLapEnergy();
      }

      // Compute and store sector times for this lap
      const sectorSplits = this.track.sectorSplits;
      let lapSectors = null;
      if (sectorSplits && sectorSplits.length >= 2 &&
          aiCar.sectorSplitTimes[0] > 0 && aiCar.sectorSplitTimes[1] > 0) {
        const s1 = aiCar.sectorSplitTimes[0];
        const s2 = aiCar.sectorSplitTimes[1] - aiCar.sectorSplitTimes[0];
        const s3 = lapTime - aiCar.sectorSplitTimes[1];
        if (s1 > 0 && s2 > 0 && s3 > 0) {
          lapSectors = { s1, s2, s3 };
          aiCar.lastLapSectors = lapSectors;
          if (!aiCar.lapHistory) aiCar.lapHistory = [];
          const tw = aiCar.physics.tireWear;
          const wearAvg = tw ? +(tw.reduce((a, b) => a + b, 0) / tw.length).toFixed(1) : null;
          aiCar.lapHistory.push({ lap: aiCar.lapCount + 1, lapTime, s1, s2, s3, wearPct: wearAvg });
          if (!aiCar.bestSectors) {
            aiCar.bestSectors = { ...lapSectors };
          } else {
            if (s1 < aiCar.bestSectors.s1) aiCar.bestSectors.s1 = s1;
            if (s2 < aiCar.bestSectors.s2) aiCar.bestSectors.s2 = s2;
            if (s3 < aiCar.bestSectors.s3) aiCar.bestSectors.s3 = s3;
          }
        }
      }
      // Reset sector tracking for next lap
      aiCar.currentSectorIdx = 0;
      aiCar.sectorCheckDist = -1;
      aiCar.sectorSplitTimes = [0, 0];

      if (!aiCar.bestLapTime || aiCar.lastLapTime < aiCar.bestLapTime) {
        aiCar.bestLapTime = aiCar.lastLapTime;
        if (lapSectors) aiCar.bestLapSectors = { ...lapSectors };
        this.events.push({
          time: this.time,
          type: 'fastest_lap',
          driver: aiCar.driverCode,
          lapTime: aiCar.lastLapTime,
          source,
        });
      }

      if (this.options.gameMode === 'race' && aiCar.lapCount >= this.options.maxLaps && aiCar.finishTimeMs == null) {
        const stewardPenaltyMs = this.raceStewards?.servePenalty(aiCar.driverCode) ?? 0;
        const mandatoryPenaltyMs = getMandatoryPitPenaltyMs(
          this.raceStrategy,
          this.options.maxLaps,
          this.pitStopManager?.getState(aiCar.driverCode)?.totalStops || 0
        );
        const penaltyMs = stewardPenaltyMs + mandatoryPenaltyMs;
        aiCar.finishPenaltyMs = penaltyMs;
        aiCar.finishTimeMs = (this.time * 1000) + penaltyMs;
        this.raceManager?.noteRaceFinisher?.({
          type: 'ai',
          car: aiCar,
          driverCode: aiCar.driverCode,
          penaltyMs,
        });
      }
    }
}

export function getRaceProgress(lapCount, waypoint, hasStartedLap) {
    const totalLength = this.racingLine?.totalLength || 0;
    let dist = this.racingLine?.cumulativeDistances?.[waypoint] || 0;
    if (
      this.options.gameMode === 'race' &&
      (lapCount || 0) === 0 &&
      !hasStartedLap &&
      totalLength > 0 &&
      dist > totalLength * 0.5
    ) {
      dist -= totalLength;
    }
    return (lapCount || 0) * totalLength + dist;
}
  
export function updatePositions() {
    if (!this.racingLine) return;
    
    const entries = [];
    const n = this.racingLine.waypoints.length;
    const threshold = Math.floor(n * 0.1);
    
    // AI cars
    for (const aiCar of this.aiDrivers) {
      const wp = aiCar.ai.currentWaypoint;
      
      // Waypoint fallback is valid only on legacy tracks where waypoint zero is
      // still the finish line. Authored tracks use the semantic finish line.
      if (!aiCar.prevWaypoint) aiCar.prevWaypoint = 0;
      if (!this.track.hasAuthoredFinishLine?.() && aiCar.prevWaypoint > n - threshold && wp < threshold) {
        this.handleLapCrossing(aiCar, 'waypoint');
      }
      aiCar.prevWaypoint = wp;
      
      const progress = aiCar.physics.dnf ? -1 : this.getRaceProgress(aiCar.lapCount, wp, aiCar.hasStartedLap);
      entries.push({
        type: 'ai',
        progress,
        lapCount: aiCar.lapCount,
        driverCode: aiCar.driverCode,
        car: aiCar
      });
    }
    
    entries.sort((a, b) => b.progress - a.progress);
    this.racePositions = entries;
}
  
