import { readFileSync, writeFileSync } from 'fs';
import { spawnSync } from 'child_process';
import { join } from 'path';

const OUT_DIR = process.env.RACINGOS_AUDIT_DIR || '/private/tmp';
const TRACK = 'miami';
const DRIVER = process.env.RACINGOS_AUDIT_DRIVER || 'JMO';
const OUTPUT_PREFIX = join(OUT_DIR, 'racingos-miami-pace');

const WINDOWS = [
  ['Start/T1 approach', 0, 245],
  ['T1-T3 complex', 245, 560],
  ['T3-T4 flat run', 560, 1025],
  ['T4-T8 esses', 1025, 1425],
  ['T8-T10 fast bend/run', 1425, 2600],
  ['T10-T11 straight/brake', 2600, 3105],
  ['T11-T16 slow complex', 3105, 3650],
  ['Back straight', 3650, 4700],
  ['Final hairpin complex', 4700, 5250],
  ['Final exit/SF', 5250, Infinity],
];

const MODES = [
  { id: 'normal', diagnosticMode: 'normal' },
  { id: 'max-attack', diagnosticMode: 'maxAttack' },
  { id: 'line-ghost', diagnosticMode: 'lineGhost' },
  { id: 'normal-no-kerb-volumes', diagnosticMode: 'normal', disableKerbVolumes: true },
];

