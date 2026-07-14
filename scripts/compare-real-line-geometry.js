import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { CircuitLoader } from '../circuit-loader.js';

const args = parseArgs(process.argv.slice(2));
const trackId = args.track || 'miami';
const eventName = args.event || 'Miami Grand Prix';
const sessionName = args.session || 'Qualifying';
const dataRoot = args.dataRoot || '/Users/sergioy/2025';
const linePath = args.line || join('circuits', `${trackId}-optimized.json`);
const outputPath = args.output || join('analysis', `${trackId}-real-line-geometry.json`);
const csvPath = args.csv || outputPath.replace(/\.json$/i, '.bins.csv');
const binSize = Number(args.binSize || 100);
const sampleSpacing = Number(args.sampleSpacing || 10);
const fitSpacing = Number(args.fitSpacing || 25);
const offsetSearch = Number(args.offsetSearch || 800);
const offsetStep = Number(args.offsetStep || 5);
const anchorWindowStart = Number(args.anchorWindowStart || 0);
const anchorWindowEnd = Number(args.anchorWindowEnd || 900);
const drivers = String(args.drivers || args.driver || 'VER,NOR,ANT,PIA,RUS')
  .split(',')
  .map(value => value.trim().toUpperCase())
  .filter(Boolean);

const optimized = JSON.parse(readFileSync(linePath, 'utf8'));
const racingLine = optimized.racingLine;
const line = buildLine(racingLine);
const centerline = buildCenterline(trackId);
const skippedDrivers = [];
const reports = drivers
  .map(driver => {
    try {
      return compareDriver(driver);
    } catch (error) {
      skippedDrivers.push({ driver, reason: error.message });
      return null;
    }
  })
  .filter(Boolean);

const report = {
  schema: 'racingos-real-line-geometry-comparison/v1',
  trackId,
  eventName,
  sessionName,
  generatedAt: new Date().toISOString(),
  inputs: {
    dataRoot,
    linePath,
    drivers,
  },
  skippedDrivers,
  line: {
    totalLength: line.totalLength,
    waypointCount: line.points.length,
    theoreticalLapTimeSeconds: round(line.lapTime, 3),
  },
  drivers: reports,
  consensus: buildConsensus(reports),
};

mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
writeFileSync(csvPath, buildCsv(reports));
printSummary(report, outputPath, csvPath);

function compareDriver(driver) {
  const lapInfo = findBestLap(driver);
  const realPath = join(dataRoot, eventName, sessionName, driver, `${lapInfo.lap}_tel.json`);
  const real = loadRealTelemetry(realPath);
  const alignment = findBestSpeedAlignment(real, line);
  const anchors = buildAnchorReport(real, line, alignment);
  const fit = fitTrackMapToLine(real, line, alignment);
  const samples = buildComparisonSamples(real, line, alignment, fit);
  const bins = buildBins(samples, binSize);

  return {
    driver,
    team: lapInfo.team,
    lap: lapInfo.lap,
    lapTimeSeconds: round(real.lapTime, 3),
    realLengthMeters: round(real.length, 3),
    sourcePath: realPath,
    alignment,
    anchors,
    transform: fit.summary,
    summary: summarizeDriver(samples, bins, real),
    bins,
    samples: resampleSamples(samples, sampleSpacing),
  };
}

function findBestLap(driver) {
  const driversPath = join(dataRoot, eventName, sessionName, 'drivers.json');
  const driverMeta = JSON.parse(readFileSync(driversPath, 'utf8')).drivers
    .find(item => item.driver === driver) || {};
  const lapPath = join(dataRoot, eventName, sessionName, driver, 'laptimes.json');
  const laps = JSON.parse(readFileSync(lapPath, 'utf8'));
  const candidates = [];
  for (let i = 0; i < laps.lap.length; i++) {
    const time = laps.time[i];
    if (!Number.isFinite(time)) continue;
    if (laps.del?.[i]) continue;
    if (laps.status && laps.status[i] !== '1') continue;
    const sessionPart = laps.qs?.[i] || '';
    const rank = sessionPart === 'Q3' ? 0 : sessionPart === 'Q2' ? 1 : 2;
    candidates.push({
      lap: laps.lap[i],
      time,
      sessionPart,
      rank,
    });
  }
  candidates.sort((a, b) => a.rank - b.rank || a.time - b.time);
  const best = candidates.find(candidate => hasUsableTelemetry(driver, candidate.lap));
  if (!best) throw new Error(`No valid qualifying lap found for ${driver}`);
  return {
    ...best,
    team: driverMeta.team || '',
  };
}

