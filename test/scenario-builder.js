/**
 * Scenario Builder - Fluent DSL for defining test scenarios
 */

export class ScenarioBuilder {
  constructor(name) {
    this.name = name;
    this.config = {
      name,
      description: '',
      track: 'monza',
      cars: [],
      duration: 10.0,
      maxTime: null,
      until: null,
      assertions: [],
      checkpoints: [],
      weather: 'clear',
      seed: 12345,
      deterministic: true,
    };
  }
  
  description(text) {
    this.config.description = text;
    return this;
  }
  
  track(trackId) {
    this.config.track = trackId;
    return this;
  }
  
  cars(carConfigs) {
    this.config.cars = carConfigs;
    return this;
  }
  
  duration(seconds) {
    this.config.duration = seconds;
    this.config.maxTime = seconds;
    return this;
  }
  
  until(conditionFn, description = 'condition') {
    this.config.until = { fn: conditionFn, description };
    return this;
  }
  
  assertions(assertionFns) {
    this.config.assertions = assertionFns;
    return this;
  }
  
  checkpoints(checkpointDefs) {
    this.config.checkpoints = checkpointDefs.map(cp => ({
      ...cp,
      evaluated: false,
    }));
    return this;
  }
  
  weather(weatherType) {
    this.config.weather = weatherType;
    return this;
  }
  
  seed(seedValue) {
    this.config.seed = seedValue;
    return this;
  }
  
  deterministic(enabled = true) {
    this.config.deterministic = enabled;
    return this;
  }
  
  build() {
    return { ...this.config };
  }
}

export function scenario(name) {
  return new ScenarioBuilder(name);
}

// Helper to create car configs
export function car(code, options = {}) {
  return {
    code,
    ...options,
  };
}

// Position helpers
export const pos = {
  waypoint: (index, lateralOffset = 0) => ({ waypoint: index, lateralOffset }),
  coords: (x, z, angle = 0) => ({ x, z, angle }),
  distance: (meters, lateralOffset = 0) => ({ distance: meters, lateralOffset }),
};
