import * as THREE from 'three';
import { TIRE_COMPOUNDS } from './physics.js';
import { lookupReferenceTime, toLapDistance, buildReferenceSamples } from './game/lap-delta.js';
import * as hudTimingMethods from './hud/timing.js';
import * as hudDamageMethods from './hud/damage.js';
import * as hudPitDebugMethods from './hud/pit-debug.js';
import * as hudMinimapMethods from './hud/minimap.js';

const AWARENESS_CAMERA_MODES = new Set(['cockpit', 'tvPod', 'chase', 'nose', 'rear']);
const AWARENESS_ZONE_POSITIONS = {
  front: { left: '50%', bottom: '142px', transform: 'translate(-50%, 0)', rotate: '0deg' },
  'front-right': { right: '18%', bottom: '124px', transform: 'translate(50%, 0)', rotate: '45deg' },
  right: { right: '18px', bottom: '28%', transform: 'translate(0, 50%)', rotate: '90deg' },
  'rear-right': { right: '11%', bottom: '76px', transform: 'translate(50%, 0)', rotate: '135deg' },
  rear: { left: '50%', bottom: '28px', transform: 'translate(-50%, 0)', rotate: '180deg' },
  'rear-left': { left: '11%', bottom: '76px', transform: 'translate(-50%, 0)', rotate: '-135deg' },
  left: { left: '18px', bottom: '28%', transform: 'translate(0, 50%)', rotate: '-90deg' },
  'front-left': { left: '18%', bottom: '124px', transform: 'translate(-50%, 0)', rotate: '-45deg' },
};

const SIDE_AWARENESS_ZONES = new Set(['left', 'right', 'front-left', 'front-right', 'rear-left', 'rear-right']);
const REAR_AWARENESS_ZONES = new Set(['rear', 'rear-left', 'rear-right']);

function isAwarenessHudRelevant(threat) {
  if (!threat) return false;
  if (threat.state === 'PINCHED' || threat.phase === 'PINCHED' || threat.phase === 'ALONGSIDE') return true;
  if (SIDE_AWARENESS_ZONES.has(threat.zone)) return true;
  if (REAR_AWARENESS_ZONES.has(threat.zone) && (threat.radialClosingSpeed > 2 || threat.distance < 40)) return true;
  if (threat.zone === 'front' && Number.isFinite(threat.timeToContact) && threat.timeToContact < 1.2 && threat.distance < 25) return true;
  return false;
}

export class HUDManager {
  constructor(game) {
    this.game = game;
    this._positionsUpdateCounter = 0;
    this._pitDebugCounter = 0;
    this._surfaceDebugRaycaster = new THREE.Raycaster();
    this._raceGapSeconds = new Map();
    this._speedEma = new Map();
    this._gapMode = localStorage.getItem('racingos_gap_mode') || 'interval';
    this._miniMapTrackKey = null;
    this._miniMapTrackPoints = null;

    if (typeof window !== 'undefined') {
      window.inspectRenderedSurface = (x, z) => this.getTopRenderedSurfaceAt(Number(x), Number(z));
    }
  }

  setGapMode(mode) {
    this._gapMode = mode;
    localStorage.setItem('racingos_gap_mode', mode);
  }

  formatRaceGap(entry, leader) {
    if (!entry || !leader) return '';
    if (entry.dnf) return 'DNF';
    if (entry === leader || entry.key === leader.key) return 'Leader';

    const trackLength = this.game?.racingLine?.totalLength || 0;
    const progressGap = Math.max(0, (leader.progress || 0) - (entry.progress || 0));

    if (trackLength > 0 && progressGap >= trackLength) {
      const lapsBack = Math.floor(progressGap / trackLength);
      return `+${lapsBack} LAP`;
    }

    // Rolling speed average via EMA (alpha≈0.05, ~20-frame time constant at 60 fps)
    const alpha = 0.05;
    const entryKey = entry.key || `${entry.type}-${entry.driverCode || entry.wp || 0}`;
    const leaderKey = leader.key || `${leader.type}-${leader.driverCode || leader.wp || 0}`;
    const entrySpeedNow = Number.isFinite(entry.speed) ? entry.speed : 0;
    const leaderSpeedNow = Number.isFinite(leader.speed) ? leader.speed : 0;
    const entryAvg = (this._speedEma.get(entryKey) ?? entrySpeedNow) * (1 - alpha) + entrySpeedNow * alpha;
    const leaderAvg = (this._speedEma.get(leaderKey) ?? leaderSpeedNow) * (1 - alpha) + leaderSpeedNow * alpha;
    this._speedEma.set(entryKey, entryAvg);
    this._speedEma.set(leaderKey, leaderAvg);

    const referenceSpeed = Math.max(5, (entryAvg + leaderAvg) / 2);
    const rawSeconds = progressGap / referenceSpeed;

    if (!Number.isFinite(rawSeconds)) return '+--.-';

    const previous = this._raceGapSeconds.get(entryKey);
    const seconds = previous === undefined ? rawSeconds : previous + (rawSeconds - previous) * 0.08;
    this._raceGapSeconds.set(entryKey, seconds);

    if (seconds < 10) return `+${seconds.toFixed(3)}`;
    if (seconds < 60) return `+${seconds.toFixed(1)}`;

    const minutes = Math.floor(seconds / 60);
    const remaining = seconds - minutes * 60;
    return `+${minutes}:${remaining.toFixed(1).padStart(4, '0')}`;
  }

  updateRaceFlag() {
    const flagEl = document.getElementById('race-flag');
    if (!flagEl) return;

    const flag = this.game.raceFlag;
    if (this.game.gameMode !== 'race' || !flag) {
      flagEl.classList.add('hidden');
      return;
    }

    const titleEl = document.getElementById('race-flag-title');
    const detailEl = document.getElementById('race-flag-detail');
    if (titleEl) titleEl.textContent = flag.message || 'CHECKERED FLAG';
    if (detailEl) {
      const winner = this.game.raceWinner?.driverCode;
      detailEl.textContent = winner ? `WINNER ${winner}` : 'FINAL LAP';
    }
    flagEl.classList.remove('hidden');
  }

  updateFlagDisplay() {
    if (!this.game.flagController || this.game.gameMode !== 'race') {
      this.hideYellowFlag();
      this.hideBlueFlag();
      return;
    }

    const flagController = this.game.flagController;

    // Yellow flag display (highest priority). A LOCAL yellow must only show when
    // the player is in or approaching the flagged sector — mirroring the AI's
    // sector check — otherwise a single far-away incident shows "yellow all
    // around" the whole lap. Full-course yellows always show.
    if (flagController.isYellowActive() && this._playerSeesYellow(flagController.getYellowState())) {
      this.showYellowFlag(flagController.getYellowState());
      this.hideBlueFlag(); // Yellow takes priority
    } else {
      this.hideYellowFlag();

      // Blue flag display (only if no yellow)
      if (flagController.hasBlueFlag(this.game.car)) {
        this.showBlueFlag();
      } else {
        this.hideBlueFlag();
      }
    }
  }

