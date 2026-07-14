import { PIT_STATES } from './pit-stop-manager.js';
import { ENERGY_2026 } from './physics/car-systems-2026.js';
import { getDriverByCode } from './ai/drivers.js';
import { isKerbSurface } from './surface-detection.js';
import { buildCornerMap } from './race/corner-map.js';
import { DrivingEvaluator } from './race/driving-evaluator.js';

const ENGINEER_STORAGE_KEY = 'racingos_race_engineer';

// Engineer calls are deliberately narrower than the forgiving physics grip
// windows. These describe qualifying-lap readiness, not whether a tyre has grip.
const QUALIFYING_TIRE_READINESS = {
  SOFT:   { readyMin: 90, readyMax: 105, overheat: 112 },
  MEDIUM: { readyMin: 92, readyMax: 108, overheat: 115 },
  HARD:   { readyMin: 95, readyMax: 110, overheat: 118 },
  INTER:  { readyMin: 70, readyMax: 82,  overheat: 88 },
  WET:    { readyMin: 60, readyMax: 72,  overheat: 78 },
};

const CADENCE_PROFILES = {
  quiet: {
    label: 'Quiet',
    categories: new Set(['damage', 'pit', 'race']),
    priorities: new Set(['critical', 'warning']),
  },
  standard: {
    label: 'Standard',
    categories: new Set(['damage', 'pit', 'race', 'timing', 'systems', 'coach']),
    priorities: new Set(['critical', 'warning', 'info']),
  },
  talkative: {
    label: 'Talkative',
    categories: new Set(['damage', 'pit', 'race', 'timing', 'traffic', 'systems', 'periodic', 'coach']),
    priorities: new Set(['critical', 'warning', 'info']),
  },
};

