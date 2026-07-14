import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { basename, dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { CircuitLoader } from '../circuit-loader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, '..');

const referencePath = process.argv[2];
const trackArg = process.argv[3] || null;

if (!referencePath) {
  console.log('Usage: node scripts/ingest-reference-lap.js <reference-lap.json> [trackId]');
  process.exit(1);
}

const referenceLap = JSON.parse(readFileSync(referencePath, 'utf8'));
const trackId = trackArg || referenceLap.trackId || referenceLap.track;
if (!trackId) {
  throw new Error('Could not determine trackId from reference lap. Pass it as the second argument.');
}

const trackPath = join(repoRoot, 'circuits', `${trackId}.geojson`);
if (!existsSync(trackPath)) {
  throw new Error(`Track not found: ${trackPath}`);
}

const loader = new CircuitLoader();
const trackData = loader.parseGeoJSON(JSON.parse(readFileSync(trackPath, 'utf8')));
const centerline = trackData.points.map(p => ({ x: p.x, z: -p.z }));
const normals = computeNormals(centerline);
const cumulative = computeCumulative(centerline);
const bucketSize = 50;
const buckets = new Map();

for (const sample of referenceLap.samples || []) {
  if (sample.legality?.allWheelsOut) continue;
  if ((sample.legality?.wheelsOffCount || 0) > 2) continue;
  if (!Number.isFinite(sample.x) || !Number.isFinite(sample.z)) continue;

  const nearest = findNearestCenterlineIndex(centerline, cumulative, sample.x, sample.z, sample.distance);
  const dx = sample.x - centerline[nearest].x;
  const dz = sample.z - centerline[nearest].z;
  const signedOffset = dx * normals[nearest].x + dz * normals[nearest].z;
  const bucketDistance = Math.round((sample.distance || 0) / bucketSize) * bucketSize;

  if (!buckets.has(bucketDistance)) {
    buckets.set(bucketDistance, {
      distance: bucketDistance,
      samples: 0,
      speedKmh: 0,
      targetSpeedKmh: 0,
      signedOffset: 0,
      wheelsOffSamples: 0,
      centerOffSamples: 0,
    });
  }

  const bucket = buckets.get(bucketDistance);
  bucket.samples++;
  bucket.speedKmh += sample.speedKmh || 0;
  bucket.targetSpeedKmh += sample.racingLine?.targetSpeedKmh || 0;
  bucket.signedOffset += signedOffset;
  bucket.wheelsOffSamples += (sample.legality?.wheelsOffCount || 0) > 0 ? 1 : 0;
  bucket.centerOffSamples += sample.legality?.centerOnTrack === false ? 1 : 0;
}

const averaged = [...buckets.values()]
  .filter(bucket => bucket.samples >= 8)
  .map(bucket => ({
    ...bucket,
    speedKmh: bucket.speedKmh / bucket.samples,
    targetSpeedKmh: bucket.targetSpeedKmh / bucket.samples,
    signedOffset: bucket.signedOffset / bucket.samples,
    wheelsOffRatio: bucket.wheelsOffSamples / bucket.samples,
    centerOffRatio: bucket.centerOffSamples / bucket.samples,
  }))
  .sort((a, b) => a.distance - b.distance);

const candidateBuckets = averaged.filter(bucket =>
  bucket.speedKmh >= 180 &&
  bucket.speedKmh - bucket.targetSpeedKmh >= 15 &&
  bucket.wheelsOffRatio <= 0.25 &&
  bucket.centerOffRatio <= 0.1
);

const regions = groupAdjacentBuckets(candidateBuckets, bucketSize * 2)
  .filter(region => region.length >= 3)
  .map((region, index) => {
    const start = region[0].distance;
    const end = region[region.length - 1].distance;
    const maxObservedSpeed = Math.max(...region.map(bucket => bucket.speedKmh));
    const minObservedSpeed = Math.min(...region.map(bucket => bucket.speedKmh));
    return {
      id: `${trackId}_reference_region_${index + 1}`,
      description: 'Generated from clean human reference samples that were materially faster than the current racing-line target.',
      confidence: 'review',
      startDistance: start,
      endDistance: end,
      blendWeight: 0.85,
      ramp: 80,
      minBarrierClearance: 3.5,
      smoothingPasses: 6,
      offsetProfile: region.map(bucket => ({
        dist: bucket.distance,
        offset: Number(bucket.signedOffset.toFixed(2)),
      })),
      observedSpeedKmh: {
        minBucketAverage: Number(minObservedSpeed.toFixed(1)),
        maxBucketAverage: Number(maxObservedSpeed.toFixed(1)),
      },
    };
  });

const hints = {
  schema: 'racingos-reference-hints/v1',
  version: 1,
  trackId,
  generatedAt: new Date().toISOString(),
  sourceReferences: [
    {
      type: 'human_reference_lap',
      file: basename(referencePath),
      lapTimeSeconds: referenceLap.lapTimeSeconds,
      notes: 'Generated mechanically; review before using as authoritative geometry.',
    },
  ],
  legalityPolicy: {
    rejectAllWheelsOut: true,
    allowWheelsOffCount: 2,
  },
  geometryHints: regions,
  curvatureGuards: [],
  speedChecks: regions.map(region => ({
    startDistance: region.startDistance,
    endDistance: region.endDistance,
    observedSpeedKmh: region.observedSpeedKmh,
    usage: 'sanity_check_only',
  })),
};

const outDir = join(repoRoot, 'ai', 'reference-hints');
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, `${trackId}.generated.json`);
writeFileSync(outPath, JSON.stringify(hints, null, 2));

console.log(`Wrote ${outPath}`);
for (const region of regions) {
  console.log(`${region.id}: ${region.startDistance}-${region.endDistance}m, ${region.observedSpeedKmh.minBucketAverage}-${region.observedSpeedKmh.maxBucketAverage} km/h`);
}

function computeNormals(points) {
  const n = points.length;
  return points.map((_, i) => {
    const prev = points[(i - 1 + n) % n];
    const next = points[(i + 1) % n];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.hypot(dx, dz) || 1;
    return { x: -dz / len, z: dx / len };
  });
}

function computeCumulative(points) {
  const cumulative = [0];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const next = points[(i + 1) % points.length];
    cumulative.push(cumulative[i] + Math.hypot(next.x - p.x, next.z - p.z));
  }
  return cumulative;
}

function findNearestCenterlineIndex(points, cumulative, x, z, distanceHint) {
  let best = 0;
  let bestDistSq = Infinity;
  const hasDistanceHint = Number.isFinite(distanceHint);
  for (let i = 0; i < points.length; i++) {
    if (hasDistanceHint && Math.abs(cumulative[i] - distanceHint) > 100) continue;
    const dx = points[i].x - x;
    const dz = points[i].z - z;
    const distSq = dx * dx + dz * dz;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = i;
    }
  }
  if (bestDistSq < Infinity) return best;

  for (let i = 0; i < points.length; i++) {
    const dx = points[i].x - x;
    const dz = points[i].z - z;
    const distSq = dx * dx + dz * dz;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = i;
    }
  }
  return best;
}

function groupAdjacentBuckets(buckets, maxGap) {
  const groups = [];
  let current = [];
  for (const bucket of buckets) {
    const previous = current[current.length - 1];
    if (!previous || bucket.distance - previous.distance <= maxGap) {
      current.push(bucket);
      continue;
    }
    groups.push(current);
    current = [bucket];
  }
  if (current.length > 0) groups.push(current);
  return groups;
}
