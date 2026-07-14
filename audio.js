// Procedural Audio System for RacingOS
// Pure Web Audio API — no external dependencies

export class AudioManager {
  constructor(game) {
    this.game = game;
    this.ctx = null;
    this.initialized = false;
    // Load muted state from localStorage
    this.muted = localStorage.getItem('racingos_muted') === 'true';
    this.masterVolume = 0.7;
    this.masterGain = null;
    this.compressor = null;

    this.engine = null;
    this.ers = null;
    this.tires = null;
    this.wind = null;
    this.impactBuffers = null;
    this.impactGain = null;
    this.aiSounds = [];

    this._resumeHandler = () => this._init();
    document.addEventListener('keydown', this._resumeHandler, { once: true });
    document.addEventListener('click', this._resumeHandler, { once: true });
  }

  async _init() {
    document.removeEventListener('keydown', this._resumeHandler);
    document.removeEventListener('click', this._resumeHandler);

    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') await this.ctx.resume();
    } catch (e) {
      console.warn('Web Audio not available');
      return;
    }

    this.noiseBuffer = this._createNoiseBuffer(2);

    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -12;
    this.compressor.ratio.value = 4;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.1;

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.masterVolume;
    this.compressor.connect(this.masterGain);
    this.masterGain.connect(this.ctx.destination);

    this.engine = new PlayerEngineSound(this);
    this.ers = new ERSWhineSound(this);
    this.wind = new WindSound(this);
    this.tires = new TireSound(this);
    this._buildImpactBuffers();

    this.impactGain = this.ctx.createGain();
    this.impactGain.gain.value = 0.8;
    this.impactGain.connect(this.compressor);

    this.initialized = true;
  }

  _createNoiseBuffer(seconds) {
    const length = Math.floor(this.ctx.sampleRate * seconds);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  _buildImpactBuffers() {
    this.impactBuffers = [];
    for (const intensity of [0.25, 0.5, 0.75, 1.0]) {
      const duration = 0.1 + intensity * 0.25;
      const sr = this.ctx.sampleRate;
      const len = Math.floor(sr * duration);
      const buf = this.ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const envelope = Math.exp(-t * (10 + (1 - intensity) * 15));
        const noise = Math.random() * 2 - 1;
        const thump = Math.sin(t * Math.PI * 2 * (50 + intensity * 40)) * Math.exp(-t * 18);
        data[i] = (noise * 0.5 + thump * 0.5) * envelope * intensity;
      }
      this.impactBuffers.push(buf);
    }
  }

  update(dt, state) {
    if (!this.initialized) return;
    const { car } = state;
    if (!car) return;

    this.engine.update(car);
    this.ers.update(car);
    this.wind.update(car);
    this.tires.update(car, state.tireSurfaces);

    // AI car spatial audio
    this._updateAICars(state);
  }

  _updateAICars(state) {
    if (!state.aiCars || !state.cameraPosition) return;

    const camPos = state.cameraPosition;
    const listener = this.ctx.listener;
    const now = this.ctx.currentTime;

    if (listener.positionX) {
      listener.positionX.setValueAtTime(camPos.x, now);
      listener.positionY.setValueAtTime(camPos.y, now);
      listener.positionZ.setValueAtTime(camPos.z, now);
    }

    if (state.cameraQuaternion && listener.forwardX) {
      const fwd = { x: 0, y: 0, z: -1 };
      const q = state.cameraQuaternion;
      const ix = q.w * fwd.x + q.y * fwd.z - q.z * fwd.y;
      const iy = q.w * fwd.y + q.z * fwd.x - q.x * fwd.z;
      const iz = q.w * fwd.z + q.x * fwd.y - q.y * fwd.x;
      const iw = -q.x * fwd.x - q.y * fwd.y - q.z * fwd.z;
      const fx = ix * q.w + iw * -q.x + iy * -q.z - iz * -q.y;
      const fy = iy * q.w + iw * -q.y + iz * -q.x - ix * -q.z;
      const fz = iz * q.w + iw * -q.z + ix * -q.y - iy * -q.x;
      listener.forwardX.setValueAtTime(fx, now);
      listener.forwardY.setValueAtTime(fy, now);
      listener.forwardZ.setValueAtTime(fz, now);
      listener.upX.setValueAtTime(0, now);
      listener.upY.setValueAtTime(1, now);
      listener.upZ.setValueAtTime(0, now);
    }

    // Find 5 closest AI cars
    const sorted = state.aiCars
      .map(ai => {
        const dx = ai.physics.position.x - camPos.x;
        const dz = ai.physics.position.z - camPos.z;
        return { ai, distSq: dx * dx + dz * dz };
      })
      .sort((a, b) => a.distSq - b.distSq)
      .slice(0, 5);

    // Ensure we have enough AI sound slots
    while (this.aiSounds.length < sorted.length) {
      this.aiSounds.push(new AICarSound(this));
    }

    for (let i = 0; i < this.aiSounds.length; i++) {
      if (i < sorted.length) {
        this.aiSounds[i].update(sorted[i].ai.physics, sorted[i].distSq);
      } else {
        this.aiSounds[i].silence();
      }
    }
  }

  triggerImpact(impactSpeedKmh) {
    if (!this.initialized) return;
    const intensity = Math.min(1, impactSpeedKmh / 100);
    const idx = Math.min(3, Math.floor(intensity * 4));
    const source = this.ctx.createBufferSource();
    source.buffer = this.impactBuffers[idx];
    source.connect(this.impactGain);
    source.start();
  }

  toggleMute() {
    this.muted = !this.muted;
    // Save muted state to localStorage
    localStorage.setItem('racingos_muted', this.muted.toString());
    this._applyVolume();
  }

  adjustVolume(delta) {
    this.masterVolume = Math.max(0, Math.min(1, this.masterVolume + delta));
    this._applyVolume();
  }

  _applyVolume() {
    if (!this.masterGain) return;
    this.masterGain.gain.linearRampToValueAtTime(
      this.muted ? 0 : this.masterVolume,
      this.ctx.currentTime + 0.05
    );
  }

  dispose() {
    if (this.engine) this.engine.dispose();
    if (this.ers) this.ers.dispose();
    if (this.wind) this.wind.dispose();
    if (this.tires) this.tires.dispose();
    this.aiSounds.forEach(s => s.dispose());
    if (this.ctx) {
      this.ctx.close();
      this.ctx = null;
    }
    this.initialized = false;
    document.removeEventListener('keydown', this._resumeHandler);
    document.removeEventListener('click', this._resumeHandler);
  }
}