  // Whether the player should currently see the yellow banner. Full-course →
  // always; local → only when the player is in or approaching the flagged
  // sector (same carSector/nextSector logic the AI uses in ai/controller.js).
  _playerSeesYellow(yellowState) {
    if (!yellowState || !yellowState.type) return false;
    if (yellowState.type === 'full') return true;
    const car = this.game.car;
    if (!car || !car.position) return true; // spectator / no player perspective
    const fc = this.game.flagController;
    const totalLength = this.game.racingLine?.totalLength || 5000;
    const zoneCount = Math.max(12, Math.round(totalLength / 250));
    const carSector = fc.getSectorForPosition(car.position);
    const nextSector = (carSector + 1) % zoneCount;
    return fc.isYellowInSector(carSector) || fc.isYellowInSector(nextSector);
  }

  showYellowFlag(yellowState) {
    const flagEl = document.getElementById('yellow-flag');
    if (!flagEl) return;

    const titleEl = document.getElementById('yellow-flag-title');
    const detailEl = document.getElementById('yellow-flag-detail');

    if (yellowState.type === 'full') {
      if (titleEl) titleEl.textContent = 'FULL COURSE YELLOW';
      if (detailEl) detailEl.textContent = 'NO OVERTAKING - SLOW DOWN';
    } else if (yellowState.type === 'local') {
      if (titleEl) titleEl.textContent = 'LOCAL YELLOW';
      if (detailEl) detailEl.textContent = 'INCIDENT AHEAD - NO OVERTAKING';
    }

    flagEl.classList.remove('hidden');
  }

  hideYellowFlag() {
    const flagEl = document.getElementById('yellow-flag');
    if (flagEl) flagEl.classList.add('hidden');
  }

  showBlueFlag() {
    const flagEl = document.getElementById('blue-flag');
    if (flagEl) flagEl.classList.remove('hidden');
  }

  hideBlueFlag() {
    const flagEl = document.getElementById('blue-flag');
    if (flagEl) flagEl.classList.add('hidden');
  }

