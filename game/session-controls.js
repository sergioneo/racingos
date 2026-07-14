import { PIT_STATES } from '../pit-stop-manager.js';

export function _showCompoundSelector() {
    if (!this.pitStopManager) return;

    const state = this.pitStopManager.getState('player');
    if (!state || state.pitState !== PIT_STATES.RACING) return;

    const existing = document.getElementById('pit-compound-selector');
    if (existing) existing.remove();

    const compounds = ['SOFT', 'MEDIUM', 'HARD', 'INTER', 'WET'];
    const keyHints = { SOFT: '1', MEDIUM: '2', HARD: '3' };
    const colors = {
      SOFT: '#ff2b2b',
      MEDIUM: '#ffd400',
      HARD: '#f4f4f4',
      INTER: '#00d65a',
      WET: '#0088ff',
    };

    const panel = document.createElement('div');
    panel.id = 'pit-compound-selector';
    panel.style.cssText = [
      'position:fixed',
      'top:72px',
      'left:50%',
      'transform:translateX(-50%)',
      'z-index:650',
      'display:flex',
      'align-items:center',
      'gap:8px',
      'padding:8px 10px',
      'border:1px solid rgba(255,136,0,0.85)',
      'border-radius:6px',
      'background:rgba(0,0,0,0.86)',
      'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
      'box-shadow:0 8px 24px rgba(0,0,0,0.35)',
    ].join(';');

    const label = document.createElement('div');
    label.textContent = 'PIT REQUEST';
    label.style.cssText = [
      'color:#ff8800',
      'font-size:12px',
      'font-weight:800',
      'letter-spacing:1px',
      'margin-right:4px',
    ].join(';');
    panel.appendChild(label);

    for (const compound of compounds) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = compound;
      button.style.cssText = [
        'appearance:none',
        'border:1px solid rgba(255,255,255,0.25)',
        'border-radius:4px',
        'background:rgba(255,255,255,0.08)',
        'color:#fff',
        'padding:6px 10px',
        'font:inherit',
        'font-size:12px',
        'font-weight:800',
        'cursor:pointer',
      ].join(';');

      const swatch = document.createElement('span');
      swatch.style.cssText = [
        'display:inline-block',
        'width:8px',
        'height:8px',
        'border-radius:50%',
        `background:${colors[compound]}`,
        compound === 'HARD' ? 'border:1px solid #777' : 'border:1px solid transparent',
        'margin-right:6px',
        'vertical-align:1px',
      ].join(';');
      button.prepend(swatch);

      if (keyHints[compound]) {
        const hint = document.createElement('span');
        hint.textContent = keyHints[compound];
        hint.style.cssText = [
          'margin-left:5px',
          'font-size:10px',
          'color:rgba(255,255,255,0.45)',
          'font-weight:400',
        ].join(';');
        button.appendChild(hint);
      }

      button.addEventListener('click', () => {
        this.pitStopManager.requestPit('player', compound);
        panel.remove();
        document.removeEventListener('keydown', onKey, true);
      });
      panel.appendChild(button);
    }

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'CANCEL';
    cancel.style.cssText = [
      'appearance:none',
      'border:0',
      'background:transparent',
      'color:#aaa',
      'padding:6px 4px',
      'font:inherit',
      'font-size:11px',
      'font-weight:800',
      'cursor:pointer',
    ].join(';');
    cancel.addEventListener('click', () => {
      panel.remove();
      document.removeEventListener('keydown', onKey, true);
    });
    panel.appendChild(cancel);

    // Keyboard shortcuts: 1=SOFT 2=MEDIUM 3=HARD Esc=cancel
    const keyMap = { '1': 'SOFT', '2': 'MEDIUM', '3': 'HARD' };
    const onKey = (e) => {
      if (keyMap[e.key]) {
        e.stopPropagation();
        this.pitStopManager.requestPit('player', keyMap[e.key]);
        panel.remove();
        document.removeEventListener('keydown', onKey, true);
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        panel.remove();
        document.removeEventListener('keydown', onKey, true);
      }
    };
    document.addEventListener('keydown', onKey, true);

    document.body.appendChild(panel);
  }

export function startRaceCountdown() {
    this.lapState = 'countdown';
    this.lightSequenceStart = performance.now();
    this.lightsLit = 0;
    this.lightsOutDelay = 500 + Math.random() * 2500;
    this.prevSignedDist = null;
    this.playerLapCount = 0;
    this.playerWaypoint = 0;
    this.playerHasStartedLap = false;
    this.raceFinished = false;
    this.raceManager.resetRaceFlag();
    this.aiCars.forEach(aiCar => {
      aiCar.lapCount = 0;
      aiCar.prevSignedDist = this.track.getLineSignedDistance
        ? this.track.getLineSignedDistance('finish', aiCar.physics.position)
        : 0;
      aiCar.hasStartedLap = false;
      aiCar.lapStartTime = 0;
      aiCar.lastLapTime = null;
      aiCar.bestLapTime = null;
      aiCar.prevWaypoint = aiCar.ai.currentWaypoint || 0;
      aiCar.ai.currentWaypoint = this.findNearestWaypoint(
        aiCar.physics.position.x,
        aiCar.physics.position.z,
        this.racingLine,
        aiCar.ai.currentWaypoint
      );
      aiCar.ai.overtakeState = 'following';
      aiCar.ai.overtakeTarget = null;
      aiCar.ai.lateralOffset = 0;
      aiCar.ai.targetLateralOffset = 0;
      aiCar._prevSector = null;
      aiCar._sectorStartTime = null;
    });
  }
