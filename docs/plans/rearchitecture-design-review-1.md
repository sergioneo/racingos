VERDICT: NEEDS_REVISION

## Summary Assessment
The design correctly diagnoses the most important smell (the forked, drifted sim-core) and the gate-first sequencing instinct is right, but it overstates two load-bearing claims — the "constructor-injected composition rewrite is strictly behavior-preserving" thesis and the "sim-core has no Three.js" boundary — and contains a factually false dead-code claim plus a Phase 0 gate that is not actually green or actually deterministic as specified. These must be fixed before execution.

---

## Critical Issues (must fix)

### C1. The "full composition rewrite, strictly behavior-preserving" promise is not honest for the two hardest god-objects
This is the user's biggest decision, and the evidence says the design oversells it. Converting `Object.assign(Class.prototype, ...mixins)` to `this.collab = new Collab(deps)` is **not** behavior-equivalent for the stateful mixins:

- The AIDriver family touches **~78 distinct `this.<field>`**; the three secondary mixins alone perform **~134 write-statements across ~28 shared fields** (`ai/avoidance.js` writes `this.closestAheadSpeed`, `this.lateralOffset`, `this.overtakeState`, `this.staticObstacleBypass*`, etc.), and the controller reads those writes **mid-tick** — `ai/controller.js:935-945` consumes `this.closestAheadSpeed` set inside `updateAvoidance` invoked at `ai/controller.js:925`.
- Cross-mixin `this.method()` calls are dense and cross module boundaries: `circuit-loader.js`'s mixins call **24+** sibling methods via `this.` (`this.generateBarriers`, `this.computeCurvature`, `this.createRunoffSegment`, `this._enforceBarrierClearance`…); avoidance calls `this._getRacePosition` defined in `ai/controller.js:1756`.
- The `this`-identity flip is the dominant hazard: inside a mixed-in method `this` is the god-object, so `this.closestAheadSpeed = x` writes the god-object's field; inside an injected collaborator `this` is the collaborator, so the identical line silently retargets to a different object. Every one of those ~134 writes must be rewritten, not moved.

The design's claim (§3.2) that "the collaborator never reaches back into `Game`; it receives the state it touches" does not survive contact with this code: `updateAvoidance` is not a service returning a value, it is a mutation pass over ~28 shared fields. To preserve behavior you must either (a) thread an explicit shared context object both directions — which re-introduces the same coupling under a new name (cosmetic, not architectural), or (b) do a genuine semantic rewrite (real behavior-change risk). Neither is "bit-identical by construction."

**Required revision:** Scope the composition rewrite honestly. The genuinely pure exports (already free functions taking explicit args, e.g. `track/barriers.js:158 generateBarriers(points, normals, …)`, `ai/avoidance.js:5 updateAvoidance(car, allCars, dt, context)` — note it already takes `car` explicitly) can move to leaf modules downward with near-zero risk. For AIDriver and CircuitLoader, either (i) state explicitly that the deliverable is an injected **context/state object** (and acknowledge it is a renaming, not decoupling), or (ii) keep the prototype-mixin pattern for those two and instead fix the real smells (dead code, dup math, forked sim-core, the duplicate-method bug, naming). The design should present this trade-off to the user rather than asserting a clean full rewrite is achievable behavior-preserving.

### C2. The "sim-core has no Three.js / DOM" boundary (§3.1, §3.3, Open Q2) is not real and is contradicted by the current code
`headless.js:89-90` does `import * as THREE from 'three'; global.THREE = THREE;`, and the sim's own dependencies pull Three transitively: headless imports `circuit-loader.js`, `pit-lane.js`, `track.js` (`headless.js:172-178, 11`), all of which build Three meshes/textures (and many call `Math.random` for cosmetic geometry). So the proposed `sim-core` layer sitting cleanly above Three-free `physics/track/...` leaves does **not** describe today's reality. `physics.js` *is* clean (it uses its own `Vec3`, `physics.js:3`, no Three import), but `track`/`pit` are not. The dependency diagram in §3.1 is aspirational; presenting it as the target without a stated extraction cost for the track/pit Three coupling is misleading.

**Required revision:** Either downgrade "sim-core is Three.js-free" to a long-term aspiration with an explicit cost note, or add a phase that actually separates the Three-building track/pit code (mesh/texture generation) from the Three-free parse+geometry+collision code that the sim needs. As written, Phase 1's "Pure of DOM and Three.js" (§3.3) is not satisfiable while sim-core depends on the current `circuit-loader`/`pit-lane`.

### C3. Phase 0 gate is not deterministic as specified
The proposed `--seed` (additive, "default = current behavior") does **not** capture all RNG, and misses a non-RNG nondeterminism source:

- Sim-output-affecting `Math.random()` sites span **7 locations across 5 files**: `headless.js:587` (fuel jitter), `ai/drivers.js:117,140` (driver pool / teammate), `ai/controller.js:231` (launch jitter), `ai/controller.js:1418,1457,1469,1470` (mistake trigger/type/severity/duration), `ai/avoidance.js:357` (overtake commit gate), `physics/damage.js:111` (wheel puncture). The only mechanism that currently captures them all is `test/deterministic-sim.js:36-41`, which overrides the **global** `Math.random` with mulberry32. A plain CLI `--seed` that threads a seed per-site is fragile and will leak entropy unless it installs the same global override **before** `createCars()` and AI construction (both `headless.js:587` and `ai/drivers.js:117` fire during car creation).
- **Non-RNG nondeterminism the seed cannot fix:** `ai/controller.js:1021,1026` use `context.raceTime || performance.now()` for launch timing, and the AI `update()` call in headless (`headless.js:1149`) does not pass `raceTime`, so wall-clock `performance.now()` is used. Race starts are not reproducible regardless of seed until this is fixed (pass `raceTime`, or mock `performance.now`).
- "default = current behavior" for a seed is not meaningful — current behavior is unseeded. The gate must **force** seeding and reject unseeded runs, not leave it defaulted off.

**Required revision:** Specify that `--seed` installs the global PRNG override (reuse mulberry32) before init; fix the `performance.now()` launch path; have the gate enforce seed presence and pin `--drivers` (skips `getRandomDriverPool` via the explicit branch at `headless.js:558-572`), `--fuelLoad` (or accept seeded jitter), weather, damageMode, and a fixed Node/V8 version (transcendental FP is not cross-platform bit-stable, so the digest is environment-scoped — say so).

### C4. False dead-code claim: `buildTrackLayout` / `_buildTrackEdges` are NOT dead, and the doc contradicts itself
§2.2(6) and Phase 3 say `buildTrackLayout`/`_buildTrackEdges` is "a parallel path nothing calls" and Phase 3.2 plans to delete it. This is false:
- `buildTrackLayout` is defined at `track/mesh.js:622` and called by `headless.js:299`, `precompute-racing-lines.js:138`, `scripts/build-reference-hybrid-line.js:125`, `promote-trace-to-line.js:297`.
- `_buildTrackEdges` (`track/barriers.js:1063`) is called by `buildTrackLayout` (`track/mesh.js:624`) and `test/miami-authored-surfaces.js:13`.
- It is internally contradictory: Phase 2 itself wires shared pit-widening into "both `createTrackMesh` AND `buildTrackLayout`" (§6), which only makes sense if `buildTrackLayout` is live.

**Deleting `buildTrackLayout` would break the headless tool and the precompute pipeline.** Remove this from the dead-code list and the Phase 3 deletion step.

### C5. Phase 1 ("unify the forked sim-core") is presented as mechanical, but unification will itself move a baseline — and the design hasn't decided which way
The fork has drifted in ways that change physics, not just bookkeeping:
- `physics.js:243 update(inputs, dt, surface, gradientInput, weather, options)`: **headless passes `aiGround.gradient` (a number)** (`headless.js:1149`) while **game.js passes `aiGround` (an object)** (`game.js:1108`). Same arg slot, different types → different gradient handling → different physics output.
- game.js passes `skipCCDStore: i > 0` (`game.js:1112`); headless does not.
- Barrier collision sides differ: `game/collisions.js:64-71` adds `pitLane.pitWallColliders` and `outerBarrierColliders` to the swept check; `headless.js:673-679` includes only surveyed/legacy sides (no pit wall). Wall-hit counts therefore already differ between the two.
- Damage args differ: barrier damage uses `totalSpeedKmh` in game (`game/collisions.js:232`) vs `normalSpeedKmh` in headless (`headless.js:803`); game also has wreck/spark/audio paths headless lacks.

Because the two already disagree, picking "the headless version is canonical" (§5.1) will, by construction, **change the browser baseline** (and vice-versa). The design must state explicitly: which behavior is being frozen, that the *other* driver's golden will move on the unifying commit, and that this is an accepted, reviewed behavior change — not a "strictly behavior-preserving" move. As written, Phase 1 cannot satisfy the §1 hard constraint ("a change that moves the baseline digest is not behavior-preserving and must be reverted").

### C6. `npm run check` cannot be green until the very end, breaking "each phase is independently shippable and leaves the repo green"
`npm run check` is defined (§4.1) as `check:file-sizes && npm test && baseline:check`. Today `scripts/check-file-sizes.js` (FAIL_LIMIT=1500) **exits 1** — 10 files exceed 1500 lines (`environment-renderer.js` 2637, `hud.js` 2469, `track/mesh.js` 2087, `circuit-loader.js` 2018, `headless.js` 1834, `styles/main.css` 1832, `ai/controller.js` 1768, `physics.js` 1686, `game.js` 1671, `main.js` 1554). So the composed `check` gate is red from Phase 0 and only goes green after Phases 1-4 shrink every file — contradicting §10 ("Each phase is independently shippable and leaves the repo green") and the Phase 0 exit criterion ("`npm run check` runs the full gate").