function hasUsableTelemetry(driver, lap) {
  const path = join(dataRoot, eventName, sessionName, driver, `${lap}_tel.json`);
  try {
    const data = JSON.parse(readFileSync(path, 'utf8')).tel;
    if (!Array.isArray(data.distance) || data.distance.length < 100) return false;
    const distanceMax = Math.max(...data.distance.filter(Number.isFinite));
    const nonZeroMapSamples = (data.x || []).filter((x, index) =>
      Number.isFinite(x) &&
      Number.isFinite(data.y?.[index]) &&
      (Math.abs(x) > 0.001 || Math.abs(data.y[index]) > 0.001)
    ).length;
    return distanceMax > 1000 && nonZeroMapSamples > 100;
  } catch {
    return false;
  }
}

function loadRealTelemetry(path) {
  const data = JSON.parse(readFileSync(path, 'utf8')).tel;
  const samples = [];
  for (let i = 0; i < data.time.length; i++) {
    const time = data.time[i];
    const distance = data.distance[i];
    const speed = data.speed[i];
    const mapX = data.x?.[i];
    const mapY = data.y?.[i];
    if (
      !Number.isFinite(time) ||
      !Number.isFinite(distance) ||
      !Number.isFinite(speed) ||
      !Number.isFinite(mapX) ||
      !Number.isFinite(mapY)
    ) {
      continue;
    }
    samples.push({
      time,
      distance,
      speedKmh: speed,
      throttle: Number(data.throttle?.[i] || 0),
      brake: Number(data.brake?.[i] || 0),
      gear: Number(data.gear?.[i] || 0),
      mapX: Number(mapX),
      mapY: Number(mapY),
      elevation: Number(data.z?.[i] || 0),
    });
  }
  samples.sort((a, b) => a.distance - b.distance);
  return {
    samples,
    length: samples[samples.length - 1]?.distance || 0,
    lapTime: samples[samples.length - 1]?.time || 0,
  };
}

function buildLine(racingLineData) {
  const points = racingLineData.waypoints.map((point, index) => ({
    distance: racingLineData.cumulativeDistances[index] || 0,
    x: point.x,
    z: point.z,
    speedKmh: (racingLineData.targetSpeeds[index] || 0) * 3.6,
    curvature: racingLineData.curvatures?.[index] || 0,
  }));
  const totalLength = racingLineData.totalLength;
  const segmentLengths = racingLineData.segmentLengths || [];
  let lapTime = 0;
  for (let i = 0; i < segmentLengths.length; i++) {
    lapTime += (segmentLengths[i] || 0) / Math.max(1, racingLineData.targetSpeeds[i] || 1);
  }

  return {
    points,
    totalLength,
    lapTime,
  };
}

function findBestSpeedAlignment(real, lineData) {
  const grid = [];
  for (let d = 0; d < real.length; d += 20) grid.push(d);

  let best = { rmseKmh: Infinity, offsetMeters: 0 };
  for (let offset = -offsetSearch; offset <= offsetSearch; offset += offsetStep) {
    let sumSq = 0;
    let count = 0;
    for (const realDistance of grid) {
      const simDistance = mapRealToSimDistance(realDistance, real.length, lineData.totalLength, offset);
      const realSpeed = Math.min(360, interpolate(real.samples, 'speedKmh', realDistance));
      const lineSpeed = Math.min(360, sampleLine(lineData, simDistance).speedKmh);
      sumSq += (realSpeed - lineSpeed) ** 2;
      count++;
    }
    const rmseKmh = Math.sqrt(sumSq / Math.max(1, count));
    if (rmseKmh < best.rmseKmh) best = { rmseKmh, offsetMeters: offset };
  }

  return {
    method: 'speed_profile_correlation',
    realLengthMeters: round(real.length, 3),
    simLengthMeters: round(lineData.totalLength, 3),
    offsetMeters: best.offsetMeters,
    rmseKmh: round(best.rmseKmh, 3),
  };
}

