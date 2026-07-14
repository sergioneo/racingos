/** game/car-interior.js — car render-cost helpers: interior cull + LOD proxy. */

import { mergeGroupByMaterial } from '../environment/merge-utils.js';

// Cockpit interior detail (steering wheel + dash LEDs, pedals, seatbelts, shifter,
// interior cockpit subassemblies) sits INSIDE the bodywork. WebGL has no occlusion
// culling, so every one of these ~100 tiny meshes is drawn each frame even though no
// external camera can see them. AI cars have no onboard camera, so their cockpit
// interior is NEVER visible — hiding it is a pure, grid-scaling draw-call win
// (a 4-car grid drops ~300 draw calls) with zero visual impact in live racing.
//
// Conservative matcher: deep-interior names only. Deliberately KEEPS the structural
// monocoque (COCKPIT_BASE/COCKPIT_MAIN), halo, headrest, mirrors, and every exterior
// or animated part (body, wings, nose, DRS, rims, tyres, calipers, suspension).
// NOTE: do NOT apply to the player car — its interior is visible in COCKPIT view.
// Caveat: an onboard replay of an AI car would show a bare cockpit.
export function isInteriorMeshName(name) {
  if (!name) return false;
  const n = name.toLowerCase();
  return (
    n.includes('steer_hr') ||    // steering wheel, display, buttons, badges
    n.includes('clearled') ||    // dash shift LEDs
    n.includes('led_rpm') ||
    n.includes('_pedals') ||
    n.includes('cinture') ||     // seatbelts
    n.includes('_sw_shifter') ||
    n.startsWith('_cockpit') ||   // _cockpit1_*, _cockpit4_*, _cockpit_legs_support
    n.startsWith('cockpit_add') ||
    n.startsWith('cockpit_pull')
  );
}

/** Set visible=false on interior meshes in `root`. Returns the count hidden. */
export function hideCarInterior(root) {
  let hidden = 0;
  root?.traverse?.((object) => {
    if (object.isMesh && isInteriorMeshName(object.name)) {
      object.visible = false;
      hidden++;
    }
  });
  return hidden;
}

// Build a low-poly LOD proxy from a fully-set-up AI car group (team materials applied,
// interior already hidden). Clones it (sharing geometry/materials — cheap) and merges
// the visible exterior into one mesh per material — ~20 draw calls instead of ~187.
// Wheels/suspension are baked at rest (fine at LOD distance). Geometry is SHARED with
// the full car, so the merge must NOT dispose originals. Returns the proxy Group, or
// null if the merge can't proceed (mismatched GLTF attributes) — caller then just keeps
// the full model. The proxy is positioned by the same outer group as the full car.
export function buildCarLODProxy(carGroup) {
  const proxy = carGroup.clone();
  // Merge by material IDENTITY (name), not instance: AI setup clones a unique material
  // per mesh for team textures, so a by-instance merge wouldn't combine anything. By
  // name, all "carbon"/"chrome"/"car_chassis"/... clones collapse → ~20 meshes vs ~187.
  const ok = mergeGroupByMaterial(proxy, {
    disposeOriginals: false,
    materialKey: m => m.name || m.uuid,
    normalizeAttributes: true, // GLTF car meshes have mixed attrs (tangent/uv2/indexed) — canonicalize so same-name parts merge
  });
  if (!ok) return null;
  proxy.userData.subsystem = 'cars';
  proxy.visible = false; // starts hidden; the LOD updater flips full/proxy by distance
  return proxy;
}
