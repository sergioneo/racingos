#!/usr/bin/env node
import assert from 'node:assert/strict';
import { lookupReferenceTime, toLapDistance, buildReferenceSamples } from '../game/lap-delta.js';

// Reference lap samples mirror bestPlayerLapTrace.samples: { distance, t }.
const samples = [
  { distance: 0, t: 0 },
  { distance: 100, t: 4 },
  { distance: 200, t: 7 },
  { distance: 300, t: 9 },
];

// Exact match on a sample distance returns that sample's time.
{
  assert.equal(lookupReferenceTime(samples, 0), 0);
  assert.equal(lookupReferenceTime(samples, 100), 4);
  assert.equal(lookupReferenceTime(samples, 300), 9);
}

// Between two samples: linear interpolation of time over distance.
{
  // halfway between distance 100 (t=4) and 200 (t=7) -> 5.5
  assert.equal(lookupReferenceTime(samples, 150), 5.5);
  // quarter way between 0 (t=0) and 100 (t=4) -> 1
  assert.equal(lookupReferenceTime(samples, 25), 1);
}

// Distance before the first sample returns null (no reference yet).
{
  assert.equal(lookupReferenceTime(samples, -10), null);
}

// Distance past the last sample returns null (out of reference range).
{
  assert.equal(lookupReferenceTime(samples, 350), null);
}

// Fewer than two samples cannot be interpolated -> null.
{
  assert.equal(lookupReferenceTime([], 50), null);
  assert.equal(lookupReferenceTime([{ distance: 0, t: 0 }], 0), null);
  assert.equal(lookupReferenceTime(null, 50), null);
}

// Non-finite distance is rejected.
{
  assert.equal(lookupReferenceTime(samples, NaN), null);
}

// toLapDistance: convert absolute racing-line distance into "distance into the
// lap" relative to where the lap started, wrapping around the lap total. This
// makes a lap whose start is not at distance 0 (authored tracks) monotonic.
{
  const total = 5410;
  const start = 5198; // finish line sits partway along the racing line
  assert.equal(toLapDistance(5198, start, total), 0);
  assert.equal(toLapDistance(5410, start, total), 212);
  // crossing the seam: absolute distance wraps to 0 but stays ahead in-lap
  assert.equal(toLapDistance(0, start, total), 212);
  assert.equal(toLapDistance(100, start, total), 312);
  assert.equal(toLapDistance(5197, start, total), 5409);
}

// Normalized samples stay monotonically ascending across the wrap seam, so
// lookupReferenceTime works on them directly.
{
  const total = 300;
  const start = 200;
  const raw = [
    { distance: 200, t: 0 },
    { distance: 280, t: 3 },
    { distance: 20, t: 7 },   // wrapped past distance 0
    { distance: 120, t: 10 },
  ];
  const norm = raw.map(s => ({ distance: toLapDistance(s.distance, start, total), t: s.t }));
  assert.deepEqual(norm.map(s => s.distance), [0, 80, 120, 220]);
  // a current absolute distance of 40 (just past the seam) -> 140 into lap
  assert.equal(toLapDistance(40, start, total), 140);
  assert.equal(lookupReferenceTime(norm, 140), 7.6); // 7 + 0.2*(10-7), between 120 and 220
}

// Start at distance 0 is the identity (legacy tracks); falsy total is safe.
{
  assert.equal(toLapDistance(150, 0, 300), 150);
  assert.equal(toLapDistance(150, 50, 0), 100);
}

// Regression: Miami-style lap where the finish line is partway along the
// racing line (distance ~5198 of ~5410). Real bestPlayerLapTrace.samples then
// wrap mid-lap (5198 -> 5410 -> 0 -> 5198) and completePlayerLapTrace appends a
// final sample back at the finish (~5198). buildReferenceSamples must produce a
// monotonic reference covering the whole lap so lookups in the middle succeed.
{
  const total = 5410;
  const raw = [
    { distance: 5198, t: 0 },     // lap start at the finish line
    { distance: 5410, t: 9 },     // end of the racing-line array
    { distance: 0, t: 9.1 },      // wraps to distance 0
    { distance: 2700, t: 50 },    // mid lap
    { distance: 5150, t: 102 },   // approaching the finish again
    { distance: 5198, t: 103.31 },// final completion sample, back at finish
  ];

  const ref = buildReferenceSamples(raw, total);

  // Monotonic non-decreasing and spanning ~0..total.
  for (let i = 1; i < ref.length; i++) {
    assert.ok(ref[i].distance >= ref[i - 1].distance,
      `reference distances must be non-decreasing (idx ${i}: ${ref[i - 1].distance} -> ${ref[i].distance})`);
  }
  assert.equal(ref[0].distance, 0);
  assert.ok(Math.abs(ref[ref.length - 1].distance - total) < 1e-6,
    `last reference distance should reach total (${ref[ref.length - 1].distance})`);

  // A live car at absolute distance 2700 maps into the lap and must resolve to a
  // real reference time (the bug returned null here, hiding the delta).
  const curInto = toLapDistance(2700, raw[0].distance, total);
  const refTime = lookupReferenceTime(ref, curInto);
  assert.notEqual(refTime, null, 'mid-lap lookup must not be null');
  assert.equal(refTime, 50);
}

console.log('lap-delta tests passed');
