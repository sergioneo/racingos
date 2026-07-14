// FastF1 telemetry import — parse an uploaded lap JSON into a normalised,
// validated lap record the ghost pipeline can consume.
//
// The files are produced by the user's FastF1 (Python) export: one lap per file,
// shaped as { "tel": { time[], speed[], throttle[], brake[], gear[], rpm[],
// distance[], rel_distance[], x[], y[], z[], dataKey } }. `dataKey` looks like
// "2025-Miami Grand Prix-Qualifying-ANT-19" (year-event-session-driver-lap).
//
// Pure (no THREE/DOM): validation + normalisation only. The coordinate transform
// onto RacingOS world space lives separately (ghost-geo-fit.js).

import { resolveTrackIdFromEvent } from './gp-track-map.js';
import { fitFastF1ToLoop, applyTransform } from './ghost-geo-fit.js';
import { GHOST_FRAME_ENCODING, DEFAULT_SAMPLE_HZ, makeGhostId, makeBucketKey } from './ghost-types.js';

const MIN_SAMPLES = 10;
// Below this average lap speed the "lap" is really an out/in lap or a car sitting
// in the pits — not a benchmark. (Miami flying lap ≈ 222 km/h; an out-lap ≈ 30.)
const MIN_AVG_SPEED_KPH = 40;

const REQUIRED_ARRAYS = ['time', 'speed', 'distance', 'x', 'y'];

/**
 * Split a FastF1 dataKey into its parts. Event names can themselves contain
 * dashes ("Pre-Season Testing"), so anchor on the fixed-shape leading year and
 * trailing session/driver/lap rather than a naive split.
 * @param {string} dataKey
 * @returns {{seasonYear:number, eventName:string, session:string,
 *            driverName:string, lap:number}|null}
 */
function parseDataKey(dataKey) {
  if (typeof dataKey !== 'string') return null;
  const m = dataKey.match(/^(\d{4})-(.+)-([^-]+)-([A-Za-z]{3})-(\d+)$/);
  if (!m) return null;
  return {
    seasonYear: Number(m[1]),
    eventName: m[2],
    session: m[3],
    driverName: m[4].toUpperCase(),
    lap: Number(m[5]),
  };
}

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

/**
 * Parse and validate a FastF1 telemetry file.
 * @param {any} json the parsed file contents ({tel:{...}} or a raw tel object).
 * @returns {{driverName?:string, seasonYear?:number, eventName?:string,
 *            session?:string, lap?:number, trackId:string|null, lapTimeMs:number,
 *            samples:Array<{timeS:number, distance:number, relDistance:number,
 *              x:number, y:number, speedKph:number, throttle:number, brake:number,
 *              gear:number, rpm:number, drs:number}>}}
 * @throws {Error} with a user-facing message when the file is not a usable lap.
 */
export function parseFastF1Telemetry(json) {
  const tel = json && typeof json === 'object' && json.tel && typeof json.tel === 'object'
    ? json.tel
    : json;

  if (!tel || typeof tel !== 'object' || Array.isArray(tel)) {
    throw new Error('Not a valid FastF1 telemetry file.');
  }
  for (const key of REQUIRED_ARRAYS) {
    if (!Array.isArray(tel[key])) {
      throw new Error('Not a valid FastF1 telemetry file.');
    }
  }

  const n = tel.time.length;
  if (n < MIN_SAMPLES) {
    throw new Error('Telemetry lap has too few samples.');
  }
  for (const key of REQUIRED_ARRAYS) {
    if (tel[key].length !== n) {
      throw new Error('Not a valid FastF1 telemetry file.');
    }
  }

  const meta = parseDataKey(tel.dataKey) || {};
  const trackId = resolveTrackIdFromEvent(meta.eventName);

  const num = (arr, i, def = 0) => {
    const v = Number(arr?.[i]);
    return Number.isFinite(v) ? v : def;
  };

  const samples = [];
  for (let i = 0; i < n; i++) {
    samples.push({
      timeS: num(tel.time, i),
      distance: num(tel.distance, i),
      relDistance: num(tel.rel_distance, i),
      x: num(tel.x, i),
      y: num(tel.y, i),
      speedKph: num(tel.speed, i),
      throttle: clamp01(num(tel.throttle, i) / 100),
      brake: num(tel.brake, i) ? 1 : 0,
      gear: Math.round(num(tel.gear, i)),
      rpm: Math.round(num(tel.rpm, i)),
      drs: num(tel.drs, i),
    });
  }

  const distanceSpan = samples[n - 1].distance - samples[0].distance;
  if (!(distanceSpan > 0)) {
    throw new Error('Telemetry has no usable distance data.');
  }

  const lapTimeMs = Math.round((samples[n - 1].timeS - samples[0].timeS) * 1000);
  if (!(lapTimeMs > 0)) {
    throw new Error('Telemetry has no usable time data.');
  }

  const avgSpeedKph = (distanceSpan / (lapTimeMs / 1000)) * 3.6;
  if (avgSpeedKph < MIN_AVG_SPEED_KPH) {
    throw new Error('This does not look like a flying lap (average speed too low).');
  }

  return {
    driverName: meta.driverName,
    seasonYear: meta.seasonYear,
    eventName: meta.eventName,
    session: meta.session,
    lap: meta.lap,
    trackId,
    lapTimeMs,
    samples,
  };
}

