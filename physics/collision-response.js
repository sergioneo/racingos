import { BARRIER_PROPERTIES, CAR_COLLISION } from './constants.js';

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

/**
 * Apply barrier collision response to a car.
 * Modifies car.velocity and car.angularVelocity in place.
 * Returns impact metadata for caller to use for telemetry/damage/audio, or null if no response needed.
 *
 * @param {object} car - RaceCar instance (velocity, angle, angularVelocity, getTotalMass, getYawInertia, rpm, getDamageImpactPointFromWorldDirection)
 * @param {object} contact - { nx, nz, cx, cz } normal direction and closest barrier point
 * @param {object} barrierProps - from BARRIER_PROPERTIES
 */
export function applyBarrierResponse(car, contact, barrierProps) {
  const { nx, nz, cx, cz } = contact;
  const vNormal = car.velocity.x * nx + car.velocity.z * nz;

  if (vNormal >= 0) return null;

  const incomingNormalSpeed = -vNormal;
  const normalSpeedKmh = incomingNormalSpeed * 3.6;
  const vTangentX = car.velocity.x - vNormal * nx;
  const vTangentZ = car.velocity.z - vNormal * nz;
  const tangentSpeed = Math.sqrt(vTangentX * vTangentX + vTangentZ * vTangentZ);
  const tangentSpeedKmh = tangentSpeed * 3.6;
  const totalSpeed = Math.sqrt(car.velocity.x * car.velocity.x + car.velocity.z * car.velocity.z);
  const totalSpeedKmh = totalSpeed * 3.6;

  const impactAngle = totalSpeed > 0.001
    ? Math.atan2(incomingNormalSpeed, Math.max(0.001, tangentSpeed)) * 180 / Math.PI
    : 90;
  const isScraping = normalSpeedKmh < 18 && tangentSpeedKmh > 22;
  const isGlancing = !isScraping && impactAngle < 28;
  const isHeadOn = impactAngle > 58 || normalSpeedKmh > 105;
  const impactClass = isScraping ? 'scrape' : (isHeadOn ? 'head-on' : (isGlancing ? 'glancing' : 'angled'));

  // Save velocity before modification for angular impulse derivation
  const oldVx = car.velocity.x;
  const oldVz = car.velocity.z;

  const props = barrierProps;
  const normalSeverity = clamp((normalSpeedKmh - 8) / 120, 0, 1);
  const angleSeverity = clamp(impactAngle / 70, 0, 1);

  let tangentRetain;
  if (isScraping) {
    tangentRetain = 1 - props.scrapeFriction * (0.08 + normalSeverity * 0.55);
    tangentRetain -= props.absorption * 0.015 * angleSeverity;
    tangentRetain = clamp(tangentRetain, 0.90, 0.992);
  } else {
    tangentRetain = 1 - props.scrapeFriction * (0.65 + normalSeverity * 2.1);
    tangentRetain -= props.absorption * (isHeadOn ? 0.34 : 0.12) * angleSeverity;
    tangentRetain -= normalSeverity * normalSeverity * 0.22;
    tangentRetain = clamp(tangentRetain, isHeadOn ? 0.10 : 0.36, 0.78);
  }

  let reboundSpeed = incomingNormalSpeed * props.restitution * (1 - props.absorption * 0.35);
  reboundSpeed *= isScraping ? 0.08 : (isGlancing ? 0.28 : 0.55);
  if (isHeadOn) reboundSpeed *= 0.20;

  car.velocity.x = vTangentX * tangentRetain + nx * reboundSpeed;
  car.velocity.z = vTangentZ * tangentRetain + nz * reboundSpeed;

  if (normalSpeedKmh > 90) {
    const heavyStop = clamp(1 - (normalSpeedKmh - 90) / 150, isHeadOn ? 0.18 : 0.34, 1);
    car.velocity.x *= heavyStop;
    car.velocity.z *= heavyStop;
  }

  // Derive angular impulse from the linear velocity change actually applied
  const dvx = car.velocity.x - oldVx;
  const dvz = car.velocity.z - oldVz;
  const totalMass = car.getTotalMass();

  const cos = Math.cos(car.angle);
  const sin = Math.sin(car.angle);
  const localDvx = dvx * cos + dvz * sin;
  const localDvz = -dvx * sin + dvz * cos;

  const impactPoint = car.getDamageImpactPointFromWorldDirection
    ? car.getDamageImpactPointFromWorldDirection(cx - car.position.x, cz - car.position.z)
    : { x: (cx - car.position.x) * cos + (cz - car.position.z) * sin, y: 0.3, z: -(cx - car.position.x) * sin + (cz - car.position.z) * cos };

  const impactTorque = (impactPoint.x * localDvz - impactPoint.z * localDvx) * totalMass;
  const inertia = car.getYawInertia ? car.getYawInertia() : (car.inertia || 1500);
  car.angularVelocity += (impactTorque / inertia) * (isScraping ? 0.45 : 0.70);
  car.angularVelocity = clamp(car.angularVelocity, -5.8, 5.8);

  const impactSeverity = isScraping
    ? clamp((normalSpeedKmh - 8) / 55, 0, 0.22)
    : clamp(Math.max(normalSpeedKmh / 145, totalSpeedKmh / 230) * (0.45 + angleSeverity * 0.55), 0, 1);
  if (car.registerImpactRecovery && impactSeverity > 0.04) {
    car.registerImpactRecovery({
      severity: impactSeverity,
      speedKmh: totalSpeedKmh,
      normalSpeedKmh,
      tangentSpeedKmh,
      source: 'barrier',
      normal: { x: nx, z: nz },
      contactPoint: impactPoint,
    });
  }

  car.rpm = Math.max(car.rpm * (isHeadOn ? 0.45 : 0.7), 2500);

  const normalDamage = Math.pow(Math.max(0, normalSpeedKmh - 10), 1.35) * 0.13;
  const scrapeDamage = Math.max(0, tangentSpeedKmh - 28) * (isScraping ? 0.030 : 0.014) * (0.35 + normalSeverity);
  const barrierDamage = Math.min(90, (normalDamage + scrapeDamage) * props.damageMultiplier);

  return {
    impactClass,
    isScraping,
    normalSpeedKmh,
    tangentSpeedKmh,
    totalSpeedKmh,
    impactAngle,
    normalSeverity,
    impactPoint,
    barrierDamage,
    barrierType: props.name,
    normal: { x: nx, z: nz },
    contactPoint: { x: cx, z: cz }
  };
}

