// Headless RacingOS simulator for AI training and testing
// Runs without graphics, outputs telemetry data

import { readFileSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { collectPerformanceTelemetryCached } from './game/performance-telemetry.js';
import { FlagController } from './race/flag-controller.js';
import { PitStopManager } from './pit-stop-manager.js';
import { PitLane } from './pit-lane.js';
import { RaceStewards } from './race/race-stewards.js';
import { selectAIPitStrategy, planAIPitStop, getSessionRaceStrategy, getMandatoryPitPenaltyMs } from './race/race-strategy.js';
import { classifyCollision } from './race/collision-steward.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Mock DOM for Node.js environment
function makeImageElement() {
  const listeners = {};
  const el = {
    width: 1, height: 1, naturalWidth: 1, naturalHeight: 1, complete: true,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      if (listeners[type]) listeners[type] = listeners[type].filter(f => f !== fn);
    },
    set src(_) { (listeners['load'] || []).forEach(fn => fn({ target: el })); },
    get src() { return ''; },
  };
  return el;
}

function makeCanvasElement() {
  return {
    width: 0, height: 0,
    getContext: () => ({
      fillRect: () => {}, clearRect: () => {}, strokeRect: () => {},
      fillText: () => {}, strokeText: () => {},
      beginPath: () => {}, closePath: () => {},
      moveTo: () => {}, lineTo: () => {}, arc: () => {}, arcTo: () => {}, ellipse: () => {},
      bezierCurveTo: () => {}, quadraticCurveTo: () => {},
      rect: () => {}, roundRect: () => {},
      stroke: () => {}, fill: () => {}, clip: () => {},
      scale: () => {}, rotate: () => {}, translate: () => {}, transform: () => {},
      setTransform: () => {}, resetTransform: () => {},
      save: () => {}, restore: () => {},
      drawImage: () => {}, createImageData: () => ({ data: new Uint8ClampedArray(4) }),
      getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
      putImageData: () => {},
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
      createPattern: () => ({}),
      measureText: () => ({ width: 0 }),
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
      globalAlpha: 1, globalCompositeOperation: 'source-over',
    }),
  };
}

global.document = {
  createElement: (tag) => {
    if (tag === 'canvas') return makeCanvasElement();
    if (tag === 'img') return makeImageElement();
    return {};
  },
  createElementNS: (_ns, tag) => global.document.createElement(tag),
  getElementById: () => null,
};

global.window = {
  devicePixelRatio: 1,
  addEventListener: () => {},
  removeEventListener: () => {},
};

global.HTMLCanvasElement = class {};
global.Image = class {
  constructor() { return makeImageElement(); }
};

const nativePerformance = global.performance || { now: () => Date.now() };
global.performance = {
  ...nativePerformance,
  now: () => (global.__headlessNowMs ?? nativePerformance.now()),
};

// Import core modules
import * as THREE from 'three';
global.THREE = THREE;

// Import physics constants
import { CAR_DIMENSIONS, CAR_COLLISION, BARRIER_PROPERTIES as SHARED_BARRIER_PROPS } from './physics/constants.js';
// Shared sim-core: one canonical collision implementation, also used by the browser.
import { checkBarrierCollisionForCar as simCheckBarrierCollisionForCar, checkCarCollisions as simCheckCarCollisions } from './sim-core/collisions.js';
import { advanceCarPhysics } from './sim-core/step-car.js';
import { SURFACES } from './surface-detection.js';
import * as headlessTrackQueryMethods from './headless/track-queries.js';
import * as headlessCarsSetupMethods from './headless/cars-setup.js';
import * as headlessLapTimingMethods from './headless/lap-timing.js';
import * as headlessTelemetryMethods from './headless/telemetry.js';
import * as headlessResultsMethods from './headless/results.js';

// Barrier properties - use shared definition with fallback
const BARRIER_PROPERTIES = SHARED_BARRIER_PROPS || {
  1: { name: 'Armco', restitution: 0.15, friction: 0.7, damageMultiplier: 1.0 },
  2: { name: 'SafeBarrier', restitution: 0.08, friction: 0.85, damageMultiplier: 0.6 },
  3: { name: 'TireWall', restitution: 0.12, friction: 0.75, damageMultiplier: 0.8 },
  4: { name: 'Concrete', restitution: 0.05, friction: 0.5, damageMultiplier: 1.5 }
};

const TRACK_TYPES = {
  jeddah: 'street',
  miami: 'street',
  monaco: 'street',
  baku: 'street',
  singapore: 'street',
  vegas: 'street'
};