const MESSAGE_CATALOG = {
  'race.start.countdown': {
    category: 'race',
    priority: 'info',
    ttlMs: 4200,
    cooldownMs: 15000,
    variants: [
      'Radio check. Race engineer online.',
      'Engineer on the radio. Keep it clean at the start.',
      'Radio is live. Watch the lights.',
    ],
  },
  'race.start.green': {
    category: 'race',
    priority: 'info',
    ttlMs: 3600,
    cooldownMs: 15000,
    variants: [
      'Green flag. Let us settle in.',
      'Race is underway. Build the lap.',
      'We are racing. Keep it tidy.',
    ],
  },
  'race.position.gained': {
    category: 'race',
    priority: 'info',
    ttlMs: 3600,
    cooldownMs: 8000,
    variants: [
      ({ position }) => `Good move. You are P${position}.`,
      ({ position }) => `Position gained. P${position} now.`,
      ({ position }) => `Nice work. That puts us P${position}.`,
    ],
  },
  'race.position.lost': {
    category: 'race',
    priority: 'warning',
    ttlMs: 3600,
    cooldownMs: 8000,
    variants: [
      ({ driver, position }) => `${driver} got through. We are P${position}.`,
      ({ driver, position }) => `Position lost to ${driver}. P${position}.`,
      ({ position }) => `We lost a place. P${position} now.`,
    ],
  },
  'race.finished': {
    category: 'race',
    priority: 'info',
    ttlMs: 6500,
    cooldownMs: 60000,
    variants: [
      ({ position }) => `Checkered flag. Finished P${position}.`,
      ({ position }) => `That is the flag. P${position} at the line.`,
      ({ position }) => `Race complete. We bring it home P${position}.`,
    ],
  },
  'timing.lap': {
    category: 'timing',
    priority: 'info',
    ttlMs: 4500,
    cooldownMs: 2000,
    variants: [
      ({ lapTime }) => `Lap time ${lapTime}.`,
      ({ lapTime }) => `That lap was ${lapTime}.`,
      ({ lapTime }) => `Previous lap ${lapTime}.`,
    ],
  },
  'timing.personal_best': {
    category: 'timing',
    priority: 'info',
    ttlMs: 5000,
    cooldownMs: 2000,
    variants: [
      ({ lapTime }) => `Personal best, ${lapTime}.`,
      ({ lapTime }) => `That is your best lap, ${lapTime}.`,
      ({ lapTime }) => `Best lap so far, ${lapTime}.`,
    ],
  },
  'timing.sector': {
    category: 'timing',
    priority: 'info',
    ttlMs: 3300,
    cooldownMs: 1000,
    variants: [
      ({ sector, sectorTime, colorText }) => `S${sector} ${sectorTime}, ${colorText}.`,
      ({ sector, sectorTime, colorText }) => `Sector ${sector}: ${sectorTime}, ${colorText}.`,
      ({ sector, sectorTime, colorText }) => `S${sector} is ${sectorTime}. ${colorText}.`,
    ],
  },
  'traffic.ahead': {
    category: 'traffic',
    priority: 'info',
    ttlMs: 3600,
    cooldownMs: 18000,
    variants: [
      ({ driver, gap }) => `${driver} ahead, gap ${gap}.`,
      ({ driver, gap }) => `Car ahead is ${driver}, ${gap}.`,
      ({ driver, gap }) => `${driver} in front, ${gap} up the road.`,
    ],
  },
  'traffic.behind': {
    category: 'traffic',
    priority: 'warning',
    ttlMs: 3600,
    cooldownMs: 18000,
    variants: [
      ({ driver, gap }) => `${driver} behind, gap ${gap}.`,
      ({ driver, gap }) => `${driver} is closing behind, ${gap}.`,
      ({ driver, gap }) => `Car behind is ${driver}, ${gap}.`,
    ],
  },
  'traffic.alongside': {
    category: 'traffic',
    priority: 'warning',
    ttlMs: 2600,
    cooldownMs: 6000,
    variants: [
      ({ driver, side }) => `${driver} ${side}. Hold your line.`,
      ({ side }) => `Car ${side}. Leave space.`,
      ({ driver, side }) => `${driver} alongside ${side}.`,
    ],
  },
  'traffic.pinched': {
    category: 'traffic',
    priority: 'critical',
    ttlMs: 2400,
    cooldownMs: 1800,
    variants: [
      ({ side }) => `Contact risk ${side}. Hold line.`,
      ({ driver, side }) => `${driver} pinching ${side}. Hold line.`,
      ({ side }) => `Car tight ${side}.`,
    ],
  },
  'systems.ers_low': {
    category: 'systems',
    priority: 'warning',
    ttlMs: 3600,
    cooldownMs: 45000,
    variants: [
      ({ value }) => `ERS low, ${value}% remaining.`,
      ({ value }) => `Battery is low at ${value}%.`,
      ({ value }) => `Manage deployment. ERS ${value}%.`,
    ],
  },
  'systems.ers_clipping': {
    category: 'systems',
    priority: 'warning',
    ttlMs: 3600,
    cooldownMs: 20000,
    variants: [
      ({ value }) => `Battery clipping at ${value}%. Deployment limited.`,
      ({ value }) => `ERS clipping, ${value}%. We are down on straight-line power.`,
      ({ value }) => `Battery in the clip zone, ${value}%. Lift to recover charge.`,
    ],
  },
  'systems.fuel_low': {
    category: 'systems',
    priority: 'warning',
    ttlMs: 4000,
    cooldownMs: 45000,
    variants: [
      ({ value }) => `Fuel is low, ${value} kg remaining.`,
      ({ value }) => `Watch fuel. ${value} kg left.`,
      ({ value }) => `We are low on fuel, ${value} kg.`,
    ],
  },
  'systems.tires_worn': {
    category: 'systems',
    priority: 'warning',
    ttlMs: 4000,
    cooldownMs: 45000,
    variants: [
      ({ value }) => `Tire wear is high, average ${value}%.`,
      ({ value }) => `Tires are wearing. Average wear ${value}%.`,
      ({ value }) => `Look after the tires, average wear ${value}%.`,
    ],
  },
  'systems.off_track': {
    category: 'systems',
    priority: 'warning',
    ttlMs: 3200,
    cooldownMs: 15000,
    variants: [
      'Track limits. Keep it inside.',
      'All four over the line. Watch track limits.',
      'Careful, that was off track.',
    ],
  },
  'pit.requested': {
    category: 'pit',
    priority: 'info',
    ttlMs: 4200,
    cooldownMs: 5000,
    variants: [
      ({ compound }) => `Pit request confirmed. Box for ${compound}.`,
      ({ compound }) => `Copy. Pit this lap for ${compound}.`,
      ({ compound }) => `Pit crew ready for ${compound}.`,
    ],
  },
  'pit.cancelled': {
    category: 'pit',
    priority: 'info',
    ttlMs: 3200,
    cooldownMs: 5000,
    variants: [
      'Pit request cancelled.',
      'Copy, staying out.',
      'Pit call cancelled. Keep going.',
    ],
  },
  'pit.entry': {
    category: 'pit',
    priority: 'warning',
    ttlMs: 4200,
    cooldownMs: 8000,
    variants: [
      'Pit entry. Watch the limiter.',
      'You are entering the pit lane.',
      'Pit lane entry. Hit your marks.',
    ],
  },
  'pit.box': {
    category: 'pit',
    priority: 'warning',
    ttlMs: 3600,
    cooldownMs: 8000,
    variants: [
      'Box now. Stop on the marks.',
      'In the box. Hold it steady.',
      'Stop here. Crew is on it.',
    ],
  },
  'pit.mandatory': {
    category: 'pit',
    priority: 'warning',
    ttlMs: 4600,
    cooldownMs: 10000,
    variants: [
      ({ deadline }) => `Mandatory stop due. Box by lap ${deadline}.`,
      ({ deadline }) => `Pit stop required. Box on or before lap ${deadline}.`,
      ({ deadline }) => `Mandatory stop active. Do not miss lap ${deadline}.`,
    ],
  },
  'pit.exit': {
    category: 'pit',
    priority: 'info',
    ttlMs: 4200,
    cooldownMs: 8000,
    variants: [
      'Stop complete. Watch the pit exit line.',
      'Go, go, go. Mind the pit exit.',
      'Service complete. Rejoin safely.',
    ],
  },
  'collision.racing_incident': {
    category: 'race',
    priority: 'info',
    ttlMs: 4000,
    cooldownMs: 12000,
    variants: [
      ({ otherCode }) => `Contact with ${otherCode}. Racing incident — no action expected.`,
      ({ otherCode }) => `That was side-by-side contact with ${otherCode}. Racing incident.`,
    ],
  },
  'collision.other_fault': {
    category: 'race',
    priority: 'warning',
    ttlMs: 4500,
    cooldownMs: 12000,
    variants: [
      ({ otherCode }) => `Car ${otherCode} hit you. Race control has been informed.`,
      ({ otherCode }) => `That contact was on ${otherCode}. Stewards are looking at it.`,
    ],
  },
  'stewards.investigating': {
    category: 'race',
    priority: 'warning',
    ttlMs: 5500,
    cooldownMs: 10000,
    variants: [
      ({ type, data = {} }) => {
        const subject = getIncidentDriverLabel(data.carId || data.subjectCode);
        const other = getIncidentDriverLabel(data.otherCode);
        const playerInvolved = !!data.isPlayer;
        switch (type) {
          case 'pit_speeding':
            return playerInvolved
              ? `Investigation: pit lane speed violation — ${data.speedKmh ?? '?'} km/h in an ${data.limitKmh ?? 80} zone.`
              : `Investigation: pit lane speed violation for ${subject} — ${data.speedKmh ?? '?'} km/h in an ${data.limitKmh ?? 80} zone.`;
          case 'jump_start':             return 'Investigation: jump start. Stewards are reviewing the start.';
          case 'track_limits_shortcut':
            return playerInvolved
              ? `Investigation: track limits — shortcut of approximately ${data.shortcutM ?? '?'} metres. Stewards are reviewing.`
              : `Investigation: track limits for ${subject} — shortcut of approximately ${data.shortcutM ?? '?'} metres. Stewards are reviewing.`;
          case 'track_limits_repeat':
            return playerInvolved
              ? 'Investigation: repeated track limits violations. Stewards are reviewing.'
              : `Investigation: repeated track limits violations for ${subject}. Stewards are reviewing.`;
          case 'collision':
            return playerInvolved
              ? `Investigation: causing a collision with ${data.otherCode ?? 'another car'}. Stewards are reviewing.`
              : `Investigation: incident involving ${subject}${data.otherCode ? ` and ${other}` : ''}. Stewards are reviewing.`;
          case 'collision_severe':
            return playerInvolved
              ? `Investigation: causing a serious collision with ${data.otherCode ?? 'another car'}. Expect a significant penalty.`
              : `Investigation: serious incident involving ${subject}${data.otherCode ? ` and ${other}` : ''}. Expect a significant penalty.`;
          case 'collision_avoidable':
            return playerInvolved
              ? `Investigation: avoidable contact with ${data.otherCode ?? 'another car'}. Stewards are reviewing.`
              : `Investigation: avoidable contact involving ${subject}${data.otherCode ? ` and ${other}` : ''}. Stewards are reviewing.`;
          default:                       return `Investigation: ${type.replace(/_/g, ' ')}. Stewards are reviewing.`;
        }
      },
      ({ type, data = {} }) => {
        const subject = getIncidentDriverLabel(data.carId || data.subjectCode);
        const other = getIncidentDriverLabel(data.otherCode);
        const playerInvolved = !!data.isPlayer;
        switch (type) {
          case 'pit_speeding':
            return playerInvolved
              ? `Race control: pit speed violation under investigation. You were doing ${data.speedKmh ?? '?'} in an ${data.limitKmh ?? 80} zone.`
              : `Race control: pit speed violation for ${subject} under investigation. ${subject} was doing ${data.speedKmh ?? '?'} in an ${data.limitKmh ?? 80} zone.`;
          case 'jump_start':             return 'Race control: jump start under investigation. Expect a decision shortly.';
          case 'track_limits_shortcut':
            return playerInvolved
              ? 'Race control: you gained an advantage off-track. Stewards are investigating.'
              : `Race control: track limits for ${subject} under investigation. Stewards are reviewing.`;
          case 'track_limits_repeat':
            return playerInvolved
              ? 'Stewards investigating the track limits incidents. We will advise.'
              : `Stewards are reviewing repeated track limits for ${subject}.`;
          case 'collision':
            return playerInvolved
              ? `Race control: collision with ${data.otherCode ?? 'another car'} under investigation. Stand by.`
              : `Race control: incident involving ${subject}${data.otherCode ? ` and ${other}` : ''} under investigation. Stand by.`;
          case 'collision_severe':
            return playerInvolved
              ? `Serious collision with ${data.otherCode ?? 'another car'} under investigation. We will advise.`
              : `Serious incident involving ${subject}${data.otherCode ? ` and ${other}` : ''} under investigation. We will advise.`;
          case 'collision_avoidable':
            return playerInvolved
              ? `Race control has noted the contact with ${data.otherCode ?? 'another car'}. We will advise.`
              : `Race control has noted contact involving ${subject}${data.otherCode ? ` and ${other}` : ''}. We will advise.`;
          default:                       return 'Race control is investigating an incident. Stand by.';
        }
      },
    ],
  },
  'stewards.penalty_confirmed': {
    category: 'race',
    priority: 'critical',
    ttlMs: 6000,
    cooldownMs: 10000,
    variants: [
      ({ penaltySeconds }) => `Penalty confirmed. Plus ${penaltySeconds} seconds. Added to the final classification.`,
      ({ penaltySeconds }) => `Race control: ${penaltySeconds}-second time penalty. Will be reflected in the final time.`,
      ({ penaltySeconds }) => `Stewards decision: +${penaltySeconds}s. Applied in the final result.`,
    ],
  },
  'stewards.warning': {
    category: 'race',
    priority: 'warning',
    ttlMs: 4500,
    cooldownMs: 8000,
    variants: [
      ({ type, count, required }) => {
        const remaining = (required ?? 3) - (count ?? 1);
        if (type === 'track_limits_repeat') {
          return remaining === 1
            ? 'Final track limits warning. Next violation and you are under investigation.'
            : 'Track limits warning from race control. Keep all four on the track.';
        }
        return remaining === 1
          ? 'Final warning from race control. One more and you are under investigation.'
          : 'Warning from race control. Keep it clean.';
      },
      ({ type }) => type === 'track_limits_repeat'
        ? 'Race control: track limits. You cannot use the runoff to gain time.'
        : 'Stewards have noted that. Watch yourself.',
    ],
  },
  'damage.component': {
    category: 'damage',
    priority: 'warning',
    ttlMs: 5200,
    cooldownMs: 20000,
    variants: [
      ({ component, severity }) => `${component} damage, ${severity}%.`,
      ({ component, severity }) => `We have ${component} damage, about ${severity}%.`,
      ({ component, severity }) => `${component} has taken damage. ${severity}%.`,
    ],
  },
  'damage.severe': {
    category: 'damage',
    priority: 'critical',
    ttlMs: 6500,
    cooldownMs: 30000,
    variants: [
      ({ component }) => `Severe ${component} damage. Bring it under control.`,
      ({ component }) => `${component} is badly damaged. Manage the car.`,
      ({ component }) => `Critical damage on the ${component}. Be careful.`,
    ],
  },
  'damage.puncture': {
    category: 'damage',
    priority: 'critical',
    ttlMs: 7000,
    cooldownMs: 60000,
    variants: [
      ({ corner }) => `${corner} puncture. Box if you can.`,
      ({ corner }) => `Puncture on the ${corner}. Bring it back.`,
      ({ corner }) => `${corner} tire is punctured. Watch the car.`,
    ],
  },
  'damage.detached': {
    category: 'damage',
    priority: 'critical',
    ttlMs: 7000,
    cooldownMs: 60000,
    variants: [
      ({ component }) => `${component} detached. The car will be unstable.`,
      ({ component }) => `We have lost the ${component}.`,
      ({ component }) => `${component} is gone. Take it easy.`,
    ],
  },
  'damage.dnf': {
    category: 'damage',
    priority: 'critical',
    ttlMs: 9000,
    cooldownMs: 60000,
    variants: [
      ({ reason }) => `DNF risk. ${reason}.`,
      ({ reason }) => `The car is in trouble. ${reason}.`,
      ({ reason }) => `We may need to retire. ${reason}.`,
    ],
  },
  'damage.retire_suggest': {
    category: 'damage',
    priority: 'critical',
    ttlMs: 9000,
    cooldownMs: 30000,
    variants: [
      () => `Car is undriveable. Recommend retiring.`,
      () => `Box box box. We should retire the car.`,
      () => `No performance left. Consider retiring.`,
    ],
  },

  // --- Qualifying coach (out-lap readiness + per-corner feedback) ---
  'coach.outlap.tires_warming': {
    category: 'coach', priority: 'info', ttlMs: 4200, cooldownMs: 30000,
    variants: [
      ({ frontsLow }) => frontsLow
        ? 'Tyres are coming up. Build the fronts before you push.'
        : 'Tyres are coming up. Keep building temperature.',
      ({ frontsLow }) => frontsLow
        ? 'Temps not in yet. Put some energy through the fronts.'
        : 'Temps not in yet. Keep working them this lap.',
    ],
  },
  'coach.outlap.tires_ready': {
    category: 'coach', priority: 'info', ttlMs: 4500, cooldownMs: 60000,
    variants: [
      'Tyres are in. This is your lap.',
      'Temps are good. Send it this lap.',
      'Tyres ready. Go for it.',
    ],
  },
  'coach.outlap.tires_overheating': {
    category: 'coach', priority: 'warning', ttlMs: 4500, cooldownMs: 30000,
    variants: [
      'Tyres are overheating. Back off and protect them.',
      'Temps are too high. Take some energy out of the tyres.',
    ],
  },
  'coach.outlap.ers_ready': {
    category: 'coach', priority: 'info', ttlMs: 4000, cooldownMs: 60000,
    variants: [
      'ERS fully charged and ready to deploy.',
      'Battery full. Deploy it on the lap.',
    ],
  },
  'coach.outlap.info': {
    category: 'coach', priority: 'info', ttlMs: 4500, cooldownMs: 60000,
    variants: [
      ({ best }) => best ? `Clear track. Lap to beat is ${best}.` : 'Clear track ahead. No banker yet — clean lap.',
    ],
  },
  'coach.corner.missed_apex': {
    category: 'coach', priority: 'info', ttlMs: 3500, cooldownMs: 6000,
    variants: [
      ({ corner }) => `Missed the apex at ${corner}.`,
      ({ corner }) => `Bit wide of the apex in ${corner}.`,
    ],
  },
  'coach.corner.ran_wide': {
    category: 'coach', priority: 'warning', ttlMs: 3500, cooldownMs: 6000,
    variants: [
      ({ corner }) => `Ran wide at ${corner}. Tighten the line.`,
      ({ corner }) => `Wide exit at ${corner}. Lost time there.`,
    ],
  },
  'coach.corner.lockup': {
    category: 'coach', priority: 'warning', ttlMs: 3500, cooldownMs: 6000,
    variants: [
      ({ corner }) => `Locked up into ${corner}. Ease the brake.`,
      ({ corner }) => `Big lockup at ${corner}.`,
    ],
  },
  'coach.corner.slow': {
    category: 'coach', priority: 'info', ttlMs: 3500, cooldownMs: 6000,
    variants: [
      ({ corner, deficit }) => deficit
        ? `Too slow through ${corner} — about ${deficit} km/h under. Carry more speed.`
        : `Carry more speed through ${corner}.`,
      ({ corner }) => `A bit cautious in ${corner} — you can push harder there.`,
    ],
  },
  'coach.lap.summary': {
    category: 'coach', priority: 'info', ttlMs: 6500, cooldownMs: 8000,
    variants: [
      ({ focus }) => `Targets next lap: ${focus}.`,
      ({ focus }) => `To find time, work on ${focus}.`,
    ],
  },
  'coach.lap.clean': {
    category: 'coach', priority: 'info', ttlMs: 5000, cooldownMs: 8000,
    variants: [
      'Tidy lap. Keep that rhythm.',
      'Clean lap. More of the same.',
    ],
  },
};

