#!/usr/bin/env node
// Stage 1 (observability): the race engineer must keep the driver informed about
// ERS state. Today the "ERS low" call is one-shot (latched at the 20% threshold)
// so during sustained battery clipping — the actual top-speed killer — the driver
// hears nothing. Required behaviour:
//  - ERS-low warns on a dip below 20% and RE-ARMS once the battery recovers.
//  - A distinct "battery clipping / deploy limited" callout fires in the clip band
//    and REPEATS (cooldown-gated) so the driver understands recurring clipping.
import assert from 'node:assert/strict';
import { RaceEngineer } from '../race-engineer.js';

function makeGame(battery) {
  let b = battery;
  return {
    spectatorMode: false,
    gameMode: 'race',
    lapState: 'racing',
    playerLapCount: 1,
    tireSurfaces: ['asphalt', 'asphalt', 'asphalt', 'asphalt'],
    car: {
      fuel: 50,
      tireWear: [0, 0, 0, 0],
      getBatteryPercent: () => b,
      getSpeed: () => 40,
      getSpeedKmh: () => 40,
      isClipping: () => b < 5,
    },
    racePositions: [],
    setBattery(v) { b = v; },
  };
}

// Spy on emit so we can see which callouts actually pass gating, independent of
// message expiry/visibility. Clearing engineer.cooldowns simulates time passing.
function spyEngineer(game, mode = 'talkative') {
  const eng = new RaceEngineer(game, { mode });
  const emitted = [];
  const orig = eng.emit.bind(eng);
  eng.emit = (id, params, opts) => { const r = orig(id, params, opts); if (r) emitted.push(id); return r; };
  eng._emitted = emitted;
  return eng;
}

// 1. A dip below 20% warns ERS low.
{
  const eng = spyEngineer(makeGame(18));
  eng._checkSystems(0);
  assert.ok(eng._emitted.includes('systems.ers_low'), 'warns ERS low on first dip');
}

// 2. Staying continuously low does not re-spam ERS low.
{
  const eng = spyEngineer(makeGame(18));
  eng._checkSystems(0);
  eng._emitted.length = 0;
  eng.cooldowns.clear();
  eng._checkSystems(1000);
  assert.ok(!eng._emitted.includes('systems.ers_low'), 'no ERS-low spam while continuously low');
}

// 3. After the battery recovers, ERS low re-arms and warns on the next dip.
{
  const game = makeGame(18);
  const eng = spyEngineer(game);
  eng._checkSystems(0);                         // warn
  game.setBattery(35); eng._checkSystems(1000); // recover -> re-arm
  eng._emitted.length = 0; eng.cooldowns.clear();
  game.setBattery(18); eng._checkSystems(2000); // dip again
  assert.ok(eng._emitted.includes('systems.ers_low'), 're-arms ERS-low after recovery');
}

// 4. In the clip band, a distinct deploy-limited callout fires.
{
  const eng = spyEngineer(makeGame(6));
  eng._checkSystems(0);
  assert.ok(eng._emitted.includes('systems.ers_clipping'), 'warns battery clipping in the clip band');
}

// 5. The clipping callout repeats once its cooldown has elapsed.
{
  const eng = spyEngineer(makeGame(6));
  eng._checkSystems(0);
  eng._emitted.length = 0; eng.cooldowns.clear();
  eng._checkSystems(60000);
  assert.ok(eng._emitted.includes('systems.ers_clipping'), 'clipping callout repeats after cooldown');
}

// 6. A healthy battery says nothing about ERS.
{
  const eng = spyEngineer(makeGame(80));
  eng._checkSystems(0);
  assert.ok(!eng._emitted.includes('systems.ers_low'), 'no ERS-low when healthy');
  assert.ok(!eng._emitted.includes('systems.ers_clipping'), 'no clipping callout when healthy');
}

console.log('ers-engineer tests passed');
