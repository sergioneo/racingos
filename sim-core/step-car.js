/**
 * sim-core/step-car.js — the shared per-(AI-)car physics advance: run N fixed-dt
 * physics sub-steps with the canonical argument contract.
 *
 * Shared by the browser AI loop (game.js) and the headless step loop (headless.js) so
 * the physics.update() call can never diverge between them again — that exact call is
 * where the Phase-1a fork divergences crept in: the slope must be passed as the full
 * elevation OBJECT (tangent-directional), and skipCCDStore must be true on sub-steps
 * after the first so the swept barrier check spans the whole frame. Those, plus the AI
 * steering options (disableSpeedSensitiveSteering, maxSteerAngleOverride), are baked in
 * here as the single source of truth.
 *
 * The caller still owns everything around it: AI think cadence, LOD sub-step count,
 * setOvertake/setBoost, surface sampling, elevation/weather lookup, and the post-advance
 * barrier check (sim-core/collisions.js). Pure of Three.js and DOM.
 *
 * NOTE: this is the AI advance. The player loop intentionally differs (per-sub-step
 * barrier check, no skipCCDStore) and does not use this.
 *
 * @param {object} car  physics body (RaceCar duck type with update()).
 * @param {object} opts
 *   inputs:     AI control inputs for this frame.
 *   steps:      number of physics sub-steps (caller's LOD choice).
 *   subDt:      dt / steps.
 *   surfaceObjs: per-tire surface descriptors.
 *   ground:     elevation object from getElevationAt (NOT just .gradient).
 *   weather:    per-car weather state (or null).
 *   disableBrakeSteerReduction: boolean (caller resolves from its own options).
 */
export function advanceCarPhysics(car, opts) {
  const { inputs, steps, subDt, surfaceObjs, ground, weather } = opts;
  for (let i = 0; i < steps; i++) {
    car.update(inputs, subDt, surfaceObjs, ground, weather, {
      disableBrakeSteerReduction: !!opts.disableBrakeSteerReduction,
      disableSpeedSensitiveSteering: true,
      maxSteerAngleOverride: 0.38,
      skipCCDStore: i > 0,
    });
  }
}