/**
 * Apply car-to-car collision response.
 * Modifies velocity and angularVelocity of both cars in place.
 * Returns impact metadata, or null if cars are separating.
 *
 * @param {object} car1 - RaceCar
 * @param {object} car2 - RaceCar
 * @param {object} normal - { nx, nz } collision normal from car1 toward car2
 * @param {object} contactPoints - { p1: {x,z}, p2: {x,z} } world-space contact sphere centers
 */
export function applyCarCollisionResponse(car1, car2, normal, contactPoints) {
  const { nx, nz } = normal;

  const v1n = car1.velocity.x * nx + car1.velocity.z * nz;
  const v2n = car2.velocity.x * nx + car2.velocity.z * nz;

  if (v1n <= v2n) return null;

  const relVel = v1n - v2n;
  const v1tx0 = car1.velocity.x - v1n * nx;
  const v1tz0 = car1.velocity.z - v1n * nz;
  const v2tx0 = car2.velocity.x - v2n * nx;
  const v2tz0 = car2.velocity.z - v2n * nz;

  // Mass-weighted impulse: proper physics with low restitution (dissipative, not bouncy)
  const m1 = car1.getTotalMass();
  const m2 = car2.getTotalMass();
  const reducedMass = (m1 * m2) / (m1 + m2);
  const relSpeed = Math.abs(relVel) * 3.6;
  const severity = clamp((relSpeed - 8) / 95, 0, 1);
  const CAR_RESTITUTION = 0.015;
  const j = (1 + CAR_RESTITUTION) * relVel * reducedMass; // kg·m/s

  car1.velocity.x -= (j / m1) * nx;
  car1.velocity.z -= (j / m1) * nz;
  car2.velocity.x += (j / m2) * nx;
  car2.velocity.z += (j / m2) * nz;

  // Tangential friction scrub: side-by-side rubbing kills speed for both cars
  const relTx = v1tx0 - v2tx0;
  const relTz = v1tz0 - v2tz0;
  const relTSpeed = Math.sqrt(relTx * relTx + relTz * relTz);
  if (relTSpeed > 0.001) {
    const CONTACT_FRICTION = 0.62;
    const frictionMag = Math.min(CONTACT_FRICTION * j, relTSpeed * reducedMass);
    const ftx = relTx / relTSpeed;
    const ftz = relTz / relTSpeed;
    car1.velocity.x -= (frictionMag / m1) * ftx;
    car1.velocity.z -= (frictionMag / m1) * ftz;
    car2.velocity.x += (frictionMag / m2) * ftx;
    car2.velocity.z += (frictionMag / m2) * ftz;
  }

  if (severity > 0.05) {
    const sink = clamp(1 - severity * 0.24, 0.62, 0.98);
    car1.velocity.x *= sink;
    car1.velocity.z *= sink;
    car2.velocity.x *= sink;
    car2.velocity.z *= sink;
  }

  // Angular impulse from off-center contact using proper torque/inertia
  if (contactPoints && contactPoints.p1 && contactPoints.p2) {
    const r1x = contactPoints.p1.x - car1.position.x;
    const r1z = contactPoints.p1.z - car1.position.z;
    const r2x = contactPoints.p2.x - car2.position.x;
    const r2z = contactPoints.p2.z - car2.position.z;

    const torqueArm1 = r1x * nz - r1z * nx;
    const torqueArm2 = r2x * nz - r2z * nx;

    const inertia1 = car1.getYawInertia ? car1.getYawInertia() : (car1.inertia || 1500);
    const inertia2 = car2.getYawInertia ? car2.getYawInertia() : (car2.inertia || 1500);

    car1.angularVelocity -= ((torqueArm1 * j) / inertia1) * 0.58;
    car2.angularVelocity += ((torqueArm2 * j) / inertia2) * 0.58;
  }

  car1.angularVelocity = clamp(car1.angularVelocity, -5.8, 5.8);
  car2.angularVelocity = clamp(car2.angularVelocity, -5.8, 5.8);

  // Compute impact points for damage
  const dx = car2.position.x - car1.position.x;
  const dz = car2.position.z - car1.position.z;

  const impactPoint1 = car1.getDamageImpactPointFromWorldDirection
    ? car1.getDamageImpactPointFromWorldDirection(dx, dz)
    : { x: 0, y: 0.3, z: 0 };
  const impactPoint2 = car2.getDamageImpactPointFromWorldDirection
    ? car2.getDamageImpactPointFromWorldDirection(-dx, -dz)
    : { x: 0, y: 0.3, z: 0 };

  if (severity > 0.04) {
    car1.registerImpactRecovery?.({
      severity,
      speedKmh: car1.getSpeedKmh ? car1.getSpeedKmh() : 0,
      normalSpeedKmh: relSpeed,
      tangentSpeedKmh: relTSpeed * 3.6,
      source: 'car',
      normal: { x: -nx, z: -nz },
      contactPoint: impactPoint1,
    });
    car2.registerImpactRecovery?.({
      severity,
      speedKmh: car2.getSpeedKmh ? car2.getSpeedKmh() : 0,
      normalSpeedKmh: relSpeed,
      tangentSpeedKmh: relTSpeed * 3.6,
      source: 'car',
      normal: { x: nx, z: nz },
      contactPoint: impactPoint2,
    });
  }

  return {
    relSpeed,
    impactPoint1,
    impactPoint2,
    dx, dz
  };
}

