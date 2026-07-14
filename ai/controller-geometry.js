/**
 * ai/controller-geometry.js — one-time precompute builders (_buildChicaneGates,
 * _buildCornerEntryInfo) run once in the AIDriver constructor, extracted verbatim and
 * re-installed on AIDriver.prototype via Object.assign. Behaviour-preserving (this-bound).
 */

export function _buildChicaneGates() {
    const rl = this.racingLine;
    const meta = rl.waypointMeta;
    const curvs = rl.curvatures;
    const signed = rl.signedCurvatures;
    const n = meta.length;
    const cumDist = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      cumDist[i + 1] = cumDist[i] + (rl.segmentLengths[i] || 5);
    }
    const totalDist = cumDist[n] || 1;
    const distBetween = (a, b) => {
      let d = cumDist[b] - cumDist[a];
      if (d < 0) d += totalDist;
      return d;
    };

    // Find contiguous chicane regions, including adjacent hairpin/medium corners
    // that are part of the same chicane complex (e.g. T2 at Monza is classified
    // as hairpin but is physically part of the Rettifilo chicane).
    const regions = [];
    let regionStart = -1;
    let gapCount = 0;
    for (let i = 0; i < n; i++) {
      const ct = meta[i] && meta[i].cornerType;
      const isChicaneOrAdjacent = ct === 'chicane' || ct === 'hairpin' || ct === 'medium';
      const hasSignificantCurv = curvs[i] > 0.008;
      const include = isChicaneOrAdjacent && hasSignificantCurv;

      if (include) {
        if (regionStart < 0) regionStart = i;
        gapCount = 0;
      } else if (regionStart >= 0) {
        gapCount++;
        if (gapCount > 12) {
          regions.push({ start: regionStart, end: i - gapCount });
          regionStart = -1;
          gapCount = 0;
        }
      }
    }
    if (regionStart >= 0) {
      regions.push({ start: regionStart, end: n - 1 - gapCount });
    }

    // Filter: only keep regions with at least one sign change (actual chicane, not single corner)
    const chicaneRegions = regions.filter(r => {
      let hasSignChange = false;
      for (let i = r.start + 1; i <= r.end; i++) {
        if (signed[i] * signed[i - 1] < 0) { hasSignChange = true; break; }
      }
      return hasSignChange;
    });

    // For each chicane region, find apex peaks (curvature maxima between sign changes)
    const chicanes = [];
    for (const region of chicaneRegions) {
      const apexes = [];
      let peakCurv = 0, peakIdx = region.start;
      let lastSign = Math.sign(signed[region.start]) || 1;

      for (let i = region.start; i <= region.end; i++) {
        const s = Math.sign(signed[i]);
        if (s !== 0 && s !== lastSign && peakCurv > 0.005) {
          apexes.push(peakIdx);
          peakCurv = 0;
          lastSign = s;
        }
        if (curvs[i] > peakCurv) {
          peakCurv = curvs[i];
          peakIdx = i;
        }
      }
      if (peakCurv > 0.005) apexes.push(peakIdx);

      const filteredApexes = [];
      const minApexGap = 25; // meters; suppress curvature-noise double gates
      for (const apexIdx of apexes) {
        const prevIdx = filteredApexes[filteredApexes.length - 1];
        if (prevIdx !== undefined && distBetween(prevIdx, apexIdx) < minApexGap) {
          if ((curvs[apexIdx] || 0) > (curvs[prevIdx] || 0)) {
            filteredApexes[filteredApexes.length - 1] = apexIdx;
          }
        } else {
          filteredApexes.push(apexIdx);
        }
      }

      if (filteredApexes.length < 1) continue;

      // Split long alternating-corner regions into separate gate sets. A staged
      // chicane target only works when apexes are physically close; otherwise it
      // can yank the steering toward a far future corner.
      const apexGroups = [];
      let currentGroup = [filteredApexes[0]];
      const maxApexGap = 120; // meters
      for (let ai = 1; ai < filteredApexes.length; ai++) {
        if (distBetween(filteredApexes[ai - 1], filteredApexes[ai]) > maxApexGap) {
          apexGroups.push(currentGroup);
          currentGroup = [];
        }
        currentGroup.push(filteredApexes[ai]);
      }
      apexGroups.push(currentGroup);

      for (let gi = 0; gi < apexGroups.length; gi++) {
        const group = apexGroups[gi];
        if (group.length < 2) continue;

        // Build gates: entry → each apex → exit
        const entryIdx = Math.max(0, group[0] - 15);
        const nextGroupStart = apexGroups[gi + 1]?.[0] ?? region.end;
        const exitLimit = Math.min(region.end, nextGroupStart - 8);
        const exitIdx = Math.min(n - 1, Math.max(group[group.length - 1] + 15, exitLimit));
        const gates = [];

        // Entry gate
        gates.push({
          type: 'entry',
          waypointIdx: entryIdx,
          x: rl.waypoints[entryIdx].x,
          z: rl.waypoints[entryIdx].z,
          maxTargetIdx: group[0],
          nearWeight: 0.3,
        });

        // Apex gates
        for (let ai = 0; ai < group.length; ai++) {
          const apxIdx = group[ai];
          const nextTarget = ai < group.length - 1 ? group[ai + 1] : exitIdx;
          gates.push({
            type: 'apex',
            waypointIdx: apxIdx,
            x: rl.waypoints[apxIdx].x,
            z: rl.waypoints[apxIdx].z,
            maxTargetIdx: nextTarget,
            nearWeight: 0.55,
          });
        }

        // Exit gate
        gates.push({
          type: 'exit',
          waypointIdx: exitIdx,
          x: rl.waypoints[exitIdx].x,
          z: rl.waypoints[exitIdx].z,
          maxTargetIdx: exitIdx + 30,
          nearWeight: 0.2,
        });

        chicanes.push({
          startIdx: entryIdx,
          endIdx: exitIdx,
          gates,
        });
      }
    }

    return chicanes;
}

