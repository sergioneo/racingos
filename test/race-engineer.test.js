#!/usr/bin/env node
import assert from 'node:assert/strict';
import { RaceEngineer } from '../race-engineer.js';

function makeComponents() {
  return {
    frontWing: { damage: 0, maxDamage: 100, detached: false },
    rearWing: { damage: 0, maxDamage: 100, detached: false },
    floor: { damage: 0, maxDamage: 100, detached: false },
    nose: { damage: 0, maxDamage: 100, detached: false },
    suspension: {
      FL: { damage: 0, maxDamage: 100, broken: false },
      FR: { damage: 0, maxDamage: 100, broken: false },
      RL: { damage: 0, maxDamage: 100, broken: false },
      RR: { damage: 0, maxDamage: 100, broken: false },
    },
    wheels: {
      FL: { damage: 0, punctured: false, detached: false },
      FR: { damage: 0, punctured: false, detached: false },
      RL: { damage: 0, punctured: false, detached: false },
      RR: { damage: 0, punctured: false, detached: false },
    },
    engine: { damage: 0, maxDamage: 100, powerLoss: 0 },
    ers: { damage: 0, maxDamage: 100, efficiency: 1 },
    gearbox: { damage: 0, maxDamage: 100, shiftDelay: 0 },
    halo: { damage: 0, maxDamage: 100, compromised: false },
    chassis: { damage: 0, maxDamage: 100, integrity: 1 },
  };
}

function makeGame(overrides = {}) {
  const pitState = {
    pitState: 'RACING',
    pitRequested: false,
    newCompound: null,
    totalStops: 0,
  };
  return {
    spectatorMode: false,
    gameMode: 'race',
    lapState: 'racing',
    playerLapCount: 0,
    lastLapTime: 0,
    bestLapTime: Infinity,
    tireSurfaces: ['asphalt', 'asphalt', 'asphalt', 'asphalt'],
    car: {
      components: makeComponents(),
      fuel: 50,
      tireWear: [0, 0, 0, 0],
      getBatteryPercent: () => 100,
      getSpeed: () => 40,
      getSpeedKmh: () => 40,
    },
    racePositions: [
      { key: 'player', type: 'player', progress: 1000, speed: 60 },
      { key: 'LVO', type: 'ai', driverCode: 'LVO', progress: 970, speed: 60 },
    ],
    pitStopManager: {
      getState: () => pitState,
    },
    ...overrides,
    _pitState: pitState,
  };
}

{
  const game = makeGame();
  const engineer = new RaceEngineer(game, { mode: 'standard' });
  game.car.components.frontWing.damage = 31;
  engineer.update();
  const text = engineer.getVisibleMessages().map(message => message.text).join('\n');
  assert.match(text, /front wing/i);
}

{
  const game = makeGame();
  const engineer = new RaceEngineer(game, { mode: 'standard' });
  engineer.update();
  const before = engineer.getVisibleMessages().length;
  game._pitState.pitRequested = true;
  game._pitState.newCompound = 'SOFT';
  engineer.update();
  const after = engineer.getVisibleMessages();
  assert.ok(after.length > before);
  assert.match(after.map(message => message.text).join('\n'), /SOFT|Pit|Copy|crew/i);
}

{
  const game = makeGame({
    racePositions: [
      { key: 'MSI', type: 'ai', driverCode: 'MSI', progress: 1040, speed: 60 },
      { key: 'player', type: 'player', progress: 1000, speed: 60 },
    ],
  });
  const engineer = new RaceEngineer(game, { mode: 'talkative' });
  engineer.emit('traffic.ahead', { driver: 'Silva', gap: '0.7s' });
  assert.match(engineer.getVisibleMessages()[0].text, /Silva/);
}

{
  const game = makeGame();
  const engineer = new RaceEngineer(game, { mode: 'standard' });
  engineer.emit('traffic.ahead', { driver: 'Voss', gap: '0.8s' });
  assert.equal(engineer.getVisibleMessages().length, 0);
  engineer.emit('damage.puncture', { corner: 'front left' });
  engineer.emit('damage.detached', { component: 'front wing' });
  assert.equal(engineer.getVisibleMessages().length, 1);
}

{
  const game = makeGame({
    racePositions: [
      { key: 'LVO', type: 'ai', driverCode: 'LVO', progress: 1000, speed: 60 },
      { key: 'player', type: 'player', progress: 999, speed: 60 },
    ],
  });
  const engineer = new RaceEngineer(game, { mode: 'standard' });
  engineer.update();

  game.racePositions = [
    { key: 'player', type: 'player', progress: 1000.5, speed: 60 },
    { key: 'LVO', type: 'ai', driverCode: 'LVO', progress: 1000, speed: 60 },
  ];
  engineer.update();
  assert.equal(engineer.getVisibleMessages().some(message => /P1/.test(message.text)), false);

  game.racePositions = [
    { key: 'player', type: 'player', progress: 1040, speed: 60 },
    { key: 'LVO', type: 'ai', driverCode: 'LVO', progress: 1000, speed: 60 },
  ];
  engineer.pendingPositionSince = -Infinity;
  engineer.update();
  assert.equal(engineer.getVisibleMessages().some(message => /P1/.test(message.text)), true);
}

{
  const game = makeGame();
  const engineer = new RaceEngineer(game, { mode: 'quiet' });
  engineer.emit('timing.lap', { lapTime: '1:30.000' });
  assert.equal(engineer.getVisibleMessages().length, 0);
  engineer.emit('damage.puncture', { corner: 'front left' });
  assert.equal(engineer.getVisibleMessages().length, 1);
}

// Qualifying coach corner names: turnsLocal is in track coords, but the racing
// line is built in world coords (z negated). The engineer must flip the markers
// to match so each snaps to the correct apex rather than its mirror image.
{
  // Out-and-back racing line in WORLD coords: out leg at z=-10, back leg at z=+10.
  const waypoints = [];
  for (let i = 0; i <= 20; i++) waypoints.push({ x: i * 5, z: -10 });        // out leg, x 0..100
  for (let i = 1; i <= 20; i++) waypoints.push({ x: 100 - i * 5, z: 10 });   // back leg, x 100..0
  const n = waypoints.length;
  const racingLine = {
    waypoints,
    curvatures: new Array(n).fill(0),
    signedCurvatures: new Array(n).fill(0),
    segmentLengths: new Array(n).fill(5),
    targetSpeeds: new Array(n).fill(50),
    cumulativeDistances: waypoints.map((_, i) => i * 5),
    totalLength: (n - 1) * 5,
  };
  // Markers in TRACK coords (world z negated): the out leg's world z=-10 is track z=+10.
  const turnsLocal = [
    { turn: 1, name: 'T1', x: 25, z: 10 },
    { turn: 2, name: 'T2', x: 75, z: 10 },
  ];
  const game = makeGame({ gameMode: 'qualifying', racingLine, track: { properties: { turnsLocal } } });
  const engineer = new RaceEngineer(game, { mode: 'standard' });
  engineer._checkQualifyingCoach(0);
  const map = engineer.coachCornerMap;
  assert.ok(Array.isArray(map) && map.length === 2, 'two markers -> two named corners');
  assert.deepEqual(map.map(c => c.name), ['T1', 'T2'], 'authored corner names preserved, in order');
  // Apexes must land on the out leg (world z < 0). The mirror bug would snap them
  // to the back leg (z = +10), so this guards the track->world z flip.
  for (const c of map) {
    assert.ok(c.apexPoint.z < 0, `${c.name} snapped to the correct (non-mirrored) apex`);
  }
}

console.log('race-engineer tests passed');
