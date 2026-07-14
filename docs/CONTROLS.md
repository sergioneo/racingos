# F1 Simulator Controls

## Keyboard Controls

### Driving
| Action | Key | Notes |
|--------|-----|-------|
| Throttle | W / ↑ | |
| Brake / Reverse | S / ↓ | |
| Steer Left | A / ← | |
| Steer Right | D / → | |
| Clutch (race start) | Left Ctrl | Hold for launch control |
| Manual ERS / Override | E | Replaces DRS (2026 regs) |
| Pit Limiter | Q | Toggle pit lane speed limiter |
| Boost / Attack Mode | Left Shift | Temporary power boost |
| Handbrake | Space | |
| Reset Car | Hold R (1 sec) | Returns to track if stuck |

### Cameras
| Action | Key |
|--------|-----|
| Cycle Camera | C |
| Look Back | F (hold) |
| Rear Camera | Z (hold) |
| Toggle HUD | V |
| Timing Tower | Tab |
| Free Camera | Alt+C |

### Audio
| Action | Key |
|--------|-----|
| Mute / Unmute | Shift+M |
| Volume Down / Up | - / = |

### Session Controls
| Action | Key |
|--------|-----|
| Pause | ESC |
| Flashback | Backspace |
| Start Race | L | When at grid, stopped, in 'waiting' state |
| Return to Garage | Ctrl+G |

### MFD (Multi-Function Display)
| Action | Key |
|--------|-----|
| Open/Close MFD | M |
| Navigate Up | ↑ |
| Navigate Down | ↓ |
| Navigate Left | ← |
| Navigate Right | → |
| Confirm/Select | Enter |
| Back/Close | ESC | Closes MFD if open, otherwise pauses |

**MFD Pages:**
- **Strategy**: Tire compound, fuel, pit strategy
- **Car**: Brake bias, differential, engine mode, ERS settings
- **Telemetry**: Tire temps, battery, sector times, damage
- **Race Director**: Penalties, flags, incidents

## Gamepad Controls (PS5 / Xbox)

### Driving
| Action | PS5 | Xbox |
|--------|-----|------|
| Steering | Left Stick | Left Stick |
| Throttle | R2 | RT |
| Brake | L2 | LT |
| Clutch | L1 | LB |
| ERS Deploy | X | A |
| Pit Limiter | Square | X |
| Camera Cycle | R1 | RB |
| Look Back | R3 (hold) | Right Stick (hold) |

### MFD
| Action | PS5 | Xbox |
|--------|-----|------|
| Open/Close MFD | Touchpad | View Button |
| Navigate | D-Pad | D-Pad |
| Confirm | X | A |
| Back | Circle | B |

### Session
| Action | PS5 | Xbox |
|--------|-----|------|
| Pause | Options (short press) | Menu (short press) |
| Reset Car | Options (hold 1s) | Menu (hold 1s) |
| Return to Garage | Triangle (hold 1s) | Y (hold 1s) |
| Retire | Circle (hold 2s) | B (hold 2s) |
| Unstuck | L3 | Left Stick Click |

## Wheel Support

Basic support for Logitech, Fanatec, Thrustmaster:

| Action | Input |
|--------|-------|
| Steering | Wheel |
| Throttle | Pedal |
| Brake | Pedal |
| Clutch | Pedal (if available) |
| ERS Deploy | Right paddle / Button 0 |
| Pit Limiter | Left paddle / Button 1 |
| Camera | D-pad / Button 2 |
| MFD | Button 3 |

## Debug Controls (Development)

### Visual Debug
| Action | Key |
|--------|-----|
| Toggle Debug Overlay | Ctrl+D |
| AI State | Ctrl+A |
| Racing Line | Ctrl+L |
| Corridor | Ctrl+T |
| Physics Vectors | Ctrl+P |
| Collision Debug | Ctrl+W |
| Barrier Debug | Ctrl+B |

### Simulation Control
| Action | Key |
|--------|-----|
| Slow Motion | Ctrl+[ |
| Fast Forward | Ctrl+] |
| Pause Simulation | Ctrl+Space |
| Advance Frame | Ctrl+. |
| Spawn Debug Car | Ctrl+N |

### Development
| Action | Key |
|--------|-----|
| Save Telemetry | Ctrl+S |
| Reload Config | Ctrl+Shift+L |
| Toggle Profiler | Ctrl+Shift+P |
| Hot Reload Track | Ctrl+Shift+T |
| Reset AI Grid | Ctrl+Shift+R |
| Instant Replay | Ctrl+Backspace |
| Restart Session | Ctrl+R |

## Notes

### 2026 Regulations
- **No DRS**: Removed per 2026 F1 regulations
- **Manual ERS**: Replaces DRS functionality with driver-controlled energy deployment
- **Active Aero**: Managed automatically by car setup

### Haptics (Gamepad)
- Kerbs: 0.20 intensity
- Wheel lock: 0.35
- Wheelspin: 0.30
- Gear shift: 0.10
- Collision: 0.8-1.0
- Surface transitions: 0.25

### Differences from F1 Games
- **L for race start**: This simulator uses L to trigger the start sequence when positioned at grid (F1 games use automatic start)
- **No dedicated overtake button**: ERS deploy serves similar purpose
- **Simplified MFD**: Fewer pages than official F1 games

### Accessibility
- All controls are remappable via code (input.js)
- Adjustable deadzones in code
- No in-game remapping UI yet (planned)

## Troubleshooting

**Gamepad not working?**
- Ensure gamepad is connected before loading the page
- Press any button to activate
- Check browser gamepad permissions

**MFD not opening?**
- Press M (keyboard) or Touchpad/View (gamepad)
- ESC closes MFD if open

**Can't start race?**
- Position car at starting grid
- Come to complete stop
- Press L (when "PRESS [L] TO START" appears)
- Wait for lights sequence
