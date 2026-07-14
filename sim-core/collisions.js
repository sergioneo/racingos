/**
 * sim-core/collisions.js — ONE canonical collision implementation shared by the
 * browser (game/collisions.js) and the headless simulator (headless.js).
 *
 * Historically these two were forked copies that drifted (slope/CCD/damage — since
 * reconciled in Phase 1a). This module is the single source of truth so they can
 * never drift again. Universal *simulation* behavior (detection, push-out, the
 * shared response, wall-hit triggering, barrier-damage + rate-limiter) lives here;
 * environment-specific side effects (how a wall hit is recorded, player haptics,
 * wreck, audio, sparks) are injected via the `ctx` callbacks so the same physics
 * serves a headless run and a rendered game.
 *
 * Pure of Three.js and DOM — see docs/plans/2026-06-25-rearchitecture-design.md §3.3.
 */

import { applyBarrierResponse, applyCarCollisionResponse, checkWheelContact, applyWheelContactTorque, resolveWheelCollision } from '../physics/collision-response.js';
import { CAR_COLLISION, BARRIER_PROPERTIES } from '../physics/constants.js';
import { getBarrierGrid, queryBarrierSegments } from './barrier-grid.js';

// Reusable candidate-index scratch for the barrier broad-phase (single-threaded sim).
const _barrierCandidates = [];

const DEFAULT_SPHERES = [
  { offset: { x: 1.8, y: 0, z: 0 }, radius: 1.0 },
  { offset: { x: 0, y: 0, z: 0 }, radius: 1.1 },
  { offset: { x: -1.8, y: 0, z: 0 }, radius: 1.0 },
];

// 2D segment-segment intersection for swept (CCD) barrier detection.
// Returns { t, s } where t ∈ [0,1] is the parameter along the sweep path and
// s ∈ [0,1] is the parameter along the barrier segment, or null if no crossing.
function sweepSegmentIntersect(p1x, p1z, p2x, p2z, ax, az, bx, bz) {
  const d1x = p2x - p1x, d1z = p2z - p1z;
  const d2x = bx - ax,   d2z = bz - az;
  const denom = d1x * d2z - d1z * d2x;
  if (Math.abs(denom) < 1e-10) return null; // parallel
  const rxp = p1x - ax, rzp = p1z - az;
  const t = (rzp * d2x - rxp * d2z) / denom;
  const s = (rzp * d1x - rxp * d1z) / denom;
  if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return { t, s };
  return null;
}

const DEFAULT_CHECK_POINTS = [
  { x: 0, z: 0 },
  { x: 2.5, z: 0 },
  { x: -2.5, z: 0 },
  { x: 2.2, z: 0.9 },
  { x: 2.2, z: -0.9 },
];

/**
 * Resolve barrier collisions for one car against pre-built collider `sides`.
 *
 * @param {object} car   physics body (RaceCar duck type: position, angle, _prevPos,
 *                       _prevAngle, applyImpactDamage, getDamageProfile, markWrecked)
 * @param {object} ctx
 *   sides:  Array<{ pts: Point[], loop: boolean }>  collider polylines (caller builds
 *           these so each environment supplies its own set — e.g. browser adds pit-wall
 *           colliders the headless track doesn't build).
 *   now:    number  monotonic ms timestamp (deterministic clock in headless) for the
 *           barrier-damage rate-limiter.
 *   onWallHit({ car, normalSpeedKmh, props, barrierType, contactX, contactZ }):
 *           record the hit / player haptics (per env).
 *   onMajorImpact({ car, props, impactClass, isScraping, normalSpeedKmh,
 *                   tangentSpeedKmh, totalSpeedKmh, impactAngle, barrierDamage }):
 *           called once per rate-limited damage application (browser: wreck + audio).
 *   onSpark({ car, props, nx, nz, normalSpeedKmh, tangentSpeedKmh }):  visual sparks.
 *   All callbacks are optional.
 */