function buildAnchorReport(real, lineData, alignment) {
  const realAnchors = detectRealAnchors(real, anchorWindowStart, Math.min(anchorWindowEnd, real.length));
  const lineAnchors = detectLineAnchors(lineData, anchorWindowStart, Math.min(anchorWindowEnd, lineData.totalLength));

  const mappedRealAnchors = Object.fromEntries(Object.entries(realAnchors).map(([key, anchor]) => [
    key,
    anchor ? {
      ...anchor,
      mappedSimDistance: round(mapRealToSimDistance(anchor.distance, real.length, lineData.totalLength, alignment.offsetMeters), 1),
    } : null,
  ]));

  const mappedLineAnchors = Object.fromEntries(Object.entries(lineAnchors).map(([key, anchor]) => [
    key,
    anchor ? {
      ...anchor,
      mappedRealDistance: round(mapSimToRealDistance(anchor.distance, real.length, lineData.totalLength, alignment.offsetMeters), 1),
    } : null,
  ]));

  const paired = {
    firstBrakeToLineCurvaturePeak: anchorDelta(mappedRealAnchors.firstBrake, mappedLineAnchors.peakCurvature),
    minSpeedToLineMinSpeed: anchorDelta(mappedRealAnchors.minSpeed, mappedLineAnchors.minSpeed),
    realCurvaturePeakToLineCurvaturePeak: anchorDelta(mappedRealAnchors.peakCurvature, mappedLineAnchors.peakCurvature),
  };

  return {
    window: {
      startMeters: anchorWindowStart,
      endMeters: anchorWindowEnd,
      note: 'Anchors are detected inside this opening-distance window before applying distance alignment.',
    },
    distanceMapping: {
      realToSim: 'simDistance = realDistance * simLength / realLength + offsetMeters',
      simToReal: 'realDistance = (simDistance - offsetMeters) * realLength / simLength',
      offsetMeters: alignment.offsetMeters,
    },
    real: mappedRealAnchors,
    line: mappedLineAnchors,
    paired,
  };
}

function detectRealAnchors(real, start, end) {
  const samples = real.samples.filter(sample => sample.distance >= start && sample.distance <= end);
  const firstBrake = samples.find(sample => sample.brake > 0.1) || null;
  const minSpeedWindowStart = firstBrake ? firstBrake.distance : start;
  const minSpeedWindowEnd = firstBrake ? Math.min(end, firstBrake.distance + 260) : end;
  const minSpeedSamples = samples.filter(sample =>
    sample.distance >= minSpeedWindowStart &&
    sample.distance <= minSpeedWindowEnd
  );
  const curvatureSamples = computeRealCurvatureSamples(samples);

  return {
    firstBrake: firstBrake ? realAnchor(firstBrake, { type: 'first_brake' }) : null,
    minSpeed: minBy(minSpeedSamples, sample => sample.speedKmh, sample => realAnchor(sample, { type: 'min_speed' })),
    peakCurvature: maxBy(curvatureSamples, sample => sample.curvature, sample => realAnchor(sample, {
      type: 'peak_curvature',
      curvature: round(sample.curvature, 5),
    })),
  };
}

function detectLineAnchors(lineData, start, end) {
  const samples = [];
  for (let distance = start; distance <= end; distance += 5) {
    const sample = sampleLine(lineData, distance);
    samples.push(sample);
  }

  return {
    minSpeed: minBy(samples, sample => sample.speedKmh, sample => lineAnchor(sample, { type: 'min_speed' })),
    peakCurvature: maxBy(samples, sample => Math.abs(sample.curvature), sample => lineAnchor(sample, {
      type: 'peak_curvature',
      curvature: round(sample.curvature, 5),
    })),
  };
}

function computeRealCurvatureSamples(samples) {
  const result = [];
  for (let i = 2; i < samples.length - 2; i++) {
    const prev = samples[i - 2];
    const current = samples[i];
    const next = samples[i + 2];
    const h1 = Math.atan2(current.mapY - prev.mapY, current.mapX - prev.mapX);
    const h2 = Math.atan2(next.mapY - current.mapY, next.mapX - current.mapX);
    const ds = Math.max(0.001, next.distance - prev.distance);
    result.push({
      ...current,
      curvature: Math.abs(normalizeAngle(h2 - h1)) / ds,
    });
  }
  return result;
}

function realAnchor(sample, extra = {}) {
  return {
    ...extra,
    distance: round(sample.distance, 1),
    time: round(sample.time, 3),
    speedKmh: round(sample.speedKmh, 1),
    throttle: round(sample.throttle, 1),
    brake: round(sample.brake, 3),
  };
}

function lineAnchor(sample, extra = {}) {
  return {
    ...extra,
    distance: round(sample.distance, 1),
    speedKmh: round(sample.speedKmh, 1),
  };
}

