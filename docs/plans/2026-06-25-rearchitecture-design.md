# RacingOS Re-Architecture — Design (v2)

**Date:** 2026-06-25
**Status:** Proposed (revised after adversarial review — see `rearchitecture-design-review-1.md`)
**Owner:** Sergio Yanez Silva
**Goal:** Re-architect RacingOS for navigability and sound engineering, by finishing the half-done module migration toward a composition architecture — behavior-preserving except for one explicitly-reviewed exception (Phase 1, §5).

### Revision history
- **v1 → v2:** Incorporated adversarial review. Key changes: (C1) composition rewrite is now **tiered by statefulness** — pure exports decouple cleanly; the stateful god-objects (`AIDriver`, `CircuitLoader`) get an explicit honest-mixin-vs-real-rewrite trade-off, surfaced as a decision (§3.2, §7). (C2) "sim-core is Three.js-free" downgraded to a target with stated extraction cost; parse-vs-mesh split moved first in track work (§3.3, §5, §7). (C3) Phase 0 seeding now installs the global mulberry32 override + fixes the `performance.now()` launch path; digest is environment-scoped (§4.2). (C4) `buildTrackLayout`/`_buildTrackEdges` removed from dead-code list — they are **live** (§2.2). (C5) Phase 1 is now declared the **one accepted, reviewed behavior change** (§1, §5). (C6) per-phase green bar is `npm test && baseline:check`; `check:file-sizes` is warn-only until the final phase (§4.1, §10). Plus suggestions S1–S5.

---

## 1. Context & Goals

RacingOS is a ~63k-LOC browser F1 simulator (Three.js render + full vehicle physics + AI racecraft, 24 circuits). The physics and AI are the product of hundreds of carefully-tuned experiments; their *behavior* must not change (with the single, explicit Phase-1 exception below).

The repo is **mid-migration**: monolithic root files (`game.js`, `physics.js`, `circuit-loader.js`, `environment-renderer.js`, `pit-lane.js`) coexist with the directory packages (`game/`, `physics/`, `track/`, `environment/`, `pit/`) they were meant to become. The migration stalled because the chosen mechanism cannot actually decouple anything (§2).

### Goals
1. **Navigability** — filenames tell the truth; one responsibility per module.
2. **Sound engineering** — explicit, one-directional, contract-bound dependencies; shrink god-objects.
3. **Finish the migration** — packages become real modules; monoliths shrink toward thin roots.
4. **Behavior-preserving** — identical simulation output, proven by an automated gate, at every step **except Phase 1**.

### The one accepted behavior change
Unifying the forked sim-core (§5) **will** move a baseline, because the headless and browser forks have already drifted numerically (§2.2.1, §5.2). This is a deliberate, reviewed correctness fix — not an accident. Exactly one driver's golden is re-captured on the unifying commit, with the divergences enumerated and signed off. The §1 "behavior-preserving" constraint applies to every *other* change.

### Non-goals
- No gameplay/physics/AI *tuning* changes beyond the Phase-1 fork reconciliation.
- No rendering-quality changes, no new features.

### Hard constraint
Every change outside Phase 1 is gated by the behavior baseline (§4). A change that moves the digest is, by definition, not behavior-preserving and must be reverted or re-scoped.

---

## 2. Current Architecture Assessment

### 2.1 The root smell: fake modularity via prototype-mixin god-objects

Every package is welded onto a single class via `Object.assign(SomeClass.prototype, ...methodModules)`:

| God-object | Mixed-in packages |
|---|---|
| `Game` (`game.js:1661-1670`) | `game/*` (7 modules) |
| `RaceCar` (`physics.js`) | `physics/damage.js` |
| `CircuitLoader` (`circuit-loader.js`) | `track/{mesh,barriers,runoff,runoff-overrides,runoff-plan}` |
| `EnvironmentRenderer` | `environment/{zones,buildings,parking-lot,hangar}` |
| `AIDriver` (`ai/controller.js:1767`) | `ai/{avoidance,recovery,controller-technique}` |
| `HeadlessSimulator` | (inline, same god-object shape) |

