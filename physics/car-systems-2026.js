// ============================================================================
// CarSystems2026 — energy core
// ============================================================================
// Battery-centred 2026 power-unit model. This module owns the *decisions* about
// how much electrical power to deploy or harvest given the driving state and the
// selected deploy mode. The force/integration math in physics.js delegates here
// so the energy strategy can be developed and tested independently of the plant
// (mirrors the existing racing-line / racecraft separation).
//
// Pure functions only — no per-car mutable state lives here. Callers hold the
// SOC and feed it back in via integrateBattery().

// Deploy modes. MEDIUM is the default race-pace state; battery participates in
// baseline lap time, not just attack moments.
export const DEPLOY_MODES = Object.freeze({
  OFF: 'OFF',           // no deployment
  RECHARGE: 'RECHARGE', // actively harvest (lift-and-coast / braking), no deploy; locks out straight aero
  MEDIUM: 'MEDIUM',     // normal race-pace deployment (default)
  BOOST: 'BOOST',       // extra deploy for attack / defence
  OVERTAKE: 'OVERTAKE', // entitlement-gated maximum deploy (DRS replacement)
});

// 2026 energy targets. These are starting points for Phase 7 tuning; the unit
// tests assert relationships and gating behaviour rather than over-fitting the
// exact magnitudes.
export const ENERGY_2026 = Object.freeze({
  MGU_K_MAX_KW: 350,          // 2026-spec peak electric — MGU-K is now central to pace
  DEPLOY_MEDIUM_KW: 120,      // baseline race-pace deploy (in corners / general)
  DEPLOY_STRAIGHT_KW: 250,    // MEDIUM ramps to this with Straight aero engaged (top speed from electricity)
  DEPLOY_BOOST_KW: 250,       // attack / defend
  DEPLOY_OVERTAKE_KW: 350,    // overtake entitlement (max MGU-K)

  HARVEST_BRAKE_KW: 500,      // strong 2026-class regen under braking (× brake input)
  HARVEST_LIFT_KW: 120,       // intentional lift-and-coast recharge
  HARVEST_PARTTHROTTLE_KW: 60,// part-throttle recharge
  PASSIVE_COAST_KW: 80,       // incidental coast harvest in non-recharge modes

  BATTERY_CAPACITY_KWH: 4.0,  // larger 2026 store so SOC drives baseline pace

  DEPLOY_MIN_PCT: 5,          // at/below this SOC%, no deploy at all (hard clip)
  CLIP_START_PCT: 15,         // below this SOC%, deploy scales down linearly (clip band)

  // MEDIUM-only SOC governor. The default race mode self-limits its deploy as SOC
  // falls toward MEDIUM_GOV_MIN_PCT so the battery settles into a usable steady
  // state instead of draining to the clip floor in ~2 laps. ATTACK modes
  // (BOOST/OVERTAKE) bypass the governor and may drain into the clip band.
  MEDIUM_GOV_MIN_PCT: 35,     // at/below this SOC%, MEDIUM stops deploying (lets harvest refill)
  MEDIUM_GOV_FULL_PCT: 75,    // at/above this SOC%, MEDIUM deploys at full strength

  ON_POWER_THROTTLE: 0.2,     // throttle above this counts as "on power"
  COAST_THROTTLE_MAX: 0.2,    // throttle below this counts as coasting
  BRAKE_THRESHOLD: 0.1,       // brake above this counts as braking
  MIN_HARVEST_SPEED_KMH: 10,  // no regen below this speed
});

const DEPLOY_BY_MODE = {
  [DEPLOY_MODES.OFF]: () => 0,
  [DEPLOY_MODES.RECHARGE]: () => 0,
  [DEPLOY_MODES.MEDIUM]: (c) => c.DEPLOY_MEDIUM_KW,
  [DEPLOY_MODES.BOOST]: (c) => c.DEPLOY_BOOST_KW,
  [DEPLOY_MODES.OVERTAKE]: (c) => c.DEPLOY_OVERTAKE_KW,
};

