# 2026 Regulation Systems Pass — Implementation Plan

Status: **PLAN ONLY — no code yet.** This document audits the current RacingOS
energy/aero/AI/physics stack, defines the intended 2026 model, and lays out a
staged, reviewable implementation. The guiding correction:

> **Battery and active aero must be core race systems, not decorative boost
> features.** 2026 should feel like *active aero + battery-centred race pace +
> recharge strategy + overtake entitlement* — not "2025 car + no DRS + boost
> button."

We use F1 25's 2026 DLC and FIA descriptions as *interpretation references*, not
as a spec to copy. Priorities: believable driving, legible player feedback, fun
racing, maintainable systems.

---

## 1. Current RacingOS behaviour (from code audit)

### 1.1 Energy / ERS (`physics.js`, `physics/constants.js`)

State lives on `RaceCar` (`physics.js:114-129`): `batteryCharge` (kWh),
`ersDeployKW`, `ersHarvestKW`, `overtakeActive`, `boostActive`,
`ersLapUsedKWh`, `ersLapBudgetKWh`.

Constants (`physics/constants.js:159-177`):

| Constant | Value | Meaning |
|---|---|---|
| `ERS_BATTERY_MAX_KWH` | 1.8 | usable store, starts full |
| `ERS_MAX_DEPLOY_KW` | 250 | peak electric (note: comment says "reduced from 350 for realism") |
| `ERS_MAX_HARVEST_KW` | 150 | braking regen cap |
| `ERS_LAP_DEPLOY_BUDGET_KWH` | 1.8 | per-lap deploy budget, resets at line |
| `ERS_DEPLOY_EXIT_KW` | 80 | corner-exit |
| `ERS_DEPLOY_STRAIGHT_KW` | 180 | straight |
| `ERS_DEPLOY_OVERTAKE_KW` | 200 | overtake/defend |
| `ERS_DEPLOY_QUALI_KW` | 250 | boost/quali |
| `MAX_POWER` (ICE) | 485000 W | 485 kW / ~650 hp |

Deployment (`physics.js:1577-1694`, `updateERS`): **scenario-detection**, not an
explicit mode. Each tick it classifies the situation (corner-exit / straight /
high-speed-corner / braking / clipping) and picks a deploy level from a priority
ladder: boost → overtake → corner-exit → straight → cruise(0). Gated by
per-scenario battery-% floors (`physics/constants.js:556-577`) and the lap
budget; below `CLIP_START` (0.2 kWh) power is throttled down.

Recharge (`physics.js:1674-1691`): braking regen up to 150 kW × brake input;
plus a passive 30 kW "coast harvest" when throttle < 20 % and speed > 50 km/h.
Deploy counts against the lap budget; regen only refills the battery.

Player input: `KeyE`→`ersDeploy`, `ShiftLeft`→`boost`; both fold into
`inputs.overtake`, boost also sets `inputs.boost` (`input.js:84,87,821-822`).
Gamepad button 0 / wheel paddles = overtake. **ERS is manual for the player.**

AI: no dedicated ERS energy-strategy model. The same `updateERS()` scenario
logic runs for AI cars; the controller only flips `overtakeActive` in three
cases (`ai/controller.js:1543-1555`): mandatory during an active overtake
(`committing`/`alongside`), defensively when attacked on a straight
(`_defensiveERS`, `ai/avoidance.js:204-216`), or opportunistically when
battery > 80 % on a flat straight. **No reasoning about battery state after a
pass, upcoming straights, or recharge opportunities.**

### 1.2 Aero (`physics.js`, `physics/constants.js`)

Drag: `0.5·ρ·Cd·A·yawMult·v²` (`physics.js:996-1009`). `DRAG_COEFF 0.75`,
`FRONTAL_AREA 1.5`, `AIR_DENSITY 1.225`. Yaw/sideslip multiplies drag up to 3.5×;
aero stalls (downforce → 5 %) above ~8° slip (`_getAeroEfficiency`,
`physics.js:1012-1017`).

Downforce: `DOWNFORCE_COEFF(4.15)·modeMult·v²·efficiency`, split 42 % front /
58 % rear (`physics.js:1019-1039`). Downforce feeds **directly** into per-axle
normal load and therefore the tyre grip/friction circle and braking
(`physics.js:779-787, 854-858`). This is the key lever for "high-speed grip."

