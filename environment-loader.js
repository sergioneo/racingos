export class EnvironmentLoader {
  constructor() {
    this.biomesCache = null;
    this.trackBiomesCache = null;
  }

  async loadEnvironment(trackId) {
    const biomes = await this.loadBiomes();
    let trackEnv = null;

    try {
      const resp = await fetch(`./environments/${trackId}.env.json`);
      if (resp.ok) trackEnv = await resp.json();
    } catch (e) {
      // No per-track file — will use biome defaults
    }

    let biomeName;
    let overrides = {};
    let zones = [];

    if (trackEnv) {
      biomeName = trackEnv.biome;
      overrides = trackEnv.overrides || {};
      zones = trackEnv.zones || [];
    } else {
      const trackBiomes = await this.loadTrackBiomes();
      biomeName = trackBiomes[trackId] || 'parkland';
    }

    const biomeDefaults = biomes[biomeName] || biomes.parkland;
    const config = this.deepMerge(biomeDefaults, overrides);
    config.biomeName = biomeName;

    return { config, zones };
  }

  async loadBiomes() {
    if (this.biomesCache) return this.biomesCache;
    const resp = await fetch('./environments/biomes.json');
    const data = await resp.json();
    this.biomesCache = data.biomes;
    return this.biomesCache;
  }

  async loadTrackBiomes() {
    if (this.trackBiomesCache) return this.trackBiomesCache;
    const resp = await fetch('./environments/track-biomes.json');
    this.trackBiomesCache = await resp.json();
    return this.trackBiomesCache;
  }

  deepMerge(target, source) {
    const result = {};
    for (const key of Object.keys(target)) {
      if (
        source[key] !== undefined &&
        typeof target[key] === 'object' &&
        !Array.isArray(target[key]) &&
        target[key] !== null &&
        typeof source[key] === 'object' &&
        !Array.isArray(source[key]) &&
        source[key] !== null
      ) {
        result[key] = this.deepMerge(target[key], source[key]);
      } else if (source[key] !== undefined) {
        result[key] = source[key];
      } else {
        result[key] = target[key];
      }
    }
    for (const key of Object.keys(source)) {
      if (result[key] === undefined) {
        result[key] = source[key];
      }
    }
    return result;
  }
}
