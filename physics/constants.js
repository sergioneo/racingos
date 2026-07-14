// Tire Compounds
export const TIRE_COMPOUNDS = {
  SOFT: {
    name: 'Soft',
    color: 0xff0000,
    grip: 1.05,
    degradation: 0.025,   // ~2.7%/lap avg → ~18 laps to 50% wear
    optimalTemp: 95,
    tempWindow: 20,
    blanketTemp: 70,
    warmupRate: 0.15
  },
  MEDIUM: {
    name: 'Medium',
    color: 0xffff00,
    grip: 1.0,
    degradation: 0.016,   // ~1.7%/lap avg → ~30 laps to 50% wear
    optimalTemp: 100,
    tempWindow: 25,
    blanketTemp: 70,
    warmupRate: 0.12
  },
  HARD: {
    name: 'Hard',
    color: 0xffffff,
    grip: 0.95,
    degradation: 0.010,   // ~1.1%/lap avg → ~45 laps to 50% wear
    optimalTemp: 105,
    tempWindow: 30,
    blanketTemp: 70,
    warmupRate: 0.08
  },
  INTER: {
    name: 'Inter',
    color: 0x00ff00,
    grip: 0.86,
    degradation: 0.015,
    optimalTemp: 75,
    tempWindow: 24,
    blanketTemp: 58,
    warmupRate: 0.16
  },
  WET: {
    name: 'Wet',
    color: 0x0088ff,
    grip: 0.78,
    degradation: 0.013,
    optimalTemp: 65,
    tempWindow: 22,
    blanketTemp: 40,
    warmupRate: 0.18
  }
};

// Physics Constants and Car Physics

// Car Dimensions (meters) - based on open-wheel racing car specifications
// Total length: ~5.5m, Width: 2.0m (max), Wheelbase: 3.6m
export const CAR_DIMENSIONS = {
  LENGTH: 5.5,           // Total car length (front wing to rear wing)
  WIDTH: 2.0,            // Maximum width (including tires)
  HEIGHT: 0.95,          // Maximum height
  WHEELBASE: 3.6,        // Distance between front and rear axles
  TRACK_WIDTH: 1.6,      // Distance between left and right wheels
  FRONT_OVERHANG: 1.2,   // Front axle to front wing tip
  REAR_OVERHANG: 0.7,    // Rear axle to rear wing tip
  COCKPIT_POSITION: 0.0, // Cockpit/driver position relative to car center
};

// Collision configuration
export const CAR_COLLISION = {
  // Car-to-car collision: Use 3 spheres for better accuracy
  // This prevents nose-to-tail phasing while allowing side-by-side racing
  SPHERES: [
    { offset: { x: 1.8, y: 0, z: 0 }, radius: 1.0 },  // Front (nose/front wing)
    { offset: { x: 0, y: 0, z: 0 }, radius: 1.1 },    // Center (cockpit/sidepods)
    { offset: { x: -1.8, y: 0, z: 0 }, radius: 1.0 }, // Rear (engine/rear wing)
  ],
  // Independent top-down wheel contact.
  WHEEL_RADIUS: 0.20,
  WHEEL_RESTITUTION: 0.04,
  WHEEL_TORQUE_SCALE: 0.08,
  // Fallback single sphere radius (for simple checks)
  SINGLE_SPHERE_RADIUS: 2.2,
  
  // Barrier collision: Check multiple points on car body
  BARRIER_CHECK_POINTS: [
    { x: 0, z: 0 },              // center
    { x: 2.5, z: 0 },            // front center
    { x: -2.5, z: 0 },           // rear center
    { x: 2.2, z: 1.0 },          // front left
    { x: 2.2, z: -1.0 },         // front right
    { x: -2.2, z: 1.0 },         // rear left
    { x: -2.2, z: -1.0 },        // rear right
  ],
  BARRIER_SPHERE_RADIUS: 0.15,   // Radius for each barrier check point
};

// Component collision zones for damage calculation (in car local space)
// x: forward, y: up, z: right
export const COLLISION_ZONES = {
  frontWing: { type: 'box', center: {x: 2.4, y: 0.15, z: 0}, size: {x: 0.5, y: 0.15, z: 1.9} },
  nose: { type: 'box', center: {x: 1.9, y: 0.3, z: 0}, size: {x: 0.9, y: 0.4, z: 0.5} },
  frontLeftWheel: { type: 'sphere', center: {x: 1.8, y: 0.35, z: -0.8}, radius: 0.38 },
  frontRightWheel: { type: 'sphere', center: {x: 1.8, y: 0.35, z: 0.8}, radius: 0.38 },
  frontLeftSuspension: { type: 'box', center: {x: 1.5, y: 0.4, z: -0.65}, size: {x: 0.5, y: 0.2, z: 0.3} },
  frontRightSuspension: { type: 'box', center: {x: 1.5, y: 0.4, z: 0.65}, size: {x: 0.5, y: 0.2, z: 0.3} },
  sideLeft: { type: 'box', center: {x: 0, y: 0.5, z: -0.95}, size: {x: 3.0, y: 0.6, z: 0.2} },
  sideRight: { type: 'box', center: {x: 0, y: 0.5, z: 0.95}, size: {x: 3.0, y: 0.6, z: 0.2} },
  floor: { type: 'box', center: {x: -0.2, y: 0.1, z: 0}, size: {x: 2.5, y: 0.1, z: 1.6} },
  engine: { type: 'box', center: {x: -1.2, y: 0.5, z: 0}, size: {x: 1.4, y: 0.6, z: 1.0} },
  rearLeftWheel: { type: 'sphere', center: {x: -1.8, y: 0.35, z: -0.8}, radius: 0.38 },
  rearRightWheel: { type: 'sphere', center: {x: -1.8, y: 0.35, z: 0.8}, radius: 0.38 },
  rearLeftSuspension: { type: 'box', center: {x: -1.5, y: 0.4, z: -0.65}, size: {x: 0.5, y: 0.2, z: 0.3} },
  rearRightSuspension: { type: 'box', center: {x: -1.5, y: 0.4, z: 0.65}, size: {x: 0.5, y: 0.2, z: 0.3} },
  rearWing: { type: 'box', center: {x: -2.4, y: 0.7, z: 0}, size: {x: 0.4, y: 0.5, z: 1.8} },
  gearbox: { type: 'box', center: {x: -2.0, y: 0.4, z: 0}, size: {x: 0.7, y: 0.4, z: 0.8} }
};

