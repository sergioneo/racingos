# AI Behavior Testing Framework

Deterministic scenario-based testing for AI drivers and physics in RacingOS.

## Overview

This framework allows you to define specific racing scenarios (e.g., "car being overtaken on straight makes defensive move") with controlled initial conditions, run the simulation deterministically, and verify expected behaviors through assertions.

## Quick Start

```bash
# Run all tests
node test/runner.js

# Run specific test pattern
node test/runner.js overtaking

# Run with JSON output
node test/runner.js --output results.json

# Run on specific track
node test/runner.js --track monza overtaking/defensive
```

## Writing Tests

### Basic Scenario Structure

```javascript
import { scenario, pos } from '../../scenario-builder.js';
import * as assert from '../../assertions.js';

export default scenario('Test name')
  .description('What this test verifies')
  .track('monza')  // Circuit ID
  .cars([
    {
      code: 'HAM',
      name: 'Lewis Hamilton',
      team: 'Mercedes',
      position: pos.waypoint(300, 0),  // Waypoint index + lateral offset
      speed: 320,  // km/h
      personality: { 
        aggressiveness: 0.7, 
        skillLevel: 0.9 
      }
    },
    // ... more cars
  ])
  .duration(5.0)  // seconds
  .seed(42)  // For determinism
  .assertions([
    // Assertion functions
    ({ cars, positions, events, results, telemetry }) => {
      // Return true if assertion passes
      return true;
    }
  ]);
```

### Position Specification

```javascript
// By waypoint index (0 = start/finish line)
pos.waypoint(300, 0)        // On racing line at waypoint 300
pos.waypoint(300, -2.5)     // 2.5m to left of racing line
pos.waypoint(300, 1.5)      // 1.5m to right of racing line

// By absolute coordinates
pos.coords(x, z, angle)

// By distance along track
pos.distance(1500, 0)       // 1500m from start, on racing line
```

### Car Configuration

```javascript
{
  code: 'HAM',              // Driver code (3 letters)
  name: 'Lewis Hamilton',   // Full name
  team: 'Mercedes',         // Team name
  position: pos.waypoint(100, 0),
  speed: 300,               // Initial speed in km/h
  tireCompound: 'MEDIUM',  // SOFT, MEDIUM, HARD
  fuel: 50,                // Fuel load (kg)
  personality: {
    skillLevel: 0.9,        // 0.0 to 1.0
    aggressiveness: 0.7,    // 0.0 to 1.0
    brakingConfidence: 0.85,
    // ... other personality traits
  }
}
```

## Assertion Helpers

### Overtaking & Defense

```javascript
// Check if car attempted an overtake
assert.overtakeAttempted(cars, 'VER')

// Check if overtake was completed
assert.overtakeComplete(cars, 'VER', 'HAM')

// Check if car made defensive move
assert.defensiveMove(cars, 'HAM', 1.5)  // min 1.5m lateral offset

// Check overtake state
assert.overtakeState(cars, 'VER', 'committing')
```

### Position & Speed

```javascript
// Check if car is on racing line
assert.onRacingLine(cars, 'HAM', 3.0)  // within 3m

// Check speed range
assert.speedInRange(cars, 'HAM', 200, 350)

// Check if car is on track
assert.onTrack(cars, 'HAM')

// Check lateral offset
assert.lateralOffset(cars, 'HAM', [-3, 3])  // range
assert.lateralOffset(cars, 'HAM', 0)         // specific value
```

### Collisions

```javascript
// No car-to-car collisions
assert.noCollisions(events, 'HAM')

// Wall hits below threshold
assert.wallHitsBelow(results, 'HAM', 2)

// Car collisions below threshold
assert.carCollisionsBelow(results, 'HAM', 1)
```

### Race Position

```javascript
// Check specific position
assert.position(cars, positions, 'HAM', 1)  // P1

// Check if ahead of another driver
assert.aheadOf(cars, positions, 'HAM', 'VER')
```

### Physics

```javascript
// Braking distance validation
assert.brakingDistance(telemetry, 'HAM', 300, 100, 180)  // 300->100 km/h within 180m

// Max deceleration (G-force)
assert.maxDeceleration(telemetry, 'HAM', 6.0)  // under 6G

// Max acceleration
assert.maxAcceleration(telemetry, 'HAM', 2.0)  // under 2G
```

### AI State

```javascript
// Car alongside detection
assert.carAlongside(cars, 'HAM', 'left')   // or 'right', 'either'

// Distance to car ahead
assert.closestAheadDistance(cars, 'HAM', 20)  // within 20m

// Distance to car behind
assert.closestBehindDistance(cars, 'HAM', 15)
```

### Lap Times

```javascript
// Best lap time below threshold
assert.lapTimeBelow(results, 'HAM', 80.0)  // under 80 seconds

// Completed minimum laps
assert.completedLaps(results, 'HAM', 3)
```

### Custom Assertions

```javascript
assert.assert('Custom description', ({ cars, positions, events, results, telemetry }) => {
  const ham = cars.find(c => c.driverCode === 'HAM');
  return ham.physics.getSpeedKmh() > 300;
})
```

### Scripted Physics Inputs

Physics validation scenarios can override driver inputs while still using the normal scenario runner.
If `steer` is omitted, the AI keeps line-following steering and the script only overrides the fields provided.
If `steer` is supplied, the script fully replaces the AI input for that tick.
Use `scriptedInputMode: 'replace'` for pure physics tests; in that mode the AI update is skipped entirely so
AI side effects such as aero-mode selection do not leak into the test.

