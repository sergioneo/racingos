# RacingOS

Browser-based racing simulator (Global Formula Championship) with Three.js graphics and full physics. AI drivers race against the player on 24 circuits.

## Quick Start

```bash
npm run dev          # Start Vite dev server (browser mode)
node headless.js     # Run headless simulation (no graphics)
```

## Source Control

This repository uses **git** for version control.

```bash
# Check status
git status

# View recent commits
git log --oneline -10

# Create a commit
git add <files>
git commit -m "Your commit message"

# View diff
git diff
git diff --staged
```

## Project Structure

| File | Lines | Role |
|------|-------|------|
| `ai/` | - | AI system: racing-line generation, driver registry, AIDriver controller, avoidance/recovery helpers |
| `racing-line-optimizer.js` | 355 | Iterative racing line optimization (coordinate descent) |
| `physics.js`, `physics/` | - | RaceCar physics plus constants, tire compounds, damage profiles, and Vec3 |
| `game.js`, `game/` | - | Main game orchestration plus AI setup, collisions, racing-line visualization, and team textures |
| `headless.js` | 1127 | Headless simulator for testing AI without graphics |
| `circuit-loader.js`, `track/` | - | GeoJSON circuit parsing plus barriers, runoff, kerbs, start lights, and track mesh |
| `environment-renderer.js`, `environment/` | - | Environment orchestration plus gantries, roadways, buildings, grandstands, and pit buildings |
| `pit-lane.js`, `pit/` | - | Pit lane model/rendering plus pit marker helpers |
| `track.js` | 428 | Track surface detection, elevation queries |
| `precompute-racing-lines.js` | 168 | Pre-compute optimized racing lines for all 24 circuits |
| `hud.js` | - | HUD overlay (timing, position, tire wear, etc.) |
| `input.js` | - | Keyboard/gamepad input handling |
| `camera.js` | - | Chase/onboard/TV camera system |

## AI Architecture

The AI has two independent pillars connected by a clean interface:

### Pillar 1: Racing Line (`ai/racing-line.js` + `racing-line-optimizer.js`)

Computes the optimal path and speed profile around a circuit. This is the "where and how fast" layer.

- `createRacingLine(points, curvatures, barriers, options)` — main entry point
- Pipeline: centerline → curvature analysis → heuristic offsets (outside-inside-outside) → iterative optimization → speed profile (3-pass: cornering limit, backward braking, forward acceleration) → resample to 5m spacing → barrier push
- Output: `{ waypoints, segmentLengths, cumulativeDistances, totalLength, targetSpeeds, curvatures, signedCurvatures, waypointMeta }`
- Pre-computed lines stored in `circuits/{trackId}-optimized.json`

### Pillar 2: Racecraft/Intelligence (`ai/controller.js`, `ai/avoidance.js`, `ai/recovery.js`)

Decides what to do about other cars and race conditions. This is the "decision-making" layer.

- Overtaking state machine: `following` → `committing` → `alongside` → `completing`
- Defensive positioning and blue flag handling
- Mistake system (lockups, oversteer, wide exits, late braking, snaps)
- Speed target adjustments for corners, barriers, traffic, tire wear, damage
- ERS deployment and active aero mode switching
- 24 drivers with tier-based personality parameters

### How They Connect

Racecraft **never mutates** the racing line data. It modifies behavior through:
1. `this.lateralOffset` — shifts the steering target point perpendicular to the racing line (±5m)
2. Speed multipliers — scales `targetSpeed` up/down based on conditions

This means the two pillars can be improved independently.

## Iterating on AI Changes

### Use headless mode for fast iteration

Headless mode is the primary tool for AI development. It runs the full physics + AI simulation without graphics, typically 10-30x faster than real-time.

```bash
# Quick single-car benchmark on Monza (fastest feedback loop)
node headless.js --track monza --aiCount 1 --maxLaps 3 --benchmarkMode true

# Multi-car race to test racecraft (overtaking, defending, collisions)
node headless.js --track monza --aiCount 10 --maxLaps 5

# Full grid race
node headless.js --track monza --aiCount 20 --maxLaps 5

# Save results to file for comparison
node headless.js --track monza --aiCount 5 --maxLaps 3 --output results.json

# Test on specific tracks (elevation-heavy tracks for gradient changes)
node headless.js --track spa --aiCount 5 --maxLaps 3
node headless.js --track saopaulo --aiCount 5 --maxLaps 3
node headless.js --track austin --aiCount 5 --maxLaps 3
```

**What to look at in headless output:**
- **Best lap times** — Did the change improve pace? Compare across drivers/tiers.
- **Wall hits** — More wall hits = racing line pushed too close or AI too aggressive.
- **Rescues** — Stuck cars needing teleport = recovery/steering issues.
- **Car collisions** — For racecraft changes, some are expected; excessive = side awareness issue.
- **Max speeds** — Sanity check that speeds are in realistic range (300-350 km/h on straights).

### Regenerating precomputed racing lines

After modifying racing line generation or the optimizer, regenerate the precomputed JSONs:

```bash
# Single track (fast, for iterating)
node precompute-racing-lines.js monza

# All 24 tracks (takes 10-20 minutes)
node precompute-racing-lines.js
```

The precompute script loads the track, runs `createRacingLine()` with optimization enabled, evaluates the result, and writes to `circuits/{trackId}-optimized.json`.

### Reference hints & pace optimization

For tuning `ai/reference-hints/{trackId}.json` and running the automated
pace optimizer, see `docs/RACING_LINE_OPTIMIZATION.md`. Key gotcha: after applying
best hints, run `node precompute-racing-lines.js {track}` **2–3 times** — the
racing line optimizer warm-starts from the existing file and needs a few passes
to fully converge.

### Browser testing

For visual validation after headless iteration confirms the numbers look right:

```bash
npm run dev
```

Then observe AI behavior in-game: corner entry/exit lines, overtaking maneuvers, defensive moves, spacing in traffic.

### Workflow for AI changes

1. Make the code change
2. Run headless benchmark (1-3 laps, single car) — check lap times, wall hits, rescues
3. If racing line change: regenerate precomputed line for one test track, re-run headless
4. Run headless multi-car race — check overtakes, collisions, position changes
5. If numbers look good: visual spot-check in browser
6. If racing line change: regenerate all 24 circuits before committing

## Pit Lane Authoring

For pit-lane layout, garage frontage, fast/slow lane markings, and pit-wall/barrier rules, read `docs/PITLANE_AUTHORING.md` before editing circuit GeoJSON, `pit-lane.js`, `circuit-loader.js`, or per-track environment files.

For converting real-world GPS landmarks into simulator-local coordinates, projecting landmarks onto pit-lane distance fields, and verifying live surface/rendering mismatches, read `docs/SIM_COORDINATE_VERIFICATION.md`.

## Available Circuits

24 tracks: austin, bahrain, baku, barcelona, budapest, imola, jeddah, lusail, melbourne, mexico, miami, monaco, montreal, monza, saopaulo, shanghai, silverstone, singapore, spa, spielberg, suzuka, vegas, yasmarina, zandvoort

Good test tracks for specific scenarios:
- **Monza** — Long straights (overtaking), chicanes (braking), low downforce
- **Spa** — Elevation changes (Eau Rouge uphill, Blanchimont), fast sweepers
- **Monaco** — Tight barriers, no overtaking, wall proximity
- **Silverstone** — High-speed corners, flow sections
- **Suzuka** — Figure-8, mixed corner types, elevation
- **Sao Paulo (Interlagos)** — Short lap, elevation, heavy braking into T1
