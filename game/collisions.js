import { classifyCollision } from '../race/collision-steward.js';
import { checkBarrierCollisionForCar as simCheckBarrierCollisionForCar, checkCarCollisions as simCheckCarCollisions } from '../sim-core/collisions.js';

// Barrier collision is now the shared sim-core implementation (sim-core/collisions.js),
// the single source of truth also used by the headless simulator. This adapter builds
// the browser's collider `sides` (incl. pit-wall + outer-pit colliders the headless
// track doesn't have) and supplies the browser-specific side effects — wall-hit
// recording + player haptics, wreck + audio, and sparks — via callbacks.
export function checkBarrierCollisionForCar(car) {
  const colliders = this.track.barrierColliders;
  if (!colliders) return;

  // Each side is { pts, loop }. Surveyed tracks supply explicit walls at real
  // positions (left closed loop; right open across the pit straight, covered by
  // the pit wall); legacy tracks use the procedural centerline-offset colliders.
  const surveyed = this.track.surveyedBarriers;
  const sides = [];
  if (surveyed) {
    if (surveyed.left) sides.push({ pts: surveyed.left, loop: true });
    if (surveyed.right) sides.push({ pts: surveyed.right, loop: false });
    if (surveyed.pit) sides.push({ pts: surveyed.pit, loop: false });
  } else {
    sides.push({ pts: colliders.left, loop: true });
    sides.push({ pts: colliders.right, loop: true });
  }
  if (this.track.pitLane && this.track.pitLane.pitWallColliders) {
    sides.push({ pts: this.track.pitLane.pitWallColliders, loop: false });
  }
  if (this.track.pitLane && this.track.pitLane.outerBarrierColliders) {
    for (const polyline of this.track.pitLane.outerBarrierColliders) {
      sides.push({ pts: polyline, loop: false });
    }
  }

  simCheckBarrierCollisionForCar(car, {
    sides,
    now: performance.now(),
    onWallHit: ({ normalSpeedKmh }) => {
      let driverCode = 'PLAYER';
      const isPlayer = car === this.car;
      if (!isPlayer) {
        const aiCar = this.aiCars.find(a => a.physics === car);
        if (aiCar) driverCode = aiCar.driverCode;
      } else if (this.input) {
        const severity = Math.min(1, normalSpeedKmh / 100);
        this.input.vibrateCollision(severity);
      }
      if (driverCode !== 'PLAYER') {
        const hits = this.collisionData.wallHits.get(driverCode) || [];
        hits.push({ time: performance.now(), speed: normalSpeedKmh, x: car.position.x, z: car.position.z });
        this.collisionData.wallHits.set(driverCode, hits);
      }
    },
    onMajorImpact: ({ normalSpeedKmh, tangentSpeedKmh, totalSpeedKmh, impactAngle, barrierDamage }) => {
      const damageProfile = car.getDamageProfile ? car.getDamageProfile() : null;
      const wreckImpact = damageProfile &&
        damageProfile.allowWreck &&
        normalSpeedKmh > damageProfile.wreckNormalSpeed &&
        totalSpeedKmh > damageProfile.wreckTotalSpeed &&
        (impactAngle > 45 || barrierDamage > damageProfile.wreckDamage);
      if (wreckImpact && car.markWrecked) {
        car.markWrecked();
      }
      if (this.audioManager && (normalSpeedKmh > 16 || barrierDamage > 2)) {
        this.audioManager.triggerImpact(Math.max(normalSpeedKmh, tangentSpeedKmh * 0.35));
      }
    },
    onSpark: ({ props, nx, nz, normalSpeedKmh, tangentSpeedKmh }) => {
      const sparkSpeed = normalSpeedKmh + tangentSpeedKmh * 0.35;
      if (sparkSpeed * props.sparkBias > 34 && this.particleEffects) {
        this.particleEffects.addSparks(car.position.x, car.position.y, car.position.z, nx, nz);
      }
    },
  });
}