function anchorDelta(realAnchorValue, lineAnchorValue) {
  if (!realAnchorValue || !lineAnchorValue) return null;
  return {
    realDistance: realAnchorValue.distance,
    mappedSimDistance: realAnchorValue.mappedSimDistance,
    lineDistance: lineAnchorValue.distance,
    deltaMeters: round(realAnchorValue.mappedSimDistance - lineAnchorValue.distance, 1),
  };
}

function fitTrackMapToLine(real, lineData, alignment) {
  const pairs = [];
  for (let d = 0; d <= real.length; d += fitSpacing) {
    const source = sampleReal(real, d);
    const targetDistance = mapRealToSimDistance(d, real.length, lineData.totalLength, alignment.offsetMeters);
    const target = sampleLine(lineData, targetDistance);
    pairs.push({
      source: { x: source.mapX, y: source.mapY },
      target: { x: target.x, y: target.z },
    });
  }

  const candidates = [
    { flipX: false, flipY: false },
    { flipX: true, flipY: false },
    { flipX: false, flipY: true },
    { flipX: true, flipY: true },
  ].map(options => {
    const transformedPairs = pairs.map(pair => ({
      source: {
        x: options.flipX ? -pair.source.x : pair.source.x,
        y: options.flipY ? -pair.source.y : pair.source.y,
      },
      target: pair.target,
    }));
    return {
      ...options,
      ...fitSimilarity(transformedPairs),
    };
  }).sort((a, b) => a.rmse - b.rmse);

  const best = candidates[0];
  return {
    ...best,
    summary: {
      method: '2d_similarity_transform',
      sourceAxes: 'FastF1 x/y track-map coordinates',
      targetAxes: 'RacingOS world x/z coordinates',
      fitPointCount: pairs.length,
      flipX: best.flipX,
      flipY: best.flipY,
      scale: round(best.scale, 6),
      rotationRadians: round(best.rotation, 6),
      rotationDegrees: round(best.rotation * 180 / Math.PI, 3),
      translateX: round(best.translateX, 3),
      translateZ: round(best.translateY, 3),
      rmseMeters: round(best.rmse, 3),
      maxErrorMeters: round(best.maxError, 3),
      candidateRmseMeters: candidates.map(candidate => ({
        flipX: candidate.flipX,
        flipY: candidate.flipY,
        rmse: round(candidate.rmse, 3),
      })),
    },
  };
}

function fitSimilarity(pairs) {
  const n = pairs.length;
  const sourceMean = meanPoint(pairs.map(pair => pair.source));
  const targetMean = meanPoint(pairs.map(pair => pair.target));
  let a = 0;
  let b = 0;
  let denom = 0;
  for (const pair of pairs) {
    const sx = pair.source.x - sourceMean.x;
    const sy = pair.source.y - sourceMean.y;
    const tx = pair.target.x - targetMean.x;
    const ty = pair.target.y - targetMean.y;
    a += sx * tx + sy * ty;
    b += sx * ty - sy * tx;
    denom += sx * sx + sy * sy;
  }
  const scale = Math.hypot(a, b) / Math.max(1e-9, denom);
  const rotation = Math.atan2(b, a);
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const translateX = targetMean.x - scale * (cos * sourceMean.x - sin * sourceMean.y);
  const translateY = targetMean.y - scale * (sin * sourceMean.x + cos * sourceMean.y);

  const errors = pairs.map(pair => {
    const p = applyTransformRaw(pair.source, { scale, rotation, translateX, translateY });
    return Math.hypot(p.x - pair.target.x, p.y - pair.target.y);
  });

  return {
    scale,
    rotation,
    translateX,
    translateY,
    rmse: Math.sqrt(errors.reduce((sum, value) => sum + value * value, 0) / Math.max(1, n)),
    maxError: Math.max(...errors),
  };
}