```javascript
.cars([
  {
    code: 'KNA',
    position: pos.waypoint(940, 0),
    speed: 200,
    scriptedInputs: {
      throttle: 1,
      brake: 0,
      overtake: true,
      boost: true,
    },
  },
])
```

For hard black-box tests, use telemetry helpers such as:

```javascript
assert.speedIntervalInRange(telemetry, 'KNA', 200, 300, {
  time: [4.5, 9.0],
  averageG: [0.3, 0.7],
})
```

## Scenario Builder API

### `.track(trackId)`
Set the circuit. Available tracks: monza, silverstone, spa, monaco, etc. (24 total)

### `.cars(carConfigs)`
Define cars in the scenario.

### `.duration(seconds)`
How long to run the simulation.

### `.until(conditionFn, description)`
Alternative to duration - run until condition is met.

```javascript
.until(
  ({ positions }) => positions[0].driverCode === 'VER',
  'VER takes the lead'
)
```

### `.seed(value)`
Random seed for deterministic results. Same seed = same outcome.

### `.weather(type)`
Weather conditions: 'clear', 'light_cloud', 'light_rain', 'heavy_rain', 'dynamic'

### `.deterministic(enabled)`
Enable/disable deterministic mode (default: true).

### `.checkpoints([...])`
Mid-simulation assertions.

```javascript
.checkpoints([
  {
    atTime: 2.5,  // Check at 2.5 seconds
    description: 'HAM should have reacted by now',
    assert: ({ cars }) => cars[0].ai.closestBehindDist < 20
  }
])
```

## Determinism

Tests are fully deterministic when:
1. `.seed()` is set (or default 12345 is used)
2. `.deterministic(true)` (default)
3. Weather is set to static type (not 'dynamic')
4. All car personalities are explicitly defined

Same seed + same code = identical results every run.

## Test Organization

```
test/
  scenarios/
    overtaking/       # Overtaking and defensive maneuvers
    cornering/        # Racing line and cornering behavior
    physics/          # Physics validation (braking, acceleration)
    recovery/         # Off-track recovery
```

## CLI Options

```
node test/runner.js [pattern] [options]

Arguments:
  pattern              Filter tests by file path pattern

Options:
  --output, -o FILE    Write JSON report
  --track, -t TRACK    Override track for all tests
  --verbose, -v        Verbose output with stack traces
  --help, -h           Show help
```

## JSON Report Format

```json
{
  "summary": {
    "passed": 4,
    "failed": 0,
    "total": 4
  },
  "results": [
    {
      "name": "Defensive move on straight",
      "description": "...",
      "file": "overtaking/defensive-straight",
      "track": "monza",
      "passed": true,
      "duration": 3.0,
      "assertions": [
        {
          "description": "HAM makes defensive move",
          "passed": true
        }
      ],
      "results": [ /* race results */ ],
      "events": [ /* collision events, etc */ ]
    }
  ],
  "timestamp": "2024-01-20T10:30:00.000Z"
}
```

## Example Tests

See `test/scenarios/` for examples:
- `overtaking/defensive-straight.js` - Defensive driving
- `overtaking/inside-overtake.js` - Overtaking attempt
- `cornering/racing-line-adherence.js` - Racing line following
- `physics/braking-performance.js` - Physics validation

## Tips

1. **Start simple**: Begin with single-car scenarios to validate physics
2. **Use waypoints**: Position cars using waypoints for track-relative placement
3. **Set seeds**: Always use `.seed()` for reproducible tests
4. **Check telemetry**: Use telemetry data for detailed assertions about car behavior over time
5. **Iterate quickly**: Tests run 10-30x realtime, so iteration is fast

## Debugging Failed Tests

1. Run with `--verbose` flag for stack traces
2. Check assertion descriptions to see what failed
3. Add temporary console.log in assertions to inspect values
4. Use JSON output to analyze full telemetry: `node test/runner.js --output debug.json mytest`
5. Reduce duration and add checkpoints to isolate when behavior diverges

## Integration with Development

Run tests before committing AI or physics changes:

```bash
# Quick sanity check
node test/runner.js

# Full test with report
node test/runner.js --output test-results.json
```

Add to git hooks or CI pipeline for regression prevention.

## Replay Viewer

Visualize test executions with the interactive replay viewer:

```bash
# Generate test output with replay data
node test/runner.js overtaking/defensive-straight --output replay.json

# Open the viewer
open test/replay-viewer.html
# Then drag replay.json onto the viewer or use "Load Test Results"
```

Or use the helper script:
```bash
./test/view-replay.sh overtaking/defensive-straight
```

### Viewer Features

- **Track Visualization**: Barriers and track layout rendered from test data
- **Car Animation**: Smooth playback of car positions with trails
- **AI State Display**: Real-time display of:
  - Overtake state (following, committing, alongside, completing)
  - Lateral offset (defensive moves shown as colored lines)
  - Closest car distances (ahead/behind)
  - Car alongside detection
- **Interactive Controls**:
  - Play/pause (Space)
  - Frame stepping (Arrow keys)
  - Timeline scrubbing
  - Speed control (0.1x to 5x)
  - Pan and zoom (drag and scroll)
  - Click cars to select and view detailed AI state
- **Test Results**: Assertion pass/fail status displayed

### What to Look For

**Defensive Moves:**
- Orange/blue lines show lateral offset from racing line
- "DEFEND" badge appears when offset > 0.5m
- Watch LVO move left/right to block MSI

**Overtaking:**
- Overtake state changes from "following" → "committing" → "alongside"
- Speed differential and gap closing

**AI Awareness:**
- "SIDE" badge when car detected alongside
- Closest ahead/behind distances update in real-time
