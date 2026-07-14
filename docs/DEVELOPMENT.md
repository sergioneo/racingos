# RacingOS - 3D Edition

Realistic 3D open-wheel racing simulator built with Three.js and custom physics engine. Features true first-person cockpit view with full 3D graphics.

## Features

### 3D Graphics
- **True 3D rendering** with Three.js
- **First-person cockpit view** - see the track from driver's perspective
- Realistic lighting with shadows
- Detailed race car model with:
  - Chassis, nose cone, front/rear wings
  - Cockpit with driver helmet
  - Four rotating wheels with steering
  - Authentic team liveries

### Physics Engine
Custom-built 3D physics simulation featuring:

- **Engine**: 1000 HP hybrid power unit
  - Realistic torque curve
  - 8-speed automatic gearbox (4,000 - 15,000 RPM)
  - Proper gear ratios and final drive

- **Aerodynamics**:
  - Downforce: 20,000 N at 250 km/h (increases with v²)
  - Drag coefficient: 0.9
  - Front/rear downforce distribution

- **Tire Model**:
  - Pacejka magic formula for lateral grip
  - Load-sensitive friction (μ = 1.85)
  - Slip angle calculations
  - Weight transfer simulation

- **Vehicle Dynamics**:
  - 798 kg mass with proper inertia
  - 3.6m wheelbase
  - Weight transfer under acceleration/braking
  - Realistic steering response

### Camera Views

Press **C** to cycle through:

1. **Cockpit View** (default): driver-seat view with reduced head shake and better forward visibility

2. **TV Pod**: stable roll-hoop onboard camera for competitive driving

3. **Chase Cam**: third-person follow camera with extra corner-entry visibility

### Controls

#### Keyboard
- **W/↑**: Throttle
- **S/↓**: Brake/Reverse
- **A/←**: Steer left
- **D/→**: Steer right
- **Space**: Handbrake
- **E**: ERS / Override deploy
- **Q**: Pit limiter
- **Shift**: Boost / Attack mode
- **Ctrl**: Clutch (race start)
- **C**: Cycle camera
- **M**: Open MFD (Multi-Function Display)
- **R**: Reset car (hold 1 second)

#### Gamepad
Full support for PlayStation 5, Xbox, and racing wheels with automatic detection.

## Getting Started

### Prerequisites
- Node.js 16+ 
- npm or yarn

### Installation

```bash
# Clone the repository
git clone <repository-url>
cd racingos-3d

# Install dependencies
npm install

# Start development server
npm run dev
```

### Headless Mode

Run AI simulations without graphics for testing and benchmarking:

```bash
# Single car benchmark
node headless.js --track monza --aiCount 1 --maxLaps 3 --benchmarkMode true

# Multi-car race
node headless.js --track monza --aiCount 10 --maxLaps 5

# Full grid
node headless.js --track monza --aiCount 20 --maxLaps 5
```

## Project Structure

| File/Directory | Description |
|----------------|-------------|
| `ai/` | AI system: racing-line generation, driver registry, controller, avoidance/recovery |
| `racing-line-optimizer.js` | Iterative racing line optimization |
| `physics.js`, `physics/` | RaceCar physics, constants, tire compounds, damage profiles |
| `game.js`, `game/` | Main game orchestration, AI setup, collisions, team textures |
| `headless.js` | Headless simulator for AI testing |
| `circuit-loader.js`, `track/` | Circuit parsing, barriers, runoff, track mesh |
| `environment-renderer.js`, `environment/` | Environment rendering (buildings, grandstands, etc.) |
| `pit-lane.js`, `pit/` | Pit lane model and rendering |
| `track.js` | Track surface detection and elevation |
| `input.js` | Keyboard/gamepad input handling |
| `camera.js` | Camera system |
| `hud.js` | HUD overlay |
| `circuits/` | 24 circuit definitions (GeoJSON format) |

## AI System

The AI uses a two-pillar architecture:

### Pillar 1: Racing Line
Computes optimal path and speed profile around the circuit.

- Generates outside-inside-outside cornering lines
- Iterative optimization for lap time
- 3-pass speed profile (cornering limit, braking, acceleration)
- Pre-computed lines stored in `circuits/{trackId}-optimized.json`

### Pillar 2: Racecraft
Handles decision-making for overtaking, defending, and race situations.

- Overtaking state machine
- Defensive positioning
- Mistake system (lockups, oversteer, etc.)
- ERS deployment strategy
- 24 drivers with unique personalities

## Circuits

24 circuits included:
- austin, bahrain, baku, barcelona, budapest, imola, jeddah, lusail
- melbourne, mexico, miami, monaco, montreal, monza, saopaulo, shanghai
- silverstone, singapore, spa, spielberg, suzuka, vegas, yasmarina, zandvoort

## License

This project is open source. See LICENSE file for details.

## Contributing

Contributions are welcome! Please read CONTRIBUTING.md for guidelines.

## Acknowledgments

Built with Three.js, Vite, and custom physics/AI systems.
