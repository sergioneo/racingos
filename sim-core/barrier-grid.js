/**
 * sim-core/barrier-grid.js — uniform spatial hash over barrier collider segments,
 * a broad-phase for checkBarrierCollisionForCar (sim-core/collisions.js).
 *
 * The brute-force barrier check tests every check point against EVERY segment of
 * every collider polyline (Miami: ~3,600 segments → ~18k tests/car/frame). This
 * grid lets each query test only segments near the car's swept path.
 *
 * BIT-IDENTICAL GUARANTEE (the broad-phase must not change physics — it is gated by
 * the behavior-preservation baseline). For a query over the AABB of the swept path
 * {prevPoint, point} expanded by carRadius, the returned segment set is a SUPERSET of
 * every segment that the brute force could find as either:
 *   - a sphere contact  (closest point within carRadius of `point`), or
 *   - a swept crossing  (segment intersects the prev→cur path).
 * Proof: in both cases the witnessing point lies inside the query AABB and on the
 * segment, so the segment's AABB overlaps the query AABB; each segment is registered
 * in every grid cell its AABB overlaps, so the query (which scans every cell the
 * query AABB overlaps) returns it. Returned indices are sorted ascending so the
 * caller visits candidates in the same order as the original i=0..n-1 loop — the
 * per-segment test is unchanged, so tie-breaking (strict <) resolves identically and
 * non-candidate segments (proven unable to contact) only get skipped.
 *
 * Pure JS (no Three.js / DOM) — colliders are plain {x, z} polylines.
 */

const CELL = 12; // meters; barrier segments are ~3m, car query AABB ~3m → few cells/query
const _cache = new WeakMap(); // pts(Array) -> grid; pts are stable for a track's lifetime

function cellKey(cx, cz) {
  return cx + ',' + cz;
}

function buildGrid(pts, loop) {
  const n = pts.length;
  const segCount = loop ? n : Math.max(0, n - 1);
  const cells = new Map();
  for (let i = 0; i < segCount; i++) {
    const A = pts[i];
    const B = pts[loop ? (i + 1) % n : i + 1];
    if (!A || !B) continue;
    const minx = A.x < B.x ? A.x : B.x;
    const maxx = A.x > B.x ? A.x : B.x;
    const minz = A.z < B.z ? A.z : B.z;
    const maxz = A.z > B.z ? A.z : B.z;
    const cx0 = Math.floor(minx / CELL), cx1 = Math.floor(maxx / CELL);
    const cz0 = Math.floor(minz / CELL), cz1 = Math.floor(maxz / CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const k = cellKey(cx, cz);
        let arr = cells.get(k);
        if (!arr) cells.set(k, arr = []);
        arr.push(i);
      }
    }
  }
  // `stamp`/`gen` give allocation-free dedup across cells per query (a segment whose
  // AABB spans several cells appears in each). gen is a plain number; over the Int32
  // stamp range (~2.1e9 queries) it stays valid for any realistic session.
  return { loop, cell: CELL, cells, stamp: new Int32Array(n).fill(-1), gen: 0 };
}

/** Get (build + cache) the grid for a collider polyline. */
export function getBarrierGrid(pts, loop) {
  let g = _cache.get(pts);
  if (!g || g.loop !== loop) {
    g = buildGrid(pts, loop);
    _cache.set(pts, g);
  }
  return g;
}

/**
 * Fill `out` with the deduped, ascending-sorted segment indices whose cells overlap
 * the AABB [minx,maxx]×[minz,maxz]. Returns the count. `out` is a caller-owned
 * scratch array reused across calls.
 */
export function queryBarrierSegments(grid, minx, minz, maxx, maxz, out) {
  const cell = grid.cell;
  const cells = grid.cells;
  const stamp = grid.stamp;
  const gen = ++grid.gen;
  let count = 0;
  const cx0 = Math.floor(minx / cell), cx1 = Math.floor(maxx / cell);
  const cz0 = Math.floor(minz / cell), cz1 = Math.floor(maxz / cell);
  for (let cx = cx0; cx <= cx1; cx++) {
    for (let cz = cz0; cz <= cz1; cz++) {
      const arr = cells.get(cellKey(cx, cz));
      if (!arr) continue;
      for (let k = 0; k < arr.length; k++) {
        const idx = arr[k];
        if (stamp[idx] === gen) continue;
        stamp[idx] = gen;
        out[count++] = idx;
      }
    }
  }
  out.length = count;
  out.sort((a, b) => a - b); // ascending index → identical iteration order to brute force
  return count;
}