// ==================== Player Engine Sound ====================

function createDistortionCurve(amount) {
  const samples = 256;
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = (Math.PI + amount) * x / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

class PlayerEngineSound {
  constructor(mgr) {
    this.ctx = mgr.ctx;
    this.lastGear = 0;
    this.oscs = [];

    this.mixGain = this.ctx.createGain();
    this.mixGain.gain.value = 0.3;

    // Waveshaper adds natural harmonic saturation — turns sine waves into
    // something richer without the harsh digital buzz of raw sawtooth
    this.shaper = this.ctx.createWaveShaper();
    this.shaper.curve = createDistortionCurve(8);
    this.shaper.oversample = '2x';

    // Post-shaper lowpass removes the harshest aliasing artifacts
    this.postFilter = this.ctx.createBiquadFilter();
    this.postFilter.type = 'lowpass';
    this.postFilter.frequency.value = 5000;
    this.postFilter.Q.value = 0.7;

    // Resonant formant filter that sweeps with RPM — gives the engine "voice"
    this.formant = this.ctx.createBiquadFilter();
    this.formant.type = 'peaking';
    this.formant.frequency.value = 800;
    this.formant.Q.value = 2;
    this.formant.gain.value = 8;

    this.shaper.connect(this.postFilter);
    this.postFilter.connect(this.formant);
    this.formant.connect(this.mixGain);
    this.mixGain.connect(mgr.compressor);

    // Tonal oscillators — sine waves saturated through the waveshaper
    const make = (freqMult) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 200 * freqMult;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(this.shaper);
      osc.start();
      this.oscs.push(osc);
      return { osc, gain };
    };

    this.fund = make(1);     // Fundamental (V6 firing freq)
    this.h2 = make(2);       // 2nd harmonic
    this.h3 = make(3);       // 3rd harmonic
    this.h6 = make(6);       // 6th (metallic ring)
    this.sub = make(0.5);    // Sub-bass rumble

    // Turbo whistle — filtered sine, doesn't go through distortion
    this.turboOsc = this.ctx.createOscillator();
    this.turboOsc.type = 'sine';
    this.turboOsc.frequency.value = 3000;
    this.turboFilter = this.ctx.createBiquadFilter();
    this.turboFilter.type = 'bandpass';
    this.turboFilter.frequency.value = 3000;
    this.turboFilter.Q.value = 8;
    this.turboGain = this.ctx.createGain();
    this.turboGain.gain.value = 0;
    this.turboOsc.connect(this.turboFilter);
    this.turboFilter.connect(this.turboGain);
    this.turboGain.connect(this.mixGain);
    this.turboOsc.start();
    this.oscs.push(this.turboOsc);

    // Exhaust noise — the dominant character of a real engine
    // Multiple noise layers through different filters create the "roar"
    this.exhaustNoise = this.ctx.createBufferSource();
    this.exhaustNoise.buffer = mgr.noiseBuffer;
    this.exhaustNoise.loop = true;
    this.exhaustBP = this.ctx.createBiquadFilter();
    this.exhaustBP.type = 'bandpass';
    this.exhaustBP.frequency.value = 600;
    this.exhaustBP.Q.value = 1.2;
    this.exhaustGain = this.ctx.createGain();
    this.exhaustGain.gain.value = 0;
    this.exhaustNoise.connect(this.exhaustBP);
    this.exhaustBP.connect(this.exhaustGain);
    this.exhaustGain.connect(this.shaper);
    this.exhaustNoise.start();

    // Intake roar — higher frequency noise, throttle-dependent
    this.intakeNoise = this.ctx.createBufferSource();
    this.intakeNoise.buffer = mgr.noiseBuffer;
    this.intakeNoise.loop = true;
    this.intakeBP = this.ctx.createBiquadFilter();
    this.intakeBP.type = 'bandpass';
    this.intakeBP.frequency.value = 2000;
    this.intakeBP.Q.value = 0.8;
    this.intakeGain = this.ctx.createGain();
    this.intakeGain.gain.value = 0;
    this.intakeNoise.connect(this.intakeBP);
    this.intakeBP.connect(this.intakeGain);
    this.intakeGain.connect(this.mixGain);
    this.intakeNoise.start();

    // Low rumble noise — always present, gives body
    this.rumbleNoise = this.ctx.createBufferSource();
    this.rumbleNoise.buffer = mgr.noiseBuffer;
    this.rumbleNoise.loop = true;
    this.rumbleLP = this.ctx.createBiquadFilter();
    this.rumbleLP.type = 'lowpass';
    this.rumbleLP.frequency.value = 200;
    this.rumbleLP.Q.value = 1;
    this.rumbleGain = this.ctx.createGain();
    this.rumbleGain.gain.value = 0;
    this.rumbleNoise.connect(this.rumbleLP);
    this.rumbleLP.connect(this.rumbleGain);
    this.rumbleGain.connect(this.mixGain);
    this.rumbleNoise.start();
  }

  update(car) {
    const now = this.ctx.currentTime;
    const rt = now + 0.03;

    const rpm = car.rpm || 4000;
    const throttle = car.lastThrottle || 0;
    const fund = (rpm / 60) * 3;
    const load = throttle * 0.6 + 0.4;
    const rpmNorm = Math.max(0, (rpm - 4000) / 11000);

    // Tonal frequencies
    this.fund.osc.frequency.linearRampToValueAtTime(fund, rt);
    this.h2.osc.frequency.linearRampToValueAtTime(fund * 2, rt);
    this.h3.osc.frequency.linearRampToValueAtTime(fund * 3, rt);
    this.h6.osc.frequency.linearRampToValueAtTime(fund * 6, rt);
    this.sub.osc.frequency.linearRampToValueAtTime(Math.max(40, fund * 0.5), rt);

    // Tonal gains — moderate, the distortion creates the harmonics
    this.fund.gain.gain.linearRampToValueAtTime(0.25 * load, rt);
    this.h2.gain.gain.linearRampToValueAtTime((0.06 + throttle * 0.12) * load, rt);
    this.h3.gain.gain.linearRampToValueAtTime(throttle * 0.08 * load, rt);
    this.h6.gain.gain.linearRampToValueAtTime(throttle * 0.04 * load, rt);
    this.sub.gain.gain.linearRampToValueAtTime(0.12 * load, rt);

    // Post-shaper filter opens up with RPM — brighter at high RPM
    this.postFilter.frequency.linearRampToValueAtTime(2500 + rpmNorm * 5000, rt);

    // Formant sweeps with RPM — gives the engine its "voice"
    this.formant.frequency.linearRampToValueAtTime(500 + rpmNorm * 1500, rt);
    this.formant.gain.linearRampToValueAtTime(4 + throttle * 6, rt);

    // Turbo whistle
    const turboFreq = 2500 + rpmNorm * 4500;
    this.turboOsc.frequency.linearRampToValueAtTime(turboFreq, rt);
    this.turboFilter.frequency.linearRampToValueAtTime(turboFreq, rt);
    this.turboGain.gain.linearRampToValueAtTime(throttle * rpmNorm * 0.03, rt);

    // Exhaust noise — the core of the engine sound
    this.exhaustBP.frequency.linearRampToValueAtTime(300 + rpm * 0.15, rt);
    this.exhaustGain.gain.linearRampToValueAtTime((0.15 + throttle * 0.25) * load, rt);

    // Intake roar — only on throttle
    this.intakeBP.frequency.linearRampToValueAtTime(1200 + rpm * 0.25, rt);
    this.intakeGain.gain.linearRampToValueAtTime(throttle * 0.12 * load, rt);

    // Low rumble — always present
    this.rumbleLP.frequency.linearRampToValueAtTime(100 + rpmNorm * 150, rt);
    this.rumbleGain.gain.linearRampToValueAtTime(0.08 * load, rt);

    // Engine volume
    this.mixGain.gain.linearRampToValueAtTime(0.3 + rpmNorm * 0.7, rt);

    // Gear shift blip
    if (car.gear !== this.lastGear && car.gear > 0 && this.lastGear > 0) {
      const cur = this.mixGain.gain.value;
      this.mixGain.gain.setValueAtTime(cur, now);
      this.mixGain.gain.linearRampToValueAtTime(cur * 0.5, now + 0.012);
      this.mixGain.gain.linearRampToValueAtTime(cur, now + 0.07);
    }
    this.lastGear = car.gear;
  }

  dispose() {
    this.oscs.forEach(o => { o.stop(); o.disconnect(); });
    [this.fund, this.h2, this.h3, this.h6, this.sub].forEach(h => h.gain.disconnect());
    this.turboFilter.disconnect();
    this.turboGain.disconnect();
    this.exhaustNoise.stop(); this.exhaustNoise.disconnect();
    this.exhaustBP.disconnect(); this.exhaustGain.disconnect();
    this.intakeNoise.stop(); this.intakeNoise.disconnect();
    this.intakeBP.disconnect(); this.intakeGain.disconnect();
    this.rumbleNoise.stop(); this.rumbleNoise.disconnect();
    this.rumbleLP.disconnect(); this.rumbleGain.disconnect();
    this.shaper.disconnect(); this.postFilter.disconnect();
    this.formant.disconnect(); this.mixGain.disconnect();
  }
}

