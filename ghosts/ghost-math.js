// Pure interpolation math for ghost playback.
//
// THREE-free by design so the recorder/playback pipeline can be unit-tested in
// plain Node. Quaternion conventions match three.js (Euler order 'XYZ',
// XYZW component order) so a baked quaternion can be applied directly to a
// THREE.Object3D via `group.quaternion.set(...)`.

/**
 * Linear interpolation between two scalars.
 * @param {number} a
 * @param {number} b
 * @param {number} t fraction in [0,1] (not clamped)
 * @returns {number}
 */
export function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Interpolate between two angles (radians) along the shortest arc, so a blend
 * across the +/-PI seam does not spin the long way round.
 * @param {number} a radians
 * @param {number} b radians
 * @param {number} t fraction in [0,1]
 * @returns {number} radians
 */
export function lerpAngle(a, b, t) {
  const TWO_PI = Math.PI * 2;
  let delta = (b - a) % TWO_PI;
  if (delta > Math.PI) delta -= TWO_PI;
  if (delta < -Math.PI) delta += TWO_PI;
  return a + delta * t;
}

function catmullRom1(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/**
 * Uniform Catmull-Rom interpolation of an [x,y,z] point on the segment p1->p2,
 * using neighbours p0 and p3 for the tangents. The resulting path passes through
 * every sample and is C1-continuous (no velocity kink at sample boundaries), so
 * a ghost replayed from sparse samples moves smoothly instead of faceting. For
 * collinear, evenly-spaced points it reduces to plain linear interpolation.
 * @param {[number,number,number]} p0
 * @param {[number,number,number]} p1 segment start (t=0)
 * @param {[number,number,number]} p2 segment end (t=1)
 * @param {[number,number,number]} p3
 * @param {number} t fraction in [0,1]
 * @returns {[number,number,number]}
 */
export function catmullRomVec3(p0, p1, p2, p3, t) {
  return [
    catmullRom1(p0[0], p1[0], p2[0], p3[0], t),
    catmullRom1(p0[1], p1[1], p2[1], p3[1], t),
    catmullRom1(p0[2], p1[2], p2[2], p3[2], t),
  ];
}

/**
 * Component-wise lerp of two [x,y,z] vectors.
 * @param {[number,number,number]} a
 * @param {[number,number,number]} b
 * @param {number} t
 * @returns {[number,number,number]}
 */
export function lerpVec3(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * Normalise a quaternion to unit length. A degenerate zero quaternion falls
 * back to identity rather than producing NaNs.
 * @param {[number,number,number,number]} q [x,y,z,w]
 * @returns {[number,number,number,number]}
 */
export function normalizeQuat(q) {
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  if (len === 0 || !Number.isFinite(len)) return [0, 0, 0, 1];
  const inv = 1 / len;
  return [q[0] * inv, q[1] * inv, q[2] * inv, q[3] * inv];
}

/**
 * Euler angles (radians, intrinsic order 'XYZ') -> unit quaternion [x,y,z,w].
 * Matches THREE.Quaternion.prototype.setFromEuler with order 'XYZ', so the
 * result can be fed straight into a THREE.Object3D quaternion.
 * @param {number} x pitch about X
 * @param {number} y yaw about Y
 * @param {number} z roll about Z
 * @returns {[number,number,number,number]}
 */
export function quatFromEulerXYZ(x, y, z) {
  const c1 = Math.cos(x / 2);
  const c2 = Math.cos(y / 2);
  const c3 = Math.cos(z / 2);
  const s1 = Math.sin(x / 2);
  const s2 = Math.sin(y / 2);
  const s3 = Math.sin(z / 2);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

/**
 * Spherical linear interpolation between two unit quaternions [x,y,z,w].
 * Takes the shortest arc (flips one operand when their dot product is negative,
 * since q and -q encode the same rotation) and falls back to normalised lerp
 * for nearly-parallel inputs to avoid division by ~0.
 * @param {[number,number,number,number]} qa
 * @param {[number,number,number,number]} qb
 * @param {number} t fraction in [0,1]
 * @returns {[number,number,number,number]} unit quaternion
 */
export function slerpQuat(qa, qb, t) {
  if (t <= 0) return [qa[0], qa[1], qa[2], qa[3]];
  if (t >= 1) return [qb[0], qb[1], qb[2], qb[3]];

  let [ax, ay, az, aw] = qa;
  let [bx, by, bz, bw] = qb;

  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
    dot = -dot;
  }

  // Nearly parallel: linear interpolate then renormalise (numerically safe).
  if (dot > 0.9995) {
    return normalizeQuat([
      ax + (bx - ax) * t,
      ay + (by - ay) * t,
      az + (bz - az) * t,
      aw + (bw - aw) * t,
    ]);
  }

  const theta0 = Math.acos(dot);
  const sinTheta0 = Math.sin(theta0);
  const theta = theta0 * t;
  const s0 = Math.sin(theta0 - theta) / sinTheta0;
  const s1 = Math.sin(theta) / sinTheta0;

  return [
    ax * s0 + bx * s1,
    ay * s0 + by * s1,
    az * s0 + bz * s1,
    aw * s0 + bw * s1,
  ];
}
