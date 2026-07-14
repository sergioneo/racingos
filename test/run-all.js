#!/usr/bin/env node
/**
 * Full test aggregator: unit tests (run-unit.js) + behavioral scenario suite
 * (runner.js). Slower than `npm test` (the scenario suite runs many deterministic
 * sims) — intended for phase boundaries / pre-commit, not per-edit iteration.
 */

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import process from 'node:process';

const __dirname = dirname(fileURLToPath(import.meta.url));

function run(label, args) {
  console.log(`\n=== ${label} ===`);
  const r = spawnSync(process.execPath, args, { stdio: 'inherit', timeout: 1200000 });
  return r.status === 0;
}

const unitOk = run('unit tests', [join(__dirname, 'run-unit.js')]);
const scenariosOk = run('scenario regression check', [join(__dirname, 'check-scenarios.js')]);

if (!unitOk || !scenariosOk) {
  console.error(`\nrun-all FAILED (unit=${unitOk ? 'ok' : 'fail'}, scenarios=${scenariosOk ? 'ok' : 'fail'})`);
  process.exit(1);
}
console.log('\nrun-all passed');
