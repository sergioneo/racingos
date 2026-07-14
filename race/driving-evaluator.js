// Driving evaluator: a per-frame state machine that watches the player through
// each corner (from a corner map) and detects mistakes — missed apex, ran wide,
// too slow, lockup. It emits one live coaching event per corner on exit and
// keeps per-lap results for an end-of-lap summary. Pure logic on scalar samples;
// the caller (RaceEngineer) computes the geometry and renders the messages.

const DEFAULTS = {
  apexWindowM: 7,    // closest approach to the apex point beyond this = missed apex
  wideDevM: 12,      // peak deviation from the line that counts as running wide
                     // (above a missed apex — essentially off-line / off-track)
  wheelsOffWide: 2,  // wheels off the track that counts as running wide
  slowKmh: 6,        // min speed under apex target that counts as slow
  brakeLockMin: 0.3, // brake input above which a lockup is attributed
  severity: { ran_wide: 5, missed_apex: 4, lockup: 3, slow: 2 },
};

export class DrivingEvaluator {
  constructor(cornerMap = [], config = {}) {
    this.corners = cornerMap;
    this.config = { ...DEFAULTS, ...config, severity: { ...DEFAULTS.severity, ...(config.severity || {}) } };
    this.active = null;       // { corner, acc }
    this.lapResults = [];
  }

  resetLap() {
    this.active = null;
    this.lapResults = [];
  }

  _cornerFor(wp) {
    for (const c of this.corners) {
      if (wp >= c.entryWp && wp <= c.exitWp) return c;
    }
    return null;
  }

  _startCorner(corner) {
    this.active = {
      corner,
      acc: {
        minApexDist: Infinity,
        maxDeviation: 0,
        minSpeedKmh: Infinity,
        refSpeedAtApexKmh: null,
        lockup: false,
        wheelsOffPeak: 0,
      },
    };
  }

  /**
   * Feed one frame. Returns a live coaching event when a corner finalises with
   * a mistake, otherwise null.
   */
  update(sample) {
    let event = null;
    const here = this._cornerFor(sample.wp);

    if (this.active && (here !== this.active.corner || sample.wp > this.active.corner.exitWp)) {
      event = this._finalize();
    }
    if (here && (!this.active || this.active.corner !== here)) {
      this._startCorner(here);
    }
    if (this.active) this._accumulate(sample);
    return event;
  }

  _accumulate(sample) {
    const a = this.active.acc;
    if (sample.apexDist < a.minApexDist) {
      a.minApexDist = sample.apexDist;
      if (Number.isFinite(sample.referenceSpeedKmh)) a.refSpeedAtApexKmh = sample.referenceSpeedKmh;
    }
    a.maxDeviation = Math.max(a.maxDeviation, sample.deviation || 0);
    if (Number.isFinite(sample.speedKmh)) a.minSpeedKmh = Math.min(a.minSpeedKmh, sample.speedKmh);
    if (sample.isLockingUp && (sample.brake || 0) > this.config.brakeLockMin) a.lockup = true;
    a.wheelsOffPeak = Math.max(a.wheelsOffPeak, sample.wheelsOff || 0);
  }

  // Finalise the active corner, record a result, return the primary live event.
  _finalize() {
    const { corner, acc } = this.active;
    this.active = null;
    const cfg = this.config;
    const issues = [];

    const ranWide = acc.wheelsOffPeak >= cfg.wheelsOffWide || acc.maxDeviation > cfg.wideDevM;
    if (ranWide) issues.push({ type: 'ran_wide', severity: cfg.severity.ran_wide });

    if (acc.minApexDist > cfg.apexWindowM) {
      issues.push({ type: 'missed_apex', severity: cfg.severity.missed_apex });
    }
    if (acc.lockup) issues.push({ type: 'lockup', severity: cfg.severity.lockup });

    const target = corner.apexTargetSpeedKmh || 0;
    const deficit = Math.round(target - acc.minSpeedKmh);
    if (!ranWide && target > 0 && Number.isFinite(acc.minSpeedKmh) && deficit > cfg.slowKmh) {
      const issue = { type: 'slow', severity: cfg.severity.slow, deficit };
      if (Number.isFinite(acc.refSpeedAtApexKmh)) {
        issue.vsBest = Math.round(acc.refSpeedAtApexKmh - acc.minSpeedKmh);
      }
      issues.push(issue);
    }

    issues.sort((a, b) => b.severity - a.severity);
    const primary = issues[0] || null;
    const result = {
      cornerIndex: corner.index,
      name: corner.name,
      clean: issues.length === 0,
      issues,
      primary,
      metrics: {
        minApexDist: acc.minApexDist,
        maxDeviation: acc.maxDeviation,
        minSpeedKmh: acc.minSpeedKmh,
      },
    };
    this.lapResults.push(result);
    return primary ? { ...primary, name: corner.name, corner } : null;
  }

  // Finalise any corner still in progress (call at lap end).
  flush() {
    return this.active ? this._finalize() : null;
  }

  // Per-lap results, worst (highest-severity) corners first.
  getLapSummary() {
    return [...this.lapResults].sort((a, b) => {
      const sa = a.primary?.severity || 0;
      const sb = b.primary?.severity || 0;
      return sb - sa;
    });
  }
}
