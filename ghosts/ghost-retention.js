// Ghost retention policy — pure decision logic.
//
// After a lap completes, decide which ghosts (existing + the new one) hold which
// roles within a bucket, and which stored ghosts can be deleted. One ghost may
// hold several roles (e.g. a new fastest clean lap is personal_best AND
// latest_clean AND in history); frames are stored once and roles are tags, which
// avoids duplicating large frame arrays.
//
// THREE/DOM/IO-free so it is fully unit-testable.

import { COMPAT_KEYS } from './ghost-compatibility.js';

/** @type {{keepPersonalBest:boolean, keepLatestClean:boolean, keepLatestInvalid:boolean, keepCleanHistoryCount:number, keepInvalidHistoryCount:number}} */
export const DEFAULT_RETENTION_POLICY = {
  keepPersonalBest: true,
  keepLatestClean: true,
  keepLatestInvalid: true,
  keepCleanHistoryCount: 10,
  keepInvalidHistoryCount: 1,
};

const ROLE_ORDER = ['personal_best', 'latest_clean', 'latest_invalid', 'history'];

/**
 * Stable signature of a ghost's full compatibility, used to group entries so
 * roles are assigned PER simulation version. A storage bucket deliberately spans
 * versions (so incompatible ghosts stay listable); without per-version grouping a
 * single fast-but-incompatible ghost would hold the bucket's only personal_best
 * and starve/evict the current version's compatible PB.
 */
function compatSig(m) {
  const c = m && m.compatibility;
  if (!c) return '';
  // Group by the SAME fields that gate compatibility (COMPAT_KEYS) — notably NOT
  // assistsHash, so laps on different tyre compounds / assists share one PB
  // rather than splitting into a separate best per setup.
  return COMPAT_KEYS.map((k) => `${k}=${c[k] ?? ''}`).join('|');
}

/**
 * Compute role assignments and deletions for a bucket after a lap completes.
 *
 * @param {import('./ghost-types.js').GhostIndexEntry[]} existingEntries entries already stored in this bucket
 * @param {import('./ghost-types.js').GhostMetadata} newGhostMeta metadata of the just-finished lap
 * @param {typeof DEFAULT_RETENTION_POLICY} [policy]
 * @returns {{entries:import('./ghost-types.js').GhostIndexEntry[], deletedIds:string[], saveNewGhost:boolean}}
 */
export function planRetention(existingEntries, newGhostMeta, policy = DEFAULT_RETENTION_POLICY) {
  const p = { ...DEFAULT_RETENTION_POLICY, ...policy };

  // Population = existing metadata + the new ghost's metadata, keyed by id.
  const metaById = new Map();
  for (const e of existingEntries || []) {
    if (e && e.metadata) metaById.set(e.ghostId, e.metadata);
  }
  if (newGhostMeta && newGhostMeta.id) metaById.set(newGhostMeta.id, newGhostMeta);

  const all = [...metaById.values()];
  const newest = (a, b) => b.createdAtMs - a.createdAtMs; // most recent first

  /** @type {Map<string, Set<string>>} id -> roles */
  const roles = new Map();
  const addRole = (id, role) => {
    if (!id) return;
    if (!roles.has(id)) roles.set(id, new Set());
    roles.get(id).add(role);
  };

  // Group by full compatibility so each sim version retains its own roles.
  const groups = new Map();
  for (const m of all) {
    const sig = compatSig(m);
    if (!groups.has(sig)) groups.set(sig, []);
    groups.get(sig).push(m);
  }

  for (const members of groups.values()) {
    const clean = members.filter((m) => m.isClean).sort(newest);
    const invalid = members.filter((m) => !m.isClean).sort(newest);

    // personal_best: fastest clean lap (tie-break: most recent).
    if (p.keepPersonalBest && clean.length) {
      let best = clean[0];
      for (const m of clean) {
        if (m.lapTimeMs < best.lapTimeMs ||
          (m.lapTimeMs === best.lapTimeMs && m.createdAtMs > best.createdAtMs)) {
          best = m;
        }
      }
      addRole(best.id, 'personal_best');
    }

    // latest_clean: most recent clean lap.
    if (p.keepLatestClean && clean.length) addRole(clean[0].id, 'latest_clean');

    // clean history: most recent N clean laps.
    if (p.keepCleanHistoryCount > 0) {
      for (const m of clean.slice(0, p.keepCleanHistoryCount)) addRole(m.id, 'history');
    }

    // latest_invalid: most recent invalid lap.
    if (p.keepLatestInvalid && invalid.length) addRole(invalid[0].id, 'latest_invalid');

    // invalid history beyond the latest (only when keepInvalidHistoryCount > 1).
    if (p.keepInvalidHistoryCount > 1) {
      for (const m of invalid.slice(1, p.keepInvalidHistoryCount)) addRole(m.id, 'history');
    }
  }

  // Build kept entries (anything holding >= 1 role), ordered by lap time then recency.
  const keptIds = new Set(roles.keys());
  const entries = [...keptIds]
    .map((id) => ({
      ghostId: id,
      roles: ROLE_ORDER.filter((r) => roles.get(id).has(r)),
      metadata: metaById.get(id),
    }))
    .sort((a, b) =>
      (a.metadata.lapTimeMs - b.metadata.lapTimeMs) ||
      (b.metadata.createdAtMs - a.metadata.createdAtMs));

  // Existing ghosts that lost all roles are deleted; the new ghost is saved only
  // if it ended up holding a role.
  const deletedIds = (existingEntries || [])
    .map((e) => e.ghostId)
    .filter((id) => !keptIds.has(id));
  const saveNewGhost = !!(newGhostMeta && keptIds.has(newGhostMeta.id));

  return { entries, deletedIds, saveNewGhost };
}
