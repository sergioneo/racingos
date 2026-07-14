#!/usr/bin/env node
// parseFastF1Telemetry(): turn an uploaded FastF1 lap JSON into a normalised,
// validated lap record. Uses a real trimmed ANT Miami qualifying lap fixture.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseFastF1Telemetry } from '../ghosts/fastf1-import.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures/fastf1-ant-miami-q.json'), 'utf8'),
);

// Build a minimal but valid tel object for synthetic cases.
function synthTel({ dataKey, n = 20, lapSeconds = 80, lengthM = 5000 } = {}) {
  const tel = {
    time: [], rpm: [], speed: [], gear: [], throttle: [], brake: [], drs: [],
    distance: [], rel_distance: [], x: [], y: [], z: [],
  };
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    tel.time.push(f * lapSeconds);
    tel.distance.push(f * lengthM);
    tel.rel_distance.push(f);
    tel.speed.push(220);
    tel.throttle.push(100);
    tel.brake.push(0);
    tel.gear.push(7);
    tel.rpm.push(11000);
    tel.drs.push(0);
    tel.x.push(i * 10);
    tel.y.push(i * 5);
    tel.z.push(0);
  }
  tel.dataKey = dataKey;
  return { tel };
}

// --- real fixture ---------------------------------------------------------
{
  const lap = parseFastF1Telemetry(fixture);
  assert.equal(lap.driverName, 'ANT');
  assert.equal(lap.seasonYear, 2025);
  assert.equal(lap.eventName, 'Miami Grand Prix');
  assert.equal(lap.session, 'Qualifying');
  assert.equal(lap.lap, 19);
  assert.equal(lap.trackId, 'miami');
  // Lap time from the telemetry time span (~86.271s).
  assert.ok(Math.abs(lap.lapTimeMs - 86271) < 200, `lapTimeMs ~86271, got ${lap.lapTimeMs}`);

  assert.ok(lap.samples.length >= 40, `expected many samples, got ${lap.samples.length}`);
  const s = lap.samples[10];
  assert.ok(s.throttle >= 0 && s.throttle <= 1, 'throttle normalised to 0..1');
  assert.ok(s.brake >= 0 && s.brake <= 1, 'brake normalised to 0..1');
  assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y), 'position present');
  assert.ok(Number.isFinite(s.distance), 'distance present');
  // Distance is non-decreasing across the lap.
  for (let i = 1; i < lap.samples.length; i++) {
    assert.ok(lap.samples[i].distance >= lap.samples[i - 1].distance - 1e-6, 'distance ascending');
  }
}

// --- throttle above 100 is clamped ---------------------------------------
{
  const t = synthTel({ dataKey: '2025-Miami Grand Prix-Qualifying-ANT-3' });
  t.tel.throttle[5] = 104; // FastF1 occasionally reports >100
  const lap = parseFastF1Telemetry(t);
  assert.equal(lap.samples[5].throttle, 1, 'throttle clamped to 1');
}

// --- dataKey whose EVENT contains a dash parses correctly ----------------
{
  const t = synthTel({ dataKey: '2025-Emilia Romagna Grand Prix-Race-VER-10' });
  const lap = parseFastF1Telemetry(t);
  assert.equal(lap.eventName, 'Emilia Romagna Grand Prix');
  assert.equal(lap.session, 'Race');
  assert.equal(lap.driverName, 'VER');
  assert.equal(lap.lap, 10);
  assert.equal(lap.trackId, 'imola');
}

// --- accepts a raw tel object (no { tel } wrapper) -----------------------
{
  const t = synthTel({ dataKey: '2025-Monaco Grand Prix-Qualifying-LEC-12' });
  const lap = parseFastF1Telemetry(t.tel);
  assert.equal(lap.trackId, 'monaco');
  assert.equal(lap.driverName, 'LEC');
}

// --- validation errors ----------------------------------------------------
{
  assert.throws(() => parseFastF1Telemetry(null), /valid FastF1/i);
  assert.throws(() => parseFastF1Telemetry({}), /valid FastF1/i);
  assert.throws(() => parseFastF1Telemetry({ tel: { foo: 1 } }), /valid FastF1/i);
}

// Too few samples.
{
  const t = synthTel({ dataKey: '2025-Miami Grand Prix-Qualifying-ANT-3', n: 4 });
  assert.throws(() => parseFastF1Telemetry(t), /too few samples/i);
}

// An out-lap (car sat still: very low average speed) is rejected.
{
  const t = synthTel({ dataKey: '2025-Miami Grand Prix-Qualifying-ANT-15', lapSeconds: 600, lengthM: 5300 });
  assert.throws(() => parseFastF1Telemetry(t), /flying lap/i);
}

console.log('ghost-fastf1-parse tests passed');
