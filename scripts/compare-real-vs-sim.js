import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';

const args = parseArgs(process.argv.slice(2));
const trackId = args.track || 'miami';
const eventName = args.event || 'Miami Grand Prix';
const sessionName = args.session || 'Qualifying';
const driver = args.driver || 'VER';
const lap = Number(args.lap || 17);
const dataRoot = args.dataRoot || '/Users/sergioy/2025-main';
const simPath = args.sim || 'experiments/miami-2025-balanced-headless.json';
const outputPath = args.output || `experiments/${trackId}-real-vs-sim-${driver.toLowerCase()}-lap${lap}.json`;

const realPath = join(dataRoot, eventName, sessionName, driver, `${lap}_tel.json`);
const linePath = join('circuits', `${trackId}-optimized.json`);

const real = loadRealTelemetry(realPath);
const optimized = JSON.parse(readFileSync(linePath, 'utf8'));
const line = buildLineSamples(optimized.racingLine);
const sim = loadSimBestLap(simPath, optimized.racingLine);

const alignment = findBestAlignment(real, line, optimized.racingLine.totalLength);
const windows = buildWindows(dataRoot, eventName, sessionName, optimized.racingLine.totalLength);
const windowComparisons = compareWindows({ real, line, sim, alignment, windows });
const bins = compareBins({ real, line, sim, alignment, binSize: Number(args.binSize || 100) });

const report = {
  schema: 'racingos-real-vs-sim-comparison/v1',
  trackId,
  eventName,
  sessionName,
  driver,
  lap,
  inputs: {
    realPath,
    simPath,
    linePath,
  },
  alignment,
  summary: {
    realLapTimeSeconds: real.lapTime,
    realLengthMeters: real.length,
    lineLapTimeSeconds: line.lapTime,
    lineLengthMeters: optimized.racingLine.totalLength,
    simBestLapSeconds: sim.lapTime,
    simSampleCount: sim.samples.length,
    biggestActualLosses: bins
      .slice()
      .sort((a, b) => a.simActualDeltaKmh - b.simActualDeltaKmh)
      .slice(0, 12),
    biggestLineTargetLosses: bins
      .slice()
      .sort((a, b) => a.lineTargetDeltaKmh - b.lineTargetDeltaKmh)
      .slice(0, 12),
    biggestControllerLosses: bins
      .slice()
      .sort((a, b) => a.controllerVsLineDeltaKmh - b.controllerVsLineDeltaKmh)
      .slice(0, 12),
  },
  windows: windowComparisons,
  bins,
};

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);

printSummary(report, outputPath);

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      result[key] = true;
    } else {
      result[key] = next;
      i++;
    }
  }
  return result;
}

function loadRealTelemetry(path) {
  const data = JSON.parse(readFileSync(path, 'utf8')).tel;
  const samples = [];
  for (let i = 0; i < data.time.length; i++) {
    const time = data.time[i];
    const distance = data.distance[i];
    const speed = data.speed[i];
    if (!Number.isFinite(time) || !Number.isFinite(distance) || !Number.isFinite(speed)) continue;
    samples.push({
      time,
      distance,
      speedKmh: speed,
      throttle: Number(data.throttle?.[i] || 0),
      brake: Number(data.brake?.[i] || 0),
      gear: Number(data.gear?.[i] || 0),
      x: Number(data.x?.[i] || 0),
      y: Number(data.y?.[i] || 0),
      z: Number(data.z?.[i] || 0),
    });
  }
  samples.sort((a, b) => a.distance - b.distance);
  return {
    samples,
    length: samples[samples.length - 1]?.distance || 0,
    lapTime: samples[samples.length - 1]?.time || 0,
  };
}

function buildLineSamples(racingLine) {
  let time = 0;
  const samples = [];
  for (let i = 0; i < racingLine.targetSpeeds.length; i++) {
    const distance = racingLine.cumulativeDistances[i] || 0;
    const speedMps = Math.max(1, racingLine.targetSpeeds[i]);
    samples.push({
      distance,
      time,
      speedKmh: speedMps * 3.6,
      curvature: racingLine.curvatures?.[i] || 0,
      x: racingLine.waypoints[i]?.x || 0,
      z: racingLine.waypoints[i]?.z || 0,
    });
    time += (racingLine.segmentLengths[i] || 0) / speedMps;
  }
  samples.push({
    distance: racingLine.totalLength,
    time,
    speedKmh: samples[0]?.speedKmh || 0,
    curvature: samples[0]?.curvature || 0,
    x: samples[0]?.x || 0,
    z: samples[0]?.z || 0,
  });
  return {
    samples,
    length: racingLine.totalLength,
    lapTime: time,
  };
}

