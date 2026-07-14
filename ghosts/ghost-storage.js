// GhostStorage — persistence for ghosts, backed by IndexedDB with a transparent
// in-memory fallback (private browsing / unavailable / errors).
//
// Layout (two object stores + settings):
//   ghosts:     key = ghostId       value = StoredGhost (frames stored once)
//   ghostIndex: key = bucketKey      value = { bucketKey, entries: GhostIndexEntry[] }
//   settings:   key = string         value = any
//
// The bucket key (track|layout|car|ruleset|weather) is deliberately broad so
// version-incompatible ghosts still list together; full compatibility is checked
// at retrieval. Retention/role logic is delegated to the pure planRetention().
//
// Design notes:
//  - No IndexedDB access at import time (safe for the no-DB smoke test); all DB
//    work is lazy inside init()/methods.
//  - Every method degrades gracefully: a DB failure flips to the in-memory
//    backend so ghosts keep working for the current session.
//  - The backend interface is tiny (putGhost/getGhost/deleteGhost/getIndex/
//    putIndex/listIndexes/clearAll), which lets the orchestration be unit-tested
//    in memory mode without a real database.

import { isGhostCompatible } from './ghost-compatibility.js';
import { makeBucketKey } from './ghost-types.js';
import { DEFAULT_RETENTION_POLICY, planRetention } from './ghost-retention.js';

const DB_NAME = 'racingos_ghosts';
const DB_VERSION = 1;
const STORE_GHOSTS = 'ghosts';
const STORE_INDEX = 'ghostIndex';
const STORE_SETTINGS = 'settings';

function deepClone(obj) {
  // structuredClone is available in modern browsers + Node; fall back to JSON.
  if (typeof structuredClone === 'function') return structuredClone(obj);
  return JSON.parse(JSON.stringify(obj));
}

/** In-memory backend (fallback + test mode). */
class MemoryBackend {
  constructor() {
    this.ghosts = new Map();
    this.indexes = new Map();
  }
  async putGhost(g) { this.ghosts.set(g.metadata.id, deepClone(g)); }
  async getGhost(id) { const g = this.ghosts.get(id); return g ? deepClone(g) : null; }
  async deleteGhost(id) { this.ghosts.delete(id); }
  async getIndex(bucketKey) { const i = this.indexes.get(bucketKey); return i ? deepClone(i) : null; }
  async putIndex(idx) { this.indexes.set(idx.bucketKey, deepClone(idx)); }
  async listIndexes() { return [...this.indexes.values()].map(deepClone); }
  async clearAll() { this.ghosts.clear(); this.indexes.clear(); }
  async persistLap(storedGhost, plan, bucketKey) {
    if (plan.saveNewGhost) this.ghosts.set(storedGhost.metadata.id, deepClone(storedGhost));
    for (const id of plan.deletedIds) this.ghosts.delete(id);
    this.indexes.set(bucketKey, deepClone({ bucketKey, entries: plan.entries }));
  }
}

/** IndexedDB-backed implementation. */
class IDBBackend {
  constructor(db) { this.db = db; }

