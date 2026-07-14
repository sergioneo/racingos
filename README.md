# RacingOS

Open-source motorsport simulation platform for realistic racing, AI research, and customizable racing experiences.

RacingOS is a browser-first racing simulation framework focused on realism, extensibility, and experimentation. It combines vehicle physics, racing AI, procedural track systems, and simulation tooling into a modular platform capable of powering competitive racing experiences, research environments, and future motorsport applications.

Built with modern web technologies and designed to run both visually and headlessly.

---

<p align="center">
Realistic physics • AI racing • Browser rendering • Headless simulation
</p>

<p align="center">
<strong>▶ Play it now: <a href="https://racingos.netlify.app">racingos.netlify.app</a></strong>
</p>

---

## Why RacingOS?

Most racing projects focus on building a game.

RacingOS focuses on building a platform.

The goal is to create a flexible motorsport operating system where physics, AI, tracks, environments, and race systems can evolve independently while remaining highly configurable.

RacingOS is designed for:

- racing simulations
- AI research
- autonomous driving experiments
- multiplayer experiences
- custom motorsport projects
- educational tools
- future racing products

---

# Features

## Vehicle Simulation

High-speed motorsport physics designed around believable behavior rather than arcade shortcuts.

Features:

- load-sensitive tire grip with Pacejka model
- aerodynamic downforce (20,000 N at 250 km/h)
- drag modeling with DRS support
- friction circle behavior
- weight transfer simulation
- slip angle calculations
- traction limitations
- component-based damage system
- surface-dependent grip (asphalt, kerb, grass, gravel)
- ERS energy recovery system
- gamepad and keyboard support
- realistic steering and braking interactions

Current focus:

- modern high-downforce open-wheel cars
- 2026-style hybrid regulations
- browser performance

---

## AI Racing Stack

RacingOS includes a modular AI system designed for racecraft rather than simple waypoint following.

AI capabilities:

- launch behavior and race starts
- solo driving with optimal racing lines
- overtaking with state machine (following → committing → alongside → completing)
- defensive positioning
- pit entry and exit
- recovery states for off-track incidents
- wall avoidance and barrier awareness
- corridor-aware pathing
- racing line blending and adaptation
- dynamic target shaping
- confidence-based throttle control
- performance scaling by driver tier
- mistake system (lockups, oversteer, wide exits)

AI supports:

- visual races with 20+ opponents
- telemetry generation
- stress testing
- headless execution at 10-30x realtime

---

## Track System

Tracks are processed from GeoJSON layouts and enriched with simulation metadata.

Generated systems include:

- procedural racing lines with optimization
- 3-pass speed profiles (cornering limit, braking, acceleration)
- wall risk analysis
- runoff area generation
- pit lane modeling with entry/exit
- sector generation
- overtaking zones
- AI metadata and waypoints
- barrier placement (Armco, SafeBarrier, TireWall, Concrete)
- track-specific tuning

Supported track styles:

- permanent circuits (18 tracks)
- street circuits (6 tracks)
- fictional layouts

**24 circuits included:** austin, bahrain, baku, barcelona, budapest, imola, jeddah, lusail, melbourne, mexico, miami, monaco, montreal, monza, saopaulo, shanghai, silverstone, singapore, spa, spielberg, suzuka, vegas, yasmarina, zandvoort

---

## Environment

Track environments include:

- pit buildings with team garages
- grandstands and spectator areas
- barrier systems with realistic physics
- sponsor placement (fictional brands)
- environment props and details
- procedural buildings
- lighting systems
- weather integration (clear, overcast, rain)

---

## Headless Simulation

Run races without rendering graphics for AI development and testing.

Useful for:

- AI tuning and iteration
- regression testing
- telemetry analysis
- performance experiments
- large simulation batches
- CI/CD integration

Run:

```bash
node headless.js --track monza --aiCount 10 --maxLaps 5
```

Example output:

```
Lap: 2
Speed: 291 km/h
Position: P4
Wall Hits: 0
Recovery Events: 0
Best Lap: 1:32.456
```

---

# Architecture

```
GeoJSON Track
      ↓
Track Processing (circuit-loader.js)
      ↓
Racing Line Generation (ai/racing-line.js)
      ↓
Speed Profile Generation (3-pass algorithm)
      ↓
AI Decision Layer (ai/controller.js)
      ↓
Vehicle Controller (physics.js)
      ↓
Renderer / Headless Runtime
```

---

# Tech Stack

- **JavaScript** (ES modules)
- **Three.js** (3D rendering)
- **WebGL** (graphics)
- **Node.js** (headless mode)
- **GeoJSON** (track format)
- **Vite** (build tool)
- **Browser APIs** (Gamepad, Audio, etc.)

---

# Project Structure