The pattern produces folders without modularity: bodies move to files, but all mutate one shared `this` **by reference, with no interface contract**. `environment/` modules call helpers defined back in `environment-renderer.js`; `track/mesh.js` calls methods from `track/barriers.js`; `circuit-loader.js` mixins call 24+ sibling methods via `this.`. Dependencies are **invisible, upward, unenforced** — correctness rests on every fragment landing on the same prototype in the right `Object.assign` order. This is why the migration is structurally un-finishable as-is.

### 2.2 Ranked smell inventory

1. **Forked simulation core (correctness risk, highest priority).** `headless.js` re-implements the step loop and collisions as forks of `game.js`/`game/collisions.js`, and they have **already drifted numerically** (verified):
   - `physics.update(...)` gradient arg: headless passes `aiGround.gradient` (number, `headless.js:1149`); game passes `aiGround` (object, `game.js:1108`).
   - `skipCCDStore: i>0` in game (`game.js:1112`), absent in headless.
   - Barrier sides: game includes `pitLane.pitWallColliders` + `outerBarrierColliders` (`game/collisions.js:64-71`); headless does not (`headless.js:673-679`) → wall-hit counts already differ.
   - Barrier damage speed: `totalSpeedKmh` (game, `game/collisions.js:232`) vs `normalSpeedKmh` (headless, `headless.js:803`).
   Headless is the primary AI-tuning tool — tuning has targeted a *different* simulation than players run.

2. **Duplicated load-bearing math.** Pit-lane widening implemented twice — **both live**: `track/mesh.js:837-851` (via `createTrackMesh`) and `track/barriers.js:1110-1123` (via `buildTrackLayout`, which feeds precompute). Centerline normal/tangent math inlined ~10×; elevation "pin-blend" sampler written 3× with duplicated magic numbers (a documented z-fighting source); tire texture+material twice; default-grandstand placement twice.

3. **Latent bug from mixin order.** `_showCompoundSelector` defined in both `game/collisions.js:267` and `game/session-controls.js:3`; `game.js:1661-1670` assigns session-controls last → it wins, collisions copy is dead. The pattern is hiding a bug.

4. **Names that lie.** `game/camera-controls.js` is 1278 lines, dominated by `setupScene` (`:145`), `setupThree` (`:467`), `createCar` (`:974`), `loadSkybox` (`:1115`) — scene/car setup, not camera.

5. **Bidirectional `window`-coupling & view-writes-to-model.** `main.js` ↔ `game.js` via `window.__racingOSActiveGame` / `window.returnToTrackSelector`; `this.CAR_COLLISION || window.CAR_COLLISION`. `HUDManager` mutates game state mid-frame (`g.hudMode`, `g.playerWaypoint`, `g.sectorTiming`) — a "view" that is a second writer.

6. **Dead/zombie code (verified).** ~318 lines of legacy v1 kerb generators (`track/mesh.js:1769-2086`, superseded by `track/kerb-generator.js`); the dead `_showCompoundSelector` copy; a wired-but-commented recovery FSM (`ai/controller.js:482-495`, full impl in `ai/recovery.js`); `test-track.js` (`require()` under ESM); `index.html.backup`; misplaced `AI_WET_CONTROL` (`physics/constants.js:767`, consumed only by AI). **NOT dead:** `buildTrackLayout`/`_buildTrackEdges` — they are called by `headless.js:299`, `precompute-racing-lines.js:138`, `scripts/build-reference-hybrid-line.js:125`, `promote-trace-to-line.js:297`, `test/miami-authored-surfaces.js:13`. They must be kept (and de-duplicated, not deleted).

7. **No behavior-preservation gate.** No `npm test`; nothing pins full sim output. The only mechanism capturing all RNG today is `test/deterministic-sim.js` (global mulberry32 override).

### 2.3 What is already healthy (keep / copy)
- `physics/car-systems-2026.js` — pure, config-injected functions, no back-import. **The model to copy.**
- `physics/collision-response.js` — operates on a duck-typed `car`; no back-import.
- `ai/avoidance.js:5 updateAvoidance(car, allCars, dt, context)` already takes `car` explicitly (even though it mutates it) — a partial step toward explicit deps.
- `track/barriers.js:158 generateBarriers(points, normals, …)` is already a pure-ish free function.
- The two-pillar AI split (racing-line vs. racecraft) is conceptually clean — preserve it.
- `test/deterministic-sim.js` (mulberry32 over global `Math.random`) is a sound gate foundation.
- `physics.js` is Three.js-free (uses its own `Vec3`, `physics.js:3`).

