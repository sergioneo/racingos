# Ghost Mode: Naming, Delta, and FastF1 Import — Design

**Date:** 2026-07-02
**Branch:** `feat/ghost-naming-delta-import`
**Status:** Design approved (brainstorming), pre-implementation

## Goal

Three improvements to the existing racing-ghost subsystem (`ghosts/`, merged to `main`):

1. **Name the ghost in the leaderboard.** Whatever ghost you're racing must be labeled:
   - `This Session (lap X)` — if it was recorded during the current play session
   - `Your best (DD/MM)` — if it was recorded in a prior session
   - `ANT 2025` — if it's an imported real FastF1 telemetry lap (driver code + season year)
2. **Always show the delta when racing a ghost**, and make it unambiguous which ghost the delta is against.
3. **Upload a FastF1 telemetry file and race it as a ghost.**

## Context / current state

(From codebase exploration — see the module map in `CLAUDE.md` and the ghost package under `ghosts/`.)

- Ghosts are stored in **IndexedDB** (`racingos_ghosts`), role-based (`personal_best`, `latest_clean`, `latest_invalid`, `history`) via `ghost-retention.js`. Roles are all-time and cross-session; **there is no session concept today**.
- Ghost selection is by role, gated by sim-version compatibility (`ghost-compatibility.js` + `ghost-sim-version.js`). `Shift+G` cycles `personal_best → latest_clean → latest_invalid`.
- The ghost delta **is already computed every frame** (`GhostManager._updateDelta` → `getDeltaMs()`) but **displayed nowhere**. The delta the HUD *does* show (`hud/timing.js:_updateDeltaRow`) compares against `bestPlayerLapTrace`, not the ghost, and only in solo_practice/qualifying.
- The leaderboard (`hud.js` `updateLapTimer`, `#hud-positions-list`) names the player `YOU` and AI by `driverCode`. The ghost is **not** in `racePositions` (by design) and has **no HUD presence** beyond the translucent cyan car (`0x35d0ff`).
- **No import path exists.** `source:'imported'` is a reserved enum value; `onGhostSaved` is an unused hook. Ghosts only *export* (download), never import.
- World axis convention: horizontal plane is `(x, z)`, elevation is `y` (Three.js y-up). `track.getElevationAt(x, z)` returns `{ y }`. `track.worldCenterline` (world-space centerline) and centerline cumulative distances already exist.

## FastF1 file format (from `~/2025-main`)

Layout: `~/2025-main/<Event> Grand Prix/<Session>/<DRIVER>/<lap>_tel.json` plus a per-driver `laptimes.json`.

Each `{lap}_tel.json` is `{ "tel": { ...parallel arrays... } }`:

| field | meaning |
|-------|---------|
| `time` | seconds, lap-relative (~50Hz+, ~4600 samples/lap) |
| `speed` | km/h |
| `rpm`, `gear`, `throttle` (0–100), `brake` (0/1), `drs` | driver inputs |
| `distance` | metres along lap (starts ~0 at S/F line) |
| `rel_distance` | 0..1 normalized lap progress |
| `x`, `y` | FastF1 position, **circuit reference frame** (not RacingOS metres) |
| `z` | FastF1 vertical (≈constant on flat tracks; we ignore it — use our own elevation) |
| `acc_x/y/z` | accelerations (unused) |
| `dataKey` | e.g. `2025-Miami Grand Prix-Qualifying-ANT-15` → year, event, session, driver, lap |

`laptimes.json`: parallel arrays `time` (lap time s, `"None"` for out/in laps), `lap`, `compound`, `stint`, `s1/s2/s3`.

## Design

### 1. Data model & provenance

Extend `GhostMetadata` (all additions optional, backward-compatible):

- `driverName` — already in the typedef but unused; populated for imports (`"ANT"`).
- `seasonYear` — e.g. `2025`, from `dataKey`.
- `sessionStartMs` + `sessionLapIndex` — stamped at record time so a ghost knows it was set on "lap X" of a given play session.
- `source` — real use of the reserved `'imported'` value.

`GhostManager` stamps a `sessionStartMs` once at construction (page load) and keeps a per-session lap counter; each recorded lap writes both `sessionStartMs` and the incremented `sessionLapIndex` onto its metadata.

**Naming resolver** — one pure function, the single source of truth reused by the leaderboard row and the delta label:

```
describeGhost(meta, { sessionStartMs }) -> string
  source === 'imported'          -> `${driverName} ${seasonYear}`   // "ANT 2025"
  createdAtMs >= sessionStartMs  -> `This Session (lap ${sessionLapIndex})`
  else                           -> `Your best (${DD/MM of createdAtMs})`
```

### 2. Leaderboard row (request 1)