```
├── ai/
│   ├── controller.js          # Main AI driver logic
│   ├── racing-line.js         # Racing line generation
│   ├── avoidance.js           # Overtaking and collision avoidance
│   ├── recovery.js            # Off-track recovery
│   ├── drivers.js             # Driver database (24 drivers, 12 teams)
│   └── waypoints.js           # Waypoint utilities
│
├── physics/
│   ├── constants.js           # Physics constants
│   └── collision-response.js  # Collision physics
│
├── physics.js                 # RaceCar class and core physics
├── game.js                    # Main game orchestration
├── game/
│   ├── ai-setup.js           # AI initialization
│   ├── collisions.js         # Collision detection
│   ├── racing-line-visualization.js
│   └── team-textures.js      # Team livery system
│
├── track/
│   ├── barriers.js           # Barrier generation
│   ├── mesh.js               # Track mesh creation
│   ├── runoff.js             # Runoff area generation
│   └── runoff-plan.js        # Runoff planning
│
├── environment/
│   ├── buildings.js          # Procedural buildings
│   └── zones.js              # Environment zones
│
├── pit/
│   └── markers.js            # Pit lane markers
│
├── circuits/                 # 24 circuit GeoJSON files
├── headless.js              # Headless simulation runner
├── racing-line-optimizer.js # Offline line optimization
├── input.js                 # Input handling (keyboard/gamepad/wheel)
├── camera.js                # Camera system
├── hud.js                   # HUD overlay
└── environment-renderer.js  # Environment rendering
```

---

# Getting Started

Clone:

```bash
git clone https://github.com/sergioneo/racingos.git
cd racingos
```

Install:

```bash
npm install
```

Start development server:

```bash
npm run dev
```

Open:

```
http://localhost:5173
```

## Headless Mode

```bash
# Quick benchmark (single car, Monza)
node headless.js --track monza --aiCount 1 --maxLaps 3 --benchmarkMode true

# Multi-car race
node headless.js --track monza --aiCount 10 --maxLaps 5

# Full grid
node headless.js --track monza --aiCount 20 --maxLaps 5

# Save results
node headless.js --track monza --aiCount 5 --maxLaps 3 --output results.json
```

---

# Controls

## Controller (PS5/Xbox)

| Action | PS5 | Xbox |
|----------|-----|------|
| Steering | Left Stick | Left Stick |
| Throttle | R2 | RT |
| Brake | L2 | LT |
| ERS Deploy | X | A |
| Pit Limiter | Square | X |
| Clutch | L1 | LB |
| Camera | R1 | RB |
| Look Back | R3 | Right Stick |
| MFD | Touchpad | View |
| Pause | Options | Menu |

## Keyboard

| Action | Input |
|----------|----------|
| Steering | A / D or Arrow Keys |
| Throttle | W or ↑ |
| Brake | S or ↓ |
| ERS Deploy | E |
| Pit Limiter | Q |
| Boost | Shift |
| Clutch | Ctrl |
| Handbrake | Space |
| Camera | C |
| Look Back | F |
| Mute | Shift+M |
| MFD | M |
| Pause | Esc |
| Reset Car | R (hold 1s) |

### Debug Controls (Ctrl/Alt)

| Action | Input |
|----------|----------|
| Debug Overlay | Ctrl+D |
| AI State | Ctrl+A |
| Racing Line | Ctrl+L |
| Corridor | Ctrl+T |
| Physics Vectors | Ctrl+P |
| Slow Motion | Ctrl+[ |
| Fast Sim | Ctrl+] |
| Free Camera | Alt+C |

---

# Philosophy

RacingOS is built around three principles:

## Realism

Cars should behave plausibly and reward proper driving technique.

Not every behavior should maximize lap time.

Some should maximize authenticity.

## Extensibility

Physics systems, AI, tracks, environments, and gameplay systems should remain modular and replaceable.

## Experimentation

RacingOS should be useful beyond games.

Examples:

- AI development
- racing research
- simulation studies
- autonomous systems
- browser-based experimentation

---

# Current Status

RacingOS is actively evolving.

Current development areas:

- AI racecraft improvements
- weather systems
- replay systems
- telemetry tools
- larger AI grids
- pit strategy systems
- optimization work

---

# Roadmap

Planned features:

- dynamic weather with track evolution
- tire compound strategy
- safety car systems
- multiplayer architecture
- spectator tools
- replay editor
- career mode systems
- AI learning systems
- telemetry dashboard
- VR support

---

# Acknowledgements

RacingOS builds upon several open-source projects and community contributions.

## Circuit Data

Track layouts were originally derived from:

https://github.com/bacinger/f1-circuits

The original data has been significantly modified and extended for RacingOS, including:

- track processing pipeline
- AI metadata generation
- racing-line generation
- speed profiling
- barrier systems
- pit lane modeling
- environment integration

---

## Vehicle Assets

Vehicle assets were originally derived from:

https://github.com/rqphy/LightExperience

The model has been modified for use within RacingOS.

Changes include:

- rendering updates
- simulator integration
- performance optimization
- material changes
- branding cleanup and replacement
- asset restructuring

Please refer to included license files.

---

Open source projects make ambitious work possible ❤️

---

# Contributing

Contributions are welcome.

Areas that help:

- AI improvements
- track creation
- performance optimizations
- tools and utilities
- bug fixes
- environment assets
- physics tuning
- documentation

Open an issue or submit a PR.

See docs/DEVELOPMENT.md for technical documentation.

---

# Licensing Notes

Before public release:

- licensed branding removed
- sponsor assets replaced with fictional brands
- team IP removed
- third-party content attributed

See LICENSE for details.

---

# Disclaimer

RacingOS is an independent project and is not affiliated with Formula One, FIA, teams, manufacturers, or rights holders.

All trademarks belong to their respective owners.

Circuit names and layouts are used for descriptive purposes only.

---

## License

This project is open source. See LICENSE file for details.
