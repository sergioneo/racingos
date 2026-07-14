const GFC_DRIVERS = [
  { code: 'LVO', name: 'Luca Voss', team: 'Titan Dynamics', color: 0x00a0a0, number: 1 },
  { code: 'ECR', name: 'Ethan Cross', team: 'Titan Dynamics', color: 0x00a0a0, number: 22 },

  { code: 'MSI', name: 'Mateo Silva', team: 'Scuderia Aurora', color: 0xdc0000, number: 16 },
  { code: 'NRO', name: 'Nico Rosetti', team: 'Scuderia Aurora', color: 0xdc0000, number: 44 },

  { code: 'AME', name: 'Alex Mercer', team: 'Nova Racing', color: 0xff8700, number: 4 },
  { code: 'TVA', name: 'Theo Vale', team: 'Nova Racing', color: 0xff8700, number: 81 },

  { code: 'FWE', name: 'Felix Weber', team: 'Zenith Motorsport', color: 0x00d2be, number: 63 },
  { code: 'DSA', name: 'Daniel Sato', team: 'Zenith Motorsport', color: 0x00d2be, number: 12 },

  { code: 'NBE', name: 'Noah Bennett', team: 'Atlas Motorsport', color: 0x005aff, number: 55 },
  { code: 'LHA', name: 'Lucas Hart', team: 'Atlas Motorsport', color: 0x005aff, number: 23 },

  { code: 'KNA', name: 'Kai Navarro', team: 'Pulse Academy Racing', color: 0x2b4562, number: 30 },
  { code: 'LTO', name: 'Liam Torres', team: 'Pulse Academy Racing', color: 0x2b4562, number: 41 },

  { code: 'SCR', name: 'Sebastian Cruz', team: 'Emerald GP', color: 0x006f62, number: 14 },
  { code: 'JMO', name: 'Julien Moreau', team: 'Emerald GP', color: 0x006f62, number: 18 },

  { code: 'TRE', name: 'Tyler Reed', team: 'Forge Competition', color: 0x888888, number: 31 },
  { code: 'MFL', name: 'Marcus Flynn', team: 'Forge Competition', color: 0x888888, number: 87 },

  { code: 'ALA', name: 'Adrien Laurent', team: 'Orion Racing', color: 0xff69b4, number: 10 },
  { code: 'GCO', name: 'Gabriel Costa', team: 'Orion Racing', color: 0xff69b4, number: 43 },

  { code: 'VPE', name: 'Viktor Petrov', team: 'Falcon Racing', color: 0x0a1930, number: 99 },
  { code: 'DRU', name: 'Dante Ruiz', team: 'Falcon Racing', color: 0x0a1930, number: 5 },

  { code: 'MCO', name: 'Mason Cole', team: 'Vanguard Motors', color: 0xf0f0f0, number: 11 },
  { code: 'OBR', name: 'Owen Brooks', team: 'Vanguard Motors', color: 0xf0f0f0, number: 33 },

  { code: 'RQU', name: 'Ryder Quinn', team: 'Apex Velocity GP', color: 0xd4af37, number: 27 },
  { code: 'JCA', name: 'Jace Calloway', team: 'Apex Velocity GP', color: 0xd4af37, number: 77 },
];

export const GFC_TEAMS = [
  { name: 'Titan Dynamics', color: 0x00a0a0, drivers: ['LVO', 'ECR'] },
  { name: 'Scuderia Aurora', color: 0xdc0000, drivers: ['MSI', 'NRO'] },
  { name: 'Nova Racing', color: 0xff8700, drivers: ['AME', 'TVA'] },
  { name: 'Zenith Motorsport', color: 0x00d2be, drivers: ['FWE', 'DSA'] },
  { name: 'Atlas Motorsport', color: 0x005aff, drivers: ['NBE', 'LHA'] },
  { name: 'Pulse Academy Racing', color: 0x2b4562, drivers: ['KNA', 'LTO'] },
  { name: 'Emerald GP', color: 0x006f62, drivers: ['SCR', 'JMO'] },
  { name: 'Forge Competition', color: 0x888888, drivers: ['TRE', 'MFL'] },
  { name: 'Orion Racing', color: 0xff69b4, drivers: ['ALA', 'GCO'] },
  { name: 'Falcon Racing', color: 0x0a1930, drivers: ['VPE', 'DRU'] },
  { name: 'Vanguard Motors', color: 0xf0f0f0, drivers: ['MCO', 'OBR'] },
  { name: 'Apex Velocity GP', color: 0xd4af37, drivers: ['RQU', 'JCA'] },
];

