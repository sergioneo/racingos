import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RaceCar, CAR_DIMENSIONS, CAR_COLLISION, COLLISION_ZONES, BARRIER_PROPERTIES, VEHICLE_DYNAMICS, TIRE_PRESSURE } from './physics.js';
import { InputManager } from './input.js';
import { Track } from './track.js';
import { EnvironmentLoader } from './environment-loader.js';
import { EnvironmentRenderer } from './environment-renderer.js';
import { CameraController, CAMERA_MODES, CAMERA_MODE_LABELS, DRIVING_CAMERA_MODES } from './camera.js';
import { HUDManager } from './hud.js';
import { RaceManager } from './race-manager.js';
import { RaceDirector } from './race/race-director.js';
import { RaceStewards } from './race/race-stewards.js';
import { TimeKeeper } from './race/time-keeper.js';
import { ParticleEffects } from './particle-effects.js';
import { AudioManager } from './audio.js';
import { SteeringDisplay } from './steering-display.js';
import { getGridPosition } from './grid-positioning.js';
import { PitStopManager, PIT_STATES } from './pit-stop-manager.js';
import { WeatherSystem } from './weather-system.js';
import { RaceEngineer } from './race-engineer.js';
import { getSpatialAwareness } from './race/spatial-awareness.js';
import { getSessionRaceStrategy, planAIPitStop, getMandatoryPitPenaltyMs } from './race/race-strategy.js';
import { SURFACES, OFF_TRACK_SURFACES, isKerbSurface } from './surface-detection.js';
import { findNearestWaypoint } from './ai/waypoints.js';

// Team texture mapping
import * as aiSetupMethods from './game/ai-setup.js';
import * as collisionMethods from './game/collisions.js';
import * as racingLineVisualizationMethods from './game/racing-line-visualization.js';
import * as telemetryMethods from './game/telemetry.js';
import * as uiControlMethods from './game/ui-controls.js';
import * as sessionControlMethods from './game/session-controls.js';
import * as cameraControlMethods from './game/camera-controls.js';
import * as sceneSetupMethods from './game/scene-setup.js';
import * as loopMethods from './game/loop.js';
import { TEAM_TEXTURES, createTeamTexture } from './game/team-textures.js';

// Visual roughness per surface (0 = smooth, 1 = maximum shake)

