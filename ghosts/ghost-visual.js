// Ghost car visual — a translucent, non-collidable clone of the player car.
//
// THREE-dependent (this is the only ghost module that touches the scene graph).
// It is intentionally thin: build a ghost group, push a playback sample into its
// transform, and dispose it. It NEVER enters this.aiCars, collision lists, or AI
// awareness — callers add it to the scene only, which keeps it render-only.
//
// Material safety: Object3D.clone() shares geometry AND material references, and
// the player car mutates its (shared GLTF) materials in place. So we clone every
// material per-mesh before tinting/making translucent — never touching the
// player's materials — and on dispose we free only those cloned materials, never
// the shared geometry.

import * as THREE from 'three';
import { hideCarInterior } from '../game/car-interior.js';
import { quatFromEulerXYZ } from './ghost-math.js';

const GHOST_COLOR = 0x35d0ff; // cyan tint
const GHOST_OPACITY = 0.2;

// Terrain-pitch clamp mirrors game/loop.js getTerrainPitch so the ghost inclines
// on hills exactly like the live car group does.
const TERRAIN_PITCH_HALF_BASE = 1.7;
const TERRAIN_PITCH_LIMIT = 0.18;

/**
 * Whole-car terrain pitch at a world position/heading, matching the live car's
 * group rotation.z. Used at record time to bake a faithful orientation.
 * @param {{getElevationAt?:Function}|null} track
 * @param {number} x
 * @param {number} z
 * @param {number} yaw heading radians (car.angle)
 * @returns {number} pitch radians
 */
export function terrainPitchFromTrack(track, x, z, yaw) {
  if (!track || !track.getElevationAt) return 0;
  const cosA = Math.cos(yaw);
  const sinA = Math.sin(yaw);
  const d = TERRAIN_PITCH_HALF_BASE;
  const front = track.getElevationAt(x + cosA * d, z + sinA * d);
  const rear = track.getElevationAt(x - cosA * d, z - sinA * d);
  if (!Number.isFinite(front?.y) || !Number.isFinite(rear?.y)) return 0;
  const pitch = Math.atan2(front.y - rear.y, 2 * d);
  return Math.max(-TERRAIN_PITCH_LIMIT, Math.min(TERRAIN_PITCH_LIMIT, pitch));
}

/**
 * Build the orientation quaternion for a ghost frame, matching how the live car
 * group is oriented (rotation.y = -yaw, rotation.z = terrainPitch, Euler XYZ).
 * @param {number} yaw
 * @param {number} terrainPitch
 * @returns {[number,number,number,number]}
 */
export function ghostQuaternion(yaw, terrainPitch) {
  return quatFromEulerXYZ(0, -yaw, terrainPitch);
}

/**
 * Clone the player car visual template into a translucent, shadowless ghost.
 * @param {THREE.Object3D} template this.carVisualTemplate
 * @returns {THREE.Group|null} ghost group (hidden), or null if no template
 */
export function createGhostCarVisual(template) {
  if (!template || !template.clone) return null;

  const group = new THREE.Group();
  group.name = 'GHOST_CAR';
  group.userData.dynamic = true; // exempt from freezeStaticMatrices so it can move
  group.userData.ghost = true;
  group.renderOrder = 5;

  const body = template.clone();
  // The template is a clone of the player car group, which is tagged
  // userData.subsystem='cars'. Strip that so nothing that scans the scene for
  // "cars" (collision/shadow/AI helpers) can ever mistake the ghost for a car.
  body.traverse((o) => {
    if (o.userData && o.userData.subsystem === 'cars') o.userData.subsystem = 'ghost';
  });
  body.traverse((child) => {
    if (!child.isMesh) return;
    child.castShadow = false;
    child.receiveShadow = false;
    child.frustumCulled = true;
    const makeGhostMat = (mat) => {
      const m = mat.clone(); // own copy — never mutate the player's shared materials
      m.transparent = true;
      m.opacity = GHOST_OPACITY;
      m.depthWrite = false;
      if (m.color) m.color.setHex(GHOST_COLOR);
      if ('map' in m) m.map = null; // drop livery -> uniform ghost silhouette
      if ('emissive' in m && m.emissive) {
        m.emissive.setHex(GHOST_COLOR);
        m.emissiveIntensity = 0.18;
      }
      if ('metalness' in m) m.metalness = 0.0;
      if ('roughness' in m) m.roughness = 1.0;
      m.needsUpdate = true;
      return m;
    };
    child.material = Array.isArray(child.material)
      ? child.material.map(makeGhostMat)
      : makeGhostMat(child.material);
  });

  hideCarInterior(body); // ghost has no onboard camera — pure draw-call win
  group.add(body);
  group.visible = false;
  return group;
}

/**
 * Push a playback sample into the ghost group's transform.
 * @param {THREE.Object3D|null} group
 * @param {import('./ghost-playback.js').GhostPlaybackSample|null} sample
 */
export function applyGhostSampleToGroup(group, sample) {
  if (!group || !sample) return;
  group.position.set(sample.position[0], sample.position[1], sample.position[2]);
  const q = sample.quaternion;
  if (q) group.quaternion.set(q[0], q[1], q[2], q[3]);
}

/**
 * Remove the ghost from the scene and dispose the per-mesh cloned materials.
 * Geometry is shared with the template (clone()) and must NOT be disposed.
 * @param {THREE.Object3D|null} group
 */
export function disposeGhostVisual(group) {
  if (!group) return;
  group.traverse((child) => {
    if (!child.isMesh) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of mats) {
      if (m && typeof m.dispose === 'function') m.dispose();
    }
  });
  if (group.parent) group.parent.remove(group);
}
