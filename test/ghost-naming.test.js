#!/usr/bin/env node
// describeGhost(): the leaderboard/delta label resolver. One source of truth for
// naming whichever ghost is currently loaded, based on its provenance.
import assert from 'node:assert/strict';
import { describeGhost } from '../ghosts/ghost-types.js';

// Imported real telemetry -> "DRIVER YEAR".
{
  const meta = { source: 'imported', driverName: 'ANT', seasonYear: 2025, createdAtMs: 1 };
  assert.equal(describeGhost(meta, { sessionStartMs: 0 }), 'ANT 2025');
}

// A ghost recorded during the current play session -> "This Session (lap X)".
{
  const meta = {
    source: 'latest_clean',
    createdAtMs: 5000,
    sessionStartMs: 1000,
    sessionLapIndex: 4,
  };
  // Loaded in the same session (sessionStartMs matches the live session).
  assert.equal(describeGhost(meta, { sessionStartMs: 1000 }), 'This Session (lap 4)');
}

// A personal best set THIS session is still "This Session (lap X)".
{
  const meta = {
    source: 'personal_best',
    createdAtMs: 8000,
    sessionStartMs: 1000,
    sessionLapIndex: 7,
  };
  assert.equal(describeGhost(meta, { sessionStartMs: 1000 }), 'This Session (lap 7)');
}

// A ghost from a PRIOR session -> "Your best (DD/MM)".
{
  // createdAtMs before the current session start => prior session.
  const d = new Date(2025, 4, 12, 15, 30); // 12 May 2025 (month is 0-based)
  const meta = {
    source: 'personal_best',
    createdAtMs: d.getTime(),
    sessionStartMs: d.getTime() - 86400000, // stamped in some old session
  };
  const label = describeGhost(meta, { sessionStartMs: d.getTime() + 3600_000 });
  assert.match(label, /^Your best \(\d{2}\/\d{2}\)$/);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  assert.equal(label, `Your best (${dd}/${mm})`);
}

// Zero-padding of day/month in "Your best".
{
  const d = new Date(2025, 0, 3, 9, 0); // 03/01
  const meta = { source: 'latest_clean', createdAtMs: d.getTime() };
  const label = describeGhost(meta, { sessionStartMs: d.getTime() + 1000 });
  assert.equal(label, 'Your best (03/01)');
}

// Imported ghost missing seasonYear falls back to just the driver name.
{
  const meta = { source: 'imported', driverName: 'VER' };
  assert.equal(describeGhost(meta, { sessionStartMs: 0 }), 'VER');
}

// Imported ghost missing driverName still yields a sensible label (not blank).
{
  const meta = { source: 'imported', seasonYear: 2024 };
  assert.equal(describeGhost(meta, { sessionStartMs: 0 }), 'Imported lap (2024)');
}

// Null / missing metadata degrades to a generic label, never throws.
{
  assert.equal(describeGhost(null, { sessionStartMs: 0 }), 'Ghost');
  assert.equal(describeGhost({}, {}), 'Ghost');
}

console.log('ghost-naming tests passed');