// Barrier properties for different types
export const BARRIER_PROPERTIES = {
  1: { name: 'Armco', absorption: 0.48, restitution: 0.035, scrapeFriction: 0.20, spinFactor: 0.030, damageMultiplier: 1.0, sparkBias: 0.8 },
  2: { name: 'SafeBarrier', absorption: 0.72, restitution: 0.025, scrapeFriction: 0.26, spinFactor: 0.018, damageMultiplier: 0.62, sparkBias: 0.25 },
  3: { name: 'TireWall', absorption: 0.78, restitution: 0.030, scrapeFriction: 0.32, spinFactor: 0.016, damageMultiplier: 0.72, sparkBias: 0.15 },
  4: { name: 'Concrete', absorption: 0.38, restitution: 0.020, scrapeFriction: 0.16, spinFactor: 0.038, damageMultiplier: 1.45, sparkBias: 1.0 }
};

export const CAR = {
  MASS: 768,  // 2026: lighter, more agile car (was 798). MASS_DISTRIBUTION sums to match.
  WHEELBASE: CAR_DIMENSIONS.WHEELBASE,
  TRACK_WIDTH: CAR_DIMENSIONS.TRACK_WIDTH,
  CG_HEIGHT: 0.25,
  
  // Engine - 2026 regulations (battery-centred): ICE reduced, MGU-K central.
  // ICE ~400kW (~540 HP) + MGU-K up to 350kW (electric) = ~750kW (~1010 HP) peak.
  // Race pace leans on MEDIUM electric deploy; ICE no longer dominates.
  // NOTE: MAX_POWER is documentation only — engine FORCE is driven by MAX_TORQUE.
  MAX_POWER: 400000,  // ~400 kW ICE (doc only; reduced from 485 kW for 2026 balance)
  MAX_TORQUE: 370,    // Nm ICE — drives engine force; reduced from 450 (≈ -18%, ICE→~400kW)
  MAX_RPM: 15000,
  IDLE_RPM: 4000,
  
  // Gear ratios - calculated for 15,000 RPM, 0.33m tire radius
  // Target speeds: 1st: 100, 2nd: 140, 3rd: 180, 4th: 220, 5th: 260, 6th: 300, 7th: 340, 8th: 380 km/h
  // Formula: speed = (rpm / gear_ratio / final_drive) * tire_circumference * 60 / 1000
  GEAR_RATIOS: [0, 2.8, 2.2, 1.8, 1.5, 1.25, 1.05, 0.9, 0.78],
  REVERSE_RATIO: -2.8,
  FINAL_DRIVE: 3.2,  // Reduced from 4.8 (was too short)
  DRIVETRAIN_EFFICIENCY: 0.95,
  
  // Realistic aerodynamics
  DRAG_COEFF: 0.75,   // Baseline race trim; low-drag mode handles Monza-style straights
  FRONTAL_AREA: 1.5,
  AIR_DENSITY: 1.225,
  
  // Active Aero modes (2026 regulations - manual driver override, not DRS)
  // STANDARD: High downforce for corners
  // LOW_DRAG_STRAIGHT: Reduced drag/downforce for straights (driver activated)
  AERO_MODES: {
    STANDARD: { dragMult: 1.0, downforceMult: 1.0 },
    LOW_DRAG_STRAIGHT: { dragMult: 0.55, downforceMult: 0.45 }
  },
  
  // ERS - 2026 regulations
  // Total power: ICE ~400kW (540 HP) + MGU-K 350kW (470 HP) = ~750kW (1010 HP) peak
  // ICE max: 400kW continuous, ERS provides boost for limited duration per lap
  ERS_MAX_DEPLOY_KW: 250,     // 250 kW = 335 HP electric (reduced from 350 for realism)
                              // 2026 spec allows 350kW peak, but sustained is lower
  ERS_MAX_HARVEST_KW: 150,    // Max regen under braking
  ERS_BATTERY_MAX_KWH: 1.8,   // Usable race energy store for sustained straight deployment
  ERS_LAP_DEPLOY_BUDGET_KWH: 1.8,   // Match battery so long straights do not clip unrealistically early
  
  // ERS deployment modes (kW) - strategy-based, not throttle-based
  ERS_DEPLOY_CRUISE_KW: 0,    // Default: no deployment (coasting/cruising)
  ERS_DEPLOY_EXIT_KW: 80,     // Corner exit acceleration (reduced from 100)
  ERS_DEPLOY_STRAIGHT_KW: 180, // Long straights; must sustain low-drag top speed
  ERS_DEPLOY_OVERTAKE_KW: 200, // Overtake/defend mode (reduced from 300)
  ERS_DEPLOY_QUALI_KW: 250,   // Qualifying mode (max attack, reduced from 320)
  ERS_DEPLOY_BASE_KW: 120,    // Legacy: base deployment (proportional to throttle) - DEPRECATED
  
  // Downforce coefficient (calculated as coeff * speed^2).
  // 2026: reduced ~13% to bias the grip cut toward AERO-DEPENDENT high-speed grip
  // (downforce scales with v²), leaving mechanical TIRE_GRIP intact so slow corners
  // are roughly unchanged but fast corners are less planted than 2025-style cars.
  DOWNFORCE_COEFF: 3.6,   // was 4.15 (~13% high-speed grip reduction)

  TIRE_GRIP: 2.0,         // mechanical grip preserved (slow-corner grip unchanged)
  TIRE_RADIUS: 0.33,
  ROLLING_RESISTANCE: 0.015,
  
  MAX_BRAKE_FORCE: 35000,
  BRAKE_BIAS: 0.58,
  
  MAX_STEER_ANGLE: 0.28,

  // Mass distribution for yaw inertia calculation (x: forward from geometric center)
  MASS_DISTRIBUTION: [
    { mass: 35, x: 2.2 },    // front wing + nose
    { mass: 55, x: 1.8 },    // front axle assembly (suspension, brakes, wheels)
    { mass: 80, x: 0.5 },    // driver + seat
    { mass: 200, x: -0.8 },  // engine/PU
    { mass: 100, x: -0.3 },  // battery/ERS/electronics
    { mass: 55, x: -1.8 },   // rear axle assembly (suspension, brakes, wheels)
    { mass: 35, x: -2.2 },   // rear wing + gearbox tail
    { mass: 70, x: 1.0 },    // monocoque front section (safety cell) — 2026 lightweighting
    { mass: 70, x: 0.0 },    // monocoque center (floor, belly) — 2026 lightweighting
    { mass: 68, x: -1.0 },   // monocoque rear section (engine cover) — 2026 lightweighting
  ],
  FUEL_CG_X: -0.2,
  WHEEL_LATERAL_OFFSET: 0.8,
  WHEEL_MASS: 12,  // kg - Wheel assembly mass for yaw inertia calculation
};