/**
 * Check for wheel-to-wheel contact between two cars using actual tire positions.
 * Returns contact info or null.
 */
export function checkWheelContact(car1, car2) {
  if (!car1.getTirePositions || !car2.getTirePositions) return null;

  const wheels1 = car1.getTirePositions();
  const wheels2 = car2.getTirePositions();
  const threshold = (CAR_COLLISION.WHEEL_RADIUS || 0.20) * 2;

  let closestDist = Infinity;
  let contactWheel1 = -1;
  let contactWheel2 = -1;

  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const wdx = wheels1[i].x - wheels2[j].x;
      const wdz = wheels1[i].z - wheels2[j].z;
      const dist = Math.sqrt(wdx * wdx + wdz * wdz);
      if (dist < closestDist) {
        closestDist = dist;
        contactWheel1 = i;
        contactWheel2 = j;
      }
    }
  }

  if (closestDist < threshold - 1e-6) {
    return {
      wheel1: contactWheel1,
      wheel2: contactWheel2,
      dist: closestDist,
      minDist: threshold,
      p1: wheels1[contactWheel1],
      p2: wheels2[contactWheel2],
    };
  }
  return null;
}

/**
 * Resolve wheel-to-wheel overlap independently of body sphere collisions.
 * Returns impact metadata, or null if wheels are not overlapping.
 */
