import * as THREE from 'three';

export const CAMERA_MODES = {
  COCKPIT: 'cockpit',
  TV_POD: 'tvPod',
  CHASE: 'chase',
  NOSE: 'nose',
  BROADCAST: 'broadcast',
  OVERHEAD_DEBUG: 'overheadDebug',
  REAR: 'rear',
};

export const DRIVING_CAMERA_MODES = [
  CAMERA_MODES.COCKPIT,
  CAMERA_MODES.TV_POD,
  CAMERA_MODES.CHASE,
  CAMERA_MODES.NOSE,
  CAMERA_MODES.REAR,
];

export const CAMERA_MODE_LABELS = {
  [CAMERA_MODES.COCKPIT]: 'COCKPIT',
  [CAMERA_MODES.TV_POD]: 'TV POD',
  [CAMERA_MODES.CHASE]: 'CHASE',
  [CAMERA_MODES.NOSE]: 'NOSE',
  [CAMERA_MODES.BROADCAST]: 'BROADCAST',
  [CAMERA_MODES.OVERHEAD_DEBUG]: 'OVERHEAD DEBUG',
  [CAMERA_MODES.REAR]: 'REAR',
};

const SURFACE_ROUGHNESS = {
  asphalt: 0.0,
  asphalt_runoff: 0.03,
  painted_apron: 0.08,  painted_runoff: 0.08,
  anti_cut_paint: 0.12,
  flat_kerb: 0.25,  sawtooth_kerb: 0.55,  sausage_kerb: 0.90,  kerb: 0.55,
  turf: 0.35,
  grass: 0.60,
  gravel: 1.0,  deep_gravel: 0.80,
};

const CAMERA_CONFIG = {
  [CAMERA_MODES.COCKPIT]: {
    offset: { x: 0.0, y: 0.765, z: 0.05 },
    lookAt: { x: 0.0, y: 0.58, z: 35 },
    fov: 58,
    smoothing: 1,
    headMotion: true,
    headMotionScale: 0.48,
    engineShake: 0.00016,
    roughnessShake: 0.55,
  },
  [CAMERA_MODES.TV_POD]: {
    offset: { x: -0.015, y: 1.0, z: -0.12 },
    lookAt: { x: 0.0, y: -7.7, z: 38.01 },
    fov: 61,
    smoothing: 1,
    headMotion: false,
    engineShake: 0.00005,
    roughnessShake: 0.48,
  },
  [CAMERA_MODES.CHASE]: {
    offset: { x: 0.0, y: 1.38, z: -5.025 },
    lookAt: { x: 0.0, y: 0.58, z: 18 },
    fov: 66,
    smoothing: 0.659,
    steerLead: 0.85,
    headMotion: false,
    engineShake: 0,
    roughnessShake: 0.15,
  },
  [CAMERA_MODES.NOSE]: {
    offset: { x: 0.0, y: 0.805, z: 1.2 },
    lookAt: { x: 0.0, y: 0.42, z: 48 },
    fov: 72,
    smoothing: 1,
    headMotion: false,
    engineShake: 0.00008,
    roughnessShake: 0.5,
  },
  [CAMERA_MODES.BROADCAST]: {
    offset: { x: 0, y: 0, z: 0 },
    lookAt: { x: 0, y: 0.3, z: 0 },
    fov: 32,
    smoothing: 0.08,
    headMotion: false,
    engineShake: 0,
    roughnessShake: 0,
  },
  [CAMERA_MODES.OVERHEAD_DEBUG]: {
    offset: { x: 0, y: 180, z: 0 },
    lookAt: { x: 0, y: 0, z: 0 },
    fov: 48,
    smoothing: 0.18,
    headMotion: false,
    engineShake: 0,
    roughnessShake: 0,
  },
  [CAMERA_MODES.REAR]: {
    offset: { x: 0.0, y: 1.2, z: 4.5 },
    lookAt: { x: 0.0, y: 0.8, z: -15 },
    fov: 70,
    smoothing: 0.75,
    headMotion: false,
    engineShake: 0,
    roughnessShake: 0.1,
  },
};

const TUNE_FIELDS = ['offset', 'lookAt', 'fov', 'smoothing'];

function cloneConfigValue(value) {
  if (typeof value === 'number') return value;
  return { ...value };
}

function vectorFromLocal(carPos, carBaseY, forward, right, local) {
  return new THREE.Vector3(
    carPos.x + right.x * local.x + forward.x * local.z,
    carBaseY + local.y,
    carPos.z + right.z * local.x + forward.z * local.z
  );
}

