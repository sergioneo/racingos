// Input Manager - F1 Simulator Controller Spec v1 (2026-era)
// Action-based input system with keyboard, gamepad, and wheel support

export class InputManager {
  constructor() {
    this.keys = new Set();
    this.inputs = { 
      throttle: 0, 
      brake: 0, 
      steer: 0, 
      handbrake: false,
      overtake: false,  // ERS/Override deploy
      boost: false,
      recharge: false,  // ERS lift-and-coast harvest
    };

    // Action state tracking
    this.actions = {};
    this.actionPressed = {};  // For edge detection
    
    // Camera and UI actions
    this.cameraToggle = false;
    this.resetPressed = false;
    this.hudTogglePressed = false;
    this.rearCameraPressed = false;
    
    // Callbacks
    this.onCameraToggle = null;
    this.onReset = null;
    this.onHudToggle = null;
    this.onPitRequest = null;
    this.onPause = null;
    this.onRearCamera = null;
    // Debug callbacks
    this.onToggleRacingLine = null;
    this.onToggleTelemetry = null;
    this.onSlowMotion = null;
    this.onFastSim = null;
    this.onPauseSim = null;
    this.onAdvanceFrame = null;
    this.onSpawnCar = null;
    this.onResetAIGrid = null;
    this.onSaveTelemetry = null;
    this.onDownloadBestLapTrace = null;
    this.onReloadConfig = null;
    this.onToggleProfiler = null;
    this.onHotReloadTrack = null;
    this.onToggleMute = null;
    // Ghost callbacks
    this.onToggleGhost = null;        // G: show/hide the ghost car
    this.onCycleGhostSource = null;   // Shift+G: cycle PB / latest clean / latest invalid

    // Gamepad support
    this.gamepadIndex = null;
    this.gamepad = null;
    this.lastButtons = [];
    this.gamepadConnected = false;
    this.deadzone = 0.15;
    this.triggerDeadzone = 0.05;
    this.gamepadType = null;  // 'ps5', 'xbox', 'wheel', or 'generic'
    
    // Vibration/haptics
    this.vibrationEnabled = true;
    this.vibrationIntensity = 1.0;
    this.lastVibrationTime = 0;
    
    // Reset button long-press tracking
    this.resetButtonHoldTime = 0;
    this.resetHoldDuration = 1000; // 1 second hold required
    this.resetTriggered = false;
    
    // Garage long-press tracking
    this.garageButtonHoldTime = 0;
    this.garageHoldDuration = 1000;
    this.garageTriggered = false;
    
    // Action maps - keyboard bindings
    this.keyboardBindings = {
      // Driving
      'KeyW': 'throttle',
      'ArrowUp': 'throttle',
      'KeyS': 'brake',
      'ArrowDown': 'brake',
      'KeyA': 'steerLeft',
      'ArrowLeft': 'steerLeft',
      'KeyD': 'steerRight',
      'ArrowRight': 'steerRight',
      'KeyE': 'ersDeploy',           // Manual ERS / Override deploy (replaces DRS)
      'KeyX': 'recharge',            // ERS recharge / lift-and-coast harvest (locks out straight aero)
      'KeyQ': 'pitLimiter',
      'KeyI': 'pitRequest',
      'ShiftLeft': 'boost',           // Temporary boost / attack mode
      'Space': 'handbrake',
      'KeyR': 'resetCar',             // Hold 1 sec
      
      // Cameras
      'KeyC': 'cycleCamera',
      'KeyF': 'rearCamera',
      'KeyZ': 'rearCamera',
      'KeyV': 'broadcastCamera',
      'KeyH': 'toggleHUD',
      
      // Session controls
      'Escape': 'pause',
      'Backspace': 'flashback',
      
      // MFD
      'KeyM': 'openMFD',
      'Enter': 'mfdConfirm',
    };
    
    // Ctrl+ key combinations (debug and session)
    this.ctrlBindings = {
      'KeyL': 'toggleRacingLine',
      'BracketLeft': 'slowMotion',    // Ctrl+[
      'BracketRight': 'fastSim',      // Ctrl+]
      'Space': 'pauseSim',
      'Period': 'advanceFrame',
      'KeyN': 'spawnCar',
      'KeyS': 'saveTelemetry',
      'Backspace': 'instantReplay',
      'KeyR': 'restartSession',
      'KeyG': 'returnToGarage',
    };
    
    // Ctrl+Shift combinations
    this.ctrlShiftBindings = {
      'KeyR': 'resetAIGrid',
      'KeyS': 'downloadBestLapTrace',
      'KeyL': 'reloadConfig',
      'KeyP': 'toggleProfiler',
      'KeyT': 'hotReloadTrack',
    };

    // Shift combinations
    this.shiftBindings = {
      'F3': 'toggleTelemetry',
      'KeyM': 'toggleMute',
    };
    
    this.altBindings = {};
    
    this.handleKeyDown = (e) => {
      if (this.onCameraTuneKey?.(e)) return;
      
      const key = e.code || e.key;
      this.keys.add(key.toLowerCase());
      this.keys.add(e.key.toLowerCase());
      
      // Handle Alt combinations
      if (e.altKey && !e.ctrlKey && !e.shiftKey) {
        const action = this.altBindings[key];
        if (action) {
          e.preventDefault();
          this.handleAction(action, true);
          return;
        }
      }
      
      // Handle Ctrl+Shift combinations
      if (e.ctrlKey && e.shiftKey) {
        const action = this.ctrlShiftBindings[key];
        if (action) {
          e.preventDefault();
          this.handleAction(action, true);
          return;
        }
      }
      
      // Handle Ctrl combinations
      if (e.ctrlKey && !e.shiftKey && !e.altKey) {
        const action = this.ctrlBindings[key];
        if (action) {
          e.preventDefault();
          this.handleAction(action, true);
          return;
        }
        // Ctrl+C for overhead debug (legacy)
        if ((e.key.toLowerCase() === 'c' || key === 'KeyC') && !this.overheadDebugToggle) {
          e.preventDefault();
          this.overheadDebugToggle = true;
          this.onOverheadDebugToggle?.();
          return;
        }
      }

      // Ghost controls: G toggles ghost visibility, Shift+G cycles ghost source.
      // Handled inline (not via the action map) so each press fires exactly once
      // and Shift+G resets cleanly on key-up. Ctrl+G (return to garage) is caught
      // by the Ctrl block above, so it never reaches here.
      if ((key === 'KeyG' || e.key.toLowerCase() === 'g') && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        if (!this.ghostKeyPressed) {
          this.ghostKeyPressed = true;
          if (e.shiftKey) this.onCycleGhostSource?.();
          else this.onToggleGhost?.();
        }
        return;
      }

      // Handle Shift combinations
      if (e.shiftKey && !e.ctrlKey && !e.altKey) {
        const action = this.shiftBindings[key];
        if (action) {
          e.preventDefault();
          this.handleAction(action, true);
          return;
        }
      }
      
      // Handle regular key bindings (no modifiers)
      if (!e.ctrlKey && !e.altKey && !e.shiftKey) {
        const action = this.keyboardBindings[key];
        if (action) {
          // Don't prevent default for typing keys in UI contexts
          if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(key)) {
            e.preventDefault();
          }
          this.handleAction(action, true);
        }
        
        // MFD navigation with arrows when MFD is open (handled by game)
        if (key.startsWith('Arrow')) {
          if (key === 'ArrowUp') this.onMfdUp?.();
          if (key === 'ArrowDown') this.onMfdDown?.();
          if (key === 'ArrowLeft') this.onMfdLeft?.();
          if (key === 'ArrowRight') this.onMfdRight?.();
        }
        
        // Waypoint jumping (debug/development)
        if (e.key === '[' || e.key === ']') {
          if (!this.waypointJumpPressed) {
            this.waypointJumpPressed = true;
            this.onWaypointJump?.(e.key === ']' ? 1 : -1, e.ctrlKey ? 10 : 1);
          }
        }

        // Start lights / race start
        if (e.key.toLowerCase() === 'l' && !this.startLightsPressed) {
          this.startLightsPressed = true;
          this.onStartLights?.();
        }
      }
      
    };

