#!/usr/bin/env node
// Tests for the per-corner optimizer axis generator. The axes must be NEUTRAL at
// baseline (reproduce the current line) and tunable:
//   - speed cap/floor over a narrow apex window, seeded just off the natural apex
//     speed (non-binding) so lowering the cap slows / raising the floor commits;
//   - geometry nudge seeded at the corner's CURRENT offset-from-centerline so
//     blending toward it is a no-op; the apex offset is the tunable L/R axis.
import assert from 'node:assert/strict';
import { buildCornerAxes, slug, signedOffsetToPolyline } from '../scripts/corner-axes.js';

const corners = [
  { name: 'T1', entryDistance: 100, apexDistance: 140, exitDistance: 190, apexTargetSpeedKmh: 95.4, entryOffsetSeed: 1.0, apexOffsetSeed: 2.3, exitOffsetSeed: 0.5 },
  { name: 'Turn 9', entryDistance: 800, apexDistance: 850, exitDistance: 905, apexTargetSpeedKmh: 230.2, entryOffsetSeed: -2.0, apexOffsetSeed: -3.1, exitOffsetSeed: -1.0 },
];

const axes = buildCornerAxes(corners, { offsetHeadroom: 4, minClearance: 5, speedWindow: 15, speedMargin: 3 });

// 1. One cap, floor, geometry hint per corner.
assert.equal(axes.speedCaps.length, 2);
assert.equal(axes.speedFloors.length, 2);
assert.equal(axes.geometryHints.length, 2);

// 2. Cap seeded just ABOVE natural (non-binding), floor just BELOW (non-binding).
assert.equal(axes.speedCaps[0].maxSpeedKmh, 98);   // round(95.4)+3
assert.equal(axes.speedFloors[0].minSpeedKmh, 92); // round(95.4)-3
assert.equal(axes.speedCaps[1].maxSpeedKmh, 233);
assert.equal(axes.speedFloors[1].minSpeedKmh, 227);

// 3. Speed window is the apex ±speedWindow, clamped to [entry,exit].
assert.equal(axes.speedCaps[0].startDistance, 125); // 140-15
assert.equal(axes.speedCaps[0].endDistance, 155);   // 140+15
assert.equal(axes.speedFloors[1].startDistance, 835);
assert.equal(axes.speedFloors[1].endDistance, 865);

// 4. Geometry hint seeded at the current offset (neutral); interior points carry it.
const g0 = axes.geometryHints[0];
assert.equal(g0.blendWeight, 1.0);
assert.equal(g0.maxAbsOffset, 6); // round(max(|1|,|2.3|,|0.5|) + 4)
assert.equal(axes.geometryHints[1].maxAbsOffset, 7); // round(max(|-2|,|-3.1|,|-1|) + 4)
// Profile follows the line's actual entry/apex/exit offsets (neutral baseline).
assert.deepEqual(g0.offsetProfile.map(p => p.offset), [1.0, 2.3, 0.5]);
assert.deepEqual(g0.offsetProfile.map(p => p.dist), [100, 140, 190]);
assert.deepEqual(axes.geometryHints[1].offsetProfile.map(p => p.offset), [-2.0, -3.1, -1.0]);

// 5. Auto-prefixed, unique ids.
const ids = [...axes.speedCaps, ...axes.speedFloors, ...axes.geometryHints].map(h => h.id);
assert.ok(ids.every(id => id.startsWith('auto_c')));
assert.equal(new Set(ids).size, ids.length);
assert.equal(axes.geometryHints[0].id, 'auto_c0_t1_geom');

// 6. slug helper.
assert.equal(slug('Turn 9'), 'turn_9');

// 7. signedOffsetToPolyline: a point offset perpendicular from a straight centerline
//    returns ~that offset (sign consistent), and ~0 on the line.
{
  const center = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 20, z: 0 }]; // along +x
  const onLine = signedOffsetToPolyline(10, 0, center);
  assert.ok(Math.abs(onLine) < 1e-6, 'on-line offset ~0');
  const offLeft = signedOffsetToPolyline(10, 3, center);   // +z side
  const offRight = signedOffsetToPolyline(10, -3, center); // -z side
  assert.ok(Math.abs(Math.abs(offLeft) - 3) < 1e-6, 'magnitude ~3');
  assert.ok(Math.abs(Math.abs(offRight) - 3) < 1e-6, 'magnitude ~3');
  assert.ok(Math.sign(offLeft) !== Math.sign(offRight), 'opposite sides opposite sign');
}

console.log('corner-axes tests passed');