---

## 3. Target Architecture

### 3.1 Layered dependency graph (target; see §3.3 for the cost to reach it)

```
        main / menu  (browser entry, UI shell)
              │
        ┌─────┴──────┐
      game          headless        (composition roots / drivers)
        │              │
        └──────┬───────┘
            sim-core               (ONE step loop + collisions)
               │
   ┌───────┬───┴────┬─────────┬──────────┐
 physics  track    ai      race        pit
   │        │       │        │           │
   └────────┴───────┴────────┴───────────┘
                    │
               constants / math-utils / vec   (pure leaves)
```

**Rule:** imports flow downward only; no package imports a composition root; `window` is not a dependency channel. Enforced by an import-direction lint (§8).

### 3.2 Composition rewrite — tiered by statefulness (the honest version)

Converting `Object.assign(Class.prototype, mixins)` to `this.collab = new Collab(deps)` is **only behavior-equivalent for pure exports**. For stateful mixins it is not: inside a mixed-in method `this` is the god-object (`this.field = x` writes the god-object); inside an injected collaborator `this` is the collaborator, so the *same line silently retargets a different object*. The `AIDriver` family alone has ~134 write-statements across ~28 shared fields, read mid-tick (`ai/controller.js:925→935-945`). So the rewrite is tiered:

- **Tier A — pure/duck-typed exports (decouple cleanly, near-zero risk).** Functions already taking explicit args (`generateBarriers`, `updateAvoidance`, the `car-systems-2026`/`collision-response` style). Move to leaf modules, depend downward, drop the `this`-mixin. This is *real* decoupling and is unambiguously behavior-preserving.
- **Tier B — stateful god-objects (`AIDriver`, `CircuitLoader`, and to a lesser degree `EnvironmentRenderer`).** Here a constructor-injected collaborator that preserves behavior is *either* (i) a shared **context/state object** threaded both ways — honest, but a rename of the coupling, not its removal; *or* (ii) a genuine semantic rewrite — real decoupling, but a reviewed behavior-change (re-tuning may be needed). **This is a decision (see §7 / open question O1).** Default recommendation: Tier-A decoupling everywhere + shrink the stateful roots by extracting their *pure* helpers and *one-time builders* to leaf modules (big readability win, zero risk), and take the (ii) genuine rewrite of `AIDriver`/`CircuitLoader` only if you accept re-tuning. The prototype-mixin may legitimately remain for the irreducibly-stateful per-frame core.

### 3.3 sim-core and the Three.js boundary (cost-stated)

`physics.js` is Three-free, but `circuit-loader.js`, `pit-lane.js`, and `track.js` build Three meshes/textures, and `headless.js:89-90` sets `global.THREE`. So a literally Three-free `sim-core` does **not** describe today's code. Two-step target:

1. **Split parse/geometry/collision (Three-free) from mesh/texture building (Three) inside `track`/`pit`.** This is the *first* track-work step (§7), so the sim's dependency stops transitively pulling Three.
2. Only then can `sim-core` (step loop, collisions, lap-timing, positions) sit cleanly above Three-free leaves. Until step 1 lands, treat "sim-core is Three-free" as the **target**, with this split as its stated cost — not a precondition already met.

### 3.4 Module responsibility map (target)
As v1 §3.3 — `sim-core/`, decomposed `physics/`, self-contained `track/` (parse vs mesh separated), thin `environment/`, two-pillar `ai/`, panel-based `hud/`, `menu/`, `game/` root, relocated `docs/` and `vendor/`. (Sizes follow from the work; they are the scoreboard, not the goal.)

---

## 4. Phase 0 — Behavior-Preservation Gate (foundation; do first)

