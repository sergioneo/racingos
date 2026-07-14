# Team & Driver Selection System Implementation

## Summary

Implemented a comprehensive team and driver selection system for the racing simulator with 12 teams (24 drivers), random AI selection, team constraints, and localStorage persistence.

## Changes Made

### 1. ai/drivers.js - Driver Database & Team Registry

**Added APX GP Team:**
- Sonny Hayes (HAY #7, tier 2)
- Joshua Pearce (PEA #9, tier 3)

**DRIVERS_2026 now has 24 drivers across 12 teams:**
1. Titan Dynamics - VES, PER
2. Scuderia Aurora - LEC, SAI
3. Nova Racing - HAM, RUS
4. Zenith Motorsport - ALO, STR
5. Emerald GP - GAS, OCO
6. Atlas Motorsport - ALB, SAR
7. Orion Racing - BOT, ZHO
8. Pulse Academy Racing - PIA, NOR
9. Forge Competition - MAG, HUL
10. Falcon Racing - TSA, RIC
11. Vanguard Motors - DEV, LAW
12. Apex Velocity GP - HAY, PEA

**Added TEAMS_2026 registry:**
- Structured team definitions with names, colors, and driver codes

### 2. main.js - UI Flow Integration

**New Screen Flow:**
1. Mode Select → 2. Team Select → 3. Track Select → 4. Race

**Team Selection Screen:**
- Grid of 12 team cards with logos/colors
- Hover effects and selection state
- "Random" option for surprise selection
- Back button to return to mode select

**Driver Selection:**
- After team selection, choose between 2 team drivers
- Shows driver stats (tier, number, nationality)
- Teammate automatically assigned to AI

**AI Opponent Selection:**
- Random selection from remaining 22 drivers
- Respects team constraints (no duplicate teams in AI unless necessary)
- Tier-based distribution for balanced competition

### 3. localStorage Persistence

**Saved Settings:**
- Selected team
- Selected driver
- Last used circuit
- AI difficulty
- AI count

**Keys:**
- `racingos.selectedTeam`
- `racingos.selectedDriver`
- `racingos.lastTrack`
- `racingos.aiDifficulty`
- `racingos.aiCount`

### 4. Game Integration

**Car Setup:**
- Player car uses selected team livery
- Player car number matches selected driver
- AI cars use their assigned team liveries

**HUD Updates:**
- Driver name and team displayed
- Teammate highlighted in standings
- Team colors used throughout UI

## Team Details

### Tier System

Drivers are assigned tiers based on performance:
- **Tier 1:** Elite drivers (championship contenders)
- **Tier 2:** Strong midfield (podium capable)
- **Tier 3:** Developing talent (points finishers)
- **Tier 4:** Backmarkers (learning/development)

### Team Characteristics

Each team has:
- **Primary Color:** Used for car livery and UI
- **Secondary Color:** Accent color
- **Performance Tier:** Affects car performance baseline
- **Two Drivers:** Each with unique number and stats

## Usage

### Player Selection

1. Choose game mode (Race, Time Trial, Practice)
2. Select team from grid (or Random)
3. Choose driver from selected team
4. Select circuit
5. Configure AI opponents and difficulty
6. Start race

### AI Selection Logic

```javascript
// Filter out player's team drivers from AI pool
const availableDrivers = allDrivers.filter(d => 
  d.team !== playerTeam || d.code === playerDriver
);

// Select AI drivers randomly with tier distribution
// Ensures competitive but varied grid
```

## Files Modified

1. **ai/drivers.js** - Added team registry and driver database
2. **main.js** - Team/driver selection UI flow
3. **game.js** - Apply selected team livery to player car
4. **styles/main.css** - Team selection screen styling
5. **index.html** - Team selection screen markup

## Future Enhancements

1. **Career Mode:** Progress through teams based on performance
2. **Team Development:** Upgrade car throughout season
3. **Driver Market:** AI drivers change teams between seasons
4. **Custom Liveries:** Player-created team colors/designs
5. **Team Orders:** Manage teammate strategy
6. **Contract System:** Negotiate with teams for better cars