export class HeadlessSimulator {
  constructor(trackId, options = {}) {
    // Reset the mocked clock so performance.now() never falls back to wall time
    // (line ~82) and never leaks a previous sim's __headlessNowMs into this one.
    // Without this, the damage rate-limiter / raceStartTime become order-dependent
    // across configs run in the same process (e.g. the baseline matrix).
    global.__headlessNowMs = 0;
    this.trackId = trackId;
    this.options = {
      aiCount: options.aiCount || 5,
      maxLaps: options.maxLaps || 3,
      maxTime: options.maxTime || 300,
      timestep: options.timestep || 1/60,
      gameMode: options.gameMode || 'race',
      difficulty: options.difficulty || 'hard',
      tireCompound: options.tireCompound || 'MEDIUM',
      frontPressure: options.frontPressure || 23.0,
      rearPressure: options.rearPressure || 21.5,
      fuelLoad: options.fuelLoad || 50,
      damageMode: options.damageMode || 'some',
      weather: options.weather || 'dynamic',
      benchmarkMode: options.benchmarkMode || false,
      diagnosticMode: options.diagnosticMode || 'normal',
      disableKerbVolumes: options.disableKerbVolumes || false,
      aiThinkSkip: Math.max(1, Math.floor(options.aiThinkSkip || options.aiSkip || 1)),
      ...options
    };
    
    this.time = 0;
    this.frame = 0;
    this.finished = false;
    
    this.telemetry = [];
    this.events = [];
    this.lapTimes = new Map();
    this.wallHits = new Map();
    this.rescues = new Map();
    this.carCollisions = new Map(); // Track car-to-car collisions
    
    // Will be initialized in init()
    this.track = null;
    this.physics = [];
    this.aiDrivers = [];
    this.racingLine = null;
    this.racePositions = [];
    this.performanceTelemetryCache = { snapshot: null, lastCollectedAt: -Infinity };
    this.flagController = null;
    this.raceStewards = null;
    this.pitStopManager = null;
    this.gameMode = this.options.gameMode || 'race';
    this.lapState = 'formation';
    this.raceStartTime = 0;
    this.spectatorMode = true;
    this.raceStrategy = getSessionRaceStrategy(this.options.raceStrategy || 'balanced', this.options.maxLaps || 0);
  }
  
  async init() {
    console.log(`Initializing headless simulation: ${this.trackId}`);
    console.log(`Mode: ${this.options.gameMode}, AI: ${this.options.aiCount}, Laps: ${this.options.maxLaps}`);
    if (this.options.aiThinkSkip > 1) {
      console.log(`AI thinking: graphics-style stagger every ${this.options.aiThinkSkip} frames`);
    }
    
    // Dynamically import modules
    const trackModule = await import('./track.js');
    const physicsModule = await import('./physics.js');
    const aiModule = await import('./ai/index.js');
    const gridModule = await import('./grid-positioning.js');
    const surfaceModule = await import('./surface-detection.js');
    const circuitLoaderModule = await import('./circuit-loader.js');
    const weatherModule = await import('./weather-system.js');
    
    this.Track = trackModule.Track;
    this.CarPhysics = physicsModule.RaceCar;
    this.options.damageMode = physicsModule.normalizeDamageMode
      ? physicsModule.normalizeDamageMode(this.options.damageMode)
      : this.options.damageMode;
    this.AIDriver = aiModule.AIDriver;
    this.createRacingLine = aiModule.createRacingLine;
    this.evaluateLine = aiModule.evaluateLine;
    this.generateDriverPersonality = aiModule.generateDriverPersonality;
    this.generateDriverPersonalityFromDriver = aiModule.generateDriverPersonalityFromDriver;
    this.getRandomDriverPool = aiModule.getRandomDriverPool;
    this.getDriverByCode = aiModule.getDriverByCode;
    this.findNearestWaypoint = aiModule.findNearestWaypoint;
    this.getGridPosition = gridModule.getGridPosition;
    this.SurfaceDetector = surfaceModule.SurfaceDetector;
    this.CircuitLoader = circuitLoaderModule.CircuitLoader;
    this.WeatherSystem = weatherModule.WeatherSystem;
    
    // Load track
    await this.loadTrack();
    
    // Create racing line
    await this.createRacingLineFromTrack();
    
    // Create cars
    this.createCars();
    this.raceStewards = new RaceStewards(this);
    if (this.track?.pitLane) {
      this.pitStopManager = new PitStopManager(this.track.pitLane, this);
      for (const aiCar of this.aiDrivers) {
        const boxIndex = this.pitStopManager.getPitBoxForTeam(aiCar.teamName, 0);
        this.pitStopManager.registerCar(aiCar.driverCode, aiCar.physics, boxIndex, aiCar.teamName);
        aiCar.raceStrategy = selectAIPitStrategy({
          track: this.track,
          weather: this.weatherSystem?.getCurrentConditions?.() || null,
          teamName: aiCar.teamName,
          difficulty: this.options.difficulty || 'hard',
          aiIndex: this.aiDrivers.indexOf(aiCar),
          playerStrategy: this.raceStrategy,
        });
      }
    }
    this.flagController = new FlagController(this);
    
    console.log('Simulation initialized successfully');
  }
  