Active aero already exists as a **two-mode balance shift**
(`physics/constants.js:151-157`):

```
AERO_MODES:
  STANDARD:          { dragMult: 1.0,  downforceMult: 1.0  }
  LOW_DRAG_STRAIGHT: { dragMult: 0.55, downforceMult: 0.45 }
```

So it already changes drag *and* downforce (not just top speed) and transitions
smoothly over ~200 ms (`updateAero`, `physics.js:1557-1567`), auto-reverting to
STANDARD under braking (brake > 0.1). Activation is **curvature-lookahead, not
authored zones**: both player (`game.js:815-832`) and AI
(`ai/controller.js:968-981`) enable LOW_DRAG when brake ≤ 0.1, speed > 40 m/s,
and max upcoming curvature < 0.012 over a 20–26-waypoint window. **No player
manual toggle; no authored active-aero zones; no separate balance handling
beyond the single downforce multiplier.**

### 1.3 Physics tuning (`physics/constants.js`)

Mass 798 kg, 44/56 front/rear, CG 0.25 m, wheelbase 3.6 m. 8-speed gearbox
(ratios 2.8→0.78), final drive 3.2, rev limit 15000. Tyre model is
Pacejka-flavoured: `TIRE_GRIP / PEAK_GRIP 2.0`, slip stiffness 7.0, combined-slip
superellipse 2.4; 5 compounds (soft 1.05 → wet 0.78) with temp/wear. Top speed
is a power-vs-drag equilibrium; with LOW_DRAG the effective Cd ≈ 0.41 gives
~355 km/h, matching the Monza/Baku/Vegas test targets (330–360 km/h).

> **Memory cross-refs (read before touching physics):** the load-transfer sign
> is reversed (`[[miami_loadtransfer_sign_reversed_proven]]`); Miami pace is
> grip/plant-limited, not controller-limited
> (`[[miami_dominant_bottleneck_is_vehicle_dynamics]]`,
> `[[miami_transient_calibration_bounded_grip_is_lever]]`); and **physics
> changes regress the current AI**, which is tuned around the present numbers.
> Any grip/downforce change in Phase 7 forces an AI re-tune and a racing-line
> regenerate.

### 1.4 AI racecraft (`ai/`)

Overtake state machine `following → committing → alongside → completing`
(`ai/avoidance.js:348-458`). Gaps are measured in **metres, not seconds** — there
is **no "within 1.0 s" detection anywhere**. Defensive positioning, blue flags,
a mistake system, and layered speed multipliers exist. Driver registry has
tier-based personality (skill, aggressiveness, reaction, consistency) and
per-team car-performance multipliers (`ai/drivers.js:54-201`). Race strategy
(`race/race-strategy.js`) has `attack/balanced/conserve/damage_control` but its
`paceMultiplier` only drives **pit timing**, not in-lap pace, and there is no
in-race energy strategy.

### 1.5 HUD / controls (`hud.js`, `steering-display.js`, `input.js`)

HUD shows speed/rpm/gear, lap/position, per-corner tyre temp+wear, compound,
**battery % + colour bar** (`hud.js:973-977`), **aero mode** LOW DRAG/STANDARD
(`hud.js:979-984`), fuel, ABS/TC status, damage, radio, minimap. Steering-wheel
LCD shows ERS state `OFF/HARV/DEP/DEP+/OT` (`steering-display.js:181-207`).
A live **lap-time delta** vs session best exists for quali/practice
(`hud.js:1855-1903` + `game/lap-delta.js`, which already unwraps the lap-distance
seam — see `[[racingos_lap_distance_wraps_authored_tracks]]`). Opponent **race
gap** is distance-derived and smoothed (`formatRaceGap`, `hud.js:51-90`).
**No overtake-eligibility indicator, no available-overtake-energy display, no
recharge-state indicator, no deploy-mode selector.**

### 1.6 Gap summary — what's missing for a real 2026 model

1. No explicit **deploy-mode** concept (OFF/RECHARGE/MEDIUM/BOOST/OVERTAKE);
   MEDIUM-as-default race pace doesn't exist.