export function checkBarrierCollisionForCar(car, ctx) {
  const sides = ctx.sides;
  if (!sides || sides.length === 0) return;

  const carRadius = CAR_COLLISION ? CAR_COLLISION.BARRIER_SPHERE_RADIUS : 0.8;
  const checkPoints = CAR_COLLISION ? CAR_COLLISION.BARRIER_CHECK_POINTS : DEFAULT_CHECK_POINTS;

  const cos = Math.cos(car.angle);
  const sin = Math.sin(car.angle);

  // Previous-frame state for swept (CCD) check — stored by physics.js each frame.
  const hasPrev = car._prevPos != null;
  const prevCos = hasPrev ? Math.cos(car._prevAngle) : cos;
  const prevSin = hasPrev ? Math.sin(car._prevAngle) : sin;

  // Collect the closest contact per check point so corrections are applied for every
  // penetrating body point — not just the single globally closest one (prevents the
  // rear from clipping through a wall while the nose is already in contact).
  let bestDist = Infinity;
  let bestContact = null;
  const allContacts = [];

  for (const cp of checkPoints) {
    const px = car.position.x + cp.x * cos - cp.z * sin;
    const pz = car.position.z + cp.x * sin + cp.z * cos;

    // Previous world position of this check point (for swept CCD).
    const prevPx = hasPrev ? car._prevPos.x + cp.x * prevCos - cp.z * prevSin : px;
    const prevPz = hasPrev ? car._prevPos.z + cp.x * prevSin + cp.z * prevCos : pz;

    let pointBestDist = Infinity;
    let pointBestContact = null;

    // Broad-phase query AABB: the swept path {prev,cur} of this check point, expanded
    // by carRadius (sphere reach) + a tiny epsilon for float safety. Same for every
    // side. queryBarrierSegments returns a SUPERSET of all segments that could contact,
    // in ascending index order, so the per-segment test below is bit-identical to the
    // old full i=0..n-1 scan — just skipping segments proven unable to touch the car.
    const qMinX = (px < prevPx ? px : prevPx) - carRadius - 1e-3;
    const qMaxX = (px > prevPx ? px : prevPx) + carRadius + 1e-3;
    const qMinZ = (pz < prevPz ? pz : prevPz) - carRadius - 1e-3;
    const qMaxZ = (pz > prevPz ? pz : prevPz) + carRadius + 1e-3;

    for (const side of sides) {
      const polyline = side.pts;
      const n = polyline.length;
      const isLoop = side.loop;
      const grid = getBarrierGrid(polyline, isLoop);
      const candCount = queryBarrierSegments(grid, qMinX, qMinZ, qMaxX, qMaxZ, _barrierCandidates);
      for (let qi = 0; qi < candCount; qi++) {
        const i = _barrierCandidates[qi];
        const A = polyline[i];
        const B = polyline[isLoop ? (i + 1) % n : i + 1];
        if (A.collidable === false || B.collidable === false) continue;

        const abx = B.x - A.x, abz = B.z - A.z;
        const abLenSq = abx * abx + abz * abz;
        if (abLenSq < 0.0001) continue;

        const t = Math.max(0, Math.min(1, ((px - A.x) * abx + (pz - A.z) * abz) / abLenSq));
        const cx = A.x + t * abx;
        const cz = A.z + t * abz;

        const dx = px - cx, dz = pz - cz;
        const dist = Math.sqrt(dx * dx + dz * dz);

        if (dist < carRadius && dist > 0.0001 && dist < pointBestDist) {
          pointBestDist = dist;
          pointBestContact = { px, pz, cx, cz, dx, dz, dist, A, cp, swept: false };
        }

        // Swept CCD: detect if the check-point PATH crossed this segment this frame
        // (catches high-speed tunnelling the sphere check misses).
        if (dist >= carRadius && hasPrev) {
          const hit = sweepSegmentIntersect(prevPx, prevPz, px, pz, A.x, A.z, B.x, B.z);
          if (hit) {
            const barLen = Math.sqrt(abLenSq);
            let snx = -abz / barLen, snz = abx / barLen;
            // Flip so the normal points toward the pre-move (inside-track) side.
            if ((prevPx - A.x) * snx + (prevPz - A.z) * snz < 0) { snx = -snx; snz = -snz; }
            const hitX = prevPx + hit.t * (px - prevPx);
            const hitZ = prevPz + hit.t * (pz - prevPz);
            const sweptEffDist = 0.0001; // small so it wins over any sphere contact
            if (sweptEffDist < pointBestDist) {
              pointBestDist = sweptEffDist;
              pointBestContact = {
                px, pz, cx: hitX, cz: hitZ, dx: snx * 0.0001, dz: snz * 0.0001,
                dist: sweptEffDist, A, cp, swept: true,
                sweepT: hit.t, prevPx, prevPz, sweepNx: snx, sweepNz: snz,
              };
            }
          }
        }
      }
    }

    if (pointBestContact) {
      allContacts.push(pointBestContact);
      if (pointBestDist < bestDist) {
        bestDist = pointBestDist;
        bestContact = pointBestContact;
      }
    }
  }

  if (!bestContact) return;

  // Apply position corrections, then the physics response only for bestContact.
  // Sphere contacts: correct all (multi-body fix). Swept contacts: correct only the
  // earliest crossing (additive swept corrections overshoot and can launch the car
  // through an opposing wall).
  let bestSwept = null;
  for (const c of allContacts) {
    if (c.swept) {
      if (!bestSwept || c.sweepT < bestSwept.sweepT) bestSwept = c;
    } else {
      const nx = c.dx / c.dist, nz = c.dz / c.dist;
      car.position.x += nx * (carRadius - c.dist);
      car.position.z += nz * (carRadius - c.dist);
    }
  }
  if (bestSwept) {
    car.position.x += -(1 - bestSwept.sweepT) * (bestSwept.px - bestSwept.prevPx) + bestSwept.sweepNx * carRadius;
    car.position.z += -(1 - bestSwept.sweepT) * (bestSwept.pz - bestSwept.prevPz) + bestSwept.sweepNz * carRadius;
  }

  let nx, nz, cx, cz;
  if (bestContact.swept) {
    nx = bestContact.sweepNx; nz = bestContact.sweepNz;
    cx = bestContact.cx;       cz = bestContact.cz;
  } else {
    const { dx, dz, dist } = bestContact;
    nx = dx / dist; nz = dz / dist;
    cx = bestContact.cx; cz = bestContact.cz;
  }

  const A = bestContact.A;
  const barrierType = A.type || 1;
  const props = BARRIER_PROPERTIES[barrierType] || BARRIER_PROPERTIES[1];

  // Shared collision response (velocity, angular velocity, RPM).
  const result = applyBarrierResponse(car, { nx, nz, cx, cz }, props);
  if (!result) return;

  const { impactClass, isScraping, normalSpeedKmh, tangentSpeedKmh, totalSpeedKmh,
          impactAngle, impactPoint, barrierDamage } = result;

  if (normalSpeedKmh > 10 && ctx.onWallHit) {
    ctx.onWallHit({ car, normalSpeedKmh, props, barrierType, contactX: bestContact.px, contactZ: bestContact.pz });
  }

  if (barrierDamage > 0.25) {
    const now = ctx.now;
    const damageInterval = isScraping ? 90 : 140;
    const enoughTimePassed = !car._lastBarrierDamageTime || now - car._lastBarrierDamageTime > damageInterval;
    const forceMajorImpact = barrierDamage > 18 || normalSpeedKmh > 70;

    if (enoughTimePassed || forceMajorImpact) {
      car._lastBarrierDamageTime = now;
      car.applyImpactDamage(impactPoint, barrierDamage, 'barrier', totalSpeedKmh, {
        damageOverride: barrierDamage,
        barrierType: props.name,
        impactClass,
        normalSpeedKmh,
        tangentSpeedKmh,
        impactAngle,
        normal: { x: nx, z: nz },
        contactPoint: { x: cx, z: cz },
        scrapeOnly: isScraping && normalSpeedKmh < 14,
      });
      if (ctx.onMajorImpact) {
        ctx.onMajorImpact({ car, props, impactClass, isScraping, normalSpeedKmh,
          tangentSpeedKmh, totalSpeedKmh, impactAngle, barrierDamage });
      }
    }

    if (ctx.onSpark) {
      ctx.onSpark({ car, props, nx, nz, normalSpeedKmh, tangentSpeedKmh });
    }
  }
}

