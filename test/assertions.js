/**
 * Assertion helpers for AI behavior testing
 */

// Overtaking assertions

export function overtakeAttempted(cars, driverCode) {
  const car = cars.find(c => c.driverCode === driverCode);
  if (!car) return false;
  return car.ai.overtakeState !== 'following' || car.ai.overtakeTarget !== null;
}

export function overtakeComplete(cars, overtakerCode, defenderCode) {
  const overtaker = cars.find(c => c.driverCode === overtakerCode);
  const defender = cars.find(c => c.driverCode === defenderCode);
  if (!overtaker || !defender) return false;
  
  // Overtaker should be ahead (higher lap count or further along)
  if (overtaker.lapCount > defender.lapCount) return true;
  if (overtaker.lapCount < defender.lapCount) return false;
  
  // Same lap - check progress
  return overtaker.lastProgressAlong > defender.lastProgressAlong;
}

export function defensiveMove(cars, defenderCode, minOffset = 1.5) {
  const car = cars.find(c => c.driverCode === defenderCode);
  if (!car) return false;
  
  // Check if car has moved laterally to defend
  const offset = Math.abs(car.ai.lateralOffset);
  const targetOffset = Math.abs(car.ai.targetLateralOffset);
  
  return offset >= minOffset || targetOffset >= minOffset;
}

export function overtakeState(cars, driverCode, expectedState) {
  const car = cars.find(c => c.driverCode === driverCode);
  if (!car) return false;
  return car.ai.overtakeState === expectedState;
}

// Position and speed assertions

export function onRacingLine(cars, driverCode, maxDeviation = 3.0) {
  const car = cars.find(c => c.driverCode === driverCode);
  if (!car) return false;
  
  // Get current waypoint position
  const wp = car.ai.racingLine.waypoints[car.ai.currentWaypoint];
  if (!wp) return false;
  
  const dx = car.physics.position.x - wp.x;
  const dz = car.physics.position.z - wp.z;
  const deviation = Math.sqrt(dx * dx + dz * dz);
  
  return deviation <= maxDeviation;
}

export function speedInRange(cars, driverCode, minKmh, maxKmh) {
  const car = cars.find(c => c.driverCode === driverCode);
  if (!car) return false;
  
  const speed = car.physics.getSpeedKmh();
  return speed >= minKmh && speed <= maxKmh;
}

export function onTrack(cars, driverCode) {
  const car = cars.find(c => c.driverCode === driverCode);
  if (!car) return false;
  
  // If car has surface detector info, use it
  // Otherwise assume on track if not in recovery mode
  return !car.ai.recoveryMode;
}

export function lateralOffset(cars, driverCode, expectedRange) {
  const car = cars.find(c => c.driverCode === driverCode);
  if (!car) return false;
  
  const offset = car.ai.lateralOffset;
  if (Array.isArray(expectedRange)) {
    return offset >= expectedRange[0] && offset <= expectedRange[1];
  }
  return Math.abs(offset - expectedRange) < 0.5;
}

// Collision assertions

export function noCollisions(events, driverCode) {
  const collisions = events.filter(e => 
    e.type === 'car_collision' && 
    (e.driver1 === driverCode || e.driver2 === driverCode)
  );
  return collisions.length === 0;
}

export function wallHitsBelow(results, driverCode, maxHits) {
  const result = results.find(r => r.driver === driverCode);
  if (!result) return false;
  return (result.wallHits || 0) <= maxHits;
}

export function carCollisionsBelow(results, driverCode, maxCollisions) {
  const result = results.find(r => r.driver === driverCode);
  if (!result) return false;
  return (result.carCollisions || 0) <= maxCollisions;
}

// Race position assertions

export function position(cars, positions, driverCode, expectedPos) {
  const entry = positions.find(p => p.driverCode === driverCode);
  if (!entry) return false;
  const actualPos = positions.indexOf(entry) + 1;
  return actualPos === expectedPos;
}

export function aheadOf(cars, positions, driverCode, otherDriverCode) {
  const driverEntry = positions.find(p => p.driverCode === driverCode);
  const otherEntry = positions.find(p => p.driverCode === otherDriverCode);
  if (!driverEntry || !otherEntry) return false;
  
  const driverPos = positions.indexOf(driverEntry);
  const otherPos = positions.indexOf(otherEntry);
  
  return driverPos < otherPos; // Lower index = ahead
}

// Physics assertions

export function driverTelemetry(telemetry, driverCode) {
  return (telemetry || []).flatMap(frame =>
    (frame.cars || [])
      .filter(car => car.driver === driverCode)
      .map(car => ({ ...car, time: frame.time }))
  );
}