export function checkCarCollisions() {
  const allCars = this.spectatorMode
    ? this.aiCars.map(c => c.physics)
    : [this.car, ...this.aiCars.map(c => c.physics)];

  // Shared car-car physics + damage live in sim-core; the browser supplies its own
  // bookkeeping (driver-code resolution, player haptics, player-only debounced steward
  // assessment, hit recording, and debris) via callbacks.
  simCheckCarCollisions(allCars, {
    onContact: ({ car1, car2, nx, nz, relSpeed }) => {
      const time = performance.now();
      let driver1Code = car1 === this.car ? 'PLAYER' : 'unknown';
      let driver2Code = car2 === this.car ? 'PLAYER' : 'unknown';
      if (car1 !== this.car) { const ai1 = this.aiCars.find(a => a.physics === car1); if (ai1) driver1Code = ai1.driverCode; }
      if (car2 !== this.car) { const ai2 = this.aiCars.find(a => a.physics === car2); if (ai2) driver2Code = ai2.driverCode; }

      if ((car1 === this.car || car2 === this.car) && this.input) {
        this.input.vibrateCollision(Math.min(1, relSpeed / 80));
      }

      // Steward fault assessment (player-involved contacts only)
      if (this.lapState === 'racing' && (car1 === this.car || car2 === this.car) && relSpeed > 14) {
        const playerIsFirst = car1 === this.car;
        const playerCar  = playerIsFirst ? car1 : car2;
        const otherCar   = playerIsFirst ? car2 : car1;
        const otherCode  = playerIsFirst ? driver2Code : driver1Code;
        // Normal points car1→car2; flip so it always points player→other
        const fromPlayerNx = playerIsFirst ? nx : -nx;
        const fromPlayerNz = playerIsFirst ? nz : -nz;

        const now = performance.now();
        const lastReport = this._lastCollisionReport?.get(otherCode) ?? 0;
        if (now - lastReport > 4000) { // 4 s debounce per opponent
          this._lastCollisionReport = this._lastCollisionReport || new Map();
          this._lastCollisionReport.set(otherCode, now);
          const verdict = classifyCollision({
            playerCar, otherCar, fromPlayerNx, fromPlayerNz,
            relSpeed, playerRejoining: (this._rejoinTimer || 0) > 0,
          });
          this._dispatchCollisionVerdict(verdict, otherCode, relSpeed);
        }
      }

      if (driver1Code !== 'PLAYER') {
        const collisions = this.collisionData.carCollisions.get(driver1Code) || [];
        collisions.push({ time, speed: relSpeed, x: car1.position.x, z: car1.position.z, otherDriver: driver2Code });
        this.collisionData.carCollisions.set(driver1Code, collisions);
      }
      if (driver2Code !== 'PLAYER') {
        const collisions = this.collisionData.carCollisions.get(driver2Code) || [];
        collisions.push({ time, speed: relSpeed, x: car2.position.x, z: car2.position.z, otherDriver: driver1Code });
        this.collisionData.carCollisions.set(driver2Code, collisions);
      }

      // Debris on heavy contact (visual only)
      if (relSpeed > 40 && this.particleEffects && this.particleEffects.addDebris) {
        const midX = (car1.position.x + car2.position.x) * 0.5;
        const midZ = (car1.position.z + car2.position.z) * 0.5;
        const midY = (car1.position.y + car2.position.y) * 0.5;
        this.particleEffects.addDebris(midX, midY, midZ);
      }
    },
    onWheelOnlyContact: ({ car1, car2, relSpeed }) => {
      const time = performance.now();
      let driver1Code = car1 === this.car ? 'PLAYER' : 'unknown';
      let driver2Code = car2 === this.car ? 'PLAYER' : 'unknown';
      if (car1 !== this.car) { const ai1 = this.aiCars.find(a => a.physics === car1); if (ai1) driver1Code = ai1.driverCode; }
      if (car2 !== this.car) { const ai2 = this.aiCars.find(a => a.physics === car2); if (ai2) driver2Code = ai2.driverCode; }

      if ((car1 === this.car || car2 === this.car) && this.input) {
        this.input.vibrateCollision(Math.min(1, relSpeed / 80));
      }

      if (driver1Code !== 'PLAYER') {
        const collisions = this.collisionData.carCollisions.get(driver1Code) || [];
        collisions.push({ time, speed: relSpeed, x: car1.position.x, z: car1.position.z, otherDriver: driver2Code, wheelContact: true });
        this.collisionData.carCollisions.set(driver1Code, collisions);
      }
      if (driver2Code !== 'PLAYER') {
        const collisions = this.collisionData.carCollisions.get(driver2Code) || [];
        collisions.push({ time, speed: relSpeed, x: car2.position.x, z: car2.position.z, otherDriver: driver1Code, wheelContact: true });
        this.collisionData.carCollisions.set(driver2Code, collisions);
      }
    },
  });
}

