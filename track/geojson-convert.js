/** track/geojson-convert.js — GeoJSON→local conversion, projection, and normalization helpers
 * (convert*, _lineFromDistance, projection/centerline helpers, normalizeTrack*), extracted
 * verbatim from circuit-loader.js and re-installed on CircuitLoader.prototype via Object.assign. */

export function convertSurveyToLocal(survey, mainCoords, mainLength, centerlinePoints) {
    const defaultElev = mainCoords[0]?.[2] || 0;
    const toLocalXZ = (line) => Array.isArray(line) && line.length >= 1
      ? this.convertGPSToLocal(
          line.map(p => [p[0], p[1], defaultElev]),
          null, mainCoords[0], mainLength, mainCoords)
      : null;
    // World-space (z negated) projection for trackside features draped at render time.
    const toWorldXZ = (line) => {
      const l = toLocalXZ(line);
      return l ? l.map(p => ({ x: p.x, z: -p.z })) : null;
    };

    // Build the elevation field from surveyed pins, projected through the SAME
    // transform (normalizeTrackWithRef maps their real altitude consistently
    // with the centerline's elevation scale).
    let pinsLocal = null;
    if (Array.isArray(survey.elevationPins) && survey.elevationPins.length > 0) {
      pinsLocal = this.convertGPSToLocal(
        survey.elevationPins.map(p => [p[0], p[1], p[2]]),
        null, mainCoords[0], mainLength, mainCoords);
    }
    const nearestCenterlineY = (x, z) => {
      let best = 0, bestD = Infinity;
      for (const p of centerlinePoints) {
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < bestD) { bestD = d; best = p.y; }
      }
      return best;
    };
    // k-nearest inverse-distance sampler over the pins; falls back to the
    // centerline elevation when no pins are nearby.
    const sampleY = (x, z) => {
      if (!pinsLocal || pinsLocal.length === 0) return nearestCenterlineY(x, z);
      const k = 6;
      const near = [];
      for (const p of pinsLocal) {
        const d2 = (p.x - x) ** 2 + (p.z - z) ** 2;
        near.push({ d2, y: p.y });
      }
      near.sort((a, b) => a.d2 - b.d2);
      let wsum = 0, ysum = 0;
      for (let i = 0; i < Math.min(k, near.length); i++) {
        if (near[i].d2 < 1e-6) return near[i].y;
        const w = 1 / near[i].d2;
        wsum += w; ysum += w * near[i].y;
      }
      return wsum > 0 ? ysum / wsum : nearestCenterlineY(x, z);
    };
    // Output in WORLD space (z negated): barrier colliders, car positions, and
    // trackGroup meshes all use world z = -(track z) — see the headless grid-origin
    // note and the procedural barrierColliders convention. convertGPSToLocal and
    // the pins are track-space, so sample elevation in track space first, then
    // flip z on the stored point.
    // Barriers border the track, so they sit at the TRACK's elevation (nearest
    // centerline point) — same convention as the pit walls. The pin field
    // (sampleY) overshoots here because the sparse pins don't dip to the
    // centerline's local minima, floating walls metres above the track; it's
    // reserved for the surrounding terrain mesh, not trackside barriers.
    const drape = (pts) => pts ? pts.map(p => {
      const y = nearestCenterlineY(p.x, p.z);
      return { x: p.x, z: -p.z, y, elevation: y };
    }) : null;

    // Surveyed runoff polygons (gravel/grass/colored asphalt). Each ring is
    // projected and draped to track elevation like the barriers.
    const convertSurfaceList = (list, withColor) => Array.isArray(list)
      ? list.map(s => ({
          name: s.name,
          ...(withColor ? { color: s.color } : {}),
          points: drape(toLocalXZ(s.ring)),
        })).filter(s => s.points && s.points.length >= 3)
      : [];

    return {
      trackWidth: survey.trackWidth ?? null,
      barriers: {
        left: drape(toLocalXZ(survey.barriers?.left)),
        right: drape(toLocalXZ(survey.barriers?.right)),
        pit: drape(toLocalXZ(survey.barriers?.pit)),
      },
      surfaces: survey.surfaces ? {
        grass: convertSurfaceList(survey.surfaces.grass, false),
        gravel: convertSurfaceList(survey.surfaces.gravel, false),
        coloredAsphalt: convertSurfaceList(survey.surfaces.coloredAsphalt, true),
      } : null,
      // World-space pin positions (z negated) so consumers can weight the terrain
      // heightmap by pin proximity — off-track areas with no nearby pin follow the
      // exact track elevation instead of the coarse grid.
      pins: pinsLocal ? pinsLocal.map(p => ({ x: p.x, z: -p.z })) : null,
      // Gantries (span across track) and service roads (centerline + width),
      // world-space; elevation draped at render time via getElevationAt.
      gantries: Array.isArray(survey.gantries) ? survey.gantries.map(g => {
        const w = toWorldXZ(g.span);
        return w && w.length >= 2 ? { name: g.name, left: w[0], right: w[w.length - 1], oneSided: g.oneSided || null } : null;
      }).filter(Boolean) : null,
      serviceRoads: Array.isArray(survey.serviceRoads) ? survey.serviceRoads.map(r => {
        const w = toWorldXZ(r.centerline);
        return w && w.length >= 2 ? { name: r.name, width: r.width || 6, points: w } : null;
      }).filter(Boolean) : null,
      // Overpasses / land bridges. Two authoring shapes are supported:
      //  - point clouds: a `deck` road centerline + `mounds[{side,ring}]` earth
      //    banks (surveyed footprints) — the renderer fits the deck to the gap
      //    between the mounds and builds a grass mound per cloud.
      //  - a simple 2-point `span` across the track (auto-generated mounds).
      bridges: Array.isArray(survey.bridges) ? survey.bridges.map(b => {
        if (Array.isArray(b.mounds) || Array.isArray(b.deck)) {
          const deck = Array.isArray(b.deck) ? toWorldXZ(b.deck) : null;
          const mounds = (b.mounds || []).map(m => {
            const ring = toWorldXZ(m.ring);
            return ring && ring.length >= 3 ? { side: m.side || null, ring } : null;
          }).filter(Boolean);
          return { name: b.name, deck, mounds, deckWidth: b.deckWidth || null, clearance: b.clearance || null };
        }
        const w = toWorldXZ(b.span);
        return w && w.length >= 2
          ? { name: b.name, left: w[0], right: w[w.length - 1], deckWidth: b.deckWidth || null, clearance: b.clearance || null, moundLength: b.moundLength || null }
          : null;
      }).filter(Boolean) : null,
      // Trackside structures (grandstand/building/garage) — world-space polygon
      // footprints, draped to terrain and extruded by the environment renderer.
      structures: Array.isArray(survey.structures) ? survey.structures.map(s => {
        const ring = toWorldXZ(s.ring);
        return ring && ring.length >= 3 ? { name: s.name, kind: s.kind, ring } : null;
      }).filter(Boolean) : null,
      // Tree lines (world-space polylines) — seeded as billboard bands at render time.
      treeLines: Array.isArray(survey.trees) ? survey.trees.map(t => {
        const points = toWorldXZ(t.line);
        return points && points.length >= 2 ? { name: t.name, variant: t.variant || null, points } : null;
      }).filter(Boolean) : null,
      sampleElevation: sampleY,
    };
}

