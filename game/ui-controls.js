import { CAMERA_MODES } from '../camera.js';
import { CONTROLS_MAP } from '../controls-config.js';

// MFD (Multi-Function Display) methods
export function toggleMFD() {
    this.mfdOpen = !this.mfdOpen;
    if (this.mfdOpen) {
      this.mfdPage = this.mfdPage || 'strategy';
      this.mfdSelection = 0;
      console.log('MFD opened:', this.mfdPage);
    } else {
      console.log('MFD closed');
    }
    // TODO: Update HUD to show/hide MFD
  }

export function navigateMFD(direction) {
    if (!this.mfdOpen) return;
    
    const pages = ['strategy', 'car', 'telemetry', 'race'];
    const currentPageIdx = pages.indexOf(this.mfdPage);
    
    switch (direction) {
      case 'up':
        this.mfdSelection = Math.max(0, (this.mfdSelection || 0) - 1);
        break;
      case 'down':
        this.mfdSelection = (this.mfdSelection || 0) + 1;
        break;
      case 'left':
        // Previous page
        const prevIdx = (currentPageIdx - 1 + pages.length) % pages.length;
        this.mfdPage = pages[prevIdx];
        this.mfdSelection = 0;
        break;
      case 'right':
        // Next page
        const nextIdx = (currentPageIdx + 1) % pages.length;
        this.mfdPage = pages[nextIdx];
        this.mfdSelection = 0;
        break;
    }
    console.log('MFD navigate:', direction, 'page:', this.mfdPage, 'selection:', this.mfdSelection);
  }

export function confirmMFD() {
    if (!this.mfdOpen) return;
    console.log('MFD confirm on page:', this.mfdPage, 'selection:', this.mfdSelection);
    // TODO: Implement MFD actions based on current page and selection
    // Strategy page: tire compound, fuel, pit strategy
    // Car page: brake bias, differential, engine mode, energy
    // Telemetry page: view data
    // Race director page: penalties, flags
  }

export function closeMFD() {
    if (this.mfdOpen) {
      this.mfdOpen = false;
      console.log('MFD closed via ESC/back');
    }
  }

  // Camera methods
export function setRearCameraView() {
    // Store current camera mode and switch to rear view
    if (!this.previousCameraMode) {
      this.previousCameraMode = this.cameraMode;
    }
    this.setCameraMode(CAMERA_MODES.REAR);
  }

export function restoreCameraView() {
    // Restore previous camera mode
    if (this.previousCameraMode) {
      this.setCameraMode(this.previousCameraMode);
      this.previousCameraMode = null;
    }
  }

  // Driving methods
export function togglePitLimiter() {
    if (this.car) {
      const newState = !this.car.pitLimiterActive;
      this.car.setPitLimiter(newState);
      console.log('Pit limiter:', newState ? 'ON' : 'OFF');
    }
  }

  // Session methods
export function triggerFlashback() {
    console.log('Flashback triggered');
    // TODO: Implement flashback/replay
  }

export function startInstantReplay() {
    console.log('Instant replay');
    // TODO: Implement instant replay
  }

export function restartSession() {
    console.log('Restart session');
    if (confirm('Restart session?')) {
      window.location.reload();
    }
  }

export function returnToGarage() {
    console.log('Return to garage');
    if (confirm('Return to garage?')) {
      this.hidePauseScreen();
      window.returnToTrackSelector();
    }
  }



export function setSimulationSpeed(speed) {
    console.log('Set simulation speed:', speed);
    // TODO: Implement slow motion / fast sim
    this.simulationSpeed = speed;
  }

export function toggleSimPause() {
    console.log('Toggle sim pause (Ctrl+Space)');
    // TODO: Implement sim pause
    this.simPaused = !this.simPaused;
  }

export function advanceSimFrame() {
    console.log('Advance sim frame (Ctrl+.)');
    // TODO: Implement frame advance
  }

export function spawnDebugCar() {
    console.log('Spawn debug car (Ctrl+N)');
    // TODO: Implement car spawning
  }

export function resetAIGrid() {
    console.log('Reset AI grid (Ctrl+Shift+R)');
    // TODO: Implement AI grid reset
  }

export function saveTelemetrySnapshot() {
    console.log('Save telemetry snapshot (Ctrl+S)');
    if (this.telemetryRecording) {
      this.recordTelemetryFrame?.();
    }
    this.downloadTelemetry();
  }

export function reloadConfig() {
    console.log('Reload config (Ctrl+Shift+L)');
    // TODO: Implement config reload
    window.location.reload();
  }

export function toggleProfiler() {
    console.log('Toggle profiler (Ctrl+Shift+P)');
    // TODO: Implement profiler toggle
  }

export function hotReloadTrack() {
    console.log('Hot reload track (Ctrl+Shift+T)');
    // TODO: Implement track hot reload
    window.location.reload();
  }

  // Pause Screen Methods