  _tx(stores, mode) {
    const tx = this.db.transaction(stores, mode);
    return tx;
  }
  _req(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async putGhost(g) {
    const tx = this._tx([STORE_GHOSTS], 'readwrite');
    await this._req(tx.objectStore(STORE_GHOSTS).put(g));
  }
  async getGhost(id) {
    const tx = this._tx([STORE_GHOSTS], 'readonly');
    return (await this._req(tx.objectStore(STORE_GHOSTS).get(id))) || null;
  }
  async deleteGhost(id) {
    const tx = this._tx([STORE_GHOSTS], 'readwrite');
    await this._req(tx.objectStore(STORE_GHOSTS).delete(id));
  }
  async getIndex(bucketKey) {
    const tx = this._tx([STORE_INDEX], 'readonly');
    return (await this._req(tx.objectStore(STORE_INDEX).get(bucketKey))) || null;
  }
  async putIndex(idx) {
    const tx = this._tx([STORE_INDEX], 'readwrite');
    await this._req(tx.objectStore(STORE_INDEX).put(idx));
  }
  async listIndexes() {
    const tx = this._tx([STORE_INDEX], 'readonly');
    return (await this._req(tx.objectStore(STORE_INDEX).getAll())) || [];
  }
  async clearAll() {
    const tx = this._tx([STORE_GHOSTS, STORE_INDEX], 'readwrite');
    await this._req(tx.objectStore(STORE_GHOSTS).clear());
    await this._req(tx.objectStore(STORE_INDEX).clear());
  }
  // The whole retention update (write new ghost, delete evicted, update index) in
  // ONE transaction so it commits or aborts atomically — no orphan rows / dangling
  // index on interruption. All requests are issued synchronously on the same tx.
  async persistLap(storedGhost, plan, bucketKey) {
    const tx = this._tx([STORE_GHOSTS, STORE_INDEX], 'readwrite');
    const reqs = [];
    if (plan.saveNewGhost) reqs.push(this._req(tx.objectStore(STORE_GHOSTS).put(storedGhost)));
    for (const id of plan.deletedIds) reqs.push(this._req(tx.objectStore(STORE_GHOSTS).delete(id)));
    reqs.push(this._req(tx.objectStore(STORE_INDEX).put({ bucketKey, entries: plan.entries })));
    await Promise.all(reqs);
  }
}

export class GhostStorage {
  /**
   * @param {{dbFactory?:IDBFactory|null, dbName?:string, logger?:Console}} [opts]
   *   dbFactory defaults to globalThis.indexedDB; pass null to force in-memory.
   */
  constructor({ dbFactory, dbName = DB_NAME, logger = console } = {}) {
    this.dbFactory = dbFactory === undefined ? (typeof indexedDB !== 'undefined' ? indexedDB : null) : dbFactory;
    this.dbName = dbName;
    this.logger = logger;
    this.backend = null;
    this._idbAvailable = false;
    this._initPromise = null;
  }

  /** Open the DB (or fall back to memory). Idempotent; never rejects. */
  async init() {
    if (this._initPromise) return this._initPromise;
    this._initPromise = this._open();
    return this._initPromise;
  }