export function _buildCornerEntryInfo() {
    const rl = this.racingLine;
    const meta = rl.waypointMeta || [];
    const waypoints = rl.waypoints || [];
    const n = waypoints.length;
    const entries = new Array(n).fill(null);
    if (!n) return entries;

    const entryTypes = new Set(['late_apex', 'hairpin', 'chicane']);
    const distanceForward = (fromIdx, toIdx) => {
      let dist = 0;
      for (let idx = fromIdx; idx !== toIdx; idx = (idx + 1) % n) {
        dist += rl.segmentLengths[idx] || 5;
        if (dist > 200) break;
      }
      return dist;
    };

    for (let i = 0; i < n; i++) {
      const currentMeta = meta[i] || {};
      if (currentMeta.cornerPhase === 'apex' && entryTypes.has(currentMeta.cornerType)) {
        entries[i] = {
          apexIdx: i,
          apexPoint: waypoints[i],
          distanceToApex: 0,
          entryLength: 55,
        };
        let exitDist = 0;
        for (let k = 1; k < n && exitDist < 18; k++) {
          const idx = (i + k) % n;
          exitDist += rl.segmentLengths[(i + k - 1) % n] || 5;
          const exitMeta = meta[idx] || {};
          if (exitMeta.cornerPhase !== 'exit') break;
          entries[idx] = {
            apexIdx: i,
            apexPoint: waypoints[i],
            distanceToApex: -exitDist,
            entryLength: 55,
          };
        }
        continue;
      }
      if (currentMeta.cornerPhase !== 'entry' || !entryTypes.has(currentMeta.cornerType)) continue;

      let dist = 0;
      let apexIdx = -1;
      for (let k = 1; k < n && dist <= 110; k++) {
        const idx = (i + k) % n;
        dist += rl.segmentLengths[(i + k - 1) % n] || 5;
        const aheadMeta = meta[idx] || {};
        if (aheadMeta.cornerPhase === 'apex') {
          apexIdx = idx;
          break;
        }
      }
      if (apexIdx < 0) continue;

      entries[i] = {
        apexIdx,
        apexPoint: waypoints[apexIdx],
        distanceToApex: distanceForward(i, apexIdx),
        entryLength: Math.max(35, Math.min(85, distanceForward(i, apexIdx))),
      };
    }

    return entries;
}
