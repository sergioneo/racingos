# Racing Line Optimization

This document covers the racing-line optimization flow, headless validation, and
trace promotion. The important distinction is that offline optimization proposes
lines, while headless physics decides whether the AI can actually drive them.

For unattended multi-hour search, use
[LONG_RUNNING_AI_OPTIMIZATION.md](LONG_RUNNING_AI_OPTIMIZATION.md). It defines
the git-anchored experiment loop, fast/strict gates, smoke tests, experiment log,
and commit policy.

## Standard Flow

1. Generate an optimized line:

   ```bash
   node precompute-racing-lines.js miami
   node precompute-racing-lines.js --all
   ```

2. Validate with headless physics:

   ```bash
   node headless.js --track miami --aiCount 1 --maxLaps 2 \
     --benchmarkMode true --debugTelemetry true \
     --output sim-results/miami-trace.json
   ```

3. Inspect visually in `track-view.html`.

The generated racing lines live in `circuits/{trackId}-optimized.json`.

## Offline vs Headless

The offline evaluator is not a full simulator. It estimates lap time by summing
`segmentLength / targetSpeed` along the line. It assumes perfect path following,
perfect orientation at each waypoint, and clean speed transitions.

Headless mode runs the actual AI controller and physics. It includes steering
delay, yaw inertia, throttle and brake control, tire slip, wall avoidance,
deviation-based speed cuts, emergency braking, and recovery behavior.

Because of that, offline score is a proposal filter, not an acceptance test.
Promotion requires headless validation.

## Trace Promotion

`promote-trace-to-line.js` turns a clean headless trace into a candidate racing
line. It is conservative by default and writes a candidate file instead of
overwriting the active optimized line.

Dry-run:

```bash
node promote-trace-to-line.js --track miami \
  --trace sim-results/miami-trace.json \
  --dryRun
```

Generate a candidate:

```bash
node promote-trace-to-line.js --track miami \
  --trace sim-results/miami-trace.json \
  --blend 0.06 \
  --maxMove 0.6 \
  --output circuits/miami-optimized.trace-candidate.json
```

Validate a candidate without swapping files:

```bash
node headless.js --track miami \
  --optimizedLine circuits/miami-optimized.trace-candidate.json \
  --aiCount 1 \
  --maxLaps 2 \
  --benchmarkMode true \
  --output sim-results/miami-candidate-2lap-trace.json
```

Apply only after validation:

```bash
node promote-trace-to-line.js --track miami \
  --trace sim-results/miami-trace.json \
  --blend 0.06 \
  --maxMove 0.6 \
  --apply
```

`--apply` creates a backup named
`circuits/{trackId}-optimized.pre-trace-promote-<timestamp>.json` before writing.

## Promotion Criteria

Promote only when the candidate passes headless, not just offline scoring:

- Faster best lap than current optimized line in headless.
- `0` wall hits.
- `0` rescues.
- Clean over at least 2 laps.
- For race-facing changes, follow with a traffic smoke test.

## Miami Trace-Promotion Data

Baseline after AI speed improvements:

| Line | Headless Best | Wall Hits | Rescues | Notes |
| --- | ---: | ---: | ---: | --- |
| Current `miami-optimized.json` | `116.500s` | `0` | `0` | Standard trace in `sim-results/miami-trace.json` |

Trace-promotion experiments:

| Candidate | Offline Lap | Headless Best | Wall Hits | Rescues | Verdict |
| --- | ---: | ---: | ---: | ---: | --- |
| `blend=0.25`, `maxMove=2.0` | `81.123s` | `118.300s` | `1` | `1` | Reject: offline improved, physics failed |
| `blend=0.10`, `maxMove=1.0` | `81.452s` | `112.617s` | `0` | `0` over 1 lap | Promising, but failed 2-lap validation with 1 rescue |
| `blend=0.06`, `maxMove=0.6` | `81.595s` | `113.083s` | `0` | `0` over 2 laps | Promoted |