export function convertTrackLinesToLocal(lines, mainTrackCoords, mainTrackLength, centerlinePoints, sectorSplits = []) {
    const definitions = lines && typeof lines === 'object' ? lines : {};
    const result = {};
    const fallback = this._lineFromDistance('finish', 0, centerlinePoints, mainTrackLength, { source: 'fallback-first-point' });
    const offsetLine = (line, definition = {}) => {
      if (!line) return null;
      const longitudinalOffset = Number(definition.longitudinalOffset) || 0;
      const lateralOffset = Number(definition.lateralOffset) || 0;
      if (!longitudinalOffset && !lateralOffset) return line;
      const angle = line.angle || 0;
      const x = line.position.x + Math.cos(angle) * longitudinalOffset - Math.sin(angle) * lateralOffset;
      const z = line.position.z + Math.sin(angle) * longitudinalOffset + Math.cos(angle) * lateralOffset;
      return {
        ...line,
        position: { ...line.position, x, z },
        localPosition: { ...line.localPosition, x, z: -z },
      };
    };

    const buildLine = (name, definition, fallbackLine = null) => {
      if (!definition) return fallbackLine ? { ...fallbackLine, name } : null;
      if (definition.inherit && result[definition.inherit]) {
        return offsetLine({ ...result[definition.inherit], ...definition, name }, definition);
      }

      let distance = Number(definition.distance ?? definition.distanceMeters);
      let point = null;
      let projection = null;

      if (Array.isArray(definition.gps) && definition.gps.length >= 2) {
        point = this.convertGPSToLocal(
          [[definition.gps[0], definition.gps[1], definition.gps[2] || mainTrackCoords[0]?.[2] || 0]],
          null,
          mainTrackCoords[0],
          mainTrackLength,
          mainTrackCoords
        )[0] || null;
        projection = point ? this._projectPointToCenterline(point, centerlinePoints) : null;
        if (projection) distance = projection.distance;
      }

      if (!Number.isFinite(distance)) return fallbackLine ? { ...fallbackLine, name } : null;

      return offsetLine(this._lineFromDistance(name, distance, centerlinePoints, mainTrackLength, {
        ...definition,
        sourcePoint: point,
        projection,
      }), definition);
    };

    result.finish = buildLine('finish', definitions.finish, fallback);
    result.start = buildLine('start', definitions.start, result.finish);
    const fallbackGridOrigin = offsetLine(
      { ...result.start, name: 'gridOrigin', source: 'fallback-pole-offset' },
      { lateralOffset: -3.5, longitudinalOffset: -8 }
    );
    result.gridOrigin = buildLine('gridOrigin', definitions.gridOrigin, fallbackGridOrigin);

    for (const [name, definition] of Object.entries(definitions)) {
      if (result[name]) continue;
      const line = buildLine(name, definition, null);
      if (line) result[name] = line;
    }

    result.sector1 = result.sector1 || { ...result.finish, name: 'sector1', sector: 1 };
    for (const split of sectorSplits) {
      const name = `sector${split.sector}`;
      if (!result[name]) {
        result[name] = this._lineFromDistance(name, split.distance, centerlinePoints, mainTrackLength, {
          ...split,
          source: split.source || 'sectorSplits',
        });
      }
    }

    return result;
}

