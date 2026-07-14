import { CAR, CAR_DIMENSIONS } from './constants.js';

function formatWheelLabel(wheel) {
  const labels = {
    FL: 'front-left wheel',
    FR: 'front-right wheel',
    RL: 'rear-left wheel',
    RR: 'rear-right wheel',
  };
  return labels[wheel] || `${wheel.toLowerCase()} wheel`;
}

function formatComponentLabel(componentPath) {
  if (!componentPath) return 'component';
  if (componentPath.startsWith('wheels.')) {
    return formatWheelLabel(componentPath.split('.')[1]);
  }
  if (componentPath.startsWith('suspension.')) {
    return `${formatWheelLabel(componentPath.split('.')[1]).replace(' wheel', '')} suspension`;
  }
  const labels = {
    frontWing: 'front wing',
    rearWing: 'rear wing',
    floor: 'floor',
    nose: 'nose',
    engine: 'engine',
    gearbox: 'gearbox',
    chassis: 'chassis',
  };
  return labels[componentPath] || componentPath.replace(/\./g, ' ');
}

export function applyDamage(amount) {
    // Legacy method - distributes damage to components
    // For backward compatibility with existing code
    const scaledAmount = amount * this.getDamageProfile().damageScale;
    if (scaledAmount <= 0) return;

    this.damage = Math.min(100, this.damage + scaledAmount);
    if (this.damage >= 100) {
      this.isDestroyed = true;
    }
    
    // Also apply to chassis for overall integrity
    this.applyComponentDamage('chassis', scaledAmount * 0.3);
  }

export function markWrecked() {
    if (!this.getDamageProfile().allowWreck) return false;

    this.isWrecked = true;
    this.isDestroyed = true;
    this.velocity.multiplyScalar(0.35);
    this.angularVelocity *= 0.35;
    this.rpm = CAR.IDLE_RPM;
    return true;
  }
  
export function applyComponentDamage(componentPath, amount, impactData = null) {
    // componentPath can be: 'frontWing', 'suspension.FL', 'wheels.FR', etc.
    const parts = componentPath.split('.');
    let component = this.components;
    
    for (let i = 0; i < parts.length - 1; i++) {
      component = component[parts[i]];
    }
    
    const componentName = parts[parts.length - 1];
    const comp = component[componentName];
    
    if (!comp) return;
    
    if (amount <= 0) return;

    // Apply damage
    comp.damage = Math.min(comp.maxDamage || 100, comp.damage + amount);
    
    // Check for component-specific failures
    this.checkComponentFailure(componentPath, comp, impactData);
    
    // Update total damage for backward compatibility
    this.updateTotalDamage();
  }
  
export function checkComponentFailure(componentPath, comp, impactData) {
    const profile = this.getDamageProfile();
    const damageRatio = comp.damage / (comp.maxDamage || 100);
    
    // Front/Rear wing detachment
    if ((componentPath === 'frontWing' || componentPath === 'rearWing') && !comp.detached) {
      if (damageRatio > profile.wingDetachRatio || (impactData && impactData.speed > profile.wingDetachSpeed)) {
        comp.detached = true;
        comp.damage = comp.maxDamage || 100;
        this.lastFailureDetail = `${formatComponentLabel(componentPath)} detached`;
      }
    }
    
    // Suspension breakage
    if (componentPath.startsWith('suspension.') && !comp.broken) {
      if (damageRatio > profile.suspensionBreakRatio || (impactData && impactData.speed > profile.suspensionBreakSpeed)) {
        comp.broken = true;
        // Also damage the wheel
        const wheel = componentPath.split('.')[1];
        this.components.wheels[wheel].detached = true;
        this.lastFailureDetail = `${formatComponentLabel(componentPath)} broken`;
      }
    }
    
    // Wheel puncture/detachment
    if (componentPath.startsWith('wheels.')) {
      if (damageRatio > profile.wheelPunctureRatio && !comp.punctured && Math.random() < profile.wheelPunctureChance) {
        comp.punctured = true;
        this.lastFailureDetail = `${formatComponentLabel(componentPath)} punctured`;
      }
      if (damageRatio > profile.wheelDetachRatio || comp.detached) {
        comp.detached = true;
        comp.punctured = true;
        this.lastFailureDetail = `${formatComponentLabel(componentPath)} detached`;
      }
    }
    
    // Engine failure
    if (componentPath === 'engine' && damageRatio > profile.engineDestroyRatio) {
      this.isDestroyed = true;
      this.lastFailureDetail = 'Engine failure';
    }
    
    // Chassis failure (race ending)
    if (componentPath === 'chassis' && damageRatio > profile.chassisDestroyRatio) {
      this.isDestroyed = true;
      this.lastFailureDetail = 'Chassis failure';
    }
  }
  
