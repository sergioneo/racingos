import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { CircuitLoader } from '../circuit-loader.js';
import { PitLane } from '../pit-lane.js';
import {
  classifyWaypointCorners,
  computeLocalCurvature,
  evaluateLine,
  findClosestBarrier,
} from '../ai/racing-line.js';

const trackId = process.argv[2] || 'miami';
const referencePath = process.argv[3];

if (!referencePath) {
  console.log('Usage: node scripts/build-reference-hybrid-line.js <trackId> <reference-lap.json>');
  process.exit(1);
}

const optimizedPath = join('circuits', `${trackId}-optimized.json`);
const baseline = JSON.parse(readFileSync(optimizedPath, 'utf8'));
const reference = JSON.parse(readFileSync(referencePath, 'utf8'));
const referenceHints = loadReferenceHints(trackId);

const spliceWindows = [
  {
    id: 'miami_t1_apex_reference_splice',
    startDistance: 245,
    endDistance: 295,
    blendDistance: 18,
    maxWeight: 0.45,
  },
  {
    id: 'miami_sector1_reference_splice',
    startDistance: 1000,
    endDistance: 1300,
    blendDistance: 60,
  },
  {
    id: 'miami_fast_bend_reference_splice',
    startDistance: 1600,
    endDistance: 2600,
    blendDistance: 100,
  },
  {
    id: 'miami_t11_chicane_entry_reference_splice',
    startDistance: 2860,
    endDistance: 3105,
    blendDistance: 55,
    maxWeight: 0.65,
  },
];

const referenceSamples = [];
let previousDistance = -Infinity;
for (const sample of reference.samples || []) {
  const distance = Number(sample.distance || 0);
  if (referenceSamples.length > 0 && distance + 100 < previousDistance) break;
  if (!Number.isFinite(sample.x) || !Number.isFinite(sample.z)) continue;
  referenceSamples.push({
    distance,
    x: sample.x,
    z: sample.z,
    speed: Math.max(20 / 3.6, (sample.speedKmh || 0) / 3.6),
    allWheelsOut: !!sample.legality?.allWheelsOut,
    wheelsOffCount: sample.legality?.wheelsOffCount || 0,
  });
  previousDistance = distance;
}

if (referenceSamples.length < 10) {
  throw new Error(`Reference lap has too few usable samples: ${referenceSamples.length}`);
}

const racingLine = baseline.racingLine;
const waypoints = racingLine.waypoints.map(p => ({ x: p.x, z: p.z }));
const targetSpeeds = Array.from(racingLine.targetSpeeds);
const totalLength = racingLine.totalLength;

for (let i = 0; i < waypoints.length; i++) {
  const distance = racingLine.cumulativeDistances[i] || 0;
  const window = spliceWindows.find(w => distance >= w.startDistance && distance <= w.endDistance);
  if (!window) continue;

  const referencePoint = sampleReferenceAt(distance);
  if (!referencePoint || referencePoint.allWheelsOut || referencePoint.wheelsOffCount > 2) continue;

  const weight = spliceWeight(distance, window);
  if (weight <= 0) continue;

  waypoints[i] = {
    x: waypoints[i].x * (1 - weight) + referencePoint.x * weight,
    z: waypoints[i].z * (1 - weight) + referencePoint.z * weight,
  };
  targetSpeeds[i] = targetSpeeds[i] * (1 - weight) + referencePoint.speed * weight;
}

smoothSpliceBoundaries(waypoints, racingLine.cumulativeDistances, spliceWindows, totalLength);
applyReferenceSpeedHints(referenceHints, targetSpeeds, racingLine.cumulativeDistances);

const segmentLengths = [];
const cumulativeDistances = [0];
let rebuiltLength = 0;
for (let i = 0; i < waypoints.length; i++) {
  const p = waypoints[i];
  const next = waypoints[(i + 1) % waypoints.length];
  const length = Math.hypot(next.x - p.x, next.z - p.z);
  segmentLengths.push(length);
  rebuiltLength += length;
  cumulativeDistances.push(rebuiltLength);
}

