# Racing Ghosts — developer note

Ghosts are recorded lap trajectories replayed as a translucent, non-collidable
reference car. You can race your personal best, see a live delta, and keep a few
useful laps locally. Ghosts are **visual/reference only** — they never touch
physics, AI, collisions, lap timing, or race results.

Feature flag: `ghosts/config.js` → `GHOST_FEATURES.ghosts` (default **on**).
Per-load override with `?ghosts=0` / `?ghosts=1` in the URL. When off, the
`GhostManager` is never constructed and every integration hook (all written with
optional chaining) is a no-op.

## Module map (`ghosts/`)

All ghost modules are THREE-free and unit-tested except the two browser-glue files.

| File | Role | Pure? |
|------|------|-------|
| `ghost-types.js` | JSDoc typedefs, id/bucket-key helpers, constants | ✅ |
| `ghost-sim-version.js` | `SIM_VERSIONS` registry, `getCurrentGhostCompatibility`, `computeAssistsHash`, `resolveTrackVersion` | ✅ |
| `ghost-compatibility.js` | `isGhostCompatible`, `explainGhostCompatibilityMismatch` | ✅ |
| `ghost-math.js` | `lerp`/`lerpAngle`/`lerpVec3`/`slerpQuat`/`quatFromEulerXYZ` | ✅ |
| `ghost-recorder.js` | fixed-rate sampling, lap lifecycle, validity → `StoredGhost` | ✅ |
| `ghost-playback.js` | time-indexed interpolation + distance→time for delta | ✅ |
| `ghost-retention.js` | pure role/deletion policy (`planRetention`) | ✅ |
| `ghost-storage.js` | IndexedDB wrapper + in-memory fallback | ✅ (logic) |
| `ghost-visual.js` | THREE ghost-car clone + transform | THREE |
| `ghost-manager.js` | orchestrator wired into the Game | THREE |
| `config.js` | feature flag | ✅ |

Tests: `test/ghost-*.test.js` (run by `npm test`). `test/ghost-manager.test.js`
is a deterministic end-to-end hook that drives record → persist → playback →
delta in pure Node (storage auto-falls back to in-memory; THREE builds headless).

## How ghosts are recorded

The `GhostManager` mirrors the existing player-lap-trace lifecycle so it inherits
correctness across the authored / qualifying / waypoint-fallback lap paths:

- **Lap start** — `game/telemetry.js startPlayerLapTrace` calls
  `ghostManager.onLapStarted()`, which starts a fresh recording with the current
  compatibility snapshot.
