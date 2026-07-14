// Promote a clean headless trace into a candidate optimized racing line.
//
// This is intentionally conservative: by default it writes a candidate file
// instead of replacing circuits/<track>-optimized.json. Use --apply only after
// validating the candidate with headless mode.

import { copyFileSync, readFileSync, writeFileSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
  classifyWaypointCorners,
  computeLocalCurvature,
  computeSpeedProfile,
  evaluateLine,
} from './ai/index.js';
import { CircuitLoader } from './circuit-loader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const options = {
    blend: 0.25,
    maxMove: 2.0,
    maxTraceOffset: 8.0,
    minWall: 3.5,
    minSpeed: 20,
    maxDeviation: 8.0,
    minPromotedWaypoints: 50,
    dryRun: false,
    apply: false,
    allowDirty: false,
    force: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);

    if (['dryRun', 'apply', 'allowDirty', 'force'].includes(key)) {
      options[key] = true;
      continue;
    }

    const value = argv[++i];
    if (value === undefined) {
      throw new Error(`Missing value for --${key}`);
    }
    const numeric = Number(value);
    options[key] = Number.isFinite(numeric) && value.trim() !== '' ? numeric : value;
  }

  return options;
}

function usage() {
  console.log(`Usage:
  node promote-trace-to-line.js --track <track-id> --trace <trace.json> [options]

Options:
  --output <path>          Output path. Default: circuits/<track>-optimized.trace-candidate.json
  --apply                  Write circuits/<track>-optimized.json instead of a candidate file
                           Creates circuits/<track>-optimized.pre-trace-promote-<timestamp>.json first
  --dryRun                 Analyze and evaluate without writing
  --blend <0..1>           Fraction of trace movement to apply. Default: 0.25
  --maxMove <meters>       Maximum waypoint movement after blending. Default: 2.0
  --maxTraceOffset <m>     Ignore trace points farther than this from current line. Default: 8.0
  --minWall <meters>       Ignore samples too close to barriers. Default: 3.5
  --minSpeed <km/h>        Ignore very slow/recovery samples. Default: 20
  --maxDeviation <meters>  Ignore samples too far from current racing line. Default: 8.0
  --allowDirty             Allow traces with wall hits or rescues
  --force                  With --apply, allow worse offline evaluation scores

Examples:
  node promote-trace-to-line.js --track miami --trace sim-results/miami-trace.json --dryRun
  node promote-trace-to-line.js --track miami --trace sim-results/miami-trace.json
  node promote-trace-to-line.js --track miami --trace sim-results/miami-trace.json --apply
`);
}

function pointToSegmentDist(px, pz, ax, az, bx, bz) {
  const abx = bx - ax, abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 0.0001) {
    const dx = px - ax, dz = pz - az;
    return Math.sqrt(dx * dx + dz * dz);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  const cx = ax + t * abx, cz = az + t * abz;
  const dx = px - cx, dz = pz - cz;
  return Math.sqrt(dx * dx + dz * dz);
}

function findClosestBarrierDist(px, pz, barriers) {
  if (!barriers) return Infinity;
  let best = Infinity;
  for (const side of [barriers.left, barriers.right]) {
    const n = side.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const dist = pointToSegmentDist(px, pz, side[i].x, side[i].z, side[j].x, side[j].z);
      if (dist < best) best = dist;
    }
  }
  return best;
}

