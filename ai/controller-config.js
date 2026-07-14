/**
 * ai/controller-config.js — default AIDriver tuning config, the per-track deep-merge
 * (mergeConfig), and the lateral-G cornering-speed limit (runtimeCorneringLimit).
 * Extracted verbatim from controller.js (pure functions/data). Behaviour-preserving.
 */

export const DEFAULT_CONTROLLER_CONFIG = {
  lateralG: { conservBase: 23, conservRange: 15, normalBase: 24, normalRange: 16 },
  cornerLimits: {
    hairpinExit: { nearWall: 9.5, open: 12.5 },
    hairpin: { nearWall: 16, open: 20 },
    chicane: { nearWall: 16, open: 21 },
    highWallRiskScale: 0.12,
  },
  brakingMargins: { chicane: 1.03, hairpin: 1.05, curve: 1.02 },
  wallRiskBraking: 0.92,
  decel: { base: 30, aeroScale: 25 },
  cornerMultipliers: {
    chicane: { nearWall: 0.97, open: 0.99 },
    hairpin: { nearWall: 0.97, open: 0.99 },
    lateApex: { nearWall: 0.98, open: 0.99 },
    sweeper: { nearWall: 1.0, open: 1.02 },
    medium: { nearWall: 0.99, open: 1.0 },
  },
  riskPace: 0.04,
  closeWallLimit: { nearWall: 6, open: 4 },
  lookahead: {
    min: 25,
    max: 90,
    speedScale: 0.9,
    curvatureScale: 15,
    curvatureMinScale: 0.75,
    sweeperScale: 1.2,
    wallRiskThreshold: 0.45,
    nearWallScale: 1.0,
  },
  frictionCircle: { base: 0.45, wallScale: 0.4 },
  throttleSlew: { base: 0.10, wallScale: 0.04 },
  exitCap: { wallScale: 0.2, riskyBase: 0.4, openBase: 0.45 },
  wallRiskyPerWaypoint: false,
  deviationThresholds: [8, 15, 25],
  cornerEntryThresholds: [12.0, 9.0],
};

export function mergeConfig(defaults, overrides) {
  if (!overrides) return defaults;
  const result = {};
  for (const key of Object.keys(defaults)) {
    if (overrides[key] === undefined) { result[key] = defaults[key]; continue; }
    if (typeof defaults[key] === 'object' && defaults[key] !== null && !Array.isArray(defaults[key])) {
      result[key] = mergeConfig(defaults[key], overrides[key]);
    } else {
      result[key] = overrides[key];
    }
  }
  for (const key of Object.keys(overrides)) {
    if (result[key] === undefined) {
      result[key] = overrides[key];
    }
  }
  return result;
}

export function runtimeCorneringLimit(curvature, meta, conservative, cfg) {
  const c = Math.max(Math.abs(curvature || 0), 0.0005);
  const nearWall = (meta?.wallRisk || 0) > 0.08;
  const lg = cfg.lateralG;
  let lateralG = conservative
    ? lg.conservBase + lg.conservRange / (1 + c * 50)
    : lg.normalBase + lg.normalRange / (1 + c * 50);

  const cl = cfg.cornerLimits;
  if (meta?.wallRisk > 0.4) {
    lateralG *= 1 - meta.wallRisk * cl.highWallRiskScale;
  }

  return Math.sqrt(lateralG / c);
}
