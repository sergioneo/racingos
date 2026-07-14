# Miami 2025 Telemetry Audit

## Scope

I inspected `/Users/sergioy/2025-main`, focusing first on Miami. The dataset is a full FastF1-style 2025 export: per event/session folders with `drivers.json`, `corners.json`, `weather.json`, `rcm.json`, per-driver `laptimes.json`, and per-lap `*_tel.json` files containing speed, throttle, brake, gear, distance, and x/y/z position.

Inventory:

- Dataset size: about 14 GB.
- Events: 25 including pre-season testing.
- Miami: 5 sessions, 2,291 telemetry lap files, 2,292 lap-time rows.
- Miami sessions present: Practice 1, Sprint Qualifying, Sprint, Qualifying, Race.

This report compares:

- Real Miami 2025 qualifying reference: VER lap 17, 1:26.204.
- Real Miami 2025 winner race reference: PIA lap 35, 1:29.822.
- Real Miami 2025 race fastest reference: NOR lap 36, 1:29.746.
- Current simulator racing-line target: `circuits/miami-optimized.json`, 1:28.840 theoretical.
- Current headless execution: `node headless.js --track miami --aiCount 1 --driver JMO --maxLaps 3 --benchmarkMode true --debugTelemetry true --output experiments/miami-2025-current-headless.json`, 1:50.900 actual best.

## Method

The raw FastF1 distance origin is not exactly the same physical start point as our sim line. Direct distance comparison produced impossible final-hairpin conclusions, so I cross-correlated the real qualifying speed trace against our racing-line target speeds. The best current alignment is:

```text
real_distance -> sim_distance = real_distance * 5356.43 / 5348.57 - 180m
```

This is good enough for speed/timing audit buckets. For importing geometry, we should do a second-stage alignment using track-map x/y plus corner landmarks, then project onto the sim corridor.

## Headline Findings

The racing-line target is already in the right global time band for a 1:30 goal: 1:28.840 theoretical is between 2025 qualifying pace and 2025 race pace. The big problem is execution. Headless is 22.1s slower than the line target and 24.7s slower than qualifying.

The line target still has wrong local assumptions. It is much too slow through the early T1/T3/T4 flow and too optimistic in parts of the long straight/final braking region. The controller then loses much more time than the target profile predicts, especially in T1-T3, the T4-T8 esses, the T8-T10 fast-bend zone, and the final hairpin.

Real qualifying data confirms several things we suspected from video:

- The T3-to-T4 run is effectively flat: 0% brake samples, 98% average throttle.
- The T8-to-T10 fast bend/run is effectively flat: 0% brake samples, 98% average throttle.
- The real car is carrying far more speed through the early-flow section than our line target allows.
- The final hairpin needs a real braking/rotation model; our headless car nearly stops there even though the target line itself is not globally slow there.

## Lap Summary

| Reference | Lap time | Length used | Max speed | Min speed |
| --- | ---: | ---: | ---: | ---: |
| Real qualifying pole, VER L17 | 86.204s | 5348.6m | 340 km/h | 69 km/h |
| Real qualifying PIA L9 | 86.269s | 5350.2m | 336 km/h | 71 km/h |
| Real race winner, PIA L35 | 89.822s | 5348.2m | 323 km/h | 69 km/h |
| Real race fastest, NOR L36 | 89.746s | 5323.6m | 321 km/h | 70 km/h |
| Simulator racing-line target | 88.840s | 5356.4m | 349 km/h | 69 km/h |
| Simulator headless JMO actual | 110.900s | 5356.4m | 321 km/h | 26 km/h |

Interpretation:

- Top speed in headless is race-realistic, not qualifying-realistic.
- The theoretical line is too fast on some straights but too slow in several fast-flow sections.
- The actual AI is not extracting the line. Its 321 km/h max speed is plausible, but its corner execution is not.

## Aligned Window Times

| Window | Real qual | Race winner | Line target | Headless | Headless vs real | Line vs real |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Start/T1 approach | 4.976 | 5.221 | 5.199 | 5.030 | +0.055 | +0.223 |
| T1-T3 complex | 4.840 | 5.153 | 6.598 | 8.373 | +3.533 | +1.758 |
| T3-T4 run | 7.360 | 7.590 | 8.559 | 10.656 | +3.297 | +1.199 |
| T4-T8 esses | 8.098 | 8.671 | 9.479 | 10.562 | +2.463 | +1.380 |
| T8-T10 fast bend/run | 11.102 | 11.394 | 11.985 | 15.723 | +4.621 | +0.883 |
| T10-T11 straight/brake | 8.040 | 8.382 | 7.694 | 8.571 | +0.530 | -0.346 |
| T11-T16 slow complex | 13.280 | 14.208 | 12.616 | 17.472 | +4.192 | -0.663 |
| Back straight | 19.160 | 19.717 | 17.307 | 20.684 | +1.524 | -1.854 |
| Final hairpin complex | 7.439 | 7.572 | 7.498 | 11.753 | +4.314 | +0.059 |
| Final exit/SF seam | 1.910 | 1.913 | 1.906 | 2.176 | +0.266 | -0.003 |