// ============================================================================
// TIRE PHYSICS CONSTANTS
// ============================================================================
// Pacejka-inspired tire model with wear, temperature, and surface effects

export const TIRE_PHYSICS = {
  // Minimum velocity for slip angle calculations (m/s)
  // Below this speed, slip angles become unstable
  SLIP_MIN_VELOCITY: 2.0,     // 2 m/s = 7.2 km/h
  
  // Slip angle model (Pacejka simplified)
  // Fy = -Fz * mu * sin(C * atan(B * alpha))
  // where B = stiffness, C = shape factor
  SLIP_STIFFNESS: 7.0,        // B coefficient - slip angle stiffness (1/rad)
                              // Higher = more responsive, peak at lower slip
                              // Real F1: 8-12, Sim: 7 (more forgiving)
  
  FORCE_SHAPE_FACTOR: 1.5,    // C coefficient - force curve shape
                              // 1.0 = sine wave, >1.0 = flatter peak
                              // Controls how "peaky" the grip is
  
  // Combined slip (friction circle/ellipse)
  // (Fx/Fx_max)^n + (Fy/Fy_max)^n <= 1
  COMBINED_SLIP_EXPONENT: 2.4, // Superellipse exponent
                               // 2.0 = perfect ellipse, >2.0 = more forgiving
                               // Allows more combined accel + steering
  
  // Load sensitivity
  MIN_NORMAL_FORCE_MULTIPLIER: 0.15, // Minimum weight on axle (15% of static)
                                    // Prevents division by zero and unrealistic lift-off
  
  // Grip multipliers
  PEAK_GRIP: 2.0,              // Base tire-road friction coefficient (mu)
                              // 2.0 = ~2g lateral on optimal surface
                              // Real F1: 1.8-2.2 depending on compound/temp
  
  // Wear model
  // Units: % of tire life per second at reference conditions
  // Actual wear = base * (1 + slip + spin + brake) * surface * temp * dt
  WEAR: {
    BASE_DEGRADATION: {
      SOFT: 0.025,            // ~2.7%/lap avg → ~18 laps to 50% wear
      MEDIUM: 0.016,          // ~1.7%/lap avg → ~30 laps to 50% wear
      HARD: 0.010,            // ~1.1%/lap avg → ~45 laps to 50% wear
      INTER: 0.015,
      WET: 0.013,
    },
    SLIP_MULTIPLIER: 0.8,     // Wear from slip angles (per radian)
    SPIN_THRESHOLD: 0.7,      // Throttle threshold for spin wear (70%)
    SPIN_MULTIPLIER: 0.5,     // Wear from wheelspin
    BRAKE_MULTIPLIER: 0.3,    // Wear from braking
    TEMP_MULTIPLIER: 0.03,    // Extra wear per °C outside optimal window
    FRONT_SLIP_BIAS: 0.5,     // Extra wear on front tires from steering
    SURFACE_MULTIPLIERS: {    // Wear rate by surface type
      ASPHALT: 1.0,           // Baseline
      PAINTED_APRON: 1.4,     // Concrete/painted apron — slightly abrasive
      ANTI_CUT: 2.2,          // Deliberately rough paint — punishes cutting
      KERB: 1.8,              // 80% more wear on kerbs
      GRASS: 3.5,             // 250% more wear on grass
      GRAVEL: 5.0,            // 400% more wear on gravel
    },
    GRIP_LOSS_AT_100_PCT: 0.4, // 40% grip loss at 100% wear
  },
  
  // Temperature model (Celsius)
  TEMP: {
    MIN: 30,                  // Hard simulation floor; compound grip windows define "cold"
    MAX: 140,                 // Maximum tire temp (°C) - above this is "overheated"
    BASE_CARCASS_TEMP: 85,    // Natural resting carcass temperature (°C)
                              // Renamed from AMBIENT - this is tire temp, not air temp
    
    // Heat generation (per second)
    FRICTION_MULTIPLIER: 0.25, // Heat from slip friction (per unit slip * speed)
    BRAKE_HEAT_FRONT: 35,     // Heat from front brakes (°C/s at 100% brake)
    BRAKE_HEAT_REAR: 20,      // Heat from rear brakes (°C/s at 100% brake)
    FLEX_MULTIPLIER: 0.08,    // Heat from carcass flex (per km/h)
    BASE_MULTIPLIER: 0.05,    // Baseline heat from rolling (per km/h)
    
    // Cooling (per second)
    AIR_COOLING_MULTIPLIER: 0.04,  // Airflow cooling rate
    AIR_COOLING_SPEED_DIV: 100,    // Speed divisor for airflow (km/h)
    AIR_TEMP: 60,                  // Ambient air temperature (°C) for cooling calc
                                   // Renamed from AIR_COOLING_AMBIENT
    NATURAL_COOLING: 0.005,        // Passive cooling to ambient
    
    // Grip effects
    MIN_GRIP_FACTOR: 0.6,     // Minimum grip from temperature (60%)
    GRIP_LOSS_PER_DEG: 0.015, // Grip loss per °C outside optimal window
  },
};

