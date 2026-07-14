#!/usr/bin/env node
import assert from 'node:assert/strict';
import { buildCornerMap } from '../race/corner-map.js';

// Build a synthetic straight racing line with two curvature bumps (corners).
function makeLine(curvAt) {
  const n = 60;
  const waypoints = [];
  const curvatures = new Array(n).fill(0);
  const signedCurvatures = new Array(n).fill(0);
  const targetSpeeds = new Array(n).fill(80); // m/s default
  const segmentLengths = new Array(n).fill(5);
  const cumulativeDistances = new Array(n + 1).fill(0);
  for (let i = 0; i < n; i++) {
    waypoints.push({ x: i * 5, z: 0 });
    cumulativeDistances[i + 1] = (i + 1) * 5;
  }
  for (const [idx, c, sign, target] of curvAt) {
    curvatures[idx] = c;
    signedCurvatures[idx] = sign * c;
    if (target != null) targetSpeeds[idx] = target;
  }
  return { waypoints, curvatures, signedCurvatures, targetSpeeds, segmentLengths, cumulativeDistances, totalLength: n * 5 };
}

// Corner A: peak at wp12 (+, medium), target 40 m/s. Corner B: peak at wp40 (-, hairpin), target 25 m/s.
const lineTwo = makeLine([
  [10, 0.005, 1], [11, 0.009, 1], [12, 0.012, 1, 40], [13, 0.009, 1], [14, 0.005, 1],
  [38, 0.008, -1], [39, 0.014, -1], [40, 0.020, -1, 25], [41, 0.014, -1], [42, 0.008, -1],
]);

// Two corners detected, apexes at the curvature peaks.
{
  const corners = buildCornerMap(lineTwo);
  assert.equal(corners.length, 2, `expected 2 corners, got ${corners.length}`);
  assert.equal(corners[0].apexWp, 12);
  assert.equal(corners[1].apexWp, 40);
  assert.equal(corners[0].direction, 1, 'corner A turns one way');
  assert.equal(corners[1].direction, -1, 'corner B turns the other way');
  assert.equal(corners[1].cornerType, 'hairpin', 'high curvature = hairpin');
  assert.equal(Math.round(corners[0].apexTargetSpeedKmh), 144, '40 m/s -> 144 km/h');
  assert.equal(Math.round(corners[1].apexTargetSpeedKmh), 90, '25 m/s -> 90 km/h');
  assert.deepEqual(corners[0].apexPoint, { x: 60, z: 0 });
  // entry precedes apex precedes exit
  assert.ok(corners[0].entryWp <= corners[0].apexWp && corners[0].apexWp <= corners[0].exitWp);
}

// Without turn markers, corners get sequential fallback names.
{
  const corners = buildCornerMap(lineTwo);
  assert.equal(corners[0].name, 'Turn 1');
  assert.equal(corners[1].name, 'Turn 2');
}

// With turn markers, each corner takes the nearest marker's name.
{
  const turns = [
    { name: 'T7', x: 200, z: 0 },  // nearest corner B apex (x=200)
    { name: 'T3', x: 60, z: 0 },   // nearest corner A apex (x=60)
  ];
  const corners = buildCornerMap(lineTwo, { turns });
  assert.equal(corners[0].name, 'T3');
  assert.equal(corners[1].name, 'T7');
}

// Optional sector tagging.
{
  const corners = buildCornerMap(lineTwo, { getSectorForDistance: (d) => (d < 100 ? 1 : 2) });
  assert.equal(corners[0].sector, 1); // apex at distance 60
  assert.equal(corners[1].sector, 2); // apex at distance 200
}

// Two bumps within the merge gap collapse into a single corner (chicane).
{
  const chicane = makeLine([
    [10, 0.010, 1], [11, 0.014, 1], [12, 0.010, 1],
    [15, 0.010, -1], [16, 0.014, -1], [17, 0.010, -1],
  ]);
  const corners = buildCornerMap(chicane);
  assert.equal(corners.length, 1, 'nearby opposite bumps merge into one corner');
}

// Gentle noise below the corner threshold is ignored.
{
  const noisy = makeLine([[20, 0.001, 1], [21, 0.0015, 1]]);
  assert.equal(buildCornerMap(noisy).length, 0, 'sub-threshold curvature is not a corner');
}

console.log('corner-map tests passed');
