// ghost-geo-fit — align a FastF1 lap's own coordinate frame onto a RacingOS
// track loop with a 2D similarity transform (uniform scale + rotation +
// translation, plus optional reflection).
//
// FastF1 position data (x,y) lives in the circuit's reference frame (arbitrary
// origin, orientation, units, and handedness). RacingOS waypoints are world
// metres. Both are the SAME closed loop parameterised by arc length, so we can
// recover the transform automatically — no manual per-track calibration:
//
//   1. Sample both loops at equal normalised arc positions to get correspondences
//      (searching the phase offset — where FastF1 distance=0 lands on our lap —
//      and the reflection/handedness).
//   2. Solve the best-fit similarity in closed form (Umeyama, 2D closed form).
//
// A 4-DOF similarity cannot absorb local lateral deviations, so the driver's
// real line survives as residuals of the global fit. Pure (THREE/DOM-free).

/**
 * Closed-form best-fit 2D similarity mapping src -> dst (least squares over
 * corresponding points): finds scale s, rotation θ and translation t minimising
 * Σ‖s·R·srcᵢ + t − dstᵢ‖². Proper rotation only (no reflection).
 * @param {Array<{x:number,y:number}>} src
 * @param {Array<{x:number,y:number}>} dst  (same length as src)
 * @returns {{scale:number, m:[number,number,number,number], t:[number,number]}}
 *          m is the row-major 2x2 (scale·rotation); apply with applyTransform.
 */
export function solveSimilarity2D(src, dst) {
  const n = Math.min(src.length, dst.length);
  let msx = 0, msy = 0, mdx = 0, mdy = 0;
  for (let i = 0; i < n; i++) {
    msx += src[i].x; msy += src[i].y;
    mdx += dst[i].x; mdy += dst[i].y;
  }
  msx /= n; msy /= n; mdx /= n; mdy /= n;

  let a = 0; // Σ (p·q)
  let b = 0; // Σ (p × q)
  let varSrc = 0;
  for (let i = 0; i < n; i++) {
    const px = src[i].x - msx, py = src[i].y - msy;
    const qx = dst[i].x - mdx, qy = dst[i].y - mdy;
    a += px * qx + py * qy;
    b += px * qy - py * qx;
    varSrc += px * px + py * py;
  }

  const denom = Math.hypot(a, b);
  const cos = denom > 0 ? a / denom : 1;
  const sin = denom > 0 ? b / denom : 0;
  const scale = varSrc > 0 ? denom / varSrc : 1;

  // m = scale * R, R = [[cos,-sin],[sin,cos]]
  const m = [scale * cos, -scale * sin, scale * sin, scale * cos];
  const t = [mdx - (m[0] * msx + m[1] * msy), mdy - (m[2] * msx + m[3] * msy)];
  return { scale, m, t };
}

/**
 * Apply a fitted transform to a point.
 * @param {{m:number[], t:number[]}} transform
 * @param {number} x
 * @param {number} y
 * @returns {[number,number]}
 */
export function applyTransform(transform, x, y) {
  const { m, t } = transform;
  return [m[0] * x + m[1] * y + t[0], m[2] * x + m[3] * y + t[1]];
}

/** RMSE of a transform over corresponding point arrays. */
function rmseOf(transform, src, dst) {
  const n = Math.min(src.length, dst.length);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const [X, Y] = applyTransform(transform, src[i].x, src[i].y);
    const dx = X - dst[i].x, dy = Y - dst[i].y;
    sum += dx * dx + dy * dy;
  }
  return Math.sqrt(sum / n);
}

/** Interpolate a value on an ascending-key sample list (clamped at the ends). */
function interpAscending(keys, valsX, valsY, u) {
  const n = keys.length;
  if (u <= keys[0]) return [valsX[0], valsY[0]];
  if (u >= keys[n - 1]) return [valsX[n - 1], valsY[n - 1]];
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (keys[mid] <= u) lo = mid; else hi = mid - 1;
  }
  const k0 = keys[lo], k1 = keys[lo + 1];
  const f = k1 > k0 ? (u - k0) / (k1 - k0) : 0;
  return [valsX[lo] + f * (valsX[lo + 1] - valsX[lo]), valsY[lo] + f * (valsY[lo + 1] - valsY[lo])];
}

