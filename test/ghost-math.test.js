#!/usr/bin/env node
// Pure interpolation math for ghost playback: scalar/vector lerp, shortest-path
// angle lerp, Euler(XYZ)->quaternion (matching THREE's convention), and slerp.
import assert from 'node:assert/strict';
import {
  lerp,
  lerpAngle,
  lerpVec3,
  catmullRomVec3,
  quatFromEulerXYZ,
  slerpQuat,
  normalizeQuat,
} from '../ghosts/ghost-math.js';

const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const vecClose = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => close(v, b[i], eps));

// lerp: linear blend, endpoints exact.
{
  assert.equal(lerp(0, 10, 0), 0);
  assert.equal(lerp(0, 10, 1), 10);
  assert.equal(lerp(0, 10, 0.25), 2.5);
  assert.equal(lerp(-4, 4, 0.5), 0);
}

// lerpVec3: component-wise.
{
  assert.ok(vecClose(lerpVec3([0, 0, 0], [2, 4, 6], 0.5), [1, 2, 3]));
  assert.ok(vecClose(lerpVec3([1, 2, 3], [1, 2, 3], 0.7), [1, 2, 3]));
}

// catmullRomVec3: passes through the segment endpoints; equals linear for
// collinear, evenly-spaced points; stays smooth otherwise.
{
  const p0 = [0, 0, 0], p1 = [1, 0, 0], p2 = [2, 0, 0], p3 = [3, 0, 0];
  assert.ok(vecClose(catmullRomVec3(p0, p1, p2, p3, 0), p1));
  assert.ok(vecClose(catmullRomVec3(p0, p1, p2, p3, 1), p2));
  // collinear + uniform -> linear: midpoint is 1.5
  assert.ok(vecClose(catmullRomVec3(p0, p1, p2, p3, 0.5), [1.5, 0, 0]));
  // a curved arrangement still hits the endpoints exactly
  const a = [0, 0, 0], b = [1, 1, 0], c = [2, 1, 0], d = [3, 0, 0];
  assert.ok(vecClose(catmullRomVec3(a, b, c, d, 0), b));
  assert.ok(vecClose(catmullRomVec3(a, b, c, d, 1), c));
}

// lerpAngle: shortest path, wraps across the +/-PI seam.
{
  assert.ok(close(lerpAngle(0, Math.PI / 2, 0.5), Math.PI / 4));
  // from 170deg to -170deg the short way is +20deg through 180, landing at 180deg
  const a = (170 * Math.PI) / 180;
  const b = (-170 * Math.PI) / 180;
  assert.ok(close(lerpAngle(a, b, 0.5), Math.PI) || close(lerpAngle(a, b, 0.5), -Math.PI),
    `expected ~PI, got ${lerpAngle(a, b, 0.5)}`);
}

// quatFromEulerXYZ matches THREE.Quaternion.setFromEuler(order 'XYZ').
{
  // identity
  assert.ok(vecClose(quatFromEulerXYZ(0, 0, 0), [0, 0, 0, 1]));
  // -90deg about Y -> [0, sin(-45), 0, cos(45)]
  const q = quatFromEulerXYZ(0, -Math.PI / 2, 0);
  assert.ok(vecClose(q, [0, -Math.SQRT1_2, 0, Math.SQRT1_2], 1e-6), `got ${q}`);
  // result is unit length
  const len = Math.hypot(...q);
  assert.ok(close(len, 1), `quat not unit: ${len}`);
}

// normalizeQuat returns a unit quaternion.
{
  const q = normalizeQuat([0, 2, 0, 0]);
  assert.ok(vecClose(q, [0, 1, 0, 0]));
  // degenerate zero quaternion falls back to identity rather than NaN.
  assert.ok(vecClose(normalizeQuat([0, 0, 0, 0]), [0, 0, 0, 1]));
}

// slerpQuat: endpoints exact; halfway between identity and 90deg-about-Y is 45deg.
{
  const id = [0, 0, 0, 1];
  const y90 = quatFromEulerXYZ(0, Math.PI / 2, 0);
  assert.ok(vecClose(slerpQuat(id, y90, 0), id, 1e-6));
  assert.ok(vecClose(slerpQuat(id, y90, 1), y90, 1e-6));
  const mid = slerpQuat(id, y90, 0.5);
  const y45 = quatFromEulerXYZ(0, Math.PI / 4, 0);
  assert.ok(vecClose(mid, y45, 1e-6), `slerp mid ${mid} vs ${y45}`);
}

// slerpQuat takes the short way even when the dot product is negative
// (q and -q represent the same rotation).
{
  const id = [0, 0, 0, 1];
  const negId = [0, 0, 0, -1];
  const mid = slerpQuat(id, negId, 0.5);
  // both endpoints are the identity rotation, so any t must stay the identity.
  assert.ok(close(Math.abs(mid[3]), 1, 1e-6) && close(Math.hypot(mid[0], mid[1], mid[2]), 0, 1e-6),
    `expected identity-ish, got ${mid}`);
}

console.log('ghost-math tests passed');