// ==================== ERS Whine ====================

class ERSWhineSound {
  constructor(mgr) {
    this.ctx = mgr.ctx;

    this.gain = this.ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(mgr.compressor);

    this.osc1 = this.ctx.createOscillator();
    this.osc1.type = 'sine';
    this.osc1.frequency.value = 3000;
    this.osc1.connect(this.gain);
    this.osc1.start();

    this.osc2 = this.ctx.createOscillator();
    this.osc2.type = 'sine';
    this.osc2.frequency.value = 3007;
    this.osc2.connect(this.gain);
    this.osc2.start();
  }

  update(car) {
    const deploy = car.ersDeployKW || 0;
    const norm = deploy / 350;
    const rt = this.ctx.currentTime + 0.03;

    this.osc1.frequency.linearRampToValueAtTime(3000 + norm * 5000, rt);
    this.osc2.frequency.linearRampToValueAtTime(3007 + norm * 5000, rt);
    this.gain.gain.linearRampToValueAtTime(norm * 0.04, rt);
  }

  dispose() {
    this.osc1.stop(); this.osc1.disconnect();
    this.osc2.stop(); this.osc2.disconnect();
    this.gain.disconnect();
  }
}

// ==================== Wind / Aero Noise ====================

class WindSound {
  constructor(mgr) {
    this.ctx = mgr.ctx;

    this.source = this.ctx.createBufferSource();
    this.source.buffer = mgr.noiseBuffer;
    this.source.loop = true;

    this.filter = this.ctx.createBiquadFilter();
    this.filter.type = 'bandpass';
    this.filter.frequency.value = 300;
    this.filter.Q.value = 0.6;

    this.gain = this.ctx.createGain();
    this.gain.gain.value = 0;

    this.source.connect(this.filter);
    this.filter.connect(this.gain);
    this.gain.connect(mgr.compressor);
    this.source.start();
  }