export const TIRE_PRESSURE = {
  DEFAULT_COLD: {
    FRONT: 23.0,
    REAR: 21.5,
  },
  RANGE: {
    FRONT: { MIN: 20.0, MAX: 27.0 },
    REAR: { MIN: 19.0, MAX: 26.0 },
    STEP: 0.5,
  },
  DISPLAY: {
    MIN_HOT: 17.0,
    MAX_HOT: 32.0,
  },
  TEMP_BASELINE: 85,
  TEMP_RISE_PER_DEG_C: 0.065,
  EFFECT: {
    GRIP_LOW_PER_PSI: 0.006,
    GRIP_HIGH_PER_PSI: 0.008,
    GRIP_ABS_PENALTY_PER_PSI: 0.0015,
    MIN_GRIP_MULT: 0.975,
    MAX_GRIP_MULT: 1.02,
    ROLLING_PER_PSI: 0.0075,
    MIN_ROLLING_MULT: 0.97,
    MAX_ROLLING_MULT: 1.035,
    WARMUP_LOW_PER_PSI: 0.035,
    WARMUP_HIGH_PER_PSI: 0.012,
    MIN_WARMUP_MULT: 0.94,
    MAX_WARMUP_MULT: 1.14,
    WEAR_LOW_PER_PSI: 0.04,
    WEAR_HIGH_PER_PSI: 0.016,
    WEAR_ABS_PER_PSI: 0.004,
    MIN_WEAR_MULT: 1.0,
    MAX_WEAR_MULT: 1.18,
    STEERING_LOW_DAMPING_PER_PSI: 0.018,
    STEERING_HIGH_RESPONSE_PER_PSI: 0.01,
    MIN_STEERING_DAMPING: 0.96,
    MAX_STEERING_DAMPING: 1.07,
    SLIP_FALLOFF_HIGH_PER_PSI: 0.035,
    SLIP_FALLOFF_LOW_PER_PSI: -0.015,
    MIN_SLIP_FALLOFF_MULT: 0.96,
    MAX_SLIP_FALLOFF_MULT: 1.12,
  },
};

// ============================================================================
// AERODYNAMICS CONSTANTS
// ============================================================================

export const AERODYNAMICS = {
  // Downforce distribution (must sum to 1.0)
  FRONT_DISTRIBUTION: 0.42,   // 42% front, 58% rear
  REAR_DISTRIBUTION: 0.58,    // Typical F1: 40-45% front for balance
  
  // Aero efficiency (yaw sensitivity)
  YAW_DRAG_MULTIPLIER: 2.5,   // Drag increase with sideslip angle
  STALL_THRESHOLD: 0.14,      // Slip angle where aero starts stalling (rad, ~8°)
  STALL_MAX_SLIP: 1.4,        // Maximum slip for stall calculation (rad)
  STALL_MULTIPLIER: 1.1,      // Stall curve multiplier
  MIN_EFFICIENCY: 0.05,       // Minimum aero efficiency when stalled (5%)
  
  // Active aero (DRS)
  TRANSITION_SPEED: 5.0,      // DRS transition speed (1/s, ~200ms full transition)
};

// ============================================================================
// VEHICLE DYNAMICS
// ============================================================================

export const VEHICLE_DYNAMICS = {
  // Weight distribution (static, must sum to 1.0)
  FRONT_WEIGHT_DIST: 0.44,    // 44% front static weight
  REAR_WEIGHT_DIST: 0.56,     // 56% rear static weight
                              // F1 typically 45-46% front, but 44% gives better turn-in
  
  // Steering
  STEER_SPEED: 4.5,           // Steering rack speed (rad/s)
                              // How fast wheels turn to target angle
  STEER_DEADZONE: 0.01,       // Input deadzone (1%)
  STEER_RETURN_DAMPING: 0.90, // Self-centering when input released (90% retention per frame)
  
  // Speed-sensitive steering (max wheel angle in radians by speed)
  // Real F1: 3-5° at 300 km/h, up to 15-18° for hairpins
  STEER_ANGLE_BY_SPEED: [
    { speed: 0,    angle: 0.32 },   // 18.3° - Pit lane, hairpins (< 50 km/h)
    { speed: 50,   angle: 0.26 },   // 14.9° - Slow corners (50-120 km/h)
    { speed: 120,  angle: 0.20 },   // 11.5° - Medium speed (120-200 km/h)
    { speed: 200,  angle: 0.12 },   // 6.9°  - High speed (200+ km/h)
  ],
  
  // Brake steer reduction (steering less effective under braking)
  // NOTE: Reduced from 0.55 to 0.25 to avoid stacking with BRAKING.LATERAL_REDUCTION
  BRAKE_STEER: {
    INPUT_RANGE: [0.25, 0.9],   // Brake input range for effect (25% to 90%)
    SPEED_RANGE: [80, 180],     // Speed range for effect (km/h)
    MAX_REDUCTION: 0.25,        // Maximum steering reduction (25%, reduced from 55%)
  },
  
  // Damage steering pull
  DAMAGE_IMBALANCE_THRESHOLD: 0.05, // Damage asymmetry to notice (5%)
  DAMAGE_SPEED_FACTOR: 60,          // Speed normalization (m/s)
  DAMAGE_PULL_MULTIPLIER: 0.05,     // Steering pull per damage unit
  
  // Angular damping
  ANGULAR_DAMPING: 2.0,       // Yaw damping coefficient (1/s)
                             // Higher = more stable, less rotation
  
  // Load transfer filtering
  LONG_ACCEL_FILTER: 0.85,    // Previous value weight (low-pass filter)
  LONG_ACCEL_NEW: 0.15,       // New value weight
  
  // Inertia
  INERTIA_UPDATE_RATE: 60,    // Frames between inertia recalculation

  // Visual body pitch only. This does not affect vehicle physics.
  VISUAL_PITCH: {
    SLOPE_MIN: -0.035,        // Clamp terrain pitch so wheels do not visually hang in the air
    SLOPE_MAX: 0.035,
    DOWNFORCE_AMOUNT: 0.002,   // Nose-down aero rake at reference speed
    DOWNFORCE_REF_SPEED: 90,  // m/s
    THROTTLE_SQUAT: 0.0015,
    BRAKE_DIVE: 0.002,
    HANDBRAKE_EQUIVALENT: 0.25,
    MIN: -0.007,
    MAX: 0.0045,
    RESPONSE: 3,
  },

  // Temporary crash recovery layer. These values are intentionally separate
  // from the normal tire model so racing behavior stays stable until contact,
  // heavy damage, or extreme sideways motion occurs.
  IMPACT_RECOVERY: {
    DURATION_MIN: 0.35,
    DURATION_MAX: 2.4,
    SEVERITY_DECAY: 1.35,
    LINEAR_DAMPING: 2.6,
    SIDEWAYS_LINEAR_DAMPING: 3.6,
    LATERAL_SCRUB: 7.5,
    YAW_DAMPING: 7.0,
    DAMAGED_LINEAR_DAMPING: 0.07,
    DAMAGED_YAW_DAMPING: 2.8,
    SIDEWAYS_START: 0.22,
    SIDEWAYS_FULL: 1.15,
    SIDEWAYS_SPEED_START: 10,
    MAX_ANGULAR_VELOCITY: 5.8,
    MAX_SEVERE_ANGULAR_VELOCITY: 3.6,
    VISUAL_PITCH_KICK: 0.022,
    VISUAL_ROLL_KICK: 0.038,
    VISUAL_DECAY: 5.5,
  },
};