/**
 * Resolve car-to-car collisions among `cars` (multi-sphere + wheel-contact fallback).
 * The detection, separation, shared response, and damage are universal; per-environment
 * bookkeeping (steward reports, hit recording, events, player haptics, debris) is
 * injected via callbacks so headless and browser keep their own (divergent) bookkeeping.
 *
 * @param {Array} cars  physics bodies to test pairwise.
 * @param {object} ctx
 *   onContact({ car1, car2, nx, nz, relSpeed, impactPoint1, impactPoint2 }):
 *           sphere-overlap contact, relSpeed > 10 (record/steward/haptics/debris per env).
 *   onWheelOnlyContact({ car1, car2, nx, nz, relSpeed, impactPoint1, impactPoint2 }):
 *           wheel-only contact (no sphere overlap), relSpeed > 10.
 *   Both callbacks optional. Damage application (relSpeed > 15) is identical across envs
 *   and handled here.
 */
export function checkCarCollisions(cars, ctx = {}) {
  const spheres = CAR_COLLISION ? CAR_COLLISION.SPHERES : DEFAULT_SPHERES;

  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const car1 = cars[i];
      const car2 = cars[j];

      if (car1.isDestroyed || car2.isDestroyed) continue;
      if ((car1.dnf && car1.clearedFromTrack) || (car2.dnf && car2.clearedFromTrack)) continue;

      // Multi-sphere collision detection — check all sphere pairs between the two cars.
      let collisionOccurred = false;
      let bestOverlap = 0;
      let bestNx = 0, bestNz = 0;
      let collisionPoint1 = null, collisionPoint2 = null;

      const cos1 = Math.cos(car1.angle);
      const sin1 = Math.sin(car1.angle);
      const cos2 = Math.cos(car2.angle);
      const sin2 = Math.sin(car2.angle);

      for (const s1 of spheres) {
        const s1x = car1.position.x + s1.offset.x * cos1 - s1.offset.z * sin1;
        const s1z = car1.position.z + s1.offset.x * sin1 + s1.offset.z * cos1;

        for (const s2 of spheres) {
          const s2x = car2.position.x + s2.offset.x * cos2 - s2.offset.z * sin2;
          const s2z = car2.position.z + s2.offset.x * sin2 + s2.offset.z * cos2;

          const dx = s2x - s1x;
          const dz = s2z - s1z;
          const dist = Math.sqrt(dx * dx + dz * dz);
          const minDist = s1.radius + s2.radius;

          if (dist < minDist && dist > 0.001) {
            const overlap = minDist - dist;
            if (overlap > bestOverlap) {
              bestOverlap = overlap;
              bestNx = dx / dist;
              bestNz = dz / dist;
              collisionPoint1 = { x: s1x, z: s1z };
              collisionPoint2 = { x: s2x, z: s2z };
            }
            collisionOccurred = true;
          }
        }
      }

      if (collisionOccurred && bestOverlap > 0) {
        // Separate the cars, then apply the shared response.
        const moveX = bestNx * bestOverlap * 0.5;
        const moveZ = bestNz * bestOverlap * 0.5;
        car1.position.x -= moveX;
        car1.position.z -= moveZ;
        car2.position.x += moveX;
        car2.position.z += moveZ;

        const result = applyCarCollisionResponse(
          car1, car2,
          { nx: bestNx, nz: bestNz },
          { p1: collisionPoint1, p2: collisionPoint2 }
        );

        if (result) {
          const { relSpeed, impactPoint1, impactPoint2 } = result;

          if (relSpeed > 10 && ctx.onContact) {
            ctx.onContact({ car1, car2, nx: bestNx, nz: bestNz, relSpeed, impactPoint1, impactPoint2 });
          }

          if (relSpeed > 15) {
            const damage = Math.min(50, (relSpeed - 15) * 1.0);
            car1.applyImpactDamage(impactPoint1, damage, 'car', relSpeed);
            car2.applyImpactDamage(impactPoint2, damage, 'car', relSpeed);

            // Wheel-to-wheel contact — extra damage and strong rotation.
            const wc = checkWheelContact(car1, car2);
            if (wc) {
              const wheelDamage = damage * 1.5;
              car1.applyImpactDamage(impactPoint1, wheelDamage, 'car', relSpeed);
              car2.applyImpactDamage(impactPoint2, wheelDamage, 'car', relSpeed);
              applyWheelContactTorque(car1, wc.wheel1, { nx: bestNx, nz: bestNz }, relSpeed);
              applyWheelContactTorque(car2, wc.wheel2, { nx: -bestNx, nz: -bestNz }, relSpeed);
            }
          }
        }
      } else {
        const wheelResult = resolveWheelCollision(car1, car2);
        if (wheelResult && wheelResult.relSpeed > 10) {
          if (ctx.onWheelOnlyContact) {
            ctx.onWheelOnlyContact({
              car1, car2, nx: wheelResult.nx, nz: wheelResult.nz,
              relSpeed: wheelResult.relSpeed,
              impactPoint1: wheelResult.impactPoint1, impactPoint2: wheelResult.impactPoint2,
            });
          }

          if (wheelResult.relSpeed > 15) {
            const damage = Math.min(25, (wheelResult.relSpeed - 15) * 0.6);
            car1.applyImpactDamage(wheelResult.impactPoint1, damage, 'car', wheelResult.relSpeed);
            car2.applyImpactDamage(wheelResult.impactPoint2, damage, 'car', wheelResult.relSpeed);
          }
        }
      }
    }
  }
}
