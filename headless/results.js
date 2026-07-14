/** headless/results.js — getResults (classification + per-car summary + barrier export), HeadlessSimulator mixin (verbatim). */

import { getMandatoryPitPenaltyMs } from '../race/race-strategy.js';

export function getResults() {
    const results = [];

    // AI results
    for (const aiCar of this.aiDrivers) {
      const pos = this.racePositions.findIndex(e => e.car === aiCar) + 1;
      const hits = this.wallHits.get(aiCar.driverCode) || [];
      const resc = this.rescues.get(aiCar.driverCode) || [];
      const collisions = this.carCollisions.get(aiCar.driverCode) || [];
      const stewardPenaltyMs = this.raceStewards?.servePenalty(aiCar.driverCode) ?? 0;
      const mandatoryPenaltyMs = getMandatoryPitPenaltyMs(
        this.raceStrategy,
        this.options.maxLaps,
        this.pitStopManager?.getState(aiCar.driverCode)?.totalStops || 0
      );
      const penaltyMs = aiCar.finishPenaltyMs ?? (stewardPenaltyMs + mandatoryPenaltyMs);
      const finishTimeMs = aiCar.finishTimeMs ?? ((this.time * 1000) + penaltyMs);
      results.push({
        position: pos,
        driver: aiCar.driverCode,
        team: aiCar.teamName,
        laps: aiCar.lapCount,
        totalTime: finishTimeMs,
        bestLap: aiCar.bestLapTime,
        flyingLap: !!this.options.flyingLap,
        flyingLapPhase: aiCar.flyingLapPhase,
        timedLapStartTime: aiCar.timedLapStartTime,
        warmupDuration: aiCar.warmupDuration,
        penaltyMs,
        effectiveFinishTimeMs: finishTimeMs,
        maxSpeed: aiCar.maxSpeed,
        totalDistance: aiCar.totalDistance,
        damage: Math.round(aiCar.physics.damage || 0),
        wallHits: hits.length,
        rescues: resc.length,
        carCollisions: collisions.length,
        wallHitDetails: hits,
        rescueDetails: resc,
        carCollisionDetails: collisions,
        dnf: aiCar.physics.dnf || false,
        dnfLap: aiCar.physics.dnfLap || 0,
        dnfReason: aiCar.physics.dnfReason || '',
        dnfDetail: aiCar.physics.getDNFDetail ? aiCar.physics.getDNFDetail() : '',
        bestLapSectors: aiCar.bestLapSectors || null,
        bestSectors: aiCar.bestSectors || null,
        lapHistory: aiCar.lapHistory || [],
      });
    }
    
    // Sort results by classification rules:
    // 1. Finishers (completed max laps) sorted by position
    // 2. DNFs sorted by laps completed (descending), then by total distance
    results.sort((a, b) => {
      // Both finished - sort by position
      if (!a.dnf && !b.dnf) {
        const aTime = Number.isFinite(a.effectiveFinishTimeMs) ? a.effectiveFinishTimeMs : Infinity;
        const bTime = Number.isFinite(b.effectiveFinishTimeMs) ? b.effectiveFinishTimeMs : Infinity;
        if (aTime !== bTime) return aTime - bTime;
        return a.position - b.position;
      }
      // One finished, one DNF - finisher comes first
      if (!a.dnf && b.dnf) return -1;
      if (a.dnf && !b.dnf) return 1;
      // Both DNF - sort by laps completed (more laps = better), then by distance
      if (a.laps !== b.laps) {
        return b.laps - a.laps;
      }
      return b.totalDistance - a.totalDistance;
    });
    
    // Update positions after sorting
    results.forEach((r, i) => {
      r.position = i + 1;
    });
    
    // Include barrier collider positions for debug visualization
    const barriers = this.track.barrierColliders;
    const barrierData = barriers ? {
      left: barriers.left.map(b => ({ x: +b.x.toFixed(1), z: +b.z.toFixed(1) })),
      right: barriers.right.map(b => ({ x: +b.x.toFixed(1), z: +b.z.toFixed(1) })),
    } : null;

    return {
      track: this.trackId,
      mode: this.options.gameMode,
      flyingLap: !!this.options.flyingLap,
      damageMode: this.options.damageMode,
      duration: this.time,
      frames: this.frame,
      results,
      events: this.events,
      telemetry: this.telemetry,
      barriers: barrierData,
    };
}
