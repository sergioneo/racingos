#!/usr/bin/env node
import assert from 'node:assert/strict';
import { RaceStewards } from '../race/race-stewards.js';

// Stub performance.now() so investigation timers are deterministic
let nowMs = 0;
const originalPerformance = globalThis.performance;
Object.defineProperty(globalThis, 'performance', {
  value: { now: () => nowMs },
  configurable: true,
});

function makeGame(emitted = []) {
  const g = {
    raceEngineer: {
      emit(id, params, opts) { emitted.push({ id, params }); return {}; },
    },
  };
  g.raceStewards = new RaceStewards(g);
  return g;
}

try {
  // ── report() queues investigation and emits 'stewards.investigating' ──────────
  {
    nowMs = 0;
    const msgs = [];
    const { raceStewards } = makeGame(msgs);

    raceStewards.report({ type: 'pit_speeding', carId: 'player', data: { speedKmh: 95 }, lapNumber: 1 });

    assert.equal(raceStewards.getInvestigating('player').length, 1, 'one investigation queued');
    assert.ok(msgs.some(m => m.id === 'stewards.investigating'), 'stewards.investigating emitted');
    assert.equal(raceStewards.getPendingPenaltyMs('player'), 0, 'no penalty yet — still investigating');
  }

  // ── non-player investigations carry broadcast context ───────────────────────
  {
    nowMs = 0;
    const msgs = [];
    const { raceStewards } = makeGame(msgs);

    raceStewards.report({ type: 'collision', carId: 'LVO', data: { otherCode: 'PLAYER' }, lapNumber: 1 });

    const emitted = msgs.find(m => m.id === 'stewards.investigating');
    assert.ok(emitted, 'stewards.investigating emitted for non-player incident');
    assert.equal(emitted.params.data.isPlayer, false, 'non-player incidents are marked as such');
    assert.equal(emitted.params.data.carId, 'LVO', 'incident car code forwarded to engineer');
  }

  // ── duplicate report within 5 s is ignored ────────────────────────────────────
  {
    nowMs = 0;
    const { raceStewards } = makeGame();

    raceStewards.report({ type: 'pit_speeding', carId: 'player' });
    raceStewards.report({ type: 'pit_speeding', carId: 'player' }); // same ms → dedupe
    assert.equal(raceStewards.getInvestigating('player').length, 1, 'duplicate within 5 s ignored');
  }

  // ── penalty confirmed after 15 s delay ────────────────────────────────────────
  {
    nowMs = 0;
    const msgs = [];
    const { raceStewards } = makeGame(msgs);

    raceStewards.report({ type: 'pit_speeding', carId: 'player', data: { speedKmh: 90 } });

    raceStewards.update(14.9);
    assert.equal(raceStewards.getPendingPenaltyMs('player'), 0, 'no penalty before 15 s');
    assert.equal(raceStewards.getInvestigating('player').length, 1, 'still investigating');

    raceStewards.update(0.2); // crosses 15 s threshold
    assert.equal(raceStewards.getPendingPenaltyMs('player'), 5000, 'pit_speeding = +5 000 ms');
    assert.equal(raceStewards.getInvestigating('player').length, 0, 'investigation cleared');
    assert.ok(msgs.some(m => m.id === 'stewards.penalty_confirmed'), 'stewards.penalty_confirmed emitted');
  }

  // ── jump_start also yields +5 s ───────────────────────────────────────────────
  {
    nowMs = 0;
    const { raceStewards } = makeGame();

    raceStewards.report({ type: 'jump_start', carId: 'player' });
    raceStewards._investigating[0].timer = 0;
    raceStewards.update(0.016);

    assert.equal(raceStewards.getPendingPenaltyMs('player'), 5000, 'jump_start = +5 000 ms');
  }

  // ── servePenalty returns total ms and marks as served ────────────────────────
  {
    nowMs = 0;
    const { raceStewards } = makeGame();

    raceStewards.report({ type: 'jump_start', carId: 'player' });
    raceStewards._investigating[0].timer = 0;
    raceStewards.update(0.016);

    const first = raceStewards.servePenalty('player');
    assert.equal(first, 5000, 'servePenalty returns 5 000 ms');
    assert.equal(raceStewards.getPendingPenaltyMs('player'), 0, 'pending cleared after serving');

    const second = raceStewards.servePenalty('player');
    assert.equal(second, 0, 'serving again is idempotent');
  }

  // ── multiple penalties accumulate ─────────────────────────────────────────────
  {
    nowMs = 0;
    const { raceStewards } = makeGame();

    raceStewards.report({ type: 'pit_speeding', carId: 'player' });
    nowMs = 6000; // past the 5 s dedupe window
    raceStewards.report({ type: 'pit_speeding', carId: 'player' }); // second offence

    // Confirm both
    for (const item of raceStewards._investigating) item.timer = 0;
    raceStewards.update(0.016);

    assert.equal(raceStewards.getPendingPenaltyMs('player'), 10000, 'two pit_speeding = +10 000 ms');
    assert.equal(raceStewards.servePenalty('player'), 10000, 'serve returns total');
  }

  // ── track_limits_repeat needs 5 warnings before penalty is filed ──────────────
  {
    nowMs = 0;
    const msgs = [];
    const { raceStewards } = makeGame(msgs);

    raceStewards.report({ type: 'track_limits_repeat', carId: 'player' });
    assert.equal(raceStewards.getInvestigating('player').length, 0, 'first: warning only, no investigation');
    assert.ok(msgs.some(m => m.id === 'stewards.warning'), 'stewards.warning emitted on first');

    nowMs = 6000;
    raceStewards.report({ type: 'track_limits_repeat', carId: 'player' });
    assert.equal(raceStewards.getInvestigating('player').length, 0, 'second: still a warning');

    nowMs = 12000;
    raceStewards.report({ type: 'track_limits_repeat', carId: 'player' });
    assert.equal(raceStewards.getInvestigating('player').length, 0, 'third: still a warning');

    nowMs = 18000;
    raceStewards.report({ type: 'track_limits_repeat', carId: 'player' });
    assert.equal(raceStewards.getInvestigating('player').length, 0, 'fourth: still a warning');

    nowMs = 24000;
    raceStewards.report({ type: 'track_limits_repeat', carId: 'player' });
    assert.equal(raceStewards.getInvestigating('player').length, 1, 'fifth: investigation now opened');
  }

  // ── reset clears all penalties and investigations ─────────────────────────────
  {
    nowMs = 0;
    const { raceStewards } = makeGame();

    raceStewards.report({ type: 'pit_speeding', carId: 'player' });
    raceStewards._investigating[0].timer = 0;
    raceStewards.update(0.016);

    raceStewards.reset();
    assert.equal(raceStewards.getPendingPenaltyMs('player'), 0, 'reset clears confirmed penalties');
    assert.equal(raceStewards.getInvestigating('player').length, 0, 'reset clears investigations');
  }

  // ── unknown penalty type is silently ignored ──────────────────────────────────
  {
    nowMs = 0;
    const { raceStewards } = makeGame();
    raceStewards.report({ type: 'nonexistent_type', carId: 'player' });
    assert.equal(raceStewards.getInvestigating('player').length, 0, 'unknown type ignored');
  }

  console.log('✓ race-stewards: all tests passed');
} finally {
  Object.defineProperty(globalThis, 'performance', {
    value: originalPerformance,
    configurable: true,
  });
}
