#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CircuitLoader } from '../circuit-loader.js';

// Miami has an authored `turns` array (T1-T19); the loader should project them
// to local coordinates and expose them as `turnsLocal`.
{
  const geo = JSON.parse(fs.readFileSync('circuits/miami.geojson', 'utf8'));
  const circuit = new CircuitLoader().parseGeoJSON(geo);
  const turns = circuit.properties.turnsLocal;

  assert.ok(Array.isArray(turns), 'turnsLocal should be an array');
  assert.equal(turns.length, 19, 'Miami should yield 19 local turns');
  assert.equal(turns[0].turn, 1);
  assert.equal(turns[0].name, 'T1');
  assert.equal(turns[18].name, 'T19');

  for (const t of turns) {
    assert.ok(Number.isFinite(t.x) && Number.isFinite(t.z), `${t.name} has finite x/z`);
    assert.ok(Number.isFinite(t.distance), `${t.name} has a distance`);
  }
  // Sorted ascending by turn number.
  for (let i = 1; i < turns.length; i++) {
    assert.ok(turns[i].turn > turns[i - 1].turn, 'turns sorted by number');
  }
  // Turns should sit near the track surface (sanity on projection).
  for (const t of turns) {
    assert.ok(Math.hypot(t.x, t.z) < 1500, `${t.name} within track bounds`);
  }
}

// Tracks without a `turns` array yield an empty list (no-op).
{
  const monza = JSON.parse(fs.readFileSync('circuits/monza.geojson', 'utf8'));
  const circuit = new CircuitLoader().parseGeoJSON(monza);
  assert.deepEqual(circuit.properties.turnsLocal, []);
}

console.log('turns-local tests passed');
