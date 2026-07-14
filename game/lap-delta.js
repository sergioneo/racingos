// Live lap-time delta helpers.
//
// The reference lap is the session-best lap captured in `bestPlayerLapTrace`
// (see game/telemetry.js). Each sample carries `{ distance, t }` where
// `distance` is metres along the racing line and `t` is elapsed seconds into
// that lap. To produce a delta we compare the player's current elapsed time
// against the reference lap's time at the *same track position*, which is what
// makes "-0.003" mean "0.003s ahead of your best lap right here".

/**
 * Convert an absolute racing-line distance into "distance into the lap",
 * relative to where the lap started and wrapped around the lap total.
 *
 * On authored tracks the finish line is not at racing-line distance 0, so a
 * lap's recorded distances wrap (… totalLength → 0 → start). Normalising both
 * the reference samples and the live distance against the same lap-start anchor
 * restores a clean, monotonic 0..totalLength progression.
 *
 * @param {number} distance absolute racing-line distance, in metres.
 * @param {number} startDistance racing-line distance where the lap began.
 * @param {number} totalLength total racing-line length; if falsy, no wrapping.
 * @returns {number} distance into the lap, in metres.
 */
export function toLapDistance(distance, startDistance, totalLength) {
  const offset = distance - startDistance;
  if (!totalLength) return offset;
  return ((offset % totalLength) + totalLength) % totalLength;
}

/**
 * Build a clean, monotonic reference from raw best-lap trace samples.
 *
 * Raw samples wrap when the finish line is not at racing-line distance 0:
 * distance climbs to totalLength, snaps back to 0, climbs again, and
 * completePlayerLapTrace appends a final sample back near the start. Per-sample
 * modulo cannot fix this (the final sample collapses to ~0 and breaks the
 * ascending order). Instead we *unwrap*: each backward jump of about a lap
 * length adds totalLength, producing a single monotonic 0..totalLength ramp.
 *
 * @param {Array<{distance:number,t:number}>} samples raw bestPlayerLapTrace samples.
 * @param {number} totalLength total racing-line length, in metres.
 * @returns {Array<{distance:number,t:number}>} samples with `distance` measured
 *          into the lap, monotonically non-decreasing from 0.
 */
export function buildReferenceSamples(samples, totalLength) {
  if (!Array.isArray(samples) || samples.length < 2) return [];

  const startDistance = samples[0].distance;
  const out = [];
  let offset = 0;
  let prevRaw = startDistance;
  let lastOut = -Infinity;

  for (const s of samples) {
    // A drop of roughly a lap length means the absolute distance wrapped past 0.
    if (totalLength && s.distance < prevRaw - totalLength / 2) {
      offset += totalLength;
    }
    prevRaw = s.distance;

    // Clamp to the running max so residual jitter can't break the ascending order.
    const into = Math.max(lastOut, s.distance + offset - startDistance);
    lastOut = into;
    out.push({ distance: into, t: s.t });
  }

  return out;
}

/**
 * Interpolate the reference lap's elapsed time at a given lap distance.
 *
 * @param {Array<{distance:number,t:number}>} samples reference lap samples,
 *        sorted ascending by distance (as bestPlayerLapTrace.samples are).
 * @param {number} distance current distance along the lap, in metres.
 * @returns {number|null} reference elapsed seconds at `distance`, or null when
 *          there is no usable reference (too few samples, out of range, or a
 *          non-finite distance).
 */
export function lookupReferenceTime(samples, distance) {
  if (!Array.isArray(samples) || samples.length < 2) return null;
  if (!Number.isFinite(distance)) return null;

  const first = samples[0];
  const last = samples[samples.length - 1];
  if (distance < first.distance || distance > last.distance) return null;

  // Binary search for the last sample whose distance is <= `distance`.
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (samples[mid].distance <= distance) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const a = samples[lo];
  if (a.distance === distance || lo === samples.length - 1) return a.t;

  const b = samples[lo + 1];
  const span = b.distance - a.distance;
  if (span <= 0) return a.t;

  const frac = (distance - a.distance) / span;
  return a.t + frac * (b.t - a.t);
}
