import { findClosestBarrier } from './racing-line.js';
import { findNearestWaypoint } from './waypoints.js';
import { isKerbSurface } from '../surface-detection.js';

export function updateTrackForwardDot(car) {
  // Calculate dot product of car forward vector and track forward vector
  // 1.0 = perfect alignment, 0 = perpendicular, -1.0 = backwards
  // This is CRITICAL for detecting spins and wrong-way driving
  if (this.racingLine && this.racingLine.waypoints.length > 0) {
    const wp = this.racingLine.waypoints[this.currentWaypoint];
    const nextWp = this.racingLine.waypoints[(this.currentWaypoint + 1) % this.racingLine.waypoints.length];
    const trackAngle = Math.atan2(nextWp.z - wp.z, nextWp.x - wp.x);
    const trackForwardX = Math.cos(trackAngle);
    const trackForwardZ = Math.sin(trackAngle);
    const carForwardX = Math.cos(car.angle);
    const carForwardZ = Math.sin(car.angle);
    this.trackForwardDot = carForwardX * trackForwardX + carForwardZ * trackForwardZ;
  } else {
    this.trackForwardDot = 1.0;
  }
}

export function checkRecoveryEntry(car, dt) {
  const speedKmh = car.getSpeedKmh();
  const speed = car.getSpeed();
  
  // Use pre-calculated trackForwardDot
  const trackForwardDot = this.trackForwardDot || 1.0;
  
  // F1 Consultant: OFF_TRACK detection
  // Trigger if: surface != asphalt OR deviation > threshold OR yaw error > threshold
  // BUT be conservative to avoid interfering with normal racing
  
  // Check surface type (off track)
  const surface = car.currentSurface || 'asphalt';
  const isOffTrack = surface !== 'asphalt' && surface !== 'asphalt_runoff' && surface !== 'service_asphalt' && !isKerbSurface(surface);
  
  // Calculate deviation from racing line
  const wp = this.racingLine.waypoints[this.currentWaypoint];
  const dx = car.position.x - wp.x;
  const dz = car.position.z - wp.z;
  const deviation = Math.sqrt(dx * dx + dz * dz);
  
  // Yaw error from track forward
  const yawError = Math.acos(Math.max(-1, Math.min(1, trackForwardDot)));
  
  // OFF_TRACK triggers - CONSERVATIVE to avoid false positives
  // 1. Off track surface and VERY slow (beached)
  if (isOffTrack && speedKmh < 15) {
    this.stuckTimer += dt;
    if (this.stuckTimer > 2.5) {
      this.recoveryState = 'OFF_TRACK';
      this.recoveryTimer = 0;
      this.stuckTimer = 0;
      return;
    }
  }
  // 2. Very high deviation from track (lost)
  else if (deviation > 18) {
    this.stuckTimer += dt;
    if (this.stuckTimer > 1.5) {
      this.recoveryState = 'OFF_TRACK';
      this.recoveryTimer = 0;
      this.stuckTimer = 0;
      return;
    }
  }
  // 3. Yaw error (facing wrong way) - only when very wrong and slow
  else if (yawError > 2.5 && speedKmh < 25) { // >143 degrees off
    this.recoveryState = 'OFF_TRACK';
    this.recoveryTimer = 0;
    this.stuckTimer = 0;
    return;
  }
  // 4. Check if stuck (low speed with no movement) - PRIMARY trigger
  else if (speedKmh < 2 && Math.abs(car.velocity.x) < 0.8 && Math.abs(car.velocity.z) < 0.8) {
    this.stuckTimer += dt;
    if (this.stuckTimer > 3.0) { // 3 seconds stuck
      this.recoveryState = 'OFF_TRACK';
      this.recoveryTimer = 0;
      this.stuckTimer = 0;
      return;
    }
  }
  // 5. Wrong way detection - only when clearly backwards and slow
  else if (trackForwardDot < -0.7 && speedKmh < 20) {
    this.recoveryState = 'OFF_TRACK';
    this.recoveryTimer = 0;
    this.stuckTimer = 0;
    return;
  }
  // 6. Too close to barrier and stuck
  else if (this.nearestBarrierDist < 1.0 && speedKmh < 5 && deviation > 10) {
    this.stuckTimer += dt;
    if (this.stuckTimer > 2.0) {
      this.recoveryState = 'OFF_TRACK';
      this.recoveryTimer = 0;
      this.stuckTimer = 0;
      return;
    }
  } else {
    this.stuckTimer = Math.max(0, this.stuckTimer - dt * 3);
  }
}

