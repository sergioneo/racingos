#!/usr/bin/env node
import assert from 'node:assert/strict';
import { FlagController } from '../race/flag-controller.js';

let nowSeconds = 0;
const originalPerformance = globalThis.performance;

Object.defineProperty(globalThis, 'performance', {
  value: { now: () => nowSeconds * 1000 },
  configurable: true,
});

function makeCar({ id = 'car', speed = 0, damage = 0, x = 0, z = 100 } = {}) {
  return {
    id,
    position: { x, z },
    damage,
    getSpeedKmh: () => speed,
  };
}

function makeGame(car) {
  return {
    gameMode: 'race',
    lapState: 'racing',
    raceStartTime: 0,
    racePositions: [{ type: 'ai', car: { physics: car } }],
    track: { racingLine: { totalLength: 5000 } },
  };
}

function makePitGame(car, pitState = 'STOPPED') {
  const game = makeGame(car);
  game.pitStopManager = {
    getState: id => id === 'HAM' ? { pitState } : null,
  };
  game.racePositions = [{ type: 'ai', driverCode: 'HAM', car: { physics: car } }];
  return game;
}

// Minimal racing-line stub for sector tests (3 waypoints, equally spaced)
function makeGameWithRacingLine(car) {
  const game = makeGame(car);
  game.racingLine = {
    totalLength: 3000,
    waypoints: [
      { x: 0, z: 0 },    // sector 0 — 0 m
      { x: 100, z: 0 },  // sector 1 — 1000 m
      { x: 200, z: 0 },  // sector 2 — 2000 m
    ],
    cumulativeDistances: [0, 1000, 2000],
  };
  return game;
}

try {
  {
    nowSeconds = 0;
    const car = makeCar({ speed: 0 });
    const flags = new FlagController(makeGame(car));
    flags.update();
    nowSeconds = 1.9;
    flags.update();
    assert.equal(flags.isYellowActive(), false, 'launch grace should suppress grid false positives');
  }

  {
    nowSeconds = 0;
    const car = makeCar({ speed: 20 });
    const flags = new FlagController(makeGame(car));

    for (nowSeconds = 0; nowSeconds <= 3.0; nowSeconds += 0.2) {
      flags.update();
    }
    assert.equal(flags.isYellowActive(), false, 'slow rolling hazard should not trigger before persistence threshold');

    nowSeconds = 3.3;
    flags.update();
    assert.equal(flags.isYellowActive(), true, 'slow rolling hazard should trigger a yellow promptly');
    assert.equal(flags.getYellowState().cause, 'slow-car');
    assert.deepEqual(flags.getYellowState().incidentLocation, { x: 0, z: 100 });
  }

  {
    nowSeconds = 0;
    const car = makeCar({ speed: 0 });
    const flags = new FlagController(makeGame(car));

    for (nowSeconds = 0; nowSeconds <= 2.6; nowSeconds += 0.2) {
      flags.update();
    }
    assert.equal(flags.isYellowActive(), true, 'near-stopped car should not wait multiple seconds');
    assert.equal(flags.getYellowState().cause, 'stopped-car');
  }

  {
    nowSeconds = 0;
    const car = makeCar({ id: 'ham-physics', speed: 0 });
    const flags = new FlagController(makePitGame(car, 'STOPPED'));

    for (nowSeconds = 0; nowSeconds <= 3.0; nowSeconds += 0.2) {
      flags.update();
    }
    assert.equal(flags.isYellowActive(), false, 'legal pit stop should not trigger yellow flag');
  }

  // ── isYellowInSector: local yellow only marks the correct sector ──────────────
  {
    nowSeconds = 10;
    const car = makeCar({ speed: 0 });
    const flags = new FlagController(makeGame(car));

    // Manually inject a local yellow in sector 1 only
    flags.yellowFlag.type = 'local';
    flags.yellowFlag.sectors = new Set([1]);

    assert.equal(flags.isYellowInSector(0), false, 'sector 0 not affected');
    assert.equal(flags.isYellowInSector(1), true,  'sector 1 is the flagged sector');
    assert.equal(flags.isYellowInSector(2), false, 'sector 2 not affected');
  }

  // ── isYellowInSector: full-course yellow affects every sector ─────────────────
  {
    nowSeconds = 10;
    const car = makeCar({ speed: 0 });
    const flags = new FlagController(makeGame(car));

    flags.yellowFlag.type = 'full';
    flags.yellowFlag.sectors = new Set(); // full-course: sectors set is empty

    assert.equal(flags.isYellowInSector(0), true, 'full-course: sector 0 affected');
    assert.equal(flags.isYellowInSector(1), true, 'full-course: sector 1 affected');
    assert.equal(flags.isYellowInSector(2), true, 'full-course: sector 2 affected');
  }

  // ── getSectorForPosition: maps track progress to zone index ──────────────────
  // totalLength=3000 → zoneCount = max(12, round(3000/250)) = 12
  // wp 0: progress 0/3000 = 0        → floor(0 * 12)    = 0
  // wp 1: progress 1000/3000 ≈ 0.333 → floor(4.0)       = 4  (IEEE 754 rounds 1/3 up)
  // wp 2: progress 2000/3000 ≈ 0.666 → floor(8.0)       = 8
  {
    nowSeconds = 10;
    const car = makeCar();
    const flags = new FlagController(makeGameWithRacingLine(car));

    assert.equal(flags.getSectorForPosition({ x: 0, z: 0 }), 0, 'start of track → zone 0');
    assert.equal(flags.getSectorForPosition({ x: 100, z: 0 }), 4, 'one-third through → zone 4');
    assert.equal(flags.getSectorForPosition({ x: 200, z: 0 }), 8, 'two-thirds through → zone 8');
  }

  // ── circulating limper must clear its own yellow (the AME feedback-loop bug) ──
  // A damaged car that keeps moving (limping/progressing) is not a stationary
  // hazard; once it proves it is mobile, its yellow must clear and stay clear,
  // otherwise the yellow's speed caps keep it slow and the yellow never lifts.
  {
    nowSeconds = 0;
    const car = { id: 'lim', position: { x: 0, z: 100 }, damage: 13, _speed: 0, getSpeedKmh() { return this._speed; } };
    const flags = new FlagController(makeGame(car));

    // Phase A: crashed and stopped -> yellow deploys
    for (nowSeconds = 0; nowSeconds <= 2.6; nowSeconds += 0.2) flags.update();
    assert.equal(flags.isYellowActive(), true, 'crashed/stopped damaged car deploys a yellow');

    // Phase B: limps away at ~30 km/h (8.33 m/s); travels well past mobileClearDistance
    car._speed = 30;
    for (let i = 0; i < 60; i++) { nowSeconds += 0.2; car.position.x += 8.33 * 0.2; flags.update(); }
    assert.equal(flags.isYellowActive(), false, 'circulating limper clears its own roaming yellow');

    // stays clear while it keeps moving (no self-sustaining re-trigger)
    for (let i = 0; i < 30; i++) { nowSeconds += 0.2; car.position.x += 8.33 * 0.2; flags.update(); }
    assert.equal(flags.isYellowActive(), false, 'mobile limper stays exempt');

    // Phase C: it stops again -> genuine hazard -> yellow returns
    car._speed = 0;
    for (let i = 0; i < 20; i++) { nowSeconds += 0.2; flags.update(); }
    assert.equal(flags.isYellowActive(), true, 'stopping again re-arms the hazard and re-deploys');
  }

  console.log('✓ flag-controller: all tests passed');
} finally {
  Object.defineProperty(globalThis, 'performance', {
    value: originalPerformance,
    configurable: true,
  });
}