  update(car) {
    const speed = car.getSpeed ? car.getSpeed() : 0;
    const rt = this.ctx.currentTime + 0.03;
    const windGain = Math.min(0.2, (speed / 90) * (speed / 90) * 0.2);
    const windFreq = 300 + speed * 3;

    this.filter.frequency.linearRampToValueAtTime(windFreq, rt);
    this.gain.gain.linearRampToValueAtTime(windGain, rt);
  }

  dispose() {
    this.source.stop(); this.source.disconnect();
    this.filter.disconnect();
    this.gain.disconnect();
  }
}

// ==================== Tire Sounds ====================

class TireSound {
  constructor(mgr) {
    this.ctx = mgr.ctx;

    // Squeal oscillator
    this.squealOsc = this.ctx.createOscillator();
    this.squealOsc.type = 'sawtooth';
    this.squealOsc.frequency.value = 600;
    this.squealFilter = this.ctx.createBiquadFilter();
    this.squealFilter.type = 'bandpass';
    this.squealFilter.frequency.value = 600;
    this.squealFilter.Q.value = 5;
    this.squealGain = this.ctx.createGain();
    this.squealGain.gain.value = 0;
    this.squealOsc.connect(this.squealFilter);
    this.squealFilter.connect(this.squealGain);
    this.squealGain.connect(mgr.compressor);
    this.squealOsc.start();

    // Surface noise
    this.surfaceSource = this.ctx.createBufferSource();
    this.surfaceSource.buffer = mgr.noiseBuffer;
    this.surfaceSource.loop = true;
    this.surfaceFilter = this.ctx.createBiquadFilter();
    this.surfaceFilter.type = 'lowpass';
    this.surfaceFilter.frequency.value = 200;
    this.surfaceGain = this.ctx.createGain();
    this.surfaceGain.gain.value = 0;
    this.surfaceSource.connect(this.surfaceFilter);
    this.surfaceFilter.connect(this.surfaceGain);
    this.surfaceGain.connect(mgr.compressor);
    this.surfaceSource.start();

    // Rolling noise
    this.rollSource = this.ctx.createBufferSource();
    this.rollSource.buffer = mgr.noiseBuffer;
    this.rollSource.loop = true;
    this.rollFilter = this.ctx.createBiquadFilter();
    this.rollFilter.type = 'lowpass';
    this.rollFilter.frequency.value = 300;
    this.rollGain = this.ctx.createGain();
    this.rollGain.gain.value = 0;
    this.rollSource.connect(this.rollFilter);
    this.rollFilter.connect(this.rollGain);
    this.rollGain.connect(mgr.compressor);
    this.rollSource.start();
  }

