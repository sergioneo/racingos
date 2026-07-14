#!/usr/bin/env node
/**
 * Behavior-preservation gate — golden baseline capture & check.
 *
 * Runs a fixed matrix of fully-seeded deterministic races and reduces each to a
 * stable digest (lap counts, best laps, max speeds, distances, wall hits, rescues,
 * collisions, finishing order, event counts). Refactors that preserve behavior
 * leave the digest bit-identical; any drift fails the gate.
 *
 * Determinism comes from DeterministicSimulator (global mulberry32 over Math.random,
 * installed before init) plus headless's mocked performance.now (global.__headlessNowMs).
 * Drivers and fuel are pinned so no construction-time RNG can reshuffle the grid.
 *
 * IMPORTANT: floating-point transcendentals are not bit-stable across Node/V8
 * versions or CPU architectures. This digest is valid only for a FIXED environment.
 * The captured Node version is stored in the goldens and checked on --check.
 *
 * Usage:
 *   node test/baseline.js --capture        # (re)write goldens for the full matrix
 *   node test/baseline.js --check          # run matrix, diff against goldens (gate)
 *   node test/baseline.js --capture --fast # fast subset only (per-step iteration)
 *   node test/baseline.js --check --fast
 *   node test/baseline.js --only monza-5   # single config by id
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { DeterministicSimulator } from './deterministic-sim.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BASELINE_DIR = join(__dirname, 'baselines');

const SEED = 0xF1A11; // fixed
const DRIVER_POOL = ['LVO', 'ECR', 'MSI', 'NRO', 'AME', 'TVA', 'FWE', 'DSA', 'NBE', 'LHA'];

// Full matrix (phase-boundary gate). Every track single-car (cheap; covers
// physics/line/track + walls@monaco + elevation@spa), plus a small multi-car pack
// on the two most relevant tracks to exercise car-car racecraft/collisions.
// aiCount 5 was dropped — at ~163s/config it made the gate impractical (~20min).
// Miami is the PRIMARY baseline — the most authored & accurate circuit — so it leads
// and gets the most coverage: pace (1-car), racecraft (3-car), and damage-on.
const FULL_MATRIX = [
  { id: 'miami-1', track: 'miami', aiCount: 1, maxLaps: 2 },
  { id: 'miami-3', track: 'miami', aiCount: 3, maxLaps: 2 },
  // Miami races clean, so this mainly guards "still clean under damage" (no phantom
  // collisions/damage); the barrier-damage MODEL itself is exercised by monaco-1-dmg.
  { id: 'miami-3-dmg', track: 'miami', aiCount: 3, maxLaps: 2, damageMode: 'some' },
  // Secondary tracks, each for a distinct stressor:
  { id: 'monza-1', track: 'monza', aiCount: 1, maxLaps: 2 },     // high-speed / CCD
  { id: 'monza-3', track: 'monza', aiCount: 3, maxLaps: 2 },     // high-speed racecraft
  { id: 'spa-1', track: 'spa', aiCount: 1, maxLaps: 2 },         // elevation / slope
  { id: 'monaco-1', track: 'monaco', aiCount: 1, maxLaps: 2 },   // walls
  // Wall-heavy single car (~8 hits/lap) — exercises the barrier-damage model + limiter.
  { id: 'monaco-1-dmg', track: 'monaco', aiCount: 1, maxLaps: 2, damageMode: 'some' },
];
// Fast subset (per-step gate during a refactor): one lap each. Miami leads (primary
// baseline); monza kept for high-speed / CCD contrast. ~35s.
const FAST_MATRIX = [
  { id: 'miami-fast', track: 'miami', aiCount: 1, maxLaps: 1 },
  { id: 'monza-fast', track: 'monza', aiCount: 1, maxLaps: 1 },
];

function round(x, dp) {
  if (x == null || !Number.isFinite(x)) return x ?? null;
  const f = 10 ** dp;
  return Math.round(x * f) / f;
}

function eventCounts(events) {
  const counts = {};
  for (const e of events || []) {
    const k = e.type || 'unknown';
    counts[k] = (counts[k] || 0) + 1;
  }
  return counts;
}

/** Reduce a full getResults() to a stable, low-noise digest. */
function digest(res, damageByDriver = {}) {
  return {
    frames: res.frames,
    duration: round(res.duration, 2),
    events: eventCounts(res.events),
    cars: res.results.map(r => ({
      position: r.position,
      driver: r.driver,
      laps: r.laps,
      bestLap: round(r.bestLap, 3),
      maxSpeed: round(r.maxSpeed, 2),
      totalDistance: round(r.totalDistance, 1),
      wallHits: r.wallHits,
      rescues: r.rescues,
      carCollisions: r.carCollisions,
      damage: round(damageByDriver[r.driver] ?? 0, 1),
      dnf: !!r.dnf,
    })),
  };
}