// Linear deploy de-rate as the battery approaches empty (battery "clipping").
// Universal: applies to every deploy mode.
function batteryClip(pct, c) {
  if (pct <= c.DEPLOY_MIN_PCT) return 0;
  if (pct >= c.CLIP_START_PCT) return 1;
  return (pct - c.DEPLOY_MIN_PCT) / (c.CLIP_START_PCT - c.DEPLOY_MIN_PCT);
}

// MEDIUM-only SOC governor: scales deploy from full (at MEDIUM_GOV_FULL_PCT) down
// to zero (at/below MEDIUM_GOV_MIN_PCT). This is what makes the default race mode
// sustainable — it backs off deploy so harvest can refill, parking SOC in a
// usable band rather than collapsing to the clip floor. Attack modes skip this.
function mediumGovernor(pct, c) {
  if (pct >= c.MEDIUM_GOV_FULL_PCT) return 1;
  if (pct <= c.MEDIUM_GOV_MIN_PCT) return 0;
  return (pct - c.MEDIUM_GOV_MIN_PCT) / (c.MEDIUM_GOV_FULL_PCT - c.MEDIUM_GOV_MIN_PCT);
}

// Given the driving state and selected deploy mode, return the electrical power
// flow for this tick: { deployKW, harvestKW }. Deploy and harvest are mutually
// exclusive by construction (you cannot be on-power and braking/recharging).
export function computeEnergyFlow(state, config = ENERGY_2026) {
  const c = config;
  const { deployMode, speedKmh = 0, throttle = 0, brake = 0, batteryPct = 0, straightAero = false } = state;

  const braking = brake > c.BRAKE_THRESHOLD;
  const onPower = throttle > c.ON_POWER_THROTTLE && !braking;
  const coasting = throttle < c.COAST_THROTTLE_MAX && !braking;
  const fastEnough = speedKmh > c.MIN_HARVEST_SPEED_KMH;

  // --- Deploy ---
  let deployKW = 0;
  if (onPower) {
    let base = (DEPLOY_BY_MODE[deployMode] || (() => 0))(c);
    // In MEDIUM, engaging Straight aero ramps deployment up so top speed comes
    // from electrical deployment on the straight rather than unrealistic low drag.
    if (deployMode === DEPLOY_MODES.MEDIUM && straightAero) base = c.DEPLOY_STRAIGHT_KW;
    // Universal clip applies to all modes; the SOC governor additionally throttles
    // MEDIUM so the default race mode stays sustainable.
    const govern = deployMode === DEPLOY_MODES.MEDIUM ? mediumGovernor(batteryPct, c) : 1;
    deployKW = Math.min(base, c.MGU_K_MAX_KW) * batteryClip(batteryPct, c) * govern;
  }

  // --- Harvest ---
  let harvestKW = 0;
  if (fastEnough) {
    if (braking) {
      harvestKW = c.HARVEST_BRAKE_KW * brake;
    } else if (deployMode === DEPLOY_MODES.RECHARGE) {
      harvestKW = coasting ? c.HARVEST_LIFT_KW : c.HARVEST_PARTTHROTTLE_KW;
    } else if (coasting) {
      harvestKW = c.PASSIVE_COAST_KW;
    }
  }

  return { deployKW, harvestKW };
}

// Integrate one tick of energy flow into the state-of-charge (kWh), clamped to
// [0, capacity]. dt in seconds.
export function integrateBattery(socKWh, flow, dt, capacityKWh = ENERGY_2026.BATTERY_CAPACITY_KWH) {
  const deltaKWh = (flow.harvestKW - flow.deployKW) * dt / 3600;
  return Math.max(0, Math.min(capacityKWh, socKWh + deltaKWh));
}

