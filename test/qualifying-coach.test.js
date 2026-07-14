#!/usr/bin/env node
// Integration test: the RaceEngineer qualifying coach wired to a mock game.
import assert from 'node:assert/strict';
import { RaceEngineer } from '../race-engineer.js';
import { RaceCar } from '../physics.js';

function makeGame() {
  const n = 20;
  const waypoints = [], curvatures = new Array(n).fill(0), signedCurvatures = new Array(n).fill(0);
  const targetSpeeds = new Array(n).fill(60), segmentLengths = new Array(n).fill(5);
  const cumulativeDistances = new Array(n + 1).fill(0);
  for (let i = 0; i < n; i++) { waypoints.push({ x: i * 5, z: 0 }); cumulativeDistances[i + 1] = (i + 1) * 5; }
  // One corner: peak curvature at wp10, low target speed there.
  for (const [i, c] of [[8, 0.006], [9, 0.01], [10, 0.014], [11, 0.01], [12, 0.006]]) {
    curvatures[i] = c; signedCurvatures[i] = c; targetSpeeds[i] = 40;
  }
  const racingLine = { waypoints, curvatures, signedCurvatures, targetSpeeds, segmentLengths, cumulativeDistances, totalLength: n * 5 };
  const car = {
    position: { x: 0, z: 0 }, getSpeedKmh: () => 130,
    tireTemp: [60, 60, 60, 60], tireCompound: 'SOFT',
    getBatteryPercent: () => 100, lastBrake: 0, isLockingUp: false,
  };
  return {
    gameMode: 'qualifying', spectatorMode: false, car, racingLine,
    track: { properties: { turnsLocal: [{ name: 'T1', x: 50, z: 0 }] } },
    getSectorForDistance: () => 1,
    getRaceLapDistance: (wp) => cumulativeDistances[wp] || 0,
    playerWaypoint: 0, playerHasStartedLap: false, playerLapCount: 0,
    bestLapTime: Infinity, tireSurfaces: ['asphalt', 'asphalt', 'asphalt', 'asphalt'],
  };
}

const has = (eng, id) => eng.messages.some(m => m.id === id);

// New tyres leave the garage blanket-warmed, but below qualifying readiness.
const blanketCar = new RaceCar();
for (const [compound, expected] of [['SOFT', 70], ['MEDIUM', 70], ['HARD', 70], ['INTER', 58], ['WET', 40]]) {
  blanketCar.setTireCompound(compound);
  assert.deepEqual(blanketCar.tireTemp, [expected, expected, expected, expected], `${compound} blanket temperature`);
}
blanketCar.setTireCompound('WET');
blanketCar.updateTireTemp({ brake: 0 }, 1, 0, 0, 0);
assert.ok(blanketCar.tireTemp.every(temp => temp < 41), 'wet blanket temperature survives the first physics tick');
blanketCar.setTireCompound('SOFT');
blanketCar.tireTemp = [80, 80, 80, 80];
assert.equal(blanketCar.getTireGrip(), 1.05, 'softs retain full grip inside the broad physics window');

// Out lap, blanket-warm tyres -> warming callout, not ready.
const g = makeGame();
const eng = new RaceEngineer(g, { mode: 'talkative' });
g.car.tireTemp = [70, 70, 70, 70];
eng._checkQualifyingCoach(performance.now());
assert.ok(has(eng, 'coach.outlap.tires_warming'), 'warming callout on out lap');
assert.ok(!has(eng, 'coach.outlap.tires_ready'), 'blanket-warm tyres are not qualifying-ready');

// The broad physics window starts at 75C for softs, but engineer readiness does not.
g.car.tireTemp = [80, 80, 80, 80];
eng._checkQualifyingCoach(performance.now());
assert.ok(!has(eng, 'coach.outlap.tires_ready'), 'usable grip is distinct from qualifying readiness');

// Tyres reach the optimal window -> ready callout.
g.car.tireTemp = [95, 95, 95, 95]; // SOFT optimal 95
eng._checkQualifyingCoach(performance.now());
assert.ok(has(eng, 'coach.outlap.tires_ready'), 'tyres-ready callout');

// Excess temperature gets its own warning, even after a ready call.
g.car.tireTemp = [113, 113, 113, 113];
eng._checkQualifyingCoach(performance.now());
assert.ok(has(eng, 'coach.outlap.tires_overheating'), 'overheating warning on out lap');

// Flying lap with a missed apex (car 10 m off the apex point at the apex).
g.playerHasStartedLap = true;
for (const [wp, pos] of [[7, { x: 35, z: 0 }], [10, { x: 50, z: 10 }], [16, { x: 80, z: 0 }]]) {
  g.playerWaypoint = wp; g.car.position = pos;
  eng._checkQualifyingCoach(performance.now());
}
assert.ok(has(eng, 'coach.corner.missed_apex'), 'missed-apex coached live, named by turn');
assert.ok(eng.messages.some(m => /T1/.test(m.text)), 'live message names the turn');

// Lap completes -> end-of-lap summary naming the problem corner.
g.playerLapCount = 1; g.playerWaypoint = 2; g.car.position = { x: 10, z: 0 };
eng._checkQualifyingCoach(performance.now());
assert.ok(has(eng, 'coach.lap.summary'), 'end-of-lap summary emitted');
assert.ok(eng.messages.some(m => m.id === 'coach.lap.summary' && /T1/.test(m.text)), 'summary names the corner to focus on');

console.log('qualifying-coach tests passed');