  update(car, tireSurfaces) {
    const rt = this.ctx.currentTime + 0.03;
    const speed = car.getSpeed ? car.getSpeed() : 0;

    // Squeal
    const slipIntensity = Math.min(1, Math.abs(car.angularVelocity || 0) * speed / 30);
    const isSlipping = car.isLockingUp || car.isWheelspinning || slipIntensity > 0.3;
    let squealVol = 0;
    let squealFreq = 600;
    if (isSlipping && speed > 5) {
      squealVol = Math.min(0.2, slipIntensity * 0.2);
      squealFreq = 400 + speed * 2;
      if (car.isLockingUp) { squealVol = 0.25; squealFreq = 700; }
      if (car.isWheelspinning) { squealVol = 0.15; squealFreq = 500; }
    }
    this.squealOsc.frequency.linearRampToValueAtTime(squealFreq, rt);
    this.squealFilter.frequency.linearRampToValueAtTime(squealFreq, rt);
    this.squealGain.gain.linearRampToValueAtTime(squealVol, rt);

    // Surface noise
    const surface = tireSurfaces?.[0] || 'asphalt';
    let surfVol = 0;
    if (surface === 'flat_kerb') {
      this.surfaceFilter.type = 'lowpass';
      this.surfaceFilter.frequency.linearRampToValueAtTime(160, rt);
      surfVol = Math.min(0.15, speed * 0.002);
    } else if (surface === 'sawtooth_kerb' || surface === 'kerb') {
      this.surfaceFilter.type = 'lowpass';
      this.surfaceFilter.frequency.linearRampToValueAtTime(200, rt);
      surfVol = Math.min(0.30, speed * 0.004);
    } else if (surface === 'sausage_kerb') {
      this.surfaceFilter.type = 'lowpass';
      this.surfaceFilter.frequency.linearRampToValueAtTime(260, rt);
      surfVol = Math.min(0.45, speed * 0.006);
    } else if (surface === 'gravel') {
      this.surfaceFilter.type = 'highpass';
      this.surfaceFilter.frequency.linearRampToValueAtTime(1000, rt);
      surfVol = Math.min(0.35, speed * 0.005);
    } else if (surface === 'grass' || surface === 'turf') {
      this.surfaceFilter.type = 'bandpass';
      this.surfaceFilter.frequency.linearRampToValueAtTime(400, rt);
      surfVol = Math.min(0.15, speed * 0.003);
    }
    this.surfaceGain.gain.linearRampToValueAtTime(surfVol, rt);

    // Rolling noise
    this.rollGain.gain.linearRampToValueAtTime(Math.min(0.04, speed * 0.0008), rt);
  }

