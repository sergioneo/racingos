#!/usr/bin/env node
import assert from 'node:assert/strict';
import { ParticleEffects } from '../particle-effects.js';

function emittedFor(surface) {
  let grassCount = 0;
  let gravelCount = 0;
  const effects = Object.create(ParticleEffects.prototype);
  effects.dirtAccum = [0, 0, 0, 0];
  effects.grassDirt = { emit: () => { grassCount++; } };
  effects.gravelDirt = { emit: () => { gravelCount++; } };
  const car = { velocity: { x: 33, z: 0 } };
  const tires = new Array(4).fill(null).map((_, i) => ({ x: i, z: 0 }));

  // Use short frames so the per-frame safety cap does not affect expected rates.
  for (let frame = 0; frame < 60; frame++) {
    effects._updateSurfaceDirt(1 / 60, car, 120, 0, tires, new Array(4).fill(surface));
  }
  return { grassCount, gravelCount };
}

const asphalt = emittedFor('asphalt');
const grass = emittedFor('grass');
const gravel = emittedFor('gravel');
const deepGravel = emittedFor('deep_gravel');

assert.deepEqual(asphalt, { grassCount: 0, gravelCount: 0 }, 'asphalt emits no dirt');
assert.ok(grass.grassCount > 0 && grass.gravelCount === 0, 'grass emits only the light dirt pool');
assert.ok(gravel.gravelCount >= grass.grassCount * 5, 'gravel emits at least five times as much dirt as grass');
assert.ok(deepGravel.gravelCount > gravel.gravelCount, 'deep gravel emits more dirt than regular gravel');

console.log('surface-dirt tests passed');
