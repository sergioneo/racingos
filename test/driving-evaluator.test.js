#!/usr/bin/env node
import assert from 'node:assert/strict';
import { DrivingEvaluator } from '../race/driving-evaluator.js';

// One corner: T5, apex at wp10, target 120 km/h.
function corner(overrides = {}) {
  return {
    index: 0, name: 'T5', entryWp: 5, apexWp: 10, exitWp: 15,
    direction: 1, cornerType: 'medium', apexTargetSpeedKmh: 120,
    apexDistance: 50, apexPoint: { x: 50, z: 0 }, ...overrides,
  };
}

// Build a sample with sensible defaults (a clean fast pass). apexDist is the
// distance to the apex point, so it is large except right at the apex.
function sample(wp, o = {}) {
  return {
    wp, speedKmh: 130, apexDist: 30, deviation: 1,
    brake: 0, isLockingUp: false, wheelsOff: 0, ...o,
  };
}

// Run a stream of samples; collect non-null live events.
function run(evaluator, samples) {
  const events = [];
  for (const s of samples) {
    const e = evaluator.update(s);
    if (e) events.push(e);
  }
  return events;
}

// Clean pass: no event, result recorded as clean.
{
  const ev = new DrivingEvaluator([corner()]);
  const events = run(ev, [
    sample(4), sample(7), sample(10, { apexDist: 1 }), sample(13), sample(16),
  ]);
  assert.equal(events.length, 0, 'clean pass emits no coaching');
  const summary = ev.getLapSummary();
  assert.equal(summary.length, 1);
  assert.equal(summary[0].clean, true);
}

// Missed apex: wide and far from apex at the apex point.
{
  const ev = new DrivingEvaluator([corner()]);
  const events = run(ev, [
    sample(7),
    sample(10, { apexDist: 9 }), // never got near the apex point
    sample(16),
  ]);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'missed_apex');
  assert.equal(events[0].name, 'T5');
}

// Ran wide: wheels off the track.
{
  const ev = new DrivingEvaluator([corner()]);
  const events = run(ev, [sample(7), sample(11, { wheelsOff: 2 }), sample(16)]);
  assert.equal(events[0].type, 'ran_wide');
}

// Too slow through the apex vs the target speed.
{
  const ev = new DrivingEvaluator([corner()]);
  const events = run(ev, [
    sample(7),
    sample(10, { speedKmh: 108, apexDist: 1 }), // hits apex but 12 km/h under target
    sample(16),
  ]);
  assert.equal(events[0].type, 'slow');
  assert.equal(events[0].deficit, 12);
}

// Lockup under braking on entry.
{
  const ev = new DrivingEvaluator([corner()]);
  const events = run(ev, [
    sample(6, { brake: 0.6, isLockingUp: true }),
    sample(10, { apexDist: 1 }),
    sample(16),
  ]);
  assert.equal(events[0].type, 'lockup');
}

// Severity: when multiple issues occur, the worst is the primary callout.
{
  const ev = new DrivingEvaluator([corner()]);
  const events = run(ev, [
    sample(7),
    sample(10, { apexDist: 9 }),                   // missed apex (sev 4)
    sample(11, { brake: 0.6, isLockingUp: true }), // lockup (sev 3)
    sample(16),
  ]);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'missed_apex', 'higher-severity issue wins');
}

// Lap summary ranks corners worst-first across the lap.
{
  const c1 = corner({ index: 0, name: 'T1', entryWp: 5, apexWp: 10, exitWp: 15 });
  const c2 = corner({ index: 1, name: 'T2', entryWp: 20, apexWp: 25, exitWp: 30 });
  const ev = new DrivingEvaluator([c1, c2]);
  run(ev, [
    sample(7), sample(10, { speedKmh: 112, apexDist: 1 }), sample(16), // T1: slow (sev 2)
    sample(22), sample(25, { wheelsOff: 2 }), sample(31),              // T2: ran wide (sev 5)
  ]);
  const summary = ev.getLapSummary();
  const ranked = summary.filter(r => !r.clean).map(r => r.name);
  assert.deepEqual(ranked, ['T2', 'T1'], 'worst corner first');
}

// flush() finalizes a corner still in progress at lap end.
{
  const ev = new DrivingEvaluator([corner()]);
  run(ev, [sample(7), sample(10, { speedKmh: 108, apexDist: 1 })]); // no exit sample
  const flushed = ev.flush();
  assert.equal(flushed.type, 'slow');
  assert.equal(ev.getLapSummary().length, 1);
}

// resetLap clears accumulated results.
{
  const ev = new DrivingEvaluator([corner()]);
  run(ev, [sample(7), sample(10, { apexDist: 1 }), sample(16)]);
  ev.resetLap();
  assert.equal(ev.getLapSummary().length, 0);
}

console.log('driving-evaluator tests passed');
