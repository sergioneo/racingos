# Speed Tests

These scenarios test maximum speed capabilities on various circuits.

## Tests

### Monza Main Straight
**File:** `monza-main-straight.js`

Tests top speed on Monza's main straight starting from Parabolica exit.
- **Expected speed:** 330-355 km/h
- **Track:** Monza
- **Start:** Waypoint 500 (Parabolica exit/run onto the main straight)
- **Duration:** 18 seconds
- **Checks:** low-drag aero active at top speed, ERS deploys above 280 km/h

### Baku Long Straight  
**File:** `baku-long-straight.js`

Tests maximum speed on Baku's main straight.
- **Expected speed:** 330-360 km/h
- **Track:** Baku
- **Start:** Waypoint 940 (run onto the main straight)
- **Duration:** 16 seconds

### Vegas Strip Straight
**File:** `vegas-strip-straight.js`

Tests top speed on Las Vegas Strip circuit.
- **Expected speed:** 325-360 km/h
- **Track:** Vegas
- **Start:** Waypoint 800 (run onto the Strip straight)
- **Duration:** 16 seconds

## Running Tests

```bash
# Run all speed tests
node test/runner.js speed/

# Run specific test
node test/runner.js speed/monza-main-straight

# Run with JSON output
node test/runner.js speed/ --output speed-results.json

# Run on specific track
node test/runner.js --track monza speed/
```

## Measuring Maximum Speed

The tests check if cars reach realistic top speeds:
- **Monza:** 330-355 km/h (low downforce)
- **Baku:** 330-360 km/h (main straight)
- **Vegas:** 325-360 km/h (Strip straight)

Speeds are measured via `car.maxSpeed` or `car.physics.getSpeedKmh()`.

## Expected Results

These tests validate:
1. Cars reach realistic top speeds for each circuit
2. Cars maintain control at high speed
3. No crashes or track limits violations
4. Aerodynamic drag model is realistic
5. Engine power output is correct
