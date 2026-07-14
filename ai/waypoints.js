export function findNearestWaypoint(x, z, racingLine, hint = 0) {
  const n = racingLine.waypoints.length;
  let bestIdx = hint;
  let bestDist = Infinity;

  // Search forward and backward from hint
  for (let i = -20; i < 60; i++) {
    const idx = ((hint + i) % n + n) % n;
    const wp = racingLine.waypoints[idx];
    const dx = x - wp.x;
    const dz = z - wp.z;
    const dist = dx * dx + dz * dz;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = idx;
    }
  }

  // If far from line (>20m), do a full scan to recover
  if (bestDist > 400) {
    for (let i = 0; i < n; i++) {
      const wp = racingLine.waypoints[i];
      const dx = x - wp.x;
      const dz = z - wp.z;
      const dist = dx * dx + dz * dz;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
  }

  return bestIdx;
}