The large offline/headless delta is expected. Offline line shortening and higher
speed envelopes do not guarantee controller followability. The rejected
`blend=0.25` candidate was a useful example: the offline score improved, but the
AI could not repeatedly drive the T18 hairpin exit without hitting the wall.

The conservative `blend=0.06` candidate moved `1078/1079` waypoints with an
average move of `0.132m` and a max move of `0.477m`. It preserved stability while
improving the two-lap headless best from `116.500s` to `113.083s`.

Promoted-line validation:

```bash
node headless.js --track miami --aiCount 1 --maxLaps 2 \
  --benchmarkMode true \
  --output sim-results/miami-promoted-2lap-trace.json
```

Result: `113.067s` best lap, `0` wall hits, `0` rescues. The standard viewer
trace was then refreshed with:

```bash
node headless.js --track miami --aiCount 1 --maxLaps 1 \
  --benchmarkMode true --debugTelemetry true \
  --output sim-results/miami-trace.json
```

Result: `113.250s`, `0` wall hits, `0` rescues.

## Reference Hints & Pace Optimizer

Each track can have a hints file at `ai/reference-hints/{trackId}.json` that
guides `createRacingLine()` without touching optimizer code. Four hint types:

| Type | Effect |
|------|--------|
| `speedCaps` | Hard upper limit on target speed in a distance window |
| `speedFloors` | Hard lower limit — prevents over-slowing a committed section |
| `curvatureGuards` | Clamps the curvature used for speed calculation, suppressing GPS noise kinks that would otherwise read as slow corners |
| `geometryHints` | Blends the generated path toward a reference offset profile (e.g. real qualifying geometry) |

`scripts/pace-optimizer.js` runs a coordinate-descent hill-climber over all
tunable hint parameters simultaneously and scores each candidate with headless:

```
score = bestLap + 3 × wallHits + 8 × rescues
```

```bash
# 4-hour run (default) — restores original hints on exit
node scripts/pace-optimizer.js --track miami

# Preview the parameter space without running
node scripts/pace-optimizer.js --track miami --dryRun

# Resume a previous run
node scripts/pace-optimizer.js --resume /tmp/pace-optimizer-miami-checkpoint.json
```

**Applying results — warm-start step is required.** The racing line optimizer
inside `precompute-racing-lines.js` warm-starts from the existing
`circuits/{trackId}-optimized.json`. A single cold-start after copying new hints
may land on a different local optimum than the optimizer found during its run.
Run precompute 2–3 times in a row until the profile lap time stabilises:

```bash
cp /tmp/pace-optimizer-miami-best-hints.json ai/reference-hints/miami.json
node precompute-racing-lines.js miami   # repeat 2-3× until profile time stops changing
node precompute-racing-lines.js miami
node precompute-racing-lines.js miami
```

Then verify with headless before committing (use the same lap count the
optimizer used — default is `--maxLaps 4`):

```bash
node headless.js --track miami --aiCount 1 --driver LVO \
  --maxLaps 4 --maxTime 520 --benchmarkMode true --debugTelemetry true
```

## Miami Pace History

| Method | Best Lap | Wall Hits | Rescues | Notes |
| --- | ---: | ---: | ---: | --- |
| Initial AI | `116.500s` | 0 | 0 | Baseline before any optimization |
| Trace promotion (`blend=0.06`) | `113.083s` | 0 | 0 | Conservative waypoint nudge |
| Manual reference hints | `107.800s` | 0 | 0 | Hand-tuned speed caps/floors from 2025 qualifying telemetry |
| Pace optimizer (4h, LVO) | `104.517s` | 0 | 0 | 13/28 params moved; key gain: esses curvature guard + fast bend caps |

Theoretical best-each after optimizer: **102.500s** (S1=34.950, S2=37.817, S3=29.733).
Human reference lap in hints file: **99.846s**.
