import assert from 'node:assert/strict';
import * as THREE from 'three';
import { updateSunShadowFocus } from '../game/camera-controls.js';

const game = {
  sunLight: new THREE.DirectionalLight(),
  sunShadowOffset: new THREE.Vector3(90, 165, 55),
};

updateSunShadowFocus.call(game, { position: { x: 1.4, z: 238.3 } });

assert.deepEqual(game.sunLight.target.position.toArray(), [1.4, 0, 238.3]);
assert.deepEqual(game.sunLight.position.toArray(), [91.4, 165, 293.3]);

console.log('Sun shadow focus checks passed');