- **Per frame** — `game/loop.js` (after the player physics substeps, beside
  `recordPlayerLapTraceFrame`) calls `ghostManager.recordFrame()`. It reads the
  **authoritative car state** (`this.car`) read-only and samples at a fixed
  **20 Hz of lap time** (`tMs = now - game.lapStartTime`, which is pause-corrected
  by the game's `applyPauseDelta`). A large dt jump adds a single sample, never a
  flood.
- **Lap complete** — `completePlayerLapTrace` calls
  `ghostManager.onLapCompleted({lapTimeMs, sectorTimesMs})`, which classifies the
  lap (clean unless all four wheels left the track, DNF, or wreck), finalises a
  `StoredGhost`, and persists it.
- **Reset** — `game.js onReset` calls `onSessionReset()`, abandoning the
  in-progress recording so a reset lap is never stored.

Each frame stores `{tMs, position:[x,y,z], quaternion, yaw, speedKph, throttle,
brake, steer, gear, rpm, ersDeploy, ersBatteryPct, aeroMode, distanceAlongLapM,
normalizedLapProgress}`. `y` is the ground-accurate render height (the car only
stores ride height), and the quaternion bakes yaw + terrain pitch so the ghost
inclines on hills exactly like the live car.

Playback is **time-indexed**: at the player's current lap-elapsed time the ghost
is placed where it was at that same time, so when the player is further along the
track the player is ahead. Position lerps, orientation slerps, telemetry lerps;
gear/ERS/aero hold the previous frame. The visual is a clone of
`carVisualTemplate` with per-mesh **cloned** translucent materials (never mutating
the player's shared materials), `userData.dynamic = true` (to survive
`freezeStaticMatrices`), shadows off, and interior culled. It is added to the
scene only — never to `aiCars` / collision lists / AI awareness.

## Storage policy (per compatibility bucket)

Bucket key: `trackId|layoutId|carId|rulesetVersion|weatherPreset` (deliberately
broad so version-incompatible ghosts still list; full compatibility is checked at
load). Frames are stored once by `ghostId`; roles are tags on an index entry, so a
PB that is also the latest clean lap is **not** duplicated.

Default retention (`ghost-retention.js DEFAULT_RETENTION_POLICY`):

```
keepPersonalBest: true     // fastest clean lap
keepLatestClean: true      // most recent clean lap
keepLatestInvalid: true    // most recent invalid/debug lap
keepCleanHistoryCount: 10  // last N clean laps
keepInvalidHistoryCount: 1
```

- Clean lap → updates `latest_clean` + clean history; becomes `personal_best` only
  if faster than the existing PB.
- Invalid lap → updates `latest_invalid` only; never PB, never clean history.
- Ghosts that lose all roles are deleted.

IndexedDB: database `racingos_ghosts`, stores `ghosts` (by id), `ghostIndex` (by
bucket key), `settings`. If IndexedDB is unavailable (private browsing, errors),
storage transparently falls back to in-memory for the session — ghosts still work,
just don't survive a reload (the HUD shows `mem-only`).

## Compatibility rules

A ghost is a fair/correct reference only when **every** field matches the current
session: track id + version, layout, car id + version, physics / tyre / surface /
ruleset versions, weather preset, and the assists hash (TC, ABS, damage mode, tyre
compound). Incompatible ghosts are still listed and clearable but are **never
auto-loaded** as the active reference; the HUD shows why (e.g. "Physics changed").

Versions live in `ghosts/ghost-sim-version.js` (`SIM_VERSIONS`). **Bump the
relevant string whenever you change that subsystem in a way that alters lap times
or trajectories** (e.g. physics re-tune → bump `physicsVersion`); old ghosts then
become incompatible automatically. Track version prefers
`circuit.properties.version`, else a cheap `len:<rounded length>` proxy.

## Controls

- **G** — show/hide the ghost car
- **Shift+G** — cycle the active ghost source (personal best → latest clean →
  latest invalid)
- **Pause menu → GHOST CAR: ON/OFF** — fully enable/disable the subsystem. The
  choice persists across sessions (localStorage `racingos_ghost_enabled`) and
  lazily initialises storage/visual the first time it is switched on.

There is no dedicated ghost HUD panel — the existing top-left lap-delta readout
(delta vs your best lap) is the timing reference. Internal status is still
available programmatically via `gameInstance.ghostManager.getDebugStatus()` and
`getDeltaMs()`.

Smoothness: playback interpolates position with a Catmull-Rom spline through the
recorded samples (C1-continuous, no per-sample kink) and slerps orientation.

## Clearing local ghosts

From code/console: `gameInstance.ghostManager.clearCurrentTrack()` clears every
ghost for the current track; `gameInstance.ghostManager.storage.clearAll()` wipes
everything. (A confirm-gated UI button can be added later.)

## Future online/upload path (designed, not built)

The data model is upload-ready and decoupled from any backend:

- `StoredGhost` carries an `encoding` field (`json-v1` now; `packed-v1` reserved
  for future quantisation) and a full `GhostCompatibility` snapshot.
- `GhostManager.onGhostSaved` is an optional hook; a future uploader can listen
  and push only clean PBs / leaderboard candidates / explicit challenge ghosts.
- A server would validate compatibility/version, store metadata in a DB and the
  frame blob in object storage, and never trust client blobs for competitive
  leaderboards (soft trust is fine for friend ghosts).

Nothing in local storage is coupled to a backend, so this can be added without
touching recording/playback.