export class Game {
  constructor(canvas, track = null, carSetup = null) {
    // Make collision constants available to collision methods
    this.CAR_COLLISION = CAR_COLLISION;
    this.BARRIER_PROPERTIES = BARRIER_PROPERTIES;
    this.CAR_DIMENSIONS = CAR_DIMENSIONS;
    this.COLLISION_ZONES = COLLISION_ZONES;
    
    this.canvas = document.getElementById('canvas');
    this.selectedTrack = track;
    this.carSetup = carSetup || {
      tireCompound: 'MEDIUM',
      tirePressure: {
        front: TIRE_PRESSURE.DEFAULT_COLD.FRONT,
        rear: TIRE_PRESSURE.DEFAULT_COLD.REAR,
      },
      fuel: 50,
    };
    this.disposed = false;
    this.isFullSimMode = this.carSetup.fullSimMode ?? true;
    this.aiDebugOptions = this.carSetup.aiDebugOptions || {};
    this.spectatorMode = !!this.carSetup.spectatorMode;
    this.setupThree();

    this.input = new InputManager();
    
    // Load saved camera mode from localStorage
    const savedCameraMode = localStorage.getItem('racingos_camera_mode');
    const defaultCameraMode = this.spectatorMode ? CAMERA_MODES.BROADCAST : CAMERA_MODES.COCKPIT;
    this.cameraMode = savedCameraMode && Object.values(CAMERA_MODES).includes(savedCameraMode) 
      ? savedCameraMode 
      : defaultCameraMode;
    
    this.drivingCameraIndex = DRIVING_CAMERA_MODES.indexOf(this.cameraMode);
    if (this.drivingCameraIndex === -1) this.drivingCameraIndex = 0;
    this.previousDrivingCameraMode = this.spectatorMode ? CAMERA_MODES.CHASE : this.cameraMode;
    this.previousNonDebugCameraMode = this.cameraMode;
    this.cameraController = new CameraController(this);
    this.lastTireCompound = null;
    this.hudManager = new HUDManager(this);
    this.raceManager = new RaceManager(this);
    this.flagController = new RaceDirector(this);
    this.raceStewards = new RaceStewards(this);
    this.timeKeeper = new TimeKeeper(this);
    this.raceEngineer = new RaceEngineer(this, { mode: this.carSetup.raceEngineerMode });
    this.raceStrategy = getSessionRaceStrategy(this.carSetup.raceStrategy, this.carSetup.raceLaps || 0);
    this.envRenderer = new EnvironmentRenderer(this);

    this.input.onCameraToggle = () => {
      this.cycleDrivingCamera();
    };
    this.input.onBroadcastToggle = () => this.toggleBroadcastCamera();
    this.input.onOverheadDebugToggle = () => { if (this.isFullSimMode) this.toggleOverheadDebugCamera(); };
    this.input.onCameraTuneKey = (e) => this.cameraController.handleTuningKey(e);

    this.hudMode = 0;
    this.input.onHudToggle = () => {
      const maxMode = this.isFullSimMode ? 7 : 5;
      this.hudMode = (this.hudMode + 1) % maxMode;
      this.hudManager.onManualHudSwitch(this.hudMode);
      this.hudManager.updateVisibility();
    };
    this.input.onWaypointJump = (direction, step) => {
      if (this.isFullSimMode) this.jumpToTrackWaypoint(direction, step);
    };
    this.input.onToggleTelemetry = () => {
      this.downloadTelemetry();
    };

    // Lap timer state
    this.lapState = 'idle';
    this.lapStartTime = 0;
    this.lastLapTime = 0;
    this.bestLapTime = Infinity;
    this.lightSequenceStart = 0;
    this.lightsLit = 0;
    this.lightsOutDelay = 0;
    this.prevSignedDist = null;
    this.playerLapCount = 0;
    this.playerWaypoint = 0;
    this.playerHasStartedLap = false;
    this.startingLights = null;
    this.raceLaps = carSetup.raceLaps || 3;
    this.gameMode = carSetup.gameMode || 'race';
    this.raceStartTime = 0;
    this.jumpStart = false;
    this.jumpStartTime = 0;
    this.playerGridPos = null;
    this.raceFinished = false;
    this.raceFlag = null;
    this.raceWinner = null;
    this.checkeredFlagShown = false;
    this.spatialAwareness = null;
    this.playerDnfTime = null;
    this.dnfScreenShown = false;
    this.pauseStartedAt = 0;
    this.totalPausedDuration = 0;
    this.smoothedPitch = 0;
    this.smoothedRoll = 0;
    this.tireSurfaces = ['asphalt', 'asphalt', 'asphalt', 'asphalt'];
    this.debugWaypointIndex = null;
    
    // Telemetry recording
    this.telemetryRecording = false;
    this.telemetryData = [];
    this.telemetryStartTime = 0;
    this.telemetryFrameCounter = 0;
    this.playerLapTrace = null;
    this.bestPlayerLapTrace = null;
    this.playerLapTraceFrameCounter = 0;
    this.ghostManager = null; // constructed in setupScene when the ghost feature is enabled
    this.performanceTelemetryCache = { snapshot: null, lastCollectedAt: -Infinity };
    this.performanceTimingSnapshot = null;

    // Collision tracking
    this.collisionData = {
      wallHits: new Map(), // driverCode -> array of hits
      carCollisions: new Map(), // driverCode -> array of collisions
    };

    // Racing line visualization (solo practice only)
    this.racingLineVisible = false;
    this.racingLineMesh = null;
    this.racingLineGlow = null;
    this.racingLineMarkers = null;

    this.input.onReset = () => {
      const crashOverlay = document.getElementById('crash-overlay');
      if (crashOverlay) crashOverlay.remove();
      const finishEl = document.getElementById('race-finish');
      if (finishEl) finishEl.classList.add('hidden');

      this.car.reset();
      const startPos = this.track.getStartPosition();
      const startAngle = this.track.getStartAngle();
      
      // Position player car based on selected grid position
      const playerGridPos = this.carSetup.gridPosition || 5;
      const playerGridPosition = getGridPosition(startPos, startAngle, playerGridPos);
      
      this.car.position.x = playerGridPosition.x;
      this.car.position.z = playerGridPosition.z;
      this.car.angle = playerGridPosition.angle;
      this.playerGridPos = { x: playerGridPosition.x, z: playerGridPosition.z };
      this.raceFinished = false;
      this.raceManager.resetRaceFlag();
      this.flagController.reset();
      this.raceStewards?.reset();
      this._offTrackExcursion = null;
      this._rejoinTimer = 0;
      this.timeKeeper.reset();
      // Ghosts: abandon any in-progress recording so a reset lap is not stored.
      this.ghostManager?.onSessionReset();

      if (this.aiCars) {
        for (let i = 0; i < this.aiCars.length; i++) {
          const aiCar = this.aiCars[i];
          aiCar.physics.reset();
          aiCar.physics.damage = 0;
          aiCar.physics.isDestroyed = false;
          aiCar.physics.isWrecked = false;
          
          // Calculate grid position, skipping player's position
          const playerGridSlot = this.spectatorMode ? Infinity : playerGridPos;
          let gridPos = i + 1;
          if (gridPos >= playerGridSlot) {
            gridPos++; // Skip player's grid spot
          }
          const gridPosition = getGridPosition(startPos, startAngle, gridPos);
          
          aiCar.physics.position.x = gridPosition.x;
          aiCar.physics.position.z = gridPosition.z;
          aiCar.physics.angle = gridPosition.angle;
          aiCar.lapCount = 0;
          aiCar.prevSignedDist = this.track.getLineSignedDistance
            ? this.track.getLineSignedDistance('finish', aiCar.physics.position)
            : 0;
          aiCar.hasStartedLap = false;
          // Find the nearest waypoint to the grid position instead of defaulting to 0
          // This ensures cars at the back of the grid start with the correct waypoint
          aiCar.ai.currentWaypoint = findNearestWaypoint(
            gridPosition.x,
            gridPosition.z,
            this.racingLine,
            0
          );
          aiCar.ai.overtakeState = 'following';
          aiCar.ai.overtakeTarget = null;
          aiCar.ai.lateralOffset = 0;
          aiCar.ai.targetLateralOffset = 0;
        }
      }

    this.lapState = 'waiting';
    this.prevSignedDist = null;
    this.playerLapCount = 0;
    this.playerWaypoint = 0;
    this.playerHasStartedLap = false;
      this.prevSignedDist = null;
      this.playerLapCount = 0;
      this.playerWaypoint = 0;
      this.playerHasStartedLap = false;
      this.lastLapTime = 0;
      this.bestLapTime = Infinity;
      this.raceManager.turnOffAllLights();
    };

    this.input.onUnstuck = () => {
      if (!this.track || !this.car) return;

      const crashOverlay = document.getElementById('crash-overlay');
      if (crashOverlay) crashOverlay.remove();

      const closest = this.track.getClosestPointOnCenterline(
        this.car.position.x, this.car.position.z
      );

      if (closest) {
        this.car.reset();
        this.car.position.x = closest.x;
        this.car.position.z = closest.z;
        this.car.angle = closest.angle;
        this.car.damage = 0;
        this.car.isDestroyed = false;
        this.car.isWrecked = false;
        this.prevSignedDist = null;
      }
    };

    this.input.onPitRequest = () => {
      if (this.pitStopManager && this.lapState === 'racing') {
        const state = this.pitStopManager.getState('player');
        if (state && state.pitState === PIT_STATES.RACING) {
          this._showCompoundSelector();
        }
      }
    };

    this.input.onStartLights = () => {
      // Start race countdown if we have AI and we're waiting
      if (this.lapState === 'waiting' && this.aiCars && this.aiCars.length > 0) {
        this.startRaceCountdown();
        return;
      }
      
      // For solo practice or race without AI
      if ((this.lapState === 'waiting' || this.lapState === 'idle') && (!this.aiCars || this.aiCars.length === 0)) {
        const startPos = this.track.getStartLine?.()?.position || this.track.getStartPosition();
        const dx = this.car.position.x - startPos.x;
        const dz = this.car.position.z - startPos.z;
        const distFromStart = Math.sqrt(dx * dx + dz * dz);
        const speed = this.car.getSpeed ? this.car.getSpeed() : 0;
        const atStart = distFromStart < 20;
        const stopped = speed < 3;
        
        // Only start if at the start line and stopped, or if already waiting and user presses L again
        if ((atStart && stopped) || this.lapState === 'waiting') {
          // If at start, reset car to start position
          if (atStart && stopped) {
            this.car.reset();
            this.car.position.x = startPos.x;
            this.car.position.z = startPos.z;
            this.car.angle = this.track.getStartLine?.()?.angle ?? this.track.getStartAngle();
          }
          
          this.lapState = 'racing';
          this.lapStartTime = performance.now();
          this.raceStartTime = performance.now();
          this.prevSignedDist = null;
          this.playerLapCount = 0;
          this.playerWaypoint = 0;
          this.playerHasStartedLap = this.gameMode === 'race';
          this.raceFinished = false;
          this.raceManager.resetRaceFlag();
          this.flagController.reset();
      this.raceStewards?.reset();
          this.timeKeeper.reset();
          this.startPlayerLapTrace('manual_start');
          
          // Ensure all cars are in 1st gear at race start
          this.car.gear = 1;
          if (this.aiCars) {
            for (const aiCar of this.aiCars) {
              aiCar.physics.gear = 1;
            }
          }
          
          this.prevSignedDist = this.track.getLineSignedDistance
            ? this.track.getLineSignedDistance('finish', this.car.position)
            : 0;
          
          return;
        } else {
          // Not at start - just reset to waiting and show message
          this.lapState = 'waiting';
          this.prevSignedDist = null;
          this.playerLapCount = 0;
          this.playerWaypoint = 0;
          this.playerHasStartedLap = false;
          this.raceManager.resetRaceFlag();
          this.flagController.reset();
      this.raceStewards?.reset();
          this.timeKeeper.reset();
          this.ghostManager?.onSessionReset();
          console.log('Go to start line and stop, then press L to begin');
          return;
        }
      }

      this.playerHasStartedLap = false;
      
      const startPos = this.track.getStartLine?.()?.position || this.track.getStartPosition();
      const dx = this.car.position.x - startPos.x;
      const dz = this.car.position.z - startPos.z;
      const distFromStart = Math.sqrt(dx * dx + dz * dz);
      const speed = this.car.getSpeed ? this.car.getSpeed() : 0;

      const atStart = distFromStart < 20;
      const stopped = speed < 3;

      if (atStart && stopped) {
        this.car.reset();
        this.car.position.x = startPos.x;
        this.car.position.z = startPos.z;
        this.car.angle = this.track.getStartLine?.()?.angle ?? this.track.getStartAngle();
        this.lapState = 'waiting';
        this.prevSignedDist = null;
        this.playerLapCount = 0;
        this.playerWaypoint = 0;
        this.playerHasStartedLap = false;
        this.raceManager.resetRaceFlag();
        this.flagController.reset();
      this.raceStewards?.reset();
        this.timeKeeper.reset();
        this.ghostManager?.onSessionReset();
      } else {
        this.lapState = 'waiting';
        this.lapStartTime = 0;
        this.lastLapTime = 0;
        this.prevSignedDist = null;
        this.playerLapCount = 0;
        this.playerWaypoint = 0;
        this.playerHasStartedLap = false;
        this.raceManager.resetRaceFlag();
        this.flagController.reset();
      this.raceStewards?.reset();
        this.timeKeeper.reset();
        this.ghostManager?.onSessionReset();
        this.raceManager.turnOffAllLights();
      }
    };
    this.input.onBackgroundToggle = () => this.cycleBackground();

    // Pause state
    this.isPaused = false;
    this.pauseScreen = document.getElementById('pause-screen');
    
    // Session and UI controls - handled via InputManager actions
    this.input.onPause = () => {
      // If MFD is open, close it instead of pausing (per spec: ESC = MFD back)
      if (this.mfdOpen) {
        this.closeMFD();
      } else {
        this.togglePause();
      }
    };
    
    // Setup pause screen buttons
    this.setupPauseScreen();
    
    this.input.onMfdToggle = () => {
      this.toggleMFD();
    };
    
    this.input.onMfdUp = () => {
      this.navigateMFD('up');
    };
    
    this.input.onMfdDown = () => {
      this.navigateMFD('down');
    };
    
    this.input.onMfdLeft = () => {
      this.navigateMFD('left');
    };
    
    this.input.onMfdRight = () => {
      this.navigateMFD('right');
    };
    
    this.input.onMfdConfirm = () => {
      this.confirmMFD();
    };
    
    this.input.onMfdBack = () => {
      this.closeMFD();
    };
    
    // Camera controls
    this.input.onRearCamera = (pressed) => {
      if (pressed) this.setRearCameraView();
      else this.restoreCameraView();
    };
    
    // Driving controls
    this.input.onPitLimiter = () => {
      this.togglePitLimiter();
    };
    
    // Session controls
    this.input.onFlashback = () => {
      this.triggerFlashback();
    };
    
    this.input.onInstantReplay = () => {
      this.startInstantReplay();
    };
    
    this.input.onRestartSession = () => {
      this.restartSession();
    };
    
    this.input.onReturnToGarage = () => {
      this.returnToGarage();
    };
    
    
    this.input.onToggleRacingLine = () => {
      this.toggleRacingLine();
    };
    
    this.input.onSlowMotion = () => { if (this.isFullSimMode) this.setSimulationSpeed(0.5); };
    this.input.onFastSim = () => { if (this.isFullSimMode) this.setSimulationSpeed(2.0); };
    
    this.input.onPauseSim = () => {
      this.toggleSimPause();
    };
    
    this.input.onAdvanceFrame = () => {
      this.advanceSimFrame();
    };
    
    this.input.onSpawnCar = () => {
      this.spawnDebugCar();
    };
    
    this.input.onResetAIGrid = () => {
      this.resetAIGrid();
    };
    
    this.input.onSaveTelemetry = () => {
      this.saveTelemetrySnapshot();
    };

    this.input.onDownloadBestLapTrace = () => {
      this.downloadBestLapTrace();
    };
    
    this.input.onReloadConfig = () => {
      this.reloadConfig();
    };
    
    this.input.onToggleProfiler = () => {
      this.toggleProfiler();
    };
    
    this.input.onHotReloadTrack = () => {
      this.hotReloadTrack();
    };
    
    this.input.onToggleMute = () => {
      this.audioManager?.toggleMute();
    };

    // Ghosts: G toggles the ghost car, Shift+G cycles PB/clean/invalid.
    this.input.onToggleGhost = () => {
      this.ghostManager?.toggleVisible();
    };
    this.input.onCycleGhostSource = () => {
      this.ghostManager?.cycleSource();
    };

    this.endScreenKeyHandler = (e) => {
      if (!this.isEndScreenVisible()) return;

      if (e.key !== 'Escape') return;

      e.preventDefault();
      e.stopImmediatePropagation();
      this.exitEndSession();
    };
    window.addEventListener('keydown', this.endScreenKeyHandler, true);
    
    // Audio controls (keep volume adjustments)
    this.escHandler = (e) => {
      if (e.key === '-') this.audioManager?.adjustVolume(-0.1);
      if (e.key === '=') this.audioManager?.adjustVolume(0.1);
    };
    window.addEventListener('keydown', this.escHandler);

    this.ready = this.setupScene();
  }

