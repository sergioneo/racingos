#!/usr/bin/env node
import assert from 'node:assert/strict';
import { AWARENESS_STATES, getSpatialAwareness } from '../race/spatial-awareness.js';

function car({ x = 0, z = 0, vx = 0, vz = 0, angle = 0 } = {}) {
  return {
    position: { x, z },
    velocity: { x: vx, z: vz },
    angle,
    getSpeed: () => Math.hypot(vx, vz),
  };
}

{
  const player = car();
  const other = car({ x: 0, z: 2.6 });
  const awareness = getSpatialAwareness(player, [other]);
  assert.equal(awareness.state, AWARENESS_STATES.OVERLAPPED);
  assert.equal(awareness.threats[0].zone, 'right');
  assert.equal(awareness.threats[0].phase, 'ALONGSIDE');
}

{
  const player = car();
  const other = car({ x: 0, z: -2.6 });
  const awareness = getSpatialAwareness(player, [other]);
  assert.equal(awareness.state, AWARENESS_STATES.OVERLAPPED);
  assert.equal(awareness.threats[0].zone, 'left');
}

{
  const player = car({ vx: 50 });
  const other = car({ x: -12, z: 8, vx: 65 });
  const awareness = getSpatialAwareness(player, [other]);
  assert.equal(awareness.threats[0].zone, 'rear-right');
  assert.ok(awareness.threats[0].timeToContact < 2.5);
  assert.ok(awareness.threats[0].intensity > 0.5);
}

{
  const player = car();
  const other = car({ x: 65, z: 0 });
  const awareness = getSpatialAwareness(player, [other]);
  assert.equal(awareness.state, AWARENESS_STATES.CLEAR);
  assert.equal(awareness.threats.length, 0);
}

{
  const player = car();
  const other = car({ x: 0, z: 40 });
  const awareness = getSpatialAwareness(player, [other]);
  assert.equal(awareness.state, AWARENESS_STATES.APPROACHING);
  assert.equal(awareness.threats[0].phase, 'GHOST');
  assert.equal(awareness.threats[0].zone, 'right');
}

{
  const player = car();
  const left = car({ x: 0, z: -2.6 });
  const right = car({ x: 0, z: 2.6 });
  const awareness = getSpatialAwareness(player, [left, right]);
  assert.equal(awareness.state, AWARENESS_STATES.THREE_WIDE);
  assert.ok(awareness.zones.has('left'));
  assert.ok(awareness.zones.has('right'));
}

{
  const player = car();
  const other = car({ x: 0, z: 2.0 });
  const awareness = getSpatialAwareness(player, [other]);
  assert.equal(awareness.state, AWARENESS_STATES.PINCHED);
  assert.ok(awareness.threats[0].intensity > 0.7);
}

console.log('spatial-awareness tests passed');