function buildComparisonSamples(real, lineData, alignment, fit) {
  return real.samples.map(sample => {
    const simDistance = mapRealToSimDistance(sample.distance, real.length, lineData.totalLength, alignment.offsetMeters);
    const linePoint = sampleLine(lineData, simDistance);
    const centerPoint = sampleLine(centerline, simDistance);
    const transformed = applyBestTransform({ x: sample.mapX, y: sample.mapY }, fit);
    const dx = transformed.x - linePoint.x;
    const dz = transformed.y - linePoint.z;
    const centerDx = transformed.x - centerPoint.x;
    const centerDz = transformed.y - centerPoint.z;
    const lineCenterDx = linePoint.x - centerPoint.x;
    const lineCenterDz = linePoint.z - centerPoint.z;
    const lateralOffset = dx * linePoint.normalX + dz * linePoint.normalZ;
    const longitudinalError = dx * linePoint.tangentX + dz * linePoint.tangentZ;
    const realCenterlineOffset = centerDx * centerPoint.normalX + centerDz * centerPoint.normalZ;
    const lineCenterlineOffset = lineCenterDx * centerPoint.normalX + lineCenterDz * centerPoint.normalZ;
    const fitError = Math.hypot(dx, dz);

    return {
      realDistance: sample.distance,
      simDistance,
      time: sample.time,
      realSpeedKmh: sample.speedKmh,
      lineSpeedKmh: linePoint.speedKmh,
      speedDeltaKmh: sample.speedKmh - linePoint.speedKmh,
      throttle: sample.throttle,
      brake: sample.brake,
      gear: sample.gear,
      realMapX: sample.mapX,
      realMapY: sample.mapY,
      x: transformed.x,
      z: transformed.y,
      lineX: linePoint.x,
      lineZ: linePoint.z,
      lateralOffset,
      longitudinalError,
      realCenterlineOffset,
      lineCenterlineOffset,
      fitError,
    };
  }).sort((a, b) => a.realDistance - b.realDistance);
}

function buildBins(samples, size) {
  const length = samples[samples.length - 1]?.realDistance || 0;
  const bins = [];
  for (let start = 0; start < length; start += size) {
    const end = Math.min(length, start + size);
    const values = samples.filter(sample => sample.realDistance >= start && sample.realDistance < end);
    if (!values.length) continue;
    bins.push({
      startRealDistance: round(start, 1),
      endRealDistance: round(end, 1),
      startSimDistance: round(values[0].simDistance, 1),
      endSimDistance: round(values[values.length - 1].simDistance, 1),
      samples: values.length,
      realAvgKmh: round(average(values.map(sample => sample.realSpeedKmh)), 1),
      lineAvgKmh: round(average(values.map(sample => sample.lineSpeedKmh)), 1),
      speedDeltaKmh: round(average(values.map(sample => sample.speedDeltaKmh)), 1),
      minSpeedDeltaKmh: round(Math.min(...values.map(sample => sample.speedDeltaKmh)), 1),
      maxSpeedDeltaKmh: round(Math.max(...values.map(sample => sample.speedDeltaKmh)), 1),
      avgLateralOffsetMeters: round(average(values.map(sample => sample.lateralOffset)), 2),
      avgAbsLateralOffsetMeters: round(average(values.map(sample => Math.abs(sample.lateralOffset))), 2),
      maxAbsLateralOffsetMeters: round(Math.max(...values.map(sample => Math.abs(sample.lateralOffset))), 2),
      avgRealCenterlineOffsetMeters: round(average(values.map(sample => sample.realCenterlineOffset)), 2),
      avgLineCenterlineOffsetMeters: round(average(values.map(sample => sample.lineCenterlineOffset)), 2),
      avgFitErrorMeters: round(average(values.map(sample => sample.fitError)), 2),
      maxFitErrorMeters: round(Math.max(...values.map(sample => sample.fitError)), 2),
      avgThrottle: round(average(values.map(sample => sample.throttle)), 3),
      brakeSampleRate: round(values.filter(sample => sample.brake > 0).length / values.length, 3),
    });
  }
  return bins;
}

function summarizeDriver(samples, bins, real) {
  return {
    sampleCount: samples.length,
    lapTimeSeconds: round(real.lapTime, 3),
    avgFitErrorMeters: round(average(samples.map(sample => sample.fitError)), 2),
    p95FitErrorMeters: round(percentile(samples.map(sample => sample.fitError), 0.95), 2),
    maxFitErrorMeters: round(Math.max(...samples.map(sample => sample.fitError)), 2),
    avgAbsLateralOffsetMeters: round(average(samples.map(sample => Math.abs(sample.lateralOffset))), 2),
    p95AbsLateralOffsetMeters: round(percentile(samples.map(sample => Math.abs(sample.lateralOffset)), 0.95), 2),
    biggestRealSpeedAdvantages: bins
      .slice()
      .sort((a, b) => b.speedDeltaKmh - a.speedDeltaKmh)
      .slice(0, 8),
    biggestLineSpeedAdvantages: bins
      .slice()
      .sort((a, b) => a.speedDeltaKmh - b.speedDeltaKmh)
      .slice(0, 8),
    biggestGeometryDivergences: bins
      .slice()
      .sort((a, b) => b.avgAbsLateralOffsetMeters - a.avgAbsLateralOffsetMeters)
      .slice(0, 8),
  };
}

