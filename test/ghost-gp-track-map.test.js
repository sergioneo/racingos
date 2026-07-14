#!/usr/bin/env node
// Maps FastF1 event names (folder names / dataKey middle segment) to RacingOS
// track ids so an uploaded lap can be matched to the right circuit.
import assert from 'node:assert/strict';
import { resolveTrackIdFromEvent, GP_NAME_TO_TRACK_ID } from '../ghosts/gp-track-map.js';

// All 24 RacingOS tracks are covered by the map.
{
  const trackIds = new Set(Object.values(GP_NAME_TO_TRACK_ID));
  const expected = [
    'austin', 'bahrain', 'baku', 'barcelona', 'budapest', 'imola', 'jeddah',
    'lusail', 'melbourne', 'mexico', 'miami', 'monaco', 'montreal', 'monza',
    'saopaulo', 'shanghai', 'silverstone', 'singapore', 'spa', 'spielberg',
    'suzuka', 'vegas', 'yasmarina', 'zandvoort',
  ];
  for (const id of expected) {
    assert.ok(trackIds.has(id), `track ${id} must be reachable from some GP name`);
  }
  assert.equal(trackIds.size, 24, 'exactly 24 distinct tracks mapped');
}

// Representative event-name lookups.
{
  assert.equal(resolveTrackIdFromEvent('Miami Grand Prix'), 'miami');
  assert.equal(resolveTrackIdFromEvent('Italian Grand Prix'), 'monza');
  assert.equal(resolveTrackIdFromEvent('British Grand Prix'), 'silverstone');
  assert.equal(resolveTrackIdFromEvent('Abu Dhabi Grand Prix'), 'yasmarina');
  assert.equal(resolveTrackIdFromEvent('Spanish Grand Prix'), 'barcelona');
  assert.equal(resolveTrackIdFromEvent('United States Grand Prix'), 'austin');
  assert.equal(resolveTrackIdFromEvent('Qatar Grand Prix'), 'lusail');
  assert.equal(resolveTrackIdFromEvent('Emilia Romagna Grand Prix'), 'imola');
}

// Accents are handled ("São Paulo" whether or not the é/ã is present).
{
  assert.equal(resolveTrackIdFromEvent('São Paulo Grand Prix'), 'saopaulo');
  assert.equal(resolveTrackIdFromEvent('Sao Paulo Grand Prix'), 'saopaulo');
}

// Case / spacing / trailing "Grand Prix" is tolerated.
{
  assert.equal(resolveTrackIdFromEvent('  miami  grand   prix '), 'miami');
  assert.equal(resolveTrackIdFromEvent('MIAMI GRAND PRIX'), 'miami');
  assert.equal(resolveTrackIdFromEvent('Miami'), 'miami');
}

// Unknown / non-race events return null (Pre-Season Testing has no circuit id).
{
  assert.equal(resolveTrackIdFromEvent('Pre-Season Testing'), null);
  assert.equal(resolveTrackIdFromEvent('Nonexistent Grand Prix'), null);
  assert.equal(resolveTrackIdFromEvent(''), null);
  assert.equal(resolveTrackIdFromEvent(null), null);
}

console.log('ghost-gp-track-map tests passed');
