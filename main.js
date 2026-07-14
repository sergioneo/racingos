// Main entry point

import * as THREE from 'three';
import { Game } from './game.js';
import { TIRE_PRESSURE } from './physics.js';
import { getStoredRaceEngineerMode, setStoredRaceEngineerMode } from './race-engineer.js';
import { normalizeRaceStrategy, getSessionRaceStrategy, getRaceStrategyOptions, getRaceStrategySummary } from './race/race-strategy.js';
import { getRandomDriverPool, getTeamByName, getTeamCarPerformance } from './ai/drivers.js';
import { GFC_CALENDAR, WEATHER_PRESETS } from './menu/data.js';
import { escapeHtml, formatTrackType, formatWetness, formatWind, getTeamTierLabel, getTeamColor } from './menu/format.js';

// GFC Season 1 Calendar

const RECENT_TRACKS_KEY = 'racingos_recent_tracks';
const LAST_SETUP_KEY = 'racingos_last_setup';
const GARAGE_SECTIONS_KEY = 'racingos_garage_sections';
const PREFERRED_TRACK_IDS = new Set(['miami', 'silverstone']);
const NOT_RECOMMENDED_TRACKS = {
  suzuka: 'Figure-8 overpass is not modeled reliably yet',
  monaco: 'Historic 1929-style layout; race flow is not representative yet',
};

const FS_MODE_KEY = 'racingos_full_sim_mode';
const APPROVED_CIRCUIT_IDS = new Set(['miami', 'silverstone']);
{
  const fsParam = new URLSearchParams(window.location.search).get('fullSimMode');
  if (fsParam === '1' || fsParam === 'true' || fsParam === 'yes') {
    localStorage.setItem(FS_MODE_KEY, '1');
  } else if (fsParam === '0' || fsParam === 'false' || fsParam === 'no') {
    localStorage.removeItem(FS_MODE_KEY);
  }
}
const isFullSimMode = localStorage.getItem(FS_MODE_KEY) === '1';

let selectedTrack = null;
let gameInstance = null;