export function _dispatchCollisionVerdict({ classification, fault }, otherCode, relSpeed) {
  const lapNumber = this.playerLapCount || 0;

  switch (classification) {
    case 'CAUSING_COLLISION':
    case 'SEVERE_CAUSING_COLLISION': {
      const type = classification === 'SEVERE_CAUSING_COLLISION' ? 'collision_severe' : 'collision';
      const faultCarId = fault === 'player' ? 'player' : (fault === 'other' ? otherCode : null);
      if (faultCarId && faultCarId !== 'PLAYER') {
        this.raceStewards?.report({ type, carId: faultCarId, data: { otherCode, relSpeed: Math.round(relSpeed) }, lapNumber });
      } else if (fault === 'other') {
        this.raceEngineer?.emit('collision.other_fault', { otherCode }, { dedupeKey: `collision.other.${otherCode}` });
      }
      break;
    }
    case 'AVOIDABLE_CONTACT':
      if (fault === 'player') {
        this.raceStewards?.report({ type: 'collision_avoidable', carId: 'player', data: { otherCode }, lapNumber });
      } else if (fault === 'other' && otherCode && otherCode !== 'PLAYER') {
        this.raceStewards?.report({ type: 'collision_avoidable', carId: otherCode, data: { otherCode }, lapNumber });
      } else if (fault === 'other') {
        this.raceEngineer?.emit('collision.other_fault', { otherCode }, { dedupeKey: `collision.other.${otherCode}` });
      }
      break;
    case 'RACING_INCIDENT':
      if (relSpeed > 20) {
        this.raceEngineer?.emit('collision.racing_incident', { otherCode }, { dedupeKey: `collision.incident.${otherCode}` });
      }
      break;
  }
}

function disposeSceneResources(scene) {
  const disposedGeometries = new Set();
  const disposedMaterials = new Set();
  const disposedTextures = new Set();

  const disposeTexture = (texture) => {
    if (!texture || !texture.isTexture || disposedTextures.has(texture)) return;
    disposedTextures.add(texture);
    texture.dispose();
  };

  const disposeMaterial = (material) => {
    if (!material || disposedMaterials.has(material)) return;
    disposedMaterials.add(material);

    Object.values(material).forEach(value => {
      if (value?.isTexture) disposeTexture(value);
    });

    material.dispose?.();
  };

  scene.traverse(object => {
    if (object.geometry && !disposedGeometries.has(object.geometry)) {
      disposedGeometries.add(object.geometry);
      object.geometry.dispose();
    }

    if (Array.isArray(object.material)) {
      object.material.forEach(disposeMaterial);
    } else {
      disposeMaterial(object.material);
    }
  });

  scene.background = null;
  scene.environment = null;
  scene.clear();
}

export function dispose() {
  this.disposed = true;

  if (this.animationId) {
    cancelAnimationFrame(this.animationId);
    this.animationId = null;
  }
  if (this.escHandler) {
    window.removeEventListener('keydown', this.escHandler);
  }
  if (this.endScreenKeyHandler) {
    window.removeEventListener('keydown', this.endScreenKeyHandler, true);
  }
  if (this.handleResize) {
    window.removeEventListener('resize', this.handleResize);
    this.handleResize = null;
  }
  if (this.input) {
    this.input.dispose();
    this.input = null;
  }
  if (this.cameraToast) {
    clearTimeout(this.cameraToastTimer);
    this.cameraToast.remove();
    this.cameraToast = null;
  }
  if (this.cameraController?.tuningOverlay) {
    this.cameraController.tuningOverlay.remove();
    this.cameraController.tuningOverlay = null;
  }
  if (this.particleEffects) {
    this.particleEffects.dispose();
    this.particleEffects = null;
  }
  if (this.weatherVisuals) {
    this.weatherVisuals.dispose();
    this.weatherVisuals = null;
  }
  if (this.audioManager) {
    this.audioManager.dispose();
    this.audioManager = null;
  }
  if (this.steeringDisplay) {
    this.steeringDisplay.dispose();
    this.steeringDisplay = null;
  }
  if (this.pmremGenerator) {
    this.pmremGenerator.dispose();
    this.pmremGenerator = null;
  }
  if (this.envMap) {
    this.envMap.dispose();
    this.envMap = null;
  }
  if (this.skyTexture) {
    this.skyTexture.dispose();
    this.skyTexture = null;
  }
  // Clean up ghost subsystem (remove ghost mesh, dispose its cloned materials,
  // close the IndexedDB connection). The scene walk below would dispose the
  // ghost's materials too, but we own the DB handle and recorder explicitly.
  if (this.ghostManager) {
    this.ghostManager.dispose();
    this.ghostManager = null;
  }

  // Clean up racing line
  this.removeRacingLineVisualization();
  if (this.scene) {
    disposeSceneResources(this.scene);
    this.scene = null;
  }
  if (this.renderer) {
    this.renderer.renderLists?.dispose?.();
    this.renderer.dispose();
    this.renderer = null;
  }
  this.camera = null;
  this.carGroup = null;
  this.wheelGroup = null;
  this.f1Model = null;
  this.carVisualTemplate = null;
  this.aiCars = [];
}