export function applyImpactDamage(impactPoint, force, objectType, impactSpeed = 0, impactData = null) {
    // impactPoint: {x, y, z} in car local space
    // force: impact force magnitude
    // objectType: 'barrier', 'car', 'debris'
    // impactSpeed: speed in km/h
    
    const profile = this.getDamageProfile();
    const baseDamage = impactData && typeof impactData.damageOverride === 'number'
      ? impactData.damageOverride
      : this.calculateImpactDamage(force, objectType, impactSpeed);
    const damage = baseDamage * profile.damageScale;

    if (damage <= 0) return;
    
    const sourceLabel = impactData?.otherCode
      ? `contact with ${impactData.otherCode}`
      : impactData?.barrierType
        ? `${impactData.barrierType} impact`
        : objectType;

    this.lastImpactSummary = {
      objectType,
      sourceLabel,
      impactSpeed,
      force,
    };

    // Determine which components are affected based on impact location
    const affectedComponents = this.getComponentsAtPoint(impactPoint, impactData);
    
    for (const comp of affectedComponents) {
      const compDamage = damage * comp.multiplier;
      const failureSpeed = objectType === 'barrier' && impactData
        ? (impactData.normalSpeedKmh || impactSpeed)
        : impactSpeed;
      this.applyComponentDamage(comp.name, compDamage, {
        force: force,
        point: impactPoint,
        ...impactData,
        speed: failureSpeed
      });
    }

    if (objectType === 'barrier' && this.isDestroyed) {
      this.isWrecked = true;
    }
  }
  
export function calculateImpactDamage(force, objectType, speed) {
    // Base damage from impact speed (more sensitive)
    let damage = 0;
    
    if (objectType === 'barrier') {
      if (speed > 25) {
        damage = (speed - 25) * 0.7; // More sensitive - starts at 25 km/h
      }
    } else if (objectType === 'car') {
      if (speed > 10) {
        damage = (speed - 10) * 0.8; // Car-to-car: lower threshold, higher rate
      }
    }

    return Math.min(60, damage);
  }

export function getDamageImpactPointFromWorldDirection(worldX, worldZ) {
    // Project a world-space contact direction onto the car's damage footprint.
    // x is forward, z is right in car-local space.
    const cos = Math.cos(this.angle);
    const sin = Math.sin(this.angle);
    let localX = worldX * cos + worldZ * sin;
    let localZ = -worldX * sin + worldZ * cos;
    const len = Math.sqrt(localX * localX + localZ * localZ);

    if (len < 0.0001) {
      return { x: 0, y: 0.3, z: 0 };
    }

    localX /= len;
    localZ /= len;

    const halfLength = CAR_DIMENSIONS.LENGTH * 0.5;
    const halfWidth = CAR_DIMENSIONS.WIDTH * 0.5;
    const xScale = Math.abs(localX) > 0.0001 ? halfLength / Math.abs(localX) : Infinity;
    const zScale = Math.abs(localZ) > 0.0001 ? halfWidth / Math.abs(localZ) : Infinity;
    const scale = Math.min(xScale, zScale);

    return {
      x: localX * scale,
      y: 0.3,
      z: localZ * scale
    };
  }
  