// ============================================================================
// POWERTRAIN CONSTANTS
// ============================================================================

export const POWERTRAIN = {
  // Engine
  RPM_SMOOTHING: 0.12,        // RPM change rate (12% per frame)
  THROTTLE_THRESHOLD: 0.1,    // Min throttle for engine rev
  MAX_RPM_RATIO: 0.95,        // 95% of max RPM threshold
  POWER_RPM_MIN: 0.5,         // 50% of power RPM as minimum
  
  // Gearbox (shift speeds in km/h)
  UPSHIFT_SPEEDS: [0, 85, 125, 165, 210, 255, 300, 345],
  DOWNSHIFT_SPEEDS: [0, 50, 90, 130, 175, 220, 265, 310],
  
  // Reverse gear logic (arcade auto-reverse via the brake pedal)
  REVERSE: {
    EXIT_SPEED: 0.8,          // km/h below which throttle re-engages 1st gear
    EXIT_THROTTLE: 0.3,       // 30% throttle (up) to shift back to forward
    EXIT_BRAKE: 0.1,          // raw brake (down) must be released below this to exit
    ENGAGE_SPEED: 3,          // km/h max to start counting the engage hold
    ENGAGE_BRAKE: 0.5,        // 50% brake held to engage reverse
    ENGAGE_HOLD_TIME: 0.4,    // seconds of brake-hold at a near-stop before reverse
    MAX_SPEED: 30,            // km/h reverse speed cap (drive force cut above this)
  },
  
  FORCED_FIRST_GEAR_SPEED: 4, // km/h - auto downshift to 1st below this
};

// ============================================================================
// BRAKING SYSTEM
// ============================================================================

export const BRAKING = {
  // Pit limiter
  LIMITER_WARNING_SPEED: 78,  // km/h - start limiting
  LIMITER_BRAKE_RANGE: 8,     // km/h - brake application range
  
  // Lateral brake reduction (brake less when turning)
  // NOTE: Reduced from 0.45 to 0.20 to avoid stacking with BRAKE_STEER
  LATERAL_REDUCTION: 0.20,    // Max 20% brake reduction when turning (reduced from 45%)
  LATERAL_RANGE: [0.1, 0.7],  // Steering range for effect (10% to 70%)
  
  // ABS
  MAX_BRAKE_GRIP: 0.95,       // 95% of theoretical max (ABS limit)
  LOCKUP_THRESHOLD: 1.1,      // 110% of max triggers lockup
  LOCKUP_MAX: 1.5,            // 150% absolute max (no ABS)
  
  // Handbrake
  HANDBRAKE_FORCE: 0.18,      // 18% of max brake force — keeps rnx ~0.8 (rear at limit without blowing past it)
  HANDBRAKE_REAR_GRIP: 0.68,  // Rear grip multiplier when handbrake on
  
  // Brake bias (front/rear distribution)
  FRONT_BIAS: 0.58,           // 58% front (matches CAR.BRAKE_BIAS)
  REAR_BIAS: 0.42,            // 42% rear
};

// ============================================================================
// TRACTION CONTROL
// ============================================================================

export const TRACTION = {
  TC_LIMIT: 0.95,             // 95% of max drive force with TC
  KINETIC_FRICTION: 0.7,      // 70% grip when wheelspinning (kinetic vs static)
  WHEELSPIN_GRIP_MULT: 0.5,   // Rear grip multiplier when spinning
};

// ============================================================================
// FUEL SYSTEM
// ============================================================================

export const FUEL = {
  CONSUMPTION_COEFF: 0.00015, // Fuel burn rate coefficient
  TIME_MULTIPLIER: 60,        // Converts to per-minute rate
};

// ============================================================================
// ERS (Energy Recovery System)
// ============================================================================