  isEndScreenVisible() {
    const finishEl = document.getElementById('race-finish');
    const dnfOverlay = document.getElementById('dnf-overlay');
    return (
      (finishEl && !finishEl.classList.contains('hidden')) ||
      (dnfOverlay && dnfOverlay.style.display !== 'none')
    );
  }

  hideEndScreens() {
    const finishEl = document.getElementById('race-finish');
    if (finishEl) finishEl.classList.add('hidden');
    document.getElementById('dnf-overlay')?.remove();
    document.getElementById('crash-overlay')?.remove();
    this.hidePauseScreen?.();
  }

  exitEndSession() {
    this.hideEndScreens();
    window.returnToTrackSelector();
  }

  isActiveGame() {
    return !window.__racingOSActiveGame || window.__racingOSActiveGame === this;
  }

  applyPauseDelta(pauseMs) {
    if (!pauseMs || pauseMs <= 0) return;

    const shift = (value) => (typeof value === 'number' && value > 0 ? value + pauseMs : value);

    this.totalPausedDuration += pauseMs;
    this.lapStartTime = shift(this.lapStartTime);
    this.raceStartTime = shift(this.raceStartTime);
    this.lightSequenceStart = shift(this.lightSequenceStart);
    this.jumpStartTime = shift(this.jumpStartTime);
    this.playerDnfTime = shift(this.playerDnfTime);

    if (Array.isArray(this.aiCars)) {
      for (const aiCar of this.aiCars) {
        if (!aiCar) continue;
        aiCar.lapStartTime = shift(aiCar.lapStartTime);
        aiCar._sectorStartTime = shift(aiCar._sectorStartTime);
      }
    }

    this.timeKeeper?.applyPauseDelta?.(pauseMs);
  }


