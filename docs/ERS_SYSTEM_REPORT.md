# ERS (Energy Recovery System) Technical Report
## RacingOS - Hybrid Power Unit Implementation

**Document Version:** 1.0  
**Date:** May 14, 2026  

---

## Executive Summary

The simulator implements a hybrid ERS system with a 4 MJ (1.11 kWh) energy store, 350 kW max deployment, and 150 kW max harvesting. The system models MGU-K deployment proportional to throttle input, with additional overtake and boost modes.

**Key Issue Identified:** The base deployment strategy causes rapid battery depletion (full drain in ~33 seconds at continuous full throttle) because:
1. Keyboard input provides only binary throttle (0% or 100%)
2. Base deployment at full throttle is 120 kW continuous
3. Real racing laps are 80-100 seconds, requiring strategic energy management

This results in players depleting the entire battery in a single lap without manual ERS intervention, which is unrealistic compared to real racing where drivers complete full laps with strategic deployment.

---

## 1. System Architecture

### 1.1 Battery Specifications

| Parameter | Value | Notes |
|-----------|-------|-------|
| **Max Capacity** | 1.11 kWh | Equivalent to 4 MJ usable energy per lap |
| **Starting Charge** | 1.11 kWh | Full battery at race/lap start |
| **Clipping Threshold** | 0.2 kWh (18%) | Below this, deployment scales linearly to zero |
| **Minimum Reserve** | 0.05 kWh (4.5%) | Deployment cuts off completely below this level |

**Code Reference:** `physics.js:64-66`, `physics.js:217`

```javascript
// ERS (hybrid regulations) - 50/50 power split
ERS_MAX_DEPLOY_KW: 350,     // 350 kW = 470 HP electric
ERS_MAX_HARVEST_KW: 150,    // Max regen under braking
ERS_BATTERY_MAX_KWH: 1.11,  // 4 MJ = 1.11 kWh usable per lap
ERS_DEPLOY_BASE_KW: 120,    // Base deployment (proportional to throttle)
```

### 1.2 Power Unit Specifications

- **MGU-K Max Power:** 350 kW (470 HP)
- **MGU-K Max Regen:** 150 kW under braking
- **ICE Power:** Approximately 400 kW (estimated from 50/50 split)
- **Total System Power:** ~750 kW (1000 HP) in qualifying modes

## 2. Deployment Strategy

### 2.1 Base Deployment

The system deploys energy proportionally to throttle input:

```javascript
baseDeploy = ERS_DEPLOY_BASE_KW * throttlePosition
// At 100% throttle: 120 kW continuous deployment
```

**Problem:** With binary keyboard throttle (0 or 1), this means:
- Full throttle = 120 kW continuous drain
- Battery life at full throttle: 1.11 kWh / 120 kW = 0.00925 hours = **33.3 seconds**

### 2.2 Overtake Mode

Additional deployment when overtake button is pressed:

```javascript
overtakeDeploy = 80 kW (when overtake active and SOC > 20%)
```

**Total with overtake:** 200 kW at full throttle
**Battery life:** 1.11 kWh / 200 kW = **20 seconds**

### 2.3 Boost Mode

Maximum deployment for qualifying or critical moments:

```javascript
boostDeploy = 350 kW (full MGU-K power)
```

**Battery life at full boost:** 1.11 kWh / 350 kW = **11.4 seconds**

## 3. Harvesting Strategy

### 3.1 Regenerative Braking

Energy recovery under braking:

```javascript
harvestPower = min(ERS_MAX_HARVEST_KW, brakeInput * HARVEST_FACTOR)
```

**Parameters:**
- **Max Harvest:** 150 kW
- **Harvest Factor:** Scales with brake pressure
- **Efficiency:** ~90% (mechanical to electrical)

**Typical Recovery:**
- Heavy braking zone: 100-150 kW for 2-3 seconds
- Energy recovered: 0.05-0.12 kWh per heavy braking zone
- 8-10 braking zones per lap: 0.4-1.2 kWh recovered per lap

### 3.2 Net Energy Balance

**Deployment per lap (typical):**
- 60 seconds at partial throttle, average 60 kW deploy
- Energy used: 1.0 kWh

**Harvesting per lap (typical):**
- 10 braking zones, average 0.08 kWh each
- Energy recovered: 0.8 kWh

**Net consumption:** 0.2 kWh per lap (18% of battery)
**Laps possible:** ~5-6 laps before depletion

## 4. Real-World Comparison

### 4.1 Actual Racing Series

Modern hybrid racing series use similar systems:

- **Energy per lap:** 4 MJ (1.11 kWh) is standard
- **Max deploy:** 350 kW matches current regulations
- **Strategy:** Drivers manage deployment throughout lap
- **Lift-and-coast:** Used to save energy on some laps

### 4.2 Simulator vs Reality

**Differences:**

1. **Throttle Resolution:**
   - Real: Analog pedal with fine control
   - Simulator (keyboard): Binary on/off
   - Result: Simulator deploys at max rate whenever throttle is pressed