2. MGU-K is secondary (250 kW vs 485 kW ICE); battery affects *attack moments*,
   not *baseline lap time*.
3. No **intentional lift-and-coast** recharge mode; no rule that recharge
   disables Straight Mode.
4. No **overtake entitlement** (1.0 s detection → granted window of extra
   electrical deployment). Overtake today is "deploy more kW," distance-gated.
5. Active aero is curvature-auto only — no authored zones, no manual/assist
   choice, no explicit balance lever.
6. AI has **no energy brain** — doesn't conserve for defence after a pass,
   doesn't plan recharge, doesn't budget across straights.
7. Cars are essentially 2025-grip cars; high-speed downforce isn't biased down
   for the lighter/less-planted 2026 feel.

---

## 2. Intended 2026 target model

### 2.1 Active aero (Cornering vs Straight)

- Two explicit modes carried forward and made first-class:
  - **CORNERING**: higher downforce, higher drag, stable, full cornering
    authority. The default.
  - **STRAIGHT**: lower drag, lower downforce, reduced cornering authority.
- Straight available only in **authored active-aero zones OR verified-safe
  conditions** (keep curvature-lookahead as the "safe conditions" path; add
  optional per-track zones for circuits where designers want explicit control —
  mirrors real 2026 "Z-mode/X-mode" override points).
- Deactivates on: braking, heavy steering, leaving the zone, unsafe conditions
  (wet/low grip/slip), **and intentional lift-recharge** (see 2.3).
- Affects **drag, downforce, and aero balance** (front/rear shift), not just top
  speed. Today only a single `downforceMult` scales both axles equally; add a
  balance term so Straight mode shifts balance rearward slightly (stability)
  rather than uniformly bleeding grip.

### 2.2 Battery / ERS — battery-centred pace

- **MGU-K ≈ 350 kW**, **ICE reduced** (target ~400 kW) so electric deployment is
  central to pace, not a garnish. Roughly 50/50 ICE/electric, matching the 2026
  power-unit intent.
- Battery state affects **baseline lap time** (MEDIUM deploy is part of normal
  pace), not only attack moments.
- Deploy modes (explicit enum):
  - **OFF** — no deploy.
  - **RECHARGE** — actively harvest, costs lap time, disables Straight aero.
  - **MEDIUM** — default race-pace deployment.
  - **BOOST** — extra deploy for attack/defence, higher battery cost.
  - **OVERTAKE** — entitlement-gated, highest deploy (see 2.4).
- Consumption scales by mode × speed × throttle; recharge by braking +
  lift-and-coast (+ optional part-throttle).

### 2.3 Recharge behaviour

- **Braking regen** (exists, keep/retune toward 350 kW-class harvest).
- **Lift-and-coast** as an *intentional* mode the driver/AI selects — recovers
  battery, costs lap time.
- **Part-throttle recharge** modelled if feasible (lower priority).
- **End-of-straight clipping / high-speed energy recovery** considered for
  realism.
- **Key interaction:** intentional lift-recharge **disables Straight Mode /
  active low-drag aero.** The player/AI must choose between straight-line aero
  efficiency and battery recovery — this is the central 2026 tension and the
  thing that makes the system a *system*.

### 2.4 Overtake Mode (DRS replacement)

- Separate from generic BOOST.
- Eligibility: within **1.0 s** of the car ahead at a **detection point**.
- If eligible → **overtake entitlement** for the following lap / defined
  zone-window.
- Provides **extra electrical deployment** (not merely lower drag).
- HUD shows: eligibility, available overtake energy, battery cost.

### 2.5 AI strategy

- Reason over: battery SOC, upcoming straights, attack windows, defence risk,
  recharge opportunities.
- **Don't dump all battery to complete a pass** if it leaves the car
  defenceless next lap.
- MEDIUM default; BOOST/OVERTAKE for attack/defence; RECHARGE when tactically
  safe (clear air, no immediate threat).
- Manage active aero **separately** from battery deployment.

### 2.6 Car feel / physics

- 2026 cars **must not feel like 2025 + boost button.** Less high-speed
  cornering grip / downforce.
- Lighter, more agile, less glued in fast corners.
- **Bias the grip reduction toward aero-dependent (high-speed) grip** — reduce
  `DOWNFORCE_COEFF` / its grip contribution rather than mechanical `TIRE_GRIP`.