applyReferenceSpeedHints(referenceHints, targetSpeeds, cumulativeDistances);

const signedCurvatures = computeLocalCurvature(waypoints, waypoints.length);
const curvatures = Array.from(signedCurvatures, c => Math.abs(c));
applyReferenceCurvatureGuards(referenceHints, curvatures, signedCurvatures, segmentLengths);

const loader = new CircuitLoader();
const geojson = JSON.parse(readFileSync(join('circuits', `${trackId}.geojson`), 'utf8'));
const trackData = loader.parseGeoJSON(geojson);
trackData.properties = trackData.properties || {};
trackData.properties.trackId = trackId;
trackData.properties.trackType = trackData.properties.trackType || 'street';
const layout = await loader.buildTrackLayout(trackData, { add() {} });
const barriers = layout.barrierColliders;
if (trackData.pitLane) {
  const pitLane = new PitLane(trackData.pitLane, trackData.points);
  pitLane.modifyBarriers(barriers, trackData.points);
}

const waypointMeta = waypoints.map((wp, i) => {
  const barrier = findClosestBarrier(wp.x, wp.z, barriers);
  const wallRisk = Math.max(0, Math.min(1, (10 - barrier.dist) / 6));
  let maxCurvAhead = 0;
  for (let k = 0; k < 20 && k < waypoints.length; k++) {
    maxCurvAhead = Math.max(maxCurvAhead, curvatures[(i + k) % waypoints.length]);
  }
  return {
    barrierDist: barrier.dist,
    wallRisk,
    noOvertake: wallRisk > 0.5 || maxCurvAhead > 0.008 || barrier.dist < 7,
  };
});
classifyWaypointCorners(waypointMeta, curvatures, signedCurvatures, segmentLengths);

const hybridLine = {
  waypoints,
  segmentLengths,
  cumulativeDistances,
  totalLength: rebuiltLength,
  targetSpeeds,
  curvatures,
  signedCurvatures: Array.from(signedCurvatures),
  waypointMeta,
};

const evaluation = evaluateLine(hybridLine, barriers, null, {
  trackLimits: { leftPoints: layout.leftPoints, rightPoints: layout.rightPoints },
});

const output = {
  ...baseline,
  metadata: {
    ...baseline.metadata,
    generatedAt: new Date().toISOString(),
    version: 'reference-hybrid-experiment-1.0',
    source: 'optimized_line_with_clean_reference_splice',
    sourceFile: referencePath,
    sourceLapTimeSeconds: reference.lapTimeSeconds,
    hybridSpliceWindows: spliceWindows,
    referenceSpeedFloorCount: referenceHints?.speedFloors?.length || 0,
    referenceSpeedCapCount: referenceHints?.speedCaps?.length || 0,
    waypointCount: waypoints.length,
    totalLength: rebuiltLength,
  },
  performance: {
    optimizedLapTime: evaluation.lapTime,
    avgSpeed: evaluation.avgSpeed,
    maxSpeed: evaluation.maxSpeed,
    minSpeed: evaluation.minSpeed,
    penalties: evaluation.penalties,
  },
  racingLine: hybridLine,
};

writeFileSync(optimizedPath, JSON.stringify(output));

console.log(`Wrote hybrid ${optimizedPath}`);
console.log(`Spliced ${spliceWindows.map(w => `${w.startDistance}-${w.endDistance}m`).join(', ')}`);
console.log(`Evaluation lap: ${evaluation.lapTime.toFixed(3)}s`);
console.log(`Min/max speed: ${(evaluation.minSpeed * 3.6).toFixed(1)}/${(evaluation.maxSpeed * 3.6).toFixed(1)} km/h`);