  async loadTrack() {
    // Use the proper circuit loader
    const circuitLoaderModule = await import('./circuit-loader.js');
    const CircuitLoader = circuitLoaderModule.CircuitLoader;
    
    const loader = new CircuitLoader();
    const trackPath = join(__dirname, 'circuits', `${this.trackId}.geojson`);
    const geojsonData = JSON.parse(readFileSync(trackPath, 'utf8'));

    // Optional surveyed-geometry sidecar (circuits/<id>.survey.json).
    let surveyData = null;
    const surveyFile = geojsonData.features?.[0]?.properties?.survey;
    if (surveyFile) {
      const surveyPath = join(__dirname, 'circuits', surveyFile);
      if (existsSync(surveyPath)) surveyData = JSON.parse(readFileSync(surveyPath, 'utf8'));
    }

    // Load and process the track
    const trackData = loader.parseGeoJSON(geojsonData, surveyData);
    trackData.properties = trackData.properties || {};
    trackData.properties.trackId = this.trackId;
    trackData.properties.trackType = trackData.properties.trackType || TRACK_TYPES[this.trackId] || 'permanent';

    // Browser parity: track.js overrides centerline elevations with the
    // per-track terrain heightmap when one exists. Apply the same override
    // here so headless physics runs the same track the browser renders.
    const terrainPath = join(__dirname, 'environments', `${this.trackId}.terrain.json`);
    let terrainHm = null;
    if (existsSync(terrainPath)) {
      const { TerrainHeightmap } = await import('./environment/terrain.js');
      terrainHm = new TerrainHeightmap(JSON.parse(readFileSync(terrainPath, 'utf8')));
      let overridden = 0;
      for (const p of trackData.points) {
        const ty = terrainHm.getAt(p.x, -p.z);
        if (ty > 0) { p.y = ty; overridden++; }
      }
      console.log(`[terrain] heightmap override applied to ${overridden}/${trackData.points.length} centerline points`);
    }

    // Browser parity (see track.js): patches are authoritative for barrier
    // bases; the heightmap rescues barriers whose extruded height drifted
    // far from local ground.
    const envPath = join(__dirname, 'environments', `${this.trackId}.env.json`);
    let patchSampler = null;
    if (existsSync(envPath)) {
      const { createTerrainPatchSampler } = await import('./track/terrain-patch-sampler.js');
      const envZones = JSON.parse(readFileSync(envPath, 'utf8'))?.zones || [];
      patchSampler = createTerrainPatchSampler(envZones);
    }
    trackData.terrainPatchSampler = (patchSampler || terrainHm)
      ? (x, z, extrudedY) => {
        const py = patchSampler?.(x, z);
        if (py != null) return py;
        if (terrainHm) {
          const gy = terrainHm.getAt(x, z);
          if (gy > 0 && Number.isFinite(extrudedY) && Math.abs(extrudedY - gy) > 0.75) return gy;
        }
        return null;
      }
      : null;

    // Grid origin matches the graphical track convention: world z = -track z.
    const pts = trackData.points;
    const lines = trackData.properties.trackLines || {};
    const fallbackStart = pts[0];
    const fallbackNext = pts[1];
    const fallbackAngle = -Math.atan2(fallbackNext.z - fallbackStart.z, fallbackNext.x - fallbackStart.x);
    const gridOrigin = lines.gridOrigin || lines.start || lines.finish;
    const startAngle = gridOrigin?.angle ?? fallbackAngle;
    const startPosition = gridOrigin?.position || { x: fallbackStart.x, y: fallbackStart.y || 0, z: -fallbackStart.z };

    const sinkGroup = { add() {} };
    const layout = await loader.buildTrackLayout(trackData, sinkGroup);
    const pitLane = trackData.pitLane
      ? new PitLane(trackData.pitLane, pts, { leftPoints: layout.leftPoints, rightPoints: layout.rightPoints })
      : null;

    // Build elevation lookup data (world coordinates)
    const elevationData = pts.map(p => ({
      x: p.x,
      z: -p.z,  // Convert to world coordinates
      y: p.y || 0
    }));

    this.track = {
      points: pts,
      length: trackData.length || trackData.properties.length || 0,
      trackType: trackData.properties.trackType || TRACK_TYPES[this.trackId] || 'permanent',
      circuitLoader: loader,
      startPosition,
      startAngle,
      lines,
      pitLane,
      barrierColliders: layout.barrierColliders,
      surveyedBarriers: trackData.properties?.surveyLocal?.barriers?.left
        ? trackData.properties.surveyLocal.barriers : null,
      surveyedSurfaces: (() => {
        const sv = trackData.properties?.surveyLocal?.surfaces;
        return sv ? [
          ...(sv.coloredAsphalt || []).map(s => ({ polygon: s.points, surface: 'asphalt_runoff' })),
          ...(sv.gravel || []).map(s => ({ polygon: s.points, surface: 'gravel' })),
          ...(sv.grass || []).map(s => ({ polygon: s.points, surface: 'grass' })),
        ] : null;
      })(),
      elevationData,
      leftPoints: layout.leftPoints,
      rightPoints: layout.rightPoints,
      runoffAreas: layout.runoffAreas,
      kerbVolumes: this.options.disableKerbVolumes ? null : layout.kerbVolumes,
      corners: layout.corners,
      chicanes: layout.chicanes,
      speeds: layout.speeds,
      sectorSplits: (trackData.properties.sectorSplitsLocal || [])
        .filter(s => s && Number.isFinite(s.distance))
        .sort((a, b) => a.distance - b.distance),
      pitLaneData: trackData.pitLane || null,
    };

    // Create surface detector
    this.surfaceDetector = new this.SurfaceDetector(this.track);

    this.track.getStartPosition = () => this.track.startPosition;
    this.track.getStartAngle = () => this.track.startAngle;
    this.track.getLine = (name) => this.track.lines?.[name] || null;
    this.track.getFinishLine = () => this.track.getLine('finish') || this.track.getLine('start') || {
      position: this.track.startPosition,
      angle: this.track.startAngle,
      normal: { x: Math.cos(this.track.startAngle), z: Math.sin(this.track.startAngle) },
    };
    this.track.getStartLine = () => this.track.getLine('start') || this.track.getFinishLine();
    this.track.getGridOrigin = () => this.track.getLine('gridOrigin') || this.track.getStartLine();
    this.track.hasAuthoredFinishLine = () => {
      const finish = this.track.getLine('finish');
      return !!finish && finish.source !== 'fallback' && finish.source !== 'fallback-first-point';
    };
    this.track.getLineSignedDistance = (name, position) => {
      const line = this.track.getLine(name) || (name === 'finish' ? this.track.getFinishLine() : this.track.getStartLine());
      const nx = line.normal?.x ?? Math.cos(line.angle || 0);
      const nz = line.normal?.z ?? Math.sin(line.angle || 0);
      return (position.x - line.position.x) * nx + (position.z - line.position.z) * nz;
    };
    this.track.getLineLateralDistance = (name, position) => {
      const line = this.track.getLine(name) || (name === 'finish' ? this.track.getFinishLine() : this.track.getStartLine());
      const angle = line.angle || 0;
      const dx = position.x - line.position.x;
      const dz = position.z - line.position.z;
      return Math.abs(-dx * Math.sin(angle) + dz * Math.cos(angle));
    };

    // Initialize weather system
    const weatherPresets = {
      clear: { initialWetness: 0.0, rainIntensity: 0, trackTemp: 35, ambientTemp: 25, windSpeed: 5, windDirection: 0, dynamic: false },
      light_cloud: { initialWetness: 0.0, rainIntensity: 0, trackTemp: 28, ambientTemp: 20, windSpeed: 8, windDirection: 45, dynamic: false },
      light_rain: { initialWetness: 0.4, rainIntensity: 2, trackTemp: 22, ambientTemp: 18, windSpeed: 12, windDirection: 90, dynamic: false },
      heavy_rain: { initialWetness: 0.85, rainIntensity: 8, trackTemp: 19, ambientTemp: 16, windSpeed: 15, windDirection: 120, dynamic: false },
      dynamic: { initialWetness: 0.0, rainIntensity: 0, trackTemp: 30, ambientTemp: 22, windSpeed: 10, windDirection: 0, dynamic: true }
    };
    const weatherDisabled =
      this.options.weather === false ||
      this.options.weather === 'off' ||
      this.options.weather === 'none' ||
      this.options.weather === 'disabled';
    const weatherConfig = weatherDisabled
      ? { initialWetness: 0.0 }
      : (weatherPresets[this.options.weather] || weatherPresets.dynamic);
    this.weatherSystem = weatherDisabled
      ? null
      : new this.WeatherSystem(this.track.points, weatherConfig, null);

    console.log(`Track loaded: ${pts.length} points, ${layout.barrierColliders.left.length} barrier segments per side, gridOrigin=(${startPosition.x.toFixed(0)}, ${startPosition.z.toFixed(0)}) angle=${(startAngle * 180 / Math.PI).toFixed(1)}°`);
    console.log(`Weather: ${weatherDisabled ? 'off' : this.options.weather}, Wetness: ${(weatherConfig.initialWetness * 100).toFixed(0)}%`);
  }