- Straight-line speed should come from **active aero + electric deployment**,
  not unrealistic low drag alone.

---

## 3. Staged implementation plan

Each phase is independently reviewable and shippable. Phases 3–4 are the heart;
1–2 de-risk them; 6–9 make it good.

### Phase 1 — Audit & documentation ✅ (this document)

- Existing files/functions/constants identified (§1).
- Current numbers captured (§1.1–1.5).
- Risks/dependencies: physics changes regress AI + racing lines (memory);
  lap-distance wrap seam; load-transfer sign bug interacts with any grip retune.

### Phase 2 — Systems architecture

Introduce a `CarSystems2026` module that owns energy + aero + deploy + overtake
state, composed into `RaceCar` (keep physics force math in `physics.js`; move
*decisions* into the new module so the two pillars stay separable, mirroring the
existing racing-line/racecraft split).

- **Per-car state**: `deployMode` (enum), `aeroMode` (CORNERING/STRAIGHT),
  `aeroTransition`, `batteryCharge`, `overtakeEntitlement` {active, energyJ,
  zoneEnd}, `overtakeEligible`, `liftRecharging`.
- **Per-track metadata**: optional `activeAeroZones` and `overtakeDetectionPoints`
  in circuit GeoJSON / a sidecar JSON (reuse the surveyed-track pipeline).
- **Per-driver/AI decision state**: `energyPlan` (target SOC by track position),
  `attackWindow`, `defendRisk`, `rechargeIntent` on the AI controller.
- Define the state machine + transitions for deploy mode and aero mode (tables
  in §4.3).

Deliverable: the module + types + a no-op integration that reproduces current
behaviour (pure refactor, characterization-tested). **No behaviour change yet.**

### Phase 3 — Active aero (Cornering/Straight)

- Rename/reframe `LOW_DRAG_STRAIGHT`→`STRAIGHT`, `STANDARD`→`CORNERING`
  (keep back-compat aliases).
- Add aero **balance** term (front/rear shift), not just uniform downforce mult.
- Mode transitions + safety gates centralised in `CarSystems2026.updateAero()`:
  braking, heavy steering, leaving zone, unsafe (wet/slip), **lift-recharge** all
  force CORNERING.
- Optional authored `activeAeroZones`; curvature-lookahead remains the fallback.
- Fix the stale `'STRAIGHT'` vs `'LOW_DRAG_STRAIGHT'` label check in
  `steering-display.js:210`.

### Phase 4 — Battery & deploy modes

- Implement the OFF/RECHARGE/MEDIUM/BOOST/OVERTAKE enum; **MEDIUM is the
  default** during racing.
- Raise MGU-K toward 350 kW, lower ICE toward ~400 kW (coordinate with Phase 7).
- Battery consumption curves by mode × speed × throttle; recharge from braking +
  lift-and-coast; enforce the lift-recharge↔Straight-aero mutual exclusion.
- **Decided:** replace the hard lap-budget model with a **pure SOC economy +
  soft per-lap targets**. Remove `ersLapBudgetKWh`/`ersLapUsedKWh`/
  `getLapEnergy*`/`resetLapEnergy`; baseline MEDIUM pace draws on the continuous
  SOC store, soft targets only nudge BOOST/OVERTAKE spend.

### Phase 5 — Overtake entitlement

- Add **detection points** (reuse timing sectors where sensible; otherwise
  authored points per track).