function sampleReferenceAt(distance) {
  const d = Math.max(0, Math.min(distance, referenceSamples[referenceSamples.length - 1].distance));
  let lo = 0;
  let hi = referenceSamples.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (referenceSamples[mid].distance <= d) lo = mid;
    else hi = mid;
  }

  const a = referenceSamples[lo];
  const b = referenceSamples[lo + 1] || a;
  const span = Math.max(0.001, b.distance - a.distance);
  const t = Math.max(0, Math.min(1, (d - a.distance) / span));
  return {
    x: lerp(a.x, b.x, t),
    z: lerp(a.z, b.z, t),
    speed: lerp(a.speed, b.speed, t),
    allWheelsOut: t < 0.5 ? a.allWheelsOut : b.allWheelsOut,
    wheelsOffCount: t < 0.5 ? a.wheelsOffCount : b.wheelsOffCount,
  };
}

function smoothSpliceBoundaries(points, cumulativeDistances, windows) {
  for (let pass = 0; pass < 2; pass++) {
    const next = points.map(p => ({ x: p.x, z: p.z }));
    for (let i = 0; i < points.length; i++) {
      const d = cumulativeDistances[i] || 0;
      const inSplice = windows.some(w => d >= w.startDistance && d <= w.endDistance);
      if (!inSplice) continue;

      const prev = points[(i - 1 + points.length) % points.length];
      const curr = points[i];
      const after = points[(i + 1) % points.length];
      next[i] = {
        x: prev.x * 0.15 + curr.x * 0.7 + after.x * 0.15,
        z: prev.z * 0.15 + curr.z * 0.7 + after.z * 0.15,
      };
    }
    for (let i = 0; i < points.length; i++) points[i] = next[i];
  }
}

function spliceWeight(distance, window) {
  const startRamp = smoothstep((distance - window.startDistance) / window.blendDistance);
  const endRamp = smoothstep((window.endDistance - distance) / window.blendDistance);
  return Math.min(startRamp, endRamp) * (window.maxWeight ?? 1);
}

function smoothstep(value) {
  const x = Math.max(0, Math.min(1, value));
  return x * x * (3 - 2 * x);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function loadReferenceHints(trackId) {
  const hintsPath = join('ai', 'reference-hints', `${trackId}.json`);
  try {
    return JSON.parse(readFileSync(hintsPath, 'utf8'));
  } catch {
    return null;
  }
}

function applyReferenceSpeedHints(referenceHints, speeds, cumulativeDistances) {
  if (!referenceHints) return;
  const floors = Array.isArray(referenceHints.speedFloors) ? referenceHints.speedFloors : [];
  const caps = Array.isArray(referenceHints.speedCaps) ? referenceHints.speedCaps : [];
  if (!floors.length && !caps.length) return;

  for (let i = 0; i < speeds.length; i++) {
    const distance = cumulativeDistances[i] || 0;
    for (const floor of floors) {
      if (distance < floor.startDistance || distance > floor.endDistance) continue;
      const minSpeed = Number(floor.minSpeedKmh) / 3.6;
      if (Number.isFinite(minSpeed) && minSpeed > 0) {
        speeds[i] = Math.max(speeds[i], minSpeed);
      }
      break;
    }

    for (const cap of caps) {
      if (distance < cap.startDistance || distance > cap.endDistance) continue;
      const maxSpeed = Number(cap.maxSpeedKmh) / 3.6;
      if (Number.isFinite(maxSpeed) && maxSpeed > 0) {
        speeds[i] = Math.min(speeds[i], maxSpeed);
      }
      break;
    }
  }
}

function applyReferenceCurvatureGuards(referenceHints, curvatures, signedCurvatures, segmentLengths) {
  const guards = Array.isArray(referenceHints?.curvatureGuards)
    ? referenceHints.curvatureGuards
    : [];
  if (!guards.length) return;

  let distance = 0;
  for (let i = 0; i < curvatures.length; i++) {
    for (const guard of guards) {
      if (distance < guard.startDistance || distance > guard.endDistance) continue;
      const cap = Number(guard.maxCurvature);
      if (!Number.isFinite(cap) || cap <= 0) continue;

      const abs = Math.abs(signedCurvatures[i] || 0);
      if (abs > cap) {
        const sign = Math.sign(signedCurvatures[i]) || 1;
        signedCurvatures[i] = sign * cap;
        curvatures[i] = cap;
      }
      break;
    }
    distance += segmentLengths[i] || 0;
  }
}