    this.handleKeyUp = (e) => {
      const key = e.code || e.key;
      this.keys.delete(key.toLowerCase());
      this.keys.delete(e.key.toLowerCase());
      
      // Handle key up for actions
      if (!e.ctrlKey && !e.altKey) {
        const action = this.keyboardBindings[key];
        if (action) {
          this.handleAction(action, false);
        }
      }
      
      // Ghost key released — allow the next press to fire again.
      if (key === 'KeyG' || e.key.toLowerCase() === 'g') {
        this.ghostKeyPressed = false;
      }

      // Reset toggle states
      if (key === 'KeyC' || e.key.toLowerCase() === 'c') {
        this.cameraToggle = false;
        this.overheadDebugToggle = false;
      }
      if (key === 'KeyV' || e.key.toLowerCase() === 'v') {
        this.broadcastToggle = false;
      }
      if (key === 'KeyH' || e.key.toLowerCase() === 'h') {
        this.hudTogglePressed = false;
      }
      if (key === 'KeyR' || e.key.toLowerCase() === 'r') {
        this.resetPressed = false;
      }
      if (key === 'KeyK' || e.key.toLowerCase() === 'k') {
        this.backgroundToggle = false;
      }
      if (key === 'F3') {
        this.telemetryTogglePressed = false;
        this.handleAction('toggleTelemetry', false);
      }
      if (key === 'KeyM' || e.key.toLowerCase() === 'm') {
        this.handleAction('toggleMute', false);
      }
      if (key === 'KeyL' || e.key.toLowerCase() === 'l') {
        this.startLightsPressed = false;
      }
      if (key === 'KeyU' || e.key.toLowerCase() === 'u') {
        this.unstuckPressed = false;
      }
      if (e.key === ';') {
        this.hudTogglePressed = false;
      }

      if (e.key === '[' || e.key === ']') {
        this.waypointJumpPressed = false;
      }
    };

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    
    // Gamepad event listeners
    window.addEventListener('gamepadconnected', (e) => this.onGamepadConnected(e));
    window.addEventListener('gamepaddisconnected', (e) => this.onGamepadDisconnected(e));
    