function buildConsensus(reports) {
  const byBin = new Map();
  for (const report of reports) {
    for (const bin of report.bins) {
      const key = `${bin.startRealDistance}-${bin.endRealDistance}`;
      if (!byBin.has(key)) {
        byBin.set(key, {
          startRealDistance: bin.startRealDistance,
          endRealDistance: bin.endRealDistance,
          drivers: [],
          speedDeltaKmh: [],
          avgAbsLateralOffsetMeters: [],
          avgFitErrorMeters: [],
          avgThrottle: [],
          brakeSampleRate: [],
        });
      }
      const target = byBin.get(key);
      target.drivers.push(report.driver);
      target.speedDeltaKmh.push(bin.speedDeltaKmh);
      target.avgAbsLateralOffsetMeters.push(bin.avgAbsLateralOffsetMeters);
      target.avgFitErrorMeters.push(bin.avgFitErrorMeters);
      target.avgThrottle.push(bin.avgThrottle);
      target.brakeSampleRate.push(bin.brakeSampleRate);
    }
  }

  const bins = [...byBin.values()]
    .filter(bin => bin.drivers.length >= Math.max(2, Math.min(5, reports.length)))
    .map(bin => ({
      startRealDistance: bin.startRealDistance,
      endRealDistance: bin.endRealDistance,
      driverCount: bin.drivers.length,
      drivers: bin.drivers,
      speedDeltaKmh: round(average(bin.speedDeltaKmh), 1),
      avgAbsLateralOffsetMeters: round(average(bin.avgAbsLateralOffsetMeters), 2),
      avgFitErrorMeters: round(average(bin.avgFitErrorMeters), 2),
      avgThrottle: round(average(bin.avgThrottle), 3),
      brakeSampleRate: round(average(bin.brakeSampleRate), 3),
    }));

  return {
    biggestRealSpeedAdvantages: bins
      .slice()
      .sort((a, b) => b.speedDeltaKmh - a.speedDeltaKmh)
      .slice(0, 12),
    biggestLineSpeedAdvantages: bins
      .slice()
      .sort((a, b) => a.speedDeltaKmh - b.speedDeltaKmh)
      .slice(0, 12),
    biggestGeometryDivergences: bins
      .slice()
      .sort((a, b) => b.avgAbsLateralOffsetMeters - a.avgAbsLateralOffsetMeters)
      .slice(0, 12),
  };
}

function resampleSamples(samples, spacing) {
  const result = [];
  let nextDistance = 0;
  for (const sample of samples) {
    if (sample.realDistance < nextDistance) continue;
    result.push(roundSample(sample));
    nextDistance += spacing;
  }
  return result;
}

function roundSample(sample) {
  return {
    realDistance: round(sample.realDistance, 2),
    simDistance: round(sample.simDistance, 2),
    time: round(sample.time, 3),
    realSpeedKmh: round(sample.realSpeedKmh, 1),
    lineSpeedKmh: round(sample.lineSpeedKmh, 1),
    speedDeltaKmh: round(sample.speedDeltaKmh, 1),
    x: round(sample.x, 2),
    z: round(sample.z, 2),
    lineX: round(sample.lineX, 2),
    lineZ: round(sample.lineZ, 2),
    lateralOffset: round(sample.lateralOffset, 2),
    longitudinalError: round(sample.longitudinalError, 2),
    realCenterlineOffset: round(sample.realCenterlineOffset, 2),
    lineCenterlineOffset: round(sample.lineCenterlineOffset, 2),
    fitError: round(sample.fitError, 2),
    throttle: sample.throttle,
    brake: sample.brake,
  };
}

function sampleReal(real, distance) {
  const fields = ['time', 'speedKmh', 'throttle', 'brake', 'gear', 'mapX', 'mapY', 'elevation'];
  return Object.fromEntries(fields.map(field => [field, interpolate(real.samples, field, distance)]));
}

