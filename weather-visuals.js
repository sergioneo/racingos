import * as THREE from 'three';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

const WET_ASPHALT_RESPONSE = {
  DARKEN_MULTIPLIER: 0.64,
  ROUGHNESS: 0.70,
  METALNESS: 0.005,
  ENV_MAP_INTENSITY: 0.55,
};

function createRainTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(8, 0, 8, 96);
  gradient.addColorStop(0, 'rgba(210, 230, 255, 0)');
  gradient.addColorStop(0.22, 'rgba(220, 238, 255, 0.75)');
  gradient.addColorStop(1, 'rgba(180, 210, 245, 0)');
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(8, 6);
  ctx.lineTo(8, 90);
  ctx.stroke();
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

function createSprayTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(235, 245, 255, 0.9)');
  gradient.addColorStop(0.35, 'rgba(205, 220, 235, 0.45)');
  gradient.addColorStop(0.85, 'rgba(165, 180, 195, 0.08)');
  gradient.addColorStop(1, 'rgba(165, 180, 195, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

class RainField {
  constructor(scene, maxCount = 900) {
    this.maxCount = maxCount;
    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

    this.material = new THREE.PointsMaterial({
      map: createRainTexture(),
      size: 2.2,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending,
      color: 0xc9dcff,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 20;
    scene.add(this.points);

    for (let i = 0; i < maxCount; i++) this._resetDrop(i, { x: 0, y: 20, z: 0 }, true);
    geometry.setDrawRange(0, 0);
  }

  _resetDrop(index, center, scatterY = false) {
    const radius = 95;
    const height = 58;
    const i3 = index * 3;
    this.positions[i3] = center.x + (Math.random() - 0.5) * radius * 2;
    this.positions[i3 + 1] = center.y + (scatterY ? (Math.random() - 0.35) * height : height * (0.55 + Math.random() * 0.45));
    this.positions[i3 + 2] = center.z + (Math.random() - 0.5) * radius * 2;
    this.velocities[i3] = 0;
    this.velocities[i3 + 1] = -42 - Math.random() * 18;
    this.velocities[i3 + 2] = 0;
  }

  update(dt, camera, intensity, wind) {
    const activeCount = Math.floor(this.maxCount * clamp(intensity, 0, 1));
    this.points.geometry.setDrawRange(0, activeCount);
    this.material.opacity = clamp(0.12 + intensity * 0.48, 0, intensity > 0.01 ? 0.6 : 0);
    if (activeCount <= 0 || !camera) return;

    const center = camera.position;
    const minY = center.y - 16;
    const windX = wind.x * 0.55;
    const windZ = wind.z * 0.55;

    for (let i = 0; i < activeCount; i++) {
      const i3 = i * 3;
      this.positions[i3] += (windX + this.velocities[i3]) * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += (windZ + this.velocities[i3 + 2]) * dt;

      const dx = this.positions[i3] - center.x;
      const dz = this.positions[i3 + 2] - center.z;
      if (this.positions[i3 + 1] < minY || dx * dx + dz * dz > 115 * 115) {
        this._resetDrop(i, center);
      }
    }

    this.points.geometry.attributes.position.needsUpdate = true;
  }

  dispose() {
    this.points.parent?.remove(this.points);
    this.points.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}

class SprayPool {
  constructor(scene, maxCount = 700) {
    this.maxCount = maxCount;
    this.activeCount = 0;
    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);
    this.ages = new Float32Array(maxCount);
    this.lifetimes = new Float32Array(maxCount);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));

    this.material = new THREE.PointsMaterial({
      map: createSprayTexture(),
      size: 2.4,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      color: 0xd8e4ef,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 18;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, lifetime) {
    const idx = this.activeCount < this.maxCount ? this.activeCount++ : Math.floor(Math.random() * this.maxCount);
    const i3 = idx * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.ages[idx] = 0;
    this.lifetimes[idx] = lifetime;
  }

  update(dt) {
    let i = 0;
    while (i < this.activeCount) {
      this.ages[i] += dt;
      if (this.ages[i] >= this.lifetimes[i]) {
        this.activeCount--;
        if (i < this.activeCount) this._copyParticle(this.activeCount, i);
        continue;
      }

      const i3 = i * 3;
      this.velocities[i3 + 1] += 0.7 * dt;
      this.velocities[i3] *= 0.992;
      this.velocities[i3 + 2] *= 0.992;
      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;
      i++;
    }

    this.points.geometry.setDrawRange(0, this.activeCount);
    this.points.geometry.attributes.position.needsUpdate = true;
  }

  _copyParticle(from, to) {
    const f3 = from * 3;
    const t3 = to * 3;
    this.positions[t3] = this.positions[f3];
    this.positions[t3 + 1] = this.positions[f3 + 1];
    this.positions[t3 + 2] = this.positions[f3 + 2];
    this.velocities[t3] = this.velocities[f3];
    this.velocities[t3 + 1] = this.velocities[f3 + 1];
    this.velocities[t3 + 2] = this.velocities[f3 + 2];
    this.ages[to] = this.ages[from];
    this.lifetimes[to] = this.lifetimes[from];
  }

  dispose() {
    this.points.parent?.remove(this.points);
    this.points.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}

export class WeatherVisuals {
  constructor(game) {
    this.game = game;
    this.rain = new RainField(game.scene);
    this.spray = new SprayPool(game.scene);
    this.wettableMaterials = [];
    this.smoothedRain = 0;
    this.smoothedWetness = 0;
    this.smoothedWaterDepth = 0;
    this.sprayAccum = 0;
    this.clearSkyUrl = '/backgrounds/clear.exr';
    this.cloudySkyUrl = '/backgrounds/cloudy.exr';
    this.rainySkyUrl = '/backgrounds/rainy.exr';
    this.baseSkyUrl = game.backgrounds?.[game.currentBackground] || game.envConfig?.sky?.background || null;
    const initialUrl = this._computeSkyUrl();
    this.currentSkyUrl = initialUrl;
    this.requestedSkyUrl = initialUrl;

    this.baseFog = game.scene.fog ? {
      color: game.scene.fog.color.clone(),
      near: game.scene.fog.near,
      far: game.scene.fog.far,
    } : null;
    this.baseExposure = game.renderer.toneMappingExposure;
    this.baseLights = {
      ambient: game.ambientLight?.intensity,
      sun: game.sunLight?.intensity,
      rim: game.rimLight?.intensity,
      hemi: game.hemiLight?.intensity,
    };

    this._collectWettableMaterials();
  }

  _collectWettableMaterials() {
    this.game.scene.traverse(object => {
      if (object.userData?.renderSurface?.kind !== 'track_asphalt') return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        if (!material || !material.isMeshStandardMaterial) continue;
        this.wettableMaterials.push({
          material,
          color: material.color.clone(),
          roughness: material.roughness,
          metalness: material.metalness,
          envMapIntensity: material.envMapIntensity ?? 1,
        });
      }
    });
  }

  update(dt) {
    const weatherSystem = this.game.weatherSystem;
    if (!weatherSystem) return;

    const conditions = weatherSystem.getCurrentConditions();
    const targetRain = clamp(conditions.rainIntensity / 8, 0, 1);
    const targetWetness = clamp(conditions.wetness, 0, 1);
    const avgDepth = this._getAverageWaterDepth(weatherSystem);
    const targetWaterDepth = clamp(avgDepth / 3, 0, 1);
    const smoothing = clamp(dt * 1.8, 0, 1);

    this.smoothedRain = lerp(this.smoothedRain, targetRain, smoothing);
    this.smoothedWetness = lerp(this.smoothedWetness, targetWetness, smoothing);
    this.smoothedWaterDepth = lerp(this.smoothedWaterDepth, targetWaterDepth, smoothing);

    const wind = weatherSystem.getWindVector();
    this.rain.update(dt, this.game.camera, this.smoothedRain, wind);
    this._updateSpray(dt, weatherSystem, wind);
    this.spray.update(dt);
    this._updateTrackMaterials();
    this._updateAtmosphere();
    this._updateSkybox(targetRain, targetWetness);
  }

  _getAverageWaterDepth(weatherSystem) {
    const waypoints = weatherSystem.waypoints || [];
    if (waypoints.length === 0) return 0;
    const step = Math.max(1, Math.floor(waypoints.length / 80));
    let total = 0;
    let count = 0;
    for (let i = 0; i < waypoints.length; i += step) {
      total += waypoints[i].waterDepth || 0;
      count++;
    }
    return count > 0 ? total / count : 0;
  }

  _updateTrackMaterials() {
    const wet = clamp(this.smoothedWetness * 0.9 + this.smoothedRain * 0.25 + this.smoothedWaterDepth * 0.25, 0, 1);
    for (const entry of this.wettableMaterials) {
      const material = entry.material;
      material.color.copy(entry.color).multiplyScalar(lerp(1, WET_ASPHALT_RESPONSE.DARKEN_MULTIPLIER, wet));
      material.roughness = lerp(entry.roughness, WET_ASPHALT_RESPONSE.ROUGHNESS, wet);
      material.metalness = lerp(entry.metalness, WET_ASPHALT_RESPONSE.METALNESS, wet);
      material.envMapIntensity = lerp(entry.envMapIntensity, WET_ASPHALT_RESPONSE.ENV_MAP_INTENSITY, wet);
      material.needsUpdate = true;
    }
  }

  _updateAtmosphere() {
    const rain = this.smoothedRain;
    const wet = this.smoothedWetness;
    const severity = clamp(rain * 0.75 + wet * 0.35, 0, 1);
    const game = this.game;

    if (game.scene.fog) {
      const base = this.baseFog || {
        color: new THREE.Color(0x9bb0c4),
        near: 150,
        far: 560,
      };
      const rainFogColor = new THREE.Color(0x7e8994);
      game.scene.fog.color.copy(base.color).lerp(rainFogColor, severity);
      game.scene.fog.near = lerp(base.near, 70, severity);
      game.scene.fog.far = lerp(base.far, 340, severity);
    }

    game.renderer.toneMappingExposure = lerp(this.baseExposure, 0.52, severity);
    if (game.sunLight && this.baseLights.sun != null) game.sunLight.intensity = lerp(this.baseLights.sun, this.baseLights.sun * 0.42, severity);
    if (game.rimLight && this.baseLights.rim != null) game.rimLight.intensity = lerp(this.baseLights.rim, this.baseLights.rim * 0.55, severity);
    if (game.ambientLight && this.baseLights.ambient != null) game.ambientLight.intensity = lerp(this.baseLights.ambient, this.baseLights.ambient * 0.78, severity);
    if (game.hemiLight && this.baseLights.hemi != null) game.hemiLight.intensity = lerp(this.baseLights.hemi, this.baseLights.hemi * 0.72, severity);
  }

  _computeSkyUrl(targetRain = 0, targetWetness = 0) {
    const weather = this.game.carSetup?.weather;
    const isWet = targetRain > 0.03 || targetWetness > 0.08 || this.smoothedRain > 0.03 || this.smoothedWetness > 0.08;
    if (isWet) return this.rainySkyUrl;
    if (weather === 'clear') return this.clearSkyUrl;
    if (weather === 'light_cloud') return this.cloudySkyUrl;
    return this.baseSkyUrl;
  }

  _updateSkybox(targetRain, targetWetness) {
    if (!this.game.loadSkybox) return;
    const targetUrl = this._computeSkyUrl(targetRain, targetWetness);
    if (!targetUrl || targetUrl === this.requestedSkyUrl) return;
    this.requestedSkyUrl = targetUrl;
    this.game.loadSkybox(targetUrl).then(() => {
      if (this.game.disposed) return;
      this.currentSkyUrl = targetUrl;
    });
  }

  _updateSpray(dt, weatherSystem, wind) {
    const wetness = this.smoothedWetness;
    if (wetness < 0.12) return;

    this.sprayAccum += dt;
    const interval = 0.035;
    if (this.sprayAccum < interval) return;
    this.sprayAccum = 0;

    const cars = this._getSprayCars();
    for (const car of cars) {
      const speed = car.getSpeedKmh ? car.getSpeedKmh() : ((car.getSpeed?.() || 0) * 3.6);
      if (speed < 35 || !car.getTirePositions) continue;

      const wpIdx = weatherSystem.findNearestWaypoint(car.position.x, car.position.z);
      const surface = weatherSystem.getSurfaceState(wpIdx, 0);
      const localWet = clamp(surface.wetness + surface.waterDepth * 0.15, 0, 1);
      if (localWet < 0.12) continue;

      const intensity = clamp((speed - 35) / 170, 0, 1) * localWet;
      const count = Math.floor(1 + intensity * 5);
      const tires = car.getTirePositions();
      const rearTires = [tires[2], tires[3]].filter(Boolean);
      const backX = Math.cos(car.angle);
      const backZ = -Math.sin(car.angle);
      const speedMs = speed / 3.6;

      for (const tire of rearTires) {
        for (let i = 0; i < count; i++) {
          const spread = 0.25 + intensity * 0.5;
          const x = tire.x + (Math.random() - 0.5) * spread;
          const z = tire.z + (Math.random() - 0.5) * spread;
          const y = (this.game.track.getElevationAt?.(x, z)?.y || 0) + 0.12;
          const vx = backX * speedMs * (0.12 + Math.random() * 0.1) + wind.x * 0.12 + (Math.random() - 0.5) * 1.3;
          const vz = backZ * speedMs * (0.12 + Math.random() * 0.1) + wind.z * 0.12 + (Math.random() - 0.5) * 1.3;
          const vy = 0.35 + Math.random() * 0.9 + intensity * 0.5;
          this.spray.emit(x, y, z, vx, vy, vz, 0.45 + intensity * 0.55);
        }
      }
    }
  }

  _getSprayCars() {
    const focus = this.game.getCameraTargetCar?.() || this.game.car;
    const cars = [];
    if (!this.game.spectatorMode && this.game.car) cars.push(this.game.car);
    for (const aiCar of this.game.aiCars || []) {
      const car = aiCar.physics;
      if (!car || car.dnf || car.isDestroyed) continue;
      if (focus?.position) {
        const dx = car.position.x - focus.position.x;
        const dz = car.position.z - focus.position.z;
        if (dx * dx + dz * dz > 180 * 180) continue;
      }
      cars.push(car);
    }
    return cars;
  }

  dispose() {
    for (const entry of this.wettableMaterials) {
      const material = entry.material;
      material.color.copy(entry.color);
      material.roughness = entry.roughness;
      material.metalness = entry.metalness;
      material.envMapIntensity = entry.envMapIntensity;
      material.needsUpdate = true;
    }
    this.rain.dispose();
    this.spray.dispose();
  }
}
