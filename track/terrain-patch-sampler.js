// Shared terrain-patch height sampling.
//
// Terrain patch zones (environments/*.env.json) carry scattered survey samples
// {x, z, y}. Height queries use a moving-least-squares plane fit: weighted
// linear regression over the nearest samples with the basis centered at the
// query point, so the intercept is the height there. Survey elevations are
// quantized to whole meters; a regression smooths across that quantization,
// whereas an exact interpolator (IDW) plateaus at every sample and terraces
// the terrain.
//
// Used by environment-renderer.js (patch meshes + physics registration) and
// track/barriers.js (seating barrier bases on patch terrain) — keep the math
// in one place so the two can't diverge.

export function terrainZonePolygon(zone) {
  if (!zone) return null;
  if (zone.type === 'terrainStripPatch' &&
      Array.isArray(zone.lineA) && zone.lineA.length >= 2 &&
      Array.isArray(zone.lineB) && zone.lineB.length >= 2) {
    return [...zone.lineA, ...[...zone.lineB].reverse()];
  }
  if (Array.isArray(zone.polygon) && zone.polygon.length >= 3) return zone.polygon;
  return null;
}

export function pointInTerrainPolygon(x, z, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    if ((polygon[i].z > z) !== (polygon[j].z > z) &&
        x < (polygon[j].x - polygon[i].x) * (z - polygon[i].z) / (polygon[j].z - polygon[i].z) + polygon[i].x) {
      inside = !inside;
    }
  }
  return inside;
}

export function sampleTerrainPatchHeight(x, z, samples, maxNeighbors = 12, minBandwidth = 3) {
  if (!Array.isArray(samples) || samples.length === 0) return 0;
  const ranked = samples
    .map(s => ({ s, d2: (x - s.x) * (x - s.x) + (z - s.z) * (z - s.z) }))
    .sort((a, b) => a.d2 - b.d2)
    .slice(0, Math.max(3, maxNeighbors));
  const h = Math.max(minBandwidth, Math.sqrt(ranked[Math.min(ranked.length - 1, 5)].d2)) * 1.2;
  let sw = 0, swx = 0, swz = 0, swxx = 0, swxz = 0, swzz = 0, swy = 0, swxy = 0, swzy = 0;
  for (const { s, d2 } of ranked) {
    const w = Math.exp(-d2 / (2 * h * h));
    const dx = s.x - x;
    const dz = s.z - z;
    sw += w; swx += w * dx; swz += w * dz;
    swxx += w * dx * dx; swxz += w * dx * dz; swzz += w * dz * dz;
    swy += w * s.y; swxy += w * dx * s.y; swzy += w * dz * s.y;
  }
  const det = sw * (swxx * swzz - swxz * swxz)
    - swx * (swx * swzz - swxz * swz)
    + swz * (swx * swxz - swxx * swz);
  if (Math.abs(det) < 1e-9) return sw > 0 ? swy / sw : samples[0].y;
  const detA = swy * (swxx * swzz - swxz * swxz)
    - swx * (swxy * swzz - swxz * swzy)
    + swz * (swxy * swxz - swxx * swzy);
  return detA / det;
}

function distToPolygonSq(x, z, polygon) {
  let best = Infinity;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    const abx = b.x - a.x, abz = b.z - a.z;
    const len2 = abx * abx + abz * abz;
    let t = len2 > 1e-9 ? ((x - a.x) * abx + (z - a.z) * abz) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const dx = x - a.x - t * abx, dz = z - a.z - t * abz;
    best = Math.min(best, dx * dx + dz * dz);
  }
  return best;
}

// Builds (x, z) => y | null over all terrain patch zones in an env zone list.
// Returns null when no patch covers the point. Coordinates are world-space.
// `margin` extends coverage slightly past the polygon boundary: survey hulls
// are traced in front of walls/edges, so the objects standing right on the
// boundary (barriers, fences) land just outside it.
export function createTerrainPatchSampler(zones, margin = 4) {
  const patches = (Array.isArray(zones) ? zones : [])
    .filter(z => z?.type === 'terrainPatch' || z?.type === 'terrainStripPatch')
    .map(z => ({
      polygon: terrainZonePolygon(z),
      samples: Array.isArray(z.samples) ? z.samples : [],
      maxNeighbors: z.maxNeighbors || 12,
    }))
    .filter(p => Array.isArray(p.polygon) && p.polygon.length >= 3 && p.samples.length >= 3);
  if (patches.length === 0) return null;
  const marginSq = margin * margin;
  return (x, z) => {
    for (const p of patches) {
      if (pointInTerrainPolygon(x, z, p.polygon) || distToPolygonSq(x, z, p.polygon) <= marginSq) {
        return sampleTerrainPatchHeight(x, z, p.samples, p.maxNeighbors);
      }
    }
    return null;
  };
}