function loadSimBestLap(path, racingLine) {
  const data = JSON.parse(readFileSync(path, 'utf8'));
  const result = data.results?.[0] || {};
  const bestLap = Number(result.bestLap);
  const event = (data.events || [])
    .filter(e => e.type === 'fastest_lap' && Number.isFinite(e.lapTime))
    .sort((a, b) => Math.abs(a.lapTime - bestLap) - Math.abs(b.lapTime - bestLap))[0];
  if (!event) throw new Error(`No fastest_lap event found in ${path}`);

  const startTime = event.time - event.lapTime;
  const endTime = event.time;
  const cumulative = racingLine.cumulativeDistances;
  const totalLength = racingLine.totalLength;
  const raw = [];
  for (const frame of data.telemetry || []) {
    if (frame.time < startTime - 0.5 || frame.time > endTime + 0.5) continue;
    const car = frame.cars?.[0];
    const waypoint = car?.waypoint;
    if (!Number.isInteger(waypoint)) continue;
    raw.push({
      absoluteTime: frame.time,
      rawDistance: cumulative[Math.max(0, Math.min(waypoint, cumulative.length - 1))],
      speedKmh: Number(car.speed || 0),
      targetSpeedKmh: Number(car.targetSpeedKmh || 0),
      lineTargetSpeedKmh: Number(car.lineTargetSpeedKmh || 0),
      brake: Number(car.debug?.finalBrake || 0),
      throttle: Number(car.debug?.throttle || 0),
      deviation: Number(car.debug?.deviation || 0),
      lateralDeviation: Number(car.debug?.latDeviation || 0),
      wheelsOffCount: Number(car.wheelsOffCount || 0),
      allWheelsOut: !!car.allWheelsOut,
    });
  }
  raw.sort((a, b) => a.absoluteTime - b.absoluteTime);

  let offset = 0;
  let previous = null;
  for (const sample of raw) {
    if (previous !== null && sample.rawDistance + offset < previous - totalLength * 0.45) {
      offset += totalLength;
    }
    sample.unwrappedDistance = sample.rawDistance + offset;
    previous = sample.unwrappedDistance;
  }

  const anchor = interpolateByTime(raw, 'unwrappedDistance', startTime);
  const samples = raw
    .map(sample => ({
      ...sample,
      time: sample.absoluteTime - startTime,
      distance: Math.max(0, Math.min(totalLength, sample.unwrappedDistance - anchor)),
    }))
    .filter(sample => sample.time >= 0 && sample.time <= event.lapTime && sample.distance >= 0 && sample.distance <= totalLength)
    .sort((a, b) => a.distance - b.distance);

  return {
    samples,
    lapTime: event.lapTime,
    result,
  };
}

function findBestAlignment(real, line, simLength) {
  const realLength = real.length;
  const realGrid = [];
  for (let d = 0; d < realLength; d += 20) realGrid.push(d);

  let best = { rmseKmh: Infinity, offsetMeters: 0 };
  for (let offset = -800; offset <= 800; offset += 5) {
    let sumSq = 0;
    let count = 0;
    for (const realDistance of realGrid) {
      const simDistance = mapRealToSimDistance(realDistance, realLength, simLength, offset);
      const realSpeed = Math.min(300, interpolate(real.samples, 'speedKmh', realDistance));
      const lineSpeed = Math.min(300, interpolate(line.samples, 'speedKmh', simDistance));
      sumSq += (realSpeed - lineSpeed) ** 2;
      count++;
    }
    const rmseKmh = Math.sqrt(sumSq / Math.max(1, count));
    if (rmseKmh < best.rmseKmh) best = { rmseKmh, offsetMeters: offset };
  }

  return {
    method: 'speed_profile_correlation',
    realLengthMeters: realLength,
    simLengthMeters: simLength,
    offsetMeters: best.offsetMeters,
    rmseKmh: round(best.rmseKmh, 3),
  };
}

function buildWindows(dataRoot, eventName, sessionName, fallbackLength) {
  const cornersPath = join(dataRoot, eventName, sessionName, 'corners.json');
  let corners = null;
  try {
    corners = JSON.parse(readFileSync(cornersPath, 'utf8'));
  } catch {
    return [{ name: 'full_lap', startRealDistance: 0, endRealDistance: fallbackLength }];
  }

  const distances = corners.Distance || [];
  const numbers = corners.CornerNumber || [];
  const windows = [{ name: 'start_to_t1', startRealDistance: 0, endRealDistance: distances[0] || 0 }];
  for (let i = 0; i < distances.length; i++) {
    windows.push({
      name: `t${numbers[i]}_to_t${numbers[i + 1] || 'sf'}`,
      startRealDistance: distances[i],
      endRealDistance: distances[i + 1] || fallbackLength,
    });
  }
  return windows.filter(w => w.endRealDistance > w.startRealDistance);
}

