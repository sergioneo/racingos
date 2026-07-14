// Shared tree/vegetation density tuning. Lives in its own module so both the
// EnvironmentRenderer core (environment-renderer.js) and the extracted vegetation
// methods (environment/vegetation.js) reference the SAME values — when these were
// module-scoped consts in environment-renderer.js, the verbatim method extraction
// left vegetation.js referencing undefined globals at render time.
export const TREE_RENDERING_ENABLED = true;
export const TREE_DENSITY_SCALE = 0.35; // 1.0 = authored/full density, 0.0 = no trees.
export const TREE_SPACING_MULTIPLIER = TREE_DENSITY_SCALE > 0 ? 1 / TREE_DENSITY_SCALE : Infinity;