export const ERS_CONSTANTS = {
  // Strategy thresholds
  SPEED_HISTORY_WINDOW: 500,  // ms - history for acceleration calc
  
  // Corner exit detection
  CORNER_EXIT: {
    THROTTLE: 0.7,            // 70% throttle
    MIN_SPEED: 60,            // km/h
    MAX_SPEED: 220,           // km/h
    MIN_ACCEL: 5,             // km/h/s
  },
  
  // Straight detection
  STRAIGHT: {
    THROTTLE: 0.8,            // 80% throttle
    MIN_SPEED: 160,           // km/h
    MAX_ACCEL: 28,            // km/h/s; allow deployment while still accelerating on long straights
  },
  
  // High-speed corner detection
  HIGH_SPEED_CORNER: {
    MIN_SPEED: 180,           // km/h
    MIN_STEERING: 0.3,        // 30% steering input
  },
  
  // Braking/coasting detection
  BRAKE_THRESHOLD: 0.1,       // 10% brake
  COAST_THROTTLE: 0.2,       // 20% throttle max for coasting
  
  // Energy management
  MIN_BATTERY_PCT: 0.15,      // 15% battery minimum for deployment
  MIN_LAP_ENERGY: 0.02,       // 0.02 kWh minimum lap energy
  CLIP_THRESHOLD: 0.05,       // 0.05 kWh = clipping region
  BOOST_MIN_BATTERY: 0.2,     // 20% battery for boost mode
  OVERTAKE_MIN_BATTERY: 0.3,  // 30% battery for overtake
  EXIT_MIN_BATTERY: 0.25,     // 25% battery for corner exit
  STRAIGHT_MIN_BATTERY: 0.15, // Keep deploying on straights until the global reserve threshold
  
  // Deployment power
  BOOST_POWER: 250,           // kW - maximum attack mode (matches ERS_MAX_DEPLOY_KW)
  
  // Battery clipping (power reduction when low)
  CLIP_START: 0.2,            // kWh - start reducing power
  CLIP_BASE: 0.2,             // Base power at 0 charge (20%)
  CLIP_SCALE: 0.8,            // Scale factor for remaining charge
  
  // Harvesting
  HARVEST_MIN_SPEED: 10,      // km/h - min speed for regen
  COAST_HARVEST_SPEED: 50,    // km/h - min speed for coasting harvest
  COAST_HARVEST_POWER: 30,    // kW - coasting regen power
};

// ============================================================================
// DAMAGE SYSTEM
// ============================================================================

export const DAMAGE = {
  // Impact damage calculation
  IMPACT: {
    BARRIER_THRESHOLD: 25,    // km/h - damage starts above this
    BARRIER_RATE: 0.7,        // Damage per km/h over threshold
    CAR_THRESHOLD: 10,        // km/h - car-to-car damage start
    CAR_RATE: 0.8,            // Car damage per km/h
    MAX_DAMAGE: 60,           // Cap per impact
  },
  
  // Component mapping (impact location to affected parts)
  LOCATION_THRESHOLDS: {
    FRONT: 0.25,              // Front 25% of car length
    REAR: 0.25,               // Rear 25% of car length
    SIDE: 0.35,               // Side 35% of car width
  },
  
  // Component damage multipliers by impact location
  // Format: { component: multiplier }
  FRONT_IMPACT: {
    frontWing: 1.15,
    nose: 0.8,
    suspension: 0.6,          // Per-side
    wheel: 0.7,               // Per-side
    floor: 0.35,              // Heavy barrier hit
    chassis: 0.65,            // Heavy hit >110 km/h
    chassis_light: 0.35,      // Heavy hit <=110 km/h
  },
  
  REAR_IMPACT: {
    rearWing: 1.0,
    gearbox: 0.5,
    suspension: 0.6,
    wheel: 0.7,
    floor: 0.25,
    chassis: 0.45,
  },
  
  SIDE_IMPACT: {
    suspension: 0.8,          // Both wheels on side
    wheel: 0.9,               // Both wheels on side
    floor_scrape: 0.35,
    floor: 0.65,
    chassis_heavy: 0.55,      // Heavy barrier
    chassis: 0.25,            // Normal barrier
  },
  
  CENTER_IMPACT: {
    floor: 1.0,
    engine: 0.4,
    chassis: 0.3,
  },
  
  // Heavy barrier hit threshold
  HEAVY_BARRIER_SPEED: 70,    // km/h normal speed for heavy hit
  HEAVY_CHASSIS_SPEED: 110,   // km/h for severe chassis damage
  
  // DNF thresholds
  DNF: {
    CHASSIS_DAMAGE: 70,       // 70% chassis = DNF
    ENGINE_DAMAGE: 80,        // 80% engine = DNF
    TOTAL_DAMAGE: 75,         // 75% total = DNF
  },
  
  // Aero damage effects
  AERO_DAMAGE: {
    // Front wing
    FW_DETACHED_DF: 0.2,      // 20% downforce remains (80% loss)
    FW_DETACHED_DRAG: 1.15,   // 15% drag increase
    FW_DF_LOSS_PER_DMG: 0.6,  // 60% DF loss per 100% damage
    FW_DRAG_PER_DMG: 0.2,     // 20% drag increase per 100% damage
    
    // Rear wing
    RW_DETACHED_DF: 0.3,      // 30% downforce remains (70% loss)
    RW_DETACHED_DRAG: 1.1,    // 10% drag increase
    RW_DF_LOSS_PER_DMG: 0.5,  // 50% DF loss per 100% damage
    RW_DRAG_PER_DMG: 0.15,    // 15% drag increase per 100% damage
    
    // Floor
    FLOOR_DF_LOSS_PER_DMG: 0.3, // 30% DF loss per 100% damage
    FLOOR_DRAG_PER_DMG: 0.1,    // 10% drag increase per 100% damage
    
    // Nose
    NOSE_DAMAGE_THRESHOLD: 0.7, // 70% damage for extra effect
    NOSE_FW_MULTIPLIER: 0.8,    // Additional 20% FW loss if nose badly damaged
  },
  
  // Mechanical damage effects
  MECHANICAL: {
    // Engine
    POWER_LOSS_PER_DMG: 0.8,  // 80% power loss at 100% damage
    ERS_BASE_POWER: 0.7,      // 70% power with dead ERS
    ERS_EFFICIENCY_SCALE: 0.3, // 30% power from ERS efficiency
    MIN_POWER: 0.2,           // 20% minimum power (limp mode)
    
    // Suspension
    GRIP_LOSS_PER_DMG: 0.5,   // 50% grip loss at 100% damage
    BROKEN_GRIP: 0.1,         // 10% grip if broken
    DETACHED_GRIP: 0,         // 0% grip if wheel detached
    
    // Wheels
    PUNCTURED_GRIP: 0.4,      // 40% grip when punctured
    PUNCTURED_RESISTANCE: 3.0, // 3x rolling resistance when punctured
    DETACHED_RESISTANCE: 10.0, // 10x resistance when detached (dragging)
  },
  
  // Handling imbalance from asymmetric damage
  IMBALANCE: {
    WHEEL_DAMAGE_WEIGHT: 0.5, // Wheel damage counts 50% in imbalance
    BROKEN_SUSPENSION_VALUE: 100, // Broken suspension adds 100 damage units
    PUNCTURED_TIRE_VALUE: 50,     // Puncture adds 50 damage units
    NORMALIZATION: 400,           // Max possible damage difference
  },
};

