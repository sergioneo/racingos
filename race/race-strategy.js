const STRATEGY_DEFS = {
  balanced: {
    label: 'Balanced',
    description: 'Default race plan with flexible pit timing and medium tire preference.',
    paceMode: 'balanced',
    paceMultiplier: 1.0,
    wearThreshold: 65,
    damageThreshold: 45,
    minLapsBeforePit: 2,
    minLapsRemaining: 2,
    maxStops: 1,
    mandatoryStopPenaltyMs: 30000,
    preferredDryCompounds: ['MEDIUM', 'HARD', 'SOFT'],
    preferredWetCompounds: ['INTER', 'WET'],
  },
  attack: {
    label: 'Attack',
    description: 'Earlier pit windows and softer tire preference for short-stint pace.',
    paceMode: 'attack',
    paceMultiplier: 1.015,
    wearThreshold: 58,
    damageThreshold: 40,
    minLapsBeforePit: 1,
    minLapsRemaining: 1,
    maxStops: 1,
    mandatoryStopPenaltyMs: 30000,
    preferredDryCompounds: ['SOFT', 'MEDIUM', 'HARD'],
    preferredWetCompounds: ['INTER', 'WET'],
  },
  conserve: {
    label: 'Conserve',
    description: 'Longer stints, later stops and harder compounds for race stability.',
    paceMode: 'conserve',
    paceMultiplier: 0.985,
    wearThreshold: 72,
    damageThreshold: 50,
    minLapsBeforePit: 3,
    minLapsRemaining: 2,
    maxStops: 1,
    mandatoryStopPenaltyMs: 30000,
    preferredDryCompounds: ['HARD', 'MEDIUM', 'SOFT'],
    preferredWetCompounds: ['INTER', 'WET'],
  },
  damage_control: {
    label: 'Damage Control',
    description: 'Priority recovery plan that pits early when the car is hurt.',
    paceMode: 'damage_control',
    paceMultiplier: 0.97,
    wearThreshold: 62,
    damageThreshold: 28,
    minLapsBeforePit: 1,
    minLapsRemaining: 1,
    maxStops: 2,
    mandatoryStopPenaltyMs: 30000,
    preferredDryCompounds: ['HARD', 'MEDIUM', 'SOFT'],
    preferredWetCompounds: ['INTER', 'WET'],
  },
};

export const RACE_STRATEGY_ORDER = Object.keys(STRATEGY_DEFS);

export function getRaceStrategyPreset(id = 'balanced') {
  return STRATEGY_DEFS[id] || STRATEGY_DEFS.balanced;
}

export function getRaceStrategyOptions() {
  return RACE_STRATEGY_ORDER.map(id => ({
    id,
    ...STRATEGY_DEFS[id],
  }));
}

export function normalizeRaceStrategy(strategy = null) {
  if (typeof strategy === 'string') {
    const preset = getRaceStrategyPreset(strategy);
    return { id: strategy in STRATEGY_DEFS ? strategy : 'balanced', ...preset };
  }

  if (strategy && typeof strategy === 'object') {
    const base = getRaceStrategyPreset(strategy.id || strategy.preset || 'balanced');
    return {
      id: strategy.id || strategy.preset || 'balanced',
      ...base,
      ...strategy,
    };
  }

  return { id: 'balanced', ...STRATEGY_DEFS.balanced };
}

export function getSessionRaceStrategy(strategy = null, raceLaps = 0) {
  const normalized = normalizeRaceStrategy(strategy);
  const totalLaps = Math.max(0, Number(raceLaps) || 0);
  const mandatoryStops = Number(normalized.requiredStops ?? normalized.mandatoryStops ?? 0) || 0;
  const requiredStops = totalLaps > 8 ? Math.max(1, mandatoryStops) : Math.max(0, mandatoryStops);
  const mandatoryPitDeadline = requiredStops > 0
    ? Math.max(
        Number(normalized.minLapsBeforePit) || 0,
        totalLaps - (Number(normalized.minLapsRemaining) || 0)
      )
    : null;
  const mandatoryPitWarningLap = requiredStops > 0
    ? Math.max(
        Number(normalized.minLapsBeforePit) || 0,
        Math.min(
          mandatoryPitDeadline,
          Math.max(Number(normalized.minLapsBeforePit) || 0, mandatoryPitDeadline - 2)
        )
      )
    : null;

  return {
    ...normalized,
    requiredStops,
    mandatoryPitDeadline,
    mandatoryPitWarningLap,
    mandatoryPitPenaltyMs: Number(normalized.mandatoryPitPenaltyMs) || 30000,
  };
}

export function getRaceStrategySummary(strategy = null) {
  const normalized = normalizeRaceStrategy(strategy);
  return `${normalized.label} • ${normalized.description}`;
}

export function getMandatoryPitPenaltyMs(strategy = null, raceLaps = 0, completedStops = 0) {
  const sessionStrategy = getSessionRaceStrategy(strategy, raceLaps);
  const requiredStops = Number(sessionStrategy.requiredStops) || 0;
  const missingStops = Math.max(0, requiredStops - (Number(completedStops) || 0));
  return missingStops * (Number(sessionStrategy.mandatoryPitPenaltyMs) || 30000);
}

function clampIndex(index, max) {
  return Math.max(0, Math.min(max, index));
}

function getAverageWear(car) {
  const wear = car?.tireWear;
  if (!Array.isArray(wear) || wear.length < 4) return 0;
  return wear.reduce((sum, value) => sum + (Number(value) || 0), 0) / wear.length;
}

function getDamageSeverity(car) {
  const profile = car?.getDamageProfile ? car.getDamageProfile() : null;
  if (profile?.overallDamage != null) return Number(profile.overallDamage) || 0;
  if (typeof car?.damage === 'number') return car.damage;
  return 0;
}

