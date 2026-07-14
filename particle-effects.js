import * as THREE from 'three';

function createSmokeTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.3, 'rgba(220, 220, 220, 0.8)');
  gradient.addColorStop(0.7, 'rgba(180, 180, 180, 0.3)');
  gradient.addColorStop(1, 'rgba(150, 150, 150, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function createSparkTexture() {
  const size = 16;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255, 255, 200, 1)');
  gradient.addColorStop(0.4, 'rgba(255, 180, 50, 1)');
  gradient.addColorStop(1, 'rgba(255, 100, 0, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

const SURFACE_DIRT = {
  turf:        { pool: 'grass',  rate: 3,  size: [0.45, 0.75], life: [0.35, 0.60], lift: [0.15, 0.45], spread: 0.20 },
  grass:       { pool: 'grass',  rate: 5,  size: [0.55, 0.95], life: [0.45, 0.75], lift: [0.25, 0.65], spread: 0.30 },
  gravel:      { pool: 'gravel', rate: 28, size: [1.00, 1.80], life: [0.75, 1.25], lift: [0.70, 1.60], spread: 0.65 },
  deep_gravel: { pool: 'gravel', rate: 45, size: [1.20, 2.20], life: [0.90, 1.45], lift: [0.90, 2.10], spread: 0.85 },
};

function randomBetween([min, max]) {
  return min + Math.random() * (max - min);
}

class ParticlePool {
  constructor(scene, maxCount, options) {
    this.maxCount = maxCount;
    this.activeCount = 0;

    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);
    this.lifetimes = new Float32Array(maxCount);
    this.maxLifetimes = new Float32Array(maxCount);
    this.sizes = new Float32Array(maxCount);
    this.startSizes = new Float32Array(maxCount);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('size', new THREE.BufferAttribute(this.sizes, 1));

    const material = new THREE.PointsMaterial({
      map: options.texture,
      size: options.baseSize || 1,
      sizeAttenuation: true,
      transparent: true,
      opacity: options.opacity || 0.6,
      depthWrite: false,
      blending: options.blending || THREE.NormalBlending,
      color: options.color || 0xffffff,
    });

    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    this.points.name = options.name || 'PARTICLE_SYSTEM';
    this.points.userData.subsystem = 'particles';
    this.growRate = options.growRate || 0;
    this.fadeStart = options.fadeStart || 0.5;
    this.gravity = options.gravity || 0;
    this.baseOpacity = options.opacity || 0.6;

    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, lifetime, size) {
    let idx = -1;
    if (this.activeCount < this.maxCount) {
      idx = this.activeCount;
      this.activeCount++;
    } else {
      let oldest = 0;
      let oldestLife = this.lifetimes[0] / this.maxLifetimes[0];
      for (let i = 1; i < this.maxCount; i++) {
        const ratio = this.lifetimes[i] / this.maxLifetimes[i];
        if (ratio > oldestLife) {
          oldestLife = ratio;
          oldest = i;
        }
      }
      idx = oldest;
    }

    const i3 = idx * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.lifetimes[idx] = 0;
    this.maxLifetimes[idx] = lifetime;
    this.sizes[idx] = size;
    this.startSizes[idx] = size;
  }

  update(dt) {
    let i = 0;
    while (i < this.activeCount) {
      this.lifetimes[i] += dt;
      if (this.lifetimes[i] >= this.maxLifetimes[i]) {
        this.activeCount--;
        if (i < this.activeCount) {
          const src = this.activeCount;
          const i3 = i * 3;
          const s3 = src * 3;
          this.positions[i3] = this.positions[s3];
          this.positions[i3 + 1] = this.positions[s3 + 1];
          this.positions[i3 + 2] = this.positions[s3 + 2];
          this.velocities[i3] = this.velocities[s3];
          this.velocities[i3 + 1] = this.velocities[s3 + 1];
          this.velocities[i3 + 2] = this.velocities[s3 + 2];
          this.lifetimes[i] = this.lifetimes[src];
          this.maxLifetimes[i] = this.maxLifetimes[src];
          this.sizes[i] = this.sizes[src];
          this.startSizes[i] = this.startSizes[src];
        }
        continue;
      }

      const i3 = i * 3;
      this.velocities[i3 + 1] += this.gravity * dt;
      this.positions[i3] += this.velocities[i3] * dt;
      this.positions[i3 + 1] += this.velocities[i3 + 1] * dt;
      this.positions[i3 + 2] += this.velocities[i3 + 2] * dt;

      if (this.growRate > 0) {
        this.sizes[i] = this.startSizes[i] + this.growRate * this.lifetimes[i];
      }

      i++;
    }

    // Hide inactive particles off-screen
    for (let j = this.activeCount; j < this.maxCount; j++) {
      const j3 = j * 3;
      this.positions[j3 + 1] = -1000;
      this.sizes[j] = 0;
    }

    // Fade overall opacity based on the ratio of oldest active particle
    const geo = this.points.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.attributes.size.needsUpdate = true;
    geo.setDrawRange(0, this.activeCount);
  }

  dispose() {
    this.points.geometry.dispose();
    this.points.material.map?.dispose();
    this.points.material.dispose();
    this.points.parent?.remove(this.points);
  }
}

