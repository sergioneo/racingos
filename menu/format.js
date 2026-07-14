/** menu/format.js — pure menu formatting helpers (extracted verbatim from main.js). */

import { getTeamCarPerformance, getTeamByName } from '../ai/drivers.js';

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[char]);
}

export function formatTrackType(type) {
  if (!type) return 'Circuit';
  return type.charAt(0).toUpperCase() + type.slice(1);
}

export function formatWetness(value) {
  return `${Math.round((Number(value) || 0) * 100)}%`;
}

export function formatWind(value) {
  return `${Number(value) || 0} m/s`;
}

export function getTeamTierLabel(teamName) {
  const tier = getTeamCarPerformance(teamName).tier;
  return `Tier ${Number.isFinite(tier) ? tier : '-'}`;
}

export function getTeamColor(teamName) {
  return getTeamByName(teamName)?.color || 0xe10600;
}
