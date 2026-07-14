// Pre-compute optimized racing lines for all tracks

// Browser API stubs required by kerb-generator.js (canvas texture creation)
global.document = {
  createElement: (tag) => {
    if (tag === 'canvas') {
      return {
        width: 0, height: 0,
        getContext: () => ({
          fillRect: () => {}, clearRect: () => {}, strokeRect: () => {},
          fillText: () => {}, strokeText: () => {},
          beginPath: () => {}, closePath: () => {},
          moveTo: () => {}, lineTo: () => {}, arc: () => {}, arcTo: () => {},
          bezierCurveTo: () => {}, quadraticCurveTo: () => {},
          rect: () => {}, roundRect: () => {},
          stroke: () => {}, fill: () => {}, clip: () => {},
          scale: () => {}, rotate: () => {}, translate: () => {}, transform: () => {},
          setTransform: () => {}, resetTransform: () => {},
          save: () => {}, restore: () => {},
          drawImage: () => {}, createImageData: () => ({ data: new Uint8ClampedArray(4) }),
          getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
          putImageData: () => {},
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
          createPattern: () => ({}),
          measureText: () => ({ width: 0 }),
          fillStyle: '', strokeStyle: '', lineWidth: 1, font: '',
          globalAlpha: 1, globalCompositeOperation: 'source-over',
        }),
      };
    }
    if (tag === 'img') return makeImageElement();
    return {};
  },
  createElementNS: (_ns, tag) => global.document.createElement(tag),
  getElementById: () => null,
};
global.window = { devicePixelRatio: 1, addEventListener: () => {}, removeEventListener: () => {} };
global.HTMLCanvasElement = class {};

function makeImageElement() {
  const listeners = {};
  const el = {
    width: 1, height: 1, naturalWidth: 1, naturalHeight: 1, complete: true,
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener(type, fn) {
      if (listeners[type]) listeners[type] = listeners[type].filter(f => f !== fn);
    },
    set src(_) { (listeners['load'] || []).forEach(fn => fn({ target: el })); },
    get src() { return ''; },
  };
  return el;
}

global.Image = class {
  constructor() { return makeImageElement(); }
};

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'fs';
import { join, dirname, basename } from 'path';
import { fileURLToPath } from 'url';
import { createRacingLine, evaluateLine } from './ai/index.js';
import { CircuitLoader } from './circuit-loader.js';
import { PitLane } from './pit-lane.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Load per-track controller configs (preserved across regenerations)
let controllerConfigs = {};
const configPath = join(__dirname, 'circuits', 'controller-configs.json');
if (existsSync(configPath)) {
  controllerConfigs = JSON.parse(readFileSync(configPath, 'utf8'));
}

function computeProfileSectors(racingLine, sectorSplitsLocal) {
  if (!Array.isArray(sectorSplitsLocal) || sectorSplitsLocal.length < 2) return null;
  const sorted = [...sectorSplitsLocal]
    .filter(s => s && Number.isFinite(s.distance))
    .sort((a, b) => a.distance - b.distance);
  if (sorted.length < 2) return null;

  const s2Start = sorted[0].distance;
  const s3Start = sorted[1].distance;
  const totalLength = racingLine.totalLength;
  const { cumulativeDistances, segmentLengths, targetSpeeds } = racingLine;

  const timeInRange = (startDist, endDist) => {
    let t = 0;
    for (let i = 0; i < cumulativeDistances.length; i++) {
      const d = cumulativeDistances[i];
      if (d >= startDist && d < endDist) {
        t += segmentLengths[i] / Math.max(targetSpeeds[i], 1);
      }
    }
    return t;
  };

  return {
    s1: timeInRange(0, s2Start),
    s2: timeInRange(s2Start, s3Start),
    s3: timeInRange(s3Start, totalLength),
    splits: sorted.map(s => ({ sector: s.sector, label: s.label, distance: +s.distance.toFixed(1) })),
  };
}