function interpolateSample(a, b, speedKmh) {
  const speedDelta = b.speed - a.speed;
  const fraction = Math.abs(speedDelta) < 1e-9
    ? 0
    : (speedKmh - a.speed) / speedDelta;

  return {
    time: a.time + fraction * (b.time - a.time),
    speed: speedKmh,
    x: a.x + fraction * (b.x - a.x),
    z: a.z + fraction * (b.z - a.z),
  };
}

function crossesSpeed(a, b, speedKmh, direction) {
  if (direction === 'down') return a.speed >= speedKmh && b.speed <= speedKmh;
  if (direction === 'up') return a.speed <= speedKmh && b.speed >= speedKmh;
  return (a.speed <= speedKmh && b.speed >= speedKmh) ||
    (a.speed >= speedKmh && b.speed <= speedKmh);
}

export function speedCrossing(rows, speedKmh, direction = 'any', startIndex = 0) {
  for (let i = Math.max(0, startIndex); i < rows.length - 1; i++) {
    if (crossesSpeed(rows[i], rows[i + 1], speedKmh, direction)) {
      return {
        index: i,
        sample: interpolateSample(rows[i], rows[i + 1], speedKmh),
      };
    }
  }
  return null;
}

export function speedIntervalMetrics(telemetry, driverCode, fromSpeed, toSpeed, options = {}) {
  const rows = driverTelemetry(telemetry, driverCode);
  if (rows.length < 2) return null;

  const direction = options.direction || (toSpeed < fromSpeed ? 'down' : 'up');
  let start = speedCrossing(rows, fromSpeed, direction === 'down' ? 'down' : 'up');

  if (!start && direction === 'down' && rows[0].speed >= fromSpeed) {
    start = { index: 0, sample: { ...rows[0] } };
  } else if (!start && direction === 'up' && rows[0].speed <= fromSpeed) {
    start = { index: 0, sample: { ...rows[0], speed: fromSpeed } };
  }

  if (!start) return null;

  const end = speedCrossing(rows, toSpeed, direction, start.index);
  if (!end) return null;

  let distance = 0;
  let previous = start.sample;
  for (let i = start.index + 1; i <= end.index; i++) {
    const row = rows[i];
    distance += Math.hypot(row.x - previous.x, row.z - previous.z);
    previous = row;
  }
  distance += Math.hypot(end.sample.x - previous.x, end.sample.z - previous.z);

  const deltaSeconds = end.sample.time - start.sample.time;
  const deltaMs = Math.abs((toSpeed - fromSpeed) / 3.6);
  const averageG = deltaSeconds > 0 ? deltaMs / deltaSeconds / 9.80665 : 0;

  return {
    driver: driverCode,
    fromSpeed,
    toSpeed,
    direction,
    time: deltaSeconds,
    distance,
    averageG,
    start: start.sample,
    end: end.sample,
    rows: rows.slice(start.index, end.index + 2),
  };
}

export function maxLongitudinalG(telemetry, driverCode, options = {}) {
  const rows = driverTelemetry(telemetry, driverCode);
  if (rows.length < 2) return 0;

  const windowSeconds = options.windowSeconds || 0.3;
  const mode = options.mode || 'absolute';
  let peak = 0;

  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const dt = rows[j].time - rows[i].time;
      if (dt < windowSeconds) continue;
      if (dt > windowSeconds * 1.75) break;

      const dv = (rows[j].speed - rows[i].speed) / 3.6;
      const g = dv / dt / 9.80665;
      if (mode === 'deceleration') peak = Math.max(peak, -g);
      else if (mode === 'acceleration') peak = Math.max(peak, g);
      else peak = Math.max(peak, Math.abs(g));
      break;
    }
  }

  return peak;
}

export function longitudinalGOverWindow(telemetry, driverCode, startTime, endTime) {
  const start = sampleAtTime(telemetry, driverCode, startTime);
  const end = sampleAtTime(telemetry, driverCode, endTime);
  if (!start || !end || end.time <= start.time) return NaN;
  return ((end.speed - start.speed) / 3.6) / (end.time - start.time) / 9.80665;
}

export function fieldDeltaOverWindow(telemetry, driverCode, field, startTime, endTime) {
  const start = sampleAtTime(telemetry, driverCode, startTime);
  const end = sampleAtTime(telemetry, driverCode, endTime);
  if (!start || !end || !Number.isFinite(start[field]) || !Number.isFinite(end[field])) return NaN;
  return end[field] - start[field];
}