export function updateRecovery(car, allCars, dt, context = {}) {
  this.recoveryTimer += dt;
  
  // F1 Consultant: OFF_TRACK state behavior
  // Disable overtaking, ERS, mistakes, reduce steering aggressiveness, prioritize rejoin angle
  
  // Find nearest waypoint
  this.currentWaypoint = findNearestWaypoint(
    car.position.x,
    car.position.z,
    this.racingLine,
    this.currentWaypoint
  );
  
  const wp = this.racingLine.waypoints[this.currentWaypoint];
  const nextWp = this.racingLine.waypoints[(this.currentWaypoint + 1) % this.racingLine.waypoints.length];
  
  // Calculate vectors
  const dx = wp.x - car.position.x;
  const dz = wp.z - car.position.z;
  const distToWaypoint = Math.sqrt(dx * dx + dz * dz);
  
  const trackAngle = Math.atan2(nextWp.z - wp.z, nextWp.x - wp.x);
  const carAngle = car.angle;
  
  let angleDiff = trackAngle - carAngle;
  while (angleDiff > Math.PI) angleDiff -= 2 * Math.PI;
  while (angleDiff < -Math.PI) angleDiff += 2 * Math.PI;
  
  // Use trackForwardDot for better orientation detection
  const trackForwardX = Math.cos(trackAngle);
  const trackForwardZ = Math.sin(trackAngle);
  const carForwardX = Math.cos(carAngle);
  const carForwardZ = Math.sin(carAngle);
  const trackForwardDot = carForwardX * trackForwardX + carForwardZ * trackForwardZ;
  
  // Check if we should use reverse (facing wrong way or far from track)
  // Consultant: Use trackForwardDot to determine orientation
  const shouldReverse = trackForwardDot < -0.4 || distToWaypoint > 25;
  
  let throttle = 0;
  let brake = 0;
  let steer = 0;
  
  if (this.recoveryState === 'OFF_TRACK') {
    // OFF_TRACK: Disable overtaking/ERS/mistakes, prioritize rejoin angle
    // Stop and assess situation
    this.overtakeState = 'following';
    this.overtakeTarget = null;
    this.currentMistake = null;
    
    if (this.recoveryTimer < 0.6) {
      brake = 1.0;
      throttle = 0;
      steer = 0;
    } else {
      this.recoveryState = 'RECOVERING';
      this.recoveryTimer = 0;
    }
  } else if (this.recoveryState === 'RECOVERING') {
    if (shouldReverse && this.reverseTimer < 3.0) {
      // Reverse away from barrier or turn around
      this.reverseTimer += dt;
      throttle = -0.6; // Reverse
      brake = 0;
      
      // Steer away from nearest barrier or toward track
      if (this.barriers) {
        const barrier = findClosestBarrier(car.position.x, car.position.z, this.barriers);
        if (barrier.dist < 5) {
          // Steer away from barrier
          steer = Math.max(-1, Math.min(1, -barrier.nx * 2));
        } else {
          // Steer toward waypoint
          const targetAngle = Math.atan2(dz, dx);
          let steerDiff = targetAngle - carAngle;
          while (steerDiff > Math.PI) steerDiff -= 2 * Math.PI;
          while (steerDiff < -Math.PI) steerDiff += 2 * Math.PI;
          steer = Math.max(-1, Math.min(1, steerDiff * 0.5));
        }
      }
      
      if (this.reverseTimer > 2.0 || this.nearestBarrierDist > 4) {
        this.reverseTimer = 0;
        this.recoveryState = 'REJOINING';
        this.recoveryTimer = 0;
      }
    } else {
      // Drive forward toward track
      this.reverseTimer = 0;
      
      if (distToWaypoint > 3) {
        throttle = 0.4;
        brake = 0;
        
        const targetAngle = Math.atan2(dz, dx);
        let steerDiff = targetAngle - carAngle;
        while (steerDiff > Math.PI) steerDiff -= 2 * Math.PI;
        while (steerDiff < -Math.PI) steerDiff += 2 * Math.PI;
        steer = Math.max(-1, Math.min(1, steerDiff * 0.8));
      } else {
        // Close to waypoint, check if aligned
        if (Math.abs(angleDiff) < 0.5) {
          this.recoveryState = 'REJOINING';
          this.recoveryTimer = 0;
        } else {
          // Turn in place
          throttle = 0.2;
          steer = Math.max(-1, Math.min(1, angleDiff * 0.5));
        }
      }
      
      // If we've been recovering too long, try rejoining anyway
      if (this.recoveryTimer > 5.0) {
        this.recoveryState = 'REJOINING';
        this.recoveryTimer = 0;
      }
    }
  } else if (this.recoveryState === 'REJOINING') {
    // Carefully rejoin the racing line
    throttle = 0.5;
    brake = 0;
    
    const targetAngle = Math.atan2(dz, dx);
    let steerDiff = targetAngle - carAngle;
    while (steerDiff > Math.PI) steerDiff -= 2 * Math.PI;
    while (steerDiff < -Math.PI) steerDiff += 2 * Math.PI;
    steer = Math.max(-1, Math.min(1, steerDiff * 0.6));
    
    // Check if successfully rejoined
    if (distToWaypoint < 5 && Math.abs(angleDiff) < 0.4 && car.getSpeedKmh() > 20) {
      this.recoveryState = 'NORMAL';
      this.recoveryTimer = 0;
      this.stuckTimer = 0;
      this.reverseTimer = 0;
    }
    
    // Timeout - force back to normal
    if (this.recoveryTimer > 3.0) {
      this.recoveryState = 'NORMAL';
      this.recoveryTimer = 0;
      this.stuckTimer = 0;
      this.reverseTimer = 0;
    }
  }
  
  // Build inputs
  const inputs = {
    throttle: Math.max(0, Math.min(1, throttle)),
    brake: Math.max(0, Math.min(1, brake)),
    steer: Math.max(-1, Math.min(1, steer)),
    steerAngle: steer * 0.5,
    overtake: false,
    boost: false
  };
  
  // Handle reverse
  if (throttle < 0) {
    inputs.throttle = 0;
    inputs.brake = 0;
    // Car will handle reverse via gear
  }
  
  return inputs;
}