**Required revision:** Either drop `check:file-sizes` from the per-phase `check` gate (track it separately, as §10's last line half-suggests) or make `check:file-sizes` non-blocking (warn-only) until the final phase. Define the green bar for intermediate phases as `npm test && baseline:check` only.

---

## Suggestions (nice to have)

- **S1. `test/run-all.js` / `test/run-unit.js` don't exist yet.** §4.1 references them as if present; only `test/runner.js` exists (plus ~20 `*.test.js` and `test/deterministic-sim.js`). Make clear these are new files to author in Phase 0, and confirm the `*.test.js` files actually pass today before wiring them into a blocking gate (several use bespoke harnesses, not all plain `node:assert`).
- **S2. Add Spa + Monaco to the baseline matrix** (Open Q3). Elevation pin-blend (Phase 2) and wall proximity (Phase 3 env) are exactly the changes monza+miami won't catch; the marginal cost is small and the design already recommends it.
- **S3. Resolve `_showCompoundSelector` first, in Phase 0/1, not Phase 3.** It is a confirmed live last-write-wins shadow: defined in both `game/collisions.js:267` and `game/session-controls.js:3` with different implementations; `game.js:1661-1670` assigns `sessionControlMethods` after `collisionMethods`, so session-controls wins and the collisions copy is dead. Any composition split risks resurrecting the dead copy; delete it before restructuring.
- **S4. Quantify Phase 2 dedup with verified ranges.** Pit-widening duplication is real (`track/mesh.js:837-851` ≈ `track/barriers.js:1110-1123`: same `widenLeft`/`margin`/`wideningOptions` logic) but note both copies are LIVE (createTrackMesh and buildTrackLayout), so "the live `createTrackMesh` arithmetic is authoritative" (§6) needs care — `buildTrackLayout` is also live and feeds precompute; if the two copies differ numerically, unifying changes precomputed racing lines. Diff them and state which wins and why.
- **S5. Order risk in Phase 3.** Doing `track` (Phase 3.2) before fixing the sim-core Three boundary (C2) means you restructure `circuit-loader` while it still straddles parse + Three-mesh-building. Consider splitting parse-vs-mesh as the *first* track step so the sim's dependency stops pulling Three.

---

## Verified Claims (confirmed correct against the code)

- **Forked sim-core has drifted (§2.2.1): TRUE and worse than stated.** Beyond collisions, the whole step loop is forked (`headless.js:666-830` barrier check, `:832-...` car check, `:1148-1289` per-frame loop) with real numeric divergences (gradient arg type, `skipCCDStore`, pit-wall sides, damage-speed arg). This is the single best motivation in the doc.
- **`_showCompoundSelector` duplicate + mixin-order shadowing (§2.2.3): TRUE.** `game/collisions.js:267` vs `game/session-controls.js:3`; assign order at `game.js:1661-1670` makes session-controls win.
- **`game/camera-controls.js` name lie (§2.2.4): TRUE.** 1278 lines, dominated by `setupScene` (`:145`), `setupThree` (`:467`), `createCar` (`:974`), `loadSkybox` (`:1115`), wheel/rain-light setup — not camera control.
- **Legacy v1 kerb generators dead (§2.2.6): TRUE.** `track/mesh.js:1769-2086` (`addKerbs`, `createKerbTexture`, `createKerbStripGeometry`, `addSimpleKerbs`, `createKerbStrip`) have no live callers; the live system is `track/kerb-generator.js` `generateKerbs` (called at `track/mesh.js:691, 1321`).
- **`test-track.js` can't run under ESM (§2.2.6): TRUE.** Uses `require('playwright')` (`test-track.js:1`) under `package.json "type":"module"`; unreferenced.
- **`index.html.backup` exists and is git-tracked: TRUE.**
- **`AI_WET_CONTROL` misplaced (§2.2.6): TRUE.** Defined `physics/constants.js:767`, consumed only by `ai/controller.js` and `ai/avoidance.js`; no physics module imports it.
- **Commented-out recovery FSM (§2.2.6): TRUE.** Full FSM in `ai/recovery.js`, wired via `ai/controller.js:1767`, but the call sites are commented out at `ai/controller.js:482-495`; headless falls back to teleport (`headless.js:1164`).
- **`physics/car-systems-2026.js` and `physics/collision-response.js` are clean injected/duck-typed modules (§2.3): TRUE** — good "model to copy."
- **Deterministic substrate exists (§2.3): TRUE.** `test/deterministic-sim.js` (mulberry32 over global `Math.random`, restored after run); a sound foundation — but currently the *only* thing that captures all RNG, which is exactly why the plain `--seed` design (C3) is insufficient without replicating its global-override mechanism.
- **`getResults()` produces a digestible structure (§4.2): TRUE.** `headless.js:1626-1719` returns per-driver `laps/bestLap/totalDistance/maxSpeed/wallHits/rescues/carCollisions/position` plus events — the proposed digest fields all exist and rounding them is feasible.
- **No `npm test` script (§2.2.7): TRUE.** `package.json` has only dev/build/check:file-sizes/preview/serve.