export class CameraController {
  constructor(game) {
    this.game = game;
    this.broadcastCameras = [];
    this.activeBroadcastIdx = 0;
    this.broadcastLerpTarget = new THREE.Vector3();
    this.broadcastInitialized = false;
    this.lastMode = null;
    this.positionInitialized = false;

    this.tuningEnabled = false;
    this.tuneFieldIndex = 0;
    this.tuneConfigs = {};
    for (const [mode, config] of Object.entries(CAMERA_CONFIG)) {
      this.tuneConfigs[mode] = {
        ...config,
        offset: cloneConfigValue(config.offset),
        lookAt: cloneConfigValue(config.lookAt),
      };
    }
    this.tuningOverlay = null;

    // Head physics for g-force simulation
    this.headVelocity = new THREE.Vector3();
    this.headOffset = new THREE.Vector3();
    this.lastCarVelocity = new THREE.Vector3();
    this.headSpringStrength = 18.0;
    this.headDamping = 12.0;
  }

  resetSmoothing() {
    this.positionInitialized = false;
    this.broadcastInitialized = false;
    this.headVelocity.set(0, 0, 0);
    this.headOffset.set(0, 0, 0);
    const targetCar = this.game.getCameraTargetCar?.() || this.game.car;
    if (targetCar?.velocity) {
      this.lastCarVelocity.set(targetCar.velocity.x, 0, targetCar.velocity.z);
    } else {
      this.lastCarVelocity.set(0, 0, 0);
    }
  }

  _initBroadcastCameras() {
    const track = this.game.track;
    const points = track?.points;
    if (!points || points.length < 20) return;
    this.broadcastInitialized = true;

    const n = points.length;
    const cams = [];
    let accDist = 0;
    const spacing = 200;
    let nextPlace = spacing * 0.5;

    for (let i = 1; i < n; i++) {
      const p0 = points[i - 1];
      const p1 = points[i];
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const seg = Math.sqrt(dx * dx + dz * dz);
      accDist += seg;

      if (accDist >= nextPlace) {
        const len = seg || 1;
        const nx = -dz / len;
        const nz = dx / len;
        const side = (cams.length % 2 === 0) ? 1 : -1;
        const offset = 28 + (cams.length % 4) * 5;
        const relativeHeight = 7.5 + ((cams.length * 7) % 5) * 0.8;
        const camX = p1.x + nx * offset * side;
        const camZ = p1.z + nz * offset * side;
        const groundY = track.getElevationAt ? track.getElevationAt(camX, camZ, i).y : (p1.y || 0);
        cams.push({
          pos: new THREE.Vector3(
            camX,
            groundY + relativeHeight,
            -camZ
          ),
          trackIdx: i,
        });
        nextPlace = accDist + spacing;
      }
    }

    this.broadcastCameras = cams;
  }