  dispose() {
    this.squealOsc.stop(); this.squealOsc.disconnect();
    this.squealFilter.disconnect();
    this.squealGain.disconnect();
    this.surfaceSource.stop(); this.surfaceSource.disconnect();
    this.surfaceFilter.disconnect();
    this.surfaceGain.disconnect();
    this.rollSource.stop(); this.rollSource.disconnect();
    this.rollFilter.disconnect();
    this.rollGain.disconnect();
  }
}

// ==================== AI Car Drones ====================

class AICarSound {
  constructor(mgr) {
    this.ctx = mgr.ctx;
    this.active = false;

    this.osc = this.ctx.createOscillator();
    this.osc.type = 'sawtooth';
    this.osc.frequency.value = 200;

    this.filter = this.ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 2000;
    this.filter.Q.value = 1;

    this.gain = this.ctx.createGain();
    this.gain.gain.value = 0;

    this.panner = this.ctx.createPanner();
    this.panner.panningModel = 'HRTF';
    this.panner.distanceModel = 'inverse';
    this.panner.refDistance = 15;
    this.panner.maxDistance = 200;
    this.panner.rolloffFactor = 1.5;

    this.osc.connect(this.filter);
    this.filter.connect(this.gain);
    this.gain.connect(this.panner);
    this.panner.connect(mgr.compressor);
    this.osc.start();
  }

  update(physics, distSq) {
    const now = this.ctx.currentTime;
    const rt = now + 0.03;
    const rpm = physics.rpm || 4000;
    const throttle = physics.lastThrottle || 0;
    const fund = (rpm / 60) * 3;

    this.osc.frequency.linearRampToValueAtTime(fund, rt);
    this.filter.frequency.linearRampToValueAtTime(1200 + throttle * 1500, rt);

    const dist = Math.sqrt(distSq);
    const vol = dist < 200 ? Math.max(0, 0.15 * (1 - dist / 200)) : 0;
    this.gain.gain.linearRampToValueAtTime(vol, rt);

    this.panner.positionX.setValueAtTime(physics.position.x, now);
    this.panner.positionY.setValueAtTime(0, now);
    this.panner.positionZ.setValueAtTime(physics.position.z, now);
  }

  silence() {
    this.gain.gain.linearRampToValueAtTime(0, this.ctx.currentTime + 0.05);
  }

  dispose() {
    this.osc.stop(); this.osc.disconnect();
    this.filter.disconnect();
    this.gain.disconnect();
    this.panner.disconnect();
  }
}