Render the ghost as a **dedicated labeled cyan row** attached to the timing area — *not* an entry inside the P1–P20 standings (a ghost has no live competitive position and injecting it would fight the position-sort logic and imply it's a rival on track).

```
◇ GHOST · ANT 2025            +0.42
```

- Name from `describeGhost()` → reads "This Session (lap 4)" / "Your best (12/05)" / "ANT 2025".
- Styled cyan to match the ghost car (`0x35d0ff`).
- Visible only when the subsystem is enabled **and** a ghost is loaded for the current track/version.
- If a ghost exists but is version-incompatible (won't auto-load): show a muted "GHOST · unavailable (physics changed)" via `explainGhostCompatibilityMismatch()` — never silently missing.
- Wiring: add `ghostManager.getActiveGhostLabel()` → `{ text, deltaMs, incompatibleReason }`, called from the existing HUD update path. No new per-frame cost beyond a string build (delta already computed).

### 3. Delta display (request 2)

Make the ghost the delta reference whenever one is loaded:

- Ghost enabled + loaded → delta row shows `getDeltaMs()` labeled with the ghost name:
  ```
  Δ vs ANT 2025           +0.42
  Δ vs This Session (4)   -0.15
  ```
- Coloring unchanged: green ahead (`-`), red behind (`+`). 250 ms throttle retained.
- No ghost loaded → falls back to today's behavior (vs `bestPlayerLapTrace`), labeled `Δ vs Best`. Nothing regresses.
- Visibility extended: show the ghost delta in **any mode where a ghost is active** (practice, qualifying, and race if playback is on). Respect that ghost playback is off by default in full multi-car `race` mode — if playback is off, no ghost delta.
- The leaderboard row and the delta row read the **same** `describeGhost()` name and the **same** `getDeltaMs()`, so they can never disagree.

### 4. FastF1 import + coordinate transform (request 3)

**Upload UI:** a "Load ghost from file" `<input type="file" accept=".json">` in the pause menu, next to the GHOST toggle. On select → `FileReader` → `JSON.parse` → import pipeline. Fully client-side; **no live F1 API fetching** (upload only).

**Parse:** read `tel` arrays + `dataKey`. Extract `seasonYear`, event→trackId (GP-name→trackId table for all 24), `driverName`, lap number. Lap time from the `time` array span (or matched from a sibling `laptimes.json` if provided).

**Coordinate transform — auto-fit, no manual per-track calibration.** Both the FastF1 trace and the RacingOS track are the same closed loop, arc-length parameterized, in different frames:

1. Build correspondences: sample RacingOS `worldCenterline` `(x,z)` and the FastF1 trace `(x,y)` at N equal *normalized* arc positions (`rel_distance` ↔ centerline cumulative distance).
2. Search phase offset (where FastF1 `distance=0` lands on our lap) and reflection (handedness); for each candidate solve a closed-form similarity transform (Umeyama: uniform scale, rotation, translation). Pick the lowest-residual fit.
3. Apply the winning transform to every frame: FastF1 `(x,y)` → world `(x,z)`; elevation `y` from `track.getElevationAt()`; `yaw` from frame-to-frame heading; `distanceAlongLapM` from FastF1 `distance` re-anchored to our lap start. **ANT's real lateral line survives as residuals of the global fit** (a 4-DOF similarity can't absorb local lateral deviations).

**Store** as a `StoredGhost` with `source:'imported'`, `driverName`, `seasonYear`. Imports **bypass the sim-version compatibility gate** (they're a reference benchmark, always available on their track — not a fairness-gated PB) but **never claim the `personal_best` role** (retention untouched).

**Frame rate:** FastF1 is ~50Hz+; resample to the ghost's 20 Hz on import to match playback.

### 5. Selection UX, error handling, testing

**Selection:** extend the `Shift+G` cycle to include imported ghost(s) for the current track, so you can toggle between "This Session / Your best / ANT 2025". Pause menu also lists loaded imports with click-to-select. Leaderboard row + delta label always reflect the current selection.

**Error handling (untrusted user input):**
- Non-JSON / missing `tel` / missing required arrays → toast "Not a valid FastF1 telemetry file."
- `dataKey` event not mapped, or file's track ≠ currently loaded track → toast "This lap is for {event}; load that track to race it."
- Transform residual above sanity threshold (bad fit / wrong track) → "Couldn't align this lap to the track."
- Degenerate laps (too few frames, zero distance) → reject.
- All parsing wrapped so a bad file never breaks the game loop.

**Testing** (mirrors existing `test/ghost-*.test.js`, THREE-free pure modules):
- `describeGhost()` — three naming branches + edge cases (missing fields, no seasonYear).
- FastF1 parser — trimmed real ANT Miami fixture from `~/2025-main` → correct fields.
- Umeyama transform — synthetic: apply a known rotate/scale/translate/reflect to our centerline, confirm the solver recovers it and round-trips within tolerance; plus a real Miami ANT lap fits with low residual.
- Delta reference switching — ghost loaded vs not → correct reference + label.
- Retention unaffected — imported ghosts never claim `personal_best`.

## Non-goals (YAGNI)

- No live F1 API fetching from the browser (upload only).
- No cloud sync of ghosts.
- No multiple ghosts racing simultaneously.
- No per-track manual calibration files (the transform is auto-fit).

## Key decisions

- **Ghost path fidelity:** transform FastF1 `x,y` to world (real line) via auto-fit similarity transform, chosen over distance-snap-to-racing-line. No manual calibration because arc-length correspondence makes the fit automatic.
- **Ghost in leaderboard:** dedicated labeled row, not an entry in the P1–P20 standings.
- **Delta:** unify onto the loaded ghost with graceful fallback to best-lap when no ghost.
- **Imports:** bypass sim-version gate (benchmark, always available), never claim `personal_best`.