Key read:

- `T1-T3`: bad in both the line target and controller. The target loses 1.76s; headless loses 3.53s.
- `T3-T4` and `T4-T8`: the target is still too conservative, then the controller adds more loss.
- `T8-T10`: real data supports treating this as a fast-bend/straight-line commitment zone, not a strong braking zone.
- `T11-T16` and `Back straight`: the theoretical line is faster than real, but headless is slower. This points to controller/followability and speed transition problems.
- `Final hairpin`: the target time is realistic, but headless loses 4.31s. This is mostly execution, not line-time math.

## Minimum Speed Audit

| Window | Real qual min | Race winner min | Line target min | Headless min |
| --- | ---: | ---: | ---: | ---: |
| Start/T1 approach | 122 | 121 | 89 | 135 |
| T1-T3 complex | 100 | 100 | 69 | 61 |
| T3-T4 run | 224 | 207 | 156 | 94 |
| T4-T8 esses | 139 | 125 | 113 | 111 |
| T8-T10 fast bend/run | 144 | 126 | 111 | 70 |
| T10-T11 straight/brake | 109 | 108 | 113 | 165 |
| T11-T16 slow complex | 77 | 72 | 72 | 60 |
| Back straight | 75 | 71 | 73 | 51 |
| Final hairpin complex | 69 | 69 | 74 | 26 |
| Final exit/SF seam | 267 | 266 | 260 | 233 |

The most suspicious line-target minima are:

- T1-T3 target min 69 km/h vs real 100 km/h.
- T3-T4 target min 156 km/h vs real 224 km/h.
- T8-T10 target min 111 km/h vs real 144 km/h.

The most suspicious controller minima are:

- T3-T4 headless min 94 km/h vs real 224 km/h.
- T8-T10 headless min 70 km/h vs real 144 km/h.
- Final hairpin headless min 26 km/h vs real 69 km/h.

## Worst 100m Bins

Biggest racing-line target losses versus real qualifying:

| Real distance | Real avg | Line avg | Headless avg | Line delta | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| 1100-1200m | 284 | 182 | 153 | -102 | T4 approach/fast left is treated far too literally. |
| 1200-1300m | 253 | 200 | 165 | -53 | Early esses still too slow. |
| 600-700m | 246 | 195 | 125 | -51 | T1/T3 exit flow under-speed. |
| 400-500m | 147 | 101 | 75 | -46 | T1/T2 transition too slow. |
| 500-600m | 215 | 171 | 106 | -44 | T2/T3 recovery too slow. |
| 1400-1500m | 249 | 211 | 202 | -37 | Esses exit still conservative. |
| 700-800m | 265 | 228 | 205 | -37 | Early run should build speed faster. |
| 300-400m | 138 | 104 | 160 | -35 | T1 apex target is too low. |
| 1300-1400m | 249 | 216 | 183 | -33 | Esses midsection under-speed. |
| 800-900m | 281 | 250 | 216 | -31 | Run to T4 still under-target. |
| 1600-1700m | 158 | 129 | 96 | -29 | T8/T10 fast bend entry is over-slowed. |

Biggest headless losses versus real qualifying:

| Real distance | Real avg | Line avg | Headless avg | Headless delta | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| 1100-1200m | 284 | 182 | 153 | -130 | Line is bad and controller is worse. |
| 600-700m | 246 | 195 | 125 | -121 | Controller cannot recover T1/T3 speed. |
| 4900-5000m | 177 | 176 | 64 | -114 | Final hairpin execution failure. |
| 500-600m | 215 | 171 | 106 | -109 | Early complex followability. |
| 2400-2500m | 320 | 302 | 224 | -96 | Acceleration/commitment deficit. |
| 1700-1800m | 220 | 205 | 128 | -92 | Fast-bend execution deficit. |
| 1200-1300m | 253 | 200 | 165 | -88 | Esses execution deficit. |
| 2200-2300m | 303 | 288 | 216 | -87 | Straight-line recovery is too slow. |

## Where The Current Line Is Too Optimistic

The target line is faster than real qualifying in several bins:

- 3900-4400m: target sits around 342-349 km/h while real qualifying rises from about 289 to 328 km/h.
- 4700-4800m: target avg 304 km/h vs real avg 220 km/h before the final complex.
- 2900-3100m: target is aggressive around the T11 braking transition.