function compareWindows({ real, line, sim, alignment, windows }) {
  return windows.map(window => {
    const startSim = mapRealToSimDistance(
      window.startRealDistance,
      real.length,
      alignment.simLengthMeters,
      alignment.offsetMeters,
    );
    const endSim = mapRealToSimDistance(
      window.endRealDistance,
      real.length,
      alignment.simLengthMeters,
      alignment.offsetMeters,
    );
    const realStats = summarizeSegment(real.samples, window.startRealDistance, window.endRealDistance);
    const lineStats = summarizeSegmentCircular(line.samples, startSim, endSim, alignment.simLengthMeters);
    const simStats = summarizeSegmentCircular(sim.samples, startSim, endSim, alignment.simLengthMeters);
    return {
      ...window,
      startSimDistance: round(startSim, 1),
      endSimDistance: round(endSim, 1),
      real: realStats,
      lineTarget: lineStats,
      sim: simStats,
      deltas: {
        simActualTimeSeconds: round((simStats?.timeSeconds || 0) - (realStats?.timeSeconds || 0), 3),
        lineTargetTimeSeconds: round((lineStats?.timeSeconds || 0) - (realStats?.timeSeconds || 0), 3),
        simActualAvgKmh: round((simStats?.avgSpeedKmh || 0) - (realStats?.avgSpeedKmh || 0), 1),
        lineTargetAvgKmh: round((lineStats?.avgSpeedKmh || 0) - (realStats?.avgSpeedKmh || 0), 1),
      },
    };
  });
}

function compareBins({ real, line, sim, alignment, binSize }) {
  const bins = [];
  for (let start = 0; start + binSize <= real.length; start += binSize) {
    const end = Math.min(real.length, start + binSize);
    const startSim = mapRealToSimDistance(start, real.length, alignment.simLengthMeters, alignment.offsetMeters);
    const endSim = mapRealToSimDistance(end, real.length, alignment.simLengthMeters, alignment.offsetMeters);
    const realStats = summarizeSegment(real.samples, start, end);
    const lineStats = summarizeSegmentCircular(line.samples, startSim, endSim, alignment.simLengthMeters);
    const simStats = summarizeSegmentCircular(sim.samples, startSim, endSim, alignment.simLengthMeters);
    if (!realStats || !lineStats || !simStats) continue;
    bins.push({
      startRealDistance: start,
      endRealDistance: end,
      startSimDistance: round(startSim, 1),
      endSimDistance: round(endSim, 1),
      realAvgKmh: realStats.avgSpeedKmh,
      lineTargetAvgKmh: lineStats.avgSpeedKmh,
      simControllerTargetAvgKmh: simStats.avgTargetSpeedKmh,
      simActualAvgKmh: simStats.avgSpeedKmh,
      lineTargetDeltaKmh: round(lineStats.avgSpeedKmh - realStats.avgSpeedKmh, 1),
      simActualDeltaKmh: round(simStats.avgSpeedKmh - realStats.avgSpeedKmh, 1),
      controllerVsLineDeltaKmh: round(simStats.avgTargetSpeedKmh - lineStats.avgSpeedKmh, 1),
      simBrakeAverage: simStats.avgBrake,
      simThrottleAverage: simStats.avgThrottle,
      simMaxDeviationMeters: simStats.maxDeviationMeters,
      simWheelsOffSamples: simStats.wheelsOffSamples,
      simAllWheelsOutSamples: simStats.allWheelsOutSamples,
    });
  }
  return bins;
}

function mapRealToSimDistance(realDistance, realLength, simLength, offset) {
  const scaled = realDistance * simLength / realLength + offset;
  return wrapDistance(scaled, simLength);
}

function summarizeSegment(samples, start, end) {
  const values = samples.filter(sample => sample.distance >= start && sample.distance <= end);
  if (values.length < 1 || end <= start) return null;
  const startTime = interpolate(samples, 'time', start);
  const endTime = interpolate(samples, 'time', end);
  const timeSeconds = Math.max(0.001, endTime - startTime);
  const speeds = [
    interpolate(samples, 'speedKmh', start),
    interpolate(samples, 'speedKmh', end),
    ...values.map(sample => sample.speedKmh),
  ];
  return {
    timeSeconds: round(timeSeconds, 3),
    avgSpeedKmh: round((end - start) / timeSeconds * 3.6, 1),
    minSpeedKmh: round(Math.min(...speeds), 1),
    maxSpeedKmh: round(Math.max(...speeds), 1),
    avgThrottle: round(average(values.map(sample => sample.throttle || 0)), 3),
    brakeSampleRate: round(values.filter(sample => sample.brake).length / values.length, 3),
  };
}