/**
 * Resample parsed samples onto a uniform time grid. FastF1 telemetry is sampled
 * irregularly (12–240 ms apart); the ghost playback's Catmull-Rom smoothing
 * assumes ~uniform spacing (recorded ghosts are a fixed rate), so feeding it the
 * raw irregular frames makes the ghost stutter ("freeze then jump"). Uniform
 * resampling by time restores smooth playback.
 * @param {Array} samples parsed samples (ascending timeS)
 * @param {number} hz target rate
 * @returns {Array} resampled samples with timeS on a uniform grid
 */
function resampleSamplesByTime(samples, hz) {
  const n = samples.length;
  const t0 = samples[0].timeS;
  const tEnd = samples[n - 1].timeS;
  const dt = 1 / hz;
  const count = Math.max(2, Math.floor((tEnd - t0) * hz) + 1);
  const out = [];
  let j = 0;
  const lerp = (a, b, f) => a + f * (b - a);
  for (let k = 0; k < count; k++) {
    const tgrid = t0 + k * dt;
    const tq = Math.min(tgrid, tEnd);
    while (j < n - 2 && samples[j + 1].timeS <= tq) j++;
    const a = samples[j];
    const b = samples[Math.min(j + 1, n - 1)];
    const span = b.timeS - a.timeS;
    let f = span > 0 ? (tq - a.timeS) / span : 0;
    f = f < 0 ? 0 : f > 1 ? 1 : f;
    out.push({
      timeS: tgrid, // uniform grid -> uniform tMs downstream
      distance: lerp(a.distance, b.distance, f),
      relDistance: lerp(a.relDistance, b.relDistance, f),
      x: lerp(a.x, b.x, f),
      y: lerp(a.y, b.y, f),
      speedKph: lerp(a.speedKph, b.speedKph, f),
      throttle: lerp(a.throttle, b.throttle, f),
      brake: f < 0.5 ? a.brake : b.brake,
      gear: f < 0.5 ? a.gear : b.gear,
      rpm: Math.round(lerp(a.rpm, b.rpm, f)),
      drs: f < 0.5 ? a.drs : b.drs,
    });
  }
  return out;
}

/** Loop bounding diagonal, to express fit quality as a fraction of track size. */
function loopExtent(loop) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of loop) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
  }
  return Math.hypot(maxX - minX, maxZ - minZ);
}

