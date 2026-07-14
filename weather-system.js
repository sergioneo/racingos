// Weather System for RacingOS
// Manages track wetness, drying line, temperature, and wind effects

export class WeatherSystem {
  constructor(trackPoints, weatherConfig, racingLine = null) {
    this.points = trackPoints;
    this.config = weatherConfig;
    this.racingLine = racingLine;
    this.n = trackPoints.length;
    
    // Initialize per-waypoint weather state
    this.waypoints = [];
    for (let i = 0; i < this.n; i++) {
      this.waypoints.push({
        wetness: weatherConfig.initialWetness || 0.0,      // 0.0 (dry) to 1.0 (flooded)
        dryingLine: 0.0,                                    // 0.0 (no dry line) to 1.0 (fully dry)
        waterDepth: 0.0,                                    // mm
        trackTemp: weatherConfig.trackTemp || 35,           // °C
        rubberLevel: 0.5                                    // 0.0 to 1.0
      });
    }
    
    // Current weather state
    this.time = 0;
    this.rainIntensity = weatherConfig.rainIntensity || 0;  // mm/hour
    this.ambientTemp = weatherConfig.ambientTemp || 25;     // °C
    this.windSpeed = weatherConfig.windSpeed || 0;          // m/s
    this.windDirection = weatherConfig.windDirection || 0;  // degrees
    this.windGust = 0;
    
    // Forecast for dynamic weather
    this.forecast = weatherConfig.forecast || null;
    this.dynamic = weatherConfig.dynamic || false;
    
    // Build cumulative distances for position lookup
    this.cumulativeDist = new Float64Array(this.n);
    for (let i = 1; i < this.n; i++) {
      const dx = this.points[i].x - this.points[i - 1].x;
      const dz = this.points[i].z - this.points[i - 1].z;
      this.cumulativeDist[i] = this.cumulativeDist[i - 1] + Math.sqrt(dx * dx + dz * dz);
    }
    this.totalLength = this.cumulativeDist[this.n - 1];
  }
  
  update(deltaTime, cars = []) {
    this.time += deltaTime;
    
    // Update dynamic weather from forecast
    if (this.dynamic && this.forecast) {
      this.updateFromForecast();
    }
    
    // Update wind gusts
    this.updateWind(deltaTime);
    
    // Update track conditions
    this.updateTrackWetness(deltaTime, cars);
    this.updateTemperatures(deltaTime);
  }
  
  updateFromForecast() {
    if (!this.forecast || this.forecast.length === 0) return;
    
    // Find current and next forecast points
    let current = this.forecast[0];
    let next = this.forecast[this.forecast.length - 1];
    
    for (let i = 0; i < this.forecast.length - 1; i++) {
      if (this.time >= this.forecast[i].time && this.time < this.forecast[i + 1].time) {
        current = this.forecast[i];
        next = this.forecast[i + 1];
        break;
      }
    }
    
    // Interpolate between forecast points
    const span = next.time - current.time;
    const t = span > 0 ? (this.time - current.time) / span : 1;
    
    this.rainIntensity = current.rain + (next.rain - current.rain) * t;
    this.ambientTemp = current.temp + (next.temp - current.temp) * t;
    
    // Target wetness based on rain and time
    const targetWetness = Math.min(1.0, current.wetness + (next.wetness - current.wetness) * t);
    
    // Gradually adjust all waypoints toward target
    for (let i = 0; i < this.n; i++) {
      const wp = this.waypoints[i];
      wp.wetness += (targetWetness - wp.wetness) * 0.01; // Slow transition
    }
  }
  
  updateWind(deltaTime) {
    // Simple gust simulation
    this.windGust = Math.sin(this.time * 0.5) * 0.3 + Math.sin(this.time * 1.3) * 0.2;
  }
  