function recomputeSegmentLengths(waypoints) {
  const n = waypoints.length;
  const segmentLengths = new Float64Array(n);
  let totalLength = 0;
  for (let i = 0; i < n; i++) {
    const a = waypoints[i];
    const b = waypoints[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    segmentLengths[i] = len;
    totalLength += len;
  }
  return { segmentLengths, totalLength };
}

function recomputeCumulativeDistances(segmentLengths) {
  const cumulativeDistances = new Float64Array(segmentLengths.length + 1);
  for (let i = 0; i < segmentLengths.length; i++) {
    cumulativeDistances[i + 1] = cumulativeDistances[i] + segmentLengths[i];
  }
  return cumulativeDistances;
}

function buildWaypointMeta(waypoints, curvatures, barriers) {
  const n = waypoints.length;
  const waypointMeta = new Array(n);
  for (let i = 0; i < n; i++) {
    const barrierDist = findClosestBarrierDist(waypoints[i].x, waypoints[i].z, barriers);
    const wallRisk = Math.max(0, Math.min(1, (10 - barrierDist) / 7));
    let maxCurvAhead = 0;
    for (let k = 0; k < 20; k++) {
      maxCurvAhead = Math.max(maxCurvAhead, Math.abs(curvatures[(i + k) % n] || 0));
    }
    waypointMeta[i] = {
      barrierDist,
      wallRisk,
      noOvertake: wallRisk > 0.5 || maxCurvAhead > 0.008 || barrierDist < 7,
    };
  }
  return waypointMeta;
}

function cleanSample(car, options) {
  const debug = car.debug || {};
  if (debug.recoveryMode) return false;
  if (car.surface === 'grass') return false;
  if ((car.speed || 0) < options.minSpeed) return false;
  if (Number.isFinite(debug.nearestBarrierDist) && debug.nearestBarrierDist < options.minWall) return false;
  if (Number.isFinite(debug.deviation) && debug.deviation > options.maxDeviation) return false;
  return true;
}

function chooseLap(trace) {
  const lapsCompleted = trace.results?.[0]?.laps ?? 0;
  const samplesByLap = new Map();
  for (const snap of trace.telemetry || []) {
    const car = snap.cars?.[0];
    if (!car) continue;
    samplesByLap.set(car.lap, (samplesByLap.get(car.lap) || 0) + 1);
  }

  if (lapsCompleted > 0 && samplesByLap.has(lapsCompleted - 1)) {
    return lapsCompleted - 1;
  }

  let bestLap = 0;
  let bestCount = -1;
  for (const [lap, count] of samplesByLap) {
    if (count > bestCount) {
      bestLap = lap;
      bestCount = count;
    }
  }
  return bestLap;
}

function addAggregate(aggregates, waypoint, x, z, speedKmh) {
  const agg = aggregates[waypoint];
  agg.x += x;
  agg.z += z;
  agg.speed += speedKmh;
  agg.count++;
}

function buildTraceAggregates(trace, racingLine, options) {
  const n = racingLine.waypoints.length;
  const selectedLap = chooseLap(trace);
  const aggregates = Array.from({ length: n }, () => ({ x: 0, z: 0, speed: 0, count: 0 }));

  const samples = [];
  for (const snap of trace.telemetry || []) {
    const car = snap.cars?.[0];
    if (!car || car.lap !== selectedLap) continue;
    if (!cleanSample(car, options)) continue;
    samples.push({
      time: snap.time,
      waypoint: car.waypoint,
      x: car.x,
      z: car.z,
      speed: car.speed || 0,
    });
  }

  for (const sample of samples) {
    if (sample.waypoint >= 0 && sample.waypoint < n) {
      addAggregate(aggregates, sample.waypoint, sample.x, sample.z, sample.speed);
    }
  }

  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    if (b.waypoint <= a.waypoint) continue;
    const delta = b.waypoint - a.waypoint;
    if (delta > 80) continue;

    for (let wp = a.waypoint + 1; wp < b.waypoint; wp++) {
      const t = (wp - a.waypoint) / delta;
      addAggregate(
        aggregates,
        wp,
        a.x + (b.x - a.x) * t,
        a.z + (b.z - a.z) * t,
        a.speed + (b.speed - a.speed) * t
      );
    }
  }

  return { aggregates, selectedLap, cleanSamples: samples.length };
}