async function runConfig(cfg) {
  const driver = DRIVER_POOL.slice(0, cfg.aiCount).join(',');
  const sim = new DeterministicSimulator(cfg.track, {
    deterministic: true,
    seed: SEED,
    aiCount: cfg.aiCount,
    maxLaps: cfg.maxLaps,
    gameMode: 'race',
    weather: 'clear',
    damageMode: cfg.damageMode || 'none',
    difficulty: 'hard',
    driver,
    fuelLoad: 60,
    timestep: 1 / 60,
    // Use the precomputed optimized line the browser game ships with — faster and
    // more representative than regenerating+optimizing the line on every gate run.
    optimizedLine: `circuits/${cfg.track}-optimized.json`,
  });
  await sim.init();
  await sim.run();
  // Final per-driver damage (0-100) for the digest — not exposed by getResults().
  const damageByDriver = {};
  for (const a of sim.aiDrivers || []) damageByDriver[a.driverCode] = a.physics?.damage ?? 0;
  return digest(sim.getResults(), damageByDriver);
}

function goldenPath(id) {
  return join(BASELINE_DIR, `${id}.json`);
}

function stable(obj) {
  return JSON.stringify(obj, Object.keys(obj).length ? undefined : undefined, 0);
}

function diff(a, b, path = '') {
  const out = [];
  const ak = a && typeof a === 'object', bk = b && typeof b === 'object';
  if (ak && bk) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) out.push(...diff(a[k], b[k], path ? `${path}.${k}` : k));
  } else if (JSON.stringify(a) !== JSON.stringify(b)) {
    out.push(`  ${path}: golden=${JSON.stringify(a)} got=${JSON.stringify(b)}`);
  }
  return out;
}

async function main() {
  const args = process.argv.slice(2);
  const capture = args.includes('--capture');
  const check = args.includes('--check');
  const fast = args.includes('--fast');
  const onlyIdx = args.indexOf('--only');
  const only = onlyIdx >= 0 ? args[onlyIdx + 1] : null;

  if (!capture && !check) {
    console.error('Usage: node test/baseline.js (--capture | --check) [--fast] [--only <id>]');
    process.exit(2);
  }

  let matrix = fast ? FAST_MATRIX : FULL_MATRIX;
  if (only) matrix = matrix.concat(FULL_MATRIX, FAST_MATRIX).filter(c => c.id === only)
    .filter((c, i, a) => a.findIndex(x => x.id === c.id) === i);
  if (only && matrix.length === 0) { console.error(`Unknown config id: ${only}`); process.exit(2); }

  if (capture && !existsSync(BASELINE_DIR)) mkdirSync(BASELINE_DIR, { recursive: true });

  const node = process.version;
  let failures = 0;

  for (const cfg of matrix) {
    const t0 = Date.now();
    const d = await runConfig(cfg);
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    const record = { node, config: cfg, digest: d };

    if (capture) {
      writeFileSync(goldenPath(cfg.id), JSON.stringify(record, null, 2) + '\n');
      console.log(`captured ${cfg.id} (${secs}s)`);
    } else {
      const path = goldenPath(cfg.id);
      if (!existsSync(path)) { console.error(`MISSING golden ${cfg.id} — run --capture`); failures++; continue; }
      const golden = JSON.parse(readFileSync(path, 'utf8'));
      if (golden.node !== node) {
        console.error(`WARN ${cfg.id}: golden Node ${golden.node} != current ${node} — digest is env-scoped; recapture on this env.`);
      }
      const d2 = diff(golden.digest, d);
      if (d2.length === 0) {
        console.log(`ok   ${cfg.id} (${secs}s)`);
      } else if (cfg.quarantine) {
        // Non-blocking: known order-dependent (determinism bug under investigation).
        console.log(`quar ${cfg.id} (${secs}s) — order-dependent, non-blocking:\n${d2.join('\n')}`);
      } else {
        console.error(`FAIL ${cfg.id} (${secs}s):\n${d2.join('\n')}`);
        failures++;
      }
    }
  }

  if (check && failures > 0) { console.error(`\nbaseline:check FAILED (${failures} config(s) drifted)`); process.exit(1); }
  console.log(capture ? '\nbaseline capture complete' : '\nbaseline:check passed');
}

main().catch(e => { console.error(e); process.exit(1); });