function summarizeSegmentCircular(samples, start, end, totalLength) {
  const extended = end >= start ? samples : extendCircularSamples(samples, totalLength);
  const segmentEnd = end >= start ? end : end + totalLength;
  const values = extended.filter(sample => sample.distance >= start && sample.distance <= segmentEnd);
  if (values.length < 1 || segmentEnd <= start) return null;
  const startTime = interpolate(extended, 'time', start);
  const endTime = interpolate(extended, 'time', segmentEnd);
  const timeSeconds = Math.max(0.001, endTime - startTime);
  const speeds = [
    interpolate(extended, 'speedKmh', start),
    interpolate(extended, 'speedKmh', segmentEnd),
    ...values.map(sample => sample.speedKmh),
  ];
  return {
    timeSeconds: round(timeSeconds, 3),
    avgSpeedKmh: round((segmentEnd - start) / timeSeconds * 3.6, 1),
    minSpeedKmh: round(Math.min(...speeds), 1),
    maxSpeedKmh: round(Math.max(...speeds), 1),
    avgTargetSpeedKmh: round(average(values.map(sample => sample.targetSpeedKmh ?? sample.speedKmh)), 1),
    avgLineTargetSpeedKmh: round(average(values.map(sample => sample.lineTargetSpeedKmh ?? sample.speedKmh)), 1),
    avgThrottle: round(average(values.map(sample => sample.throttle || 0)), 3),
    avgBrake: round(average(values.map(sample => sample.brake || 0)), 3),
    maxDeviationMeters: round(Math.max(...values.map(sample => sample.deviation || 0)), 2),
    wheelsOffSamples: values.filter(sample => (sample.wheelsOffCount || 0) > 0).length,
    allWheelsOutSamples: values.filter(sample => sample.allWheelsOut).length,
  };
}

function interpolate(samples, key, distance) {
  if (distance <= samples[0].distance) return samples[0][key] || 0;
  if (distance >= samples[samples.length - 1].distance) return samples[samples.length - 1][key] || 0;

  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].distance < distance) lo = mid;
    else hi = mid;
  }

  const a = samples[lo];
  const b = samples[hi];
  const span = Math.max(0.001, b.distance - a.distance);
  const t = Math.max(0, Math.min(1, (distance - a.distance) / span));
  return (a[key] || 0) + ((b[key] || 0) - (a[key] || 0)) * t;
}

function interpolateByTime(samples, key, time) {
  if (!samples.length) return 0;
  if (time <= samples[0].absoluteTime) return samples[0][key] || 0;
  if (time >= samples[samples.length - 1].absoluteTime) return samples[samples.length - 1][key] || 0;

  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].absoluteTime < time) lo = mid;
    else hi = mid;
  }

  const a = samples[lo];
  const b = samples[hi];
  const span = Math.max(0.001, b.absoluteTime - a.absoluteTime);
  const t = Math.max(0, Math.min(1, (time - a.absoluteTime) / span));
  return (a[key] || 0) + ((b[key] || 0) - (a[key] || 0)) * t;
}

function extendCircularSamples(samples, totalLength) {
  const lapTime = samples[samples.length - 1].time - samples[0].time;
  return [
    ...samples,
    ...samples.map(sample => ({
      ...sample,
      distance: sample.distance + totalLength,
      time: sample.time + lapTime,
    })),
  ].sort((a, b) => a.distance - b.distance);
}

function wrapDistance(distance, totalLength) {
  return ((distance % totalLength) + totalLength) % totalLength;
}

function average(values) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value, decimals = 0) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function printSummary(report, path) {
  console.log(`Wrote ${path}`);
  console.log(`Alignment offset: ${report.alignment.offsetMeters}m, RMSE ${report.alignment.rmseKmh} km/h`);
  console.log(
    `Lap times: real ${report.summary.realLapTimeSeconds.toFixed(3)}s, ` +
    `line ${report.summary.lineLapTimeSeconds.toFixed(3)}s, ` +
    `sim ${report.summary.simBestLapSeconds.toFixed(3)}s`
  );

  console.log('\nBiggest sim actual losses vs real:');
  for (const bin of report.summary.biggestActualLosses.slice(0, 8)) {
    console.log(
      `${bin.startRealDistance}-${bin.endRealDistance}m: ` +
      `real ${bin.realAvgKmh} km/h, sim ${bin.simActualAvgKmh} km/h ` +
      `(${bin.simActualDeltaKmh} km/h), line ${bin.lineTargetAvgKmh} km/h`
    );
  }

  console.log('\nBiggest controller target cuts vs line:');
  for (const bin of report.summary.biggestControllerLosses.slice(0, 8)) {
    console.log(
      `${bin.startRealDistance}-${bin.endRealDistance}m: ` +
      `line ${bin.lineTargetAvgKmh} km/h, controller ${bin.simControllerTargetAvgKmh} km/h ` +
      `(${bin.controllerVsLineDeltaKmh} km/h), brake ${bin.simBrakeAverage}`
    );
  }
}