export function maxAbsField(telemetry, driverCode, field, options = {}) {
  const rows = driverTelemetry(telemetry, driverCode)
    .filter(row => (options.afterSeconds === undefined || row.time >= options.afterSeconds) &&
      Number.isFinite(row[field]));
  return rows.length ? Math.max(...rows.map(row => Math.abs(row[field]))) : 0;
}

export function metricInRange(label, actual, min, max, precision = 2) {
  if (!Number.isFinite(actual)) {
    console.log(`\n  ${label}: unavailable`);
    return false;
  }
  console.log(`\n  ${label}: ${actual.toFixed(precision)} (expected ${min}-${max})`);
  return actual >= min && actual <= max;
}

export function maxSpeed(telemetry, driverCode) {
  const rows = driverTelemetry(telemetry, driverCode);
  return rows.length ? Math.max(...rows.map(row => row.speed)) : 0;
}

export function minSpeedAfter(telemetry, driverCode, afterSeconds) {
  const rows = driverTelemetry(telemetry, driverCode).filter(row => row.time >= afterSeconds);
  return rows.length ? Math.min(...rows.map(row => row.speed)) : 0;
}

export function sampleAtTime(telemetry, driverCode, targetTime) {
  const rows = driverTelemetry(telemetry, driverCode);
  if (!rows.length) return null;
  return rows.reduce((best, row) =>
    Math.abs(row.time - targetTime) < Math.abs(best.time - targetTime) ? row : best
  );
}

export function speedDropBetween(telemetry, driverCode, startTime, endTime) {
  const start = sampleAtTime(telemetry, driverCode, startTime);
  const end = sampleAtTime(telemetry, driverCode, endTime);
  if (!start || !end) return NaN;
  return start.speed - end.speed;
}