export function getComponentsAtPoint(point, impactData = null) {
    // Map impact point to affected components
    // point is in car local space: x=forward, y=up, z=right
    const components = [];
    const isBarrier = impactData && impactData.barrierType;
    const isScrape = impactData && impactData.scrapeOnly;
    const normalSpeed = impactData ? (impactData.normalSpeedKmh || 0) : 0;
    const heavyBarrierHit = isBarrier && normalSpeed > 70;
    
    const frontThreshold = CAR_DIMENSIONS.LENGTH * 0.25;  // Front 25% of car
    const rearThreshold = -CAR_DIMENSIONS.LENGTH * 0.25;  // Rear 25% of car
    const sideThreshold = CAR_DIMENSIONS.WIDTH * 0.35;    // Side impact threshold
    
    // Front of car
    if (point.x >= frontThreshold) {
      components.push({ name: 'frontWing', multiplier: 1.15 });
      components.push({ name: 'nose', multiplier: 0.8 });
      if (Math.abs(point.z) > 0.5) {
        // Side of front wing
        const wheel = point.z > 0 ? 'FR' : 'FL';
        components.push({ name: `suspension.${wheel}`, multiplier: 0.6 });
        components.push({ name: `wheels.${wheel}`, multiplier: 0.7 });
      }
      if (heavyBarrierHit) {
        components.push({ name: 'floor', multiplier: 0.35 });
        components.push({ name: 'chassis', multiplier: normalSpeed > 110 ? 0.65 : 0.35 });
      }
    }
    // Rear of car
    else if (point.x <= rearThreshold) {
      components.push({ name: 'rearWing', multiplier: 1.0 });
      components.push({ name: 'gearbox', multiplier: 0.5 });
      if (Math.abs(point.z) > 0.5) {
        const wheel = point.z > 0 ? 'RR' : 'RL';
        components.push({ name: `suspension.${wheel}`, multiplier: 0.6 });
        components.push({ name: `wheels.${wheel}`, multiplier: 0.7 });
      }
      if (heavyBarrierHit) {
        components.push({ name: 'floor', multiplier: 0.25 });
        components.push({ name: 'chassis', multiplier: 0.45 });
      }
    }
    // Middle/side of car
    else {
      if (Math.abs(point.z) > sideThreshold) {
        // Side impact
        const frontWheel = point.z > 0 ? 'FR' : 'FL';
        const rearWheel = point.z > 0 ? 'RR' : 'RL';
        components.push({ name: `suspension.${frontWheel}`, multiplier: 0.8 });
        components.push({ name: `suspension.${rearWheel}`, multiplier: 0.8 });
        components.push({ name: `wheels.${frontWheel}`, multiplier: 0.9 });
        components.push({ name: `wheels.${rearWheel}`, multiplier: 0.9 });
        components.push({ name: 'floor', multiplier: isScrape ? 0.35 : 0.65 });
        if (isBarrier && !isScrape) {
          components.push({ name: 'chassis', multiplier: heavyBarrierHit ? 0.55 : 0.25 });
        }
      } else {
        // Center impact (floor/engine)
        components.push({ name: 'floor', multiplier: 1.0 });
        components.push({ name: 'engine', multiplier: 0.4 });
        components.push({ name: 'chassis', multiplier: 0.3 });
      }
    }
    
    return components;
  }
  
export function updateTotalDamage() {
    // Calculate weighted total damage for backward compatibility
    let total = 0;
    let weight = 0;
    
    // Aerodynamic components (high weight)
    total += this.components.frontWing.damage * 1.5;
    total += this.components.rearWing.damage * 1.5;
    total += this.components.floor.damage * 1.2;
    weight += 4.2;
    
    // Mechanical (medium weight)
    for (const wheel of ['FL', 'FR', 'RL', 'RR']) {
      total += this.components.suspension[wheel].damage * 0.8;
      total += this.components.wheels[wheel].damage * 1.0;
      weight += 1.8;
    }
    
    // Power unit (high weight)
    total += this.components.engine.damage * 2.0;
    total += this.components.gearbox.damage * 1.0;
    weight += 3.0;
    
    // Chassis (critical)
    total += this.components.chassis.damage * 2.5;
    weight += 2.5;
    
    this.damage = Math.min(100, total / weight);
    
    if (this.damage >= 100) {
      this.isDestroyed = true;
    }
  }
  
export function getComponentDamage(componentPath) {
    const parts = componentPath.split('.');
    let component = this.components;
    
    for (const part of parts) {
      component = component[part];
      if (!component) return 0;
    }
    
    return component.damage || 0;
  }
  
export function isComponentFunctional(componentPath) {
    const parts = componentPath.split('.');
    let component = this.components;
    
    for (const part of parts) {
      component = component[part];
      if (!component) return false;
    }
    
    if (component.detached || component.broken) return false;
    return (component.damage || 0) < (component.maxDamage || 100);
  }

  // DNF (Did Not Finish) methods
  