export function setupPauseScreen() {
    // Resume button
    const resumeButton = document.getElementById('pause-resume');
    if (resumeButton) resumeButton.onclick = () => {
      this.togglePause();
    };
    
    // Restart session button
    const restartButton = document.getElementById('pause-restart');
    if (restartButton) restartButton.onclick = () => {
      this.restartSession();
    };
    
    // Return to garage button
    const garageButton = document.getElementById('pause-garage');
    if (garageButton) garageButton.onclick = () => {
      this.returnToGarage();
    };
    
    // Quit to menu button
    const quitButton = document.getElementById('pause-quit');
    if (quitButton) quitButton.onclick = () => {
      window.returnToTrackSelector();
    };

    // Gap mode buttons
    const gapOptions = document.getElementById('gap-mode-options');
    if (gapOptions) {
      gapOptions.querySelectorAll('.pause-setting-btn').forEach(btn => {
        btn.onclick = () => {
          const mode = btn.dataset.mode;
          this.hudManager?.setGapMode(mode);
          gapOptions.querySelectorAll('.pause-setting-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
        };
      });
    }

    // Ghost car on/off (persists across sessions via the GhostManager).
    const ghostOptions = document.getElementById('ghost-mode-options');
    if (ghostOptions) {
      ghostOptions.querySelectorAll('.pause-setting-btn').forEach(btn => {
        btn.onclick = () => {
          const on = btn.dataset.ghost === 'on';
          this.ghostManager?.setEnabled(on);
          ghostOptions.querySelectorAll('.pause-setting-btn').forEach(b => b.classList.remove('active'));
          btn.classList.add('active');
        };
      });
    }

    // Upload a FastF1 telemetry lap and race it as a ghost.
    const ghostImport = document.getElementById('ghost-import-input');
    const ghostImportStatus = document.getElementById('ghost-import-status');
    const setImportStatus = (msg, ok) => {
      if (!ghostImportStatus) return;
      ghostImportStatus.textContent = msg;
      ghostImportStatus.style.color = ok ? '#35d0ff' : '#ff5b5b';
    };
    if (ghostImport) {
      ghostImport.onchange = async () => {
        const file = ghostImport.files && ghostImport.files[0];
        if (!file) return;
        if (!this.ghostManager) { setImportStatus('Ghosts are unavailable.', false); return; }
        setImportStatus('Loading…', true);
        try {
          const json = JSON.parse(await file.text());
          const res = await this.ghostManager.importGhostFromJson(json);
          setImportStatus(`Racing ${res.label}`, true);
          // Importing enables ghosts — reflect that on the on/off buttons.
          ghostOptions?.querySelectorAll('.pause-setting-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.ghost === 'on'));
        } catch (err) {
          setImportStatus(err?.message || 'Could not read that file.', false);
        } finally {
          ghostImport.value = ''; // allow re-selecting the same file
        }
      };
    }
  }

export function togglePause() {
    if (this.isPaused) {
      const pauseStartedAt = this.pauseStartedAt || performance.now();
      this.pauseStartedAt = 0;
      this.applyPauseDelta?.(performance.now() - pauseStartedAt);
      this.hidePauseScreen();
      return;
    }

    this.pauseStartedAt = performance.now();
    this.showPauseScreen();
  }

export function showPauseScreen() {
    if (!this.pauseScreen) return;
    
    // Update track name
    const trackNameEl = document.getElementById('pause-track-name');
    if (trackNameEl && this.selectedTrack) {
      trackNameEl.textContent = this.selectedTrack.name || 'Circuit';
    }
    
    // Update controller type display
    this.updatePauseControllerDisplay();

    // Sync gap mode button active state
    const currentMode = this.hudManager?._gapMode || 'interval';
    const gapOptions = document.getElementById('gap-mode-options');
    if (gapOptions) {
      gapOptions.querySelectorAll('.pause-setting-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === currentMode);
      });
    }

    // Sync ghost on/off active state
    const ghostOn = this.ghostManager ? this.ghostManager.enabled : false;
    const ghostOptions = document.getElementById('ghost-mode-options');
    if (ghostOptions) {
      ghostOptions.querySelectorAll('.pause-setting-btn').forEach(btn => {
        btn.classList.toggle('active', (btn.dataset.ghost === 'on') === ghostOn);
      });
    }

    // Show pause screen
    this.pauseScreen.classList.remove('hidden');
    this.isPaused = true;
  }

export function hidePauseScreen() {
    if (!this.pauseScreen) return;
    
    this.pauseScreen.classList.add('hidden');
    this.isPaused = false;
  }

export function updatePauseControllerDisplay() {
    const controllerType = this.input.getGamepadType();
    const typeEl = document.getElementById('controller-type');

    let activeType = 'keyboard';
    let displayName = 'Keyboard';

    if (controllerType === 'ps5') {
      activeType = 'ps5';
      displayName = 'PlayStation 5';
    } else if (controllerType === 'xbox') {
      activeType = 'xbox';
      displayName = 'Xbox Controller';
    } else if (controllerType === 'wheel') {
      activeType = 'wheel';
      displayName = 'Racing Wheel';
    } else if (controllerType === 'generic' || this.input.isGamepadActive()) {
      activeType = 'xbox';
      displayName = 'Controller';
    }

    if (typeEl) typeEl.textContent = displayName;

    const content = document.getElementById('controls-content');
    if (!content) return;
    const sections = CONTROLS_MAP[activeType] || CONTROLS_MAP.keyboard;
    content.innerHTML = sections.map(({ section, bindings }) => `
      <div class="control-section">
        <h4>${section.toUpperCase()}</h4>
        <div class="control-grid">
          ${bindings.map(({ key, action }) => `
            <div class="control-item">
              <span class="key">${key}</span>
              <span class="action">${action}</span>
            </div>`).join('')}
        </div>
      </div>`).join('');
  }