> **AS-BUILT (2026-06-25):** Implemented. Determinism comes from `DeterministicSimulator`
> (global mulberry32 over `Math.random`, installed before init) — no CLI `--seed` was
> needed. `performance.now()` is already deterministic in headless (mocked to
> `global.__headlessNowMs`, set at the top of `step()` before the AI update), so the
> planned `raceTime` plumbing fix turned out **unnecessary** for gate determinism (left
> as optional cleanliness). The gate is split into a **fast** per-step subset
> (`monza`/`miami`, 1 lap, ~35s) and a right-sized **full** matrix (6 configs; aiCount 5
> dropped — at ~163s/config it made the gate impractical). `track-lines.test.js` is
> **quarantined** (pre-existing stale Miami-geometry assertion). The `_showCompoundSelector`
> dead-code removal moved to Phase 4 (browser-only; not covered by the headless gate).
> Files: `test/baseline.js`, `test/run-unit.js`, `test/run-all.js`, `test/baselines/*`.


### 4.1 Wire test invocation
New files to author (they do not exist yet): `test/run-all.js`, `test/run-unit.js`, `test/baseline.js`. Before wiring `*.test.js` into a blocking gate, **confirm they each pass today** (several use bespoke harnesses, not all plain `node:assert`); quarantine any that don't and note them.

```json
"test": "node test/run-all.js",
"test:scenarios": "node test/runner.js",
"test:unit": "node test/run-unit.js",
"benchmark": "node headless.js --track monza --aiCount 1 --maxLaps 3 --benchmarkMode true",
"baseline:capture": "node test/baseline.js --capture",
"baseline:check": "node test/baseline.js --check",
"check": "npm test && npm run baseline:check"
```
**Per-phase green bar = `npm test && baseline:check`.** `check:file-sizes` stays a **separate, warn-only** signal until the final phase (it exits 1 today — 10 files over 1500 — so it cannot be in the blocking gate during the work). Add it back to `check` only in Phase 4 once files comply.

### 4.2 Golden baselines (deterministic gate — corrected)
- **Seeding:** `--seed` installs the **global mulberry32 override** (the `test/deterministic-sim.js:36-41` mechanism) **before** `init()`/`createCars()` — a per-site seed is insufficient because `headless.js:587` (fuel jitter) and `ai/drivers.js:117,140` fire during construction. The gate **enforces** seed presence (rejects unseeded runs).
- **Fix the non-RNG nondeterminism:** `ai/controller.js:1021,1026` use `context.raceTime || performance.now()`, and headless's AI `update()` (`headless.js:1149`) doesn't pass `raceTime` → wall-clock leaks into launch timing. Pass `raceTime` (or mock `performance.now`) so race starts are reproducible.
- **Pin everything else:** `--drivers` (explicit branch at `headless.js:558-572` skips `getRandomDriverPool`), fuel load (or accept seeded jitter), `weather clear`, `damageMode none`.
- **Digest** from `getResults()` (`headless.js:1626-1719`, confirmed digestible): per-driver `laps`, `bestLap` (round 1e-3), `totalDistance`, `maxSpeed`, `wallHits`, `rescues`, `carCollisions`, final `position`, event counts by type. Floats rounded to absorb noise.
- **Environment-scoped:** transcendental FP is not cross-platform bit-stable — the digest is valid for a **fixed Node/V8 version + machine**; capture and check on the same environment. State the pinned Node version in `test/baselines/README`.
- **Matrix:** `{monza, miami, spa, monaco}` × `{aiCount 1, 5}` × `maxLaps 3`. (Miami = sensitive; Spa = elevation pin-blend coverage for Phase 2; Monaco = wall proximity for Phase 3 env.) Goldens committed; `baseline:capture` regenerates intentionally.

### 4.3 Verification protocol (every later step)
1. `baseline:check` green before. 2. Make change. 3. `npm test && baseline:check` green after. 4. Render-affecting changes: manual browser spot-check (Miami, Spa, pit tracks) + compare free invariant log lines.

**Also in Phase 0 (cheap, de-risks later phases):** delete the dead `_showCompoundSelector` copy in `game/collisions.js` (confirm the surviving session-controls behavior is what we want) so the later composition split can't resurrect it.

**Exit:** gate green; baselines committed (with Node version); protocol + `_showCompoundSelector` fix done.

---

## 5. Phase 1 — Unify the Forked Sim-Core (the one accepted behavior change)