function runHeadless(mode) {
  const output = `${OUTPUT_PREFIX}-${mode.id}.json`;
  const args = [
    'headless.js',
    '--track', TRACK,
    '--aiCount', '1',
    '--driver', DRIVER,
    '--maxLaps', '3',
    '--benchmarkMode', 'true',
    '--debugTelemetry', 'true',
    '--weather', 'clear',
    '--tireCompound', 'SOFT',
    '--fuelLoad', '5',
    '--damageMode', 'none',
    '--diagnosticMode', mode.diagnosticMode,
    '--output', output,
  ];
  if (mode.disableKerbVolumes) args.push('--disableKerbVolumes', 'true');

  const result = spawnSync('node', args, {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (result.status !== 0) {
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    throw new Error(`headless ${mode.id} failed`);
  }

  return {
    output,
    stdout: result.stdout,
    data: JSON.parse(readFileSync(output, 'utf8')),
  };
}

function buildDistances(racingLine) {
  const waypoints = racingLine.waypoints;
  const cumulative = [0];
  for (let i = 1; i < waypoints.length; i++) {
    const prev = waypoints[i - 1];
    const cur = waypoints[i];
    cumulative[i] = cumulative[i - 1] + Math.hypot(cur.x - prev.x, cur.z - prev.z);
  }
  const last = waypoints[waypoints.length - 1];
  const first = waypoints[0];
  const total = cumulative[cumulative.length - 1] + Math.hypot(first.x - last.x, first.z - last.z);
  return { cumulative, total };
}

function average(samples, fn) {
  const values = samples.map(fn).filter(Number.isFinite);
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function minimum(samples, fn) {
  const values = samples.map(fn).filter(Number.isFinite);
  return values.length ? Math.min(...values) : null;
}

function computeSectorTimes(lapSamples, sectorSplits) {
  if (!sectorSplits || sectorSplits.length < 2) return null;
  const sorted = [...sectorSplits].sort((a, b) => a.distance - b.distance);
  const s2Dist = sorted[0].distance;
  const s3Dist = sorted[1].distance;

  if (lapSamples.length === 0) return null;
  const lapStartTime = lapSamples[0].time;
  const lapEndTime = lapSamples[lapSamples.length - 1].time;

  let s2Time = null;
  let s3Time = null;
  for (let i = 1; i < lapSamples.length; i++) {
    const prev = lapSamples[i - 1];
    const cur = lapSamples[i];
    if (s2Time === null && prev.distance < s2Dist && cur.distance >= s2Dist) {
      s2Time = cur.time;
    }
    if (s3Time === null && prev.distance < s3Dist && cur.distance >= s3Dist) {
      s3Time = cur.time;
    }
  }

  if (s2Time === null || s3Time === null) return null;
  return {
    s1: s2Time - lapStartTime,
    s2: s3Time - s2Time,
    s3: lapEndTime - s3Time,
  };
}

function summarizeRun(run, racingLine, distances, sectorSplits) {
  const result = run.data.results[0];
  const lapEvents = run.data.events
    .filter(event => event.type === 'fastest_lap' && event.driver === result.driver)
    .sort((a, b) => a.lapTime - b.lapTime);
  const bestEvent = lapEvents[0] || null;
  const bestLapEnd = bestEvent?.time ?? run.data.duration;
  const bestLapStart = bestEvent ? bestEvent.time - bestEvent.lapTime : 0;
  const lapSamples = run.data.telemetry
    .map(frame => {
      const car = frame.cars[0];
      return {
        time: frame.time,
        car,
        distance: distances.cumulative[car.waypoint] ?? 0,
      };
    })
    .filter(sample => sample.time >= bestLapStart && sample.time <= bestLapEnd);

  const windows = WINDOWS.map(([name, start, end]) => {
    const effectiveEnd = Number.isFinite(end) ? end : distances.total;
    const samples = lapSamples.filter(sample => sample.distance >= start && sample.distance < effectiveEnd);
    return {
      name,
      samples: samples.length,
      avgActualKmh: average(samples, s => s.car.speed),
      avgTargetKmh: average(samples, s => s.car.targetSpeedKmh),
      avgLineKmh: average(samples, s => s.car.lineTargetSpeedKmh),
      minActualKmh: minimum(samples, s => s.car.speed),
      avgThrottle: average(samples, s => s.car.debug?.throttle),
      avgBrake: average(samples, s => s.car.debug?.brake),
      avgLateralErrorM: average(samples, s => Math.abs(s.car.debug?.lateralError ?? 0)),
      steerSaturationPct: average(samples, s => s.car.debug?.steerSaturated ? 100 : 0),
      wallEmergencyPct: average(samples, s => s.car.debug?.throttleStages?.wallEmergency ? 100 : 0),
      wheelsOffPct: average(samples, s => s.car.wheelsOffCount > 0 ? 100 : 0),
      stageLossKmh: summarizeStageLoss(samples),
    };
  });

  // Also use headless-computed bestLapSectors if available (more accurate than telemetry interpolation)
  const headlessSectors = run.data.results?.[0]?.bestLapSectors || null;
  const telemetrySectors = computeSectorTimes(lapSamples, sectorSplits);
  const sectorTimes = headlessSectors || telemetrySectors;

  return {
    id: run.id,
    output: run.output,
    bestLap: result.bestLap,
    maxSpeed: result.maxSpeed,
    wallHits: result.wallHits || 0,
    rescues: result.rescues || 0,
    carCollisions: result.carCollisions || 0,
    sectorTimes,
    windows,
  };
}

function summarizeStageLoss(samples) {
  const keys = [
    'afterBrakingLookahead',
    'afterCornerType',
    'afterWallProximity',
    'afterCurrentTurnLimit',
    'afterDeviation',
    'afterRecovery',
    'afterRiskPace',
    'afterCornerEntry',
    'afterSkill',
    'afterRuntimeFloor',
    'afterWetCap',
    'afterTraffic',
    'afterFlags',
    'afterGradient',
  ];
  const losses = {};
  for (const key of keys) {
    losses[key] = average(samples, sample => {
      const stages = sample.car.debug?.targetSpeedStagesKmh;
      if (!stages || !Number.isFinite(stages.initial) || !Number.isFinite(stages[key])) return NaN;
      return stages[key] - stages.initial;
    });
  }
  return losses;
}

function round(value, digits = 1) {
  return Number.isFinite(value) ? +value.toFixed(digits) : null;
}

function printable(summary) {
  return {
    ...summary,
    sectorTimes: summary.sectorTimes
      ? { s1: round(summary.sectorTimes.s1, 3), s2: round(summary.sectorTimes.s2, 3), s3: round(summary.sectorTimes.s3, 3) }
      : null,
    windows: summary.windows.map(window => ({
      ...window,
      avgActualKmh: round(window.avgActualKmh),
      avgTargetKmh: round(window.avgTargetKmh),
      avgLineKmh: round(window.avgLineKmh),
      minActualKmh: round(window.minActualKmh),
      avgThrottle: round(window.avgThrottle, 2),
      avgBrake: round(window.avgBrake, 2),
      avgLateralErrorM: round(window.avgLateralErrorM, 2),
      steerSaturationPct: round(window.steerSaturationPct, 0),
      wallEmergencyPct: round(window.wallEmergencyPct, 0),
      wheelsOffPct: round(window.wheelsOffPct, 0),
      stageLossKmh: Object.fromEntries(
        Object.entries(window.stageLossKmh).map(([key, value]) => [key, round(value)])
      ),
    })),
  };
}

const optimizedData = JSON.parse(readFileSync('circuits/miami-optimized.json', 'utf8'));
const optimized = optimizedData.racingLine;
const distances = buildDistances(optimized);
const sectorSplits = optimizedData.performance?.sectorTimes?.splits || null;
const runs = [];

for (const mode of MODES) {
  console.log(`Running ${mode.id}...`);
  const run = runHeadless(mode);
  runs.push({ ...run, id: mode.id });
}

const summary = {
  track: TRACK,
  driver: DRIVER,
  baseline: {
    tireCompound: 'SOFT',
    fuelLoadKg: 5,
    weather: 'clear',
    theoreticalLap: optimizedData.performance.optimizedLapTime,
    sectorTimes: optimizedData.performance?.sectorTimes
      ? { s1: round(optimizedData.performance.sectorTimes.s1, 3), s2: round(optimizedData.performance.sectorTimes.s2, 3), s3: round(optimizedData.performance.sectorTimes.s3, 3) }
      : null,
  },
  runs: runs.map(run => printable(summarizeRun(run, optimized, distances, sectorSplits))),
};

const summaryPath = `${OUTPUT_PREFIX}-summary.json`;
writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({
  summaryPath,
  runs: summary.runs.map(run => ({
    id: run.id,
    bestLap: round(run.bestLap, 3),
    maxSpeed: round(run.maxSpeed, 1),
    wallHits: run.wallHits,
    rescues: run.rescues,
    output: run.output,
  })),
}, null, 2));
