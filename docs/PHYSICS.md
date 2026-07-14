# RacingOS Physics Documentation

## Overview

This document describes the physics model used in the RacingOS simulator. The simulation uses a 2D rigid body model (in XZ plane) with 3D rendering, simulating realistic open-wheel race car dynamics including engine, drivetrain, aerodynamics, tires, and vehicle dynamics.

## Coordinate System

- **X axis**: Forward/backward (car's longitudinal axis)
- **Z axis**: Left/right (car's lateral axis)  
- **Y axis**: Up/down (height, gravity)
- **Angle**: Yaw rotation around Y axis (0 = facing +X, PI/2 = facing +Z)

## Car Specifications

Based on modern open-wheel regulations (simplified):

```javascript
MASS: 798 kg                 // Minimum weight including driver
WHEELBASE: 3.6 m             // Distance between axles
TRACK_WIDTH: 1.6 m           // Front track width
CG_HEIGHT: 0.25 m            // Center of gravity height
```

## 1. Engine & Drivetrain

### Torque Curve

The engine produces torque based on RPM following a simplified curve:

```javascript
// Torque increases linearly from 4000 to 8500 RPM
// Peak torque around 8500-10500 RPM
// Torque decreases linearly from 10500 to 15000 RPM
```

**Key Parameters:**
- **Idle RPM:** 4000
- **Peak Power RPM:** 10500
- **Max RPM:** 15000 (rev limiter)
- **Peak Power:** ~1000 HP (750 kW) combined ICE + ERS

### Gearbox

8-speed automatic transmission with realistic ratios:

```javascript
GEARS: [2.9, 2.2, 1.7, 1.4, 1.2, 1.0, 0.85, 0.75]  // Gear ratios
FINAL_DRIVE: 3.2                                      // Final drive ratio
```

**Shift Logic:**
- Upshift at 14,500 RPM
- Downshift at 6,000 RPM (with rev-matching)
- Automatic shifting with 0.15s shift time
- Torque interruption during shifts

### ERS (Energy Recovery System)

Hybrid power unit with energy deployment:

**Battery Specifications:**
- **Capacity:** 1.11 kWh (4 MJ usable per lap)
- **Max Deploy:** 350 kW (470 HP)
- **Max Harvest:** 150 kW under braking
- **Base Deploy:** 120 kW proportional to throttle

**Deployment Modes:**
- **Base:** Proportional to throttle input
- **Overtake:** Additional 80 kW when overtake button pressed
- **Boost:** Full 350 kW when boost active

**Harvesting:**
- Regenerative braking up to 150 kW
- Proportional to brake input
- Limited by battery state of charge

## 2. Aerodynamics

### Downforce

Downforce increases with the square of velocity:

```javascript
downforce = DOWNFORCE_COEFF * velocity²
```

**Parameters:**
- **DOWNFORCE_COEFF:** 0.32 (produces ~20,000 N at 250 km/h)
- **Distribution:** 45% front, 55% rear (adjustable via setup)
- **DRS Effect:** -25% drag, -15% downforce when active

**Downforce Components:**
- Front wing: 35% of total downforce
- Rear wing: 40% of total downforce  
- Floor/diffuser: 25% of total downforce

### Drag

Aerodynamic drag also scales with velocity squared:

```javascript
drag = DRAG_COEFF * velocity²
```

**Parameters:**
- **DRAG_COEFF:** 0.9 (total car CdA equivalent)
- **DRS Reduction:** -25% drag when DRS open

### Aero Balance

The center of pressure affects handling balance:

- **Forward CP:** More front grip, potential oversteer
- **Rearward CP:** More rear grip, potential understeer
- **Setup Adjustment:** Front/rear wing angles change balance

## 3. Tire Model

### Pacejka Magic Formula (Simplified)

Lateral force calculation:

```javascript
// Simplified Pacejka for lateral grip
slipAngle = atan(lateralVelocity / forwardVelocity)
grip = D * sin(C * atan(B * slipAngle - E * (B * slipAngle - atan(B * slipAngle))))
```

**Parameters:**
- **B (Stiffness):** 12.0
- **C (Shape):** 1.65
- **D (Peak):** 1.85 (peak friction coefficient)
- **E (Curvature):** 0.97

### Load Sensitivity

Grip coefficient decreases with vertical load:

```javascript
mu = MU_BASE - MU_LOAD_SENSITIVITY * (load - LOAD_NOMINAL)
```

**Parameters:**
- **MU_BASE:** 1.85 (at nominal load)
- **MU_LOAD_SENSITIVITY:** 0.00015 per Newton
- **LOAD_NOMINAL:** 3500 N per tire (static load)

### Longitudinal Grip

Traction and braking forces:

```javascript
// Traction limited by engine torque and tire grip
maxTraction = mu * verticalLoad * TRACTION_CIRCLE_FACTOR

// Braking force
brakeForce = BRAKE_POWER * brakeInput * brakeBias
```

**Parameters:**
- **BRAKE_POWER:** 25,000 N (max total braking force)
- **BRAKE_BIAS:** 0.58 (58% front, adjustable 55-62%)
- **TRACTION_CIRCLE_FACTOR:** 0.95 (combined grip reduction)

### Tire Compounds

Three dry compounds with different characteristics:

| Compound | Grip | Wear Rate | Optimal Temp |
|----------|------|-----------|--------------|
| SOFT     | 1.00 | 1.8x      | 95-105°C     |
| MEDIUM   | 0.97 | 1.0x      | 90-100°C     |
| HARD     | 0.94 | 0.6x      | 85-95°C      |

**Temperature Effects:**
- Grip peaks at optimal temperature
- Falls off 2% per 10°C outside optimal range
- Overheating (>120°C) causes rapid grip loss and wear

**Wear Effects:**
- Linear grip loss with wear (0.5% per 10% wear)
- Punctures possible at >90% wear

## 4. Vehicle Dynamics

### Weight Transfer

Longitudinal weight transfer under acceleration/braking:

```javascript
weightTransfer = (MASS * CG_HEIGHT / WHEELBASE) * longitudinalAccel
frontLoad = staticFrontLoad - weightTransfer
rearLoad = staticRearLoad + weightTransfer
```

Lateral weight transfer in corners:

```javascript
lateralTransfer = (MASS * CG_HEIGHT / TRACK_WIDTH) * lateralAccel
```

### Suspension

Simplified suspension model:

- **Spring Rate:** 150,000 N/m (front), 180,000 N/m (rear)
- **Damper Rate:** 12,000 N·s/m (bump), 18,000 N·s/m (rebound)
- **Anti-roll Bar:** 60,000 N·m/rad (front), 45,000 N·m/rad (rear)
- **Ride Height:** 30mm front, 70mm rear (affects aero)

### Steering

Ackermann-corrected steering geometry:

```javascript
// Inner wheel steers more than outer wheel
innerAngle = atan(WHEELBASE / (turnRadius - TRACK_WIDTH/2))
outerAngle = atan(WHEELBASE / (turnRadius + TRACK_WIDTH/2))
```

**Parameters:**
- **Max Steering Angle:** 18 degrees (at wheels)
- **Steering Ratio:** 14:1 (steering wheel to road wheels)
- **Steering Speed:** Limited by steering rate (rad/s)

## 5. Braking System

### Brake Components

- **Carbon Discs:** 4-wheel carbon-carbon brakes
- **Brake-by-Wire:** Rear brakes blended with ERS harvesting
- **Temperature Model:** Discs heat up under braking, cool down on straights

**Temperature Effects:**
- Optimal: 400-800°C
- Cold (<300°C): Reduced bite, longer stopping distances
- Overheated (>1000°C): Fade, reduced effectiveness
- Wear increases with temperature

### ERS Harvesting

Under braking, rear axle provides regenerative braking:

```javascript
harvestPower = min(ERS_MAX_HARVEST_KW, brakeInput * ERS_HARVEST_FACTOR)
mechanicalBrake = totalBrake - harvestPower
```

## 6. Damage System

Component-based damage affects performance:

### Aerodynamic Damage
- **Front Wing:** Loss of front downforce (understeer)
- **Rear Wing:** Loss of rear downforce (oversteer), increased drag
- **Floor:** Overall downforce loss

### Mechanical Damage
- **Suspension:** Reduced grip on affected corner
- **Engine:** Power loss proportional to damage
- **Gearbox:** Shift delays or missed shifts
- **ERS:** Reduced deployment or harvesting

### Tire Damage
- **Punctures:** Rapid deflation, must pit
- **Flat spots:** Vibration, reduced grip from lockups
- **Wear:** Gradual grip loss

## 7. Fuel System

Fuel load affects performance:

- **Fuel Mass:** 1.5 kg per liter (typical load 30-110 kg)
- **Consumption:** 2.5-3.5 kg/lap depending on circuit
- **Effect:** ~0.03s per lap per 10 kg of fuel

## 8. Integration

The physics engine runs at 180 Hz (3 substeps per 60 Hz frame):

```javascript
// Each frame:
for (let i = 0; i < 3; i++) {
  car.update(inputs, dt/3, tireSurfaces, gradient, weather);
}
```

This ensures stable simulation even with variable frame rates.

## 9. Limitations & Simplifications

**Simplified:**
- 2D rigid body (no pitch/roll simulation)
- No tire carcass flex or detailed thermal model
- Simplified suspension kinematics
- No fuel slosh or oil surge effects
- Basic damage model (no progressive failures)

**Not Modeled:**
- Turbulent air / dirty air effects
- Tire marbles and track evolution
- Brake-by-wire detailed control
- Engine modes and fuel mixtures
- Detailed ERS deployment strategies

## 10. Units

All physics calculations use SI units:
- **Distance:** meters (m)
- **Mass:** kilograms (kg)
- **Time:** seconds (s)
- **Force:** Newtons (N)
- **Torque:** Newton-meters (N·m)
- **Power:** Watts (W) or kilowatts (kW)
- **Energy:** Joules (J) or kilowatt-hours (kWh)
- **Temperature:** Degrees Celsius (°C)
- **Angle:** Radians (rad) internally, degrees for display