const PRIORITY_RANK = { info: 1, warning: 2, critical: 3 };
const DAMAGE_THRESHOLDS = [10, 25, 50, 75];
const CORNER_NAMES = { FL: 'front left', FR: 'front right', RL: 'rear left', RR: 'rear right' };

function nowMs() {
  return globalThis.performance?.now ? performance.now() : Date.now();
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function formatLapTime(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '--:--.---';
  const totalMs = Math.floor(ms);
  const minutes = Math.floor(totalMs / 60000);
  const seconds = Math.floor((totalMs % 60000) / 1000);
  const millis = totalMs % 1000;
  return `${minutes}:${seconds.toString().padStart(2, '0')}.${millis.toString().padStart(3, '0')}`;
}

function formatGap(seconds) {
  if (!Number.isFinite(seconds)) return '--.-';
  return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
}

function getSurnameFromName(name) {
  if (!name) return '';
  const parts = String(name).trim().split(/\s+/);
  return parts[parts.length - 1] || parts[0] || '';
}

function getDriverSurname(entry) {
  const code = entry?.driverCode || entry?.car?.driverCode;
  const known = code ? getDriverByCode(code) : null;
  return getSurnameFromName(entry?.driverName || entry?.car?.driverName || known?.name) || code || 'car';
}

function getIncidentDriverLabel(code) {
  if (!code || code === 'player' || code === 'PLAYER') return 'your car';
  const known = getDriverByCode(code);
  return getSurnameFromName(known?.name) || code;
}

function componentLabel(key) {
  const labels = {
    frontWing: 'front wing',
    rearWing: 'rear wing',
    floor: 'floor',
    nose: 'nose',
    engine: 'engine',
    ers: 'ERS',
    gearbox: 'gearbox',
    halo: 'halo',
    chassis: 'chassis',
  };
  return labels[key] || key;
}

function getDamageValue(component) {
  return clamp(Number(component?.damage || 0), 0, 100);
}

export function normalizeRaceEngineerMode(mode) {
  return CADENCE_PROFILES[mode] ? mode : 'standard';
}

export function getStoredRaceEngineerMode() {
  try {
    return normalizeRaceEngineerMode(localStorage.getItem(ENGINEER_STORAGE_KEY));
  } catch {
    return 'standard';
  }
}

export function setStoredRaceEngineerMode(mode) {
  const normalized = normalizeRaceEngineerMode(mode);
  try {
    localStorage.setItem(ENGINEER_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage failures; the in-memory setting still applies.
  }
  return normalized;
}

export class RaceEngineer {
  constructor(game, options = {}) {
    this.game = game;
    this.mode = normalizeRaceEngineerMode(options.mode || options.cadence || getStoredRaceEngineerMode());
    this.messages = [];
    this.cooldowns = new Map();
    this.variantCounts = new Map();
    this.damageLevels = new Map();
    this.specialDamage = new Set();
    this.lastPitState = null;
    this.lastPitRequested = false;
    this.lastPitCompound = null;
    this.lastLapCount = 0;
    this.lastLapTime = 0;
    this.lastBestLap = Infinity;
    this.lastPosition = null;
    this.pendingPosition = null;
    this.pendingPositionSince = 0;
    this.lastLapState = null;
    this.lastFinished = false;
    this.announcedSectors = new Set();
    this.lastSectorLapStart = 0;
    this.thresholdState = new Map();
    this.lastTrafficAt = 0;
    this.lastSpatialTrafficAt = 0;
    this.lastNonCriticalMessageAt = -Infinity;

    // Qualifying coach state
    this.coachBuilt = false;
    this.coachCornerMap = null;
    this.coachEvaluator = null;
    this.coachStartedLap = false;
    this.coachLapCount = 0;
    this.lastCoachLiveAt = -Infinity;
    this.coachOutlapFlags = new Set();
  }

  setMode(mode) {
    this.mode = normalizeRaceEngineerMode(mode);
  }

  getMode() {
    return this.mode;
  }

  update() {
    const g = this.game;
    if (!g || g.spectatorMode || !['race', 'qualifying'].includes(g.gameMode)) {
      this.messages.length = 0;
      return;
    }

    const t = nowMs();
    this._expireMessages(t);
    this._checkRaceState(t);
    this._checkLapAndSectors(t);
    this._checkSpatialAwareness(t);
    this._checkPositionAndTraffic(t);
    this._checkSystems(t);
    this._checkPitState(t);
    this._checkMandatoryPit(t);
    this._checkDamage(t);
    this._checkQualifyingCoach(t);
  }

  getVisibleMessages() {
    const t = nowMs();
    this._expireMessages(t);
    const count = this.mode === 'talkative' ? 3 : 1;
    return this.messages.slice(0, count);
  }

  emit(id, params = {}, options = {}) {
    const template = MESSAGE_CATALOG[id];
    if (!template) return null;
    if (!this._allows(id, template)) return null;

    const t = nowMs();
    const dedupeKey = options.dedupeKey || params.dedupeKey || id;
    const cooldownUntil = this.cooldowns.get(dedupeKey) || 0;
    if (cooldownUntil > t) return null;
    if (!options.bypassRateLimit && !this._passesRateLimit(template, t)) return null;

    const text = this._render(id, template, params);
    if (!text) return null;

    if (this.mode === 'standard' && template.category === 'damage') {
      const existingDamage = this.messages.find(message => message.category === 'damage');
      if (existingDamage) {
        const existingRank = PRIORITY_RANK[existingDamage.priority] || 0;
        const nextRank = PRIORITY_RANK[template.priority] || 0;
        existingDamage.priority = nextRank > existingRank ? template.priority : existingDamage.priority;
        existingDamage.text = existingDamage.priority === 'critical'
          ? 'Multiple damage alerts. Check car status.'
          : 'Multiple parts have damage. Check car status.';
        existingDamage.expiresAt = Math.max(existingDamage.expiresAt, t + 5200);
        this.cooldowns.set(dedupeKey, t + (options.cooldownMs || template.cooldownMs || 10000));
        return existingDamage;
      }
    }

    const message = {
      id,
      category: template.category,
      priority: template.priority,
      text,
      createdAt: t,
      expiresAt: t + (template.ttlMs || 4000),
    };

    this.cooldowns.set(dedupeKey, t + (options.cooldownMs || template.cooldownMs || 10000));
    if (template.priority !== 'critical') this.lastNonCriticalMessageAt = t;
    this.messages = this.messages
      .filter(item => item.id !== id || item.text !== text)
      .concat(message)
      .sort((a, b) => {
        const rankDiff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
        return rankDiff || b.createdAt - a.createdAt;
      })
      .slice(0, 5);
    return message;
  }

  _allows(id, template) {
    if (this.mode === 'quiet') {
      return template.priority === 'critical' ||
        template.category === 'pit' ||
        id === 'race.finished';
    }
    if (this.mode === 'standard' && template.category === 'timing' && id !== 'timing.personal_best' && id !== 'timing.lap') {
      return false;
    }
    if (this.mode === 'standard' && (id === 'traffic.alongside' || id === 'traffic.pinched')) {
      return true;
    }
    const profile = CADENCE_PROFILES[this.mode] || CADENCE_PROFILES.standard;
    return profile.categories.has(template.category) && profile.priorities.has(template.priority);
  }

  _passesRateLimit(template, t) {
    if (this.mode !== 'standard' || template.priority === 'critical') return true;
    const minGapMs = template.category === 'damage' ? 1800 : 3200;
    return t - this.lastNonCriticalMessageAt >= minGapMs;
  }

  _render(id, template, params) {
    const variants = template.variants || [];
    if (variants.length === 0) return '';
    const count = this.variantCounts.get(id) || 0;
    this.variantCounts.set(id, count + 1);
    const variant = variants[count % variants.length];
    return typeof variant === 'function' ? variant(params) : variant;
  }

  _expireMessages(t) {
    this.messages = this.messages.filter(message => message.expiresAt > t);
  }

  _checkRaceState() {
    const g = this.game;
    if (g.lapState !== this.lastLapState) {
      if (g.lapState === 'countdown') this.emit('race.start.countdown');
      if (g.lapState === 'racing' && this.lastLapState === 'countdown') this.emit('race.start.green');
      this.lastLapState = g.lapState;
    }

    if (g.raceFinished && !this.lastFinished) {
      this.emit('race.finished', { position: this._playerPosition() || 1 }, { dedupeKey: 'race.finished' });
      this.lastFinished = true;
    }
  }

  _checkLapAndSectors() {
    const g = this.game;
    const lapCount = g.playerLapCount || 0;
    const lastLapTime = g.lastLapTime || 0;

    if (lapCount > this.lastLapCount && lastLapTime > 0 && lastLapTime !== this.lastLapTime) {
      const wasBest = Number.isFinite(g.bestLapTime) && lastLapTime <= g.bestLapTime + 1;
      this.emit(wasBest ? 'timing.personal_best' : 'timing.lap', {
        lapTime: formatLapTime(lastLapTime),
      }, { dedupeKey: `lap.${lapCount}` });
      this.lastLapCount = lapCount;
      this.lastLapTime = lastLapTime;
      this.lastBestLap = g.bestLapTime;
    }

    const sectorTiming = g.sectorTiming;
    if (!sectorTiming) return;
    if (sectorTiming.lapStartTime !== this.lastSectorLapStart) {
      this.announcedSectors.clear();
      this.lastSectorLapStart = sectorTiming.lapStartTime;
    }
    for (let i = 0; i < sectorTiming.currentLapTimes.length; i++) {
      const time = sectorTiming.currentLapTimes[i];
      const key = `${sectorTiming.lapStartTime}.${i}`;
      if (!Number.isFinite(time) || this.announcedSectors.has(key)) continue;
      this.announcedSectors.add(key);
      const color = sectorTiming.currentColors[i] || 'yellow';
      const colorText = color === 'purple' ? 'personal best' : color === 'green' ? 'improved' : 'yellow';
      this.emit('timing.sector', {
        sector: i + 1,
        sectorTime: (time / 1000).toFixed(1),
        colorText,
      }, { dedupeKey: `sector.${key}` });
    }
  }

  _checkSpatialAwareness(t) {
    const awareness = this.game.spatialAwareness;
    if (!awareness?.threats?.length) return;

    const urgent = awareness.threats.find(threat =>
      threat.state === 'PINCHED' ||
      threat.phase === 'PINCHED' ||
      awareness.state === 'THREE_WIDE'
    );
    const alongside = urgent || awareness.threats.find(threat =>
      threat.phase === 'ALONGSIDE' &&
      ['left', 'right', 'front-left', 'front-right', 'rear-left', 'rear-right'].includes(threat.zone)
    );
    if (!alongside) return;

    const side = alongside.sideDist < 0 ? 'left' : 'right';
    const driver = getDriverSurname(alongside.car);
    if (urgent) {
      this.emit('traffic.pinched', { driver, side }, {
        dedupeKey: `traffic.pinched.${side}`,
        bypassRateLimit: true,
        cooldownMs: 1800,
      });
      this.lastSpatialTrafficAt = t;
      return;
    }

    if (t - this.lastSpatialTrafficAt < 3500) return;
    const emitted = this.emit('traffic.alongside', { driver, side }, {
      dedupeKey: `traffic.alongside.${side}`,
      cooldownMs: 6000,
    });
    if (emitted) this.lastSpatialTrafficAt = t;
  }

  _checkPositionAndTraffic() {
    const positions = this.game.racePositions || [];
    const playerIndex = positions.findIndex(entry => entry.type === 'player');
    if (playerIndex < 0) return;

    const position = playerIndex + 1;
    const playerCar = this.game.car;
    const suppressPositionCalls = !!(playerCar?.dnf || playerCar?.isDestroyed || playerCar?.isWrecked);
    if (this.lastPosition === null) {
      this.lastPosition = position;
      this.pendingPosition = position;
      this.pendingPositionSince = nowMs();
    } else if (position !== this.pendingPosition) {
      this.pendingPosition = position;
      this.pendingPositionSince = nowMs();
    } else if (position !== this.lastPosition && !suppressPositionCalls && this._isPositionConfirmed(positions, playerIndex)) {
      if (position < this.lastPosition) {
        this.emit('race.position.gained', { position }, { dedupeKey: `pos.${position}.${this.game.playerLapCount}` });
      } else {
        const ahead = positions[playerIndex - 1];
        this.emit('race.position.lost', {
          driver: getDriverSurname(ahead),
          position,
        }, { dedupeKey: `pos.${position}.${this.game.playerLapCount}` });
      }
      this.lastPosition = position;
    } else if (position !== this.lastPosition) {
      if (suppressPositionCalls) this.lastPosition = position;
    }

    if (this.mode !== 'talkative') return;
    const t = nowMs();
    if (t - this.lastTrafficAt < 12000) return;

    const player = positions[playerIndex];
    const ahead = positions[playerIndex - 1];
    const behind = positions[playerIndex + 1];
    if (!player) return;

    const aheadGap = ahead ? this._progressGapSeconds(ahead, player) : Infinity;
    const behindGap = behind ? this._progressGapSeconds(player, behind) : Infinity;
    if (ahead && aheadGap < 2.5) {
      this.emit('traffic.ahead', {
        driver: getDriverSurname(ahead),
        gap: formatGap(aheadGap),
      }, { dedupeKey: `traffic.ahead.${ahead.key || ahead.driverCode}` });
      this.lastTrafficAt = t;
    } else if (behind && behindGap < 2.0) {
      this.emit('traffic.behind', {
        driver: getDriverSurname(behind),
        gap: formatGap(behindGap),
      }, { dedupeKey: `traffic.behind.${behind.key || behind.driverCode}` });
      this.lastTrafficAt = t;
    }
  }

  _checkSystems() {
    const car = this.game.car;
    if (!car) return;
    const battery = car.getBatteryPercent ? car.getBatteryPercent() : 100;
    // Re-arm the one-shot ERS-low warning once the battery climbs clear of the
    // clip band, so a later dip warns again instead of staying silent forever.
    const ersRearmPct = ENERGY_2026.CLIP_START_PCT + 10; // hysteresis above the clip band
    if (battery >= ersRearmPct) {
      this.thresholdState.delete('ers');
    } else if (battery < 20) {
      this._emitThreshold('ers', 20, 'systems.ers_low', { value: Math.round(battery) });
    }
    // Sustained clipping (deploy de-rated by low SOC) is the actual top-speed
    // killer. Unlike the one-shot ERS-low warning, this repeats on its cooldown
    // so the driver understands recurring clipping.
    if (battery < ENERGY_2026.CLIP_START_PCT) {
      this.emit('systems.ers_clipping', { value: Math.round(battery) }, { dedupeKey: 'systems.ers_clipping' });
    }

    if (Number.isFinite(car.fuel) && car.fuel < 5) {
      this._emitThreshold('fuel', 5, 'systems.fuel_low', { value: car.fuel.toFixed(1) });
    }

    if (Array.isArray(car.tireWear)) {
      const avg = car.tireWear.reduce((sum, value) => sum + value, 0) / car.tireWear.length;
      if (avg > 65) {
        this._emitThreshold('tires', 65, 'systems.tires_worn', { value: Math.round(avg) });
      }
    }

    const tireSurfaces = this.game.tireSurfaces || [];
    const offCount = tireSurfaces.filter(surface => surface && surface !== 'asphalt' && surface !== 'asphalt_runoff' && !isKerbSurface(surface)).length;
    if (offCount >= 4 && (car.getSpeed?.() || 0) > 8) {
      this.emit('systems.off_track', {}, { dedupeKey: 'systems.off_track' });
    }
  }

  _emitThreshold(key, threshold, id, params) {
    const previous = this.thresholdState.get(key);
    if (previous === threshold) return;
    this.thresholdState.set(key, threshold);
    this.emit(id, params, { dedupeKey: `${id}.${threshold}` });
  }

  // --- Qualifying coach ----------------------------------------------------

  _checkQualifyingCoach(t) {
    const g = this.game;
    if (g.gameMode !== 'qualifying' || !g.car) return;

    // Lazy-build the corner map + evaluator once the racing line is available.
    if (!this.coachBuilt && g.racingLine?.waypoints?.length) {
      // turnsLocal is in track coords; the racing line is built in world coords
      // (z negated, see ai/racing-line.js). Flip the turn markers to match so
      // buildCornerMap snaps each to the correct apex instead of its mirror.
      const turns = (g.track?.properties?.turnsLocal || []).map(t => ({ ...t, z: -t.z }));
      this.coachCornerMap = buildCornerMap(g.racingLine, {
        turns,
        getSectorForDistance: g.getSectorForDistance ? (d) => g.getSectorForDistance(d) : undefined,
      });
      this.coachEvaluator = new DrivingEvaluator(this.coachCornerMap);
      this.coachBuilt = true;
    }

    // Out lap: tyre/ERS/info readiness callouts; reset for the flying lap.
    if (!g.playerHasStartedLap) {
      this._coachOutlap(t);
      this.coachStartedLap = false;
      return;
    }

    // First flying lap begins.
    if (!this.coachStartedLap) {
      this.coachStartedLap = true;
      this.coachLapCount = g.playerLapCount;
      this.coachEvaluator?.resetLap();
    }

    // A lap just completed: flush, summarise, reset for the next.
    if (g.playerLapCount !== this.coachLapCount) {
      this.coachEvaluator?.flush();
      this._coachLapSummary();
      this.coachEvaluator?.resetLap();
      this.coachLapCount = g.playerLapCount;
    }

    // Live per-corner evaluation.
    if (this.coachEvaluator && this.coachCornerMap?.length) {
      const event = this.coachEvaluator.update(this._coachSample());
      if (event) this._emitCoachLive(t, event);
    }
  }

  _coachSample() {
    const g = this.game;
    const car = g.car;
    const wp = g.playerWaypoint || 0;
    const corner = this.coachCornerMap.find(c => wp >= c.entryWp && wp <= c.exitWp) || null;
    let apexDist = Infinity;
    let deviation = 0;
    if (corner) {
      apexDist = Math.hypot(car.position.x - corner.apexPoint.x, car.position.z - corner.apexPoint.z);
      const lp = g.racingLine.waypoints[wp];
      if (lp) deviation = Math.hypot(car.position.x - lp.x, car.position.z - lp.z);
    }
    const surfaces = g.tireSurfaces || [];
    const wheelsOff = surfaces.filter(s => s && s !== 'asphalt' && s !== 'asphalt_runoff' && !isKerbSurface(s)).length;
    return {
      wp,
      speedKmh: car.getSpeedKmh ? car.getSpeedKmh() : 0,
      apexDist,
      deviation,
      brake: car.lastBrake || 0,
      isLockingUp: !!car.isLockingUp,
      wheelsOff,
    };
  }

  _emitCoachLive(t, event) {
    if (t - this.lastCoachLiveAt < 6000) return; // keep live coaching sparse
    const id = {
      missed_apex: 'coach.corner.missed_apex',
      ran_wide: 'coach.corner.ran_wide',
      lockup: 'coach.corner.lockup',
      slow: 'coach.corner.slow',
    }[event.type];
    if (!id) return;
    const msg = this.emit(id, { corner: event.name, deficit: event.deficit }, { dedupeKey: `${id}.${event.name}` });
    if (msg) this.lastCoachLiveAt = t;
  }

  _coachLapSummary() {
    const summary = this.coachEvaluator?.getLapSummary() || [];
    const problems = summary.filter(r => !r.clean);
    if (problems.length === 0) {
      this.emit('coach.lap.clean', {}, { dedupeKey: 'coach.lap.clean' });
      return;
    }
    const phrase = (r) => {
      switch (r.primary?.type) {
        case 'missed_apex': return `the apex at ${r.name}`;
        case 'ran_wide': return `your line through ${r.name}`;
        case 'lockup': return `braking into ${r.name}`;
        case 'slow': return `speed through ${r.name}`;
        default: return r.name;
      }
    };
    const focus = problems.slice(0, 3).map(phrase).join(', ');
    this.emit('coach.lap.summary', { focus }, { dedupeKey: 'coach.lap.summary' });
  }

  _coachOutlap() {
    const g = this.game;
    const car = g.car;
    const temps = car.tireTemp;
    if (Array.isArray(temps) && temps.length) {
      const readiness = QUALIFYING_TIRE_READINESS[car.tireCompound] || QUALIFYING_TIRE_READINESS.MEDIUM;
      const frontAvg = (temps[0] + temps[1]) / 2;
      const rearAvg = (temps[2] + temps[3]) / 2;
      const ready = temps.every(temp => temp >= readiness.readyMin && temp <= readiness.readyMax);
      const warming = temps.some(temp => temp < readiness.readyMin);
      const overheating = temps.some(temp => temp >= readiness.overheat);

      if (overheating && !this.coachOutlapFlags.has('tires_overheating')) {
        this.coachOutlapFlags.add('tires_overheating');
        this.emit('coach.outlap.tires_overheating', {}, { dedupeKey: 'coach.outlap.tires_overheating' });
      } else if (ready && !this.coachOutlapFlags.has('tires_ready')) {
        this.coachOutlapFlags.add('tires_ready');
        this.emit('coach.outlap.tires_ready', {}, { dedupeKey: 'coach.outlap.tires_ready' });
      } else if (warming && !overheating && !this.coachOutlapFlags.has('tires_warming') && !this.coachOutlapFlags.has('tires_ready')) {
        this.coachOutlapFlags.add('tires_warming');
        this.emit('coach.outlap.tires_warming', { frontsLow: frontAvg < readiness.readyMin || frontAvg < rearAvg - 2 }, {
          dedupeKey: 'coach.outlap.tires_warming',
        });
      }
    }
    const batt = car.getBatteryPercent ? car.getBatteryPercent() : 0;
    if (batt >= 95 && !this.coachOutlapFlags.has('ers')) {
      this.coachOutlapFlags.add('ers');
      this.emit('coach.outlap.ers_ready', {}, { dedupeKey: 'coach.outlap.ers_ready' });
    }
    if (!this.coachOutlapFlags.has('info')) {
      this.coachOutlapFlags.add('info');
      const best = g.bestLapTime < Infinity ? formatLapTime(g.bestLapTime) : null;
      this.emit('coach.outlap.info', { best }, { dedupeKey: 'coach.outlap.info' });
    }
  }

  _checkPitState() {
    const state = this.game.pitStopManager?.getState('player');
    if (!state) return;

    if (state.pitRequested !== this.lastPitRequested || state.newCompound !== this.lastPitCompound) {
      if (state.pitRequested) {
        this.emit('pit.requested', { compound: state.newCompound || 'tires' }, { dedupeKey: `pit.requested.${state.newCompound}` });
      } else if (this.lastPitRequested) {
        this.emit('pit.cancelled', {}, { dedupeKey: 'pit.cancelled' });
      }
      this.lastPitRequested = state.pitRequested;
      this.lastPitCompound = state.newCompound;
    }

    if (state.pitState === this.lastPitState) return;
    if (state.pitState === PIT_STATES.PIT_ENTRY || state.pitState === PIT_STATES.PIT_LANE) {
      this.emit('pit.entry', {}, { dedupeKey: `pit.entry.${this.game.playerLapCount}` });
    } else if (state.pitState === PIT_STATES.STOPPING || state.pitState === PIT_STATES.STOPPED) {
      this.emit('pit.box', {}, { dedupeKey: `pit.box.${state.totalStops}` });
    } else if (state.pitState === PIT_STATES.PIT_EXIT && this.lastPitState !== null) {
      this.emit('pit.exit', {}, { dedupeKey: `pit.exit.${state.totalStops}` });
    }
    this.lastPitState = state.pitState;
  }

  _checkMandatoryPit() {
    const g = this.game;
    const strategy = g.raceStrategy;
    const state = g.pitStopManager?.getState('player');
    if (!strategy || !state) return;

    const requiredStops = Number(strategy.requiredStops) || 0;
    if (requiredStops <= 0) return;
    if ((state.totalStops || 0) >= requiredStops) return;
    if (!Number.isFinite(strategy.mandatoryPitDeadline)) return;
    if ((g.playerLapCount || 0) < (Number(strategy.mandatoryPitWarningLap) || 0)) return;

    this.emit('pit.mandatory', { deadline: strategy.mandatoryPitDeadline }, {
      dedupeKey: `pit.mandatory.${strategy.mandatoryPitDeadline}.${state.totalStops || 0}`,
      cooldownMs: 10000,
    });
  }

  _checkDamage() {
    const car = this.game.car;
    const components = car?.components;
    if (!components) return;

    // Suggest retirement if player is flat-out but crawling (same signal as AI crawl check)
    const crawling = !car.dnf
      && car.getSpeedKmh() < 65
      && (car.lastThrottle ?? 0) > 0.9;
    if (crawling) {
      this._crawlMs = (this._crawlMs || 0) + 16;
      if (this._crawlMs >= 8000 && !this.specialDamage.has('retire_suggest')) {
        this.specialDamage.add('retire_suggest');
        this.emit('damage.retire_suggest', {}, { dedupeKey: 'damage.retire_suggest' });
      }
    } else {
      this._crawlMs = 0;
    }

    if (car.dnf && !this.specialDamage.has('dnf')) {
      this.specialDamage.add('dnf');
      this.emit('damage.dnf', { reason: car.dnfReason || 'terminal damage' }, { dedupeKey: 'damage.dnf' });
    }

    for (const key of ['frontWing', 'rearWing', 'floor', 'nose', 'engine', 'ers', 'gearbox', 'halo', 'chassis']) {
      const component = components[key];
      if (!component) continue;
      this._checkComponentDamage(key, componentLabel(key), getDamageValue(component));
      if (component.detached && !this.specialDamage.has(`${key}.detached`)) {
        this.specialDamage.add(`${key}.detached`);
        this.emit('damage.detached', { component: componentLabel(key) }, { dedupeKey: `${key}.detached` });
      }
    }

    for (const corner of ['FL', 'FR', 'RL', 'RR']) {
      const suspension = components.suspension?.[corner];
      const wheel = components.wheels?.[corner];
      if (suspension) {
        this._checkComponentDamage(`suspension.${corner}`, `${CORNER_NAMES[corner]} suspension`, getDamageValue(suspension));
        if (suspension.broken && !this.specialDamage.has(`suspension.${corner}.broken`)) {
          this.specialDamage.add(`suspension.${corner}.broken`);
          this.emit('damage.severe', { component: `${CORNER_NAMES[corner]} suspension` }, { dedupeKey: `suspension.${corner}.broken` });
        }
      }
      if (wheel) {
        this._checkComponentDamage(`wheel.${corner}`, `${CORNER_NAMES[corner]} tire`, getDamageValue(wheel));
        if (wheel.punctured && !this.specialDamage.has(`wheel.${corner}.puncture`)) {
          this.specialDamage.add(`wheel.${corner}.puncture`);
          this.emit('damage.puncture', { corner: CORNER_NAMES[corner] }, { dedupeKey: `wheel.${corner}.puncture` });
        }
        if (wheel.detached && !this.specialDamage.has(`wheel.${corner}.detached`)) {
          this.specialDamage.add(`wheel.${corner}.detached`);
          this.emit('damage.detached', { component: `${CORNER_NAMES[corner]} wheel` }, { dedupeKey: `wheel.${corner}.detached` });
        }
      }
    }
  }

  _checkComponentDamage(key, label, damage) {
    const threshold = DAMAGE_THRESHOLDS.filter(value => damage >= value).pop() || 0;
    const previous = this.damageLevels.get(key) || 0;
    if (threshold <= previous) return;
    this.damageLevels.set(key, threshold);
    const id = threshold >= 75 ? 'damage.severe' : 'damage.component';
    this.emit(id, {
      component: label,
      severity: Math.round(damage),
    }, { dedupeKey: `damage.${key}.${threshold}` });
  }

  _playerPosition() {
    const idx = (this.game.racePositions || []).findIndex(entry => entry.type === 'player');
    return idx >= 0 ? idx + 1 : 1;
  }

  _progressGapSeconds(front, back) {
    const progressGap = (front.progress || 0) - (back.progress || 0);
    if (!Number.isFinite(progressGap) || progressGap < 0) return Infinity;
    const avgSpeed = Math.max(25, Math.min(95, ((front.speed || 0) + (back.speed || 0)) / 2 || 60));
    return progressGap / avgSpeed;
  }

  _isPositionConfirmed(positions, playerIndex) {
    const stableMs = this.mode === 'talkative' ? 900 : 1600;
    if (nowMs() - this.pendingPositionSince < stableMs) return false;

    const player = positions[playerIndex];
    if (!player) return false;

    if (playerIndex > 0) {
      const aheadGap = this._progressGapSeconds(positions[playerIndex - 1], player);
      if (aheadGap < 0.35) return false;
    }

    if (playerIndex < positions.length - 1) {
      const behindGap = this._progressGapSeconds(player, positions[playerIndex + 1]);
      if (behindGap < 0.35) return false;
    }

    return true;
  }
}

export const RACE_ENGINEER_PROFILES = CADENCE_PROFILES;