  updateTrackWetness(deltaTime, cars) {
    const rainRate = this.rainIntensity * deltaTime / 3600; // mm per frame

    // A car's nearest waypoint is independent of the waypoint `i` being updated, so
    // resolve it ONCE per car per frame. The original computed it inside the n-waypoint
    // loop, making this O(n^2 * cars) (~32M ops/frame at 10-car Miami — was 71% of all
    // sim time). Hoisting is bit-identical: findNearestWaypoint returns the same integer
    // index whenever it is called. (-1 stands in for the old `if (!car.position) continue`.)
    const carWps = [];
    for (let c = 0; c < cars.length; c++) {
      const car = cars[c];
      carWps.push(car.position ? this.findNearestWaypoint(car.position.x, car.position.z) : -1);
    }
    const dryRate = 0.005 * deltaTime;

    for (let i = 0; i < this.n; i++) {
      const wp = this.waypoints[i];

      // Add rain
      if (rainRate > 0) {
        wp.wetness = Math.min(1.0, wp.wetness + rainRate * 0.1);
        wp.waterDepth += rainRate;
        wp.dryingLine *= 0.99; // Rain washes away dry line
      } else {
        // Evaporation (faster on hot track, slower when humid)
        const evapRate = 0.0001 * (wp.trackTemp - 15) * deltaTime;
        wp.wetness = Math.max(0, wp.wetness - evapRate);
        wp.waterDepth = Math.max(0, wp.waterDepth - evapRate * 10);
      }

      // Drain water (puddles drain slowly)
      wp.waterDepth *= 0.999;

      // Update drying line from car traffic (carWp precomputed above)
      for (let c = 0; c < cars.length; c++) {
        const carWp = carWps[c];
        if (carWp < 0) continue;

        const dist = Math.abs(carWp - i);
        const wrappedDist = Math.min(dist, this.n - dist);

        if (wrappedDist < 3) {
          // Car dries the racing line
          wp.wetness = Math.max(0, wp.wetness - dryRate);
          wp.dryingLine = Math.min(1.0, wp.dryingLine + dryRate * 2);
          wp.waterDepth *= 0.95;
        } else if (wrappedDist < 8) {
          // Off-line dries slower
          wp.wetness = Math.max(0, wp.wetness - dryRate * 0.1);
        }
      }

      // Drying line naturally decays when no cars
      if (cars.length === 0) {
        wp.dryingLine *= 0.999;
      }
    }
  }
  
  updateTemperatures(deltaTime) {
    for (let i = 0; i < this.n; i++) {
      const wp = this.waypoints[i];
      
      // Track temp moves toward ambient, affected by sun/cloud and wetness
      const sunEffect = this.rainIntensity > 0 ? 0 : 5; // Clouds reduce heating
      const targetTemp = this.ambientTemp + sunEffect - wp.wetness * 8;
      
      wp.trackTemp += (targetTemp - wp.trackTemp) * 0.001 * deltaTime;
    }
  }
  