function loadReferenceHints(trackId) {
  const hintsPath = join(__dirname, 'ai', 'reference-hints', `${trackId}.json`);
  if (!existsSync(hintsPath)) return null;

  const hints = JSON.parse(readFileSync(hintsPath, 'utf8'));
  console.log(`Loaded reference hints: ${hintsPath}`);
  return hints;
}

async function precomputeTrack(trackId) {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`Pre-computing: ${trackId}`);
  console.log('='.repeat(60));
  
  // Load track
  const loader = new CircuitLoader();
  const trackPath = join(__dirname, 'circuits', `${trackId}.geojson`);
  
  if (!existsSync(trackPath)) {
    console.error(`Track not found: ${trackPath}`);
    return;
  }
  
  const geojsonData = JSON.parse(readFileSync(trackPath, 'utf8'));
  const trackData = loader.parseGeoJSON(geojsonData);
  trackData.properties = trackData.properties || {};
  trackData.properties.trackId = trackId;
  const streetTracks = new Set(['jeddah', 'miami', 'monaco', 'baku', 'singapore', 'vegas']);
  trackData.properties.trackType = trackData.properties.trackType || (streetTracks.has(trackId) ? 'street' : 'permanent');
  
  const points = trackData.points;
  const sinkGroup = { add() {} };
  const layout = await loader.buildTrackLayout(trackData, sinkGroup);
  const curvatures = layout.curvature;
  const barriers = layout.barrierColliders;
  const leftPoints = layout.leftPoints;
  const rightPoints = layout.rightPoints;
  
  // Add pit wall to barriers if pit lane exists
  if (trackData.pitLane) {
    const pitLane = new PitLane(trackData.pitLane, points);
    pitLane.modifyBarriers(barriers, points);
  }
  
  console.log(`Track: ${points.length} points`);
  console.log('Creating optimized racing line...');
  console.log('(This will take 30-60 seconds)\n');
  
  const startTime = Date.now();
  const referenceHints = loadReferenceHints(trackId);
  // Per-track barrier clearance. Default 5.5m; tighter, wall-lined complexes that
  // the controller cuts/washes into need more margin than the controller's
  // line-following error so a few metres of deviation still clears the concrete.
  const PER_TRACK_CLEARANCE = { miami: 7.2 };
  const racingLine = await createRacingLine(points, curvatures, barriers, {
    optimize: true,
    verbose: false,
    trackId: null,
    generationTrackId: trackId,
    minBarrierClearance: PER_TRACK_CLEARANCE[trackId] ?? 5.5,
    trackLimits: { leftPoints, rightPoints },
    referenceHints
  });
  
  const optimizationTime = (Date.now() - startTime) / 1000;
  
  // Evaluate
  const evaluation = evaluateLine(racingLine, barriers, null, { trackLimits: { leftPoints, rightPoints } });
  
  console.log(`\nOptimization completed in ${optimizationTime.toFixed(1)}s`);
  console.log(`Final lap time: ${evaluation.lapTime.toFixed(3)}s`);

  const sectorSplitsLocal = trackData.properties?.sectorSplitsLocal || [];
  const profileSectors = computeProfileSectors(racingLine, sectorSplitsLocal);
  if (profileSectors) {
    const { s1, s2, s3 } = profileSectors;
    console.log(`Profile sectors: S1=${s1.toFixed(3)}  S2=${s2.toFixed(3)}  S3=${s3.toFixed(3)}  total=${(s1+s2+s3).toFixed(3)}`);
    profileSectors.splits.forEach(s => console.log(`  split: sector=${s.sector} (${s.label}) at ${s.distance}m`));
  }

  // Prepare data to save
  const outputData = {
    metadata: {
      trackId,
      generatedAt: new Date().toISOString(),
      version: '1.0',
      waypointCount: racingLine.waypoints.length,
      totalLength: racingLine.totalLength,
      optimizationTime: optimizationTime,
      referenceHints: referenceHints ? {
        schema: referenceHints.schema,
        version: referenceHints.version,
        sourceCount: referenceHints.sourceReferences?.length || 0,
        geometryHintCount: referenceHints.geometryHints?.length || 0,
        curvatureGuardCount: referenceHints.curvatureGuards?.length || 0,
        speedCapCount: referenceHints.speedCaps?.length || 0,
        speedFloorCount: referenceHints.speedFloors?.length || 0
      } : null
    },
    performance: {
      optimizedLapTime: evaluation.lapTime,
      avgSpeed: evaluation.avgSpeed,
      maxSpeed: evaluation.maxSpeed,
      minSpeed: evaluation.minSpeed,
      penalties: evaluation.penalties,
      sectorTimes: profileSectors || null,
    },
    racingLine: {
      waypoints: racingLine.waypoints,
      segmentLengths: Array.from(racingLine.segmentLengths),
      cumulativeDistances: Array.from(racingLine.cumulativeDistances),
      totalLength: racingLine.totalLength,
      targetSpeeds: Array.from(racingLine.targetSpeeds),
      curvatures: Array.from(racingLine.curvatures),
      signedCurvatures: Array.from(racingLine.signedCurvatures),
      waypointMeta: racingLine.waypointMeta
    }
  };
  
  // Merge per-track controller config if one exists
  if (controllerConfigs[trackId]) {
    outputData.controllerConfig = controllerConfigs[trackId];
  }

  const outputPath = join(__dirname, 'circuits', `${trackId}-optimized.json`);
  writeFileSync(outputPath, JSON.stringify(outputData));
  
  console.log(`\n✅ Saved to: ${trackId}-optimized.json`);
  console.log(`   Size: ${(JSON.stringify(outputData).length / 1024).toFixed(1)} KB`);
  console.log(`   Waypoints: ${outputData.racingLine.waypoints.length}`);
  console.log(`   Lap time: ${outputData.performance.optimizedLapTime.toFixed(3)}s`);
  
  return outputData;
}

