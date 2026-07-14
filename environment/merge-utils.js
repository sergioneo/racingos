/** environment/merge-utils.js — static-prop draw-call reduction shared by env builders. */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const _inv = new THREE.Matrix4();
const _rel = new THREE.Matrix4();

// Force a canonical attribute set (non-indexed position/normal/uv) so geometries that
// share a material name but differ in GLTF attributes (tangents, uv2, indexed-ness,
// morphs) can still merge for a low-detail distance proxy. Lossy on purpose — tangents
// (normal-map detail) and uv2 (baked AO) are imperceptible at LOD range. Returns a fresh
// geometry; never mutates the source (the full-detail model still uses it).
const _KEEP_ATTRS = ['position', 'normal', 'uv'];
function normalizeForMerge(geo) {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const name of Object.keys(g.attributes)) {
    if (!_KEEP_ATTRS.includes(name)) g.deleteAttribute(name);
  }
  g.morphAttributes = {};
  g.clearGroups?.();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  }
  return g;
}

/**
 * Collapse a freshly-built static prop group into one merged mesh per
 * (material, castShadow, receiveShadow) bucket. Each child's transform — taken
 * RELATIVE to the group root — is baked into its geometry, so the group's own
 * position/rotation (whether set before or after this call) still places
 * everything correctly. Materials are reused as-is, so material-update callbacks
 * (e.g. sponsor texture-load handlers) stay valid.
 *
 * Fail-safe: if any per-bucket merge fails (e.g. mismatched geometry attributes),
 * the group is left completely untouched. Only call on STATIC decorative groups
 * (no per-mesh animation / no getObjectByName lookups on the children) — merging
 * discards individual child meshes and their names.
 *
 * This is the big trackside/gantry draw-call win: viewing/support zones and
 * gantries drop from dozens–hundreds of tiny meshes each to a handful.
 */
export function mergeGroupByMaterial(group, { disposeOriginals = true, materialKey = null, normalizeAttributes = false } = {}) {
  group.updateMatrixWorld(true);
  _inv.copy(group.matrixWorld).invert();

  // Only merge *visible* meshes — lets callers pre-hide parts (e.g. an AI car's
  // already-culled cockpit interior) and have them excluded from the merged result.
  const meshes = [];
  group.traverse(o => { if (o.isMesh && o.visible && o.geometry && !Array.isArray(o.material)) meshes.push(o); });
  if (meshes.length < 2) return true; // nothing to merge — trivially done

  // Bucket key. Default = material INSTANCE (uuid): an exact, lossless merge (trackside).
  // Callers that cloned a unique material per mesh (e.g. AI cars apply team textures via
  // per-mesh mat.clone()) pass materialKey = m => m.name to merge by material IDENTITY
  // instead — collapsing equivalent clones (all "carbon", all "car_chassis", ...) into
  // one mesh each. The first material of a bucket is the representative.
  const matKey = materialKey || (m => m.uuid);
  const subsystem = group.userData?.subsystem || null;
  const buckets = new Map();
  for (const o of meshes) {
    const key = `${matKey(o.material)}|${o.castShadow ? 1 : 0}|${o.receiveShadow ? 1 : 0}`;
    let b = buckets.get(key);
    if (!b) { b = { material: o.material, castShadow: o.castShadow, receiveShadow: o.receiveShadow, geos: [] }; buckets.set(key, b); }
    const g = normalizeAttributes ? normalizeForMerge(o.geometry) : o.geometry.clone();
    _rel.multiplyMatrices(_inv, o.matrixWorld);
    g.applyMatrix4(_rel);
    b.geos.push(g);
  }

  const mergedMeshes = [];
  for (const b of buckets.values()) {
    const merged = mergeGeometries(b.geos, false);
    b.geos.forEach(g => g.dispose());
    if (!merged) return false; // attribute mismatch — abort, leave original group intact
    const mesh = new THREE.Mesh(merged, b.material);
    if (subsystem) mesh.userData.subsystem = subsystem;
    mesh.castShadow = b.castShadow;
    mesh.receiveShadow = b.receiveShadow;
    mergedMeshes.push(mesh);
  }

  // disposeOriginals=false when the source geometry is SHARED (e.g. a clone()d car,
  // whose geometry the full-detail model still uses) — disposing it would corrupt them.
  if (disposeOriginals) for (const o of meshes) o.geometry.dispose();
  group.clear();
  for (const m of mergedMeshes) group.add(m);
  return true;
}