function getWeatherSeverity(weather) {
  const wetness = Math.max(0, Number(weather?.wetness ?? weather?.initialWetness) || 0);
  const rain = Math.max(0, Number(weather?.rainIntensity) || 0);
  return {
    wetness,
    rain,
    isWet: wetness >= 0.2 || rain > 0,
    isHeavyWet: wetness >= 0.65 || rain >= 6,
  };
}

function getDryCompoundPreference(strategy, weather, currentCompound) {
  const preference = strategy.preferredDryCompounds || ['MEDIUM', 'HARD', 'SOFT'];
  const dryOptions = ['SOFT', 'MEDIUM', 'HARD'];
  const currentIndex = dryOptions.indexOf(currentCompound);
  const ordered = preference.filter(c => dryOptions.includes(c));
  if (!ordered.length) return currentCompound || 'MEDIUM';

  if (strategy.paceMode === 'attack') {
    if (currentCompound === 'SOFT') return 'SOFT';
    return ordered[0];
  }

  if (strategy.paceMode === 'conserve' || strategy.paceMode === 'damage_control') {
    return ordered[0];
  }

  if (currentIndex >= 0) {
    return ordered[clampIndex(Math.min(1, ordered.length - 1), ordered.length - 1)];
  }
  return ordered[0];
}

export function selectAIPitStrategy({
  track = null,
  weather = null,
  teamName = null,
  difficulty = 'hard',
  aiIndex = 0,
  playerStrategy = null,
} = {}) {
  const strategy = normalizeRaceStrategy(playerStrategy);
  const weatherState = getWeatherSeverity(weather);

  if (weatherState.isHeavyWet) {
    return {
      ...strategy,
      id: 'damage_control',
      ...STRATEGY_DEFS.damage_control,
      label: 'Damage Control',
      paceMultiplier: 0.965,
    };
  }

  if (weatherState.isWet) {
    return {
      ...strategy,
      id: 'balanced',
      ...STRATEGY_DEFS.balanced,
      label: 'Balanced',
      paceMultiplier: 0.99,
    };
  }

  const trackType = track?.trackType || track?.trackData?.trackType || 'permanent';
  const isStreet = trackType === 'street';
  const tierHint = typeof teamName === 'string' && /Titan|Aurora|Zenith|Orion/.test(teamName)
    ? 'front'
    : 'mid';

  if (difficulty === 'easy') {
    return { id: 'conserve', ...STRATEGY_DEFS.conserve };
  }

  if (difficulty === 'medium') {
    return isStreet || tierHint === 'mid'
      ? { id: 'balanced', ...STRATEGY_DEFS.balanced }
      : { id: 'attack', ...STRATEGY_DEFS.attack };
  }

  if (aiIndex < 2 && !isStreet) {
    return { id: 'attack', ...STRATEGY_DEFS.attack };
  }

  return isStreet
    ? { id: 'balanced', ...STRATEGY_DEFS.balanced }
    : { id: 'attack', ...STRATEGY_DEFS.attack };
}

export function planAIPitStop({
  car,
  pitState,
  strategy = null,
  weather = null,
  lapCount = 0,
  raceLaps = 0,
  totalStops = 0,
} = {}) {
  const normalized = normalizeRaceStrategy(strategy);
  const weatherState = getWeatherSeverity(weather);
  const avgWear = getAverageWear(car);
  const damage = getDamageSeverity(car);
  const lapsRemaining = Math.max(0, (Number(raceLaps) || 0) - (Number(lapCount) || 0));
  const completedStops = Number(pitState?.totalStops) || 0;
  const requiredStops = Number(normalized.requiredStops) || 0;
  const mandatoryStopOutstanding = requiredStops > completedStops;

  if (!pitState || pitState.pitRequested) return null;
  if ((pitState.totalStops || 0) >= (normalized.maxStops ?? 1) && damage < normalized.damageThreshold) return null;

  const severeDamage = damage >= Math.max(55, normalized.damageThreshold + 20);
  const damageNeedsService = damage >= normalized.damageThreshold;
  const wearNeedsService = avgWear >= normalized.wearThreshold;
  const pitWindowReady = lapCount >= normalized.minLapsBeforePit && lapsRemaining >= normalized.minLapsRemaining;
  const canPitForWear = pitWindowReady && wearNeedsService;
  const canPitForDamage = damageNeedsService && (pitWindowReady || severeDamage);
  const mandatoryPitDue = mandatoryStopOutstanding &&
    Number.isFinite(normalized.mandatoryPitDeadline) &&
    lapCount >= normalized.mandatoryPitDeadline;

  if (!canPitForDamage && !canPitForWear && !mandatoryPitDue) return null;

  const currentCompound = car?.tireCompound || 'MEDIUM';
  let compound;
  if (weatherState.isHeavyWet) {
    compound = 'WET';
  } else if (weatherState.isWet) {
    compound = 'INTER';
  } else {
    compound = getDryCompoundPreference(normalized, weather, currentCompound);
    if (normalized.paceMode === 'attack' && lapsRemaining <= 3 && currentCompound !== 'SOFT') {
      compound = 'SOFT';
    }
    if (normalized.paceMode === 'conserve' && currentCompound === 'SOFT') {
      compound = 'MEDIUM';
    }
  }

  return {
    compound,
    reason: severeDamage ? 'damage' : (canPitForDamage ? 'damage' : (mandatoryPitDue ? 'mandatory_stop' : 'wear')),
    avgWear,
    damage,
    lapsRemaining,
    paceMode: normalized.paceMode,
  };
}
