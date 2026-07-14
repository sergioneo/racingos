// Maps FastF1 event names to RacingOS track ids.
//
// FastF1 telemetry files carry the event as a human name — the folder name and
// the middle segment of `dataKey` (e.g. "2025-Miami Grand Prix-Qualifying-ANT-15").
// RacingOS circuits are keyed by short ids (miami, monza, …). This bridges them
// so an uploaded lap can be matched to the circuit it belongs on.

/** Canonical FastF1 GP name -> RacingOS track id (all 24 circuits). */
export const GP_NAME_TO_TRACK_ID = {
  'Abu Dhabi Grand Prix': 'yasmarina',
  'Australian Grand Prix': 'melbourne',
  'Austrian Grand Prix': 'spielberg',
  'Azerbaijan Grand Prix': 'baku',
  'Bahrain Grand Prix': 'bahrain',
  'Belgian Grand Prix': 'spa',
  'British Grand Prix': 'silverstone',
  'Canadian Grand Prix': 'montreal',
  'Chinese Grand Prix': 'shanghai',
  'Dutch Grand Prix': 'zandvoort',
  'Emilia Romagna Grand Prix': 'imola',
  'Hungarian Grand Prix': 'budapest',
  'Italian Grand Prix': 'monza',
  'Japanese Grand Prix': 'suzuka',
  'Las Vegas Grand Prix': 'vegas',
  'Mexico City Grand Prix': 'mexico',
  'Miami Grand Prix': 'miami',
  'Monaco Grand Prix': 'monaco',
  'Qatar Grand Prix': 'lusail',
  'Saudi Arabian Grand Prix': 'jeddah',
  'São Paulo Grand Prix': 'saopaulo',
  'Singapore Grand Prix': 'singapore',
  'Spanish Grand Prix': 'barcelona',
  'United States Grand Prix': 'austin',
};

/**
 * Normalise an event name for tolerant matching: strip accents, lowercase,
 * drop a trailing "grand prix", and collapse whitespace.
 * @param {string} name
 * @returns {string}
 */
function normalizeEventName(name) {
  return String(name)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip diacritics (São -> Sao)
    .toLowerCase()
    .replace(/grand\s+prix/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Precompute a normalised lookup so "MIAMI GRAND PRIX", "Miami", "São Paulo"
// and "Sao Paulo" all resolve.
const NORMALIZED_LOOKUP = new Map();
for (const [name, trackId] of Object.entries(GP_NAME_TO_TRACK_ID)) {
  NORMALIZED_LOOKUP.set(normalizeEventName(name), trackId);
}

/**
 * Resolve a FastF1 event name to a RacingOS track id, or null if it isn't a
 * mapped race circuit (e.g. "Pre-Season Testing").
 * @param {string|null|undefined} name
 * @returns {string|null}
 */
export function resolveTrackIdFromEvent(name) {
  if (!name) return null;
  return NORMALIZED_LOOKUP.get(normalizeEventName(name)) ?? null;
}