  // Get the closest point on the track centerline and distance from it
  checkBarrierCollisionForCar(car, driverCode) {
    const colliders = this.track.barrierColliders;
    if (!colliders) return;

    // Surveyed physical walls (left closed loop; right + pit open across the pit
    // straight) when available, else legacy procedural colliders (both looped).
    // Headless does not build pit-wall / outer-pit colliders — the browser adds
    // those (sim-core divergence #3, deferred); the shared algorithm is identical.
    const surveyed = this.track.surveyedBarriers;
    const sides = surveyed
      ? [
          ...(surveyed.left ? [{ pts: surveyed.left, loop: true }] : []),
          ...(surveyed.right ? [{ pts: surveyed.right, loop: false }] : []),
          ...(surveyed.pit ? [{ pts: surveyed.pit, loop: false }] : []),
        ]
      : [{ pts: colliders.left, loop: true }, { pts: colliders.right, loop: true }];

    simCheckBarrierCollisionForCar(car, {
      sides,
      now: performance.now(), // deterministic headless clock (global.__headlessNowMs)
      onWallHit: ({ normalSpeedKmh, props, barrierType, contactX, contactZ }) => {
        if (!driverCode) return;
        const hits = this.wallHits.get(driverCode) || [];
        hits.push({ time: this.time, speed: normalSpeedKmh, x: contactX, z: contactZ, barrierType, barrierName: props.name });
        this.wallHits.set(driverCode, hits);
        this.events.push({ time: this.time, type: 'wall_collision', driver: driverCode,
          speed: normalSpeedKmh, x: contactX, z: contactZ, barrierType: props.name });
      },
      // Headless has no wreck / audio / spark side effects (browser-only).
    });
  }

  checkCarCollisions() {
    // Shared car-car physics + damage live in sim-core; headless supplies its own
    // bookkeeping (steward reports for all contacts, carCollisions records, events).
    simCheckCarCollisions(this.physics, {
      onContact: ({ car1, car2, nx, nz, relSpeed }) => this._recordCarContact(car1, car2, nx, nz, relSpeed, false),
      onWheelOnlyContact: ({ car1, car2, nx, nz, relSpeed }) => this._recordCarContact(car1, car2, nx, nz, relSpeed, true),
    });
  }

  _recordCarContact(car1, car2, nx, nz, relSpeed, wheelContact) {
    const driver1 = this.aiDrivers.find(d => d.physics === car1);
    const driver2 = this.aiDrivers.find(d => d.physics === car2);
    const verdict = classifyCollision({ playerCar: car1, otherCar: car2, fromPlayerNx: nx, fromPlayerNz: nz, relSpeed });
    if (this.raceStewards && verdict?.fault) {
      const culprit = verdict.fault === 'player' ? driver1?.driverCode : driver2?.driverCode;
      if (culprit) {
        const type = verdict.classification === 'SEVERE_CAUSING_COLLISION'
          ? 'collision_severe'
          : verdict.classification === 'CAUSING_COLLISION'
            ? 'collision'
            : 'collision_avoidable';
        this.raceStewards.report({
          type,
          carId: culprit,
          data: { otherCode: verdict.fault === 'player' ? driver2?.driverCode : driver1?.driverCode, relSpeed: Math.round(relSpeed) },
          lapNumber: 0,
        });
      }
    }

    const record = (drv, self, other) => {
      if (!drv) return;
      const collisions = this.carCollisions.get(drv.driverCode) || [];
      const entry = { time: this.time, speed: relSpeed, x: self.position.x, z: self.position.z,
        otherDriver: other ? other.driverCode : 'unknown', otherTeam: other ? other.teamName : 'unknown' };
      if (wheelContact) entry.wheelContact = true;
      collisions.push(entry);
      this.carCollisions.set(drv.driverCode, collisions);
    };
    record(driver1, car1, driver2);
    record(driver2, car2, driver1);

    const evt = { time: this.time, type: 'car_collision',
      driver1: driver1 ? driver1.driverCode : 'unknown',
      driver2: driver2 ? driver2.driverCode : 'unknown',
      speed: relSpeed,
      x: (car1.position.x + car2.position.x) / 2,
      z: (car1.position.z + car2.position.z) / 2 };
    if (wheelContact) evt.wheelContact = true;
    this.events.push(evt);
  }