async function precomputeAll() {
  console.log('Pre-computing optimized racing lines for all tracks...\n');
  
  const circuitsDir = join(__dirname, 'circuits');
  const files = readdirSync(circuitsDir);
  const geojsonFiles = files.filter(f => f.endsWith('.geojson') && !f.includes('-optimized'));
  
  console.log(`Found ${geojsonFiles.length} tracks:\n`);
  geojsonFiles.forEach(f => {
    console.log(`  - ${basename(f, '.geojson')}`);
  });
  
  const results = [];
  
  for (const file of geojsonFiles) {
    const trackId = basename(file, '.geojson');
    try {
      const result = await precomputeTrack(trackId);
      if (result) {
        results.push({
          track: trackId,
          success: true,
          lapTime: result.performance.optimizedLapTime,
          time: result.metadata.optimizationTime
        });
      }
    } catch (err) {
      console.error(`\n❌ Failed to process ${trackId}:`, err.message);
      results.push({
        track: trackId,
        success: false,
        error: err.message
      });
    }
  }
  
  console.log('\n' + '='.repeat(60));
  console.log('SUMMARY');
  console.log('='.repeat(60));
  
  results.forEach(r => {
    if (r.success) {
      console.log(`✅ ${r.track}: ${r.lapTime.toFixed(3)}s (${r.time.toFixed(1)}s)`);
    } else {
      console.log(`❌ ${r.track}: FAILED - ${r.error}`);
    }
  });
  
  const successful = results.filter(r => r.success).length;
  console.log(`\n${successful}/${results.length} tracks optimized successfully.`);
}

// Main
const args = process.argv.slice(2);

if (args.includes('--all')) {
  precomputeAll().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
} else if (args.length > 0) {
  const trackId = args[0];
  precomputeTrack(trackId).catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
  });
} else {
  console.log('Usage:');
  console.log('  node precompute-racing-lines.js <track-name>');
  console.log('  node precompute-racing-lines.js --all');
  console.log('\nExamples:');
  console.log('  node precompute-racing-lines.js monza');
  console.log('  node precompute-racing-lines.js --all');
  process.exit(1);
}