// The central 2026 tension: intentional recharge (RECHARGE mode, or an explicit
// lift-recharge intent in any mode) disables straight / low-drag active aero, so
// the driver must choose between straight-line aero efficiency and battery
// recovery. Returns true when straight aero must be locked out.
export function shouldDisableStraightAero(deployMode, liftRecharging = false) {
  return deployMode === DEPLOY_MODES.RECHARGE || liftRecharging === true;
}

// ============================================================================
// CarSystems2026 — active aero
// ============================================================================
// Two-mode active aero. CORNERING is the default (high downforce, high drag,
// full cornering authority). STRAIGHT trades downforce + cornering authority for
// low drag, and is only available under verified-safe conditions or inside an
// authored active-aero zone. Aero affects drag, downforce AND front/rear balance.

export const AERO_MODES_2026 = Object.freeze({
  CORNERING: 'CORNERING',
  STRAIGHT: 'STRAIGHT',
});

export const AERO_2026 = Object.freeze({
  MODES: {
    // frontBalanceShift: signed shift of front aero share (negative = rearward,
    // which adds high-speed stability when shedding downforce on a straight).
    CORNERING: { dragMult: 1.0, downforceMult: 1.0, frontBalanceShift: 0.0 },
    STRAIGHT: { dragMult: 0.55, downforceMult: 0.45, frontBalanceShift: -0.04 },
  },
  BRAKE_GATE: 0.1,          // brake above this blocks STRAIGHT
  STEER_GATE: 0.35,         // |steer| fraction above this (heavy steering) blocks STRAIGHT
  MIN_SPEED_KMH: 140,       // below this, STRAIGHT is not worth it
  CURVATURE_GATE: 0.012,    // upcoming curvature below this is "safe" for STRAIGHT
  TRANSITION_SPEED: 5.0,    // 1/s, ~200 ms full transition
});

// Choose the aero mode from the current driving state. STRAIGHT requires ALL
// safety gates to pass; any failure falls back to CORNERING. An authored zone
// (inZone) substitutes for the curvature gate but does not bypass the others.
export function selectAeroMode(state, config = AERO_2026) {
  const {
    brake = 0,
    steer = 0,
    speedKmh = 0,
    maxUpcomingCurvature = 0,
    inZone = false,
    disableStraight = false,
    gripOk = true,
  } = state;

  if (disableStraight) return AERO_MODES_2026.CORNERING;     // recharge lock-out
  if (!gripOk) return AERO_MODES_2026.CORNERING;             // unsafe (wet / low grip)
  if (brake > config.BRAKE_GATE) return AERO_MODES_2026.CORNERING;
  if (Math.abs(steer) > config.STEER_GATE) return AERO_MODES_2026.CORNERING;
  if (speedKmh < config.MIN_SPEED_KMH) return AERO_MODES_2026.CORNERING;

  const curvatureSafe = inZone || maxUpcomingCurvature < config.CURVATURE_GATE;
  if (!curvatureSafe) return AERO_MODES_2026.CORNERING;

  return AERO_MODES_2026.STRAIGHT;
}

// Interpolated aero factors for a transition value in [0,1] (0 = CORNERING,
// 1 = STRAIGHT). Returns { dragMult, downforceMult, frontBalanceShift }.
export function aeroFactors(transition, config = AERO_2026) {
  const t = Math.max(0, Math.min(1, transition));
  const s = config.MODES.STRAIGHT;
  return {
    dragMult: 1 + t * (s.dragMult - 1),
    downforceMult: 1 + t * (s.downforceMult - 1),
    frontBalanceShift: t * s.frontBalanceShift,
  };
}

// Advance the smoothed aero transition (0..1) toward the target mode. dt seconds.
export function advanceAeroTransition(current, targetMode, dt, config = AERO_2026) {
  const target = targetMode === AERO_MODES_2026.STRAIGHT ? 1 : 0;
  const next = current + (target - current) * Math.min(1, dt * config.TRANSITION_SPEED);
  return Math.max(0, Math.min(1, next));
}