function loadStoredNumber(key, fallback, min, max) {
  const value = Number.parseInt(localStorage.getItem(key), 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function loadStoredFloat(key, fallback, min, max) {
  const value = Number.parseFloat(localStorage.getItem(key));
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

// Load saved team from localStorage or default to Zenith Motorsport
let selectedTeam = localStorage.getItem('racingos_selected_team') || 'Zenith Motorsport';
let selectedTireCompound = localStorage.getItem('racingos_selected_tire_compound') || 'MEDIUM';
let selectedFrontPressure = loadStoredFloat(
  'racingos_front_pressure',
  TIRE_PRESSURE.DEFAULT_COLD.FRONT,
  TIRE_PRESSURE.RANGE.FRONT.MIN,
  TIRE_PRESSURE.RANGE.FRONT.MAX
);
let selectedRearPressure = loadStoredFloat(
  'racingos_rear_pressure',
  TIRE_PRESSURE.DEFAULT_COLD.REAR,
  TIRE_PRESSURE.RANGE.REAR.MIN,
  TIRE_PRESSURE.RANGE.REAR.MAX
);
let selectedFuelLoad = loadStoredNumber('racingos_selected_fuel_load', 50, 10, 110);
let selectedAICount = loadStoredNumber('racingos_ai_count', 5, 1, 19);
let selectedRaceLaps = loadStoredNumber('racingos_race_laps', 3, 1, 20);
let selectedGridPosition = loadStoredNumber('racingos_grid_position', 5, 1, 20);
let selectedMode = !isFullSimMode
  ? 'time_trial'
  : (localStorage.getItem('racingos_selected_mode') || 'race');
let selectedDifficulty = localStorage.getItem('racingos_selected_difficulty') || 'hard';
let selectedTC = localStorage.getItem('racingos_selected_tc');
selectedTC = selectedTC == null ? true : selectedTC === '1';
let selectedABS = localStorage.getItem('racingos_selected_abs');
selectedABS = selectedABS == null ? true : selectedABS === '1';
let selectedDamageMode = localStorage.getItem('racingos_damage_mode') || 'some';
let selectedRaceEngineerMode = getStoredRaceEngineerMode();
let selectedRaceStrategy = localStorage.getItem('racingos_race_strategy') || 'balanced';
const DAMAGE_MODE_LABELS = {
  none: 'No Damage',
  some: 'Some Damage',
  sim: 'Sim Racing',
  realistic: 'Realistic'
};
const DAMAGE_MODE_DESCRIPTIONS = {
  none: 'Impacts affect motion only',
  some: 'Forgiving component damage',
  sim: 'Baseline race consequences',
  realistic: 'Punishing impact failures'
};
const DAMAGE_MODE_ORDER = ['none', 'some', 'sim', 'realistic'];
if (!DAMAGE_MODE_LABELS[selectedDamageMode]) selectedDamageMode = 'some';
const ENGINEER_MODE_LABELS = {
  quiet: 'Engineer Quiet',
  standard: 'Engineer Standard',
  talkative: 'Engineer Talkative'
};
const ENGINEER_MODE_DESCRIPTIONS = {
  quiet: 'Critical calls, damage, flags and pit state',
  standard: 'Major race events, lap timing and car status',
  talkative: 'More frequent sector, traffic and gap updates'
};
const ENGINEER_MODE_ORDER = ['quiet', 'standard', 'talkative'];
if (!ENGINEER_MODE_LABELS[selectedRaceEngineerMode]) selectedRaceEngineerMode = 'standard';
const RACE_STRATEGY_OPTIONS = getRaceStrategyOptions();
if (!RACE_STRATEGY_OPTIONS.some(option => option.id === selectedRaceStrategy)) selectedRaceStrategy = 'balanced';
const TIRE_COMPOUND_LABELS = {
  SOFT: 'Soft',
  MEDIUM: 'Medium',
  HARD: 'Hard',
  INTER: 'Intermediate',
  WET: 'Wet'
};
const TIRE_COMPOUND_ORDER = Object.keys(TIRE_COMPOUND_LABELS);

let selectedWeather = localStorage.getItem('racingos_weather') || 'dynamic';
let selectedTrackId = localStorage.getItem('racingos_selected_track_id') || '';
if (!isFullSimMode && selectedTrackId && !APPROVED_CIRCUIT_IDS.has(selectedTrackId)) {
  selectedTrackId = '';
}
if (!WEATHER_PRESETS[selectedWeather]) selectedWeather = 'dynamic';
if (!['race', 'spectator', 'practice', 'time_trial'].includes(selectedMode)) selectedMode = 'race';
if (!['easy', 'medium', 'hard'].includes(selectedDifficulty)) selectedDifficulty = 'hard';
if (!TIRE_COMPOUND_ORDER.includes(selectedTireCompound)) selectedTireCompound = 'MEDIUM';
if (!isFullSimMode && !['clear', 'light_cloud'].includes(selectedWeather)) selectedWeather = 'clear';
if (!isFullSimMode && ['INTER', 'WET'].includes(selectedTireCompound)) selectedTireCompound = 'MEDIUM';

function getStoredLastSetup() {
  try {
    const raw = localStorage.getItem(LAST_SETUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function getStoredTrack(trackId) {
  return GFC_CALENDAR.find(track => track.id === trackId) || null;
}

function loadGarageSectionState() {
  try {
    const raw = localStorage.getItem(GARAGE_SECTIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveGarageSectionState(state) {
  try {
    localStorage.setItem(GARAGE_SECTIONS_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage failures.
  }
}

function garageSectionKeyFromTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function getGarageSectionSubtitle(key) {
  switch (key) {
    case 'team':
      return `${selectedTeam} • ${getTeamTierLabel(selectedTeam)}`;
    case 'tire-compound':
      return `${TIRE_COMPOUND_LABELS[selectedTireCompound] || 'Medium'} tires`;
    case 'tire-pressure':
      return `F ${selectedFrontPressure.toFixed(1)} / R ${selectedRearPressure.toFixed(1)} psi`;
    case 'fuel-load':
      return `${selectedFuelLoad} kg fuel`;
    case 'assists':
      return `TC ${selectedTC ? 'On' : 'Off'} • ABS ${selectedABS ? 'On' : 'Off'} • ${DAMAGE_MODE_LABELS[selectedDamageMode] || selectedDamageMode} • ${ENGINEER_MODE_LABELS[selectedRaceEngineerMode] || selectedRaceEngineerMode} • ${getSelectedRaceStrategy().label}`;
    case 'weather-conditions':
      return WEATHER_PRESETS[selectedWeather]?.name || 'Dynamic';
    case 'ai-difficulty':
      return `${selectedDifficulty.toUpperCase()} AI`;
    case 'ai-opponents':
      return `${selectedAICount} cars`;
    case 'starting-grid-position':
      return `P${selectedGridPosition} start`;
    case 'race-distance':
      return `${selectedRaceLaps} laps`;
    default: {
      if (key === 'damage-model') return DAMAGE_MODE_LABELS[selectedDamageMode] || selectedDamageMode;
      if (key === 'race-engineer') return ENGINEER_MODE_LABELS[selectedRaceEngineerMode] || selectedRaceEngineerMode;
      if (key === 'race-strategy') return `${getSelectedRaceStrategy().label} • ${getSelectedRaceStrategy().paceMode.toUpperCase()}`;
      return '';
    }
  }
}

function updateGarageSectionSubtitles() {
  const sections = document.querySelectorAll('#garage .setup-section[data-section-key]');
  sections.forEach(section => {
    const titleEl = section.querySelector('.setup-section-title');
    const subtitleEl = section.querySelector('.setup-section-subtitle');
    if (!titleEl || !subtitleEl) return;
    const key = section.dataset.sectionKey;
    subtitleEl.textContent = getGarageSectionSubtitle(key);
  });
}

function initGarageSections() {
  const sections = document.querySelectorAll('#garage .setup-section');
  if (!sections.length) return;

  const stored = loadGarageSectionState();
  const defaultsOpen = new Set([
    'team',
    'tire-compound',
    'tire-pressure',
    'fuel-load',
  ]);

  sections.forEach((section, index) => {
    if (section.dataset.accordionInitialized === '1') return;
    const titleEl = section.querySelector(':scope > h3');
    if (!titleEl) return;

    const title = titleEl.textContent.trim();
    const key = section.dataset.sectionKey || garageSectionKeyFromTitle(title) || `section-${index}`;
    section.dataset.sectionKey = key;
    section.dataset.accordionInitialized = '1';

    const body = document.createElement('div');
    body.className = 'setup-section-body';

    const nodes = Array.from(section.childNodes).filter(node => node !== titleEl);
    nodes.forEach(node => body.appendChild(node));

    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'setup-section-toggle';
    toggle.innerHTML = `
      <span class="setup-section-copy">
        <span class="setup-section-title">${escapeHtml(title)}</span>
        <span class="setup-section-subtitle">${escapeHtml(getGarageSectionSubtitle(key))}</span>
      </span>
      <span class="setup-section-chevron" aria-hidden="true">▾</span>
    `;

    toggle.addEventListener('click', () => {
      const nextCollapsed = !section.classList.contains('is-collapsed');
      section.classList.toggle('is-collapsed', nextCollapsed);
      body.hidden = nextCollapsed;
      stored[key] = !nextCollapsed;
      saveGarageSectionState(stored);
    });

    section.textContent = '';
    section.appendChild(toggle);
    section.appendChild(body);

    const isOpen = stored[key] ?? defaultsOpen.has(key);
    section.classList.toggle('is-collapsed', !isOpen);
    body.hidden = !isOpen;
  });

  updateGarageSectionSubtitles();
}

function persistCurrentSetup() {
  const payload = {
    trackId: selectedTrack?.id || selectedTrackId || null,
    mode: selectedMode,
    team: selectedTeam,
    tireCompound: selectedTireCompound,
    frontPressure: selectedFrontPressure,
    rearPressure: selectedRearPressure,
    fuelLoad: selectedFuelLoad,
    aiCount: selectedAICount,
    raceLaps: selectedRaceLaps,
    gridPosition: selectedGridPosition,
    difficulty: selectedDifficulty,
    tcEnabled: selectedTC,
    absEnabled: selectedABS,
    damageMode: selectedDamageMode,
    raceEngineerMode: selectedRaceEngineerMode,
    raceStrategy: selectedRaceStrategy,
    weather: selectedWeather,
  };
  localStorage.setItem(LAST_SETUP_KEY, JSON.stringify(payload));
  if (payload.trackId) localStorage.setItem('racingos_selected_track_id', payload.trackId);
  localStorage.setItem('racingos_selected_team', selectedTeam);
  localStorage.setItem('racingos_selected_tire_compound', selectedTireCompound);
  localStorage.setItem('racingos_selected_mode', selectedMode);
  localStorage.setItem('racingos_selected_difficulty', selectedDifficulty);
  localStorage.setItem('racingos_selected_tc', selectedTC ? '1' : '0');
  localStorage.setItem('racingos_selected_abs', selectedABS ? '1' : '0');
  localStorage.setItem('racingos_selected_fuel_load', String(selectedFuelLoad));
}

const storedSetup = getStoredLastSetup();
if (storedSetup) {
  if (storedSetup.mode) selectedMode = storedSetup.mode;
  if (storedSetup.team) selectedTeam = storedSetup.team;
  if (storedSetup.tireCompound) selectedTireCompound = storedSetup.tireCompound;
  if (Number.isFinite(Number(storedSetup.frontPressure))) selectedFrontPressure = Number(storedSetup.frontPressure);
  if (Number.isFinite(Number(storedSetup.rearPressure))) selectedRearPressure = Number(storedSetup.rearPressure);
  if (Number.isFinite(Number(storedSetup.fuelLoad))) selectedFuelLoad = Number(storedSetup.fuelLoad);
  if (Number.isFinite(Number(storedSetup.aiCount))) selectedAICount = Number(storedSetup.aiCount);
  if (Number.isFinite(Number(storedSetup.raceLaps))) selectedRaceLaps = Number(storedSetup.raceLaps);
  if (Number.isFinite(Number(storedSetup.gridPosition))) selectedGridPosition = Number(storedSetup.gridPosition);
  if (storedSetup.difficulty) selectedDifficulty = storedSetup.difficulty;
  if (typeof storedSetup.tcEnabled === 'boolean') selectedTC = storedSetup.tcEnabled;
  if (typeof storedSetup.absEnabled === 'boolean') selectedABS = storedSetup.absEnabled;
  if (storedSetup.damageMode) selectedDamageMode = storedSetup.damageMode;
  if (storedSetup.raceEngineerMode) selectedRaceEngineerMode = storedSetup.raceEngineerMode;
  if (storedSetup.raceStrategy) selectedRaceStrategy = storedSetup.raceStrategy;
  if (storedSetup.weather) selectedWeather = storedSetup.weather;
  if (storedSetup.trackId) selectedTrackId = storedSetup.trackId;
}

function getRecentTrackIds() {
  try {
    const ids = JSON.parse(localStorage.getItem(RECENT_TRACKS_KEY) || '[]');
    if (!Array.isArray(ids)) return [];
    const validIds = new Set(GFC_CALENDAR.map(track => track.id));
    return ids.filter(id => validIds.has(id)).slice(0, 5);
  } catch {
    return [];
  }
}

function recordRecentTrack(trackId) {
  const recent = getRecentTrackIds().filter(id => id !== trackId);
  recent.unshift(trackId);
  localStorage.setItem(RECENT_TRACKS_KEY, JSON.stringify(recent.slice(0, 5)));
}

function getCircuitTier(track, recentIds = getRecentTrackIds()) {
  if (NOT_RECOMMENDED_TRACKS[track.id]) return 'not-recommended';
  if (recentIds.includes(track.id) || PREFERRED_TRACK_IDS.has(track.id)) return 'preferred';
  return 'good';
}

function getCircuitTierLabel(tier) {
  if (tier === 'preferred') return 'Preferred';
  if (tier === 'not-recommended') return 'Not Recommended';
  return 'Good to Race';
}

function getCircuitTierNote(track, tier, recentIds) {
  if (recentIds.includes(track.id)) return 'Recently played';
  if (tier === 'preferred') return 'Vetted circuit';
  if (tier === 'not-recommended') return NOT_RECOMMENDED_TRACKS[track.id];
  return 'Raceable, still being refined';
}

// Map mode-select card choices to internal game modes
function getGameMode() {
  if (selectedMode === 'race' || selectedMode === 'spectator') return 'race';
  if (selectedMode === 'time_trial') return 'qualifying';
  if (selectedMode === 'practice') return 'solo_practice';
  return selectedMode;
}

function getSelectedRaceStrategy() {
  return getSessionRaceStrategy(selectedRaceStrategy, selectedRaceLaps);
}

// ── Screen 1: Mode Select ──

function initModeSelect() {
  if (!isFullSimMode) {
    document.querySelectorAll('#mode-select .mode-card:not([data-mode="time_trial"])').forEach(card => {
      card.style.display = 'none';
    });
    const circuitStep = document.querySelector('#mode-select .mode-step:nth-child(2) p');
    if (circuitStep) circuitStep.textContent = 'Select from available venues.';
  }

  const cards = document.querySelectorAll('#mode-select .mode-card');
  cards.forEach(card => {
    card.addEventListener('click', () => {
      selectedMode = card.dataset.mode;
      persistCurrentSetup();
      showTrackSelector();
    });
  });

  // Help button
  const helpButton = document.getElementById('help-button');
  const controlsModal = document.getElementById('controls-modal');
  const controlsClose = document.getElementById('controls-close');

  helpButton.addEventListener('click', () => {
    controlsModal.classList.remove('hidden');
  });

  controlsClose.addEventListener('click', () => {
    controlsModal.classList.add('hidden');
  });

  controlsModal.addEventListener('click', (e) => {
    if (e.target === controlsModal) {
      controlsModal.classList.add('hidden');
    }
  });
}

// ── Screen 2: Track Selector ──

function initTrackSelector() {
  const trackGrid = document.getElementById('track-grid');
  const startButton = document.getElementById('start-button');
  const selectionInfo = document.getElementById('selection-info');

  const flags = {
    'Australia': '🇦🇺', 'China': '🇨🇳', 'Japan': '🇯🇵', 'Bahrain': '🇧🇭',
    'Saudi Arabia': '🇸🇦', 'USA': '🇺🇸', 'Italy': '🇮🇹', 'Monaco': '🇲🇨',
    'Canada': '🇨🇦', 'Spain': '🇪🇸', 'Austria': '🇦🇹', 'Great Britain': '🇬🇧',
    'Belgium': '🇧🇪', 'Hungary': '🇭🇺', 'Netherlands': '🇳🇱', 'Azerbaijan': '🇦🇿',
    'Singapore': '🇸🇬', 'Mexico': '🇲🇽', 'Brazil': '🇧🇷', 'Qatar': '🇶🇦', 'UAE': '🇦🇪'
  };

  const selectTrack = (track, card) => {
    document.querySelectorAll('.track-card').forEach(c => c.classList.remove('selected'));
    card.classList.add('selected');
    selectedTrack = track;
    selectedTrackId = track.id;
    persistCurrentSetup();
    startButton.disabled = false;
    selectionInfo.classList.add('has-selection');
    const recentIds = getRecentTrackIds();
    const tier = getCircuitTier(track, recentIds);
    selectionInfo.innerHTML = `<strong>${track.name}</strong> &bull; ${getCircuitTierLabel(tier)} &bull; ${track.circuit} &bull; ${track.country}`;
  };

  const createTrackCard = (track, tier, recentIds) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `track-card track-card-${tier}`;
    card.dataset.trackId = track.id;
    card.innerHTML = `
      <div class="track-card-inner">
        <div class="track-card-header">
          <div class="round">R${track.round.toString().padStart(2, '0')}</div>
          <div class="country-flag">${flags[track.country] || '🏁'}</div>
        </div>
        <div class="track-card-main">
          <h3>${track.name.replace(' Race', '')}</h3>
          <div class="circuit-name">${track.circuit}</div>
        </div>
        <div class="track-meta">
          <div class="meta-item">
            <svg viewBox="0 0 12 12" fill="none">
              <path d="M2 4 L10 4 L10 8 L2 8 Z" stroke="currentColor" stroke-width="1.2"/>
              <path d="M2 6 L10 6" stroke="currentColor" stroke-width="0.8" opacity="0.5"/>
            </svg>
            <span>${track.length}</span>
          </div>
          <div class="meta-item">
            <span>${track.country}</span>
          </div>
        </div>
        <div class="track-tier-note">${getCircuitTierNote(track, tier, recentIds)}</div>
      </div>
    `;

    card.addEventListener('click', () => selectTrack(track, card));
    return card;
  };

  const createSection = (tier, title, description, tracks, recentIds) => {
    if (tracks.length === 0) return;
    const section = document.createElement('section');
    section.className = `track-tier-section track-tier-${tier}`;
    section.innerHTML = `
      <div class="track-tier-header">
        <div>
          <div class="track-tier-kicker">${getCircuitTierLabel(tier)}</div>
          <h2>${title}</h2>
        </div>
        <div class="track-tier-count">${tracks.length.toString().padStart(2, '0')}</div>
      </div>
      <p>${description}</p>
      <div class="track-tier-grid"></div>
    `;
    const sectionGrid = section.querySelector('.track-tier-grid');
    tracks.forEach(track => sectionGrid.appendChild(createTrackCard(track, tier, recentIds)));
    trackGrid.appendChild(section);
  };

  const renderTrackSelector = () => {
    const recentIds = getRecentTrackIds();
    const grouped = {
      preferred: [],
      good: [],
      'not-recommended': [],
    };

    const calendar = isFullSimMode
      ? GFC_CALENDAR
      : GFC_CALENDAR.filter(t => APPROVED_CIRCUIT_IDS.has(t.id));
    calendar.forEach(track => {
      grouped[getCircuitTier(track, recentIds)].push(track);
    });

    trackGrid.innerHTML = '';
    createSection(
      'preferred',
      'Preferred Circuits',
      'Recently played and vetted circuits that currently produce the best sessions.',
      grouped.preferred,
      recentIds
    );
    createSection(
      'good',
      'Good to Race',
      'Raceable circuits with solid simulation behavior, though still being refined.',
      grouped.good,
      recentIds
    );
    createSection(
      'not-recommended',
      'Not Recommended',
      'Available for testing, but known track-model limits can hurt the simulation.',
      grouped['not-recommended'],
      recentIds
    );

    if (selectedTrack) {
      const selectedCard = trackGrid.querySelector(`[data-track-id="${selectedTrack.id}"]`);
      if (selectedCard) selectedCard.classList.add('selected');
    } else if (selectedTrackId) {
      const storedTrack = getStoredTrack(selectedTrackId);
      if (storedTrack) {
        selectedTrack = storedTrack;
        const selectedCard = trackGrid.querySelector(`[data-track-id="${storedTrack.id}"]`);
        if (selectedCard) selectedCard.classList.add('selected');
        const recentIds = getRecentTrackIds();
        const tier = getCircuitTier(storedTrack, recentIds);
        selectionInfo.classList.add('has-selection');
        selectionInfo.innerHTML = `<strong>${storedTrack.name}</strong> &bull; ${getCircuitTierLabel(tier)} &bull; ${storedTrack.circuit} &bull; ${storedTrack.country}`;
        startButton.disabled = false;
      }
    }
  };

  renderTrackSelector();

  window.refreshTrackSelector = renderTrackSelector;

  document.getElementById('track-selector').addEventListener('track-selector:refresh', () => {
    renderTrackSelector();
  });

  // Back button → mode select
  document.getElementById('track-back').addEventListener('click', () => {
    document.getElementById('track-selector').classList.add('hidden');
    document.getElementById('mode-select').classList.remove('hidden');
    resetTrackSelection();
  });

  // Continue → garage
  startButton.addEventListener('click', () => {
    if (selectedTrack) {
      showGarage();
    }
  });
}

function showTrackSelector() {
  document.getElementById('mode-select').classList.add('hidden');
  document.getElementById('track-selector').classList.remove('hidden');
  window.refreshTrackSelector?.();
}

function resetTrackSelection() {
  selectedTrack = null;
  document.getElementById('start-button').disabled = true;
  const selectionInfo = document.getElementById('selection-info');
  selectionInfo.classList.remove('has-selection');
  selectionInfo.textContent = 'Select a circuit to continue';
  document.querySelectorAll('.track-card').forEach(c => c.classList.remove('selected'));
}

// ── Screen 3: Garage ──

function showGarage() {
  document.getElementById('track-selector').classList.add('hidden');
  document.getElementById('garage').classList.remove('hidden');
  updateGarageForMode();
  initGarageSections();
  updateGarageSummary();
}

function updateGarageForMode() {
  const raceOnlySections = document.querySelectorAll('.garage-race-only');
  const aiSection = document.getElementById('section-ai');
  const gridSection = document.getElementById('section-grid');
  const isRaceLike = selectedMode === 'race' || selectedMode === 'spectator';

  if (isRaceLike) {
    raceOnlySections.forEach(s => s.style.display = 'block');
    aiSection.style.display = 'block';
    if (gridSection) {
      gridSection.style.display = selectedMode === 'spectator' ? 'none' : 'block';
    }
    if (selectedAICount < 1) {
      selectedAICount = 5;
      document.getElementById('ai-slider').value = 5;
      document.getElementById('ai-count').textContent = '5';
    }
  } else if (selectedMode === 'practice') {
    raceOnlySections.forEach(s => s.style.display = 'none');
    aiSection.style.display = 'none';
  } else {
    // time_trial
    raceOnlySections.forEach(s => s.style.display = 'none');
    aiSection.style.display = 'none';
  }
}

function updateGridPositionDisplay() {
  const gridPosition = document.getElementById('grid-position');
  const gridSuffix = document.getElementById('grid-suffix');
  const gridInfo = document.getElementById('grid-info');
  if (!gridPosition || !gridSuffix || !gridInfo) return;

  gridPosition.textContent = selectedGridPosition;
  const suffixes = ['th', 'st', 'nd', 'rd'];
  const v = selectedGridPosition % 100;
  const suffix = suffixes[(v - 20) % 10] || suffixes[v] || suffixes[0];
  gridSuffix.textContent = suffix;

  const positionText = selectedGridPosition === 1 ? 'Pole position!' :
                      selectedGridPosition <= 3 ? 'Front row start' :
                      selectedGridPosition <= 10 ? 'Top 10 start' :
                      'Back of the grid';
  gridInfo.textContent = `Start from ${selectedGridPosition}${suffix} position - ${positionText}`;
}

function initGarage() {
  // Team selection - restore saved team selection in UI
  document.querySelectorAll('#team-selector .tire-option').forEach(option => {
    if (option.dataset.team === selectedTeam) {
      option.classList.add('selected');
    } else {
      option.classList.remove('selected');
    }
  });

  // Team selection
  document.querySelectorAll('#team-selector .tire-option').forEach(option => {
    option.addEventListener('click', () => {
      document.querySelectorAll('#team-selector .tire-option').forEach(o => o.classList.remove('selected'));
      option.classList.add('selected');
      selectedTeam = option.dataset.team;
      // Save to localStorage
      localStorage.setItem('racingos_selected_team', selectedTeam);
      persistCurrentSetup();
      updateGarageSummary();
    });
  });

  // Tire selection
  if (!TIRE_COMPOUND_ORDER.includes(selectedTireCompound)) selectedTireCompound = 'MEDIUM';
  if (!isFullSimMode) {
    document.querySelectorAll('#tire-selector .tire-option').forEach(option => {
      if (['INTER', 'WET'].includes(option.dataset.compound)) option.style.display = 'none';
    });
  }
  document.querySelectorAll('#tire-selector .tire-option').forEach(option => {
    option.classList.toggle('selected', option.dataset.compound === selectedTireCompound);
  });
  document.querySelectorAll('#tire-selector .tire-option').forEach(option => {
    option.addEventListener('click', () => {
      document.querySelectorAll('#tire-selector .tire-option').forEach(o => o.classList.remove('selected'));
      option.classList.add('selected');
      selectedTireCompound = option.dataset.compound;
      persistCurrentSetup();
      updateGarageSummary();
    });
  });

  setupPressureControls();

  // Fuel slider
  const fuelSlider = document.getElementById('fuel-slider');
  const fuelAmount = document.getElementById('fuel-amount');
  const fuelInfo = document.getElementById('fuel-info');

  fuelSlider.addEventListener('input', () => {
    selectedFuelLoad = parseInt(fuelSlider.value);
    fuelAmount.textContent = selectedFuelLoad;
    const estLaps = Math.round(selectedFuelLoad / 1.8);
    const weightPenalty = ((selectedFuelLoad - 10) * 0.03).toFixed(1);
    fuelInfo.innerHTML = `Estimated: <strong>~${estLaps} laps</strong> &bull; Weight penalty: <strong>~${weightPenalty}s/lap</strong>`;
    persistCurrentSetup();
    updateGarageSummary();
  });

  // Assists
  document.querySelectorAll('#assists-selector .tire-option').forEach(option => {
    option.addEventListener('click', () => {
      const isSelected = option.classList.toggle('selected');
      const indicator = option.querySelector('.assist-indicator');
      indicator.classList.toggle('on', isSelected);
      if (option.dataset.assist === 'tc') selectedTC = isSelected;
      if (option.dataset.assist === 'abs') selectedABS = isSelected;
      persistCurrentSetup();
      updateGarageSummary();
    });
  });

  const engineerPrev = document.getElementById('engineer-prev');
  const engineerNext = document.getElementById('engineer-next');
  if (engineerPrev && engineerNext) {
    engineerPrev.addEventListener('click', () => cycleEngineerMode(-1));
    engineerNext.addEventListener('click', () => cycleEngineerMode(1));
    updateEngineerSelector();
  }

  const strategyPrev = document.getElementById('strategy-prev');
  const strategyNext = document.getElementById('strategy-next');
  if (strategyPrev && strategyNext) {
    strategyPrev.addEventListener('click', () => cycleStrategyMode(-1));
    strategyNext.addEventListener('click', () => cycleStrategyMode(1));
    updateStrategySelector();
  }

  const damagePrev = document.getElementById('damage-prev');
  const damageNext = document.getElementById('damage-next');
  if (damagePrev && damageNext) {
    damagePrev.addEventListener('click', () => cycleDamageMode(-1));
    damageNext.addEventListener('click', () => cycleDamageMode(1));
    updateDamageSelector();
  }

  // Weather selection - restore saved weather selection in UI
  if (!isFullSimMode) {
    document.querySelectorAll('#weather-selector .tire-option').forEach(option => {
      if (!['clear', 'light_cloud'].includes(option.dataset.weather)) option.style.display = 'none';
    });
  }
  document.querySelectorAll('#weather-selector .tire-option').forEach(option => {
    if (option.dataset.weather === selectedWeather) {
      option.classList.add('selected');
    } else {
      option.classList.remove('selected');
    }
  });

  // Weather selection
  document.querySelectorAll('#weather-selector .tire-option').forEach(option => {
    option.addEventListener('click', () => {
      document.querySelectorAll('#weather-selector .tire-option').forEach(o => o.classList.remove('selected'));
      option.classList.add('selected');
      selectedWeather = option.dataset.weather;
      localStorage.setItem('racingos_weather', selectedWeather);
      persistCurrentSetup();
      updateGarageSummary();
    });
  });

  // Difficulty selection
  document.querySelectorAll('#difficulty-selector .tire-option').forEach(option => {
    option.addEventListener('click', () => {
      document.querySelectorAll('#difficulty-selector .tire-option').forEach(o => o.classList.remove('selected'));
      option.classList.add('selected');
      selectedDifficulty = option.dataset.difficulty;
      persistCurrentSetup();
      updateGarageSummary();
    });
  });

  // AI slider
  const aiSlider = document.getElementById('ai-slider');
  const aiCount = document.getElementById('ai-count');
  aiSlider.value = selectedAICount;
  aiCount.textContent = selectedAICount;
  aiSlider.addEventListener('input', () => {
    selectedAICount = parseInt(aiSlider.value);
    aiCount.textContent = selectedAICount;
    localStorage.setItem('racingos_ai_count', selectedAICount);
    persistCurrentSetup();
    updateGarageSummary();
  });

  // Laps slider
  const lapsSlider = document.getElementById('laps-slider');
  const lapsCount = document.getElementById('laps-count');
  lapsSlider.value = selectedRaceLaps;
  lapsCount.textContent = selectedRaceLaps;
  lapsSlider.addEventListener('input', () => {
    selectedRaceLaps = parseInt(lapsSlider.value);
    lapsCount.textContent = selectedRaceLaps;
    localStorage.setItem('racingos_race_laps', selectedRaceLaps);
    persistCurrentSetup();
    updateGarageSummary();
  });

  // Grid position slider
  const gridSlider = document.getElementById('grid-slider');
  if (gridSlider) {
    gridSlider.value = selectedGridPosition;
    updateGridPositionDisplay();
    gridSlider.addEventListener('input', () => {
      selectedGridPosition = parseInt(gridSlider.value);
      localStorage.setItem('racingos_grid_position', selectedGridPosition);
      persistCurrentSetup();
      updateGridPositionDisplay();
      updateGarageSummary();
    });
  }

  // Back button → track selector
  document.getElementById('garage-back').addEventListener('click', () => {
    document.getElementById('garage').classList.add('hidden');
    document.getElementById('track-selector').classList.remove('hidden');
  });

  // Go button → start game
  document.getElementById('garage-go').addEventListener('click', () => {
    if (selectedTrack) {
      document.getElementById('garage').classList.add('hidden');
      persistCurrentSetup();
      startGame(selectedTrack);
    }
  });

}

function setupPressureControls() {
  const frontSlider = document.getElementById('front-pressure-slider');
  const rearSlider = document.getElementById('rear-pressure-slider');
  if (!frontSlider || !rearSlider) return;

  frontSlider.value = selectedFrontPressure.toFixed(1);
  rearSlider.value = selectedRearPressure.toFixed(1);

  const updatePresetSelection = () => {
    const presets = document.querySelectorAll('[data-pressure-preset]');
    const front = selectedFrontPressure;
    const rear = selectedRearPressure;
    const balanced = TIRE_PRESSURE.DEFAULT_COLD;
    let active = null;
    if (front === balanced.FRONT && rear === balanced.REAR) active = 'balanced';
    if (front === balanced.FRONT - 1 && rear === balanced.REAR - 1) active = 'grip';
    if (front === balanced.FRONT + 1 && rear === balanced.REAR + 1) active = 'efficiency';
    presets.forEach(button => button.classList.toggle('selected', button.dataset.pressurePreset === active));
  };

  const updatePressureDisplay = () => {
    document.getElementById('front-pressure-amount').textContent = selectedFrontPressure.toFixed(1);
    document.getElementById('rear-pressure-amount').textContent = selectedRearPressure.toFixed(1);
    const frontDelta = selectedFrontPressure - TIRE_PRESSURE.DEFAULT_COLD.FRONT;
    const rearDelta = selectedRearPressure - TIRE_PRESSURE.DEFAULT_COLD.REAR;
    const avgDelta = (frontDelta + rearDelta) * 0.5;
    const grip = avgDelta < -0.4 ? 'more low-speed grip' : avgDelta > 0.4 ? 'sharper, lower peak grip' : 'balanced grip';
    const warmup = avgDelta < -0.4 ? 'faster warmup' : avgDelta > 0.4 ? 'slower warmup' : 'balanced warmup';
    const wear = avgDelta < -0.4 ? 'higher heat/wear' : avgDelta > 0.4 ? 'nervous traction' : 'balanced wear';
    const speed = avgDelta < -0.4 ? 'more drag' : avgDelta > 0.4 ? 'better top speed' : 'balanced top speed';
    const balance = frontDelta - rearDelta;
    const handling = balance > 0.4 ? 'more rotation' : balance < -0.4 ? 'more rear stability' : 'neutral balance';
    const effects = document.getElementById('pressure-effects');
    if (effects) effects.textContent = `${grip} | ${warmup} | ${wear} | ${speed} | ${handling}`;
    updatePresetSelection();
  };

  const commitPressure = () => {
    selectedFrontPressure = Number.parseFloat(frontSlider.value);
    selectedRearPressure = Number.parseFloat(rearSlider.value);
    localStorage.setItem('racingos_front_pressure', selectedFrontPressure.toFixed(1));
    localStorage.setItem('racingos_rear_pressure', selectedRearPressure.toFixed(1));
    persistCurrentSetup();
    updatePressureDisplay();
    updateGarageSummary();
  };

  frontSlider.addEventListener('input', commitPressure);
  rearSlider.addEventListener('input', commitPressure);

  document.querySelectorAll('[data-pressure-preset]').forEach(button => {
    button.addEventListener('click', () => {
      const preset = button.dataset.pressurePreset;
      const balanced = TIRE_PRESSURE.DEFAULT_COLD;
      const offset = preset === 'grip' ? -1 : preset === 'efficiency' ? 1 : 0;
      selectedFrontPressure = balanced.FRONT + offset;
      selectedRearPressure = balanced.REAR + offset;
      frontSlider.value = selectedFrontPressure.toFixed(1);
      rearSlider.value = selectedRearPressure.toFixed(1);
      localStorage.setItem('racingos_front_pressure', selectedFrontPressure.toFixed(1));
      localStorage.setItem('racingos_rear_pressure', selectedRearPressure.toFixed(1));
      persistCurrentSetup();
      updatePressureDisplay();
      updateGarageSummary();
    });
  });

  updatePressureDisplay();
}

function updateGarageSummary() {
  const summary = document.getElementById('garage-summary');
  let parts = [
    selectedTeam,
    `${TIRE_COMPOUND_LABELS[selectedTireCompound] || TIRE_COMPOUND_LABELS.MEDIUM} tires`,
    `F ${selectedFrontPressure.toFixed(1)} / R ${selectedRearPressure.toFixed(1)} psi`,
    `${selectedFuelLoad} kg`,
    `TC ${selectedTC ? 'On' : 'Off'}`,
    `ABS ${selectedABS ? 'On' : 'Off'}`,
    DAMAGE_MODE_LABELS[selectedDamageMode],
    `Engineer ${selectedRaceEngineerMode.charAt(0).toUpperCase()}${selectedRaceEngineerMode.slice(1)}`,
    `Strategy ${getSelectedRaceStrategy().label}`,
    WEATHER_PRESETS[selectedWeather].name
  ];

  if (selectedMode === 'race' || selectedMode === 'spectator') {
    const diffText = selectedDifficulty.charAt(0).toUpperCase() + selectedDifficulty.slice(1);
    if (selectedMode === 'spectator') parts.unshift('Spectator');
    parts.push(`${selectedAICount} AI`);
    parts.push(`${selectedRaceLaps} laps`);
    parts.push(diffText);
  }

  summary.textContent = parts.join(' • ');
  updateGarageSectionSubtitles();
}

function cycleDamageMode(direction) {
  const currentIndex = DAMAGE_MODE_ORDER.indexOf(selectedDamageMode);
  const nextIndex = (currentIndex + direction + DAMAGE_MODE_ORDER.length) % DAMAGE_MODE_ORDER.length;
  selectedDamageMode = DAMAGE_MODE_ORDER[nextIndex];
  localStorage.setItem('racingos_damage_mode', selectedDamageMode);
  persistCurrentSetup();
  updateDamageSelector();
  updateGarageSummary();
}

function cycleEngineerMode(direction) {
  const currentIndex = ENGINEER_MODE_ORDER.indexOf(selectedRaceEngineerMode);
  const nextIndex = (currentIndex + direction + ENGINEER_MODE_ORDER.length) % ENGINEER_MODE_ORDER.length;
  selectedRaceEngineerMode = setStoredRaceEngineerMode(ENGINEER_MODE_ORDER[nextIndex]);
  persistCurrentSetup();
  updateEngineerSelector();
  updateGarageSummary();
}

function cycleStrategyMode(direction) {
  const currentIndex = RACE_STRATEGY_OPTIONS.findIndex(option => option.id === selectedRaceStrategy);
  const nextIndex = (currentIndex + direction + RACE_STRATEGY_OPTIONS.length) % RACE_STRATEGY_OPTIONS.length;
  selectedRaceStrategy = RACE_STRATEGY_OPTIONS[nextIndex].id;
  localStorage.setItem('racingos_race_strategy', selectedRaceStrategy);
  persistCurrentSetup();
  updateStrategySelector();
  updateGarageSummary();
}

function updateDamageSelector() {
  const name = document.getElementById('damage-mode-name');
  const desc = document.getElementById('damage-mode-desc');
  if (!name || !desc) return;
  name.textContent = DAMAGE_MODE_LABELS[selectedDamageMode].toUpperCase();
  desc.textContent = DAMAGE_MODE_DESCRIPTIONS[selectedDamageMode];
}

function updateEngineerSelector() {
  const name = document.getElementById('engineer-mode-name');
  const desc = document.getElementById('engineer-mode-desc');
  if (!name || !desc) return;
  name.textContent = ENGINEER_MODE_LABELS[selectedRaceEngineerMode].toUpperCase();
  desc.textContent = ENGINEER_MODE_DESCRIPTIONS[selectedRaceEngineerMode];
}

function updateStrategySelector() {
  const name = document.getElementById('strategy-mode-name');
  const desc = document.getElementById('strategy-mode-desc');
  if (!name || !desc) return;
  const strategy = getSelectedRaceStrategy();
  name.textContent = strategy.label.toUpperCase();
  desc.textContent = strategy.description;
}


function getBriefingCompetitors(aiDriverPool) {
  const rows = [];
  if (selectedMode === 'race') {
    rows.push({
      grid: selectedGridPosition,
      code: 'YOU',
      name: 'You',
      team: selectedTeam,
      color: getTeamColor(selectedTeam),
      tier: getTeamTierLabel(selectedTeam),
      isPlayer: true,
    });
  }

  aiDriverPool.forEach((driver, index) => {
    let grid = index + 1;
    if (selectedMode === 'race' && grid >= selectedGridPosition) grid++;
    rows.push({
      grid,
      code: driver.code,
      name: driver.name,
      team: driver.team,
      color: driver.color,
      tier: getTeamTierLabel(driver.team),
      isPlayer: false,
    });
  });

  return rows.sort((a, b) => a.grid - b.grid);
}

function renderLoadingShell(track) {
  return `
    <div style="position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;">
      <div style="position:absolute;inset:0;opacity:0.03;">
        <div style="position:absolute;top:50%;left:-50%;right:-50%;height:2px;background:linear-gradient(90deg,transparent,#ff0000,transparent);transform:translateY(-80px) skewY(-10deg);animation:speedLine 1.5s linear infinite;"></div>
        <div style="position:absolute;top:50%;left:-50%;right:-50%;height:2px;background:linear-gradient(90deg,transparent,#ff0000,transparent);transform:translateY(-40px) skewY(-10deg);animation:speedLine 1.5s linear infinite 0.2s;"></div>
        <div style="position:absolute;top:50%;left:-50%;right:-50%;height:3px;background:linear-gradient(90deg,transparent,#fff,transparent);transform:translateY(0px) skewY(-10deg);animation:speedLine 1.5s linear infinite 0.4s;"></div>
        <div style="position:absolute;top:50%;left:-50%;right:-50%;height:2px;background:linear-gradient(90deg,transparent,#ff0000,transparent);transform:translateY(40px) skewY(-10deg);animation:speedLine 1.5s linear infinite 0.6s;"></div>
        <div style="position:absolute;top:50%;left:-50%;right:-50%;height:2px;background:linear-gradient(90deg,transparent,#ff0000,transparent);transform:translateY(80px) skewY(-10deg);animation:speedLine 1.5s linear infinite 0.8s;"></div>
      </div>
      <div style="position:relative;text-align:center;z-index:1;">
        <div style="margin-bottom:32px;">
          <div style="display:inline-flex;align-items:center;gap:12px;margin-bottom:20px;">
            <div style="width:48px;height:4px;background:#ff0000;transform:skewX(-20deg);"></div>
            <div style="font-size:11px;color:#ff0000;font-weight:900;letter-spacing:3px;text-transform:uppercase;">GFC SEASON 1</div>
            <div style="width:48px;height:4px;background:#ff0000;transform:skewX(-20deg);"></div>
          </div>
        </div>
        <div style="font-size:12px;color:#555;text-transform:uppercase;letter-spacing:3px;margin-bottom:12px;font-weight:700;">Round ${track.round.toString().padStart(2, '0')}</div>
        <div style="font-size:42px;color:#fff;font-weight:900;margin-bottom:6px;letter-spacing:-1px;line-height:1;">${escapeHtml(track.name.replace(' Race', '').toUpperCase())}</div>
        <div style="font-size:14px;color:#999;margin-bottom:4px;font-weight:500;">${escapeHtml(track.circuit)}</div>
        <div style="font-size:12px;color:#666;margin-bottom:48px;font-weight:500;">${escapeHtml(track.country.toUpperCase())} - ${escapeHtml(track.length)}</div>
        ${renderLoadingStatus('loading')}
      </div>
      ${renderLoadingKeyframes()}
    </div>
  `;
}

function renderLoadingStatus(state = 'loading') {
  const isReady = state === 'ready';
  return `
    <div id="loading-status-strip" class="loading-status-strip ${isReady ? 'is-ready' : ''}" style="width:280px;margin:0 auto;">
      <div style="height:2px;background:#222;border-radius:1px;overflow:hidden;position:relative;">
        <div style="position:absolute;inset:0;background:linear-gradient(90deg,transparent,#ff0000,transparent);width:60%;animation:loadingBar 1.8s ease-in-out infinite;"></div>
      </div>
      <div style="display:flex;justify-content:space-between;margin-top:10px;">
        <span class="loading-status-label" style="font-size:10px;color:#444;text-transform:uppercase;letter-spacing:1px;font-weight:700;">${isReady ? 'World Ready' : 'Loading Grid'}</span>
        <span class="loading-status-detail" style="font-size:10px;color:#ff0000;text-transform:uppercase;letter-spacing:1px;font-weight:700;">${isReady ? 'Go to Start' : 'Preparing World'}</span>
      </div>
    </div>
  `;
}

function renderLoadingKeyframes() {
  return `
    <style>
      @keyframes speedLine {
        0% { transform: translateX(-100%) translateY(var(--y, 0)) skewY(-10deg); }
        100% { transform: translateX(200%) translateY(var(--y, 0)) skewY(-10deg); }
      }
      @keyframes loadingBar {
        0% { left: -60%; }
        100% { left: 100%; }
      }
    </style>
  `;
}

function renderBriefingMetric(label, value) {
  return `
    <div style="min-width:0;border-top:1px solid rgba(255,255,255,0.08);padding-top:9px;">
      <div style="font-size:9px;color:#777;font-weight:900;letter-spacing:1.2px;text-transform:uppercase;">${escapeHtml(label)}</div>
      <div style="margin-top:3px;color:#f5f5f5;font-size:13px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(value)}</div>
    </div>
  `;
}

function renderRaceBriefing(track, aiDriverPool) {
  const weather = WEATHER_PRESETS[selectedWeather] || WEATHER_PRESETS.dynamic;
  const strategy = getSelectedRaceStrategy();
  const competitors = getBriefingCompetitors(aiDriverPool);
  const competitorRows = competitors.map(entry => {
    const color = `#${(entry.color || 0xe10600).toString(16).padStart(6, '0')}`;
    return `
      <div style="display:grid;grid-template-columns:34px 4px minmax(0,1.15fr) 48px minmax(0,1fr) 52px;align-items:center;gap:9px;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.055);">
        <div style="color:${entry.isPlayer ? '#fff' : '#999'};font-size:11px;font-weight:900;font-variant-numeric:tabular-nums;">P${entry.grid}</div>
        <div style="width:4px;height:18px;background:${color};border-radius:1px;"></div>
        <div style="min-width:0;color:#fff;font-size:12px;font-weight:900;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(entry.name)}</div>
        <div style="color:${entry.isPlayer ? '#e10600' : '#ddd'};font-size:11px;font-weight:900;text-align:center;">${escapeHtml(entry.code)}</div>
        <div style="min-width:0;color:#999;font-size:10px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(entry.team)}</div>
        <div style="color:#777;font-size:10px;font-weight:900;text-align:right;">${escapeHtml(entry.tier)}</div>
      </div>
    `;
  }).join('');

  return `
    <div style="position:relative;width:100%;height:100%;overflow:hidden;background:linear-gradient(90deg,rgba(0,0,0,0.96),rgba(12,12,14,0.9));font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#fff;">
      <div style="position:absolute;inset:0;opacity:0.025;pointer-events:none;">
        <div style="position:absolute;top:22%;left:-40%;right:-40%;height:2px;background:linear-gradient(90deg,transparent,#ff0000,transparent);animation:speedLine 1.8s linear infinite;"></div>
        <div style="position:absolute;top:48%;left:-40%;right:-40%;height:3px;background:linear-gradient(90deg,transparent,#fff,transparent);animation:speedLine 1.8s linear infinite 0.35s;"></div>
        <div style="position:absolute;top:72%;left:-40%;right:-40%;height:2px;background:linear-gradient(90deg,transparent,#ff0000,transparent);animation:speedLine 1.8s linear infinite 0.7s;"></div>
      </div>
      <div style="position:relative;z-index:1;width:min(1180px,calc(100vw - 40px));height:min(720px,calc(100vh - 40px));margin:20px auto;display:grid;grid-template-columns:minmax(330px,0.85fr) minmax(460px,1.15fr);gap:18px;">
        <section style="min-width:0;display:flex;flex-direction:column;border:1px solid rgba(255,255,255,0.12);background:rgba(5,5,7,0.9);">
          <div style="padding:18px 20px;background:#f4f4f4;color:#111;border-bottom:4px solid #e10600;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;">
              <div style="font-size:11px;color:#e10600;font-weight:900;letter-spacing:2px;">RACE BRIEFING</div>
              <div style="font-size:11px;color:#444;font-weight:900;">ROUND ${track.round.toString().padStart(2, '0')}</div>
            </div>
            <div style="margin-top:7px;font-size:30px;line-height:1;font-weight:900;letter-spacing:-0.4px;">${escapeHtml(track.name.replace(' Race', ''))}</div>
            <div style="margin-top:6px;font-size:12px;color:#555;font-weight:800;">${escapeHtml(track.circuit)} - ${escapeHtml(track.country)}</div>
          </div>
          <div style="padding:18px 20px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 18px;">
            ${renderBriefingMetric('Circuit', track.length)}
            ${renderBriefingMetric('Type', formatTrackType(track.trackType))}
            ${renderBriefingMetric('Laps', selectedRaceLaps)}
            ${renderBriefingMetric('Grid', `P${selectedGridPosition}`)}
            ${renderBriefingMetric('Difficulty', selectedDifficulty.toUpperCase())}
            ${renderBriefingMetric('Damage', DAMAGE_MODE_LABELS[selectedDamageMode] || selectedDamageMode)}
            ${renderBriefingMetric('Tire', selectedTireCompound)}
            ${renderBriefingMetric('Fuel', `${selectedFuelLoad}%`)}
            ${renderBriefingMetric('Strategy', strategy.label)}
            ${renderBriefingMetric('Mandatory Stop', strategy.requiredStops > 0 ? `YES BY LAP ${strategy.mandatoryPitDeadline}` : 'NO')}
          </div>
          <div style="margin:0 20px 18px;padding:15px 0 0;border-top:1px solid rgba(255,255,255,0.1);">
            <div style="font-size:10px;color:#777;font-weight:900;letter-spacing:1.6px;margin-bottom:11px;">TRACK CONDITIONS</div>
            <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 16px;">
              ${renderBriefingMetric('Weather', weather.name)}
              ${renderBriefingMetric('Surface', weather.description)}
              ${renderBriefingMetric('Ambient', `${weather.ambientTemp} C`)}
              ${renderBriefingMetric('Track Temp', `${weather.trackTemp} C`)}
              ${renderBriefingMetric('Rain', `${weather.rainIntensity} mm/h`)}
              ${renderBriefingMetric('Wetness', formatWetness(weather.initialWetness))}
              ${renderBriefingMetric('Wind', formatWind(weather.windSpeed))}
              ${renderBriefingMetric('Forecast', weather.dynamic ? 'Dynamic' : 'Stable')}
            </div>
          </div>
          <div style="margin-top:auto;padding:0 20px 18px;">
            ${renderLoadingStatus('loading')}
          </div>
        </section>
        <section style="min-width:0;display:flex;flex-direction:column;border:1px solid rgba(255,255,255,0.12);background:rgba(5,5,7,0.9);">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;padding:17px 20px;border-bottom:1px solid rgba(255,255,255,0.1);">
            <div>
              <div style="font-size:10px;color:#777;font-weight:900;letter-spacing:1.6px;">COMPETITORS</div>
              <div style="margin-top:4px;font-size:19px;font-weight:900;">${competitors.length} CAR GRID</div>
            </div>
            <div style="font-size:11px;color:#999;font-weight:900;text-align:right;">${escapeHtml(selectedTeam)}<br><span style="color:#e10600;">${escapeHtml(getTeamTierLabel(selectedTeam))}</span></div>
          </div>
          <div style="display:grid;grid-template-columns:34px 4px minmax(0,1.15fr) 48px minmax(0,1fr) 52px;gap:9px;padding:10px 20px 7px;color:#666;font-size:9px;font-weight:900;letter-spacing:1px;border-bottom:1px solid rgba(255,255,255,0.08);">
            <div>POS</div><div></div><div>DRIVER</div><div style="text-align:center;">CODE</div><div>TEAM</div><div style="text-align:right;">TIER</div>
          </div>
          <div style="padding:0 20px 14px;overflow:hidden;font-variant-numeric:tabular-nums;">
            ${competitorRows}
          </div>
          <div style="margin-top:auto;padding:0 20px 18px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:14px;align-items:end;border-top:1px solid rgba(255,255,255,0.1);padding-top:14px;">
            <div style="min-width:0;">
              <div style="font-size:10px;color:#777;font-weight:900;letter-spacing:1.6px;margin-bottom:10px;">WORLD STATUS</div>
              <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;">
                ${renderBriefingMetric('Load', 'Ready')}
                ${renderBriefingMetric('Session', selectedMode === 'race' ? 'Race Start' : 'Briefing')}
                ${renderBriefingMetric('Pit Plan', strategy.requiredStops > 0 ? `MANDATORY ${strategy.paceMode.toUpperCase()}` : strategy.paceMode.toUpperCase())}
              </div>
            </div>
            <div style="display:flex;flex-direction:column;align-items:stretch;gap:10px;">
              <div style="font-size:10px;color:#777;font-weight:900;letter-spacing:1.6px;">LIVE MINI-CAM</div>
              <div class="loading-preview-shell" style="width:100%;max-width:460px;aspect-ratio:16/9;position:relative;">
                <canvas id="loading-preview-canvas" width="480" height="270" style="width:100%;height:100%;border:1px solid rgba(255,255,255,0.12);background:#020202;border-radius:4px;display:block;"></canvas>
                <div class="loading-preview-overlay is-visible" data-loading-preview-overlay>
                  <div class="loading-preview-kicker">GRID MINI-CAM</div>
                  <div class="loading-preview-title">Loading World</div>
                  <div class="loading-preview-copy">Preparing the grid view</div>
                </div>
              </div>
              <button id="loading-start-button" type="button" disabled style="appearance:none;border:0;background:#e10600;color:#fff;font:900 12px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:1.4px;padding:12px 16px;border-radius:4px;cursor:pointer;text-transform:uppercase;">Loading...</button>
            </div>
          </div>
        </section>
      </div>
      ${renderLoadingKeyframes()}
    </div>
  `;
}

// ── Start Game ──

async function startGame(track) {
  if (gameInstance) {
    gameInstance.dispose();
    gameInstance = null;
  }

  recordRecentTrack(track.id);
  const loading = document.getElementById('loading');
  const canvas = document.getElementById('canvas');
  canvas.style.pointerEvents = 'auto';

  const gameMode = getGameMode();
  const aiCount = (gameMode === 'solo_practice' || gameMode === 'qualifying') ? 0 : selectedAICount;
  const briefingDriverPool = aiCount > 0
    ? getRandomDriverPool(aiCount, selectedMode === 'spectator' ? null : selectedTeam, [])
    : [];
  const raceStrategy = getSelectedRaceStrategy();

  loading.classList.remove('hidden');
  loading.innerHTML = selectedMode === 'race'
    ? renderRaceBriefing(track, briefingDriverPool)
    : renderLoadingShell(track);

  let previewRenderer = null;
  let previewAnimationFrame = 0;
  let loadingPreviewActive = false;
  let loadingPreviewReady = false;
  let loadingStatusHideTimer = 0;
  let loadingPreviewFallbackTimer = 0;
  const stopLoadingPreview = () => {
    loadingPreviewActive = false;
    if (previewAnimationFrame) cancelAnimationFrame(previewAnimationFrame);
    previewAnimationFrame = 0;
    if (loadingPreviewFallbackTimer) {
      clearTimeout(loadingPreviewFallbackTimer);
      loadingPreviewFallbackTimer = 0;
    }
    if (previewRenderer) {
      previewRenderer.dispose();
      previewRenderer = null;
    }
  };
  const setStartButtonReady = (ready, startButton = null) => {
    if (!startButton) return;
    startButton.disabled = !ready;
    startButton.textContent = ready ? 'Start Race' : 'Loading...';
  };
  const showRaceStartUi = () => {
    loading.classList.add('hidden');
    if (loadingStatusHideTimer) {
      clearTimeout(loadingStatusHideTimer);
      loadingStatusHideTimer = 0;
    }
    stopLoadingPreview();
    document.getElementById('hud').classList.remove('hidden');
    document.getElementById('controls')?.classList.remove('hidden');
    document.getElementById('speed')?.classList.remove('hidden');
    document.getElementById('gear')?.classList.remove('hidden');
  };

  const params = new URLSearchParams(window.location.search);
  const boolParam = (name) => {
    const value = params.get(name);
    return value === '1' || value === 'true' || value === 'yes';
  };
  const carSetup = {
    team: selectedTeam,
    tireCompound: selectedTireCompound,
    tirePressure: {
      front: selectedFrontPressure,
      rear: selectedRearPressure,
    },
    fuel: selectedFuelLoad,
    aiCount,
    aiDriverPool: briefingDriverPool,
    raceLaps: selectedRaceLaps,
    gridPosition: selectedGridPosition,
    gameMode: gameMode,
    spectatorMode: selectedMode === 'spectator',
    difficulty: selectedDifficulty,
    tcEnabled: selectedTC,
    absEnabled: selectedABS,
    damageMode: selectedDamageMode,
    raceEngineerMode: selectedRaceEngineerMode,
    weather: selectedWeather,
    weatherConfig: WEATHER_PRESETS[selectedWeather],
    raceStrategy,
    fullSimMode: isFullSimMode,
    aiDebugOptions: {
      debugTelemetry: boolParam('aiDebugTelemetry'),
      disableTrailBrakeReduction: boolParam('aiDisableTrailBrakeReduction') || boolParam('aiDisableBothReductions'),
      disableBrakeSteerReduction: boolParam('aiDisableBrakeSteerReduction') || boolParam('aiDisableBothReductions'),
      forceFullPhysics: boolParam('aiForceFullPhysics'),
    }
  };
  const nextGame = new Game(canvas, track, carSetup);
  gameInstance = nextGame;
  window.__racingOSActiveGame = nextGame;
  nextGame._stopLoadingPreview = stopLoadingPreview;

  await nextGame.ready;
  if (gameInstance !== nextGame || nextGame.disposed) return;

  if (selectedMode === 'race') {
    const previewCanvas = loading.querySelector('#loading-preview-canvas');
    const startButton = loading.querySelector('#loading-start-button');
    const loadingStatus = loading.querySelector('#loading-status-strip');
    const previewOverlay = loading.querySelector('[data-loading-preview-overlay]');
    setStartButtonReady(false, startButton);

    if (previewCanvas) {
      try {
        previewRenderer = new THREE.WebGLRenderer({
          canvas: previewCanvas,
          antialias: true,
          alpha: true,
          preserveDrawingBuffer: false,
          powerPreference: 'high-performance',
        });
        previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
        previewRenderer.setSize(previewCanvas.clientWidth || 480, previewCanvas.clientHeight || 270, false);
        previewRenderer.outputColorSpace = nextGame.renderer.outputColorSpace;
        previewRenderer.toneMapping = nextGame.renderer.toneMapping;
        previewRenderer.toneMappingExposure = nextGame.renderer.toneMappingExposure;
        loadingPreviewActive = true;

        const renderLoadingPreview = () => {
          if (!loadingPreviewActive || gameInstance !== nextGame || nextGame.disposed) return;
          const width = previewCanvas.clientWidth || 480;
          const height = previewCanvas.clientHeight || 270;
          if (previewRenderer.domElement.width !== width || previewRenderer.domElement.height !== height) {
            previewRenderer.setSize(width, height, false);
          }
          previewRenderer.render(nextGame.scene, nextGame.camera);
          if (!loadingPreviewReady) {
            loadingPreviewReady = true;
            previewOverlay?.classList.remove('is-visible');
            previewOverlay?.classList.add('is-hidden');
            if (loadingStatus) {
              loadingStatus.classList.add('is-ready');
              loadingStatus.classList.add('is-hidden');
            }
            setStartButtonReady(true, startButton);
          }
          previewAnimationFrame = requestAnimationFrame(renderLoadingPreview);
        };
        renderLoadingPreview();
      } catch (error) {
        console.warn('Failed to initialize loading preview:', error);
        stopLoadingPreview();
        setStartButtonReady(true, startButton);
      }
    } else {
      loadingPreviewFallbackTimer = window.setTimeout(() => {
        setStartButtonReady(true, startButton);
      }, 500);
    }

    const beginRace = () => {
      if (gameInstance !== nextGame || nextGame.disposed) return;
      startButton?.setAttribute('disabled', 'true');
      nextGame.startRaceCountdown();
      showRaceStartUi();
    };

    if (startButton) {
      startButton.addEventListener('click', beginRace, { once: true });
    }

    if (loadingStatus) {
      loadingStatusHideTimer = window.setTimeout(() => {
        loadingStatus.classList.add('is-hidden');
      }, 1200);
    }

    const waitingForStart = () => {
      if (gameInstance !== nextGame || nextGame.disposed) return;
      if (nextGame.lapState === 'countdown' || nextGame.lapState === 'racing') {
        showRaceStartUi();
        return;
      }
      requestAnimationFrame(waitingForStart);
    };
    requestAnimationFrame(waitingForStart);
    return;
  }

  showRaceStartUi();
}

// ── Return to menu ──

window.returnToTrackSelector = function() {
  const crashOverlay = document.getElementById('crash-overlay');
  if (crashOverlay) crashOverlay.remove();
  document.getElementById('dnf-overlay')?.remove();

  document.getElementById('mode-select').classList.remove('hidden');
  document.getElementById('track-selector').classList.add('hidden');
  document.getElementById('garage').classList.add('hidden');
  document.getElementById('loading').classList.add('hidden');
  document.getElementById('pause-screen')?.classList.add('hidden');

  document.getElementById('hud').classList.add('hidden');
  document.getElementById('hud-right').classList.add('hidden');
  const controls = document.getElementById('controls');
  if (controls) controls.classList.add('hidden');
  document.getElementById('speed').classList.add('hidden');
  document.getElementById('gear').classList.add('hidden');
  document.getElementById('lap-timer').classList.add('hidden');
  document.getElementById('practice-timing-card')?.style.setProperty('display', 'none');
  document.getElementById('race-finish').classList.add('hidden');
  document.getElementById('race-flag')?.classList.add('hidden');
  document.getElementById('starting-lights').classList.add('hidden');
  document.getElementById('canvas').style.pointerEvents = 'none';
  resetTrackSelection();

  if (gameInstance) {
    const disposedGame = gameInstance;
    try {
      disposedGame._stopLoadingPreview?.();
      disposedGame.dispose();
    } catch (error) {
      console.error('Failed to dispose game cleanly:', error);
    } finally {
      if (window.__racingOSActiveGame === disposedGame) {
        window.__racingOSActiveGame = null;
      }
      gameInstance = null;
    }
  }
};

// ── Init ──

window.addEventListener('load', () => {
  initModeSelect();
  initTrackSelector();
  initGarage();
});