> **AS-BUILT — Phase 1a (2026-06-25):** Divergence ledger built (8 differences found, see
> commit history / agent analysis). Applied the two physically-correct, baseline-covered
> call-level fixes to headless, **reviewed & signed off** by the owner:
> - **#1 slope direction:** `getElevationAt` now returns `tangentX/tangentZ`; the substep
>   loop passes the elevation *object* so slope force follows the track tangent, not the
>   car heading (`physics.js` tangent branch). Affects elevation tracks (Spa).
> - **#2 CCD sweep:** substep loop passes `skipCCDStore: i>0` so the swept barrier check
>   covers the whole frame, not the final 1/N. Affects high-speed walls.
>
> Baseline deltas (re-captured as new truth): `monza-3` racing **improved** (car-car
> collisions 10→3, best laps ~5–10s faster — cleaner racing once cars stop tunnelling);
> `monaco-1` wall hits 5→8 (CCD correctly catching previously-tunnelled contacts);
> `spa-1` noisier (already-crashing single AI). `monza-1`/`miami-1`/`miami-3` unchanged.
>
> **Deferred (not call-level; bigger or unverifiable now):**
> - **#4 barrier-damage model** (browser's detailed `damageOverride` + 90/140ms rate-limiter):
>   correct, but the baseline runs `damageMode:'none'` so it's currently **unverifiable** —
>   add a damage-on baseline config FIRST, then apply (Phase 1a-cont).
> - **#3 pit-wall / outer-pit colliders:** never built in headless (`modifyBarriers`/
>   `createMeshes` not called) — requires building the collider data, then it's collidable.
> - **#9 elevation MODEL** differs (headless closest-segment vs browser pin-blend) — large;
>   out of Phase 1 scope.
> - **#7 AI think-skip (every-3rd vs every-frame) & #8 substep LOD (1/2/3 vs fixed-3):**
>   intentional browser perf-LOD vs headless full-fidelity — keep as explicit *config* in the
>   shared step-car (1b), not "drift". Matching them would lower the tuning tool's fidelity.
>
> **Next:** 1a-cont (#4 with damage-on config), then 1b (extract `sim-core/collisions.js` +
> `sim-core/step-car.js` as a pure, gate-green refactor — both forks now aligned).


Highest-value fix; the *only* phase that may move a baseline.

### 5.1 Decide and freeze the canonical behavior
The forks disagree (§2.2.1), so unification *is* a behavior choice. **Decision required (O2):** which fork is canonical?
- **Browser** is what players experience (ship-truth).
- **Headless** is what the AI was tuned against (tuning-truth).
Recommendation: enumerate each divergence (gradient arg, `skipCCDStore`, pit-wall sides, damage speed), pick the *physically correct* option per item (not "whichever file"), document the rationale, and re-capture the affected baseline as a reviewed change. Per project memory, the load-transfer sign is already settled — apply the same "physically-correct wins" rule here.

### 5.2 Extract canonical collisions, then step, then loop
- `sim-core/collisions.js`: one `checkBarrierCollisionForCar(car, ctx)` / `checkCarCollisions(cars, ctx)` over an explicit context (colliders, surveyed sides incl. pit wall, `CAR_COLLISION`, `BARRIER_PROPERTIES`, metric/event callbacks). No `this`/`window`.
- `sim-core/step-car.js` (`ai.update → N× physics.update → barrier check`), then `race-loop.js` / `lap-timing.js` / `positions.js`. `game.js` and `headless.js` become adapters.
- Order: collisions → step-car → lap/positions → full loop, **re-capturing the baseline once at the unifying commit** and baseline-checking each subsequent step against the new golden.

**Exit:** one collision + one step impl; divergences documented & signed off; new baseline committed.