export const TEAM_CAR_PERFORMANCE = {
  'Titan Dynamics': {
    tier: 0, power: 1.012, grip: 1.008, downforce: 1.006, drag: 0.990, brake: 1.004, targetSpeed: 1.000,
  },
  'Scuderia Aurora': {
    tier: 0, power: 1.010, grip: 1.006, downforce: 1.005, drag: 0.992, brake: 1.003, targetSpeed: 0.999,
  },
  'Nova Racing': {
    tier: 1, power: 1.006, grip: 1.004, downforce: 1.003, drag: 0.995, brake: 1.002, targetSpeed: 0.998,
  },
  'Zenith Motorsport': {
    tier: 1, power: 1.003, grip: 1.002, downforce: 1.002, drag: 0.997, brake: 1.001, targetSpeed: 0.997,
  },
  'Atlas Motorsport': {
    tier: 2, power: 1.000, grip: 1.000, downforce: 1.000, drag: 1.000, brake: 1.000, targetSpeed: 0.996,
  },
  'Pulse Academy Racing': {
    tier: 2, power: 0.997, grip: 0.998, downforce: 0.999, drag: 1.002, brake: 0.999, targetSpeed: 0.994,
  },
  'Emerald GP': {
    tier: 2, power: 0.996, grip: 0.998, downforce: 0.998, drag: 1.003, brake: 0.999, targetSpeed: 0.994,
  },
  'Forge Competition': {
    tier: 3, power: 0.992, grip: 0.996, downforce: 0.997, drag: 1.006, brake: 0.998, targetSpeed: 0.992,
  },
  'Orion Racing': {
    tier: 3, power: 0.990, grip: 0.995, downforce: 0.996, drag: 1.008, brake: 0.998, targetSpeed: 0.990,
  },
  'Falcon Racing': {
    tier: 4, power: 0.986, grip: 0.994, downforce: 0.995, drag: 1.010, brake: 0.997, targetSpeed: 0.988,
  },
  'Vanguard Motors': {
    tier: 4, power: 0.984, grip: 0.993, downforce: 0.994, drag: 1.012, brake: 0.997, targetSpeed: 0.987,
  },
  'Apex Velocity GP': {
    tier: 4, power: 0.982, grip: 0.992, downforce: 0.993, drag: 1.014, brake: 0.996, targetSpeed: 0.986,
  },
};

export function getTeamCarPerformance(teamName) {
  const profile = TEAM_CAR_PERFORMANCE[teamName] || TEAM_CAR_PERFORMANCE['Atlas Motorsport'];
  return { ...profile, teamName };
}

export function getAllDrivers() {
  return GFC_DRIVERS.slice();
}

export function getDriversByTeam(teamName) {
  return GFC_DRIVERS.filter(d => d.team === teamName);
}

export function getDriverByCode(code) {
  return GFC_DRIVERS.find(d => d.code === code);
}

export function getTeamByName(teamName) {
  return GFC_TEAMS.find(t => t.name === teamName);
}

export function shuffleArray(array) {
  const result = array.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Get a random pool of drivers for AI selection.
 * @param {number} count - Number of drivers to select
 * @param {string} playerTeam - Player's team name (to limit teammates)
 * @param {Array<string>} excludeCodes - Driver codes to exclude
 * @returns {Array} Array of driver objects
 */
export function getRandomDriverPool(count, playerTeam = null, excludeCodes = []) {
  let pool = GFC_DRIVERS.slice();

  if (excludeCodes.length > 0) {
    pool = pool.filter(d => !excludeCodes.includes(d.code));
  }

  if (playerTeam) {
    const teammates = pool.filter(d => d.team === playerTeam);
    if (teammates.length > 1) {
      const randomIndex = Math.floor(Math.random() * teammates.length);
      const teammateToRemove = teammates[randomIndex];
      pool = pool.filter(d => d.code !== teammateToRemove.code);
    }
  }

  pool = shuffleArray(pool);
  return pool.slice(0, Math.min(count, pool.length));
}

export function getDriverInfo(index) {
  return GFC_DRIVERS[index % GFC_DRIVERS.length];
}

const DRIVER_TIERS = {
  'LVO': 0, 'AME': 0, 'MSI': 0, 'NRO': 0,
  'FWE': 1, 'TVA': 1, 'NBE': 1, 'SCR': 1,
  'KNA': 2, 'ALA': 2, 'LHA': 2, 'VPE': 2, 'DSA': 2, 'TRE': 2, 'RQU': 2,
  'JMO': 3, 'MFL': 3, 'GCO': 3, 'DRU': 3, 'LTO': 3, 'ECR': 3, 'MCO': 3, 'OBR': 3, 'JCA': 3,
};

export function generateDriverPersonality(index, difficulty = 'hard') {
  const driver = getDriverInfo(index);
  return generateDriverPersonalityFromDriver(driver, index, difficulty);
}

export function generateDriverPersonalityFromDriver(driver, index = 0, difficulty = 'hard') {
  const rand = (salt) => {
    const x = Math.sin((index + 1) * 12.9898 + salt * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  const seed = 0;

  const tier = DRIVER_TIERS[driver.code] ?? 3;

  const diffBase = { easy: 0.86, medium: 0.93, hard: 1.0 }[difficulty] || 1.0;

  const difficultyAdjustment = { easy: -0.04, medium: -0.02, hard: 0 }[difficulty] || 0;
  const extractionBase = 0.93 + difficultyAdjustment;
  const tierDrop = tier * 0.007;
  const jitter = rand(seed) * 0.006;
  const skill = Math.max(0.88, extractionBase - tierDrop - jitter);

  const brakingDrop = tier * 0.006;
  const braking = Math.max(0.89, extractionBase - brakingDrop - rand(3) * 0.006);

  const consistency = Math.max(0.86, 0.96 + difficultyAdjustment - tier * 0.012 - rand(4) * 0.010);

  return {
    skillLevel: skill,
    aggressiveness: (0.25 + rand(1) * 0.55) * (1 - 0.25 * skill),
    reactionTime: 0.015 + tier * 0.012 + rand(2) * 0.02,
    brakingConfidence: braking,
    consistency,
    difficulty,
    teamColor: driver.color,
    driverCode: driver.code,
    driverName: driver.name,
    teamName: driver.team,
    carPerformance: getTeamCarPerformance(driver.team),
  };
}