  step(dt) {
    global.__headlessNowMs = this.time * 1000;
    this.time += dt;
    this.frame++;

    // Update weather system
    if (this.weatherSystem) {
      const allCars = this.aiDrivers.map(ai => ai.physics);
      this.weatherSystem.update(dt, allCars);
    }

    if (this.pitStopManager) {
      this.pitStopManager.update(dt);
    }

    const steps = 3; // Default physics sub-steps

    // Helper to get surface objects for a car based on tire positions
    const getSurfaceObjsForCar = (car) => {
      if (car.getTirePositions) {
        const tirePositions = car.getTirePositions();
        return tirePositions.map(pos => {
          const surfaceType = this.getSurfaceAt(pos.x, pos.z);
          return SURFACES[surfaceType] || SURFACES.asphalt;
        });
      } else {
        // Fallback: use single surface based on car center
        const surfaceType = this.getSurfaceAt(car.position.x, car.position.z);
        const surface = SURFACES[surfaceType] || SURFACES.asphalt;
        return [surface, surface, surface, surface];
      }
    };

    // Update AI
    for (let aiIdx = 0; aiIdx < this.aiDrivers.length; aiIdx++) {
      const aiCar = this.aiDrivers[aiIdx];
      const aiGround = this.getElevationAt(aiCar.physics.position.x, aiCar.physics.position.z);
      
      // Race physics must advance every frame for every AI. Skipping physics
      // frames without accumulating dt changes lap times and makes backmarkers
      // fall away for simulator reasons instead of race reasons.
      const racePos = this.racePositions.findIndex(p => p.driverCode === aiCar.driverCode);
      const physicsSteps = steps;
      const shouldUpdatePhysics = true;
      
      const aiThinkSkip = this.options.aiThinkSkip || 1;
      const shouldUpdateAI =
        aiThinkSkip <= 1 ||
        (this.frame % aiThinkSkip === aiIdx % aiThinkSkip) ||
        !aiCar.lastInputs;
      let aiWeather = null;
      if (this.weatherSystem) {
        const aiWpIdx = this.weatherSystem.findNearestWaypoint(aiCar.physics.position.x, aiCar.physics.position.z);
        aiWeather = this.weatherSystem.getSurfaceState(aiWpIdx, 0);
        aiWeather.rainIntensity = this.weatherSystem.rainIntensity || 0;
        aiWeather.windSpeed = this.weatherSystem.windSpeed || 0;
      }
      let inputs;
      if (shouldUpdateAI) {
        aiCar.aiDtAccum = (aiCar.aiDtAccum || 0) + dt;
        inputs = aiCar.ai.update(aiCar.physics, this.physics, aiCar.aiDtAccum, {
          gradient: aiGround.gradient,
          lapCount: aiCar.lapCount,
          gridPosition: aiCar.gridPosition,
          lapState: this.lapState,
          raceTime: this.time * 1000,
          racePositions: this.racePositions,
          benchmarkMode: this.options.benchmarkMode,
          diagnosticMode: this.options.diagnosticMode,
          weather: aiWeather,
          raceStrategy: aiCar.raceStrategy || this.raceStrategy,
          debugTelemetry: this.options.debugTelemetry,
          disableAITrailBrakeReduction: !!(this.options.aiDisableTrailBrakeReduction || this.options.aiDisableBothReductions),
        });
        aiCar.lastAIDt = aiCar.aiDtAccum;
        aiCar.lastInputs = inputs;
        aiCar.lastAIUpdated = true;
        aiCar.aiDtAccum = 0;
      } else {
        aiCar.aiDtAccum = (aiCar.aiDtAccum || 0) + dt;
        inputs = aiCar.lastInputs;
        aiCar.lastAIUpdated = false;
      }

      if (this.pitStopManager && this.gameMode === 'race') {
        const aiPitState = this.pitStopManager.getState(aiCar.driverCode);
        if (aiPitState && aiPitState.pitState === 'RACING' && !aiPitState.pitRequested) {
          const pitPlan = planAIPitStop({
            car: aiCar.physics,
            pitState: aiPitState,
            strategy: aiCar.raceStrategy || this.raceStrategy,
            weather: aiWeather || this.weatherSystem?.weather,
            lapCount: aiCar.lapCount,
            raceLaps: this.options.maxLaps,
            totalStops: aiPitState.totalStops,
          });
          if (pitPlan?.compound) {
            this.pitStopManager.requestPit(aiCar.driverCode, pitPlan.compound);
          }
        }
        const aiPitOverride = this.pitStopManager.getInputOverride(aiCar.driverCode);
        if (aiPitOverride) {
          inputs = { ...inputs, ...aiPitOverride };
        }
      }

      aiCar.physics.setOvertake(inputs.overtake);
      aiCar.physics.setBoost(inputs.boost);
      if (aiCar.physics.setRecharge) aiCar.physics.setRecharge(inputs.recharge);

      if (shouldUpdatePhysics) {
        const aiSurfaceObjs = getSurfaceObjsForCar(aiCar.physics);
        
        const subDt = dt / physicsSteps;
        aiCar.lastPhysicsDt = subDt;
        aiCar.lastPhysicsSteps = physicsSteps;
        aiCar.lastLODTier = racePos >= 10 ? 'backmarker' : (racePos >= 5 ? 'midfield' : 'leader');
        advanceCarPhysics(aiCar.physics, {
          inputs, steps: physicsSteps, subDt, surfaceObjs: aiSurfaceObjs,
          ground: aiGround, weather: aiWeather,
          disableBrakeSteerReduction: this.options.aiDisableBrakeSteerReduction || this.options.aiDisableBothReductions,
        });
        this.checkBarrierCollisionForCar(aiCar.physics, aiCar.driverCode);
      }
      
      // Always check speed and stuck status (even if physics wasn't updated this frame)
      const speedKmh = aiCar.physics.getSpeedKmh();
      if (speedKmh < 5) {
        aiCar.stuckTime = (aiCar.stuckTime || 0) + dt;
        // Increased to 4.5s to give AI recovery system (3s trigger) a chance to work first
        // AI recovery should handle most cases; this is last resort teleport
        if (aiCar.stuckTime > 4.5) {
          this.unstickCar(aiCar.physics, aiCar.ai);
          aiCar.stuckTime = 0;
          const r = this.rescues.get(aiCar.driverCode) || [];
          r.push({ time: this.time, x: aiCar.physics.position.x, z: aiCar.physics.position.z });
          this.rescues.set(aiCar.driverCode, r);
        }
      } else { aiCar.stuckTime = 0; }

      const progressAlong = aiCar.lapCount * this.racingLine.totalLength +
        (this.racingLine.cumulativeDistances[aiCar.ai.currentWaypoint] || 0);
      const progressDelta = progressAlong - (aiCar.lastProgressAlong ?? progressAlong);
      const wp = this.racingLine.waypoints[aiCar.ai.currentWaypoint];
      const lineDeviation = wp
        ? Math.hypot(aiCar.physics.position.x - wp.x, aiCar.physics.position.z - wp.z)
        : 0;
      const barrierDist = aiCar.ai.nearestBarrierDist ?? Infinity;
      const wallRiding = barrierDist < 2.2 && (lineDeviation > 2 || barrierDist < 1.2) && speedKmh < 45 && progressDelta < 1.0;

      if (wallRiding) {
        aiCar.progressStallTime = (aiCar.progressStallTime || 0) + dt;
        if (aiCar.progressStallTime > 6.0) {
          this.unstickCar(aiCar.physics, aiCar.ai);
          aiCar.progressStallTime = 0;
          aiCar.stuckTime = 0;
          const r = this.rescues.get(aiCar.driverCode) || [];
          r.push({
            time: this.time,
            x: aiCar.physics.position.x,
            z: aiCar.physics.position.z,
            reason: 'wall_riding_no_progress',
          });
          this.rescues.set(aiCar.driverCode, r);
        }
      } else {
        aiCar.progressStallTime = Math.max(0, (aiCar.progressStallTime || 0) - dt * 2);
      }
      aiCar.lastProgressAlong = progressAlong;

      // Sector crossing detection
      const sectorSplits = this.track.sectorSplits;
      if (sectorSplits && sectorSplits.length >= 2 && aiCar.hasStartedLap) {
        const withinLapDist = this.racingLine.cumulativeDistances[aiCar.ai.currentWaypoint] || 0;
        const prevDist = aiCar.sectorCheckDist;
        if (prevDist >= 0) {
          const notWrapped = withinLapDist >= prevDist - this.racingLine.totalLength * 0.05;
          if (notWrapped) {
            for (let si = aiCar.currentSectorIdx; si < sectorSplits.length; si++) {
              const sd = sectorSplits[si].distance;
              if (prevDist < sd && withinLapDist >= sd) {
                aiCar.sectorSplitTimes[si] = this.time - aiCar.lapStartTime;
                aiCar.currentSectorIdx = si + 1;
              }
            }
          }
        }
        aiCar.sectorCheckDist = withinLapDist;
      }

      // Track max speed
      const speed = speedKmh;
      if (speed > aiCar.maxSpeed) {
        aiCar.maxSpeed = speed;
      }
      
      // Track distance
      const ddx = aiCar.physics.position.x - aiCar.lastPosition.x;
      const ddz = aiCar.physics.position.z - aiCar.lastPosition.z;
      aiCar.totalDistance += Math.sqrt(ddx * ddx + ddz * ddz);
      aiCar.lastPosition.x = aiCar.physics.position.x;
      aiCar.lastPosition.z = aiCar.physics.position.z;
      
      // Lap counting
      const signedDist = this.track.getLineSignedDistance('finish', aiCar.physics.position);
      
      if (aiCar.prevSignedDist < 0 && signedDist >= 0) {
        const lateralDist = this.track.getLineLateralDistance('finish', aiCar.physics.position);
        const isOnTrack = this.isOnTrack(aiCar.physics.position.x, aiCar.physics.position.z);
        if (lateralDist < 40 && isOnTrack) {
          this.handleLapCrossing(aiCar, 'finish_line');
        }
      }
      aiCar.prevSignedDist = signedDist;
    }
    
    // Check car-to-car collisions
    this.checkCarCollisions();
    
    // Update positions
    this.updatePositions();

    // Lights out: enter 'racing' on the first simulated frame, while cars are
    // still stationary on the grid, so the controller's launch-reaction and
    // start-phase grid-lane code actually run — matching the browser. The old
    // movement-gated transition meant the launch/start-phase never executed in
    // headless (gridPosition/lapState/raceTime are now passed into ai.update).
    if (this.lapState !== 'racing') {
      this.lapState = 'racing';
      this.raceStartTime = performance.now();
    }

    if (this.flagController) {
      this.flagController.update();
    }
    
    // Check for DNFs (Did Not Finish) due to damage
    for (const aiCar of this.aiDrivers) {
      if (aiCar.physics.checkDNFStatus(aiCar.lapCount)) {
        // Car just retired
        this.events.push({
          time: this.time,
          type: 'dnf',
          driver: aiCar.driverCode,
          lap: aiCar.lapCount,
          reason: aiCar.physics.dnfReason,
        });
        console.log(`[${this.time.toFixed(1)}s] ${aiCar.driverCode} DNF - ${aiCar.physics.dnfReason} (Lap ${aiCar.lapCount})`);
        // Slow down the car
        aiCar.physics.velocity.multiplyScalar(0.3);
      }
      // Gradually slow down DNF cars
      if (aiCar.physics.dnf) {
        aiCar.physics.velocity.multiplyScalar(0.99);
      }
    }
    
    // Record telemetry
    if (this.frame % 10 === 0) { // Every 10 frames
      this.recordTelemetry();
    }
    
    // Check finish conditions
    if (this.options.gameMode === 'race') {
      const finishedAI = this.aiDrivers.filter(c => c.lapCount >= this.options.maxLaps).length;
      const dnfAI = this.aiDrivers.filter(c => c.physics.dnf).length;
      if (finishedAI + dnfAI >= this.physics.length || this.time > this.options.maxTime) {
        this.finished = true;
      }
    } else {
      if (this.time > this.options.maxTime) {
        this.finished = true;
      }
    }
  }

