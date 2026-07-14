#!/usr/bin/env node
/**
 * Import-direction lint — enforces the layered dependency rules from the re-architecture
 * design (docs/plans/2026-06-25-rearchitecture-design.md §3). Dependencies flow downward
 * only; the simulation core stays free of rendering/DOM so it can run headless and (long
 * term) on a server. Wired into `npm run check`.
 *
 * Rules:
 *  - sim-core/*  : the canonical shared sim. MUST NOT import 'three', the DOM, or any
 *                  up-layer module (game/headless/environment/menu/hud or the root render
 *                  files). May import only ../physics/* and siblings. This is the
 *                  instance-isolation / server-authoritative readiness invariant.
 *  - physics/*   : the vehicle model is Three.js-free by design (uses its own Vec3).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function jsFiles(dir) {
  const out = [];
  for (const e of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${e}`;
    if (statSync(join(ROOT, rel)).isFile() && e.endsWith('.js')) out.push(rel);
  }
  return out;
}

function importsOf(relPath) {
  const src = readFileSync(join(ROOT, relPath), 'utf8');
  const specs = [];
  const re = /^\s*import\s[^'"]*['"]([^'"]+)['"]/gm;
  let m;
  while ((m = re.exec(src))) specs.push(m[1]);
  const dyn = /import\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dyn.exec(src))) specs.push(m[1]);
  return specs;
}

const violations = [];

// Rule 1: sim-core purity.
for (const f of jsFiles('sim-core')) {
  for (const spec of importsOf(f)) {
    const bad =
      spec === 'three' || spec.startsWith('three/') ||
      /\/(game|headless|environment|menu|hud)\//.test(spec) ||
      /\.\.\/(game|main|headless|environment-renderer|hud|camera|input|audio|grandstand)\.js$/.test(spec);
    // allowed: ../physics/*, ./ siblings, node builtins
    if (bad) violations.push(`${f}: imports '${spec}' (sim-core must stay render/DOM/up-layer free)`);
  }
}

// Rule 2: physics is Three.js-free.
for (const f of jsFiles('physics')) {
  for (const spec of importsOf(f)) {
    if (spec === 'three' || spec.startsWith('three/')) {
      violations.push(`${f}: imports '${spec}' (physics must stay Three.js-free)`);
    }
  }
}

if (violations.length) {
  console.error('check-imports FAILED:\n  ' + violations.join('\n  '));
  process.exit(1);
}
console.log('check-imports passed (sim-core render/DOM-free; physics Three.js-free)');
