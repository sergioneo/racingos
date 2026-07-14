#!/usr/bin/env node
/**
 * pace-optimizer.js
 *
 * Coordinate-descent hill-climber for RacingOS racing line parameters.
 * Tunes speed caps, speed floors, curvature guards, and geometry hint weights
 * from a track's reference hints JSON to find the fastest clean lap time.
 *
 * Each evaluation: write modified hints → precompute racing line (~45s) →
 * run headless benchmark (~35s) → score → keep if improved.
 * Expected rate: ~90-120s/eval. 4h budget → ~120-160 evaluations.
 *
 * Usage:
 *   node scripts/pace-optimizer.js [--track miami] [--budget 14400] [--seed 42]
 *   node scripts/pace-optimizer.js --resume /tmp/pace-optimizer-miami-checkpoint.json
 *   node scripts/pace-optimizer.js --dryRun   # print parameter space and exit
 *
 * On exit the original reference hints file is always restored.
 * The best hints found are saved separately — copy them manually if they
 * look good, then regenerate the racing line.
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { spawnSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// ─── CLI ─────────────────────────────────────────────────────────────────────

const argv = process.argv.slice(2);
function arg(name, def) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def;
}

const TRACK       = arg('track', 'miami');
const BUDGET_S    = Number(arg('budget', 14400));
const SEED        = Number(arg('seed', 42));
const LAPS        = Number(arg('laps', 4));
const DRIVER      = arg('driver', 'LVO');
const LOG_DIR     = arg('logDir', '/private/tmp');
const RESUME_PATH = arg('resume', null);
const WALL_PEN    = Number(arg('wallPenalty', 3));
const RESCUE_PEN  = Number(arg('rescuePenalty', 8));
const DRY_RUN     = argv.includes('--dryRun');

// ─── Deterministic PRNG (mulberry32) ─────────────────────────────────────────

let prng = SEED >>> 0;

function rand() {
  prng += 0x6d2b79f5;
  let t = Math.imul(prng ^ (prng >>> 15), prng | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 0x100000000;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ─── Paths ───────────────────────────────────────────────────────────────────

// HINTS_PATH is the working file precompute reads (and that we restore on exit).
// HINTS_SRC is the baseline we optimize FROM (defaults to the working file, but
// can be a corner-axes file via --hints).
const HINTS_PATH   = join(ROOT, 'ai', 'reference-hints', `${TRACK}.json`);
const HINTS_SRC    = arg('hints', null);
const BASELINE_SRC = HINTS_SRC ? join(ROOT, HINTS_SRC) : HINTS_PATH;
const LOG_PATH     = join(LOG_DIR, `pace-optimizer-${TRACK}-log.jsonl`);
const CKPT_PATH    = RESUME_PATH || join(LOG_DIR, `pace-optimizer-${TRACK}-checkpoint.json`);
const BEST_PATH    = join(LOG_DIR, `pace-optimizer-${TRACK}-best-hints.json`);
const HL_OUT_PATH  = join(LOG_DIR, `pace-optimizer-${TRACK}-headless.json`);

// ─── Load baseline hints ──────────────────────────────────────────────────────

if (!existsSync(HINTS_PATH)) {
  process.stderr.write(`No reference hints found: ${HINTS_PATH}\n`);
  process.stderr.write(`Only tracks with a hints file can be optimized.\n`);
  process.exit(1);
}
if (!existsSync(BASELINE_SRC)) {
  process.stderr.write(`Baseline hints not found: ${BASELINE_SRC}\n`);
  process.exit(1);
}

// Always restore the ORIGINAL working file on exit (not the corner-axes baseline).
const ORIGINAL_WORKING_TEXT = readFileSync(HINTS_PATH, 'utf8');
const BASELINE_TEXT   = readFileSync(BASELINE_SRC, 'utf8');
const BASELINE_HINTS  = JSON.parse(BASELINE_TEXT);

// ─── Parameter space ─────────────────────────────────────────────────────────

function snap(v, step, precision) {
  return parseFloat((Math.round(v / step) * step).toFixed(precision));
}

function buildParamDefs(hints) {
  const defs = [];

  for (const item of hints.speedCaps || []) {
    const b = item.maxSpeedKmh;
    defs.push({
      key: `speedCaps|${item.id}|maxSpeedKmh`,
      label: item.id.replace(/^miami_2025_/, '').replace(/_/g, ' '),
      section: 'speedCaps', itemId: item.id, field: 'maxSpeedKmh',
      baseline: b,
      min: Math.max(40, snap(b - 30, 5, 0)),
      max: snap(b + 30, 5, 0),
      step: 5, precision: 0,
    });
  }

  for (const item of hints.speedFloors || []) {
    const b = item.minSpeedKmh;
    defs.push({
      key: `speedFloors|${item.id}|minSpeedKmh`,
      label: item.id.replace(/^miami_2025_/, '').replace(/_/g, ' '),
      section: 'speedFloors', itemId: item.id, field: 'minSpeedKmh',
      baseline: b,
      min: Math.max(40, snap(b - 25, 5, 0)),
      max: snap(b + 25, 5, 0),
      step: 5, precision: 0,
    });
  }

  for (const item of hints.curvatureGuards || []) {
    const b = item.maxCurvature;
    const step = parseFloat((b * 0.1).toFixed(6));
    defs.push({
      key: `curvatureGuards|${item.id}|maxCurvature`,
      label: item.id.replace(/^miami_2025_/, '').replace(/_/g, ' '),
      section: 'curvatureGuards', itemId: item.id, field: 'maxCurvature',
      baseline: b,
      min: parseFloat((b * 0.5).toFixed(6)),
      max: parseFloat((b * 1.7).toFixed(6)),
      step, precision: 6,
    });
  }

  for (const item of hints.geometryHints || []) {
    // Auto per-corner geometry nudges: tune the SIGNED apex offset (move L/R).
    if (item.id.startsWith('auto_') && Array.isArray(item.offsetProfile)) {
      const b = apexOffsetOf(item);
      const m = item.maxAbsOffset ?? 4;
      defs.push({
        key: `geometryHints|${item.id}|apexOffset`,
        label: item.id.replace(/_geom$/, '').replace(/_/g, ' ') + ' L/R',
        section: 'geometryHints', itemId: item.id, field: 'apexOffset',
        baseline: b,
        min: -m, max: m, step: 0.5, precision: 1,
      });
      continue;
    }
    // Hand/telemetry geometry hints: tune blend (and max offset).
    defs.push({
      key: `geometryHints|${item.id}|blendWeight`,
      label: item.id.replace(/^miami_/, '').replace(/_/g, ' ') + ' blend',
      section: 'geometryHints', itemId: item.id, field: 'blendWeight',
      baseline: item.blendWeight,
      min: 0.2, max: 1.0, step: 0.05, precision: 2,
    });
    if (item.maxAbsOffset != null) {
      const b = item.maxAbsOffset;
      const step = parseFloat((b * 0.1).toFixed(2));
      defs.push({
        key: `geometryHints|${item.id}|maxAbsOffset`,
        label: item.id.replace(/^miami_/, '').replace(/_/g, ' ') + ' maxOffset',
        section: 'geometryHints', itemId: item.id, field: 'maxAbsOffset',
        baseline: b,
        min: parseFloat((b * 0.4).toFixed(2)),
        max: parseFloat((b * 2.0).toFixed(2)),
        step, precision: 2,
      });
    }
  }

  return defs;
}

// The apex offset of an auto geometry hint = the offset of its interior (non-end)
// profile points (the endpoints stay 0 for a smooth ramp).
function apexOffsetOf(item) {
  const pts = item.offsetProfile || [];
  for (let i = 1; i < pts.length - 1; i++) if (pts[i] && pts[i].offset != null) return pts[i].offset;
  return 0;
}

const PARAM_DEFS = buildParamDefs(BASELINE_HINTS);

function baselineValues() {
  return Object.fromEntries(PARAM_DEFS.map(d => [d.key, d.baseline]));
}

// ─── Apply parameter values to hints object ───────────────────────────────────

function applyValues(values) {
  const hints = JSON.parse(JSON.stringify(BASELINE_HINTS));
  for (const def of PARAM_DEFS) {
    const v = values[def.key];
    if (v == null) continue;
    const item = hints[def.section]?.find(x => x.id === def.itemId);
    if (!item) continue;
    if (def.field === 'apexOffset') {
      // Set the interior profile points (move the corner line L/R), keep ends at 0.
      const pts = item.offsetProfile || [];
      for (let i = 1; i < pts.length - 1; i++) pts[i].offset = v;
    } else {
      item[def.field] = v;
    }
  }
  return hints;
}

// ─── Evaluate ────────────────────────────────────────────────────────────────

let evalIdx = 0;
let aborted = false; // set by SIGINT/SIGTERM, or by detecting a signal-killed child eval

function evaluate(values, label) {
  evalIdx++;
  const n = evalIdx;
  const t0 = Date.now();

  // Write candidate hints
  writeFileSync(HINTS_PATH, JSON.stringify(applyValues(values), null, 2));

  // Precompute racing line
  const pc = spawnSync('node', ['precompute-racing-lines.js', TRACK], {
    cwd: ROOT, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 150_000,
  });

  // A child killed by a signal (e.g. Ctrl-C hits the process group) means abort,
  // not a normal eval failure — flag it so the loop stops cleanly.
  if (pc.signal) { aborted = true; return { score: 9999, error: 'aborted' }; }
  if (pc.status !== 0 || pc.error) {
    appendLog({ n, label, error: 'precompute-failed', wallMs: Date.now() - t0 });
    process.stdout.write(`  #${n} [${label}]: PRECOMPUTE FAILED\n`);
    return { score: 9999, error: 'precompute-failed' };
  }

  // Headless benchmark
  const maxTimeSecs = LAPS * 115;
  const hl = spawnSync('node', [
    'headless.js',
    '--track', TRACK,
    '--aiCount', '1',
    '--driver', DRIVER,
    '--maxLaps', String(LAPS),
    '--maxTime', String(maxTimeSecs),
    '--benchmarkMode', 'true',
    '--debugTelemetry', 'false',
    '--weather', 'clear',
    '--tireCompound', 'SOFT',
    '--fuelLoad', '5',
    '--damageMode', 'none',
    '--output', HL_OUT_PATH,
  ], {
    cwd: ROOT, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: (maxTimeSecs + 45) * 1000,
  });

  if (hl.signal) { aborted = true; return { score: 9999, error: 'aborted' }; }
  if (hl.status !== 0 || hl.error) {
    appendLog({ n, label, error: 'headless-failed', wallMs: Date.now() - t0 });
    process.stdout.write(`  #${n} [${label}]: HEADLESS FAILED\n`);
    return { score: 9999, error: 'headless-failed' };
  }

  let data;
  try { data = JSON.parse(readFileSync(HL_OUT_PATH, 'utf8')); }
  catch (e) {
    appendLog({ n, label, error: 'parse-failed', wallMs: Date.now() - t0 });
    process.stdout.write(`  #${n} [${label}]: PARSE FAILED\n`);
    return { score: 9999, error: 'parse-failed' };
  }

  const res = data.results?.[0];
  if (!res?.bestLap || res.bestLap > 300) {
    appendLog({ n, label, error: 'no-lap', wallMs: Date.now() - t0 });
    process.stdout.write(`  #${n} [${label}]: NO LAP COMPLETED\n`);
    return { score: 9999, error: 'no-lap' };
  }

  const wallMs   = Date.now() - t0;
  const bestLap  = parseFloat(res.bestLap.toFixed(3));
  const wallHits = res.wallHits  || 0;
  const rescues  = res.rescues   || 0;
  const score    = parseFloat((bestLap + WALL_PEN * wallHits + RESCUE_PEN * rescues).toFixed(3));

  appendLog({ n, label, score, bestLap, wallHits, rescues, wallMs });

  const wallS  = (wallMs / 1000).toFixed(0);
  const extras = (wallHits || rescues) ? ` [w${wallHits} r${rescues}]` : '';
  process.stdout.write(`  #${n} [${label}]: score=${score.toFixed(3)}  lap=${bestLap.toFixed(3)}${extras}  (${wallS}s)\n`);

  return { score, bestLap, wallHits, rescues };
}

function appendLog(obj) {
  writeFileSync(LOG_PATH, JSON.stringify(obj) + '\n', { flag: 'a' });
}

// ─── Checkpoint ───────────────────────────────────────────────────────────────

function saveCheckpoint(state) {
  writeFileSync(CKPT_PATH, JSON.stringify(state, null, 2));
}

function loadCheckpoint() {
  if (!existsSync(CKPT_PATH)) return null;
  try { return JSON.parse(readFileSync(CKPT_PATH, 'utf8')); }
  catch { return null; }
}

// ─── Restore hints on exit ────────────────────────────────────────────────────

process.on('exit', () => writeFileSync(HINTS_PATH, ORIGINAL_WORKING_TEXT));

// Graceful abort: a blocking spawnSync means we usually can't run an exit during an
// eval, so instead flag the abort and let the loop stop after the current eval
// (Ctrl-C also signals the child, which evaluate() detects for a near-instant stop).
// A second signal forces an immediate exit (the exit handler still restores hints).
function requestAbort(sig) {
  if (aborted) process.exit(130);
  aborted = true;
  process.stdout.write(`\n[${sig}] abort requested — stopping after the current eval; working hints will be restored. (Press again to force.)\n`);
}
process.on('SIGINT',  () => requestAbort('SIGINT'));
process.on('SIGTERM', () => requestAbort('SIGTERM'));

// ─── Random perturbation restart ─────────────────────────────────────────────

function perturbedRestart(anchor) {
  const values = {};
  for (const def of PARAM_DEFS) {
    const range = (def.max - def.min) * 0.3;
    const jitter = (rand() * 2 - 1) * range;
    const raw = anchor[def.key] + jitter;
    const stepped = Math.round(raw / def.step) * def.step;
    const clamped = Math.max(def.min, Math.min(def.max, stepped));
    values[def.key] = parseFloat(clamped.toFixed(def.precision));
  }
  return values;
}

// ─── Dry run: print param space and exit ─────────────────────────────────────

if (DRY_RUN) {
  process.stdout.write(`\nPace optimizer — ${TRACK.toUpperCase()} parameter space (${PARAM_DEFS.length} params)\n`);
  process.stdout.write(`${'─'.repeat(90)}\n`);
  process.stdout.write(`${'PARAMETER'.padEnd(55)} ${'BASELINE'.padStart(10)}  ${'MIN'.padStart(10)}  ${'MAX'.padStart(10)}  ${'STEP'.padStart(8)}\n`);
  process.stdout.write(`${'─'.repeat(90)}\n`);
  for (const d of PARAM_DEFS) {
    const k = d.key.split('|')[0].padEnd(15) + ' ' + d.key.split('|')[1];
    process.stdout.write(`${k.padEnd(55)} ${String(d.baseline).padStart(10)}  ${String(d.min).padStart(10)}  ${String(d.max).padStart(10)}  ${String(d.step).padStart(8)}\n`);
  }
  process.exit(0);
}

// ─── Header ───────────────────────────────────────────────────────────────────

process.stdout.write(`\nRacingOS pace optimizer — ${TRACK.toUpperCase()}\n`);
process.stdout.write(`${'═'.repeat(60)}\n`);
process.stdout.write(`Parameters  : ${PARAM_DEFS.length}\n`);
process.stdout.write(`Budget      : ${(BUDGET_S / 3600).toFixed(1)}h (${BUDGET_S}s)\n`);
process.stdout.write(`Laps/eval   : ${LAPS}\n`);
process.stdout.write(`Driver      : ${DRIVER}\n`);
process.stdout.write(`PRNG seed   : ${SEED}\n`);
process.stdout.write(`Wall pen    : ${WALL_PEN}s/hit  Rescue pen: ${RESCUE_PEN}s/rescue\n`);
process.stdout.write(`Log         : ${LOG_PATH}\n`);
process.stdout.write(`Checkpoint  : ${CKPT_PATH}\n`);
process.stdout.write(`Best hints  : ${BEST_PATH}\n\n`);

// ─── Initialize or resume ─────────────────────────────────────────────────────

let bestScore  = Infinity;
let bestValues = baselineValues();
let curValues  = { ...bestValues };
let pass       = 0;
let stagnant   = 0;
let stepScale  = 1.0;

const ckpt = loadCheckpoint();
if (ckpt) {
  process.stdout.write(`Resuming from checkpoint: eval=${ckpt.evalIdx}, bestScore=${ckpt.bestScore}\n\n`);
  bestScore  = ckpt.bestScore;
  bestValues = ckpt.bestValues;
  curValues  = ckpt.curValues;
  pass       = ckpt.pass;
  stagnant   = ckpt.stagnant;
  stepScale  = ckpt.stepScale ?? 1.0;
  evalIdx    = ckpt.evalIdx;
  prng       = ckpt.prng ?? (SEED >>> 0);
} else {
  process.stdout.write('=== Baseline evaluation ===\n');
  const baseResult = evaluate(curValues, 'baseline');
  if (Number.isFinite(baseResult.score)) {
    bestScore  = baseResult.score;
    bestValues = { ...curValues };
    writeFileSync(BEST_PATH, JSON.stringify(applyValues(bestValues), null, 2));
  }
}

process.stdout.write(`\nStarting score: ${bestScore.toFixed(3)}\n`);

// ─── Hill-climbing loop ───────────────────────────────────────────────────────

const t0 = Date.now();

while (true) {
  if (aborted) break;
  const elapsed = (Date.now() - t0) / 1000;
  if (elapsed >= BUDGET_S) break;

  pass++;
  const remaining = BUDGET_S - elapsed;
  const rate = evalIdx > 0 ? elapsed / evalIdx : 0;
  const etaEvals = rate > 0 ? Math.floor(remaining / rate) : '?';
  process.stdout.write(
    `\n=== Pass ${pass}  elapsed=${Math.round(elapsed)}s  remaining=${Math.round(remaining)}s  ` +
    `~${etaEvals} evals left  best=${bestScore.toFixed(3)} ===\n`
  );

  const order = shuffle(PARAM_DEFS.map((_, i) => i));
  let passImproved = false;

  for (const pi of order) {
    if ((Date.now() - t0) / 1000 >= BUDGET_S) break;

    const def  = PARAM_DEFS[pi];
    const cur  = curValues[def.key];
    const step = parseFloat((def.step * stepScale).toFixed(def.precision));
    if (step === 0) continue;

    const plus  = parseFloat(Math.min(def.max, cur + step).toFixed(def.precision));
    const minus = parseFloat(Math.max(def.min, cur - step).toFixed(def.precision));

    const candidates = [];
    if (plus  !== cur) candidates.push([plus,  '+']);
    if (minus !== cur) candidates.push([minus, '-']);
    if (candidates.length === 0) continue;

    for (const [candidate, dir] of candidates) {
      if ((Date.now() - t0) / 1000 >= BUDGET_S) break;

      const label = `${def.label.slice(0, 24).padEnd(24)}${dir}`;
      const result = evaluate({ ...curValues, [def.key]: candidate }, label);
      if (aborted) break;

      if (result.score < bestScore) {
        const delta = (bestScore - result.score).toFixed(3);
        process.stdout.write(`  *** NEW BEST: ${result.score.toFixed(3)}  (Δ=-${delta}) ***\n`);
        curValues  = { ...curValues, [def.key]: candidate };
        bestScore  = result.score;
        bestValues = { ...curValues };
        stagnant   = 0;
        stepScale  = 1.0;
        passImproved = true;
        writeFileSync(BEST_PATH, JSON.stringify(applyValues(bestValues), null, 2));
      }
    }
    if (aborted) break;
  }

  if (aborted) {
    saveCheckpoint({ evalIdx, pass, bestScore, bestValues, curValues, stagnant, stepScale, prng, elapsedS: (Date.now() - t0) / 1000 });
    process.stdout.write(`\nAborted — checkpoint saved, best score ${bestScore.toFixed(3)}. Resume with --resume ${CKPT_PATH}\n`);
    break;
  }

  if (!passImproved) {
    stagnant++;
    process.stdout.write(`  No improvement this pass (stagnant streak: ${stagnant})\n`);

    if (stagnant === 2) {
      stepScale = Math.max(0.25, stepScale * 0.5);
      process.stdout.write(`  Step scale reduced → ${stepScale}\n`);
    } else if (stagnant === 3) {
      stepScale = Math.max(0.25, stepScale * 0.5);
      process.stdout.write(`  Step scale reduced → ${stepScale}\n`);
    } else if (stagnant >= 4) {
      // Random restart with perturbation around best known point
      process.stdout.write(`  Stagnant for ${stagnant} passes — random restart (25% range perturbation)\n`);
      const candidate = perturbedRestart(bestValues);
      const result = evaluate(candidate, 'restart');
      if (result.score < bestScore) {
        process.stdout.write(`  *** RESTART IMPROVED: ${result.score.toFixed(3)} ***\n`);
        curValues  = candidate;
        bestScore  = result.score;
        bestValues = { ...candidate };
        writeFileSync(BEST_PATH, JSON.stringify(applyValues(bestValues), null, 2));
      } else if (result.score < bestScore * 1.05) {
        // Restart is close — explore from here
        curValues = candidate;
        process.stdout.write(`  Restart close to best — exploring from new point\n`);
      } else {
        // Restart much worse — go back to best and try fresh full-range exploration
        curValues = { ...bestValues };
        process.stdout.write(`  Restart failed — returning to best known point\n`);
      }
      stagnant  = 0;
      stepScale = 1.0;
    }
  }

  saveCheckpoint({ evalIdx, pass, bestScore, bestValues, curValues, stagnant, stepScale, prng, elapsedS: (Date.now() - t0) / 1000 });
}

// ─── Final report ─────────────────────────────────────────────────────────────

const totalS = (Date.now() - t0) / 1000;

process.stdout.write(`\n${'═'.repeat(60)}\n`);
process.stdout.write(`OPTIMIZATION COMPLETE\n`);
process.stdout.write(`${'═'.repeat(60)}\n`);
process.stdout.write(`Evaluations : ${evalIdx}\n`);
process.stdout.write(`Wall time   : ${(totalS / 60).toFixed(1)} min\n`);
process.stdout.write(`Best score  : ${bestScore.toFixed(3)}\n\n`);

// Parameter diff vs baseline
const changed = PARAM_DEFS.filter(d => {
  const v = bestValues[d.key] ?? d.baseline;
  return Math.abs(v - d.baseline) > d.step * 0.4;
});

if (changed.length > 0) {
  process.stdout.write(`Changed parameters (${changed.length}/${PARAM_DEFS.length}):\n`);
  const col = 46;
  for (const d of changed) {
    const from  = d.baseline;
    const to    = bestValues[d.key];
    const delta = to - from;
    const sign  = delta >= 0 ? '+' : '';
    const section = d.section.replace('speedCaps', 'cap')
      .replace('speedFloors', 'floor')
      .replace('curvatureGuards', 'curv')
      .replace('geometryHints', 'geom');
    const name = `[${section}] ${d.label}`;
    process.stdout.write(`  ${name.padEnd(col)} ${String(from).padStart(10)} → ${String(to).padStart(10)}  (${sign}${parseFloat(delta.toFixed(d.precision))})\n`);
  }
} else {
  process.stdout.write(`No parameters changed from baseline (baseline may already be optimal,\n`);
  process.stdout.write(`or the budget was too small to escape the starting neighborhood).\n`);
}

process.stdout.write(`\nBest hints saved to:\n  ${BEST_PATH}\n\n`);
process.stdout.write(`To apply and rebuild:\n`);
process.stdout.write(`  cp ${BEST_PATH} ${HINTS_PATH}\n`);
process.stdout.write(`  node precompute-racing-lines.js ${TRACK}\n\n`);