export function resolveWheelCollision(car1, car2) {
  const contact = checkWheelContact(car1, car2);
  if (!contact) return null;

  let dx = contact.p2.x - contact.p1.x;
  let dz = contact.p2.z - contact.p1.z;
  let dist = Math.sqrt(dx * dx + dz * dz);
  if (dist < 0.001) {
    dx = car2.position.x - car1.position.x;
    dz = car2.position.z - car1.position.z;
    dist = Math.sqrt(dx * dx + dz * dz);
  }
  if (dist < 0.001) {
    dx = Math.cos(car1.angle + Math.PI / 2);
    dz = Math.sin(car1.angle + Math.PI / 2);
    dist = 1;
  }

  const nx = dx / dist;
  const nz = dz / dist;
  const overlap = Math.max(0, contact.minDist - contact.dist);
  if (overlap <= 0) return null;

  const correction = overlap * 0.5;
  car1.position.x -= nx * correction;
  car1.position.z -= nz * correction;
  car2.position.x += nx * correction;
  car2.position.z += nz * correction;

  const v1n = car1.velocity.x * nx + car1.velocity.z * nz;
  const v2n = car2.velocity.x * nx + car2.velocity.z * nz;
  const closingSpeed = v1n - v2n;
  let relSpeed = 0;
  if (closingSpeed > 0) {
    const impulse = closingSpeed * (CAR_COLLISION.WHEEL_RESTITUTION || 0.25);
    car1.velocity.x -= impulse * nx;
    car1.velocity.z -= impulse * nz;
    car2.velocity.x += impulse * nx;
    car2.velocity.z += impulse * nz;
    relSpeed = closingSpeed * 3.6;

    const severity = clamp((relSpeed - 8) / 75, 0, 1);
    const sink = clamp(1 - severity * 0.18, 0.70, 1);
    car1.velocity.x *= sink;
    car1.velocity.z *= sink;
    car2.velocity.x *= sink;
    car2.velocity.z *= sink;

    applyWheelContactTorque(car1, contact.wheel1, { nx, nz }, relSpeed, CAR_COLLISION.WHEEL_TORQUE_SCALE);
    applyWheelContactTorque(car2, contact.wheel2, { nx: -nx, nz: -nz }, relSpeed, CAR_COLLISION.WHEEL_TORQUE_SCALE);
  }

  const impactPoint1 = car1.getDamageImpactPointFromWorldDirection
    ? car1.getDamageImpactPointFromWorldDirection(contact.p2.x - car1.position.x, contact.p2.z - car1.position.z)
    : { x: 0, y: 0.3, z: 0 };
  const impactPoint2 = car2.getDamageImpactPointFromWorldDirection
    ? car2.getDamageImpactPointFromWorldDirection(contact.p1.x - car2.position.x, contact.p1.z - car2.position.z)
    : { x: 0, y: 0.3, z: 0 };

  if (relSpeed > 8) {
    const severity = clamp((relSpeed - 8) / 75, 0, 1);
    car1.registerImpactRecovery?.({
      severity,
      speedKmh: car1.getSpeedKmh ? car1.getSpeedKmh() : 0,
      normalSpeedKmh: relSpeed,
      source: 'wheel',
      normal: { x: -nx, z: -nz },
      contactPoint: impactPoint1,
    });
    car2.registerImpactRecovery?.({
      severity,
      speedKmh: car2.getSpeedKmh ? car2.getSpeedKmh() : 0,
      normalSpeedKmh: relSpeed,
      source: 'wheel',
      normal: { x: nx, z: nz },
      contactPoint: impactPoint2,
    });
  }

  return {
    ...contact,
    nx,
    nz,
    overlap,
    relSpeed,
    impactPoint1,
    impactPoint2,
  };
}

/**
 * Apply angular impulse from wheel-to-wheel interlocking.
 * Tire-on-tire contact creates stronger rotation than body contact, but this
 * is deliberately damped so close racing does not launch cars.
 */
export function applyWheelContactTorque(car, wheelIndex, collisionNormal, relSpeed, scale = 0.3) {
  if (!car.getTirePositions) return;
  const wheels = car.getTirePositions();
  const w = wheels[wheelIndex];
  const rx = w.x - car.position.x;
  const rz = w.z - car.position.z;

  const torqueArm = rx * collisionNormal.nz - rz * collisionNormal.nx;
  const totalMass = car.getTotalMass();
  const inertia = car.getYawInertia ? car.getYawInertia() : (car.inertia || 1500);
  const relSpeedMs = relSpeed / 3.6;

  car.angularVelocity += (torqueArm * relSpeedMs * scale * totalMass) / inertia;
  car.angularVelocity = clamp(car.angularVelocity, -5.8, 5.8);
}
