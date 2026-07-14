#!/usr/bin/env node
import assert from 'node:assert/strict';
import { densifyClosedPolyline, densifyOpenPolyline } from '../track/polyline-utils.js';

{
  const open = densifyOpenPolyline([
    { x: 0, z: 0, y: 0 },
    { x: 10, z: 0, y: 0 },
  ], 2.5);
  assert.equal(open[0].x, 0);
  assert.equal(open[open.length - 1].x, 10);
  assert.ok(open.length > 2);
}

{
  const closed = densifyClosedPolyline([
    { x: 0, z: 0, y: 0 },
    { x: 10, z: 0, y: 0 },
    { x: 10, z: 10, y: 0 },
    { x: 0, z: 10, y: 0 },
  ], 3);
  assert.ok(closed.length > 4);
  assert.ok(closed.every(p => Number.isFinite(p.x) && Number.isFinite(p.z)));
}

console.log('polyline-utils tests passed');