- Compute **time gap** to car ahead (new — today it's distance only). Track 1.0 s
  eligibility at the detection point.
- Grant an **entitlement** (energy pool + zone/lap window); spend it as **extra
  electrical deployment** in OVERTAKE mode.
- Surface eligibility / available energy / cost to HUD + AI state.

### Phase 6 — AI integration

- Give the controller an **energy brain**: choose deploy/recharge/overtake by
  battery SOC, upcoming straight length, attack window, defence risk, recharge
  safety.
- Behaviours: attack, defend, conserve, recover. **Check battery *after* a pass**,
  not only before.
- Manage aero independently from deploy. Prevent Straight-mode abuse in unsafe
  sections.
- Wire `race-strategy.js` pace/energy intent into actual in-lap decisions (today
  `paceMultiplier` only affects pit timing).

### Phase 7 — Physics tuning

- Tune ICE↓, MGU-K↑, drag, downforce, mass, tyre grip, gearing **together**.
- **Bias grip reduction toward aero/high-speed** (`DOWNFORCE_COEFF` and its grip
  contribution), preserve mechanical `TIRE_GRIP`.
- **Don't** use unrealistic drag reduction to hit top speed — top speed comes
  from Straight aero + electric deploy.
- Validate top speeds: Miami, Monza, Baku, Vegas against existing
  `test/scenarios/speed` targets (330–360 km/h).
- Validate fast corners are **less planted** than before.
- **Mandatory:** re-tune AI personality/car-performance + **regenerate all 24
  racing lines** (`precompute-racing-lines.js`, run 2–3× per track to converge —
  see `RACING_LINE_OPTIMIZATION.md`). Consider flipping the proven load-transfer
  sign bug here while physics is already being re-baselined.

### Phase 8 — HUD / controls / assists

- Decide manual vs assisted active aero (recommend: **assisted by default**
  (current curvature auto) with an optional manual override key for sim players —
  see open questions).
- Player controls: deploy-mode selector (cycle MEDIUM/BOOST/RECHARGE), overtake
  button (entitlement-gated), aero override.
- HUD additions: battery %, **deploy mode**, **aero mode (Cornering/Straight)**,
  **overtake eligibility + available energy + cost**, **recharge state**.
- Assists so casual driving stays playable (auto-MEDIUM, auto-aero, auto-overtake
  when eligible).

### Phase 9 — Testing & telemetry

- Deterministic tests for aero mode transitions (incl. lift-recharge gate).
- Battery depletion/recharge tests (braking, lift-coast, mode curves).
- AI battery-strategy tests (no all-in dump that leaves car defenceless).
- Lap telemetry channels: speed, throttle, brake, deploy mode, aero mode, SOC,
  regen, overtake usage.
- Compare lap-time deltas **with vs without** proper battery use (prove battery
  is load-bearing for pace).
- Legibility/fun check: is the Straight-vs-Recharge choice clear and enjoyable?

---

## 4. Specifics

### 4.1 Files likely to change

| File | Change |
|---|---|
| `physics/constants.js` | new ERS/aero/overtake constants; retune ICE/MGU-K, drag, downforce, mass |
| `physics.js` | `updateERS`/`updateAero`/force math → delegate decisions to new module; balance term; harvest retune |
| **`physics/car-systems-2026.js`** (new) | energy + aero + deploy + overtake state machine |
| `ai/controller.js` | energy brain; aero/deploy separation; time-gap use; 1.0 s eligibility |
| `ai/avoidance.js` | defensive deploy → entitlement-aware; post-pass battery check |
| `ai/drivers.js` | per-driver energy/aggression-of-deployment params; re-tune |
| `race/race-strategy.js` | in-lap energy/pace intent (not just pit timing) |
| `input.js` | deploy-mode cycle, overtake button, optional aero override |
| `hud.js`, `steering-display.js` | deploy mode, aero mode, overtake eligibility/energy/cost, recharge state; fix stale label |
| `game.js` | wire detection points / entitlement; remove player aero shortcut into module |
| `circuit-loader.js` / `track/` | parse optional `activeAeroZones`, `overtakeDetectionPoints` |
| `game/lap-delta.js` | reuse for time-gap; respect lap wrap seam |
| `headless.js` | telemetry channels; deterministic seeds for tests |
| `precompute-racing-lines.js` | rerun after Phase 7 |

### 4.2 New constants / state fields

**Constants** (`physics/constants.js`): `ICE_MAX_POWER` (~400 kW),
`MGU_K_MAX_KW` (~350), `ERS_DEPLOY_MEDIUM_KW`, `_BOOST_KW`, `_OVERTAKE_KW`;
`RECHARGE_LIFT_KW`, `RECHARGE_BRAKE_KW`, `RECHARGE_PARTTHROTTLE_KW`;
`OVERTAKE_GAP_SECONDS (1.0)`, `OVERTAKE_ENTITLEMENT_KWH`,
`OVERTAKE_WINDOW` (zone or lap); `AERO_MODES.CORNERING/STRAIGHT` with
`dragMult/downforceMult/balanceShift`; `STRAIGHT_AERO_SAFETY` gates.

**Per-car state**: `deployMode`, `liftRecharging`, `overtakeEligible`,
`overtakeEntitlement{active,energyJ,windowEnd}`, `aeroBalanceShift`.

**Per-track metadata**: `activeAeroZones[]`, `overtakeDetectionPoints[]`.

**Per-AI decision state**: `energyPlan`, `rechargeIntent`, `attackWindow`,
`defendRisk`, `postPassReserveOK`.

### 4.3 State transitions (sketch)

```
DEPLOY MODE (AI/assist default = MEDIUM)
  any → RECHARGE   when (clear air & SOC low & no threat)  ⇒ forces aero CORNERING
  MEDIUM → BOOST   when (attack/defend & SOC ok)
  MEDIUM → OVERTAKE when (entitlement.active & in window)
  * → OFF          when (braking heavy / SOC critical)

AERO MODE (default = CORNERING)
  CORNERING → STRAIGHT when (in zone OR curvature-safe) & brake≤.1 & speed>thr
                            & !liftRecharging & grip ok
  STRAIGHT → CORNERING when (braking | heavy steer | leave zone | unsafe | liftRecharge)

OVERTAKE ENTITLEMENT
  ineligible → eligible  at detection point if gapSeconds < 1.0
  eligible   → granted   on entering window  (energy pool armed)
  granted    → spent/expired at window end or energy exhausted
```

---

## 5. Testing plan

- **Unit/deterministic** (`test/`): aero transition matrix incl. lift-recharge
  gate; battery integrate/deplete/recharge per mode; entitlement
  grant/spend/expire; 1.0 s eligibility at detection point.
- **Headless scenarios** (`headless.js`): single-car pace with battery on vs off
  (prove baseline-pace dependence); multi-car for overtake-entitlement passes and
  post-pass defence; recharge-vs-straight tradeoff on a long straight (Monza/Baku).
- **Physics validation**: top-speed targets (Miami/Monza/Baku/Vegas); fast-corner
  apex speeds lower than 2025 baseline; no spike in wall hits/rescues.
- **AI regression**: lap-time + incident deltas vs current baseline after
  re-tune; ensure AI doesn't dump battery and get re-passed.
- **Telemetry/legibility**: capture all channels; manual browser pass that the
  Straight-vs-Recharge choice reads clearly on HUD.

---

## 6. Decisions made & remaining tradeoffs

**Settled (2026-06-18):**

- **Energy model → pure SOC + soft targets.** Drop the hard per-lap deploy
  budget (`ERS_LAP_DEPLOY_BUDGET_KWH` / `ersLapUsedKWh` / `resetLapEnergy`);
  battery becomes one continuous store driving baseline MEDIUM pace, with soft
  per-lap deployment targets rather than a hard reset. Bigger `updateERS`
  refactor — scoped into Phase 4.
- **Player aero → assisted + manual override.** Curvature-auto stays the default
  (casual-friendly); add an optional input to force Straight/Cornering for sim
  players. Phase 8 adds the override key + clear HUD feedback.
- **Track authoring → curvature fallback + opt-in zones.** Curvature-auto works
  everywhere with zero authoring; authored `activeAeroZones` /
  `overtakeDetectionPoints` only on tracks that need them. Bounds the 24-track
  authoring cost; reuse timing sectors for overtake detection where no authored
  point exists.

**Remaining tradeoffs:**

1. **Physics retune blast radius.** Per memory, grip/downforce changes regress the
   AI and racing lines and interact with the reversed load-transfer sign and the
   Miami grip-limit findings. Phase 7 is the riskiest; budget for a full AI
   re-tune + 24-track line regenerate, and consider fixing the load-transfer sign
   in the same baseline.
2. **Realism vs fun on top speed.** Hitting 355 km/h *without* unrealistic drag
   reduction depends on Straight-aero + electric deploy carrying the load; if the
   numbers don't reach targets, decide whether to relax targets or accept a
   modest authored drag assist in zones.
3. **Time-gap plumbing.** We currently have no per-car time gap; building it on
   `game/lap-delta.js` must respect the lap-distance wrap seam
   (`[[racingos_lap_distance_wraps_authored_tracks]]`).
```