/**
 * Turn a parsed FastF1 lap into a StoredGhost positioned on the RacingOS track.
 *
 * Fits FastF1's coordinate frame onto the track loop (auto-fit similarity), then
 * transforms every sample to world space. Elevation, orientation and racing-line
 * distance (for the delta) come from injected callbacks so this stays pure. The
 * driver's real line is preserved as residuals of the global fit.
 *
 * @param {ReturnType<typeof parseFastF1Telemetry>} parsed
 * @param {{loop:Array<{x:number,z:number}>, totalLength:number,
 *          getElevationY:(x:number,z:number)=>number,
 *          makeQuaternion:(x:number,z:number,yaw:number)=>number[],
 *          distanceAlongLap:(x:number,z:number)=>number,
 *          compatibility:import('./ghost-types.js').GhostCompatibility,
 *          createdAtMs:number, sampleHz?:number, maxRmseFraction?:number,
 *          idSuffix?:string}} deps
 * @returns {import('./ghost-types.js').StoredGhost}
 * @throws {Error} when the lap cannot be aligned to the track.
 */
export function buildImportedGhostFromParsed(parsed, deps) {
  const {
    loop, totalLength, getElevationY, makeQuaternion, distanceAlongLap,
    compatibility, createdAtMs, sampleHz = DEFAULT_SAMPLE_HZ, maxRmseFraction = 0.05, idSuffix,
  } = deps;

  const native = parsed.samples;
  if (!Array.isArray(native) || native.length < MIN_SAMPLES) {
    throw new Error('Telemetry lap has too few samples.');
  }
  // Resample onto a uniform time grid so playback interpolation stays smooth.
  const samples = resampleSamplesByTime(native, sampleHz);

  const fastf1 = samples.map((s) => ({ relDistance: s.relDistance, x: s.x, y: s.y }));
  const fit = fitFastF1ToLoop({ fastf1, loop });

  // Guard against a lap that clearly isn't this circuit (wrong track / bad file).
  const extent = loopExtent(loop);
  if (!(fit.rmse <= maxRmseFraction * extent)) {
    throw new Error("Couldn't align this lap to the track (wrong circuit?).");
  }

  // World positions for every sample.
  const world = samples.map((s) => {
    const [x, z] = applyTransform(fit.transform, s.x, s.y);
    return { x, z };
  });

  const t0 = samples[0].timeS;
  const frames = samples.map((s, i) => {
    const { x, z } = world[i];
    // Heading from travel direction (yaw convention: forward = (cos,sin) in x,z).
    const next = world[Math.min(i + 1, world.length - 1)];
    const prev = world[Math.max(i - 1, 0)];
    const yaw = Math.atan2(next.z - prev.z, next.x - prev.x);
    const y = getElevationY(x, z);
    return {
      position: [x, y, z],
      quaternion: makeQuaternion(x, z, yaw),
      yaw,
      speedKph: s.speedKph,
      throttle: s.throttle,
      brake: s.brake,
      steer: 0,
      gear: s.gear,
      rpm: s.rpm,
      ersDeploy: false,
      ersBatteryPct: null,
      aeroMode: s.drs ? 'LOW_DRAG_STRAIGHT' : 'STANDARD',
      distanceAlongLapM: distanceAlongLap(x, z),
      normalizedLapProgress: totalLength ? distanceAlongLap(x, z) / totalLength : undefined,
      tMs: Math.max(0, Math.round((s.timeS - t0) * 1000)),
    };
  });

  const compat = { ...compatibility, trackId: parsed.trackId || compatibility.trackId };
  const bucketKey = makeBucketKey({
    trackId: compat.trackId, layoutId: compat.layoutId, carId: compat.carId,
    rulesetVersion: compat.rulesetVersion, weatherPreset: compat.weatherPreset,
  });
  const id = makeGhostId({
    trackId: compat.trackId, carId: compat.carId, lapTimeMs: parsed.lapTimeMs, createdAtMs,
    suffix: idSuffix != null ? idSuffix : `imp-${parsed.driverName || 'x'}-${parsed.lap || 0}`,
  });

  return {
    metadata: {
      id,
      driverName: parsed.driverName,
      seasonYear: parsed.seasonYear,
      source: 'imported',
      createdAtMs,
      lapTimeMs: parsed.lapTimeMs,
      isClean: true,
      compatibility: compat,
      bucketKey,
      frameRateHz: sampleHz,
      frameCount: frames.length,
      trackLengthM: totalLength ?? undefined,
      lapStartDistanceM: frames[0].distanceAlongLapM,
    },
    encoding: GHOST_FRAME_ENCODING,
    frames,
  };
}
