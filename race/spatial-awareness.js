import { CAR_DIMENSIONS } from '../physics.js';

export const AWARENESS_STATES = {
  CLEAR: 'CLEAR',
  APPROACHING: 'APPROACHING',
  OVERLAPPED: 'OVERLAPPED',
  PINCHED: 'PINCHED',
  THREE_WIDE: 'THREE_WIDE',
};

export const AWARENESS_PHASES = {
  GHOST: 'GHOST',
  APPROACHING: 'APPROACHING',
  ALONGSIDE: 'ALONGSIDE',
  PINCHED: 'PINCHED',
};

const ZONE_ORDER = [
  'front',
  'front-right',
  'right',
  'rear-right',
  'rear',
  'rear-left',
  'left',
  'front-left',
];

function clamp(value, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function getSpeed(car) {
  return car?.getSpeed ? car.getSpeed() : Math.hypot(car?.velocity?.x || 0, car?.velocity?.z || 0);
}

function localVelocity(car, cosA, sinA) {
  const vx = car?.velocity?.x || 0;
  const vz = car?.velocity?.z || 0;
  return {
    forward: vx * cosA + vz * sinA,
    side: -vx * sinA + vz * cosA,
  };
}

export function getAwarenessZone(forwardDist, sideDist) {
  const angle = Math.atan2(sideDist, forwardDist);
  const sector = Math.round(angle / (Math.PI / 4));
  const normalized = (sector + 8) % 8;
  return ZONE_ORDER[normalized];
}

export function getSpatialAwareness(subjectCar, otherCars = [], options = {}) {
  if (!subjectCar?.position) {
    return { state: AWARENESS_STATES.CLEAR, threats: [], zones: new Map() };
  }

  const scanRadius = options.scanRadius ?? 50;
  const activeRadius = options.activeRadius ?? 25;
  const carLength = options.carLength ?? CAR_DIMENSIONS.LENGTH;
  const carWidth = options.carWidth ?? CAR_DIMENSIONS.WIDTH;
  const approachLaneHalfWidth = options.approachLaneHalfWidth ?? carWidth + 1.5;
  const overlapLaneHalfWidth = options.overlapLaneHalfWidth ?? carWidth + 0.8;
  const hardSideWidth = options.hardSideWidth ?? carWidth + 0.6;
  const cosA = Math.cos(subjectCar.angle || 0);
  const sinA = Math.sin(subjectCar.angle || 0);
  const subjectVelocity = localVelocity(subjectCar, cosA, sinA);
  const threats = [];
  const zones = new Map();
  let leftOverlap = false;
  let rightOverlap = false;

  for (const other of otherCars || []) {
    if (!other || other === subjectCar || other.isDestroyed || other.dnf) continue;

    const dx = other.position.x - subjectCar.position.x;
    const dz = other.position.z - subjectCar.position.z;
    const distance = Math.hypot(dx, dz);
    if (!Number.isFinite(distance) || distance > scanRadius) continue;

    const forwardDist = dx * cosA + dz * sinA;
    const sideDist = -dx * sinA + dz * cosA;
    const absForward = Math.abs(forwardDist);
    const absSide = Math.abs(sideDist);
    const zone = getAwarenessZone(forwardDist, sideDist);

    const radialX = distance > 0.001 ? dx / distance : 0;
    const radialZ = distance > 0.001 ? dz / distance : 0;
    const relVx = (other.velocity?.x || 0) - (subjectCar.velocity?.x || 0);
    const relVz = (other.velocity?.z || 0) - (subjectCar.velocity?.z || 0);
    const radialClosingSpeed = Math.max(0, -(relVx * radialX + relVz * radialZ));
    const timeToContact = radialClosingSpeed > 0.1
      ? Math.max(0, (distance - carWidth) / radialClosingSpeed)
      : Infinity;

    const otherVelocity = localVelocity(other, cosA, sinA);
    const closingSpeed = Math.max(0, subjectVelocity.forward - otherVelocity.forward);
    const longitudinalOverlap = clamp((carLength - absForward) / carLength);
    const approachProximity = clamp((approachLaneHalfWidth - absSide) / approachLaneHalfWidth);
    const lateralProximity = clamp((overlapLaneHalfWidth - absSide) / overlapLaneHalfWidth);
    const collisionProximity = clamp((hardSideWidth - absSide) / hardSideWidth);
    const overlap = longitudinalOverlap * lateralProximity;
    const isAlongside = longitudinalOverlap > 0.05 && absSide > carWidth * 0.45 && absSide < approachLaneHalfWidth;
    const isOverlapped = overlap > 0.15 || isAlongside;
    const isPinched = isOverlapped && (collisionProximity > 0.1 || timeToContact < 0.5);
    const isGhost = distance > activeRadius && timeToContact > 2.5;

    let state = AWARENESS_STATES.APPROACHING;
    if (isPinched) {
      state = AWARENESS_STATES.PINCHED;
    } else if (isOverlapped) {
      state = AWARENESS_STATES.OVERLAPPED;
    }

    let phase = AWARENESS_PHASES.APPROACHING;
    if (isPinched) {
      phase = AWARENESS_PHASES.PINCHED;
    } else if (isOverlapped) {
      phase = AWARENESS_PHASES.ALONGSIDE;
    } else if (isGhost) {
      phase = AWARENESS_PHASES.GHOST;
    }

    const distanceIntensity = clamp(1 - distance / scanRadius);
    const ttcIntensity = Number.isFinite(timeToContact) ? clamp(1 - timeToContact / 2.5) : 0;
    const sideIntensity = clamp(overlap + approachProximity * 0.25 + collisionProximity * 0.5);
    const intensity = clamp(Math.max(distanceIntensity, sideIntensity, ttcIntensity));

    const threat = {
      car: other,
      driverCode: other.driverCode || other.driver?.code || other.code || null,
      zone,
      state,
      phase,
      forwardDist,
      sideDist,
      distance,
      closingSpeed,
      radialClosingSpeed,
      overlap,
      timeToContact,
      intensity,
    };
    threats.push(threat);

    const existing = zones.get(zone);
    if (!existing || threat.intensity > existing.intensity) {
      zones.set(zone, threat);
    }

    if (isOverlapped && sideDist < 0) leftOverlap = true;
    if (isOverlapped && sideDist > 0) rightOverlap = true;
  }

  threats.sort((a, b) => b.intensity - a.intensity);

  let state = AWARENESS_STATES.CLEAR;
  if (leftOverlap && rightOverlap) {
    state = AWARENESS_STATES.THREE_WIDE;
  } else if (threats.some(threat => threat.state === AWARENESS_STATES.PINCHED)) {
    state = AWARENESS_STATES.PINCHED;
  } else if (threats.some(threat => threat.state === AWARENESS_STATES.OVERLAPPED)) {
    state = AWARENESS_STATES.OVERLAPPED;
  } else if (threats.length > 0) {
    state = AWARENESS_STATES.APPROACHING;
  }

  return {
    state,
    threats,
    zones,
    subjectSpeed: getSpeed(subjectCar),
  };
}