// ============================================================================
// WEATHER & SURFACE PHYSICS
// ============================================================================

export const WEATHER_PHYSICS = {
  // Wet grip by compound
  SLICKS: {
    // Catastrophic in wet
    THRESHOLD_1: 0.08,        // 8% wetness - start losing grip
    THRESHOLD_2: 0.15,        // 15% wetness - severe loss
    BASE_GRIP_1: 0.7,         // Grip at threshold 1
    FALLOFF_1: 4,             // Falloff rate between thresholds
    BASE_GRIP_2: 0.42,        // Grip at threshold 2
    FALLOFF_2: 0.3,           // Falloff rate above threshold 2
  },
  
  INTERMEDIATES: {
    // Optimal at 0.3-0.6 wetness
    THRESHOLD_1: 0.2,         // 20% wetness
    THRESHOLD_2: 0.7,         // 70% wetness
    BASE_GRIP_1: 0.6,         // Grip below threshold 1
    MULTIPLIER_1: 1.5,        // Grip increase rate
    OPTIMAL_GRIP: 0.9,        // Peak grip
    OPTIMAL_WETNESS: 0.45,    // Optimal wetness (45%)
    FALLOFF: 0.8,             // Falloff from optimal
    BASE_GRIP_2: 0.7,         // Grip above threshold 2
    FALLOFF_2: 0.5,           // Falloff rate
  },
  
  WETS: {
    // Best in heavy rain
    THRESHOLD: 0.4,           // 40% wetness
    BASE_GRIP: 0.5,           // Grip below threshold
    MULTIPLIER: 0.75,         // Grip increase rate
    OPTIMAL_GRIP: 0.8,        // Base optimal grip
    MAX_BONUS: 0.15,          // Maximum bonus grip
    BONUS_RATE: 0.25,         // Bonus increase rate
  },
  
  MIN_GRIP_FACTOR: 0.2,       // Absolute minimum grip in wet (20%)
  
  // Aquaplaning
  AQUAPLANING: {
    WATER_DEPTH_THRESHOLD: 2.0, // mm - aquaplaning starts
    SPEED_THRESHOLD: 160,       // km/h - min speed for aquaplaning
    SPEED_DENOMINATOR: 100,     // Speed factor denominator
    DEPTH_DENOMINATOR: 5,       // Depth factor denominator
    RISK_THRESHOLD: 0.5,        // Risk level for grip loss
    GRIP_LOSS: 0.8,             // 80% grip loss when aquaplaning
    
    // Sensitivity by compound (higher = more prone)
    SENSITIVITY: {
      SLICKS: 1.0,            // Most prone
      INTER: 0.4,             // Moderately resistant
      WET: 0.15,              // Most resistant
    },
  },
};

export const AI_WET_CONTROL = {
  SEVERITY_WEIGHTS: {
    WETNESS: 0.78,
    RAIN: 0.22,
    WATER_DEPTH: 0.28,
    RAIN_INTENSITY_MAX: 8,
    WATER_DEPTH_REFERENCE_MM: 3,
  },

  TIRE_FIT: {
    INTER: {
      DRY_WETNESS: 0.12,
      DRY_FIT: 0.72,
      DRY_EDGE_FIT: 0.9,
      OPTIMAL_WETNESS: 0.42,
      OPTIMAL_RANGE_END: 0.65,
      OPTIMAL_FALLOFF: 0.25,
      HEAVY_MIN_FIT: 0.72,
      HEAVY_BASE_FIT: 0.9,
      HEAVY_FALLOFF: 0.65,
    },
    WET: {
      DRY_WETNESS: 0.18,
      MIN_RAIN_FOR_FIT: 0.2,
      DRY_FIT: 0.62,
      TRANSITION_END_WETNESS: 0.45,
      TRANSITION_START_FIT: 0.75,
      TRANSITION_END_FIT: 0.95,
      OPTIMAL_FIT: 1.0,
    },
    SLICK: {
      DRY_WETNESS: 0.06,
      DRY_RAIN: 0.1,
      DAMP_WETNESS: 0.18,
      WET_WETNESS: 0.45,
      DRY_FIT: 1.0,
      DAMP_START_FIT: 0.95,
      DAMP_END_FIT: 0.68,
      WET_END_FIT: 0.42,
      MIN_FIT: 0.24,
      HEAVY_FALLOFF: 0.32,
    },
  },

  MODEL: {
    SKILL_LOSS_SCALE: 0.08,
    TIRE_LOSS_BASE: 0.08,
    TIRE_LOSS_SEVERITY_SCALE: 0.20,
    POOR_TIRE: {
      TARGET: 0.04,
      CORNER_EXTRA: 1.0,
      DECEL: 0.16,
      BRAKING_SPEED: 0.08,
      BRAKING_DISTANCE: 0.45,
      THROTTLE_CAP: 0.16,
      THROTTLE_SLEW: 0.18,
      BRAKE_INPUT: 0.08,
      STEERING_LIMIT: 0.10,
      HIGH_STEER_THROTTLE: 0.10,
      RECOVERY_SPEED: 0.08,
      FOLLOWING_GAP: 0.5,
      MISTAKE: 1.1,
      OVERTAKE_AGGRESSION: 0.15,
    },
    SKILL_LOSS: {
      TARGET: 0.35,
      CORNER: 1.0,
      DECEL: 1.0,
      BRAKING_SPEED: 0.45,
      THROTTLE_CAP: 0.75,
      THROTTLE_SLEW: 1.0,
    },
  },

  MULTIPLIERS: {
    TARGET: { DRY: 1.0, WET: 0.82, MIN: 0.68, MAX: 1.0 },
    CORNER: { DRY: 1.0, WET: 0.55, MIN: 0.45, MAX: 1.0 },
    DECEL: { DRY: 1.0, WET: 0.35, MIN: 0.32, MAX: 1.0 },
    BRAKING_SPEED: { DRY: 1.0, WET: 0.75, MIN: 0.62, MAX: 1.0 },
    BRAKING_DISTANCE: { DRY: 1.0, WET: 2.8, MIN: 1.0, MAX: 3.2 },
    THROTTLE_CAP: { DRY: 1.0, WET: 0.50, MIN: 0.36, MAX: 1.0 },
    THROTTLE_SLEW: { DRY: 1.0, WET: 0.30, MIN: 0.22, MAX: 1.0 },
    BRAKE_INPUT: { DRY: 1.0, WET: 0.84, MIN: 0.68, MAX: 1.0 },
    STEERING_LIMIT: { DRY: 1.0, WET: 0.55, MIN: 0.45, MAX: 1.0 },
    HIGH_STEER_THROTTLE: { DRY: 0.85, WET: 0.35, MIN: 0.25, MAX: 0.85 },
    RECOVERY_SPEED: { DRY: 0.78, WET: 0.55, MIN: 0.45, MAX: 0.85 },
    RACING_LINE_REJOIN: { DRY: 1.0, WET: 0.35, MIN: 0.30, MAX: 1.0 },
    OVERTAKE_AGGRESSION: { DRY: 1.0, WET: 0.20, MIN: 0.12, MAX: 1.0 },
  },

  FOLLOWING_GAP: {
    SEVERITY_SCALE: 2.0,
    LOW_SKILL_SCALE: 0.7,
  },

  MISTAKE: {
    SEVERITY_SCALE: 0.9,
    LOW_SKILL_SCALE: 1.2,
  },

  THRESHOLDS: {
    WET_ACTIVE: 0.15,
    WET_CAUTION: 0.2,
    WET_RACECRAFT_LOCKOUT: 0.35,
    WET_RACECRAFT_CAUTION: 0.2,
    HIGH_STEER_FRACTION: 0.75,
    CLOSE_WALL_DISTANCE_M: 6,
    CLOSE_WALL_RANGE_M: 5,
    CORNER_ENTRY_CURVATURE: 0.008,
  },

  WALL_SPEED_CAPS: {
    FAR_DRY_MS: 24,
    FAR_WET_MS: 12,
    CLOSE_DRY_MS: 14,
    CLOSE_WET_MS: 7,
  },

  CORNER_ENTRY_GUARD: {
    DRY: 1.0,
    WET: 0.72,
  },

  RACECRAFT: {
    CAUTION_OVERTAKE_PROBABILITY: 0.35,
    LOCKOUT_OVERTAKE_PROBABILITY: 0,
  },
};