  async _open() {
    if (!this.dbFactory) {
      this.backend = new MemoryBackend();
      this._idbAvailable = false;
      return;
    }
    try {
      const db = await new Promise((resolve, reject) => {
        const req = this.dbFactory.open(this.dbName, DB_VERSION);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(STORE_GHOSTS)) d.createObjectStore(STORE_GHOSTS, { keyPath: 'metadata.id' });
          if (!d.objectStoreNames.contains(STORE_INDEX)) d.createObjectStore(STORE_INDEX, { keyPath: 'bucketKey' });
          if (!d.objectStoreNames.contains(STORE_SETTINGS)) d.createObjectStore(STORE_SETTINGS);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('IndexedDB open blocked'));
      });
      this.backend = new IDBBackend(db);
      this._idbAvailable = true;
    } catch (err) {
      this.logger?.warn?.('[ghosts] IndexedDB unavailable, using in-memory storage:', err?.message || err);
      this.backend = new MemoryBackend();
      this._idbAvailable = false;
    }
  }

  /** @returns {boolean} true if a real IndexedDB is backing storage. */
  isAvailable() {
    return this._idbAvailable;
  }

  async _ensure() {
    if (!this.backend) await this.init();
    return this.backend;
  }

  /**
   * Apply the retention policy for a just-completed lap: store the new ghost
   * (if retained), evict ghosts that lost all roles, and update the bucket index.
   * Falls back to memory mode if a DB write throws.
   * @param {import('./ghost-types.js').StoredGhost} storedGhost
   * @param {typeof DEFAULT_RETENTION_POLICY} [policy]
   * @returns {Promise<{saveNewGhost:boolean, deletedIds:string[], entries:import('./ghost-types.js').GhostIndexEntry[]}>}
   */
  async persistCompletedLap(storedGhost, policy = DEFAULT_RETENTION_POLICY) {
    const backend = await this._ensure();
    const bucketKey = storedGhost.metadata.bucketKey;
    try {
      const idx = (await backend.getIndex(bucketKey)) || { bucketKey, entries: [] };
      const plan = planRetention(idx.entries, storedGhost.metadata, policy);
      await backend.persistLap(storedGhost, plan, bucketKey);
      return plan;
    } catch (err) {
      this.logger?.warn?.('[ghosts] persist failed, retrying in-memory:', err?.message || err);
      if (this._idbAvailable) {
        this.backend = new MemoryBackend();
        this._idbAvailable = false;
        return this.persistCompletedLap(storedGhost, policy);
      }
      throw err;
    }
  }

  /**
   * The active reference ghost (personal best) for the current session, or null
   * when there is none or the stored PB is incompatible with the current sim.
   * @param {import('./ghost-types.js').GhostCompatibility} currentCompat
   * @returns {Promise<import('./ghost-types.js').StoredGhost|null>}
   */
  async getActiveGhost(currentCompat) {
    return this.getGhostByRole(currentCompat, 'personal_best');
  }

  /**
   * Load the ghost holding `role` in the current bucket, but only if it is
   * compatible with the current session (so stale ghosts are never auto-loaded).
   * @param {import('./ghost-types.js').GhostCompatibility} currentCompat
   * @param {import('./ghost-types.js').GhostRole} role
   * @returns {Promise<import('./ghost-types.js').StoredGhost|null>}
   */
  async getGhostByRole(currentCompat, role) {
    const backend = await this._ensure();
    const bucketKey = makeBucketKey(currentCompat);
    const idx = await backend.getIndex(bucketKey);
    if (!idx) return null;
    // Roles are assigned per compatibility group, so a bucket can hold several
    // role-holders (one per version). Pick the one compatible with this session;
    // an incompatible role-holder must never be auto-loaded.
    const entry = idx.entries.find(
      (e) => e.roles.includes(role) && isGhostCompatible(e.metadata.compatibility, currentCompat),
    );
    if (!entry) return null;
    return backend.getGhost(entry.ghostId);
  }

  /**
   * Load a specific ghost by id (compatibility not enforced — used by debug/UI
   * to deliberately load an incompatible ghost).
   * @param {string} id
   * @returns {Promise<import('./ghost-types.js').StoredGhost|null>}
   */
  async getGhost(id) {
    const backend = await this._ensure();
    return backend.getGhost(id);
  }

  /**
   * Metadata for all ghosts on a track (across weather/ruleset buckets), most
   * recent first. Compatibility is left to the caller to interpret.
   * @param {{trackId:string, layoutId?:string, carId?:string, weatherPreset?:string}} q
   * @returns {Promise<import('./ghost-types.js').GhostMetadata[]>}
   */
  async listGhostsForTrack({ trackId, layoutId, carId, weatherPreset }) {
    const backend = await this._ensure();
    const indexes = await backend.listIndexes();
    const out = [];
    for (const idx of indexes) {
      // bucketKey = trackId|layout|car|ruleset|weather
      const [bTrack, bLayout, bCar, , bWeather] = idx.bucketKey.split('|');
      if (bTrack !== trackId) continue;
      if (layoutId != null && bLayout !== (layoutId || '')) continue;
      if (carId != null && bCar !== carId) continue;
      if (weatherPreset != null && bWeather !== weatherPreset) continue;
      for (const e of idx.entries) out.push(e.metadata);
    }
    out.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return out;
  }

  /**
   * Index entries (metadata + roles) for a single bucket.
   * @param {string} bucketKey
   * @returns {Promise<import('./ghost-types.js').GhostIndexEntry[]>}
   */
  async listGhostsForBucket(bucketKey) {
    const backend = await this._ensure();
    const idx = await backend.getIndex(bucketKey);
    return idx ? idx.entries : [];
  }

  /**
   * Delete one ghost and drop it from its bucket index.
   * @param {string} id
   * @param {string} [bucketKey] hint to avoid scanning all indexes
   */
  async deleteGhost(id, bucketKey) {
    const backend = await this._ensure();
    await backend.deleteGhost(id);
    const indexes = bucketKey ? [await backend.getIndex(bucketKey)].filter(Boolean) : await backend.listIndexes();
    for (const idx of indexes) {
      const before = idx.entries.length;
      idx.entries = idx.entries.filter((e) => e.ghostId !== id);
      if (idx.entries.length !== before) await backend.putIndex(idx);
    }
  }

  /**
   * Remove every ghost belonging to a track.
   * @param {string} trackId
   */
  async clearTrack(trackId) {
    const backend = await this._ensure();
    const indexes = await backend.listIndexes();
    for (const idx of indexes) {
      if (idx.bucketKey.split('|')[0] !== trackId) continue;
      for (const e of idx.entries) await backend.deleteGhost(e.ghostId);
      idx.entries = [];
      await backend.putIndex(idx);
    }
  }

  /** Wipe all ghost data. */
  async clearAll() {
    const backend = await this._ensure();
    await backend.clearAll();
  }

  /** Close the underlying IndexedDB connection (no-op in memory mode). */
  close() {
    try {
      if (this.backend && this.backend.db && typeof this.backend.db.close === 'function') {
        this.backend.db.close();
      }
    } catch {
      /* ignore */
    }
  }
}