function promoteWaypoints(racingLine, aggregates, options) {
  const waypoints = racingLine.waypoints.map(p => ({ x: p.x, z: p.z }));
  const promoted = new Uint8Array(waypoints.length);
  let moved = 0;
  let totalMove = 0;
  let maxMove = 0;

  for (let i = 0; i < waypoints.length; i++) {
    const agg = aggregates[i];
    if (agg.count === 0) continue;

    const traceX = agg.x / agg.count;
    const traceZ = agg.z / agg.count;
    const old = waypoints[i];
    const traceOffset = Math.hypot(traceX - old.x, traceZ - old.z);
    if (traceOffset > options.maxTraceOffset) continue;

    const rawMoveX = (traceX - old.x) * options.blend;
    const rawMoveZ = (traceZ - old.z) * options.blend;
    const rawMove = Math.hypot(rawMoveX, rawMoveZ);
    if (rawMove <= 0.0001) continue;

    const scale = rawMove > options.maxMove ? options.maxMove / rawMove : 1;
    const moveX = rawMoveX * scale;
    const moveZ = rawMoveZ * scale;

    old.x += moveX;
    old.z += moveZ;
    promoted[i] = 1;
    moved++;
    const appliedMove = Math.hypot(moveX, moveZ);
    totalMove += appliedMove;
    if (appliedMove > maxMove) maxMove = appliedMove;
  }

  return {
    waypoints,
    promoted,
    stats: {
      moved,
      avgMove: moved > 0 ? totalMove / moved : 0,
      maxMove,
    },
  };
}

