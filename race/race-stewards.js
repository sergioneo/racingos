const INVESTIGATION_DELAY_S = 15;

const PENALTY_SPECS = {
  pit_speeding:          { penaltyMs: 5000 },
  jump_start:            { penaltyMs: 5000 },
  track_limits_repeat:   { penaltyMs: 5000, warningsRequired: 5 },
  track_limits_shortcut: { penaltyMs: 5000 },
  collision_avoidable:   { penaltyMs: 5000, warningsRequired: 2 }, // 2 avoidable contacts → investigation
  collision:             { penaltyMs: 5000 },
  collision_severe:      { penaltyMs: 10000 },
};

export class RaceStewards {
  constructor(game) {
    this.game = game;
    this._cars = new Map();        // carId -> { penalties, warnings }
    this._investigating = [];      // active investigations
  }

  _state(carId) {
    if (!this._cars.has(carId)) {
      this._cars.set(carId, { penalties: [], warnings: new Map() });
    }
    return this._cars.get(carId);
  }

  report({ type, carId, data = {}, lapNumber = 0 }) {
    const spec = PENALTY_SPECS[type];
    if (!spec) return;
    const isPlayer = carId === 'player' || carId === 'PLAYER';
    const incidentData = { ...data, carId, isPlayer };

    // Dedupe: same incident type for the same car within 5 s → ignore
    const now = performance.now();
    const already = this._investigating.find(i => i.type === type && i.carId === carId);
    if (already && (now - already.reportedAt) < 5000) return;

    // Warn-before-penalty types accumulate warnings first
    if (spec.warningsRequired) {
      const state = this._state(carId);
      const count = (state.warnings.get(type) || 0) + 1;
      state.warnings.set(type, count);
      if (count < spec.warningsRequired) {
        this.game.raceEngineer?.emit('stewards.warning', { type, count, required: spec.warningsRequired }, {
          dedupeKey: `stewards.warning.${type}.${carId}.${count}`,
        });
        return;
      }
    }

    this._investigating.push({ type, carId, data: incidentData, lapNumber, penaltyMs: spec.penaltyMs, timer: INVESTIGATION_DELAY_S, reportedAt: now });

    this.game.raceEngineer?.emit('stewards.investigating', { type, data: incidentData }, {
      dedupeKey: `stewards.investigating.${type}.${carId}`,
    });
  }

  update(dt) {
    for (let i = this._investigating.length - 1; i >= 0; i--) {
      const item = this._investigating[i];
      item.timer -= dt;
      if (item.timer > 0) continue;

      this._state(item.carId).penalties.push({
        type: item.type,
        penaltyMs: item.penaltyMs,
        lapNumber: item.lapNumber,
        confirmedAt: performance.now(),
        served: false,
      });
      this._investigating.splice(i, 1);

      this.game.raceEngineer?.emit('stewards.penalty_confirmed', {
        type: item.type,
        penaltySeconds: item.penaltyMs / 1000,
      }, { dedupeKey: `stewards.confirmed.${item.type}.${item.carId}` });
    }
  }

  getPendingPenaltyMs(carId) {
    return (this._cars.get(carId)?.penalties ?? [])
      .filter(p => !p.served)
      .reduce((sum, p) => sum + p.penaltyMs, 0);
  }

  // Call when building final classification. Returns ms to add to the final time; marks penalties served.
  servePenalty(carId) {
    const state = this._cars.get(carId);
    if (!state) return 0;
    let total = 0;
    for (const p of state.penalties) {
      if (!p.served) { total += p.penaltyMs; p.served = true; }
    }
    return total;
  }

  getPenalties(carId) {
    return this._cars.get(carId)?.penalties ?? [];
  }

  getInvestigating(carId) {
    return this._investigating.filter(i => i.carId === carId);
  }

  reset() {
    this._cars.clear();
    this._investigating.length = 0;
  }
}
