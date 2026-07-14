// Ghost feature flag.
//
// Default-on. Can be overridden per-load with ?ghosts=0 / ?ghosts=1 in the URL,
// which is handy for A/B-ing performance or disabling the feature without a
// rebuild. The whole ghost subsystem is gated on this: when disabled, the
// GhostManager is never constructed and every integration hook (which uses
// optional chaining) becomes a no-op.

export const GHOST_FEATURES = {
  ghosts: true,
};

/**
 * @returns {boolean} whether the ghost feature is enabled for this session.
 */
export function ghostsEnabled() {
  try {
    if (typeof window !== 'undefined' && window.location && window.location.search) {
      const v = new URLSearchParams(window.location.search).get('ghosts');
      if (v === '0' || v === 'false' || v === 'off') return false;
      if (v === '1' || v === 'true' || v === 'on') return true;
    }
  } catch {
    /* non-browser or no location — fall through to the default */
  }
  return GHOST_FEATURES.ghosts;
}