This does not mean we should simply cap the line everywhere. Headless actual speed is often lower than both real and target. But it does mean line-speed calibration needs two channels:

- target/floor increases in known flat-out fast-flow regions;
- target caps or earlier braking where the target is physically impossible or controller-unfollowable.

## Real Driver Inputs

Real qualifying brake/throttle by aligned window:

| Window | Brake samples | Avg throttle |
| --- | ---: | ---: |
| Start/T1 approach | 33% | 67% |
| T1-T3 complex | 6% | 70% |
| T3-T4 run | 0% | 98% |
| T4-T8 esses | 36% | 46% |
| T8-T10 fast bend/run | 0% | 98% |
| T10-T11 straight/brake | 32% | 69% |
| T11-T16 slow complex | 36% | 28% |
| Back straight | 16% | 81% |
| Final hairpin complex | 0% | 82% |
| Final exit/SF seam | 0% | 100% |

This is strong evidence for two racing-line rules:

1. Do not let small kinks create braking zones when real telemetry is flat.
2. Treat slight bends as outer-apex-outer geometry with a high speed floor, not as corners requiring major speed reduction.

## Racing-Line Import Strategy

Do not replace `miami-optimized.json` with a whole real lap. The better path is to turn real laps into reference hints and splice only high-confidence windows.

Recommended pipeline:

1. Select references per track:
   - qualifying pole or best clean qualifying lap for peak line/speed;
   - race winner clean fast lap for robust line under race conditions;
   - optionally median of top four clean laps for consensus.

2. Normalize every reference lap:
   - distance, time, speed, throttle, brake, gear;
   - x/y/z track-map coordinates;
   - session metadata, compound, tire life, lap deleted flag, track status.

3. Align to simulator:
   - first pass: circular speed-profile correlation;
   - second pass: similarity transform using FastF1 corner markers and sim/GPS corner landmarks;
   - third pass: project transformed samples onto sim centerline/corridor to derive lateral offset.

4. Score windows:
   - prefer windows where real laps are faster and throttle/brake consensus is stable;
   - reject windows with poor transform fit, telemetry gaps, deleted laps, traffic, or obvious lift/coast;
   - allow kerbs and one/two wheels off in scoring, reject all-wheels-out.

5. Emit hint files:
   - geometry hints: target lateral offset profile by distance;
   - speed hints: flat-out floors for kink regions, caps for impossible target zones;
   - curvature guards: prevent smoothing/optimizer from inventing kink braking;
   - controller hints: lookahead/brake release zones where geometry is followable but execution lags.

6. Regenerate and validate:
   - build hybrid line;
   - run fixed-driver headless;
   - inspect off-track/wall/rescue counts;
   - compare window times against real qualifying and winner race lap.

## Miami Recommendations

Priority 1: fix line-speed profile in the early lap.

- Raise T1-T3 minimum speed toward the real 100 km/h floor, but only if geometry remains legal.
- Remove false speed drops between 600-900m and 1100-1500m.
- Treat 1100-1200m as the first major target: line avg 182 vs real avg 284 is the single worst line-speed miss.

Priority 2: formalize flat-kink handling.

- The T3-T4 run and T8-T10 fast bend are confirmed flat or near-flat in real qualifying telemetry.
- Add a "fast kink" classifier that keeps curvature smoothing and speed floors high when real brake samples are near zero and throttle is near 100%.
- Use outer-apex-outer lateral movement for the kink, but prevent it from becoming a braking corner.

Priority 3: separate target-speed optimism from controller execution.

- The target line is faster than real through parts of the back straight and final approach, but the headless car is still slower overall.
- Do not globally slow the line to match headless.
- Instead, add local target caps only where the target is both faster than real and causing controller failure.

Priority 4: debug final hairpin execution.

- The line target for the final hairpin complex is close to real total time, but headless loses 4.3s and drops to 26 km/h.
- This is likely controller braking/recovery/followability, not just racing-line geometry.
- Use the real PIA/NOR race laps as a safer final-hairpin reference before importing qualifying aggression.

Priority 5: build a reusable 2025 telemetry ingestion command.

Suggested output:

```text
ai/reference-hints/generated/miami-2025.json
experiments/miami-2025-audit.json
track-view overlay:
  real qualifying line
  race winner line
  current optimized line
  headless actual trace
  speed delta heatmap
```

## Practical Next Step

For Miami, I would not start by importing the whole winner lap. I would create three targeted real-telemetry hints:

1. `600-900m`: T1/T3 exit speed recovery and line shape.
2. `1100-1500m`: T4/T8 esses speed floor and kink smoothing.
3. `1600-1800m`: T8/T10 fast-bend no-brake treatment.

Then rerun headless and compare window times. If those three regions move toward real telemetry without new off-track/wall hits, the next target is final-hairpin controller execution around `4900-5000m`.