> **AS-BUILT — Phase 1b COMPLETE (2026-06-25).** `sim-core/` created (Three.js/DOM-free):
> `collisions.js` (canonical barrier + car-car, ctx-callback design) and `step-car.js`
> (`advanceCarPhysics` — the per-car N-substep `physics.update` loop with the canonical
> arg contract baked in). `headless.js` and `game.js` are now thin adapters calling all
> three. Commits: `a38b75c`+`f6b741d` (barrier), `64a61c0` (car-car), `492d2e7` (step-car).
> Verified bit-identical on all gate configs (incl. `monza-3` multi-car); browser
> build-verified only (not gate-covered — wants a live spot-check before release). Callers
> retain AI think cadence, LOD substep count (#7/#8 = intentional config), setOvertake/Boost,
> surface/elevation lookup, main-loop orchestration, and the (separate) player loop.
> **Follow-up:** the quarantined order-dependent damage determinism bug — the instance-
> isolation litmus for server-authoritative online play; recommended next task.

---

## 6. Phase 2 — De-duplicate Load-Bearing Math (behavior-preserving)

Each: extract one canonical function to a leaf module, point both call sites at it, baseline-check.
- **Pit-widening** → `track/pit-widening.js`. Both copies are **live** (`createTrackMesh` *and* `buildTrackLayout`→precompute). Diff `track/mesh.js:837-851` vs `track/barriers.js:1110-1123`; if they differ numerically, unifying changes precomputed racing lines — so diff, decide which is correct, and re-run precompute + baseline if it changes. (Render + precompute spot-check: monza, jeddah.)
- **Centerline normals/tangents** → `track/polyline-utils.js`; replace ~10 inline loops one at a time.
- **Elevation pin-blend** → one shared `pinBlendedElevation(...)` for the 3 sites; centralize magic numbers. (Spa spot-check — z-fighting risk.)
- **Tire texture/material**, **default-grandstand placement** → shared `environment/` helpers.

**Exit:** no duplicated geometry/elevation math; goldens + spot-checks unchanged.

> **AS-BUILT — Phase 2 IN PROGRESS (2026-06-25).** Done & gate-verified:
> - **Pit-widening** → `track/pit-widening.js` (`applyPitWidening`); was duplicated verbatim
>   in `createTrackMesh` (browser) + `_buildTrackEdges` (headless). Commit `3853351`.
> - **Centerline edge/normal loop** → `track/polyline-utils.js` (`computeCenterlineEdges`);
>   same two files. Commit `cb51774`.
> Both behavior-preserving by construction (verified-identical copies), full gate green,
> browser builds, racing lines unaffected (logic unchanged).
> Also done (dead-code de-dup, gate-verified): removed `circuit-loader.js`'s dead duplicate
> texture helpers (commit `e7dc009`, −76 lines + 8 phantom RNG draws) and `mesh.js`'s dead
> legacy v1 kerb generators (commit `a4dc294`, −320 lines). FAIL files shrank: circuit-loader
> 2018→1942, mesh.js 2087→1560.
> Remaining (lower-confidence / render-only, deferred): elevation pin-blend (track.js —
> browser-only, not gate-covered), tire-texture + default-grandstand placement (render),
> and the deeper netcode fix (52 texture/noise `Math.random` sites in barriers.js/runoff.js
> draw from the sim RNG; the Phase-1 reseed already neutralizes it — full isolation is a
> large render refactor, low marginal value, left for later).

---

## 7. Phase 3 — Composition Rewrite (tiered; §3.2)

Per subsystem: (a) move Tier-A pure exports to leaf modules (drop upward `this`-deps); (b) extract pure helpers / one-time builders out of the stateful roots; (c) apply the Tier-B decision (O1) to `AIDriver`/`CircuitLoader`. Baseline-check after every extraction.

1. **track first — split parse/geometry/collision (Three-free) from mesh/texture (Three)** per §3.3, so sim-core's dependency stops pulling Three. Then decompose mesh/rubber/start-lights/edge-lines; keep `buildTrackLayout` (live). Delete legacy v1 kerbs here.
2. **physics** — `RaceCar` core + extracted `forces`/`tires`/`aero`/`engine`/`impact-recovery` (whole bodies; never reorder `update()`/`calculateForces`); move `AI_WET_CONTROL` out of `physics/constants.js`. Lowest risk.
3. **environment** — `shared-placement` leaf first (removes cross-cutting `this`-helpers); feature builders next; keep orchestrator call **order** byte-identical (RNG-draw order is layout-determining).
4. **ai** — Tier-A: confirm `avoidance`/`recovery`/`technique` deps are explicit. Extract `wet-control`, `controller-config`, `controller-geometry`, `_buildDebug`. Keep `update()`'s ~25-step non-commuting `targetSpeed` chain intact; preserve `Math.random()` count/order (mistake determinism). Apply O1 decision to the per-frame core.
5. **game + hud + main/menu** — `Game` owns `loop`/`scene-setup`/`camera`/`input-bindings`/`ai-setup`/collision-adapter; `HUDManager` reads an immutable per-frame snapshot and stops writing game state; split `main.js` into `menu/*`; remove `window`-coupling.

**Exit:** Tier-A `this`-mixins gone; dependency graph one-directional (lint passes); stateful-root decision applied; goldens unchanged.

> **AS-BUILT — Phase 3 PHYSICS DONE (2026-06-25).** physics.js 1686→822 (under WARN) via
> honest-mixin extraction (verbatim method moves re-installed on RaceCar.prototype through
> Object.assign): `physics/forces.js` (cd26f2f), then `tires.js` + `impact-recovery.js` +
> `aero-ers.js` + `vehicle-systems.js` (01a71f6). Core retains constructor/update/reset/
> kinematics/aero-force-getters/_smoothstep/damage-perf/setters. All gate-verified (full
> 8/8) + browser builds; behavior-preserving by construction.
> **AI DONE** (9561710): controller.js 1768→1389 (under FAIL) — controller-config + wet-control
> + controller-geometry extracted (honest-mixin); per-frame update() core untouched; full gate
> green incl. multi-car racecraft + deterministic mistakes.
> **TRACK DONE** (1e805d0): circuit-loader.js 1942→1369 (under FAIL) — circuit-analysis +
> circuit-geometry extracted as CircuitLoader prototype mixins; full gate green.
>
> **All three core sim god-objects now off the FAIL list, all gate-verified.** Remaining FAIL
> files are the BROWSER WALL (environment-renderer 2637, hud 2469, game 1669, main 1554 —
> not gate-covered) + styles/main.css (1832, CSS) + headless.js (1561, gate-coverable test
> harness, splittable) + track/mesh.js (1561, mostly browser render path). Optional further
> gate-coverable trims: headless.js split, circuit-loader convert→geojson-convert (→under WARN).
> The browser wall needs a browser smoke-test harness or manual spot-checks before refactor.

---

## 8. Phase 4 — Dead Code, Naming, Decoupling, Hygiene
- Remove confirmed dead code (legacy v1 kerbs, `test-track.js`, `index.html.backup`, commented recovery FSM after confirming unreachable). **Keep `buildTrackLayout`/`_buildTrackEdges`.**
- Rename `game/camera-controls.js` → `game/scene-setup.js` + a real `camera-controls.js`.
- Remove `window`-coupling (explicit `menu`↔`Game` interface; drop `window.CAR_COLLISION`).
- Relocate docs → `docs/` (update CLAUDE.md refs same commit); benchmark HTMLs → `benchmarks/`; vendored libs → `vendor/` (verify import map / vite inputs — behavior-affecting, browser-verified own task); `.gitignore` for `sim-results/`, `*-trace.json`, `scripts/_*.json`.
- Add `scripts/check-imports.js` (import-direction lint) and **re-add `check:file-sizes`** to `npm run check`.

**Exit:** navigable tree; `npm run check` enforces tests + baselines + import-direction + file-sizes.

> **AS-BUILT — Phase 3 browser-wall + Phase 4 (2026-06-26).**
> Phase 3 completed across all gate-coverable + browser-wall subsystems (honest-mixin,
> verbatim moves): hud.js 2468→1253 (hud/timing,damage,pit-debug,minimap), environment-
> renderer.js 2637→1134 (environment/shared-placement,vegetation,trackside-extras), game.js
> 1669→613 (game/loop.js), main.js 1554→1434 (menu/data,format — deeper menu decomposition
> deferred, needs shared-state module + browser runtime verification), headless.js 1560→928
> (headless/track-queries,cars-setup,lap-timing,telemetry,results), circuit-loader.js
> 1942→603 (track/geojson-convert), track/mesh.js 1561→1037 (track/rubber.js).
> **Every .js file is now under the 1500 FAIL limit** — only styles/main.css (CSS) remains.
> A browser gate (`npm run test:browser`, test/browser-smoke.js) was built to verify the
> browser-only files (Playwright unavailable — no registry): it loads each module, runs the
> Object.assign installs, and asserts critical mixed-in methods on Game/EnvironmentRenderer/
> HUDManager/CircuitLoader prototypes. Render output is NOT auto-verified → manual visual
> spot-check before release.
> Phase 4 done: removed dead code (_showCompoundSelector shadow, test-track.js,
> index.html.backup); added scripts/check-imports.js (sim-core render/DOM-free + physics
> Three-free) wired into the gates; relocated 13 docs → docs/; renamed game/camera-controls.js
> → game/scene-setup.js + a real camera-controls.js (159 lines).
> **DEFERRED:** window.__racingOSActiveGame / returnToTrackSelector menu↔game decoupling (a
> functional refactor, browser-only/build-verified-only — the dangerous window.CAR_COLLISION
> constant-coupling was already removed by the Phase-1 sim-core work); deeper menu/* split;
> the elevation-pin-blend + full texture-RNG isolation (render-only); file-size gate can't
> require 0 FAIL while styles/main.css remains.

---

## 9. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| `this`-identity flip silently retargets writes (Tier B) | Tier the rewrite (§3.2); for stateful roots use the O1-chosen approach explicitly; goldens catch drift. |
| Float/order drift from reordering | Move whole bodies; never reorder integrator/accumulator statements. |
| RNG-order changes alter layouts/mistakes | Preserve `Math.random()` count & order; preserve builder call order; global-override seeding. |
| Phase 1 moves both baselines uncontrolled | Pick canonical per-divergence on physical correctness; re-capture once; sign off (§5.1). |
| sim-core still pulls Three | Split parse/mesh first (§3.3, §7.1); lint blocks new Three imports into sim-core. |
| Deleting "dead" code that's live | Verified caller list (§2.2.6); `buildTrackLayout` kept. |
| Baseline nondeterminism | Global PRNG override + `raceTime` fix + pinned drivers/weather/damage + pinned Node/machine (env-scoped digest). |
| Vendored-three vs npm-three identity | Own browser-verified task, not a mechanical move. |
| `*.test.js` not all green / bespoke harnesses | Verify pass before gating; quarantine failures (S1). |

---

## 10. Sequencing Summary

```
Phase 0  Gate (npm test, global-seeded goldens incl. Spa/Monaco, raceTime fix, kill dead _showCompoundSelector)
Phase 1  Unify sim-core — ONE accepted, reviewed behavior change (re-capture baseline once)
Phase 2  De-dup load-bearing math (behavior-preserving)
Phase 3  Composition rewrite, tiered (track parse/mesh split → physics → env → ai → game/hud/menu)
Phase 4  Dead code, naming, window-decoupling, hygiene, import-lint, re-arm file-size gate
```

Per-phase green bar: `npm test && baseline:check`. File-size compliance is a side effect, gated only at the end. Each phase is independently shippable and leaves the repo green under that bar.

---

## 11. Decisions (resolved 2026-06-25)

- **O1 (Tier-B depth) — DECIDED: honest-mixin + extract pure helpers.** For `AIDriver`/`CircuitLoader`, keep the prototype-mixin for the irreducibly-stateful per-frame core; aggressively extract all pure helpers and one-time builders to leaf modules. Zero behavior risk, no re-tuning. Tier-A pure exports across all subsystems still decouple fully (§3.2). The "full composition rewrite" target therefore means: composition roots own real collaborators wherever state allows it cleanly; the few stateful per-frame cores keep an *honest* mixin (one-directional deps, explicit contracts) rather than a cosmetic context-object rename.
- **O2 (Phase 1 canonical) — DECIDED: physically-correct per divergence.** Enumerate each drift (gradient arg type, `skipCCDStore`, pit-wall collider sides, barrier-damage speed), choose the physically-correct option per item with documented rationale, then re-capture the affected baseline once as a reviewed change (§5.1). Same principle as the settled load-transfer-sign fix in project history.
- **O3 — ADOPTED:** `sim-core` is a guiding-constraint target: Three.js-free, long-term standalone-capable. The parse/mesh split (§3.3) is the concrete first step toward it; the import-lint (§8) blocks regressions.
