#!/usr/bin/env node
// ghost-geo-fit: fit a 2D similarity transform (scale + rotation + translation,
// with reflection + phase search) mapping FastF1 (x,y) onto a RacingOS track
// loop, so an imported real lap lands on our circuit.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  solveSimilarity2D,
  applyTransform,
  fitFastF1ToLoop,
} from '../ghosts/ghost-geo-fit.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

function rot(a) { return [Math.cos(a), -Math.sin(a), Math.sin(a), Math.cos(a)]; }

// --- solveSimilarity2D recovers a known scale/rotation/translation --------
{
  const src = [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: 2, y: 3 },
  ];
  const s = 2.5, a = 0.7, tx = 100, ty = -50;
  const [c0, c1, c2, c3] = rot(a);
  const dst = src.map((p) => ({
    x: s * (c0 * p.x + c1 * p.y) + tx,
    y: s * (c2 * p.x + c3 * p.y) + ty,
  }));

  const t = solveSimilarity2D(src, dst);
  assert.ok(Math.abs(t.scale - s) < 1e-6, `scale ~${s}, got ${t.scale}`);
  for (let i = 0; i < src.length; i++) {
    const [X, Y] = applyTransform(t, src[i].x, src[i].y);
    assert.ok(Math.abs(X - dst[i].x) < 1e-6 && Math.abs(Y - dst[i].y) < 1e-6, 'point maps exactly');
  }
}

// --- fitFastF1ToLoop recovers a transformed, phase-shifted, reflected loop -
{
  // Reference loop: an ellipse (asymmetric so rotation/phase are well-defined).
  const N = 240;
  const loop = [];
  for (let i = 0; i < N; i++) {
    const th = (i / N) * 2 * Math.PI;
    loop.push({ x: 300 * Math.cos(th), z: 150 * Math.sin(th) });
  }

  // Arc-length cumulative distances of the loop (real FastF1 rel_distance is
  // arc-length-normalised, so the synthetic must be too).
  const cum = [0];
  for (let i = 1; i < N; i++) cum.push(cum[i - 1] + Math.hypot(loop[i].x - loop[i - 1].x, loop[i].z - loop[i - 1].z));
  const total = cum[N - 1] + Math.hypot(loop[0].x - loop[N - 1].x, loop[0].z - loop[N - 1].z);

  // Build a "FastF1" trace = the same loop, reflected in x, scaled, rotated,
  // translated (mimicking FastF1's own coordinate frame), and started at a
  // different point in the lap (phase offset).
  const s = 8, a = 1.2, tx = 5000, ty = -3000;
  const [r0, r1, r2, r3] = rot(a);
  const phaseIdx = 57;
  const fastf1 = [];
  for (let k = 0; k < N; k++) {
    const idx = (k + phaseIdx) % N;
    const src = loop[idx];
    const rx = -src.x; // reflect in x
    const ry = src.z;
    const arcFromStart = ((cum[idx] - cum[phaseIdx]) % total + total) % total;
    fastf1.push({
      relDistance: arcFromStart / total,
      x: s * (r0 * rx + r1 * ry) + tx,
      y: s * (r2 * rx + r3 * ry) + ty,
    });
  }

  const fit = fitFastF1ToLoop({ fastf1, loop });
  assert.ok(fit.reflected === true, 'reflection detected');
  // Applying the fit to each FastF1 point should land on the loop (low error).
  let maxErr = 0;
  for (const f of fastf1) {
    const [X, Z] = applyTransform(fit.transform, f.x, f.y);
    // nearest loop point distance
    let best = Infinity;
    for (const p of loop) {
      const d = Math.hypot(X - p.x, Z - p.z);
      if (d < best) best = d;
    }
    maxErr = Math.max(maxErr, best);
  }
  // Residual is polyline-interpolation error on the discretised ellipse (~1% of
  // the axes), not fit error — scale/rotation/reflection/phase are recovered.
  assert.ok(maxErr < 3, `transformed points land on the loop, maxErr=${maxErr}`);
  assert.ok(fit.rmse < 3, `low rmse, got ${fit.rmse}`);
}

// --- real ANT Miami lap fits the real Miami racing line -------------------
{
  const parsed = (await import('../ghosts/fastf1-import.js')).parseFastF1Telemetry(
    JSON.parse(readFileSync(join(__dirname, 'fixtures/fastf1-ant-miami-q.json'), 'utf8')),
  );
  const line = JSON.parse(readFileSync(join(__dirname, '../circuits/miami-optimized.json'), 'utf8')).racingLine;
  const loop = line.waypoints.map((w) => ({ x: w.x, z: w.z }));

  const fastf1 = parsed.samples.map((sm) => ({ relDistance: sm.relDistance, x: sm.x, y: sm.y }));
  const fit = fitFastF1ToLoop({ fastf1, loop });

  // Loop diagonal extent, to express fit quality as a fraction of track size.
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of loop) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
  }
  const extent = Math.hypot(maxX - minX, maxZ - minZ);
  assert.ok(fit.rmse < 0.05 * extent, `real fit rmse ${fit.rmse.toFixed(1)}m should be <5% of extent ${extent.toFixed(0)}m`);
}

console.log('ghost-geo-fit tests passed');
