#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { CircuitLoader } from '../circuit-loader.js';
import { getGridPosition } from '../grid-positioning.js';
import { RaceManager } from '../race-manager.js';
import { TrackMarkings } from '../track-markings.js';
import { SURFACE_LAYERS } from '../layers.js';

const loader = new CircuitLoader();

{
  const geojson = JSON.parse(readFileSync('circuits/miami.geojson', 'utf8'));
  const circuit = loader.parseGeoJSON(geojson);
  const lines = circuit.properties.trackLines;

  assert.ok(lines.finish, 'Miami should define a finish line');
  assert.ok(lines.start, 'Miami should define a start line');
  assert.ok(lines.gridOrigin, 'Miami should define a grid origin');

  assert.equal(lines.gridOrigin.distance, lines.start.distance);
  assert.ok(Math.hypot(
    lines.gridOrigin.position.x - lines.start.position.x,
    lines.gridOrigin.position.z - lines.start.position.z
  ) > 3);
  assert.ok(Math.abs(Math.hypot(
    lines.gridOrigin.position.x - lines.start.position.x,
    lines.gridOrigin.position.z - lines.start.position.z
  ) - 3.5) < 0.5);
  assert.ok(Math.abs(lines.start.distance - 5335.27) < 1.0, `unexpected Miami start distance ${lines.start.distance}`);
  assert.ok(Math.abs(lines.finish.distance - 5198.45) < 1.0, `unexpected Miami finish distance ${lines.finish.distance}`);
  assert.ok(Math.abs(lines.start.projection.lateralDistance - 0.53) < 0.5);
  assert.ok(Math.abs(lines.finish.projection.lateralDistance - 0.24) < 0.5);
}

{
  const geojson = JSON.parse(readFileSync('circuits/monza.geojson', 'utf8'));
  const feature = geojson.features.find(f => f.geometry?.type === 'LineString' && !f.properties?.type);
  delete feature.properties.lines;
  const circuit = loader.parseGeoJSON(geojson);
  const lines = circuit.properties.trackLines;

  assert.equal(lines.finish.distance, 0);
  assert.equal(lines.start.distance, 0);
  assert.equal(lines.gridOrigin.distance, 0);
  assert.deepEqual(lines.finish.position, lines.start.position);
  assert.ok(Math.hypot(
    lines.finish.position.x - lines.gridOrigin.position.x,
    lines.finish.position.z - lines.gridOrigin.position.z
  ) > 3);
}

{
  const pole = { x: 10, z: 20 };
  assert.deepEqual(getGridPosition(pole, 0, 1), { x: 10, z: 20, angle: 0 });
  assert.deepEqual(getGridPosition(pole, 0, 2), { x: 2, z: 27, angle: 0 });
  assert.deepEqual(getGridPosition(pole, 0, 3), { x: -6, z: 20, angle: 0 });
}

{
  const group = new THREE.Group();
  const markings = new TrackMarkings(group, [], [], [], [], []);
  markings.addStartLine({ x: 10, z: 20 }, 0, { x: 0, z: 0 });
  const line = group.getObjectByName('StartLine');
  assert.ok(line, 'separate start line should be rendered');
  assert.equal(line.position.y, SURFACE_LAYERS.START_BOXES + 0.002);
  assert.equal(line.renderOrder, 9);
}

{
  const game = {
    lapState: 'racing',
    gameMode: 'race',
    spectatorMode: false,
    playerHasStartedLap: true,
    playerLapCount: 0,
    lapStartTime: performance.now() - 6000,
    prevSignedDist: -1,
    lastLapTime: 0,
    bestLapTime: Infinity,
    raceLaps: 2,
    raceFinished: false,
    car: { position: { x: 1, z: 0 }, resetLapEnergy() {} },
    track: {
      getFinishLine: () => ({ position: { x: 0, z: 0 }, angle: 0 }),
      getLineSignedDistance: (_name, position) => position.x,
      getLineLateralDistance: (_name, position) => Math.abs(position.z),
      isOnTrack: () => true,
    },
  };
  new RaceManager(game).checkFinishLineCrossing();
  assert.equal(game.playerLapCount, 1, 'first race finish crossing should complete lap 1');
}

console.log('track-lines tests passed');