function buildCenterline(trackId) {
  const geojson = JSON.parse(readFileSync(join('circuits', `${trackId}.geojson`), 'utf8'));
  const loader = new CircuitLoader();
  const trackData = loader.parseGeoJSON(geojson);
  const points = removeDuplicateClosingPoint(trackData.points).map(point => ({
    x: point.x,
    z: -point.z,
  }));
  const cumulative = [0];
  for (let i = 0; i < points.length; i++) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    cumulative.push(cumulative[i] + Math.hypot(next.x - current.x, next.z - current.z));
  }
  return {
    points: points.map((point, index) => ({
      ...point,
      distance: cumulative[index],
      speedKmh: 0,
      curvature: 0,
    })),
    totalLength: cumulative[cumulative.length - 1],
    lapTime: 0,
  };
}

function removeDuplicateClosingPoint(points) {
  if (!points || points.length < 3) return points || [];
  const first = points[0];
  const last = points[points.length - 1];
  if (Math.hypot((last.x || 0) - (first.x || 0), (last.z || 0) - (first.z || 0)) < 0.01) {
    return points.slice(0, -1);
  }
  return points;
}

function sampleLine(lineData, distance) {
  const total = lineData.totalLength;
  const d = wrapDistance(distance, total);
  const points = lineData.points;
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].distance < d) lo = mid;
    else hi = mid;
  }

  const a = points[lo];
  const b = hi < points.length ? points[hi] : { ...points[0], distance: total };
  const span = Math.max(0.001, b.distance - a.distance);
  const t = Math.max(0, Math.min(1, (d - a.distance) / span));
  const x = lerp(a.x, b.x, t);
  const z = lerp(a.z, b.z, t);
  const speedKmh = lerp(a.speedKmh, b.speedKmh, t);
  const curvature = lerp(a.curvature || 0, b.curvature || 0, t);
  const tangentX = (b.x - a.x) / Math.max(0.001, Math.hypot(b.x - a.x, b.z - a.z));
  const tangentZ = (b.z - a.z) / Math.max(0.001, Math.hypot(b.x - a.x, b.z - a.z));

  return {
    distance: d,
    x,
    z,
    speedKmh,
    curvature,
    tangentX,
    tangentZ,
    normalX: -tangentZ,
    normalZ: tangentX,
  };
}

function applyBestTransform(point, fit) {
  const source = {
    x: fit.flipX ? -point.x : point.x,
    y: fit.flipY ? -point.y : point.y,
  };
  return applyTransformRaw(source, fit);
}

function applyTransformRaw(point, transform) {
  const cos = Math.cos(transform.rotation);
  const sin = Math.sin(transform.rotation);
  return {
    x: transform.scale * (cos * point.x - sin * point.y) + transform.translateX,
    y: transform.scale * (sin * point.x + cos * point.y) + transform.translateY,
  };
}

function meanPoint(points) {
  return {
    x: average(points.map(point => point.x)),
    y: average(points.map(point => point.y)),
  };
}

function mapRealToSimDistance(realDistance, realLength, simLength, offset) {
  return wrapDistance(realDistance * simLength / realLength + offset, simLength);
}