  async run() {
    console.log('Starting simulation...');
    const startTime = Date.now();
    
    const dt = this.options.timestep;
    let steps = 0;
    
    while (!this.finished) {
      this.step(dt);
      steps++;
      
      // Progress indicator
      if (steps % 600 === 0) { // Every 10 seconds at 60fps
        const progress = this.options.gameMode === 'race' 
          ? this.options.flyingLap
            ? `${Math.max(...this.aiDrivers.map(c => c.lapCount))}/${this.options.maxLaps} timed laps (${this.aiDrivers.filter(c => c.flyingLapPhase === 'timed').length}/${this.aiDrivers.length} timed)`
            : `${Math.max(...this.aiDrivers.map(c => c.lapCount))}/${this.options.maxLaps} laps`
          : `${this.time.toFixed(0)}s`;
        console.log(`[${this.time.toFixed(1)}s] ${progress} - P1: ${this.racePositions[0]?.driverCode || '---'}`);
      }
    }
    
    const realTime = (Date.now() - startTime) / 1000;
    console.log(`Simulation finished in ${realTime.toFixed(2)}s (${(this.time / realTime).toFixed(1)}x realtime)`);
    for (const aiCar of this.aiDrivers) {
      const s = aiCar.ai._speedStats;
      if (s) {
        const dh = aiCar.ai._deviationHits;
        const devStr = dh ? `devHits=low:${dh.low}/mid:${dh.mid}/high:${dh.high}` : 'devHits=0';
        console.log(`  ${aiCar.driverCode}: avgTarget=${(s.totalTarget/s.samples*3.6).toFixed(1)}km/h avgActual=${(s.totalActual/s.samples*3.6).toFixed(1)}km/h wallBrakes=${s.wallBrakes} ${devStr} cornerEntryHits=${s.cornerEntryHits}`);
        if (s.wallBrakeDists && s.wallBrakeDists.length > 0) {
          const wbBuckets = {};
          for (const d of s.wallBrakeDists) {
            const b = Math.round(d / 50) * 50;
            wbBuckets[b] = (wbBuckets[b] || 0) + 1;
          }
          const sorted = Object.entries(wbBuckets).sort((a,b) => b[1]-a[1]).slice(0, 10);
          console.log(`    wallBrake dist clusters: ${sorted.map(([d,c]) => `${d}m×${c}`).join(', ')}`);
        }
        if (s.distBuckets && Object.keys(s.distBuckets).length > 0) {
          console.log('    dist-bucket analysis (dist: actual/profile km/h, gap%):');
          const entries = Object.entries(s.distBuckets).sort((a,b) => +a[0]-+b[0]);
          for (const [dist, b] of entries) {
            const actual = (b.actualSum / b.n * 3.6).toFixed(0);
            const profile = (b.profileSum / b.n * 3.6).toFixed(0);
            const gap = ((b.actualSum - b.profileSum) / b.profileSum * 100).toFixed(1);
            console.log(`      ${dist.toString().padStart(4)}m: ${actual}/${profile} km/h  gap=${gap}%`);
          }
        }
      }
    }
    
    return this.getResults();
  }
  
}

