import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RaceCar } from '../physics.js';
import { Track } from '../track.js';
import { EnvironmentLoader } from '../environment-loader.js';
import { ParticleEffects } from '../particle-effects.js';
import { AudioManager } from '../audio.js';
import { SteeringDisplay } from '../steering-display.js';
import { getGridPosition } from '../grid-positioning.js';
import { PitStopManager } from '../pit-stop-manager.js';
import { createAsphaltMaterial, createAsphaltWearTexture } from '../track/asphalt-material.js';
import { WeatherSystem } from '../weather-system.js';
import { WeatherVisuals } from '../weather-visuals.js';
import { CAMERA_MODES, CAMERA_MODE_LABELS, DRIVING_CAMERA_MODES } from '../camera.js';
import { TEAM_TEXTURES, createTeamTexture } from './team-textures.js';

function isInSubsystem(object, subsystem) {
  let current = object;
  while (current) {
    if (current.userData?.subsystem === subsystem) return true;
    current = current.parent;
  }
  return false;
}

export function disableStaticShadowCasting(scene) {
  scene.traverse((object) => {
    if (!object.isMesh || !object.castShadow) return;
    if (isInSubsystem(object, 'cars')) return;
    object.castShadow = false;
  });
}

export function freezeStaticMatrices(scene) {
  scene.traverse((object) => {
    if (object.isScene || object.isLight || object.isCamera) return;
    if (object.userData.dynamic) return;
    if (isInSubsystem(object, 'cars')) return;
    object.updateMatrix();
    object.matrixAutoUpdate = false;
  });
  scene.updateMatrixWorld(true);
}

export function getCameraTargetCar() {
    if (!this.spectatorMode) return this.car;
    if (!this.aiCars || this.aiCars.length === 0) return this.car;

    const leader = this.racePositions?.find(entry =>
      entry.type === 'ai' && !entry.dnf && entry.car?.physics
    );
    if (leader) return leader.car.physics;

    const running = this.aiCars.find(aiCar => !aiCar.physics.dnf && !aiCar.physics.isDestroyed);
    return (running || this.aiCars[0]).physics;
  }

export function setCameraMode(mode, { updateDrivingIndex = true } = {}) {
    if (this.cameraMode === mode) return;

    if (DRIVING_CAMERA_MODES.includes(this.cameraMode)) {
      this.previousDrivingCameraMode = this.cameraMode;
      this.previousNonDebugCameraMode = this.cameraMode;
    } else if (this.cameraMode !== CAMERA_MODES.OVERHEAD_DEBUG) {
      this.previousNonDebugCameraMode = this.cameraMode;
    }

    this.cameraMode = mode;
    if (updateDrivingIndex && DRIVING_CAMERA_MODES.includes(mode)) {
      this.drivingCameraIndex = DRIVING_CAMERA_MODES.indexOf(mode);
      this.previousDrivingCameraMode = mode;
      this.previousNonDebugCameraMode = mode;
    } else if (mode !== CAMERA_MODES.OVERHEAD_DEBUG) {
      this.previousNonDebugCameraMode = mode;
    }

    // Save camera mode to localStorage
    localStorage.setItem('racingos_camera_mode', mode);

    this.cameraController.resetSmoothing();
    this.showCameraToast(`CAMERA: ${CAMERA_MODE_LABELS[mode] || mode}`);
  }

export function cycleDrivingCamera() {
    const nextIndex = (this.drivingCameraIndex + 1) % DRIVING_CAMERA_MODES.length;
    this.drivingCameraIndex = nextIndex;
    this.setCameraMode(DRIVING_CAMERA_MODES[nextIndex]);
  }

export function toggleBroadcastCamera() {
    if (this.cameraMode === CAMERA_MODES.BROADCAST) {
      this.setCameraMode(this.previousDrivingCameraMode || CAMERA_MODES.COCKPIT);
      return;
    }

    this.setCameraMode(CAMERA_MODES.BROADCAST, { updateDrivingIndex: false });
  }

export function toggleOverheadDebugCamera() {
    if (this.cameraMode === CAMERA_MODES.OVERHEAD_DEBUG) {
      const restoreMode = this.previousNonDebugCameraMode || this.previousDrivingCameraMode || CAMERA_MODES.COCKPIT;
      this.setCameraMode(restoreMode, {
        updateDrivingIndex: DRIVING_CAMERA_MODES.includes(restoreMode),
      });
      return;
    }

    this.previousNonDebugCameraMode = this.cameraMode;
    this.setCameraMode(CAMERA_MODES.OVERHEAD_DEBUG, { updateDrivingIndex: false });
  }

export function showCameraToast(message) {
    if (!this.cameraToast) {
      const toast = document.createElement('div');
      toast.id = 'camera-toast';
      toast.style.cssText = [
        'position:fixed',
        'top:72px',
        'left:50%',
        'transform:translateX(-50%)',
        'z-index:210',
        'padding:7px 12px',
        'border:1px solid rgba(255,255,255,0.18)',
        'border-radius:4px',
        'background:rgba(0,0,0,0.72)',
        'color:#fff',
        'font:700 11px/1.2 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
        'letter-spacing:1px',
        'opacity:0',
        'transition:opacity 160ms ease',
        'pointer-events:none',
      ].join(';');
      document.body.appendChild(toast);
      this.cameraToast = toast;
    }

    this.cameraToast.textContent = message;
    this.cameraToast.style.opacity = '1';
    clearTimeout(this.cameraToastTimer);
    this.cameraToastTimer = setTimeout(() => {
      if (this.cameraToast) this.cameraToast.style.opacity = '0';
    }, 1250);
  }

export function updateSunShadowFocus(targetCar) {
    if (!this.sunLight || !this.sunShadowOffset || !targetCar) return;

    const focus = targetCar.position || targetCar;
    if (!Number.isFinite(focus.x) || !Number.isFinite(focus.z)) return;

    const y = Number.isFinite(focus.y) ? focus.y : 0;
    this.sunLight.target.position.set(focus.x, y, focus.z);
    this.sunLight.position.copy(this.sunShadowOffset).add(this.sunLight.target.position);
  }

export function cycleBackground() {
    this.currentBackground = (this.currentBackground + 1) % this.backgrounds.length;
    this.loadSkybox(this.backgrounds[this.currentBackground]);
  }