/** Cumulative + total arc length of a closed loop of {x,z} points. */
function loopArcLengths(loop) {
  const n = loop.length;
  const cum = new Array(n);
  let acc = 0;
  cum[0] = 0;
  for (let i = 1; i < n; i++) {
    acc += Math.hypot(loop[i].x - loop[i - 1].x, loop[i].z - loop[i - 1].z);
    cum[i] = acc;
  }
  const total = acc + Math.hypot(loop[0].x - loop[n - 1].x, loop[0].z - loop[n - 1].z);
  return { cum, total };
}

/**
 * Fit a FastF1 trace onto a RacingOS track loop.
 *
 * @param {{fastf1:Array<{relDistance:number,x:number,y:number}>,
 *          loop:Array<{x:number,z:number}>, samples?:number}} p
 *   fastf1 — samples with normalised lap progress (relDistance, ascending) and
 *            FastF1 (x,y); loop — RacingOS waypoints (x,z), closed.
 * @returns {{transform:{scale:number,m:number[],t:number[]}, rmse:number,
 *            reflected:boolean, phase:number}}
 */
export function fitFastF1ToLoop({ fastf1, loop, samples = 180 }) {
  if (!Array.isArray(fastf1) || fastf1.length < 3 || !Array.isArray(loop) || loop.length < 3) {
    throw new Error('Not enough points to align the lap to the track.');
  }

  // FastF1 interpolation keyed on relDistance (normalise to its own [0,1] span
  // so a lap that ends at 0.998 still spans the full parameter range).
  const relKeys = fastf1.map((f) => f.relDistance);
  const rMin = relKeys[0];
  const rSpan = relKeys[relKeys.length - 1] - rMin || 1;
  const ffKeys = relKeys.map((r) => (r - rMin) / rSpan);
  const ffX = fastf1.map((f) => f.x);
  const ffY = fastf1.map((f) => f.y);

  // Loop interpolation keyed on normalised cumulative distance, with a wrap point
  // appended so v in [0,1) interpolates across the finish seam.
  const { cum, total } = loopArcLengths(loop);
  const loopKeys = cum.map((c) => c / total).concat(1);
  const loopX = loop.map((p) => p.x).concat(loop[0].x);
  const loopZ = loop.map((p) => p.z).concat(loop[0].z);
  const loopAtNorm = (v) => {
    const w = ((v % 1) + 1) % 1;
    return interpAscending(loopKeys, loopX, loopZ, w);
  };

  const K = samples;
  const ffAt = (u, reflect) => {
    const [x, y] = interpAscending(ffKeys, ffX, ffY, u);
    return { x: reflect ? -x : x, y };
  };

  const evalFit = (phase, reflect) => {
    const src = [];
    const dst = [];
    for (let k = 0; k < K; k++) {
      const u = k / K;
      src.push(ffAt(u, reflect));
      const [lx, lz] = loopAtNorm(u + phase);
      dst.push({ x: lx, y: lz });
    }
    const transform = solveSimilarity2D(src, dst);
    return { transform, rmse: rmseOf(transform, src, dst), src, dst };
  };

  let best = null;
  for (const reflect of [false, true]) {
    // Coarse phase sweep.
    const COARSE = 72;
    for (let i = 0; i < COARSE; i++) {
      const phase = i / COARSE;
      const r = evalFit(phase, reflect);
      if (!best || r.rmse < best.rmse) best = { ...r, phase, reflected: reflect };
    }
  }

  // Fine refinement around the best coarse phase (same reflection).
  const step = 1 / 72;
  for (let i = -10; i <= 10; i++) {
    const phase = best.phase + (i / 10) * step;
    const r = evalFit(phase, best.reflected);
    if (r.rmse < best.rmse) best = { ...r, phase: ((phase % 1) + 1) % 1, reflected: best.reflected };
  }

  // The fit was solved on reflected (negated-x) input; fold that reflection into
  // the matrix so applyTransform works on raw FastF1 (x,y). M·[−x,y] == M'·[x,y]
  // where M' negates the first column.
  let transform = best.transform;
  if (best.reflected) {
    const m = transform.m;
    transform = { scale: transform.scale, m: [-m[0], m[1], -m[2], m[3]], t: transform.t };
  }

  return { transform, rmse: best.rmse, reflected: best.reflected, phase: best.phase };
}
