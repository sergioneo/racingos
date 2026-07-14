#!/usr/bin/env node
/**
 * Scenario regression gate. Runs the behavioral scenario suite and fails ONLY if a
 * scenario that is supposed to pass (test/baselines/scenarios-baseline.json `mustPass`)
 * regresses. ~30 scenarios were already failing on `main` before the re-architecture
 * (verified at branch point 26fad54 — identical 19/30), so the raw `node test/runner.js`
 * is ~60% red for reasons unrelated to this work; gating on it directly is meaningless.
 * This makes the suite useful again: it catches NEW breakage of the 19 working scenarios
 * while tolerating the pre-existing failures (which are tracked in the baseline for triage).
 *
 * Usage: node test/check-scenarios.js
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const baseline = JSON.parse(readFileSync(join(__dirname, 'baselines', 'scenarios-baseline.json'), 'utf8'));
const mustPass = new Set(baseline.mustPass);

const outFile = join(mkdtempSync(join(tmpdir(), 'scen-')), 'results.json');
const r = spawnSync(process.execPath, [join(__dirname, 'runner.js'), '--output', outFile], { encoding: 'utf8', timeout: 600000 });

let results;
try {
  results = JSON.parse(readFileSync(outFile, 'utf8')).results;
} catch {
  console.error('check-scenarios: could not read scenario results\n' + (r.stderr || r.stdout || '').slice(-500));
  process.exit(1);
}

const byFile = new Map(results.map((x) => [x.file, x.passed]));
const regressions = [...mustPass].filter((f) => byFile.get(f) === false);
const newlyPassing = results.filter((x) => x.passed && !mustPass.has(x.file)).map((x) => x.file);
const stillFailing = results.filter((x) => !x.passed).length;

console.log(`scenarios: ${results.filter((x) => x.passed).length} pass / ${stillFailing} fail ` +
            `(baseline: ${mustPass.size} must-pass, ${baseline.preexistingFailures.length} pre-existing fail)`);
if (newlyPassing.length) {
  console.log(`  ${newlyPassing.length} previously-failing scenario(s) now PASS — consider promoting to mustPass:\n    ` + newlyPassing.join('\n    '));
}
if (regressions.length) {
  console.error(`check-scenarios FAILED — ${regressions.length} previously-passing scenario(s) regressed:\n  ` + regressions.join('\n  '));
  process.exit(1);
}
console.log('check-scenarios passed (no regressions in the must-pass set)');
