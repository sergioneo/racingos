# Behavior-Preservation Baselines (Golden Gate)

These JSON files are **golden digests** of fully-seeded deterministic headless races.
They are the safety net for the re-architecture (see
`docs/plans/2026-06-25-rearchitecture-design.md`): any structural change that
preserves behavior leaves every digest bit-identical; any drift fails the gate.

**Miami is the PRIMARY baseline** — the most authored & accurate circuit. It leads the
full matrix and the per-step fast gate, and has the most coverage: `miami-1` (pace),
`miami-3` (racecraft), `miami-3-dmg` (clean-under-damage guard). Secondary tracks each
pin one stressor: monza (high-speed/CCD), spa (elevation/slope), monaco + `monaco-1-dmg`
(walls + the barrier-damage model). Note: Miami's AI races clean, so its damage config
guards against *phantom* damage rather than exercising the damage model (monaco does that).

## What's pinned

Each config (`<track>-<aiCount>.json`) runs through `DeterministicSimulator`:
- global **mulberry32** PRNG over `Math.random` (installed before init) — seed `0xF1A11`
- headless's mocked `performance.now` (`global.__headlessNowMs`) — deterministic clock
- **pinned drivers** (skips `getRandomDriverPool`) and **pinned fuel** (`fuelLoad:60`) so no construction-time RNG can reshuffle the grid
- `weather: clear`, `damageMode: none`, `difficulty: hard`
- the shipped precomputed racing line (`circuits/<track>-optimized.json`)

The digest reduces `getResults()` to: per-driver position, laps, bestLap (1e-3),
maxSpeed (1e-2), totalDistance (1e-1), wallHits, rescues, carCollisions, dnf; plus
top-level frame count, duration, and event counts by type.

## ⚠️ Environment-scoped

Floating-point transcendentals are **not** bit-stable across Node/V8 versions or
CPU architectures. These goldens were captured on:

- **Node `v25.9.0`** (`process.version` is stored in each file and checked on `--check`)

If you change Node version or machine, the digests will drift for FP reasons alone.
Re-capture on the new environment (`npm run baseline:capture`) and commit — but only
after confirming via a known-good build that no *real* behavior changed.

## Determinism bug — FIXED (sim RNG decoupled from setup)

Earlier the damage configs were order-dependent: a config's outcome depended on which
configs ran before it in the same process. Root cause: the canvas-texture generators in
`circuit-loader.js` draw from the **global `Math.random`** during track setup, and a
texture cache makes the *number* of draws depend on which tracks loaded earlier — so the
simulation's RNG stream started at an order-dependent position. (The `performance.now`
clock leak, fixed separately in the HeadlessSimulator constructor, was a red herring.)

**Fix:** `DeterministicSimulator.run()` reseeds `Math.random` at the simulation boundary
(after `init()`, before the loop), making the sim a pure function of `(seed, config)` —
order-independent. Verified: `--only <id>` now matches the full-matrix value.

**Deeper follow-up (netcode-relevant):** render/setup code should not draw from the
simulation RNG at all. That isolation is the litmus test for a server-authoritative
online architecture (many matches per process, no cross-match state). Tracked as a
sim-core hardening task.

## Commands

```bash
npm run baseline:check          # full matrix (phase-boundary gate)
npm run baseline:check:fast     # 2-track / 1-lap subset (~35s, per-step gate)
npm run baseline:capture        # (re)write goldens — intentional, reviewed
npm run gate                    # per-step bar: unit tests + fast baseline
npm run gate:full               # phase bar: unit + scenarios + full baseline
```

## Verification protocol (every refactor step)

1. `npm run gate` green **before** the change.
2. Make the change (move whole bodies; never reorder integrator/accumulator
   statements; preserve `Math.random()` call count & order).
3. `npm run gate` green **after**. Run `npm run gate:full` at phase boundaries.
4. For render-affecting changes (environment/track mesh), also browser spot-check
   Miami + Spa + a pit track and compare the free invariant log lines.

The **one** allowed digest move is Phase 1 (sim-core unification), which reconciles
the already-drifted headless/browser forks — re-captured once, as a reviewed change.