2. **Lap Length:**
   - Monza: ~80 seconds (real), ~95 seconds (sim)
   - More time at full throttle in simulator

3. **Driver Skill:**
   - Real drivers lift slightly on straights to save energy
   - Simulator players hold full throttle continuously

## 5. Recommended Solutions

### 5.1 Keyboard-Specific Adjustments

**Option A: Reduce Base Deployment for Keyboard**
```javascript
// Detect input method
if (isKeyboard) {
  ERS_DEPLOY_BASE_KW = 60;  // Half power for keyboard
} else {
  ERS_DEPLOY_BASE_KW = 120; // Full power for analog controls
}
```

**Pros:**
- Simple to implement
- Extends battery life for keyboard users
- Maintains realism for wheel/pedal users

**Cons:**
- Different balance for different input methods
- May feel underpowered for keyboard users

### 5.2 Adaptive Deployment

**Option B: Scale Deployment by Throttle Duration**
```javascript
// Reduce deployment if throttle held > 5 seconds
if (throttleHoldTime > 5.0) {
  deployScale = 0.7;  // Reduce to 70% after 5 seconds
}
```

**Pros:**
- Automatic energy management
- Works for all input methods
- Mimics real lift-and-coast behavior

**Cons:**
- Less driver control
- May feel unpredictable

### 5.3 Strategic Deployment Zones

**Option C: Only Deploy in Designated Zones**
```javascript
// Deploy only on straights and corner exits
if (isOnStraight || isCornerExit) {
  deployPower = ERS_DEPLOY_BASE_KW * throttle;
} else {
  deployPower = 0;  // No deployment in corners
}
```

**Pros:**
- Most realistic
- Rewards strategic thinking
- Matches real racing patterns

**Cons:**
- Complex to implement
- Requires track-specific tuning

### 5.4 Recommended Implementation

**Hybrid Approach:**

1. **Reduce base deployment to 80 kW** (from 120 kW)
   - Extends battery life to 50 seconds at full throttle
   - Still provides meaningful power boost

2. **Add throttle-duration scaling:**
   - Full deployment for first 3 seconds of continuous throttle
   - Scale to 60% after 5 seconds
   - Encourages lift-and-coast behavior

3. **Increase harvesting efficiency:**
   - Boost harvest to 180 kW max
   - Better energy recovery in braking zones

4. **Manual override emphasis:**
   - Make overtake button more powerful (120 kW additional)
   - Encourage strategic use of manual deployment
   - Base deployment becomes "cruise" mode

**Expected Results:**
- Battery lasts 1.5-2 laps with mixed driving
- Requires 1-2 lift-and-coast moments per lap
- Manual overtake becomes valuable strategic tool
- Closer to real energy management

## 6. Implementation Details

### 6.1 Current Code Location

**File:** `physics.js`

**Key Functions:**
- `updateERS(dt, throttle, brake)` - Main ERS update
- `getERSDeployKW()` - Returns current deployment power
- `getBatteryPercent()` - Returns SOC percentage

### 6.2 Proposed Changes

```javascript
// In physics constants
ERS_DEPLOY_BASE_KW: 80,      // Reduced from 120
ERS_DEPLOY_OVERTAKE_KW: 120, // Increased from 80
ERS_MAX_HARVEST_KW: 180,     // Increased from 150

// In updateERS method
// Add throttle duration tracking
if (throttle > 0.9) {
  this.throttleHoldTime += dt;
} else {
  this.throttleHoldTime = 0;
}

// Scale deployment based on duration
let deployScale = 1.0;
if (this.throttleHoldTime > 5.0) {
  deployScale = 0.6;
} else if (this.throttleHoldTime > 3.0) {
  deployScale = 0.8;
}

baseDeploy = ERS_DEPLOY_BASE_KW * throttle * deployScale;
```

## 7. Testing Recommendations

### 7.1 Test Scenarios

1. **Keyboard Full Lap:**
   - Monza, 1 lap, full throttle whenever possible
   - Measure battery at start/finish
   - Target: 40-60% remaining

2. **Analog Control Full Lap:**
   - Same test with wheel/pedals
   - Should see better energy management naturally
   - Target: 50-70% remaining

3. **Strategic Driving:**
   - Lift slightly on 2 longest straights
   - Target: 70-85% remaining

4. **Qualifying Mode:**
   - Use overtake button liberally
   - Target: 0-20% remaining (full deployment)

### 7.2 Metrics to Track

- Battery % at end of lap
- Number of overtake button presses
- Lap time comparison (with/without ERS)
- Player feedback on "feel" and strategy

## 8. Conclusion

The current ERS system is technically accurate but doesn't account for the limitations of keyboard input. By reducing base deployment, adding duration-based scaling, and emphasizing manual overtake usage, we can create a more strategic and realistic energy management experience that works well for all input methods.

The goal is not perfect realism, but rather **believable gameplay** that encourages strategic thinking without frustrating players with constant battery depletion.

**Priority:** Medium - affects gameplay balance but not core functionality
**Effort:** Low - parameter tuning and simple logic additions
**Impact:** High - significantly improves racing experience