export function _lineFromDistance(name, distance, centerlinePoints, totalLength, extra = {}) {
    if (!Array.isArray(centerlinePoints) || centerlinePoints.length < 2) return null;
    const wrappedDistance = this._wrapDistance(Number(distance) || 0, totalLength);
    const n = centerlinePoints.length;
    const segmentCount = this._pointsClose(centerlinePoints[0], centerlinePoints[n - 1]) ? n - 1 : n;
    let cumulative = 0;

    for (let i = 0; i < segmentCount; i++) {
      const a = centerlinePoints[i];
      const b = centerlinePoints[(i + 1) % n];
      const segLen = Math.hypot(b.x - a.x, b.z - a.z);
      if (segLen < 0.001) continue;
      if (cumulative + segLen >= wrappedDistance || i === segmentCount - 1) {
        const t = this._clamp01((wrappedDistance - cumulative) / segLen);
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const y = (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t;
        const angle = -Math.atan2(b.z - a.z, b.x - a.x);
        return {
          ...extra,
          name,
          waypointIndex: i,
          segmentIndex: i,
          distance: wrappedDistance,
          position: { x, y, z: -z },
          localPosition: { x, y, z },
          normal: { x: Math.cos(angle), z: Math.sin(angle) },
          angle,
        };
      }
      cumulative += segLen;
    }

    return null;
}

// Track width references: each `trackWidthReference` LineString spans the track
// edge-to-edge. Project its two endpoints to local; mesh.js projects them onto the
// centerline to derive the local left/right edge offset (variable + asymmetric width).
export function convertWidthReferencesToLocal(features, mainTrackCoords, mainTrackLength) {
  if (!Array.isArray(features)) return [];
  return features
    .filter(f => f.properties?.type === 'trackWidthReference'
      && f.geometry?.type === 'LineString' && f.geometry.coordinates.length >= 2)
    .map(f => {
      const loc = this.convertGPSToLocal(f.geometry.coordinates, null, mainTrackCoords[0], mainTrackLength, mainTrackCoords);
      if (!loc || loc.length < 2) return null;
      return { a: { x: loc[0].x, z: loc[0].z }, b: { x: loc[loc.length - 1].x, z: loc[loc.length - 1].z } };
    })
    .filter(Boolean);
}

export function convertAuthoredSurfacesToLocal(features, mainTrackCoords, mainTrackLength, centerlinePoints = null) {
    if (!Array.isArray(features)) return [];

    const applyNearestElevation = (points) => {
      if (!Array.isArray(centerlinePoints) || centerlinePoints.length === 0) return points;
      return points.map(point => {
        let best = null;
        let bestDistSq = Infinity;
        for (const trackPoint of centerlinePoints) {
          const dx = trackPoint.x - point.x;
          const dz = trackPoint.z - point.z;
          const distSq = dx * dx + dz * dz;
          if (distSq < bestDistSq) {
            bestDistSq = distSq;
            best = trackPoint;
          }
        }
        return {
          ...point,
          y: best?.y || 0,
          elevation: best?.y || point.elevation || 0,
        };
      });
    };

    const convertRing = (ring) => this.convertGPSToLocal(
      ring,
      null,
      mainTrackCoords[0],
      mainTrackLength,
      mainTrackCoords
    );

    const polygonSurfaces = features
      .filter(feature => feature.properties?.type === 'authoredSurface')
      .filter(feature => feature.geometry?.type === 'Polygon')
      .map(feature => {
        const ring = feature.geometry.coordinates?.[0] || [];
        const points = convertRing(ring);
        if (
          points.length > 1
          && points[0].x === points[points.length - 1].x
          && points[0].z === points[points.length - 1].z
        ) {
          points.pop();
        }
        return {
          ...feature.properties,
          points,
        };
      })
      .filter(surface => surface.points.length >= 3);

    const centerlineSurfaces = features
      .filter(feature => feature.properties?.type === 'authoredSurfaceCenterline')
      .filter(feature => feature.geometry?.type === 'LineString')
      .map(feature => {
        const centerline = applyNearestElevation(convertRing(feature.geometry.coordinates || []));
        // Resample to ~3 m stations after smoothing: the service-road hide-dip at
        // track crossings (track.js re-drape) is per-VERTEX, so sparse KML segments
        // (tens of metres) let one quad ramp from terrain level to the -3 m dip and
        // cut through the ground outside the track edge.
        const smoothed = this.resampleOpenPolyline(
          this._smoothOpenPolyline(centerline, feature.properties.smoothIterations ?? 2),
          feature.properties.resampleSpacing || 3
        );
        const widthMeters = feature.properties.widthMeters || feature.properties.width || 0;
        const capSegments = feature.properties.capSegments ?? 6;

        const points = this._buildCenterlineStrip(smoothed, widthMeters, capSegments);
        const edgeLines = this._buildCenterlineEdges(smoothed, widthMeters);
        return {
          ...feature.properties,
          points,
          edgeLines,
        };
      })
      .filter(surface => surface.points.length >= 3);

    return [...polygonSurfaces, ...centerlineSurfaces];
}

  // Authored kerbs: GeoJSON features with properties.type === 'authoredKerb'.
  // The traced polyline endpoints + kerbType are authoritative; the path between
  // is re-derived to follow the real track edge at build time (track/mesh.js), so
  // we only project the raw polyline to local here. Elevation is draped from the
  // nearest centerline point so the kerb sits on the track surface.
export function convertAuthoredKerbsToLocal(features, mainTrackCoords, mainTrackLength, centerlinePoints = null) {
    if (!Array.isArray(features)) return [];

    const drapeElevation = (points) => {
      if (!Array.isArray(centerlinePoints) || centerlinePoints.length === 0) return points;
      return points.map(point => {
        let best = null;
        let bestDistSq = Infinity;
        for (const trackPoint of centerlinePoints) {
          const dx = trackPoint.x - point.x;
          const dz = trackPoint.z - point.z;
          const distSq = dx * dx + dz * dz;
          if (distSq < bestDistSq) { bestDistSq = distSq; best = trackPoint; }
        }
        return { ...point, y: best?.y || 0 };
      });
    };

    return features
      .filter(feature => feature.properties?.type === 'authoredKerb')
      .filter(feature => feature.geometry?.type === 'LineString')
      .map(feature => {
        const points = drapeElevation(this.convertGPSToLocal(
          feature.geometry.coordinates || [],
          null,
          mainTrackCoords[0],
          mainTrackLength,
          mainTrackCoords
        ));
        return {
          kerbType: (feature.properties.kerbType || 'standard').toLowerCase(),
          lane: (feature.properties.lane || 'track').toLowerCase(),
          name: feature.properties.name || '',
          points,
        };
      })
      .filter(kerb => kerb.points.length >= 2);
}

export function convertSectorSplitsToLocal(splits, mainTrackCoords, mainTrackLength, centerlinePoints) {
    if (!Array.isArray(splits) || splits.length === 0) return [];

    return splits
      .map((split, index) => {
        const sector = Number(split.sector ?? split.startsSector ?? split.toSector ?? index + 2);
        let point = null;
        let projection = null;
        let distance = Number(split.distance ?? split.distanceMeters);

        if (Array.isArray(split.gps) && split.gps.length >= 2) {
          point = this.convertGPSToLocal(
            [[split.gps[0], split.gps[1], split.gps[2] || mainTrackCoords[0]?.[2] || 0]],
            null,
            mainTrackCoords[0],
            mainTrackLength,
            mainTrackCoords
          )[0] || null;
          projection = point ? this._projectPointToCenterline(point, centerlinePoints) : null;
          if (projection) {
            distance = projection.distance;
          }
        }

        if (!Number.isFinite(distance)) return null;

        const wrappedDistance = this._wrapDistance(distance, mainTrackLength);
        return {
          ...split,
          sector,
          label: split.label || `S${sector}`,
          distance: wrappedDistance,
          point: projection?.point || point || null,
          segmentIndex: projection?.segmentIndex ?? null,
          lateralDistance: projection?.lateralDistance ?? null,
        };
      })
      .filter(split => split && split.sector >= 2 && split.sector <= 3)
      .sort((a, b) => a.distance - b.distance);
}

export function convertTurnsToLocal(turns, mainTrackCoords, mainTrackLength, centerlinePoints) {
    if (!Array.isArray(turns) || turns.length === 0) return [];

    return turns
      .map((turn, index) => {
        if (!Array.isArray(turn.gps) || turn.gps.length < 2) return null;
        const point = this.convertGPSToLocal(
          [[turn.gps[0], turn.gps[1], turn.gps[2] || mainTrackCoords[0]?.[2] || 0]],
          null,
          mainTrackCoords[0],
          mainTrackLength,
          mainTrackCoords
        )[0] || null;
        if (!point) return null;
        const projection = this._projectPointToCenterline(point, centerlinePoints);
        const number = Number(turn.turn ?? index + 1);
        return {
          ...turn,
          turn: number,
          name: turn.name || `T${number}`,
          x: point.x,
          z: point.z,
          distance: projection ? this._wrapDistance(projection.distance, mainTrackLength) : null,
          segmentIndex: projection?.segmentIndex ?? null,
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.turn - b.turn);
}

export function _wrapDistance(distance, totalLength) {
    if (!Number.isFinite(totalLength) || totalLength <= 0) return distance;
    return ((distance % totalLength) + totalLength) % totalLength;
}

export function _projectPointToCenterline(point, centerlinePoints) {
    if (!point || !Array.isArray(centerlinePoints) || centerlinePoints.length < 2) return null;

    let best = null;
    let cumulative = 0;
    const n = centerlinePoints.length;
    const segmentCount = this._pointsClose(centerlinePoints[0], centerlinePoints[n - 1]) ? n - 1 : n;

    for (let i = 0; i < segmentCount; i++) {
      const a = centerlinePoints[i];
      const b = centerlinePoints[(i + 1) % n];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const segLenSq = abx * abx + abz * abz;
      const segLen = Math.sqrt(segLenSq);
      if (segLen < 0.001) continue;

      const apx = point.x - a.x;
      const apz = point.z - a.z;
      const t = this._clamp01((apx * abx + apz * abz) / segLenSq);
      const projected = {
        x: a.x + abx * t,
        z: a.z + abz * t,
        y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t,
      };
      const dx = point.x - projected.x;
      const dz = point.z - projected.z;
      const distSq = dx * dx + dz * dz;

      if (!best || distSq < best.distSq) {
        best = {
          distance: cumulative + segLen * t,
          point: projected,
          segmentIndex: i,
          lateralDistance: Math.sqrt(distSq),
          distSq,
        };
      }

      cumulative += segLen;
    }

    if (!best) return null;
    delete best.distSq;
    return best;
}

export function _pointsClose(a, b, epsilon = 0.01) {
    return !!a && !!b && Math.hypot(a.x - b.x, a.z - b.z) <= epsilon;
}

export function _smoothOpenPolyline(points, iterations = 1) {
    if (!Array.isArray(points) || points.length < 3 || iterations <= 0) return points;

    let smoothed = points.map(point => ({ ...point }));
    for (let iteration = 0; iteration < iterations; iteration++) {
      const next = [smoothed[0]];
      for (let i = 0; i < smoothed.length - 1; i++) {
        const a = smoothed[i];
        const b = smoothed[i + 1];
        next.push({
          x: a.x * 0.75 + b.x * 0.25,
          z: a.z * 0.75 + b.z * 0.25,
          y: (a.y || 0) * 0.75 + (b.y || 0) * 0.25,
          elevation: (a.elevation || 0) * 0.75 + (b.elevation || 0) * 0.25,
        });
        next.push({
          x: a.x * 0.25 + b.x * 0.75,
          z: a.z * 0.25 + b.z * 0.75,
          y: (a.y || 0) * 0.25 + (b.y || 0) * 0.75,
          elevation: (a.elevation || 0) * 0.25 + (b.elevation || 0) * 0.75,
        });
      }
      next.push(smoothed[smoothed.length - 1]);
      smoothed = next;
    }
    return smoothed;
}

export function _buildCenterlineStrip(points, widthMeters, capSegments = 6) {
    if (!Array.isArray(points) || points.length < 2 || widthMeters <= 0) return [];

    const halfWidth = widthMeters / 2;
    const left = [];
    const right = [];
    const normals = [];
    for (let i = 0; i < points.length; i++) {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      normals.push({ nx, nz });
      left.push({
        x: points[i].x + nx * halfWidth,
        z: points[i].z + nz * halfWidth,
        y: points[i].y || points[i].elevation || 0,
        elevation: points[i].elevation || 0,
      });
      right.push({
        x: points[i].x - nx * halfWidth,
        z: points[i].z - nz * halfWidth,
        y: points[i].y || points[i].elevation || 0,
        elevation: points[i].elevation || 0,
      });
    }

    const polygon = [...left];
    const endPoint = points[points.length - 1];
    const endNormal = normals[normals.length - 1];
    for (let s = 1; s < capSegments; s++) {
      const angle = (Math.PI * s) / capSegments;
      const nx = endNormal.nx * Math.cos(angle) + endNormal.nz * Math.sin(angle);
      const nz = endNormal.nz * Math.cos(angle) - endNormal.nx * Math.sin(angle);
      polygon.push({
        x: endPoint.x + nx * halfWidth,
        z: endPoint.z + nz * halfWidth,
        y: endPoint.y || endPoint.elevation || 0,
        elevation: endPoint.elevation || 0,
      });
    }
    polygon.push(...right.reverse());
    const startPoint = points[0];
    const startNormal = normals[0];
    for (let s = 1; s < capSegments; s++) {
      const angle = Math.PI + (Math.PI * s) / capSegments;
      const nx = startNormal.nx * Math.cos(angle) + startNormal.nz * Math.sin(angle);
      const nz = startNormal.nz * Math.cos(angle) - startNormal.nx * Math.sin(angle);
      polygon.push({
        x: startPoint.x + nx * halfWidth,
        z: startPoint.z + nz * halfWidth,
        y: startPoint.y || startPoint.elevation || 0,
        elevation: startPoint.elevation || 0,
      });
    }

    return polygon;
}

export function _buildCenterlineEdges(points, widthMeters) {
    if (!Array.isArray(points) || points.length < 2 || widthMeters <= 0) return [];

    const halfWidth = widthMeters / 2;
    const left = [];
    const right = [];
    for (let i = 0; i < points.length; i++) {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dz = next.z - prev.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const y = points[i].y || points[i].elevation || 0;
      const elevation = points[i].elevation || y;
      left.push({
        x: points[i].x + nx * halfWidth,
        z: points[i].z + nz * halfWidth,
        y,
        elevation,
      });
      right.push({
        x: points[i].x - nx * halfWidth,
        z: points[i].z - nz * halfWidth,
        y,
        elevation,
      });
    }

    return [left, right];
}
  
export function convertRunoffOverridesToLocal(overrides, mainTrackCoords, mainTrackLength) {
    if (!Array.isArray(overrides) || overrides.length === 0) return [];

    const convertPoint = (gps) => {
      if (!Array.isArray(gps) || gps.length < 2) return null;
      const point = this.convertGPSToLocal(
        [[gps[0], gps[1], gps[2] || 0]],
        null,
        mainTrackCoords[0],
        mainTrackLength,
        mainTrackCoords
      )[0];
      return point ? { x: point.x, z: point.z } : null;
    };

    const convertWidthPoint = (point) => {
      const local = convertPoint(point.gps);
      if (!local || point.widthMeters === undefined) return null;
      return {
        ...point,
        point: local,
        widthMeters: point.widthMeters,
      };
    };

    const barrierTypeMap = {
      armco: 1,
      tecpro: 2,
      tirewall: 3,
      tire: 3,
      concrete: 4,
    };

    return overrides.map(override => {
      const side = override.side === 'right' || override.side === -1 ? -1 : 1;
      const barrierType = typeof override.barrierType === 'number'
        ? override.barrierType
        : barrierTypeMap[String(override.barrierType || '').toLowerCase()] || 2;

      return {
        ...override,
        widthPoints: Array.isArray(override.widthPoints)
          ? override.widthPoints.map(convertWidthPoint).filter(Boolean)
          : null,
        bands: Array.isArray(override.bands)
          ? override.bands.map(band => ({
            ...band,
            widthPoints: Array.isArray(band.widthPoints)
              ? band.widthPoints.map(convertWidthPoint).filter(Boolean)
              : null,
          }))
          : override.bands,
        side,
        barrierType,
        runoffWidthMeters: override.runoffWidthMeters ?? override.widthMeters
          ?? (override.bands ? override.bands.reduce((s, b) => s + (b.widthMeters || 0), 0) : 0),
        startPoint: convertPoint(override.startGps),
        apexPoint: convertPoint(override.apexGps || override.centerGps),
        endPoint: convertPoint(override.endGps),
        outerEdgePoints: Array.isArray(override.outerEdgeGps)
          ? override.outerEdgeGps.map(convertPoint).filter(Boolean)
          : null,
      };
    }).filter(override => (
      override.runoffWidthMeters > 0 || (override.barrierOnly === true && override.outerEdgePoints?.length >= 2)
    ) && (override.apexPoint || (override.startPoint && override.endPoint)));
}
  
export function convertGPSToLocal(coords, targetLength = null, refCoord = null, mainTrackLength = null, mainTrackCoords = null) {
    // Convert lat/lon to local meters using equirectangular projection
    // Use provided reference point, or default to first coordinate
    const refLon = refCoord ? refCoord[0] : coords[0][0];
    const refLat = refCoord ? refCoord[1] : coords[0][1];

    const R = 6371000;
    const toRad = Math.PI / 180;

    const points = [];
    for (const [lon, lat, elev = 0] of coords) {
      const x = R * (lon - refLon) * toRad * Math.cos(refLat * toRad);
      const z = R * (lat - refLat) * toRad;
      points.push({ x, z, elevation: elev });
    }

    // For pit lane (or other secondary features), use the main track's scale/center
    if (mainTrackCoords && mainTrackLength) {
      const mainPoints = [];
      for (const [lon, lat, elev = 0] of mainTrackCoords) {
        mainPoints.push({
          x: R * (lon - refLon) * toRad * Math.cos(refLat * toRad),
          z: R * (lat - refLat) * toRad,
          elevation: elev,
        });
      }
      return this.normalizeTrackWithRef(points, mainPoints, mainTrackLength);
    }

    return this.normalizeTrack(points, targetLength);
}

export function normalizeTrackWithRef(points, mainTrackPoints, mainTrackLength) {
    // Use the main track's bounding box and scale to transform secondary geometry
    let minX = Infinity, maxX = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    let minElev = Infinity;
    for (const p of mainTrackPoints) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
      minElev = Math.min(minElev, p.elevation || 0);
    }
    const centerX = (minX + maxX) / 2;
    const centerZ = (minZ + maxZ) / 2;

    let currentLength = 0;
    for (let i = 0; i < mainTrackPoints.length - 1; i++) {
      const dx = mainTrackPoints[i + 1].x - mainTrackPoints[i].x;
      const dz = mainTrackPoints[i + 1].z - mainTrackPoints[i].z;
      currentLength += Math.sqrt(dx * dx + dz * dz);
    }
    const scale = mainTrackLength / currentLength;
    const ELEVATION_SCALE = 0.4;

    return points.map(p => ({
      x: (p.x - centerX) * scale,
      z: (p.z - centerZ) * scale,
      y: ((p.elevation || 0) - minElev) * scale * ELEVATION_SCALE,
    }));
}
  
export function normalizeTrack(points, targetLength = null) {
    // Find bounds
    let minX = Infinity, maxX = -Infinity;
    let minZ = Infinity, maxZ = -Infinity;
    let minElev = Infinity, maxElev = -Infinity;
    
    for (const p of points) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
      minElev = Math.min(minElev, p.elevation || 0);
      maxElev = Math.max(maxElev, p.elevation || 0);
    }
    
    const centerX = (minX + maxX) / 2;
    const centerZ = (minZ + maxZ) / 2;
    const sizeX = maxX - minX;
    const sizeZ = maxZ - minZ;
    const maxSize = Math.max(sizeX, sizeZ);
    
    // Calculate current length
    let currentLength = 0;
    for (let i = 0; i < points.length - 1; i++) {
      const dx = points[i + 1].x - points[i].x;
      const dz = points[i + 1].z - points[i].z;
      currentLength += Math.sqrt(dx * dx + dz * dz);
    }
    
    // Scale to target length if provided, otherwise fit in ~400x400 area
    let scale;
    if (targetLength && targetLength > 0) {
      scale = targetLength / currentLength;
    } else {
      // Make it smaller so car is proper size relative to track
      const targetSize = 900;
      scale = targetSize / maxSize;
    }
    
    // Elevation scale - reduce vertical exaggeration
    // Real tracks have subtle elevation; 0.4 makes it feel natural
    const ELEVATION_SCALE = 0.4;
    
    // Center and scale
    // Offset elevation so minimum maps to Y=0, then scale
    return points.map(p => ({
      x: (p.x - centerX) * scale,
      z: (p.z - centerZ) * scale,
      y: ((p.elevation || 0) - minElev) * scale * ELEVATION_SCALE
    }));
}