function mapSimToRealDistance(simDistance, realLength, simLength, offset) {
  return wrapDistance((simDistance - offset) * realLength / simLength, realLength);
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

function buildCsv(reports) {
  const headers = [
    'driver',
    'lap',
    'startRealDistance',
    'endRealDistance',
    'startSimDistance',
    'endSimDistance',
    'realAvgKmh',
    'lineAvgKmh',
    'speedDeltaKmh',
    'avgLateralOffsetMeters',
    'avgAbsLateralOffsetMeters',
    'maxAbsLateralOffsetMeters',
    'avgRealCenterlineOffsetMeters',
    'avgLineCenterlineOffsetMeters',
    'avgFitErrorMeters',
    'maxFitErrorMeters',
    'avgThrottle',
    'brakeSampleRate',
  ];
  const rows = [headers.join(',')];
  for (const report of reports) {
    for (const bin of report.bins) {
      rows.push(headers.map(header => {
        if (header === 'driver') return report.driver;
        if (header === 'lap') return report.lap;
        return bin[header] ?? '';
      }).join(','));
    }
  }
  return `${rows.join('\n')}\n`;
}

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

function printSummary(report, jsonPath, binsPath) {
  console.log(`Wrote ${jsonPath}`);
  console.log(`Wrote ${binsPath}`);
  console.log(`Line: ${report.line.totalLength.toFixed(1)}m, theoretical ${report.line.theoreticalLapTimeSeconds.toFixed(3)}s`);
  for (const skipped of report.skippedDrivers) {
    console.log(`${skipped.driver}: skipped (${skipped.reason})`);
  }
  const topConsensusSpeed = report.consensus.biggestRealSpeedAdvantages[0];
  const topConsensusGeometry = report.consensus.biggestGeometryDivergences[0];
  if (topConsensusSpeed) {
    console.log(
      `Consensus biggest real speed edge: ${topConsensusSpeed.startRealDistance}-${topConsensusSpeed.endRealDistance}m ` +
      `${topConsensusSpeed.speedDeltaKmh} km/h`
    );
  }
  if (topConsensusGeometry) {
    console.log(
      `Consensus biggest geometry divergence: ${topConsensusGeometry.startRealDistance}-${topConsensusGeometry.endRealDistance}m ` +
      `${topConsensusGeometry.avgAbsLateralOffsetMeters}m avg abs lateral`
    );
  }
  for (const driver of report.drivers) {
    console.log(
      `${driver.driver} lap ${driver.lap} ${driver.lapTimeSeconds.toFixed(3)}s: ` +
      `offset ${driver.alignment.offsetMeters}m, transform RMSE ${driver.transform.rmseMeters}m, ` +
      `p95 lateral ${driver.summary.p95AbsLateralOffsetMeters}m`
    );
    printAnchorSummary(driver);
    const topSpeed = driver.summary.biggestRealSpeedAdvantages[0];
    const topGeom = driver.summary.biggestGeometryDivergences[0];
    if (topSpeed) {
      console.log(
        `  biggest real speed edge: ${topSpeed.startRealDistance}-${topSpeed.endRealDistance}m ` +
        `${topSpeed.speedDeltaKmh} km/h`
      );
    }
    if (topGeom) {
      console.log(
        `  biggest geometry divergence: ${topGeom.startRealDistance}-${topGeom.endRealDistance}m ` +
        `${topGeom.avgAbsLateralOffsetMeters}m avg abs lateral`
      );
    }
  }
}

function printAnchorSummary(driver) {
  const anchors = driver.anchors;
  if (!anchors) return;
  const real = anchors.real;
  const lineAnchors = anchors.line;
  if (real.firstBrake) {
    console.log(
      `  first brake: real ${real.firstBrake.distance}m -> sim ${real.firstBrake.mappedSimDistance}m ` +
      `(${real.firstBrake.speedKmh} km/h)`
    );
  }
  if (real.minSpeed && lineAnchors.minSpeed) {
    console.log(
      `  min speed: real ${real.minSpeed.distance}m -> sim ${real.minSpeed.mappedSimDistance}m ` +
      `${real.minSpeed.speedKmh} km/h; line ${lineAnchors.minSpeed.distance}m ` +
      `${lineAnchors.minSpeed.speedKmh} km/h`
    );
  }
  if (real.peakCurvature && lineAnchors.peakCurvature) {
    console.log(
      `  peak curvature: real ${real.peakCurvature.distance}m -> sim ${real.peakCurvature.mappedSimDistance}m ` +
      `curv ${real.peakCurvature.curvature}; line ${lineAnchors.peakCurvature.distance}m ` +
      `curv ${lineAnchors.peakCurvature.curvature}`
    );
  }
  for (const [name, paired] of Object.entries(anchors.paired || {})) {
    if (!paired) continue;
    console.log(
      `  anchor delta ${name}: ${paired.deltaMeters > 0 ? '+' : ''}${paired.deltaMeters}m ` +
      `(real mapped ${paired.mappedSimDistance}m vs line ${paired.lineDistance}m)`
    );
  }
}

function wrapDistance(distance, totalLength) {
  return ((distance % totalLength) + totalLength) % totalLength;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function average(values) {
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[index];
}

function minBy(values, score, map = value => value) {
  if (!values.length) return null;
  let best = values[0];
  let bestScore = score(best);
  for (const value of values.slice(1)) {
    const valueScore = score(value);
    if (valueScore < bestScore) {
      best = value;
      bestScore = valueScore;
    }
  }
  return map(best);
}

function maxBy(values, score, map = value => value) {
  if (!values.length) return null;
  let best = values[0];
  let bestScore = score(best);
  for (const value of values.slice(1)) {
    const valueScore = score(value);
    if (valueScore > bestScore) {
      best = value;
      bestScore = valueScore;
    }
  }
  return map(best);
}

function normalizeAngle(angle) {
  let result = angle;
  while (result > Math.PI) result -= Math.PI * 2;
  while (result < -Math.PI) result += Math.PI * 2;
  return result;
}

function round(value, decimals = 0) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