  updateAIShadowLOD() {
    const SHADOW_RADIUS_SQ = 80 * 80;
    const MAX_CASTERS = 4;
    // AI cars render as a merged low-poly proxy (~22 draw calls vs ~187) when they are
    // either far OR outside the nearest-N. Two reasons:
    //  - distance: far cars (spins / turning to face a spread pack) get cheap.
    //  - nearest-N cap: in a bunched 16-car pack at the start/T1/T2 every car is <70m,
    //    so distance alone keeps them ALL full (~2963 draw calls -> ~25fps). You only
    //    need your immediate battle in full detail, so cap full cars to the nearest N
    //    (mirrors the shadow-caster cap). Hysteresis bands avoid full<->proxy flicker.
    const FULL_LIMIT = 6;
    const LOD_NEAR_SQ = 62 * 62; // promote to full only when clearly inside
    const LOD_FAR_SQ = 74 * 74;  // demote to proxy only when clearly outside
    const focusCar = this.getCameraTargetCar() || this.car;
    const fx = focusCar?.position?.x ?? 0;
    const fz = focusCar?.position?.z ?? 0;

    const sorted = this.aiCars
      .map(aiCar => {
        const dx = aiCar.physics.position.x - fx;
        const dz = aiCar.physics.position.z - fz;
        return { aiCar, distSq: dx * dx + dz * dz };
      })
      .sort((a, b) => a.distSq - b.distSq);

    sorted.forEach(({ aiCar, distSq }, idx) => {
      const shouldCast = idx < MAX_CASTERS && distSq < SHADOW_RADIUS_SQ;
      if (aiCar._shadowCasting !== shouldCast) {
        aiCar._shadowCasting = shouldCast;
        aiCar.group.traverse(obj => { if (obj.isMesh) obj.castShadow = shouldCast; });
      }

      // LOD: full detail only for the nearest few cars that are also genuinely close.
      // Hysteresis: once full, stay full until clearly out (idx>FULL_LIMIT or >74m);
      // once proxy, become full only when clearly in (idx<FULL_LIMIT and <62m).
      if (aiCar.proxy) {
        const wasNear = aiCar._lodNear !== false; // default full before first evaluation
        const near = wasNear
          ? (idx <= FULL_LIMIT && distSq < LOD_FAR_SQ)
          : (idx < FULL_LIMIT && distSq < LOD_NEAR_SQ);
        if (aiCar._lodNear !== near) {
          aiCar._lodNear = near;
          aiCar.carGroup.visible = near;
          aiCar.proxy.visible = !near;
        }
      }
    });
  }


}

Object.assign(
  Game.prototype,
  racingLineVisualizationMethods,
  aiSetupMethods,
  collisionMethods,
  telemetryMethods,
  uiControlMethods,
  sessionControlMethods,
  cameraControlMethods,
  sceneSetupMethods,
  loopMethods
);