  _ensureSpectatorHud() {
    let panel = document.getElementById('spectator-hud');
    if (panel) return panel;

    panel = document.createElement('div');
    panel.id = 'spectator-hud';
    panel.style.cssText = [
      'position:fixed',
      'right:18px',
      'top:18px',
      'z-index:180',
      'width:300px',
      'background:rgba(0,0,0,0.82)',
      'border:1px solid rgba(255,255,255,0.14)',
      'border-radius:6px',
      'box-shadow:0 12px 32px rgba(0,0,0,0.35)',
      'color:#fff',
      'font:11px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
      'overflow:hidden',
      'pointer-events:none',
      'display:none',
    ].join(';');
    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;padding:9px 11px;background:#151515;border-bottom:1px solid rgba(255,255,255,0.1);">
        <div style="color:#e10600;font-weight:900;letter-spacing:1.4px;font-size:10px;">SPECTATOR</div>
        <div id="spectator-session" style="color:#aaa;font-weight:700;font-size:10px;">RACE</div>
      </div>
      <div style="padding:10px 11px;border-bottom:1px solid rgba(255,255,255,0.08);">
        <div style="display:flex;align-items:flex-end;justify-content:space-between;gap:12px;">
          <div>
            <div style="color:#666;font-size:9px;font-weight:800;letter-spacing:1px;">FOCUS</div>
            <div id="spectator-driver" style="font-size:28px;font-weight:900;line-height:1;color:#fff;">--</div>
          </div>
          <div style="text-align:right;">
            <div id="spectator-position" style="font-size:18px;font-weight:900;color:#e10600;">P-</div>
            <div id="spectator-lap" style="color:#aaa;font-size:10px;font-weight:800;">LAP -/-</div>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-top:10px;">
          <div><div style="color:#666;font-size:8px;font-weight:800;">SPD</div><div id="spectator-speed" style="font-size:14px;font-weight:900;">---</div></div>
          <div><div style="color:#666;font-size:8px;font-weight:800;">GAP</div><div id="spectator-gap" style="font-size:14px;font-weight:900;">Leader</div></div>
          <div><div style="color:#666;font-size:8px;font-weight:800;">BEST</div><div id="spectator-best" style="font-size:14px;font-weight:900;">--</div></div>
        </div>
      </div>
      <div style="padding:8px 0 6px;">
        <div style="padding:0 11px 5px;color:#666;font-size:9px;font-weight:900;letter-spacing:1px;">BATTLE</div>
        <div id="spectator-battle"></div>
      </div>
    `;
    document.body.appendChild(panel);
    return panel;
  }

  updateSpectatorHud() {
    const g = this.game;
    const panel = this._ensureSpectatorHud();
    if (!g.spectatorMode) {
      panel.style.display = 'none';
      return;
    }
    panel.style.display = 'block';

    const positions = g.racePositions || [];
    const targetPhysics = g.getCameraTargetCar?.();
    const targetIdx = positions.findIndex(entry => entry.type === 'ai' && entry.car?.physics === targetPhysics);
    const focusIdx = targetIdx >= 0 ? targetIdx : 0;
    const focus = positions[focusIdx];
    const focusCar = focus?.car?.physics || targetPhysics;

    const sessionEl = document.getElementById('spectator-session');
    const driverEl = document.getElementById('spectator-driver');
    const posEl = document.getElementById('spectator-position');
    const lapEl = document.getElementById('spectator-lap');
    const speedEl = document.getElementById('spectator-speed');
    const gapEl = document.getElementById('spectator-gap');
    const bestEl = document.getElementById('spectator-best');
    const battleEl = document.getElementById('spectator-battle');

    if (!focus || !focusCar) {
      if (driverEl) driverEl.textContent = '--';
      if (battleEl) battleEl.textContent = '';
      return;
    }

    const leader = positions[0];
    const displayLap = Math.min((leader?.lapCount || 0) + 1, g.raceLaps || 1);
    if (sessionEl) sessionEl.textContent = g.lapState === 'countdown' ? 'LIGHTS' : 'RACE';
    if (driverEl) driverEl.textContent = focus.driverCode || focus.car?.driverCode || 'AI';
    if (posEl) posEl.textContent = `P${focusIdx + 1}`;
    if (lapEl) lapEl.textContent = `LAP ${displayLap}/${g.raceLaps || 1}`;
    if (speedEl) speedEl.textContent = `${Math.round((focus.speed || focusCar.getSpeed?.() || 0) * 3.6)} km/h`;
    if (gapEl) gapEl.textContent = focusIdx === 0 ? 'Leader' : this.formatRaceGap(focus, leader);
    if (bestEl) bestEl.textContent = focus.bestLap ? this.formatLapTime(focus.bestLap) : '--';

    if (battleEl) {
      const start = Math.max(0, focusIdx - 1);
      const end = Math.min(positions.length, focusIdx + 2);
      battleEl.innerHTML = '';
      for (let i = start; i < end; i++) {
        const entry = positions[i];
        const row = document.createElement('div');
        const isFocus = i === focusIdx;
        row.style.cssText = [
          'display:grid',
          'grid-template-columns:28px 42px 1fr 72px',
          'gap:7px',
          'align-items:center',
          'padding:5px 11px',
          'background:' + (isFocus ? 'rgba(225,6,0,0.18)' : 'transparent'),
          'border-top:1px solid rgba(255,255,255,0.04)',
        ].join(';');
        const name = entry.driverCode || entry.car?.driverCode || 'AI';
        const gap = i === 0 ? 'Leader' : this.formatRaceGap(entry, leader);
        row.innerHTML = `
          <span style="color:#999;font-weight:800;">P${i + 1}</span>
          <span style="font-weight:900;color:${isFocus ? '#fff' : '#ddd'};">${name}</span>
          <span style="color:#777;">${Math.round(entry.speed * 3.6 || 0)} km/h</span>
          <span style="text-align:right;color:${i === 0 ? '#888' : '#fff'};">${gap}</span>
        `;
        battleEl.appendChild(row);
      }
    }
  }

  setup() {
    this.hudSpeed = document.getElementById('hud-speed');
    this.hudRpm = document.getElementById('hud-rpm');
    this.hudGear = document.getElementById('hud-gear');
    this.hudFps = document.getElementById('hud-fps');
    this.hudThrottle = document.getElementById('hud-throttle');
    this.hudBrake = document.getElementById('hud-brake');
    
    // FPS tracking
    this._fpsFrameCount = 0;
    this._fpsLastTime = performance.now();
    this._fpsCurrent = 60;
    this._fpsLowCount = 0; // Track consecutive low FPS frames for logging

    this.hudPosition = document.getElementById('hud-position');
    this.hudLap = document.getElementById('hud-lap');
    this.hudTireCompound = document.getElementById('hud-tire-compound');
    this.hudTirePressure = document.getElementById('hud-tire-pressure');
    this.hudTireFL = document.getElementById('hud-tire-fl');
    this.hudTireFR = document.getElementById('hud-tire-fr');
    this.hudTireRL = document.getElementById('hud-tire-rl');
    this.hudTireRR = document.getElementById('hud-tire-rr');
    this.hudWearFL = document.getElementById('hud-wear-fl');
    this.hudWearFR = document.getElementById('hud-wear-fr');
    this.hudWearRL = document.getElementById('hud-wear-rl');
    this.hudWearRR = document.getElementById('hud-wear-rr');
    this.hudFuelEl = document.getElementById('hud-fuel');
    this.hudFuelLaps = document.getElementById('hud-fuel-laps');
    this.hudBattery = document.getElementById('hud-battery');
    this.hudAero = document.getElementById('hud-aero');
    this.hudABS = document.getElementById('hud-abs');
    this.hudTC = document.getElementById('hud-tc');

    this.minimalSpeed = document.getElementById('minimal-speed');
    this.minimalGear = document.getElementById('minimal-gear');
    this.minimalRpm = document.getElementById('minimal-rpm');

    // Damage HUD elements - Layer 1: Individual components
    // Aerodynamic components
    this.dmgFrontWing = document.getElementById('dmg-front-wing');
    this.dmgFrontWingLeft = document.getElementById('dmg-front-wing-left');
    this.dmgFrontWingRight = document.getElementById('dmg-front-wing-right');
    this.dmgRearWing = document.getElementById('dmg-rear-wing');
    this.dmgFloor = document.getElementById('dmg-floor');
    this.dmgNose = document.getElementById('dmg-nose');
    
    // Sidepods
    this.dmgSidepodLeft = document.getElementById('dmg-sidepod-left');
    this.dmgSidepodRight = document.getElementById('dmg-sidepod-right');
    
    // Wheels
    this.dmgWheelFL = document.getElementById('dmg-wheel-fl');
    this.dmgWheelFR = document.getElementById('dmg-wheel-fr');
    this.dmgWheelRL = document.getElementById('dmg-wheel-rl');
    this.dmgWheelRR = document.getElementById('dmg-wheel-rr');
    
    // Suspension
    this.dmgSuspFL = document.getElementById('dmg-susp-fl');
    this.dmgSuspFR = document.getElementById('dmg-susp-fr');
    this.dmgSuspRL = document.getElementById('dmg-susp-rl');
    this.dmgSuspRR = document.getElementById('dmg-susp-rr');
    
    // Power Unit
    this.dmgEngine = document.getElementById('dmg-engine');
    this.dmgErs = document.getElementById('dmg-ers');
    this.dmgGearbox = document.getElementById('dmg-gearbox');
    
    // Structural
    this.dmgHalo = document.getElementById('dmg-halo');
    
    // Status icons
    this.iconWheelFL = document.getElementById('icon-wheel-fl');
    this.iconWheelFR = document.getElementById('icon-wheel-fr');
    this.iconWheelRL = document.getElementById('icon-wheel-rl');
    this.iconWheelRR = document.getElementById('icon-wheel-rr');
    this.iconSuspFL = document.getElementById('icon-susp-fl');
    this.iconSuspFR = document.getElementById('icon-susp-fr');
    this.iconSuspRL = document.getElementById('icon-susp-rl');
    this.iconSuspRR = document.getElementById('icon-susp-rr');
    
    // Overall and consequences
    this.dmgOverall = document.getElementById('damage-overall');
    this.dmgConsequences = document.getElementById('damage-consequences');
    
    // Engineer panel elements (Layer 2)
    this.engFrontWing = document.getElementById('eng-front-wing');
    this.engRearWing = document.getElementById('eng-rear-wing');
    this.engFloor = document.getElementById('eng-floor');
    this.engNose = document.getElementById('eng-nose');
    this.engSuspFL = document.getElementById('eng-susp-fl');
    this.engSuspFR = document.getElementById('eng-susp-fr');
    this.engSuspRL = document.getElementById('eng-susp-rl');
    this.engSuspRR = document.getElementById('eng-susp-rr');
    this.engWheelFL = document.getElementById('eng-wheel-fl');
    this.engWheelFR = document.getElementById('eng-wheel-fr');
    this.engWheelRL = document.getElementById('eng-wheel-rl');
    this.engWheelRR = document.getElementById('eng-wheel-rr');
    this.engEngine = document.getElementById('eng-engine');
    this.engErs = document.getElementById('eng-ers');
    this.engGearbox = document.getElementById('eng-gearbox');
    this.engHalo = document.getElementById('eng-halo');
    this.engChassis = document.getElementById('eng-chassis');

    // Damage auto-switch state
    this._prevDamageSnapshot = null;
    this._autoSwitchTimer = 0;
    this._autoSwitchCooldown = 0;
    this._autoSwitchedFrom = -1; // mode we switched away from, -1 = not auto-switched

    if (this.game.selectedTrack) {
      document.getElementById('hud-track').textContent = this.game.selectedTrack.circuit;
      document.getElementById('hud-country').textContent = this.game.selectedTrack.country;
    }

    ['hud-surface-section', 'hud-tires-section', 'hud-energy-section'].forEach(id => {
      const existing = document.getElementById(id);
      if (existing) existing.remove();
    });

    // Pre-create all lazy HUD panels to avoid first-time frame drops
    // (DOM creation + layout causes jank on first camera/HUD switch)
    this._ensureSpectatorHud();
    this._ensureRaceEngineerRadio();
    this._ensureAwarenessIndicator();
    this._ensureMiniMap();

    // Pre-create camera toast element too
    if (this.game.showCameraToast) {
      this.game.showCameraToast(' ');
      if (this.game.cameraToast) {
        this.game.cameraToast.style.opacity = '0';
      }
    }

    // Force layout of all HUD modes by cycling through them once
    // This prevents first-time layout thrash when switching HUD modes
    const originalHudMode = this.game.hudMode;
    const maxMode = this.game.isFullSimMode ? 7 : 5;
    for (let i = 0; i < maxMode; i++) {
      this.game.hudMode = i;
      this.updateVisibility();
      // Force a layout recalc
      const hudRight = document.getElementById('hud-right');
      if (hudRight) hudRight.offsetHeight;
    }
    this.game.hudMode = originalHudMode;
    this.updateVisibility();
  }

  updateVisibility() {
    const hud = document.getElementById('hud');
    const hudRight = document.getElementById('hud-right');

    if (hud) hud.classList.remove('hidden');

    if (hudRight) {
      if (this.game.spectatorMode) {
        hudRight.classList.add('hidden');
      } else {
        hudRight.classList.remove('hidden');
      }
      for (let i = 0; i < 7; i++) {
        const modeEl = document.getElementById(`hud-mode-${i}`);
        if (modeEl) {
          if (i === this.game.hudMode) {
            modeEl.classList.remove('hidden');
          } else {
            modeEl.classList.add('hidden');
          }
        }
      }
    }
    this.updateSpectatorHud();
    this.updateRaceEngineerRadio();
    this.updateAwarenessIndicator();
  }

  _ensureRaceEngineerRadio() {
    let panel = document.getElementById('race-engineer-radio');
    if (panel) return panel;

    panel = document.createElement('div');
    panel.id = 'race-engineer-radio';
    panel.style.cssText = [
      'position:fixed',
      'left:18px',
      'bottom:18px',
      'z-index:240',
      'width:min(360px,calc(100vw - 36px))',
      'background:rgba(8,8,10,0.88)',
      'border:1px solid rgba(0,210,190,0.45)',
      'border-radius:6px',
      'box-shadow:0 12px 34px rgba(0,0,0,0.45)',
      'color:#fff',
      'font:12px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
      'overflow:hidden',
      'pointer-events:none',
      'display:none',
    ].join(';');

    const header = document.createElement('div');
    header.style.cssText = [
      'display:flex',
      'align-items:center',
      'justify-content:space-between',
      'padding:7px 10px',
      'background:rgba(0,0,0,0.82)',
      'border-bottom:1px solid rgba(255,255,255,0.09)',
    ].join(';');

    const title = document.createElement('div');
    title.textContent = 'RACE ENGINEER';
    title.style.cssText = 'color:#00d2be;font-size:10px;font-weight:900;letter-spacing:1.3px;';
    const mode = document.createElement('div');
    mode.id = 'race-engineer-mode';
    mode.textContent = 'STANDARD';
    mode.style.cssText = 'color:#777;font-size:9px;font-weight:900;letter-spacing:1px;';
    header.append(title, mode);

    const body = document.createElement('div');
    body.id = 'race-engineer-messages';
    body.style.cssText = 'padding:8px 10px 9px;display:flex;flex-direction:column;gap:5px;';

    panel.append(header, body);
    document.body.appendChild(panel);
    return panel;
  }

  updateRaceEngineerRadio() {
    const panel = this._ensureRaceEngineerRadio();
    const g = this.game;
    const messages = g.raceEngineer?.getVisibleMessages?.() || [];
    const enabled = !g.spectatorMode && ['race', 'qualifying'].includes(g.gameMode) && messages.length > 0;

    if (!enabled) {
      panel.style.display = 'none';
      return;
    }

    const modeEl = document.getElementById('race-engineer-mode');
    const body = document.getElementById('race-engineer-messages');
    if (modeEl) modeEl.textContent = (g.raceEngineer?.getMode?.() || 'standard').toUpperCase();
    if (!body) return;

    body.innerHTML = '';
    for (const message of messages) {
      const row = document.createElement('div');
      row.style.cssText = [
        'display:grid',
        'grid-template-columns:4px 1fr',
        'gap:8px',
        'align-items:start',
        'min-height:18px',
        'opacity:' + (message === messages[0] ? '1' : '0.72'),
      ].join(';');

      const marker = document.createElement('div');
      const markerColor = message.priority === 'critical'
        ? '#e10600'
        : message.priority === 'warning'
          ? '#f4c20d'
          : '#00d2be';
      marker.style.cssText = [
        'width:4px',
        'height:100%',
        'min-height:18px',
        'border-radius:1px',
        `background:${markerColor}`,
      ].join(';');

      const text = document.createElement('div');
      text.textContent = message.text;
      text.style.cssText = [
        'font-size:' + (message === messages[0] ? '12px' : '11px'),
        'font-weight:' + (message === messages[0] ? '800' : '700'),
        'color:' + (message === messages[0] ? '#fff' : '#bdbdbd'),
        'letter-spacing:0',
        'overflow-wrap:anywhere',
      ].join(';');

      row.append(marker, text);
      body.appendChild(row);
    }

    panel.style.display = 'block';
  }

  _ensureAwarenessIndicator() {
    let panel = document.getElementById('awareness-indicator');
    if (panel) return panel;

    panel = document.createElement('div');
    panel.id = 'awareness-indicator';
    panel.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:230',
      'pointer-events:none',
      'display:none',
    ].join(';');
    document.body.appendChild(panel);
    return panel;
  }

  updateAwarenessIndicator(awareness = this.game.spatialAwareness) {
    const panel = this._ensureAwarenessIndicator();
    const g = this.game;
    const enabled =
      !g.spectatorMode &&
      AWARENESS_CAMERA_MODES.has(g.cameraMode) &&
      awareness &&
      awareness.threats &&
      awareness.threats.some(isAwarenessHudRelevant);

    if (!enabled) {
      panel.style.display = 'none';
      return;
    }

    panel.querySelectorAll('[data-awareness-marker]').forEach(marker => marker.remove());

    for (const [zone, threat] of awareness.zones.entries()) {
      if (!isAwarenessHudRelevant(threat)) continue;
      const pos = AWARENESS_ZONE_POSITIONS[zone];
      if (!pos) continue;

      const intensity = Math.max(0.25, Math.min(1, threat.intensity || 0));
      const ghost = threat.phase === 'GHOST';
      const critical = threat.state === 'PINCHED' || awareness.state === 'THREE_WIDE';
      const color = critical
        ? '#ff2a2a'
        : ghost
          ? 'rgba(255,255,255,0.72)'
          : intensity > 0.65
          ? '#ff8a00'
          : '#f4c20d';
      const size = ghost ? 16 : 18 + intensity * 18;
      const opacity = ghost ? 0.34 : 0.45 + intensity * 0.55;
      const showText = !ghost && (critical || intensity > 0.62);
      const ttc = Number.isFinite(threat.timeToContact) ? `${threat.timeToContact.toFixed(1)}s` : '';
      const label = [threat.driverCode, ttc].filter(Boolean).join(' ');

      const marker = document.createElement('div');
      marker.dataset.awarenessMarker = zone;
      marker.style.cssText = [
        'position:absolute',
        `width:${size}px`,
        `height:${size}px`,
        `left:${pos.left || 'auto'}`,
        `right:${pos.right || 'auto'}`,
        `top:${pos.top || 'auto'}`,
        `bottom:${pos.bottom || 'auto'}`,
        `transform:${pos.transform} rotate(${pos.rotate})`,
        `opacity:${opacity}`,
        `background:${color}`,
        'clip-path:polygon(50% 0%,100% 100%,0% 100%)',
        `box-shadow:0 0 ${ghost ? 8 : 10 + intensity * 18}px ${color}`,
        'transition:opacity 80ms linear,width 80ms linear,height 80ms linear',
      ].join(';');

      panel.appendChild(marker);

      if (showText && label) {
        const text = document.createElement('div');
        text.dataset.awarenessMarker = `${zone}-label`;
        text.textContent = label;
        text.style.cssText = [
          'position:absolute',
          `left:${pos.left || 'auto'}`,
          `right:${pos.right || 'auto'}`,
          `top:${pos.top || 'auto'}`,
          `bottom:${pos.bottom || 'auto'}`,
          pos.left ? 'margin-left:28px' : '',
          pos.right ? 'margin-right:28px' : '',
          zone === 'rear' || zone === 'front' ? 'margin-bottom:30px' : '',
          `transform:${pos.transform}`,
          'padding:2px 5px',
          'border-radius:3px',
          'background:rgba(0,0,0,0.62)',
          `border:1px solid ${color}`,
          `color:${color}`,
          'font:10px/1.1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
          'font-weight:900',
          'letter-spacing:0',
          'white-space:nowrap',
        ].filter(Boolean).join(';');
        panel.appendChild(text);
      }
    }

    panel.style.display = 'block';
  }

  update(inputs) {
    const car = this.game.spectatorMode
      ? (this.game.getCameraTargetCar?.() || this.game.car)
      : this.game.car;
    if (this.game.lapState !== 'racing' && this.game.lapState !== 'finished') {
      this._raceGapSeconds.clear();
      this._speedEma.clear();
    }
    const speed = car.getSpeedKmh();
    const speedRounded = Math.round(speed);
    const rpmRounded = Math.round(car.rpm);
    const gearText = car.gear === -1 ? 'R' : car.gear.toString();

    this.hudSpeed.textContent = `${speedRounded} km/h`;
    this.hudRpm.textContent = rpmRounded.toString();
    this.hudGear.textContent = gearText;
    
    // FPS calculation and display
    this._fpsFrameCount++;
    const now = performance.now();
    const elapsed = now - this._fpsLastTime;
    if (elapsed >= 500) { // Update FPS every 500ms
      this._fpsCurrent = Math.round((this._fpsFrameCount * 1000) / elapsed);
      this._fpsFrameCount = 0;
      this._fpsLastTime = now;
      
      // Update FPS display
      if (this.hudFps) {
        this.hudFps.textContent = this._fpsCurrent.toString();
        // Color code: green >= 55, yellow >= 30, red < 30
        this.hudFps.style.color = this._fpsCurrent >= 55 ? '#00ff00' : 
                                   this._fpsCurrent >= 30 ? '#ffaa00' : '#ff0000';
      }
      
      // Console log FPS drops (for diagnosing last sector issue)
      if (this._fpsCurrent < 45) {
        this._fpsLowCount++;
        if (this._fpsLowCount === 1 || this._fpsLowCount % 10 === 0) {
          console.warn(`[FPS] Low framerate detected: ${this._fpsCurrent} FPS (lap ${this.game.car?.lapCount || 0}, sector: ${this.getCurrentSector()})`);
        }
      } else {
        this._fpsLowCount = 0;
      }
    }
    
    this.hudThrottle.textContent = `${Math.round(inputs.throttle * 100)}%`;

    if (this.minimalSpeed) this.minimalSpeed.textContent = speedRounded.toString();
    if (this.minimalGear) this.minimalGear.textContent = gearText;
    if (this.minimalRpm) this.minimalRpm.textContent = rpmRounded.toString();

    if (inputs.handbrake) {
      this.hudBrake.textContent = 'HB 100%';
      this.hudBrake.style.color = '#ff6600';
    } else {
      this.hudBrake.textContent = `${Math.round(inputs.brake * 100)}%`;
      this.hudBrake.style.color = '#fff';
    }

    // Throttle/brake bars
    const thrBar = document.getElementById('hud-throttle-bar');
    const brkBar = document.getElementById('hud-brake-bar');
    if (thrBar) thrBar.style.width = `${Math.round(inputs.throttle * 100)}%`;
    if (brkBar) brkBar.style.width = `${Math.round((inputs.handbrake ? 1 : inputs.brake) * 100)}%`;

    // Battery bar
    const batBar = document.getElementById('hud-battery-bar');
    if (batBar && car.getBatteryPercent) {
      const bp = car.getBatteryPercent();
      batBar.style.width = `${Math.round(bp)}%`;
      batBar.style.background = bp < 20 ? '#ff0000' : bp < 50 ? '#ffaa00' : '#00ff00';
    }

    if (this.hudSurface && this.game.currentSurface) {
      this.hudSurface.textContent = this.game.currentSurface.toUpperCase();
      this.hudSurface.style.color = this.game.currentSurface === 'asphalt' ? '#fff' : '#ffaa00';
    }

    if (this.hudTire && car) {
      const compound = car.tireCompound;
      this.hudTire.textContent = compound;
      const colors = { SOFT: '#ff0000', MEDIUM: '#ffff00', HARD: '#ffffff', INTER: '#00ff00', WET: '#0088ff' };
      this.hudTire.style.color = colors[compound] || '#ffff00';
    }

    if (this.hudWear && car && car.tireWear) {
      const avgWear = car.tireWear.reduce((a, b) => a + b, 0) / 4;
      this.hudWear.textContent = Math.round(avgWear) + '%';
      this.hudWear.style.color = avgWear > 70 ? '#ff0000' : avgWear > 40 ? '#ffaa00' : '#fff';
    }

    if (this.hudFuel && car) {
      this.hudFuel.textContent = car.fuel.toFixed(1) + ' kg';
      this.hudFuel.style.color = car.fuel < 10 ? '#ff0000' : car.fuel < 25 ? '#ffaa00' : '#fff';
    }

    if (this.hudBattery && car) {
      const battPct = car.getBatteryPercent ? car.getBatteryPercent() : 100;
      this.hudBattery.textContent = Math.round(battPct) + '%';
      this.hudBattery.style.color = battPct < 20 ? '#ff0000' : battPct < 50 ? '#ffaa00' : '#00ff00';
    }

    if (this.hudAero && car) {
      const mode = car.getAeroMode();
      const lowDrag = mode === 'LOW_DRAG_STRAIGHT';
      this.hudAero.textContent = lowDrag ? 'LOW DRAG' : 'STANDARD';
      this.hudAero.style.color = lowDrag ? '#ffffff' : '#0088ff';
    }

    // ERS deploy mode, live energy flow, and the battery-clipping warning. The
    // bare SOC % alone never told the player WHY top speed dropped; these surface
    // the deploy/harvest state and flag when low SOC is capping deployment.
    if (car) {
      const battPct = car.getBatteryPercent ? car.getBatteryPercent() : 100;
      const deployKW = car.ersDeployKW || 0;
      const harvestKW = car.ersHarvestKW || 0;
      const clipping = car.isClipping ? car.isClipping() : false;

      const ersModeEl = document.getElementById('hud-ers-mode');
      if (ersModeEl) {
        ersModeEl.textContent = car.deployMode || 'MEDIUM';
        ersModeEl.style.color = car.deployMode === 'OVERTAKE' ? '#ff00ff'
          : car.deployMode === 'RECHARGE' ? '#dddd00' : '#fff';
      }

      const ersFlowEl = document.getElementById('hud-ers-flow');
      if (ersFlowEl) {
        if (harvestKW > 0) {
          ersFlowEl.textContent = `+${Math.round(harvestKW)} kW`;
          ersFlowEl.style.color = '#00cc44';
        } else if (deployKW > 0) {
          ersFlowEl.textContent = `−${Math.round(deployKW)} kW`;
          ersFlowEl.style.color = clipping ? '#ff6600' : '#00ddff';
        } else {
          ersFlowEl.textContent = '0 kW';
          ersFlowEl.style.color = '#888';
        }
      }

      // Deploy is de-rated below CLIP_START_PCT (15%, ENERGY_2026) — that band is
      // where straight-line speed quietly suffers, so warn across the whole band.
      const ersClipEl = document.getElementById('hud-ers-clip');
      if (ersClipEl) ersClipEl.classList.toggle('hidden', !(clipping || battPct < 15));
    }

    if (this.hudABS && car) {
      const absOn = car.getABS();
      this.hudABS.textContent = absOn ? 'ON' : 'OFF';
      this.hudABS.style.color = absOn ? '#00ff00' : '#ff0000';
    }

    if (this.hudTC && car) {
      const tcOn = car.getTC();
      this.hudTC.textContent = tcOn ? 'ON' : 'OFF';
      this.hudTC.style.color = tcOn ? '#00ff00' : '#ff0000';
    }

    this.updateDamageHud();
    this.updateEngineerPanel();
    this.updatePitStatus();
    this.updatePenaltyStatus();
    this.updateTelemetry();
    this.updatePitDebug();
    this.updateRaceFlag();
    this.updateFlagDisplay();
    this.updateSpectatorHud();
    this.updateMiniMap();
    this.updateAwarenessIndicator();

    let recEl = document.getElementById('telemetry-rec');
    if (!recEl) {
      recEl = document.createElement('div');
      recEl.id = 'telemetry-rec';
      recEl.style.cssText = 'position:fixed;top:10px;right:10px;color:#00e5ff;font:bold 11px monospace;z-index:1000;display:none;opacity:0.75;letter-spacing:0.05em;';
      recEl.textContent = '╱╲╱ Recording Telemetry';
      document.body.appendChild(recEl);
    }
    recEl.style.display = 'block';
  }

  updateLapTimer() {
    const g = this.game;
    const currentEl = document.getElementById('lap-current');
    const lastEl = document.getElementById('lap-last');
    const bestEl = document.getElementById('lap-best');
    const timerEl = document.getElementById('lap-timer');
    if (!currentEl || !timerEl) return;

    const practiceCardActive = this.updatePracticeTimingCard();
    const isRace = g.aiCars && g.aiCars.length > 0;
    
    // Update race sectors (subtle display for race mode)
    this.updateRaceSectors();
    if (!practiceCardActive && g.lapState !== 'idle' && !isRace) {
      timerEl.classList.remove('hidden');
    } else {
      timerEl.classList.add('hidden');
    }

    const lightsEl = document.getElementById('starting-lights');
    if (g.lapState === 'countdown') {
      lightsEl.classList.remove('hidden');
      timerEl.classList.add('hidden');
    } else {
      lightsEl.classList.add('hidden');
      if (!practiceCardActive && g.lapState !== 'idle' && !isRace) {
        timerEl.classList.remove('hidden');
      }
    }

    // Race start prompt - show when in race mode, waiting for player to press L
    const startPromptEl = document.getElementById('race-start-prompt');
    if (startPromptEl) {
      if (g.gameMode === 'race' && g.lapState === 'waiting' && g.aiCars && g.aiCars.length > 0) {
        startPromptEl.classList.remove('hidden');
        // Update prompt based on input method
        const keyEl = document.getElementById('start-prompt-key');
        if (keyEl && g.input) {
          if (g.input.isGamepadActive()) {
            const gamepadType = g.input.getGamepadType();
            if (gamepadType === 'ps5') {
              keyEl.textContent = '[X]';
            } else if (gamepadType === 'xbox') {
              keyEl.textContent = '[A]';
            } else {
              keyEl.textContent = '[BTN 0]';
            }
          } else {
            keyEl.textContent = '[L]';
          }
        }
      } else {
        startPromptEl.classList.add('hidden');
      }
    }

    if (g.lapState === 'countdown') {
      const elapsed = performance.now() - g.lightSequenceStart;
      for (let i = 1; i <= 5; i++) {
        const light = document.getElementById(`light-${i}`);
        if (light) {
          if (i <= g.lightsLit && g.lightsLit < 5) {
            light.classList.add('on');
            light.classList.remove('out');
          } else if (g.lightsLit >= 5) {
            if (elapsed > 5000 + g.lightsOutDelay) {
              light.classList.remove('on');
              light.classList.add('out');
            } else {
              light.classList.add('on');
              light.classList.remove('out');
            }
          } else {
            light.classList.remove('on');
            light.classList.remove('out');
          }
        }
      }

      if (g.jumpStart) {
        currentEl.textContent = 'JUMP START!';
      } else if (g.lightsLit < 5) {
        currentEl.textContent = 'READY';
      } else {
        currentEl.textContent = 'HOLD...';
      }
      currentEl.style.color = '#ff0000';
    } else if (g.lapState === 'racing') {
      const elapsed = performance.now() - g.lapStartTime;
      currentEl.textContent = this.formatLapTime(elapsed);
      currentEl.style.color = '#ffffff';

      if (g.jumpStart && g.jumpStartTime && performance.now() - g.jumpStartTime < 8000) {
        currentEl.textContent = 'JUMP START — +5 SEC';
        currentEl.style.color = '#ff0000';
      }
    } else if (g.lapState === 'waiting') {
      currentEl.textContent = '--:--.---';
      currentEl.style.color = '#ffff00';
    } else {
      currentEl.textContent = '--:--.---';
      currentEl.style.color = '#ffffff';
    }

    if (g.lastLapTime > 0) {
      lastEl.textContent = this.formatLapTime(g.lastLapTime);
    } else {
      lastEl.textContent = '--:--.---';
    }
    if (g.bestLapTime < Infinity) {
      bestEl.textContent = this.formatLapTime(g.bestLapTime);
    }

    // Race position and lap counter
    const posEl = document.getElementById('race-position');
    const lapEl = document.getElementById('race-lap');
    let playerIdx = -1;
    let totalCars = 0;
    if (g.racePositions && g.racePositions.length > 0) {
      playerIdx = g.racePositions.findIndex(e => e.type === 'player');
      totalCars = g.racePositions.length;
      if (posEl) {
        posEl.textContent = g.spectatorMode ? `AI ${totalCars}` : `P${playerIdx + 1}/${totalCars}`;
      }
    } else if (posEl) {
      posEl.textContent = '';
    }
    if (lapEl) {
      if (g.gameMode === 'race') {
        const leaderLap = g.spectatorMode && g.racePositions?.[0]
          ? g.racePositions[0].lapCount
          : g.playerLapCount;
        const displayLap = Math.min(leaderLap + 1, g.raceLaps);
        lapEl.textContent = `LAP ${displayLap}/${g.raceLaps}`;
        lapEl.style.display = 'block';
      } else if (g.gameMode === 'qualifying') {
        lapEl.textContent = 'QUALIFYING';
        lapEl.style.display = 'block';
      } else {
        // Practice modes - hide lap counter or show practice
        lapEl.style.display = 'none';
      }
    }

    if (this.hudPosition) {
      if (g.spectatorMode) {
        this.hudPosition.textContent = 'WATCH';
      } else if (playerIdx >= 0 && g.gameMode === 'qualifying') {
        this.hudPosition.textContent = `P${playerIdx + 1}`;
      } else if (playerIdx >= 0 && g.gameMode === 'race') {
        this.hudPosition.textContent = `P${playerIdx + 1}/${totalCars}`;
      } else {
        this.hudPosition.textContent = '-';
      }
    }
    const lapHeader = document.getElementById('hud-lap');
    const sessionTitle = document.getElementById('hud-session-title');
    if (sessionTitle) {
      sessionTitle.textContent = g.gameMode === 'qualifying'
        ? 'QUALI'
        : (g.gameMode === 'solo_practice' ? 'PRACTICE' : 'RACE');
    }
    if (lapHeader) {
      if (g.gameMode === 'race') {
        const leaderLap = g.spectatorMode && g.racePositions?.[0]
          ? g.racePositions[0].lapCount
          : g.playerLapCount;
        const displayLap = Math.min(leaderLap + 1, g.raceLaps);
        lapHeader.textContent = `${displayLap}/${g.raceLaps}`;
      } else if (g.gameMode === 'qualifying') {
        // Show position instead of repeating 'QUALI'
        const playerIdx = g.racePositions?.findIndex(p => p.type === 'player') ?? -1;
        lapHeader.textContent = playerIdx >= 0 ? `P${playerIdx + 1}` : '--';
      } else {
        lapHeader.textContent = 'PRACTICE';
      }
    }

    // Positions list (only for qualifying and race)
    this._positionsUpdateCounter++;

    const positionsList = document.getElementById('hud-positions-list');
    if (positionsList) {
      if (practiceCardActive || g.gameMode === 'solo_practice' || g.gameMode === 'practice_ai') {
        positionsList.style.display = 'none';
      } else {
        positionsList.style.display = 'block';
      }
    }
    
    if (positionsList && g.racePositions && g.racePositions.length > 0 && 
        this._positionsUpdateCounter % 30 === 0 &&
        (g.gameMode === 'qualifying' || g.gameMode === 'race')) {
      positionsList.innerHTML = '';
      
      // Find fastest lap
      let fastestLapTime = Infinity;
      let fastestLapIdx = -1;
      g.racePositions.forEach((entry, idx) => {
        const bestLap = entry.type === 'player' ? g.bestLapTime : entry.car?.bestLapTime;
        if (bestLap && bestLap < fastestLapTime && bestLap < Infinity) {
          fastestLapTime = bestLap;
          fastestLapIdx = idx;
        }
      });
      
      g.racePositions.forEach((entry, idx) => {
        const div = document.createElement('div');
        div.style.display = 'flex';
        div.style.alignItems = 'center';
        div.style.padding = '4px 10px';
        div.style.fontSize = '12px';
        div.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
        div.style.backgroundColor = entry.type === 'player' ? 'rgba(255,0,0,0.1)' : 'transparent';

        const pos = document.createElement('span');
        pos.textContent = `${idx + 1}`;
        pos.style.minWidth = '22px';
        pos.style.color = '#fff';
        pos.style.fontWeight = '600';
        pos.style.fontSize = '11px';

        const teamBar = document.createElement('span');
        teamBar.style.width = '3px';
        teamBar.style.height = '16px';
        teamBar.style.margin = '0 8px 0 4px';
        teamBar.style.backgroundColor = entry.type === 'player' ? '#ff0000' :
          `#${entry.car.teamColor.toString(16).padStart(6, '0')}`;
        teamBar.style.display = 'inline-block';
        teamBar.style.borderRadius = '1px';

        const name = document.createElement('span');
        if (entry.type === 'player') {
          name.textContent = 'YOU';
          name.style.color = entry.dnf ? '#666' : '#fff';
        } else {
          name.textContent = entry.car.driverCode || `AI${g.aiCars.indexOf(entry.car) + 1}`;
          name.style.color = entry.dnf ? '#666' : '#fff';
        }
        name.style.fontWeight = '700';
        name.style.letterSpacing = '0.3px';
        name.style.minWidth = '35px';
        if (entry.dnf) {
          name.style.textDecoration = 'line-through';
          name.style.opacity = '0.5';
        }

        // Penalty / investigation badge (player only — AI not tracked yet)
        let penaltyBadge = null;
        if (g.raceStewards && entry.type === 'player') {
          const pendingMs = g.raceStewards.getPendingPenaltyMs('player');
          const investigating = g.raceStewards.getInvestigating('player');
          if (pendingMs > 0) {
            penaltyBadge = document.createElement('span');
            penaltyBadge.textContent = `+${pendingMs / 1000}s`;
            penaltyBadge.style.cssText = 'margin-left:5px;font-size:9px;font-weight:700;' +
              'color:#ff4444;background:rgba(255,50,50,0.18);border:1px solid rgba(255,80,80,0.55);' +
              'padding:1px 4px;border-radius:2px;letter-spacing:0.2px;';
            penaltyBadge.title = `Pending ${pendingMs / 1000}s time penalty`;
          } else if (investigating.length > 0) {
            penaltyBadge = document.createElement('span');
            penaltyBadge.textContent = 'INV';
            penaltyBadge.style.cssText = 'margin-left:5px;font-size:9px;font-weight:700;' +
              'color:#ffaa00;background:rgba(255,170,0,0.18);border:1px solid rgba(255,170,0,0.55);' +
              'padding:1px 4px;border-radius:2px;letter-spacing:0.2px;';
            penaltyBadge.title = 'Under investigation';
          }
        }

        const info = document.createElement('span');
        info.style.marginLeft = 'auto';
        info.style.fontSize = '11px';
        info.style.fontVariantNumeric = 'tabular-nums';
        info.style.fontWeight = '500';
        info.style.minWidth = '68px';
        info.style.textAlign = 'right';

        const GAP_MODE_LABELS = { interval: 'Interval', leader: 'Leader Gap', best: 'Best Lap', last: 'Last Lap' };
        if (idx === 0) {
          info.textContent = GAP_MODE_LABELS[this._gapMode] || 'Interval';
          info.style.color = '#666';
          info.style.fontSize = '9px';
          info.style.fontWeight = '600';
          info.style.textTransform = 'uppercase';
        } else {
          if (entry.dnf) {
            info.style.color = '#ff6600';
            info.style.fontWeight = '700';
          } else {
            info.style.color = '#fff';
          }
          if (this._gapMode === 'leader') {
            info.textContent = this.formatRaceGap(entry, g.racePositions[0]);
          } else if (this._gapMode === 'best') {
            info.textContent = entry.bestLap ? this.formatLapTime(entry.bestLap) : '--';
          } else if (this._gapMode === 'last') {
            info.textContent = entry.lastLap ? this.formatLapTime(entry.lastLap) : '--';
          } else {
            info.textContent = this.formatRaceGap(entry, g.racePositions[idx - 1]);
          }
        }

        const tire = document.createElement('span');
        tire.style.marginLeft = '10px';
        tire.style.fontSize = '10px';
        tire.style.fontWeight = '900';
        tire.style.width = '14px';
        tire.style.textAlign = 'center';
        const compound = entry.type === 'player' ?
          g.car.tireCompound :
          (entry.car.physics.tireCompound || 'MEDIUM');
        tire.textContent = compound.charAt(0);
        const tireColors = { SOFT: '#ff0000', MEDIUM: '#ffff00', HARD: '#ffffff', INTER: '#00ff00', WET: '#0088ff' };
        tire.style.color = tireColors[compound] || '#ffff00';
        tire.style.fontStyle = 'italic';

        div.appendChild(pos);
        div.appendChild(teamBar);
        div.appendChild(name);
        if (penaltyBadge) div.appendChild(penaltyBadge);
        div.appendChild(info);
        div.appendChild(tire);
        
        // Fastest lap indicator (purple dot)
        if (idx === fastestLapIdx && fastestLapTime < Infinity) {
          const fastestLap = document.createElement('span');
          fastestLap.style.marginLeft = '4px';
          fastestLap.style.width = '6px';
          fastestLap.style.height = '6px';
          fastestLap.style.backgroundColor = '#b000ff';
          fastestLap.style.borderRadius = '50%';
          fastestLap.style.display = 'inline-block';
          fastestLap.title = 'Fastest Lap';
          div.appendChild(fastestLap);
        }
        
        positionsList.appendChild(div);
      });
    }

    // Tire temps in HUD
    if (this.hudTireFL && g.car && g.car.tireTemp) {
      const temps = g.car.tireTemp;
      const wear = g.car.tireWear || [0, 0, 0, 0];

      this.hudTireFL.textContent = Math.round(temps[0]) + '°';
      this.hudTireFR.textContent = Math.round(temps[1]) + '°';
      this.hudTireRL.textContent = Math.round(temps[2]) + '°';
      this.hudTireRR.textContent = Math.round(temps[3]) + '°';

      [this.hudTireFL, this.hudTireFR, this.hudTireRL, this.hudTireRR].forEach((el, i) => {
        const temp = temps[i];
        if (temp > 100) el.style.color = '#ff0000';
        else if (temp > 90) el.style.color = '#ffaa00';
        else if (temp > 80) el.style.color = '#00ff00';
        else el.style.color = '#0088ff';
      });

      if (this.hudWearFL) this.hudWearFL.textContent = Math.round(wear[0]) + '%';
      if (this.hudWearFR) this.hudWearFR.textContent = Math.round(wear[1]) + '%';
      if (this.hudWearRL) this.hudWearRL.textContent = Math.round(wear[2]) + '%';
      if (this.hudWearRR) this.hudWearRR.textContent = Math.round(wear[3]) + '%';
    }

    if (this.hudTireCompound && g.car) {
      this.hudTireCompound.textContent = g.car.tireCompound;
      const colors = { SOFT: '#ff0000', MEDIUM: '#ffff00', HARD: '#ffffff', INTER: '#00ff00', WET: '#0088ff' };
      this.hudTireCompound.style.color = colors[g.car.tireCompound] || '#ffff00';
    }

    if (this.hudTirePressure && g.car?.getTireHotPressures) {
      const psi = g.car.getTireHotPressures();
      const front = ((psi[0] + psi[1]) * 0.5).toFixed(1);
      const rear = ((psi[2] + psi[3]) * 0.5).toFixed(1);
      this.hudTirePressure.textContent = `F ${front} / R ${rear}`;
    }

    if (this.hudFuelEl && g.car) {
      this.hudFuelEl.textContent = g.car.fuel.toFixed(1) + ' kg';
    }
    if (this.hudFuelLaps && g.car) {
      const estLaps = Math.round(g.car.fuel / 1.8);
      this.hudFuelLaps.textContent = `~${estLaps}`;
    }

    if (this.hudWear && g.car && g.car.tireWear) {
      const avgWear = g.car.tireWear.reduce((a, b) => a + b, 0) / 4;
      this.hudWear.textContent = Math.round(avgWear) + '%';
    }

    if (this.hudBattery && g.car) {
      const battPct = g.car.getBatteryPercent ? g.car.getBatteryPercent() : 100;
      this.hudBattery.textContent = Math.round(battPct) + '%';
    }

    if (this.hudAero && g.car) {
      const mode = g.car.getAeroMode();
      this.hudAero.textContent = mode === 'LOW_DRAG_STRAIGHT' ? 'LOW DRAG' : 'STANDARD';
    }
  }

  getCurrentSector() {
    if (!this.game || !this.game.racingLine || !this.game.car) return '?';

    const waypoint = this.game.playerWaypoint ??
      this.game.racePositions?.find(entry => entry.type === 'player')?.wp ??
      this.game.racePositions?.[0]?.wp;
    if (waypoint === undefined || waypoint === null) return '?';

    const distance = this.game.getRaceLapDistance
      ? this.game.getRaceLapDistance(waypoint)
      : this.game.racingLine.cumulativeDistances?.[waypoint];
    return this.game.getSectorForDistance
      ? this.game.getSectorForDistance(distance)
      : Math.min(3, Math.floor((waypoint / this.game.racingLine.waypoints.length) * 3) + 1);
  }
}

Object.assign(HUDManager.prototype, hudTimingMethods, hudDamageMethods, hudPitDebugMethods, hudMinimapMethods);