export function isUndriveable() {
    // Check if car is too damaged to continue racing
    
    // Already destroyed
    if (this.isDestroyed) return true;
    
    // Chassis critically damaged (structural failure)
    if (this.components.chassis.damage >= 70) return true;
    
    // Count detached wheels
    const wheels = this.components.wheels;
    const detachedWheels = Object.values(wheels).filter(w => w.detached).length;
    if (detachedWheels >= 2) return true;
    
    // Both front wheels or both rear wheels detached (can't steer or drive)
    const frontWheelsDetached = wheels.FL.detached && wheels.FR.detached;
    const rearWheelsDetached = wheels.RL.detached && wheels.RR.detached;
    if (frontWheelsDetached || rearWheelsDetached) return true;
    
    // Single wheel detached (car can't race competitively)
    if (detachedWheels >= 1) return true;
    
    // Single wheel detached + major suspension damage on another corner
    const suspension = this.components.suspension;
    const brokenSuspension = Object.values(suspension).filter(s => s.broken).length;
    if (detachedWheels >= 1 && brokenSuspension >= 1) return true;
    
    // Engine severely damaged
    if (this.components.engine.damage >= 80) return true;
    
    // Multiple suspension failures (2 or more corners broken)
    if (brokenSuspension >= 2) return true;
    
    // Two suspensions broken on same axle (can't control car)
    const frontSuspensionBroken = suspension.FL.broken && suspension.FR.broken;
    const rearSuspensionBroken = suspension.RL.broken && suspension.RR.broken;
    if (frontSuspensionBroken || rearSuspensionBroken) return true;
    
    // Severe total damage (car is a wreck even if not technically destroyed)
    if (this.damage >= 75) return true;
    
    // Both wings detached (no downforce, undriveable)
    if (this.components.frontWing.detached && this.components.rearWing.detached) return true;
    
    return false;
  }
  
export function getDNFReason() {
    // Return human-readable reason for DNF
    
    if (this.components.chassis.damage >= 70) {
      return 'Chassis damage';
    }
    
    const wheels = this.components.wheels;
    const detachedWheels = Object.values(wheels).filter(w => w.detached).length;
    if (detachedWheels >= 1) {
      return 'Wheel damage';
    }
    
    const frontWheelsDetached = wheels.FL.detached && wheels.FR.detached;
    const rearWheelsDetached = wheels.RL.detached && wheels.RR.detached;
    if (frontWheelsDetached || rearWheelsDetached) {
      return 'Wheel damage';
    }
    
    if (this.components.engine.damage >= 80) {
      return 'Engine failure';
    }
    
    const suspension = this.components.suspension;
    const brokenSuspension = Object.values(suspension).filter(s => s.broken).length;
    if (brokenSuspension >= 2) {
      return 'Suspension failure';
    }
    
    const frontSuspensionBroken = suspension.FL.broken && suspension.FR.broken;
    const rearSuspensionBroken = suspension.RL.broken && suspension.RR.broken;
    if (frontSuspensionBroken || rearSuspensionBroken) {
      return 'Suspension failure';
    }
    
    if (this.components.frontWing.detached && this.components.rearWing.detached) {
      return 'Aerodynamic damage';
    }
    
    if (this.damage >= 75) {
      return 'Crash damage';
    }
    
    if (this.isDestroyed) {
      return 'Crash damage';
    }
    
    return 'Mechanical failure';
  }

export function getDNFDetail() {
    const detail = this.lastFailureDetail || '';
    const impact = this.lastImpactSummary || null;

    if (detail && impact?.sourceLabel) {
      const speed = Number.isFinite(impact.impactSpeed) && impact.impactSpeed > 0
        ? ` at ${Math.round(impact.impactSpeed)} km/h`
        : '';
      return `${detail} after ${impact.sourceLabel}${speed}`;
    }

    if (detail) return detail;

    if (impact?.sourceLabel) {
      const speed = Number.isFinite(impact.impactSpeed) && impact.impactSpeed > 0
        ? ` at ${Math.round(impact.impactSpeed)} km/h`
        : '';
      return `After ${impact.sourceLabel}${speed}`;
    }

    return '';
}
  
export function checkDNFStatus(currentLap = 0) {
    // Check if car should be marked as DNF
    // Returns true if DNF status was just set
    
    if (this.dnf) return false; // Already DNF
    
    const undriveable = this.isUndriveable();
    if (undriveable) {
      this.dnf = true;
      this.dnfLap = currentLap;
      this.dnfReason = this.getDNFReason();
      return true;
    }
    
    return false;
  }
  
  // Performance calculation methods