export class ParticleEffects {
  constructor(scene) {
    this.scene = scene;
    this.smokeAccum = 0;
    this.sparkAccum = 0;
    this.dirtAccum = [0, 0, 0, 0];

    this.smoke = new ParticlePool(scene, 250, {
      name: 'PARTICLE_SMOKE',
      texture: createSmokeTexture(),
      baseSize: 2.5,
      opacity: 0.35,
      growRate: 3.0,
      fadeStart: 0.3,
      gravity: 0.8,
      color: 0xcccccc,
    });

    this.sparks = new ParticlePool(scene, 400, {
      name: 'PARTICLE_SPARKS',
      texture: createSparkTexture(),
      baseSize: 0.4,
      opacity: 1.0,
      growRate: 0,
      fadeStart: 0.2,
      gravity: -12,
      blending: THREE.AdditiveBlending,
      color: 0xffcc44,
    });

    this.grassDirt = new ParticlePool(scene, 180, {
      name: 'PARTICLE_GRASS_DIRT',
      texture: createSmokeTexture(),
      baseSize: 0.8,
      opacity: 0.32,
      growRate: 0.5,
      fadeStart: 0.25,
      gravity: -2.4,
      color: 0x806b48,
    });

    this.gravelDirt = new ParticlePool(scene, 700, {
      name: 'PARTICLE_GRAVEL_DIRT',
      texture: createSmokeTexture(),
      baseSize: 1.9,
      opacity: 0.58,
      growRate: 1.1,
      fadeStart: 0.25,
      gravity: -2.4,
      color: 0xa78355,
    });
  }

  update(dt, state) {
    const { car, groundY, tirePositions, tireSurfaces } = state;
    const speed = car.getSpeedKmh();
    const carAngle = car.angle;
    const backX = Math.cos(carAngle);
    const backZ = -Math.sin(carAngle);

    this._updateSmoke(dt, car, speed, groundY, tirePositions, backX, backZ);
    this._updateSurfaceDirt(dt, car, speed, groundY, tirePositions, tireSurfaces);
    this._updateSparks(dt, car, speed, groundY, tirePositions, backX, backZ);

    this.smoke.update(dt);
    this.grassDirt.update(dt);
    this.gravelDirt.update(dt);
    this.sparks.update(dt);
  }

  _updateSurfaceDirt(dt, car, speed, groundY, tirePositions, tireSurfaces = []) {
    if (speed < 8) return;

    const speedFactor = 0.25 + Math.min(speed / 120, 1) * 0.75;
    for (let tire = 0; tire < 4; tire++) {
      const profile = SURFACE_DIRT[tireSurfaces[tire]];
      if (!profile) {
        this.dirtAccum[tire] = 0;
        continue;
      }

      this.dirtAccum[tire] += profile.rate * speedFactor * dt;
      const count = Math.min(6, Math.floor(this.dirtAccum[tire]));
      this.dirtAccum[tire] -= count;

      const tp = tirePositions[tire];
      const pool = profile.pool === 'gravel' ? this.gravelDirt : this.grassDirt;
      for (let i = 0; i < count; i++) {
        const x = tp.x + (Math.random() - 0.5) * profile.spread;
        const z = tp.z + (Math.random() - 0.5) * profile.spread;
        // Carry a small amount of car velocity so the cloud is left behind.
        const vx = car.velocity.x * 0.08 + (Math.random() - 0.5) * profile.spread * 2;
        const vz = car.velocity.z * 0.08 + (Math.random() - 0.5) * profile.spread * 2;
        pool.emit(
          x,
          groundY + 0.08,
          z,
          vx,
          randomBetween(profile.lift),
          vz,
          randomBetween(profile.life),
          randomBetween(profile.size),
        );
      }
    }
  }