export const PHYSICS = {
  GRAVITY: 9.81,
  TIME_STEP: 1 / 120,
};

export const DAMAGE_PROFILES = {
  none: {
    label: 'No Damage',
    damageScale: 0,
    wingDetachRatio: Infinity,
    wingDetachSpeed: Infinity,
    suspensionBreakRatio: Infinity,
    suspensionBreakSpeed: Infinity,
    wheelPunctureRatio: Infinity,
    wheelPunctureChance: 0,
    wheelDetachRatio: Infinity,
    engineDestroyRatio: Infinity,
    chassisDestroyRatio: Infinity,
    allowWreck: false,
    wreckNormalSpeed: Infinity,
    wreckTotalSpeed: Infinity,
    wreckDamage: Infinity
  },
  some: {
    label: 'Some Damage',
    damageScale: 0.5,
    wingDetachRatio: 0.95,
    wingDetachSpeed: 155,
    suspensionBreakRatio: 0.98,
    suspensionBreakSpeed: 135,
    wheelPunctureRatio: 0.8,
    wheelPunctureChance: 0.45,
    wheelDetachRatio: 0.98,
    engineDestroyRatio: 0.995,
    chassisDestroyRatio: 0.98,
    allowWreck: true,
    wreckNormalSpeed: 150,
    wreckTotalSpeed: 170,
    wreckDamage: 65
  },
  sim: {
    label: 'Sim Racing',
    damageScale: 1,
    wingDetachRatio: 0.8,
    wingDetachSpeed: 120,
    suspensionBreakRatio: 0.9,
    suspensionBreakSpeed: 100,
    wheelPunctureRatio: 0.6,
    wheelPunctureChance: 0.7,
    wheelDetachRatio: 0.9,
    engineDestroyRatio: 0.95,
    chassisDestroyRatio: 0.9,
    allowWreck: true,
    wreckNormalSpeed: 120,
    wreckTotalSpeed: 135,
    wreckDamage: 45
  },
  realistic: {
    label: 'Realistic',
    damageScale: 2,
    wingDetachRatio: 0.65,
    wingDetachSpeed: 80,
    suspensionBreakRatio: 0.7,
    suspensionBreakSpeed: 70,
    wheelPunctureRatio: 0.35,
    wheelPunctureChance: 0.9,
    wheelDetachRatio: 0.65,
    engineDestroyRatio: 0.75,
    chassisDestroyRatio: 0.65,
    allowWreck: true,
    wreckNormalSpeed: 90,
    wreckTotalSpeed: 105,
    wreckDamage: 28
  }
};

export function normalizeDamageMode(mode) {
  return DAMAGE_PROFILES[mode] ? mode : 'some';
}

// Vector3 class for physics
export class Vec3 {
  constructor(x = 0, y = 0, z = 0) {
    this.x = x;
    this.y = y;
    this.z = z;
  }
  
  set(x, y, z) {
    this.x = x; this.y = y; this.z = z;
    return this;
  }
  
  copy(v) {
    this.x = v.x; this.y = v.y; this.z = v.z;
    return this;
  }
  
  clone() {
    return new Vec3(this.x, this.y, this.z);
  }
  
  add(v) {
    this.x += v.x; this.y += v.y; this.z += v.z;
    return this;
  }
  
  sub(v) {
    this.x -= v.x; this.y -= v.y; this.z -= v.z;
    return this;
  }
  
  multiplyScalar(s) {
    this.x *= s; this.y *= s; this.z *= s;
    return this;
  }
  
  dot(v) {
    return this.x * v.x + this.y * v.y + this.z * v.z;
  }
  
  length() {
    return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z);
  }
  
  normalize() {
    const len = this.length();
    if (len > 0) this.multiplyScalar(1 / len);
    return this;
  }
}