  _findNearestBroadcast(carPos) {
    let bestDist = Infinity;
    let bestIdx = 0;
    for (let i = 0; i < this.broadcastCameras.length; i++) {
      const c = this.broadcastCameras[i];
      const dx = carPos.x - c.pos.x;
      const dz = carPos.z - c.pos.z;
      const d = dx * dx + dz * dz;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  _setFogEnabled(enabled) {
    const scene = this.game.scene;
    const sc = this.game.envConfig?.sky;

    // Keep fog object always present to avoid shader recompilation.
    // When "disabled", push near/far out so fog has no visible effect.
    if (!scene.fog) {
      if (sc) {
        scene.fog = new THREE.Fog(
          new THREE.Color(sc.fogColor),
          sc.fogNear,
          sc.fogFar
        );
      } else {
        scene.fog = new THREE.Fog(0x9bb0c4, 150, 800);
      }
    }

    const fog = scene.fog;
    // THREE.Fog doesn't have userData by default, attach our own storage
    if (!fog.userData) fog.userData = {};
    // Initialize original values on first use (fog may have been created in setupScene)
    if (fog.userData.originalNear === undefined) {
      fog.userData.originalNear = fog.near;
      fog.userData.originalFar = fog.far;
      fog.userData.originalColor = fog.color.clone();
    }

    if (enabled) {
      // Restore original fog parameters
      const origNear = fog.userData.originalNear ?? (sc ? sc.fogNear : 150);
      const origFar = fog.userData.originalFar ?? (sc ? sc.fogFar : 800);
      const origColor = fog.userData.originalColor ?? (sc ? new THREE.Color(sc.fogColor) : new THREE.Color(0x9bb0c4));
      fog.near = origNear;
      fog.far = origFar;
      fog.color.copy(origColor);
    } else {
      // Disable fog visually without removing the fog object (avoids shader recompile)
      // Push near/far way out so fog density is effectively zero
      fog.near = 1e6;
      fog.far = 2e6;
    }
  }

  _applyDrivingCamera(config, car, carPos, carBaseY, forward, right) {
    const camera = this.game.camera;
    const targetPos = vectorFromLocal(carPos, carBaseY, forward, right, config.offset);

    if (config.steerLead) {
      targetPos.addScaledVector(right, car.steerAngle * config.steerLead);
    }

    if (!this.positionInitialized || config.smoothing >= 1) {
      camera.position.copy(targetPos);
      this.positionInitialized = true;
    } else {
      camera.position.lerp(targetPos, config.smoothing);
    }

    const lookAt = vectorFromLocal(carPos, carBaseY, forward, right, config.lookAt);
    camera.lookAt(lookAt);
    camera.fov = config.fov;
  }

  _applyHeadMotion(config, car, forward, right) {
    if (!config.headMotion) return;

    const camera = this.game.camera;
    const currentVel = new THREE.Vector3(car.velocity.x, 0, car.velocity.z);
    const acceleration = currentVel.clone().sub(this.lastCarVelocity).multiplyScalar(60);
    this.lastCarVelocity.copy(currentVel);

    const localAccel = new THREE.Vector3(
      acceleration.dot(right),
      0,
      acceleration.dot(forward)
    );

    const scale = config.headMotionScale ?? 1;
    const targetOffset = new THREE.Vector3(
      -localAccel.x * 0.0024 * scale,
      0,
      -localAccel.z * 0.0036 * scale
    );

    const deltaTime = 1 / 60;
    const springForce = targetOffset.clone().sub(this.headOffset).multiplyScalar(this.headSpringStrength);
    const dampingForce = this.headVelocity.clone().multiplyScalar(-this.headDamping);
    const force = springForce.add(dampingForce);

    this.headVelocity.add(force.multiplyScalar(deltaTime));
    this.headOffset.add(this.headVelocity.clone().multiplyScalar(deltaTime));

    camera.position.addScaledVector(right, this.headOffset.x);
    camera.position.y += this.headOffset.y;
    camera.position.addScaledVector(forward, this.headOffset.z);

    if (localAccel.z < -5) {
      const brakePitch = Math.max(localAccel.z * 0.00018 * scale, -0.006);
      camera.position.addScaledVector(forward, brakePitch);
      camera.position.y += brakePitch * 0.5;
    }
  }

  _applyEngineShake(config, car, forward, right) {
    if (!config.engineShake) return;

    const speed = car.getSpeed();
    if (speed <= 5) return;

    const t = performance.now() * 0.001;
    const vibIntensity = Math.min(speed / 80, 1) * config.engineShake;
    this.game.camera.position.y += Math.sin(t * 120) * vibIntensity;
    this.game.camera.position.addScaledVector(right, Math.sin(t * 95) * vibIntensity * 0.5);
    this.game.camera.position.addScaledVector(forward, Math.sin(t * 83) * vibIntensity * 0.25);
  }

  _applySurfaceShake(config, car, forward, right) {
    if (!config.roughnessShake) return;

    let roughness = 0;
    let tireSurfaces = this.game.tireSurfaces;
    if (this.game.spectatorMode && car?.getTirePositions && this.game.track?.getSurfaceAt) {
      tireSurfaces = car.getTirePositions().map(pos =>
        this.game.track.getSurfaceAt(pos.x, pos.z)
      );
    }
    if (tireSurfaces && tireSurfaces.length === 4) {
      const tireRoughness = tireSurfaces.map(s => SURFACE_ROUGHNESS[s] || 0);
      roughness = tireRoughness.reduce((a, b) => a + b, 0) / 4;

      const uniqueSurfaces = new Set(tireSurfaces).size;
      if (uniqueSurfaces > 1) {
        roughness *= (1 + (uniqueSurfaces - 1) * 0.15);
      }
    } else {
      roughness = SURFACE_ROUGHNESS[this.game.currentSurface] || 0;
    }

    if (roughness <= 0) return;

    const speedMs = car.getSpeed();
    const speedFactor = Math.min(speedMs / 40, 1);
    const intensity = roughness * speedFactor * config.roughnessShake;
    const t = performance.now() * 0.001;

    const bounceY = (
      Math.sin(t * 23.7) * 0.5 +
      Math.sin(t * 37.1) * 0.3 +
      Math.sin(t * 61.3) * 0.2
    ) * 0.025 * intensity;

    const lateral = (
      Math.sin(t * 17.3) * 0.5 +
      Math.sin(t * 43.9) * 0.35 +
      Math.sin(t * 67.1) * 0.15
    ) * 0.009 * intensity;

    const longitudinal = (
      Math.sin(t * 13.1) * 0.5 +
      Math.sin(t * 31.7) * 0.3 +
      Math.sin(t * 53.3) * 0.2
    ) * 0.005 * intensity;

    this.game.camera.position.y += bounceY;
    this.game.camera.position.addScaledVector(right, lateral);
    this.game.camera.position.addScaledVector(forward, longitudinal);
  }

  _ensureTuningOverlay() {
    if (this.tuningOverlay) return this.tuningOverlay;

    const overlay = document.createElement('div');
    overlay.id = 'camera-tuning-overlay';
    overlay.style.cssText = [
      'position:fixed',
      'right:16px',
      'bottom:16px',
      'z-index:220',
      'min-width:310px',
      'padding:12px 14px',
      'background:rgba(6,8,12,0.88)',
      'border:1px solid rgba(255,255,255,0.14)',
      'border-radius:6px',
      'color:#f4f4f4',
      'font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
      'white-space:pre',
      'pointer-events:none',
      'box-shadow:0 10px 30px rgba(0,0,0,0.35)',
    ].join(';');
    document.body.appendChild(overlay);
    this.tuningOverlay = overlay;
    return overlay;
  }

  _updateTuningOverlay() {
    if (!this.tuningEnabled) {
      if (this.tuningOverlay) this.tuningOverlay.remove();
      this.tuningOverlay = null;
      return;
    }

    const mode = this.game.cameraMode;
    const config = this.tuneConfigs[mode] || this.tuneConfigs[CAMERA_MODES.COCKPIT];
    const activeField = TUNE_FIELDS[this.tuneFieldIndex];
    const marker = field => field === activeField ? '>' : ' ';
    const fmt = n => Number(n).toFixed(3).replace(/\.?0+$/, '');

    const overlay = this._ensureTuningOverlay();
    overlay.textContent = [
      `CAMERA TUNE  ${CAMERA_MODE_LABELS[mode] || mode}`,
      `${marker('offset')} offset   x:${fmt(config.offset.x)} y:${fmt(config.offset.y)} z:${fmt(config.offset.z)}`,
      `${marker('lookAt')} lookAt   x:${fmt(config.lookAt.x)} y:${fmt(config.lookAt.y)} z:${fmt(config.lookAt.z)}`,
      `${marker('fov')} fov      ${fmt(config.fov)}`,
      `${marker('smoothing')} smooth   ${fmt(config.smoothing)}`,
      '',
      'F2 hide | 1-4 field | arrows x/y | PgUp/PgDn z',
      'Shift = fine | Enter log | Ctrl+Enter copy',
    ].join('\n');
  }

  _currentTuningConfigString() {
    const mode = this.game.cameraMode;
    const config = this.tuneConfigs[mode];
    return `${mode}: ${JSON.stringify({
      offset: config.offset,
      lookAt: config.lookAt,
      fov: config.fov,
      smoothing: config.smoothing,
    })}`;
  }

  async _copyCurrentTuningConfig() {
    const text = this._currentTuningConfigString();
    console.log('[camera tune]', text);
    try {
      await navigator.clipboard?.writeText(text);
      this.game.showCameraToast?.('CAMERA CONFIG COPIED');
    } catch {
      this.game.showCameraToast?.('CAMERA CONFIG LOGGED');
    }
  }

  handleTuningKey(e) {
    if (e.key === 'F2') {
      e.preventDefault();
      this.tuningEnabled = !this.tuningEnabled;
      this._updateTuningOverlay();
      this.game.showCameraToast?.(this.tuningEnabled ? 'CAMERA TUNE ON' : 'CAMERA TUNE OFF');
      return true;
    }

    if (!this.tuningEnabled) return false;

    const mode = this.game.cameraMode;
    const config = this.tuneConfigs[mode];
    if (!config) return false;

    if (['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault();
      this.tuneFieldIndex = Number(e.key) - 1;
      this._updateTuningOverlay();
      return true;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        this._copyCurrentTuningConfig();
      } else {
        console.log('[camera tune]', this._currentTuningConfigString());
        this.game.showCameraToast?.('CAMERA CONFIG LOGGED');
      }
      return true;
    }

    const activeField = TUNE_FIELDS[this.tuneFieldIndex];
    const fine = e.shiftKey;
    const vectorStep = fine ? 0.0025 : 0.015;
    const fovStep = fine ? 0.025 : 0.15;
    const smoothingStep = fine ? 0.0005 : 0.003;
    let handled = true;

    if (activeField === 'offset' || activeField === 'lookAt') {
      const value = config[activeField];
      if (e.key === 'ArrowLeft') value.x -= vectorStep;
      else if (e.key === 'ArrowRight') value.x += vectorStep;
      else if (e.key === 'ArrowUp') value.y += vectorStep;
      else if (e.key === 'ArrowDown') value.y -= vectorStep;
      else if (e.key === 'PageUp') value.z += vectorStep;
      else if (e.key === 'PageDown') value.z -= vectorStep;
      else handled = false;
    } else if (activeField === 'fov') {
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') config.fov += fovStep;
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') config.fov -= fovStep;
      else handled = false;
      config.fov = Math.max(20, Math.min(110, config.fov));
    } else if (activeField === 'smoothing') {
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') config.smoothing += smoothingStep;
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') config.smoothing -= smoothingStep;
      else handled = false;
      config.smoothing = Math.max(0.01, Math.min(1, config.smoothing));
    }

    if (!handled) return false;

    e.preventDefault();
    this.positionInitialized = false;
    this._updateTuningOverlay();
    return true;
  }

  update() {
    const car = this.game.getCameraTargetCar?.() || this.game.car;
    if (!car) return;
    const camera = this.game.camera;
    const track = this.game.track;
    const cameraMode = this.game.cameraMode || CAMERA_MODES.COCKPIT;
    const config = this.tuneConfigs[cameraMode] || this.tuneConfigs[CAMERA_MODES.COCKPIT];

    if (cameraMode !== this.lastMode) {
      this.lastMode = cameraMode;
      this.resetSmoothing();
    }

    const carPos = car.position;
    const carAngle = car.angle;
    camera.up.set(0, 1, 0);

    const forward = new THREE.Vector3(Math.cos(carAngle), 0, Math.sin(carAngle));
    const right = new THREE.Vector3(-Math.sin(carAngle), 0, Math.cos(carAngle));

    const groundY = track.getElevationAt ?
      track.getElevationAt(carPos.x, carPos.z).y : 0;
    const carBaseY = groundY + (this.game.carGroundOffset || 0.35);

    if (DRIVING_CAMERA_MODES.includes(cameraMode)) {
      this._setFogEnabled(true);
      this._applyDrivingCamera(config, car, carPos, carBaseY, forward, right);
      this._applyHeadMotion(config, car, forward, right);
      this._applyEngineShake(config, car, forward, right);
      this._applySurfaceShake(config, car, forward, right);
    } else if (cameraMode === CAMERA_MODES.BROADCAST) {
      this._setFogEnabled(false);
      if (!this.broadcastInitialized) this._initBroadcastCameras();

      if (this.broadcastCameras.length > 0) {
        const bestIdx = this._findNearestBroadcast(carPos);
        if (bestIdx !== this.activeBroadcastIdx) {
          this.activeBroadcastIdx = bestIdx;
          this.positionInitialized = false;
        }

        const cam = this.broadcastCameras[this.activeBroadcastIdx];
        this.broadcastLerpTarget.copy(cam.pos);
        if (!this.positionInitialized) {
          camera.position.copy(this.broadcastLerpTarget);
          this.positionInitialized = true;
        } else {
          camera.position.lerp(this.broadcastLerpTarget, config.smoothing);
        }

        camera.lookAt(carPos.x, carBaseY + config.lookAt.y, carPos.z);
        camera.fov = config.fov;
      } else {
        camera.position.set(0, 350, 150);
        camera.lookAt(0, 0, 150);
        camera.fov = 60;
      }
    } else if (cameraMode === CAMERA_MODES.OVERHEAD_DEBUG) {
      this._setFogEnabled(false);
      const targetPos = new THREE.Vector3(carPos.x, carBaseY + config.offset.y, carPos.z);
      if (!this.positionInitialized) {
        camera.position.copy(targetPos);
        this.positionInitialized = true;
      } else {
        camera.position.lerp(targetPos, config.smoothing);
      }

      camera.up.set(forward.x, 0, forward.z).normalize();
      camera.lookAt(carPos.x, carBaseY + config.lookAt.y, carPos.z);
      camera.fov = config.fov;
    }

    this._updateTuningOverlay();
    camera.updateProjectionMatrix();
  }
}