  _updateSmoke(dt, car, speed, groundY, tirePositions, backX, backZ) {
    this.smokeAccum += dt;
    const interval = 0.02;
    if (this.smokeAccum < interval) return;
    this.smokeAccum = 0;

    const smokeY = groundY + 0.1;

    // Wheelspin smoke — rear tires only
    if (car.isWheelspinning && speed > 5) {
      const intensity = Math.min(car.tcSlipRatio - 1, 2);
      for (let t = 2; t <= 3; t++) {
        const tp = tirePositions[t];
        const spread = 0.3;
        const x = tp.x + (Math.random() - 0.5) * spread;
        const z = tp.z + (Math.random() - 0.5) * spread;
        const vx = backX * speed * 0.02 + (Math.random() - 0.5) * 0.5;
        const vz = backZ * speed * 0.02 + (Math.random() - 0.5) * 0.5;
        const vy = 0.5 + Math.random() * 0.5;
        const life = 0.8 + Math.random() * 0.6;
        const size = (1.5 + intensity * 1.0) * (0.8 + Math.random() * 0.4);
        this.smoke.emit(x, smokeY, z, vx, vy, vz, life, size);
      }
    }

    // Lockup smoke — front tires
    if (car.isLockingUp && speed > 20) {
      for (let t = 0; t <= 1; t++) {
        const tp = tirePositions[t];
        const spread = 0.2;
        const x = tp.x + (Math.random() - 0.5) * spread;
        const z = tp.z + (Math.random() - 0.5) * spread;
        const vx = backX * speed * 0.015 + (Math.random() - 0.5) * 0.3;
        const vz = backZ * speed * 0.015 + (Math.random() - 0.5) * 0.3;
        const vy = 0.3 + Math.random() * 0.4;
        const life = 0.6 + Math.random() * 0.5;
        const size = 1.2 + Math.random() * 0.6;
        this.smoke.emit(x, smokeY, z, vx, vy, vz, life, size);
      }
    }

    // Light burnout smoke at high throttle with some slip (even with TC)
    if (car.tcSlipRatio > 0.85 && speed > 30 && speed < 120 && !car.isWheelspinning) {
      if (Math.random() < (car.tcSlipRatio - 0.85) * 3) {
        const t = 2 + Math.floor(Math.random() * 2);
        const tp = tirePositions[t];
        const x = tp.x + (Math.random() - 0.5) * 0.15;
        const z = tp.z + (Math.random() - 0.5) * 0.15;
        const vx = backX * speed * 0.01 + (Math.random() - 0.5) * 0.2;
        const vz = backZ * speed * 0.01 + (Math.random() - 0.5) * 0.2;
        const vy = 0.2 + Math.random() * 0.3;
        this.smoke.emit(x, smokeY, z, vx, vy, vz, 0.5, 0.8);
      }
    }
  }

  _updateSparks(dt, car, speed, groundY, tirePositions, backX, backZ) {
    this.sparkAccum += dt;
    const interval = 0.015;
    if (this.sparkAccum < interval) return;
    this.sparkAccum = 0;

    // Sparks when car bottoms out at high speed / high downforce
    // At high speed, the car compresses on its suspension — skid block drags
    if (speed < 200) return;

    // Probability increases with speed
    const prob = (speed - 200) / 150;
    if (Math.random() > prob) return;

    // Spawn sparks from under the rear of the car
    const rearMid = {
      x: (tirePositions[2].x + tirePositions[3].x) / 2,
      z: (tirePositions[2].z + tirePositions[3].z) / 2,
    };

    const sparkY = groundY + 0.05;
    const count = 2 + Math.floor(Math.random() * 4);

    for (let i = 0; i < count; i++) {
      const lateralX = -backZ;
      const lateralZ = backX;
      const lateralSpread = (Math.random() - 0.5) * 0.6;
      const x = rearMid.x + lateralX * lateralSpread + backX * (Math.random() - 0.5) * 0.3;
      const z = rearMid.z + lateralZ * lateralSpread + backZ * (Math.random() - 0.5) * 0.3;

      const speedMs = speed / 3.6;
      const vx = backX * speedMs * (0.3 + Math.random() * 0.4) + (Math.random() - 0.5) * 2;
      const vz = backZ * speedMs * (0.3 + Math.random() * 0.4) + (Math.random() - 0.5) * 2;
      const vy = 1.5 + Math.random() * 3;

      const life = 0.15 + Math.random() * 0.35;
      const size = 0.15 + Math.random() * 0.25;
      this.sparks.emit(x, sparkY, z, vx, vy, vz, life, size);
    }
  }

  dispose() {
    this.smoke.dispose();
    this.grassDirt.dispose();
    this.gravelDirt.dispose();
    this.sparks.dispose();
  }
}