async function loadLayout(trackId) {
  const loader = new CircuitLoader();
  const trackPath = join(__dirname, 'circuits', `${trackId}.geojson`);
  if (!existsSync(trackPath)) throw new Error(`Track not found: ${trackPath}`);

  const geojsonData = JSON.parse(readFileSync(trackPath, 'utf8'));
  const trackData = loader.parseGeoJSON(geojsonData);
  trackData.properties = trackData.properties || {};
  trackData.properties.trackId = trackId;
  const streetTracks = new Set(['jeddah', 'miami', 'monaco', 'baku', 'singapore', 'vegas']);
  trackData.properties.trackType = trackData.properties.trackType ||
    (streetTracks.has(trackId) ? 'street' : 'permanent');

  return loader.buildTrackLayout(trackData, { add() {} });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!options.track || !options.trace) {
    usage();
    process.exit(options.track || options.trace ? 1 : 0);
  }

  const trackId = options.track;
  const tracePath = options.trace;
  const inputPath = options.input || join(__dirname, 'circuits', `${trackId}-optimized.json`);
  const outputPath = options.apply
    ? inputPath
    : (options.output || join(__dirname, 'circuits', `${trackId}-optimized.trace-candidate.json`));

  const trace = JSON.parse(readFileSync(tracePath, 'utf8'));
  if (trace.track && trace.track !== trackId) {
    throw new Error(`Trace track mismatch: trace=${trace.track}, requested=${trackId}`);
  }

  const result = trace.results?.[0];
  const dirty = (result?.wallHits || 0) > 0 || (result?.rescues || 0) > 0;
  if (dirty && !options.allowDirty) {
    throw new Error('Trace has wall hits or rescues. Re-run with --allowDirty to promote anyway.');
  }

  const optimized = JSON.parse(readFileSync(inputPath, 'utf8'));
  const racingLine = optimized.racingLine;
  const layout = await loadLayout(trackId);
  const trackLimits = { leftPoints: layout.leftPoints, rightPoints: layout.rightPoints };

  const { aggregates, selectedLap, cleanSamples } = buildTraceAggregates(trace, racingLine, options);
  const promotion = promoteWaypoints(racingLine, aggregates, options);
  if (promotion.stats.moved < options.minPromotedWaypoints) {
    throw new Error(
      `Only ${promotion.stats.moved} waypoints passed promotion filters; ` +
      `minimum is ${options.minPromotedWaypoints}.`
    );
  }

  const signedCurvatures = computeLocalCurvature(promotion.waypoints, promotion.waypoints.length);
  const curvatures = Float64Array.from(signedCurvatures, c => Math.abs(c));
  const { segmentLengths, totalLength } = recomputeSegmentLengths(promotion.waypoints);
  const cumulativeDistances = recomputeCumulativeDistances(segmentLengths);
  const targetSpeeds = computeSpeedProfile(promotion.waypoints, curvatures, segmentLengths);
  const waypointMeta = buildWaypointMeta(promotion.waypoints, curvatures, layout.barrierColliders);
  classifyWaypointCorners(waypointMeta, curvatures, signedCurvatures, segmentLengths);

  const candidateLine = {
    waypoints: promotion.waypoints,
    segmentLengths,
    cumulativeDistances,
    totalLength,
    targetSpeeds,
    curvatures,
    signedCurvatures,
    waypointMeta,
  };

  const baselineEval = evaluateLine(racingLine, layout.barrierColliders, null, { trackLimits });
  const candidateEval = evaluateLine(candidateLine, layout.barrierColliders, null, { trackLimits });
  const improved = candidateEval.totalScore <= baselineEval.totalScore;

  const outputData = {
    metadata: {
      ...optimized.metadata,
      trackId,
      generatedAt: new Date().toISOString(),
      promotedFromTrace: tracePath,
      promotedLap: selectedLap,
      promotion: {
        blend: options.blend,
        maxMove: options.maxMove,
        maxTraceOffset: options.maxTraceOffset,
        minWall: options.minWall,
        minSpeed: options.minSpeed,
        maxDeviation: options.maxDeviation,
        cleanSamples,
        movedWaypoints: promotion.stats.moved,
        avgMove: promotion.stats.avgMove,
        maxMove: promotion.stats.maxMove,
        baselineScore: baselineEval.totalScore,
        candidateScore: candidateEval.totalScore,
      },
      waypointCount: promotion.waypoints.length,
      totalLength,
    },
    performance: {
      optimizedLapTime: candidateEval.lapTime,
      avgSpeed: candidateEval.avgSpeed,
      maxSpeed: candidateEval.maxSpeed,
      minSpeed: candidateEval.minSpeed,
      penalties: candidateEval.penalties,
      baselineLapTime: baselineEval.lapTime,
      baselineScore: baselineEval.totalScore,
      candidateScore: candidateEval.totalScore,
    },
    racingLine: {
      waypoints: candidateLine.waypoints,
      segmentLengths: Array.from(candidateLine.segmentLengths),
      cumulativeDistances: Array.from(candidateLine.cumulativeDistances),
      totalLength: candidateLine.totalLength,
      targetSpeeds: Array.from(candidateLine.targetSpeeds),
      curvatures: Array.from(candidateLine.curvatures),
      signedCurvatures: Array.from(candidateLine.signedCurvatures),
      waypointMeta: candidateLine.waypointMeta,
    },
  };

  console.log(`Trace: ${tracePath}`);
  console.log(`Track: ${trackId}, selected lap: ${selectedLap}, clean samples: ${cleanSamples}`);
  console.log(`Moved waypoints: ${promotion.stats.moved}/${promotion.waypoints.length}`);
  console.log(`Average move: ${promotion.stats.avgMove.toFixed(3)}m, max move: ${promotion.stats.maxMove.toFixed(3)}m`);
  console.log(`Baseline offline lap: ${baselineEval.lapTime.toFixed(3)}s, score: ${baselineEval.totalScore.toFixed(3)}`);
  console.log(`Candidate offline lap: ${candidateEval.lapTime.toFixed(3)}s, score: ${candidateEval.totalScore.toFixed(3)}`);

  if (options.apply && !improved && !options.force) {
    throw new Error('Candidate offline score is worse than baseline. Use --force to apply anyway.');
  }

  if (options.dryRun) {
    console.log('Dry run: no file written.');
    return;
  }

  if (options.apply) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupPath = join(__dirname, 'circuits', `${trackId}-optimized.pre-trace-promote-${stamp}.json`);
    copyFileSync(inputPath, backupPath);
    console.log(`Backup saved to: ${backupPath}`);
  }

  writeFileSync(outputPath, JSON.stringify(outputData));
  console.log(`Saved ${options.apply ? 'optimized line' : 'candidate'} to: ${outputPath}`);
  if (!options.apply) {
    console.log('Validate with headless before applying this candidate.');
  }
}

main().catch(err => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