    // Check for already connected gamepads
    this.scanGamepads();
  }
  
  handleAction(action, pressed) {
    const wasPressed = this.actions[action] || false;
    this.actions[action] = pressed;
    
    // Edge detection for press events
    if (pressed && !wasPressed) {
      this.actionPressed[action] = true;
      
      // Trigger callbacks for press events
      switch (action) {
        case 'cycleCamera':
          if (!this.cameraToggle) {
            this.cameraToggle = true;
            this.onCameraToggle?.();
          }
          break;
        case 'toggleHUD':
          if (!this.hudTogglePressed) {
            this.hudTogglePressed = true;
            this.onHudToggle?.();
          }
          break;
        case 'resetCar':
          if (!this.resetPressed) {
            this.resetPressed = true;
            // Actual reset handled in update with hold timer
          }
          break;
        case 'pitLimiter':
          this.onPitLimiter?.();
          break;
        case 'pitRequest':
          this.onPitRequest?.();
          break;
        case 'openMFD':
          this.onMfdToggle?.();
          break;
        case 'mfdConfirm':
          this.onMfdConfirm?.();
          break;
        case 'rearCamera':
          this.onRearCamera?.(true);
          break;
        case 'broadcastCamera':
          if (!this.broadcastToggle) {
            this.broadcastToggle = true;
            this.onBroadcastToggle?.();
          }
          break;
        case 'pause':
          this.onPause?.();
          break;
        case 'flashback':
          this.onFlashback?.();
          break;
        case 'instantReplay':
          this.onInstantReplay?.();
          break;
        case 'restartSession':
          this.onRestartSession?.();
          break;
        case 'returnToGarage':
          this.onReturnToGarage?.();
          break;
        case 'toggleRacingLine':
          this.onToggleRacingLine?.();
          break;
        case 'slowMotion':
          this.onSlowMotion?.();
          break;
        case 'fastSim':
          this.onFastSim?.();
          break;
        case 'pauseSim':
          this.onPauseSim?.();
          break;
        case 'advanceFrame':
          this.onAdvanceFrame?.();
          break;
        case 'spawnCar':
          this.onSpawnCar?.();
          break;
        case 'resetAIGrid':
          this.onResetAIGrid?.();
          break;
        case 'saveTelemetry':
          this.onSaveTelemetry?.();
          break;
        case 'downloadBestLapTrace':
          this.onDownloadBestLapTrace?.();
          break;
        case 'toggleTelemetry':
          if (!this.telemetryTogglePressed) {
            this.telemetryTogglePressed = true;
            this.onToggleTelemetry?.();
          }
          break;
        case 'reloadConfig':
          this.onReloadConfig?.();
          break;
        case 'toggleProfiler':
          this.onToggleProfiler?.();
          break;
        case 'hotReloadTrack':
          this.onHotReloadTrack?.();
          break;
        case 'toggleMute':
          this.onToggleMute?.();
          break;
      }
    } else if (!pressed && wasPressed) {
      // Release events
      switch (action) {
        case 'rearCamera':
          this.onRearCamera?.(false);
          break;
        case 'cycleCamera':
          this.cameraToggle = false;
          break;
        case 'toggleHUD':
          this.hudTogglePressed = false;
          break;
        case 'resetCar':
          this.resetPressed = false;
          break;
      }
    }
  }
  
  isActionPressed(action) {
    return this.actions[action] || false;
  }
  
  wasActionPressed(action) {
    const pressed = this.actionPressed[action] || false;
    this.actionPressed[action] = false;
    return pressed;
  }

  // Gamepad support methods
  scanGamepads() {
    const gamepads = navigator.getGamepads();
    for (let i = 0; i < gamepads.length; i++) {
      if (gamepads[i]) {
        this.onGamepadConnected({ gamepad: gamepads[i] });
        break;
      }
    }
  }

  onGamepadConnected(e) {
    const gp = e.gamepad;
    console.log(`Gamepad connected: ${gp.id}`);
    this.gamepadIndex = gp.index;
    this.gamepadConnected = true;
    this.gamepadType = this.detectGamepadType(gp);
    console.log(`Gamepad type detected: ${this.gamepadType}`);
    this.lastButtons = new Array(gp.buttons.length).fill(false);
  }

  onGamepadDisconnected(e) {
    console.log(`Gamepad disconnected: ${e.gamepad.id}`);
    if (this.gamepadIndex === e.gamepad.index) {
      this.gamepadIndex = null;
      this.gamepad = null;
      this.gamepadConnected = false;
      this.gamepadType = null;
      this.lastButtons = [];
    }
  }

  detectGamepadType(gamepad) {
    const id = gamepad.id.toLowerCase();
    if (id.includes('dualsense') || id.includes('ps5') || id.includes('054c')) {
      return 'ps5';
    } else if (id.includes('xbox') || id.includes('xinput')) {
      return 'xbox';
    } else if (id.includes('wheel') || id.includes('racing') || 
               id.includes('g29') || id.includes('g923') ||
               id.includes('t300') || id.includes('t500') ||
               id.includes('fanatec') || id.includes('thrustmaster') ||
               id.includes('logitech')) {
      return 'wheel';
    }
    return 'generic';
  }

  pollGamepad() {
    if (this.gamepadIndex === null) return null;
    
    const gamepads = navigator.getGamepads();
    const gp = gamepads[this.gamepadIndex];
    if (!gp) return null;
    
    this.gamepad = gp;
    return gp;
  }

  applyDeadzone(value, deadzone) {
    if (Math.abs(value) < deadzone) return 0;
    // Rescale to maintain full range after deadzone
    const sign = Math.sign(value);
    const absValue = Math.abs(value);
    return sign * ((absValue - deadzone) / (1 - deadzone));
  }

  getGamepadInputs(gamepad) {
    const inputs = {
      throttle: 0,
      brake: 0,
      steer: 0,
      handbrake: false,
      overtake: false,
      boost: false,
      recharge: false,
    };

    // PS5 DualSense / Xbox / Generic gamepad mapping
    if (this.gamepadType === 'ps5' || this.gamepadType === 'xbox' || this.gamepadType === 'generic') {
      // Left stick X-axis for steering (axis 0)
      const steerAxis = this.applyDeadzone(gamepad.axes[0] || 0, this.deadzone);
      inputs.steer = Math.sign(steerAxis) * Math.pow(Math.abs(steerAxis), 1.4);
      
      // R2 / Right Trigger for throttle
      let throttleValue = 0;
      if (gamepad.axes[5] !== undefined) {
        throttleValue = (gamepad.axes[5] + 1) / 2;
      } else if (gamepad.buttons[7]) {
        throttleValue = gamepad.buttons[7].value;
      }
      inputs.throttle = throttleValue > this.triggerDeadzone ? throttleValue : 0;
      
      // L2 / Left Trigger for brake
      let brakeValue = 0;
      if (gamepad.axes[4] !== undefined) {
        brakeValue = (gamepad.axes[4] + 1) / 2;
      } else if (gamepad.buttons[6]) {
        brakeValue = gamepad.buttons[6].value;
      }
      inputs.brake = brakeValue > this.triggerDeadzone ? brakeValue : 0;

      const buttons = gamepad.buttons;
      
      // X (PS5) / A (Xbox) - Button 0: Manual ERS deploy
      inputs.overtake = buttons[0]?.pressed || false;
      
      // Square (PS5) / X (Xbox) - Button 2: Pit limiter
      if (buttons[2]?.pressed && !this.lastButtons[2]) {
        this.onPitLimiter?.();
      }
      
      // R1 (PS5) / RB (Xbox) - Button 5: Camera cycle
      if (buttons[5]?.pressed && !this.lastButtons[5]) {
        this.onCameraToggle?.();
      }
      
      // L3 (PS5) / Left stick click - Button 10: Unstuck
      if (buttons[10]?.pressed && !this.lastButtons[10]) {
        this.onUnstuck?.();
      }
      
      // R3 (PS5) / Right stick click - Button 11: Rear camera
      const rearCamPressed = buttons[11]?.pressed || false;
      if (rearCamPressed !== this.rearCameraPressed) {
        this.rearCameraPressed = rearCamPressed;
        this.onRearCamera?.(rearCamPressed);
      }
      
      // Options (PS5) / Menu (Xbox) - Button 9: Reset (long press) or Pause
      if (buttons[9]?.pressed) {
        if (!this.resetButtonHoldTime) {
          this.resetButtonHoldTime = performance.now();
        } else if (performance.now() - this.resetButtonHoldTime > this.resetHoldDuration) {
          if (!this.resetTriggered) {
            this.onReset?.();
            this.resetTriggered = true;
            this.vibrate(100, 0.5, 0.5);
          }
        }
      } else {
        if (this.resetButtonHoldTime && !this.resetTriggered && 
            performance.now() - this.resetButtonHoldTime < 500) {
          // Short press = pause
          this.onPause?.();
        }
        this.resetButtonHoldTime = 0;
        this.resetTriggered = false;
      }
      
      // Triangle (PS5) / Y (Xbox) - Button 3: Return to garage (hold)
      if (buttons[3]?.pressed) {
        if (!this.garageButtonHoldTime) {
          this.garageButtonHoldTime = performance.now();
        } else if (performance.now() - this.garageButtonHoldTime > this.garageHoldDuration) {
          if (!this.garageTriggered) {
            this.onReturnToGarage?.();
            this.garageTriggered = true;
          }
        }
      } else {
        this.garageButtonHoldTime = 0;
        this.garageTriggered = false;
      }
      
      // Touchpad (PS5) / View (Xbox) - Button 8: MFD
      if (buttons[8]?.pressed && !this.lastButtons[8]) {
        this.onMfdToggle?.();
      }
      
      // D-pad for MFD navigation
      if (buttons[12]?.pressed && !this.lastButtons[12]) { // D-pad up
        this.onMfdUp?.();
      }
      if (buttons[13]?.pressed && !this.lastButtons[13]) { // D-pad down
        this.onMfdDown?.();
      }
      if (buttons[14]?.pressed && !this.lastButtons[14]) { // D-pad left
        this.onMfdLeft?.();
      }
      if (buttons[15]?.pressed && !this.lastButtons[15]) { // D-pad right
        this.onMfdRight?.();
      }
      
      // D-pad up could also be for MFD confirm if not navigating
      // Use D-pad press for confirm when MFD is open
      
      // Store button states for edge detection
      this.lastButtons = buttons.map(b => b.pressed);
    }
    
    // Racing wheel mapping
    else if (this.gamepadType === 'wheel') {
      // Steering wheel (axis 0)
      const steerAxis = this.applyDeadzone(gamepad.axes[0] || 0, 0.05);
      inputs.steer = steerAxis;
      
      // Pedals - typically axis 1 (throttle), axis 2 (brake), axis 3 (clutch)
      const throttleAxis = gamepad.axes[1];
      if (throttleAxis !== undefined) {
        inputs.throttle = throttleAxis > 0 ? throttleAxis : (throttleAxis + 1) / 2;
      }
      
      const brakeAxis = gamepad.axes[2];
      if (brakeAxis !== undefined) {
        inputs.brake = brakeAxis > 0 ? brakeAxis : (brakeAxis + 1) / 2;
      }
      
      const buttons = gamepad.buttons;
      
      // Wheel buttons - right paddle for ERS, left paddle for pit limiter
      // Typically buttons 0 and 1 are paddles, or 4 and 5
      inputs.overtake = buttons[0]?.pressed || buttons[5]?.pressed || false;
      
      if ((buttons[1]?.pressed && !this.lastButtons[1]) || 
          (buttons[4]?.pressed && !this.lastButtons[4])) {
        this.onPitLimiter?.();
      }
      
      // Other wheel buttons for camera, MFD, etc.
      if (buttons[2]?.pressed && !this.lastButtons[2]) {
        this.onCameraToggle?.();
      }
      
      if (buttons[3]?.pressed && !this.lastButtons[3]) {
        this.onMfdToggle?.();
      }
      
      if (buttons[9]?.pressed && !this.lastButtons[9]) {
        this.onReset?.();
      }
      
      this.lastButtons = buttons.map(b => b.pressed);
    }

    return inputs;
  }

  // Vibration/haptics methods
  supportsVibration() {
    return this.gamepad?.vibrationActuator !== undefined;
  }

  vibrate(duration, strongMagnitude, weakMagnitude) {
    if (!this.vibrationEnabled || !this.supportsVibration()) return;
    
    const intensity = this.vibrationIntensity;
    this.gamepad.vibrationActuator.playEffect('dual-rumble', {
      startDelay: 0,
      duration: duration,
      weakMagnitude: Math.min(1, weakMagnitude * intensity),
      strongMagnitude: Math.min(1, strongMagnitude * intensity)
    }).catch(e => {
      // Silently fail - vibration not critical
    });
  }

  stopVibration() {
    if (this.supportsVibration()) {
      this.gamepad.vibrationActuator.reset();
    }
  }

  // Kerb rumble - low frequency, continuous while on kerb (intensity 0.20)
  vibrateKerb(intensity = 0.20) {
    const now = performance.now();
    if (now - this.lastVibrationTime < 50) return;
    this.lastVibrationTime = now;
    this.vibrate(60, intensity * 0.4, intensity * 1.0);
  }

  // Collision impact - strong sharp pulse (0.8-1.0)
  vibrateCollision(severity) {
    const duration = 120 + severity * 250;
    const magnitude = 0.8 + severity * 0.2;  // 0.8 to 1.0 range
    this.vibrate(duration, magnitude, magnitude * 0.9);
  }

  // Wheel lockup - rapid pulsing (intensity 0.35)
  vibrateLockup(intensity) {
    const now = performance.now();
    if (now - this.lastVibrationTime < 80) return;
    this.lastVibrationTime = now;
    this.vibrate(90, intensity * 1.0, intensity * 0.5);
  }

  // Wheelspin - high-frequency rumble (intensity 0.30)
  vibrateWheelspin(intensity) {
    const now = performance.now();
    if (now - this.lastVibrationTime < 60) return;
    this.lastVibrationTime = now;
    this.vibrate(70, intensity * 0.6, intensity * 1.0);
  }

  // ERS deployment - subtle rumble (intensity 0.15) - REDUCED from spam
  vibrateERS() {
    // Only vibrate occasionally to avoid spam
    const now = performance.now();
    if (now - this.lastVibrationTime < 200) return;
    this.lastVibrationTime = now;
    this.vibrate(50, 0.15, 0.3);
  }

  // Gear shift - quick tap (intensity 0.10)
  vibrateShift() {
    this.vibrate(40, 0.10, 0.10);
  }

  // Race start - strong pulse
  vibrateRaceStart() {
    this.vibrate(300, 1.0, 1.0);
  }
  
  // Surface transition (intensity 0.25)
  vibrateSurfaceTransition() {
    this.vibrate(80, 0.25, 0.25);
  }
  
  // Understeer scrub (intensity 0.20)
  vibrateUndersteer(intensity = 0.20) {
    const now = performance.now();
    if (now - this.lastVibrationTime < 100) return;
    this.lastVibrationTime = now;
    this.vibrate(70, intensity * 0.5, intensity * 1.0);
  }
  
  // Oversteer snap (intensity 0.30)
  vibrateOversteer(intensity = 0.30) {
    this.vibrate(100, intensity * 1.0, intensity * 0.6);
  }

  // Check if gamepad is active
  isGamepadActive() {
    return this.gamepadConnected && this.gamepad;
  }

  // Get gamepad type for UI labels
  getGamepadType() {
    return this.gamepadType;
  }

  update(dt = 1/60) {
    // Poll gamepad
    const gamepad = this.pollGamepad();
    const gamepadInputs = gamepad ? this.getGamepadInputs(gamepad) : null;
    
    // Keyboard inputs via action system
    const up = this.isActionPressed('throttle');
    const down = this.isActionPressed('brake');
    const left = this.isActionPressed('steerLeft');
    const right = this.isActionPressed('steerRight');
    
    // Determine if gamepad is actively being used
    const gamepadActive = gamepadInputs && (
      Math.abs(gamepadInputs.steer) > 0.1 ||
      gamepadInputs.throttle > 0.1 ||
      gamepadInputs.brake > 0.1
    );
    
    if (gamepadActive) {
      // Use gamepad inputs directly (analog)
      this.inputs.throttle = gamepadInputs.throttle;
      this.inputs.brake = gamepadInputs.brake;
      this.inputs.steer = gamepadInputs.steer;
      this.inputs.handbrake = gamepadInputs.handbrake;
      this.inputs.overtake = gamepadInputs.overtake;
      this.inputs.boost = gamepadInputs.boost;
    } else {
      // Keyboard controls with smoothing
      const dtScale = Math.min(dt * 60, 3);
      if (up) this.inputs.throttle = Math.min(1, this.inputs.throttle + 0.09 * dtScale);
      else this.inputs.throttle = Math.max(0, this.inputs.throttle - 0.14 * dtScale);

      if (down) this.inputs.brake = Math.min(1, this.inputs.brake + 0.16 * dtScale);
      else this.inputs.brake = Math.max(0, this.inputs.brake - 0.22 * dtScale);

      let targetSteer = 0;
      if (left) targetSteer = -1;
      if (right) targetSteer = 1;

      const steerSpeed = 0.16 * dtScale;
      if (targetSteer > this.inputs.steer) {
        this.inputs.steer = Math.min(targetSteer, this.inputs.steer + steerSpeed);
      } else if (targetSteer < this.inputs.steer) {
        this.inputs.steer = Math.max(targetSteer, this.inputs.steer - steerSpeed);
      }
      if (targetSteer === 0) {
        this.inputs.steer *= Math.pow(0.82, dtScale);
        if (Math.abs(this.inputs.steer) < 0.01) this.inputs.steer = 0;
      }
      
      this.inputs.handbrake = this.isActionPressed('handbrake');
      this.inputs.overtake = this.isActionPressed('ersDeploy') || this.isActionPressed('boost');
      this.inputs.boost = this.isActionPressed('boost');
      // Recharge is mutually exclusive with deploy: holding deploy/boost wins.
      this.inputs.recharge = this.isActionPressed('recharge') && !this.inputs.overtake;
    }
    
    // Handle reset car with hold timer
    if (this.isActionPressed('resetCar')) {
      if (!this.resetButtonHoldTime) {
        this.resetButtonHoldTime = performance.now();
      } else if (performance.now() - this.resetButtonHoldTime > this.resetHoldDuration) {
        if (!this.resetTriggered) {
          this.onReset?.();
          this.resetTriggered = true;
          this.vibrate(100, 0.5, 0.5);
        }
      }
    } else {
      this.resetButtonHoldTime = 0;
      this.resetTriggered = false;
    }
    
    return { ...this.inputs };
  }

  dispose() {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('gamepadconnected', this.onGamepadConnected);
    window.removeEventListener('gamepaddisconnected', this.onGamepadDisconnected);
  }
}