Object.assign(HeadlessSimulator.prototype, headlessTrackQueryMethods, headlessCarsSetupMethods, headlessLapTimingMethods, headlessTelemetryMethods, headlessResultsMethods);

// CLI interface
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const options = {};

  const parseCliValue = (value) => {
    if (value === undefined) return true;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return isNaN(value) ? value : parseFloat(value);
  };
  
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].replace('--', '');
    const value = args[i + 1];
    options[key] = parseCliValue(value);
  }
  
  const trackId = options.track || 'monza';
  const sim = new HeadlessSimulator(trackId, options);
  
  sim.init().then(() => {
    return sim.run();
  }).then(results => {
    console.log('\n=== RACE RESULTS ===');
    console.table(results.results.map(r => ({
      Pos: r.position,
      Driver: r.driver + (r.dnf ? ' (DNF)' : ''),
      Team: r.team,
      Laps: r.laps,
      'Best Lap': r.bestLap ? r.bestLap.toFixed(3) : '-',
      Penalty: r.penaltyMs ? `${(r.penaltyMs / 1000).toFixed(1)}s` : '-',
      'Max Speed': r.maxSpeed ? r.maxSpeed.toFixed(0) + ' km/h' : '-',
      'Distance': r.totalDistance ? (r.totalDistance / 1000).toFixed(2) + ' km' : '-',
      'Wall Hits': r.wallHits || 0,
      'Car Hits': r.carCollisions || 0,
      'Rescues': r.rescues || 0,
      Status: r.dnf ? `DNF Lap ${r.dnfLap} (${r.dnfReason})` : 'Finished',
    })));

    // Wall hit summary
    const totalHits = results.results.reduce((s, r) => s + (r.wallHits || 0), 0);
    const totalRescues = results.results.reduce((s, r) => s + (r.rescues || 0), 0);
    const totalCarCollisions = results.results.reduce((s, r) => s + (r.carCollisions || 0), 0);
    console.log(`\n=== COLLISION SUMMARY ===`);
    console.log(`Total wall hits (>10 km/h): ${totalHits}`);
    console.log(`Total car collisions (>10 km/h): ${totalCarCollisions}`);
    console.log(`Total rescues (stuck >1.5s): ${totalRescues}`);
    for (const r of results.results) {
      if ((r.wallHits || 0) > 0 || (r.rescues || 0) > 0 || (r.carCollisions || 0) > 0) {
        const avgWallSpeed = r.wallHitDetails?.length
          ? (r.wallHitDetails.reduce((s, h) => s + h.speed, 0) / r.wallHitDetails.length).toFixed(0)
          : '-';
        const avgCarSpeed = r.carCollisionDetails?.length
          ? (r.carCollisionDetails.reduce((s, h) => s + h.speed, 0) / r.carCollisionDetails.length).toFixed(0)
          : '-';
        console.log(`  ${r.driver}: ${r.wallHits} wall hits (avg ${avgWallSpeed} km/h), ${r.carCollisions} car hits (avg ${avgCarSpeed} km/h), ${r.rescues} rescues`);
        if (r.rescueDetails?.length) {
          for (const rd of r.rescueDetails) console.log(`    rescue @t=${rd.time?.toFixed(1)}s x=${rd.x?.toFixed(0)} z=${rd.z?.toFixed(0)} reason=${rd.reason||'stuck'}`);
        }
        if (r.wallHitDetails?.length) {
          for (const wh of r.wallHitDetails) console.log(`    wall @t=${wh.time?.toFixed(1)}s speed=${wh.speed?.toFixed(0)}km/h x=${wh.x?.toFixed(0)} z=${wh.z?.toFixed(0)}`);
        }
      }
    }
    
    // DNF summary
    const dnfs = results.results.filter(r => r.dnf);
    if (dnfs.length > 0) {
      console.log(`\n=== DNF SUMMARY ===`);
      console.log(`Total retirements: ${dnfs.length}`);
      for (const r of dnfs) {
        const detail = r.dnfDetail ? ` | ${r.dnfDetail}` : '';
        console.log(`  ${r.driver}: Lap ${r.dnfLap} - ${r.dnfReason}${detail}`);
      }
    }
    
    // Sector times summary
    const hasSectors = results.results.some(r => r.bestLapSectors);
    if (hasSectors) {
      console.log('\n=== SECTOR TIMES ===');
      for (const r of results.results) {
        if (r.lapHistory && r.lapHistory.length > 0) {
          for (const h of r.lapHistory) {
            const flag = r.bestLapSectors && h.s1 === r.bestLapSectors.s1 && h.s2 === r.bestLapSectors.s2 && h.s3 === r.bestLapSectors.s3 ? ' *best*' : '';
            const wearStr = h.wearPct != null ? `  wear=${h.wearPct}%` : '';
            console.log(`  ${r.driver} L${h.lap}: S1=${h.s1.toFixed(3)}  S2=${h.s2.toFixed(3)}  S3=${h.s3.toFixed(3)}  total=${h.lapTime.toFixed(3)}${wearStr}${flag}`);
          }
        }
        if (r.bestLapSectors) {
          const { s1, s2, s3 } = r.bestLapSectors;
          console.log(`  ${r.driver} best lap:   S1=${s1.toFixed(3)}  S2=${s2.toFixed(3)}  S3=${s3.toFixed(3)}  total=${(s1+s2+s3).toFixed(3)}`);
        }
        if (r.bestSectors) {
          const bs = r.bestSectors;
          const theo = bs.s1 + bs.s2 + bs.s3;
          console.log(`  ${r.driver} best each:  S1=${bs.s1.toFixed(3)}  S2=${bs.s2.toFixed(3)}  S3=${bs.s3.toFixed(3)}  theo=${theo.toFixed(3)}`);
        }
      }
    }

    if (options.output) {
      import('fs').then(fs => {
        fs.default.writeFileSync(options.output, JSON.stringify(results, null, 2));
        console.log(`\nResults written to ${options.output}`);
      });
    }
  }).catch(err => {
    console.error('Simulation failed:', err);
    process.exit(1);
  });
}
