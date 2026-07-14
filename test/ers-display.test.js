#!/usr/bin/env node
// Stage 1 (observability): the steering-LCD ERS status indicator must reflect the
// ACTUAL energy flow. Regression target: the old code showed 'HARV' for any small
// deploy (ersDeployKW>0) — a mislabel, since harvest and deploy are mutually
// exclusive. HARV must mean real harvest (harvestKW>0); a low-SOC capped deploy
// must read as deploy-limited, not OFF or HARV.
import assert from 'node:assert/strict';
import { ersStatusLabel } from '../steering-display.js';

// Real harvest (braking/coast): deploy is 0, harvest > 0 => HARV.
assert.equal(ersStatusLabel({ deployKW: 0, harvestKW: 350 }).label, 'HARV', 'real harvest reads HARV');

// The mislabel bug: a small deploy with NO harvest must NOT read HARV.
assert.equal(ersStatusLabel({ deployKW: 30, harvestKW: 0 }).label, 'DEP', 'small deploy is DEP, not HARV');

// Normal and high deploy tiers.
assert.equal(ersStatusLabel({ deployKW: 120, harvestKW: 0 }).label, 'DEP', 'medium deploy reads DEP');
assert.equal(ersStatusLabel({ deployKW: 250, harvestKW: 0 }).label, 'DEP+', 'high deploy reads DEP+');

// Overtake takes precedence over the deploy tier.
assert.equal(ersStatusLabel({ overtakeActive: true, deployKW: 250 }).label, 'OT', 'overtake reads OT');

// Idle: no deploy, no harvest => OFF.
assert.equal(ersStatusLabel({ deployKW: 0, harvestKW: 0 }).label, 'OFF', 'idle reads OFF');

// Deploy-limited: on power but SOC clipped so deploy is being suppressed.
assert.equal(ersStatusLabel({ deployKW: 60, harvestKW: 0, clipping: true }).label, 'LIM', 'clipped deploy reads LIM');

// Every branch returns a color string for the canvas.
for (const s of [
  { deployKW: 0, harvestKW: 350 },
  { deployKW: 120 },
  { deployKW: 250 },
  { overtakeActive: true },
  { deployKW: 0 },
  { deployKW: 60, clipping: true },
]) {
  const r = ersStatusLabel(s);
  assert.ok(typeof r.color === 'string' && r.color.startsWith('#'), 'label has a color');
}

console.log('ers-display tests passed');
