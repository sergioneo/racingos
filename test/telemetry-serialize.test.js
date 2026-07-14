#!/usr/bin/env node
/**
 * Tests for the chunked telemetry serializer. The race-finish crash was a
 * size-driven failure: downloadTelemetry() did one JSON.stringify() over the
 * whole full-race array, hitting V8's max-string-length / spiking the heap and
 * crashing the tab. buildTelemetryBlobParts streams per-frame JSON into an array
 * of chunks for new Blob([...]) so no single giant string is ever allocated.
 */
import assert from 'node:assert/strict';
import { buildTelemetryBlobParts } from '../game/telemetry-serialize.js';

// 1. round-trips meta + frames
{
  const meta = { track: 'miami', frames: 2, performanceSummary: { fps: { avg: 60 } } };
  const frames = [{ t: 0.1, ai: [{ driver: 'LVO' }] }, { t: 0.2, ai: [] }];
  const parts = buildTelemetryBlobParts(meta, frames);
  assert.ok(Array.isArray(parts), 'returns an array of string parts');
  assert.ok(parts.every(p => typeof p === 'string'), 'all parts are strings');
  const obj = JSON.parse(parts.join(''));
  assert.equal(obj.track, 'miami');
  assert.deepEqual(obj.performanceSummary, { fps: { avg: 60 } });
  assert.deepEqual(obj.data, frames);
}

// 2. empty frames -> valid {...,"data":[]}
{
  const parts = buildTelemetryBlobParts({ track: 'monza' }, []);
  const obj = JSON.parse(parts.join(''));
  assert.deepEqual(obj.data, []);
  assert.equal(obj.track, 'monza');
}

// 3. empty meta object must not produce a leading comma
{
  const parts = buildTelemetryBlobParts({}, [{ t: 1 }]);
  const obj = JSON.parse(parts.join(''));
  assert.deepEqual(obj.data, [{ t: 1 }]);
}

// 4. null meta is tolerated
{
  const parts = buildTelemetryBlobParts(null, [{ t: 2 }]);
  const obj = JSON.parse(parts.join(''));
  assert.deepEqual(obj.data, [{ t: 2 }]);
}

// 5. streaming: one chunk per frame (proves no single mega-string) + large round-trip
{
  const frames = Array.from({ length: 5000 }, (_, i) => ({ t: i, ai: [{ driver: 'X', x: i }] }));
  const parts = buildTelemetryBlobParts({ track: 't' }, frames);
  assert.ok(parts.length >= frames.length, 'chunks per frame rather than one big string');
  const obj = JSON.parse(parts.join(''));
  assert.equal(obj.data.length, 5000);
  assert.equal(obj.data[4999].t, 4999);
  assert.equal(obj.data[4999].ai[0].x, 4999);
}

console.log('telemetry-serialize tests passed');