  findNearestWaypoint(x, z) {
    let bestIdx = 0;
    let bestDist = Infinity;
    
    for (let i = 0; i < this.n; i++) {
      const dx = this.points[i].x - x;
      const dz = this.points[i].z - z;
      const dist = dx * dx + dz * dz;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    
    return bestIdx;
  }
  
  getSurfaceState(trackIndex, lateralOffset = 0) {
    // Get waypoint data
    const wp = this.waypoints[trackIndex];
    if (!wp) {
      return {
        wetness: 0,
        waterDepth: 0,
        dryingLine: 0,
        trackTemp: 35,
        rubberLevel: 0.5,
        gripMultiplier: 1.0
      };
    }
    
    // Calculate wetness based on lateral position
    // lateralOffset: 0 = racing line, positive = right, negative = left
    // Drying line is centered on racing line, width ~3m
    const lineWidth = 3.0;
    const distFromLine = Math.abs(lateralOffset);
    const onLineFactor = Math.max(0, 1 - distFromLine / lineWidth);
    
    // Wetness is lower on drying line
    const effectiveWetness = wp.wetness * (1 - wp.dryingLine * onLineFactor * 0.8);
    const effectiveWaterDepth = wp.waterDepth * (1 - wp.dryingLine * onLineFactor * 0.9);
    
    // Calculate grip multiplier from wetness
    const gripMultiplier = this.calculateGripMultiplier(effectiveWetness, effectiveWaterDepth);
    
    return {
      wetness: effectiveWetness,
      waterDepth: effectiveWaterDepth,
      dryingLine: wp.dryingLine * onLineFactor,
      trackTemp: wp.trackTemp,
      rubberLevel: wp.rubberLevel,
      gripMultiplier: gripMultiplier
    };
  }
  
  calculateGripMultiplier(wetness, waterDepth) {
    // Base grip from wetness (0.0 = full grip, 1.0 = minimal grip)
    if (wetness < 0.05) return 1.0;
    
    // Grip drops rapidly with wetness
    // 0.1 wetness = 0.85 grip, 0.3 = 0.65 grip, 0.6 = 0.45 grip, 1.0 = 0.25 grip
    const grip = 1.0 - (wetness * 0.75);
    
    return Math.max(0.2, grip);
  }
  
  getTireGripForCompound(compound, surfaceState, tireTemp) {
    const wetness = surfaceState.wetness;
    
    // Compound wet grip curves
    let compoundGrip;
    switch (compound) {
      case 'SOFT':
      case 'MEDIUM':
      case 'HARD':
        // Slicks: good when dry, terrible when wet
        if (wetness < 0.08) {
          compoundGrip = 1.0;
        } else if (wetness < 0.15) {
          compoundGrip = 0.7 - (wetness - 0.08) * 4;
        } else {
          compoundGrip = 0.42 - (wetness - 0.15) * 0.3;
        }
        break;
        
      case 'INTER':
        // Inters: optimal at 0.3-0.6 wetness
        if (wetness < 0.2) {
          compoundGrip = 0.6 + wetness * 1.5;
        } else if (wetness < 0.7) {
          compoundGrip = 0.9 - Math.abs(wetness - 0.45) * 0.8;
        } else {
          compoundGrip = 0.7 - (wetness - 0.7) * 0.5;
        }
        break;
        
      case 'WET':
        // Wets: best in heavy rain
        if (wetness < 0.4) {
          compoundGrip = 0.5 + wetness * 0.75;
        } else {
          compoundGrip = 0.8 + Math.min(0.15, (wetness - 0.4) * 0.25);
        }
        break;
        
      default:
        compoundGrip = 1.0;
    }
    
    return Math.max(0.2, Math.min(1.0, compoundGrip));
  }
  
  checkAquaplaning(speedKmh, waterDepth, compound) {
    if (waterDepth < 2.0) return 0;
    if (speedKmh < 160) return 0;
    
    // Compound sensitivity to aquaplaning
    const sensitivity = {
      'SOFT': 1.0,
      'MEDIUM': 1.0,
      'HARD': 1.0,
      'INTER': 0.4,
      'WET': 0.15
    }[compound] || 1.0;
    
    // Risk increases sharply with speed (squared)
    const speedFactor = Math.pow((speedKmh - 160) / 100, 2);
    const depthFactor = (waterDepth - 2) / 5;
    
    const risk = speedFactor * depthFactor * sensitivity;
    return Math.max(0, Math.min(1, risk));
  }
  
  getWindVector() {
    const gustEffect = 1 + this.windGust * 0.3;
    const speed = this.windSpeed * gustEffect;
    const rad = this.windDirection * Math.PI / 180;
    
    return {
      x: Math.cos(rad) * speed,
      z: Math.sin(rad) * speed
    };
  }
  
  // Get current weather for HUD display
  getCurrentConditions() {
    // Average wetness across track
    let totalWetness = 0;
    for (let i = 0; i < this.n; i++) {
      totalWetness += this.waypoints[i].wetness;
    }
    const avgWetness = totalWetness / this.n;
    
    let condition = 'Dry';
    if (avgWetness > 0.7) condition = 'Wet';
    else if (avgWetness > 0.3) condition = 'Damp';
    else if (avgWetness > 0.1) condition = 'Greasy';
    else if (this.rainIntensity > 0) condition = 'Rain';
    
    return {
      condition,
      wetness: avgWetness,
      rainIntensity: this.rainIntensity,
      trackTemp: this.waypoints[0].trackTemp,
      ambientTemp: this.ambientTemp,
      windSpeed: this.windSpeed,
      windDirection: this.windDirection
    };
  }
}