export function valueRange(telemetry, driverCode, field) {
  const values = driverTelemetry(telemetry, driverCode)
    .map(row => row[field])
    .filter(value => Number.isFinite(value));
  if (!values.length) return null;
  return {
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

export function driverStateHistory(aiStateHistory, driverCode) {
  return (aiStateHistory || []).flatMap(frame =>
    (frame.cars || [])
      .filter(car => car.driverCode === driverCode)
      .map(car => ({ ...car, time: frame.time }))
  );
}

export function headingChangeDegrees(aiStateHistory, driverCode) {
  const rows = driverStateHistory(aiStateHistory, driverCode)
    .filter(row => Number.isFinite(row.angle));
  if (rows.length < 2) return 0;

  let previous = rows[0].angle;
  let unwrapped = previous;
  const angles = [unwrapped];
  for (let i = 1; i < rows.length; i++) {
    let angle = rows[i].angle;
    let delta = angle - previous;
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    unwrapped += delta;
    angles.push(unwrapped);
    previous = angle;
  }

  return (angles[angles.length - 1] - angles[0]) * 180 / Math.PI;
}

export function maxLateralG(telemetry, driverCode, options = {}) {
  const rows = driverTelemetry(telemetry, driverCode);
  if (rows.length < 3) return 0;

  const minSpeedKmh = options.minSpeedKmh || 0;
  let peak = 0;

  for (let i = 1; i < rows.length - 1; i++) {
    const prev = rows[i - 1];
    const current = rows[i];
    const next = rows[i + 1];
    if (current.speed < minSpeedKmh) continue;

    const dt = next.time - prev.time;
    if (dt <= 0) continue;

    const vx = (next.x - prev.x) / dt;
    const vz = (next.z - prev.z) / dt;
    const speedMs = Math.hypot(vx, vz);
    if (speedMs < 1e-3) continue;

    const dtPrev = current.time - prev.time;
    const dtNext = next.time - current.time;
    if (dtPrev <= 0 || dtNext <= 0) continue;

    const vxPrev = (current.x - prev.x) / dtPrev;
    const vzPrev = (current.z - prev.z) / dtPrev;
    const vxNext = (next.x - current.x) / dtNext;
    const vzNext = (next.z - current.z) / dtNext;
    const ax = (vxNext - vxPrev) / ((dtPrev + dtNext) / 2);
    const az = (vzNext - vzPrev) / ((dtPrev + dtNext) / 2);

    const lateralX = -vz / speedMs;
    const lateralZ = vx / speedMs;
    const lateralG = Math.abs(ax * lateralX + az * lateralZ) / 9.80665;
    peak = Math.max(peak, lateralG);
  }

  return peak;
}

export function speedIntervalInRange(telemetry, driverCode, fromSpeed, toSpeed, ranges, options = {}) {
  const metrics = speedIntervalMetrics(telemetry, driverCode, fromSpeed, toSpeed, options);
  if (!metrics) {
    console.log(`\n  ${driverCode} ${fromSpeed}-${toSpeed} km/h: crossing not found`);
    return false;
  }

  let passed = true;
  const label = options.label || `${driverCode} ${fromSpeed}-${toSpeed} km/h`;
  if (ranges.time) {
    passed = metricInRange(`${label} time`, metrics.time, ranges.time[0], ranges.time[1]) && passed;
  }
  if (ranges.distance) {
    passed = metricInRange(`${label} distance`, metrics.distance, ranges.distance[0], ranges.distance[1], 1) && passed;
  }
  if (ranges.averageG) {
    passed = metricInRange(`${label} avg G`, metrics.averageG, ranges.averageG[0], ranges.averageG[1]) && passed;
  }
  return passed;
}

export function brakingDistance(telemetry, driverCode, fromSpeed, toSpeed, maxDistance) {
  const carData = driverTelemetry(telemetry, driverCode);
  
  if (carData.length < 2) return false;
  
  // Find when car was at fromSpeed and then at toSpeed
  let startIdx = -1;
  let endIdx = -1;
  
  for (let i = 0; i < carData.length; i++) {
    if (startIdx === -1 && carData[i].speed >= fromSpeed * 0.95) {
      startIdx = i;
    }
    if (startIdx !== -1 && endIdx === -1 && carData[i].speed <= toSpeed * 1.05) {
      endIdx = i;
      break;
    }
  }
  
  if (startIdx === -1 || endIdx === -1) return false;
  
  // Calculate distance traveled
  let distance = 0;
  for (let i = startIdx; i < endIdx; i++) {
    const dx = carData[i + 1].x - carData[i].x;
    const dz = carData[i + 1].z - carData[i].z;
    distance += Math.sqrt(dx * dx + dz * dz);
  }
  
  return distance <= maxDistance;
}

export function maxDeceleration(telemetry, driverCode, maxG) {
  const carData = telemetry.flatMap(t => 
    t.cars.filter(c => c.driver === driverCode).map(c => ({ ...c, time: t.time }))
  );
  
  if (carData.length < 2) return true;
  
  let maxDecel = 0;
  for (let i = 1; i < carData.length; i++) {
    const dt = carData[i].time - carData[i - 1].time;
    if (dt <= 0) continue;
    
    const dv = (carData[i].speed - carData[i - 1].speed) / 3.6; // m/s
    const accel = Math.abs(dv / dt);
    const gForce = accel / 9.81;
    
    if (gForce > maxDecel) maxDecel = gForce;
  }
  
  return maxDecel <= maxG;
}

export function maxAcceleration(telemetry, driverCode, maxG) {
  const carData = telemetry.flatMap(t => 
    t.cars.filter(c => c.driver === driverCode).map(c => ({ ...c, time: t.time }))
  );
  
  if (carData.length < 2) return true;
  
  let maxAccel = 0;
  for (let i = 1; i < carData.length; i++) {
    const dt = carData[i].time - carData[i - 1].time;
    if (dt <= 0) continue;
    
    const dv = (carData[i].speed - carData[i - 1].speed) / 3.6; // m/s
    if (dv > 0) { // Only acceleration, not deceleration
      const accel = dv / dt;
      const gForce = accel / 9.81;
      if (gForce > maxAccel) maxAccel = gForce;
    }
  }
  
  return maxAccel <= maxG;
}

// AI state assertions

export function carAlongside(cars, driverCode, side = 'either') {
  const car = cars.find(c => c.driverCode === driverCode);
  if (!car) return false;
  
  if (side === 'left') return car.ai.carAlongsideLeft;
  if (side === 'right') return car.ai.carAlongsideRight;
  return car.ai.carAlongsideLeft || car.ai.carAlongsideRight;
}

export function closestAheadDistance(cars, driverCode, maxDistance) {
  const car = cars.find(c => c.driverCode === driverCode);
  if (!car) return false;
  return car.ai.closestAheadDist <= maxDistance;
}

export function closestBehindDistance(cars, driverCode, maxDistance) {
  const car = cars.find(c => c.driverCode === driverCode);
  if (!car) return false;
  return car.ai.closestBehindDist <= maxDistance;
}

// Lap time assertions

export function lapTimeBelow(results, driverCode, maxTime) {
  const result = results.find(r => r.driver === driverCode);
  if (!result || !result.bestLap) return false;
  return result.bestLap <= maxTime;
}

export function completedLaps(results, driverCode, minLaps) {
  const result = results.find(r => r.driver === driverCode);
  if (!result) return false;
  return result.laps >= minLaps;
}

// Helper to create descriptive assertion
export function assert(description, fn) {
  const wrapped = (context) => {
    const result = fn(context);
    return result;
  };
  wrapped.description = description;
  return wrapped;
}
