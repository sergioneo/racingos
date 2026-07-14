import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SafeBarrier } from '../tecpro-barrier.js';
import { SURFACE_LAYERS } from '../layers.js';
import { TrackMarkings } from '../track-markings.js';
import { ASPHALT_MATERIAL, ASPHALT_TEXTURE_SCALE, createAsphaltMaterial, createPaintedApronTexture } from './asphalt-material.js';
import { densifyOpenPolyline } from './polyline-utils.js';

export function generateRunoffAreas(points, normals, curvature, speeds, corners, chicanes, trackType, trackGroup, runoffStyle = null, asphaltStyle = null, runoffPlan = null) {
  // Generate visual runoff areas based on speed, corner type, and track type
  const n = points.length;
  const halfWidth = this.trackWidth / 2;
  const runoffAreas = [];

  const bandSignature = (bands) => Array.isArray(bands)
    ? bands.map(band => `${band.surface || 'asphalt_runoff'}:${Math.round((band.widthMeters || 0) * 2) / 2}`).join('|')
    : '';
  
  // Create materials for different runoff surfaces (optional in headless mode)
  const isBrowser = typeof document !== 'undefined' && typeof document.createElementNS === 'function';
  
  const temporaryApron = runoffStyle?.surface === 'temporary-apron';
  const forcePaintedApron = runoffStyle?.surface === 'painted-apron' || temporaryApron;
  const paintedApronColor = new THREE.Color(runoffStyle?.color || '#118fb5');
  const asphaltTextureScale = runoffStyle?.textureScale
    || ASPHALT_TEXTURE_SCALE.METERS_PER_REPEAT / (asphaltStyle?.metersPerRepeat || ASPHALT_TEXTURE_SCALE.METERS_PER_REPEAT);
  const asphaltMaterialOptions = {
    roughness: asphaltStyle?.roughness,
    metalness: asphaltStyle?.metalness,
    normalScale: asphaltStyle?.normalScale,
    envMapIntensity: asphaltStyle?.envMapIntensity,
    repeatX: asphaltTextureScale,
    repeatY: asphaltTextureScale,
  };
  let asphaltRunoffMat, plainAsphaltRunoffMat, gravelMat, grassMat, turfMat, accentApronMat, loader;
  if (isBrowser) {
    loader = new THREE.TextureLoader();
    
    asphaltRunoffMat = createAsphaltMaterial({
      ...asphaltMaterialOptions,
      color: runoffStyle?.asphaltColor || asphaltStyle?.color || ASPHALT_MATERIAL.COLOR,
      useAlbedoMap: false,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    plainAsphaltRunoffMat = createAsphaltMaterial({
      ...asphaltMaterialOptions,
      color: asphaltStyle?.color || ASPHALT_MATERIAL.COLOR,
      useAlbedoMap: false,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    
    // Gravel — AmbientCG GroundSand005 (rippled sand/gravel)
    // UVs: u=across track, v=along track. Rotate 90° so ripples run parallel to track.
    // repeat 0.25 → ~2.6 m tiles so ripple ridges read at realistic scale.
    {
      const diff = loader.load('textures/08_gravel/diff.jpg');
      const nrm  = loader.load('textures/08_gravel/normal.jpg');
      [diff, nrm].forEach(t => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(0.25, 0.25);
        t.rotation = Math.PI / 2;
        t.center.set(0.5, 0.5);
      });
      diff.colorSpace = THREE.SRGBColorSpace;
      gravelMat = new THREE.MeshStandardMaterial({
        map: diff, normalMap: nrm,
        color: 0x888880,
        roughness: 1.0, metalness: 0.0,
        side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2,
      });
    }

    // Grass — Poliigon GrassPatchyGround_4585 (BaseColor + Normal + Roughness)
    // UVs are world-space (1 UV unit = 0.65 m); repeat 0.22 → ~3 m per tile
    {
      const diff  = loader.load('textures/09_grass_field/diff.jpg');
      const nrm   = loader.load('textures/09_grass_field/normal.png');
      const rough = loader.load('textures/09_grass_field/roughness.jpg');
      [diff, nrm, rough].forEach(t => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(0.22, 0.22);
      });
      diff.colorSpace = THREE.SRGBColorSpace;
      grassMat = new THREE.MeshStandardMaterial({
        map: diff, normalMap: nrm, roughnessMap: rough,
        roughness: 1.0, metalness: 0.0,
        side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      });
    }

    // Turf — same grass texture with a brighter green tint
    turfMat = grassMat.clone();
    turfMat.color.setHex(0x88cc44);

    if (forcePaintedApron) {
      // Bake the apron colour into a tiling detail texture (grain + mottle +
      // worn scuffs) so the painted runoff reads as real tarmac rather than a
      // flat sheet. Colour is left white so the baked tones show true; the
      // texture tiles every ~8 m along/across (UVs are metre-based).
      const apronTileMeters = 8;
      const apronDetailRepeat = ASPHALT_TEXTURE_SCALE.METERS_PER_REPEAT / apronTileMeters;
      const applyApronDetail = (mat, color) => {
        const detail = createPaintedApronTexture(color);
        if (!detail) return;
        detail.repeat.set(apronDetailRepeat, apronDetailRepeat);
        mat.map = detail;
        mat.color.setHex(0xffffff);
        mat.needsUpdate = true;
      };

      const paintedApronMat = createAsphaltMaterial({
        ...asphaltMaterialOptions,
        color: paintedApronColor,
        useAlbedoMap: false,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
      applyApronDetail(paintedApronMat, paintedApronColor);
      asphaltRunoffMat = paintedApronMat;
      gravelMat = paintedApronMat;
      grassMat = paintedApronMat;
      turfMat = paintedApronMat;

      if (temporaryApron && runoffStyle?.accentColor) {
        const accentColor = new THREE.Color(runoffStyle.accentColor);
        accentApronMat = createAsphaltMaterial({
          ...asphaltMaterialOptions,
          color: accentColor,
          useAlbedoMap: false,
          polygonOffsetFactor: -4,
          polygonOffsetUnits: -4,
        });
        applyApronDetail(accentApronMat, accentColor);
      }
    }
  }
  
  // Painted runoff (blue/red colors for certain areas) - only in browser
  let blueRunoffMat, redRunoffMat;
  if (isBrowser) {
    blueRunoffMat = createAsphaltMaterial({
      ...asphaltMaterialOptions,
      color: 0x1e3a8a,
      useAlbedoMap: false,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    redRunoffMat = createAsphaltMaterial({
      ...asphaltMaterialOptions,
      color: 0x991b1b,
      useAlbedoMap: false,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  }
  
  // Process each side of the track
  for (const side of [1, -1]) {
    const sideName = side === 1 ? 'left' : 'right';
    let currentRunoff = null;
    let runoffStart = 0;
    
    for (let i = 0; i < n; i++) {
      // Determine runoff type and width for this point
      const plannedRunoff = runoffPlan?.sides?.[side];
      let runoffType = plannedRunoff?.types?.[i] || 'grass';
      let runoffWidth = plannedRunoff?.widths?.[i] ?? 5;
      const explicitSurface = plannedRunoff?.explicitSurfaces?.[i] === 1;

      if (!plannedRunoff) {
        const speed = speeds[i];
        const c = curvature[i];
        let cornerInfo = null;
        for (const corner of corners) {
          if (this._cornerContainsIndex(corner, i)) {
            cornerInfo = corner;
            break;
          }
        }

        const isOutside = cornerInfo ? side !== cornerInfo.direction : false;
        if (trackType === 'street') {
          runoffType = 'asphalt';
          runoffWidth = 2 + Math.random() * 2;
        } else if (isOutside && cornerInfo) {
          if (speed > 220) {
            runoffType = 'asphalt_runoff';
            runoffWidth = 15 + Math.random() * 15;
          } else if (speed > 150) {
            runoffType = 'asphalt_runoff';
            runoffWidth = 8 + Math.random() * 7;
          } else if (speed > 100) {
            runoffType = Math.random() > 0.5 ? 'gravel' : 'grass';
            runoffWidth = 5 + Math.random() * 5;
          } else {
            runoffType = 'gravel';
            runoffWidth = 3 + Math.random() * 4;
          }

          if (cornerInfo.type === 'hairpin') {
            runoffWidth *= 0.7;
            runoffType = 'gravel';
          } else if (cornerInfo.type === 'fast') {
            runoffWidth *= 1.3;
          }
        } else if (c < 0.01 && speed > 250) {
          runoffType = 'grass';
          runoffWidth = 8 + Math.random() * 4;
        } else {
          runoffType = 'grass';
          runoffWidth = 3 + Math.random() * 3;
        }
      }

      if (forcePaintedApron && (runoffType === 'grass' || runoffType === 'gravel' || runoffType === 'turf' || runoffType === 'asphalt')) {
        runoffType = 'asphalt_runoff';
      }

      const repairZone = this._getBarrierRepairZone(side, i);
      if (repairZone) {
        runoffType = 'asphalt_runoff';
        runoffWidth = Math.max(runoffWidth, repairZone.runoffWidth);
      }
      
      // Check if runoff type changed or we're at the end
      // When forcePaintedApron is enabled, use a much larger width threshold to minimize segmentation
      const widthThreshold = forcePaintedApron ? 50 : 5;
      const maxSegmentPoints = forcePaintedApron ? 48 : Infinity;
      const currentBandSignature = bandSignature(plannedRunoff?.bands?.[i]);
      const runoffChanged = !currentRunoff || currentRunoff.type !== runoffType || 
                            Math.abs(currentRunoff.width - runoffWidth) > widthThreshold ||
                            currentRunoff.explicitSurface !== explicitSurface ||
                            currentRunoff.bandSignature !== currentBandSignature ||
                            i - runoffStart >= maxSegmentPoints ||
                            i === n - 1;
      
      if (runoffChanged && currentRunoff) {
        const mats = { asphaltRunoffMat, plainAsphaltRunoffMat, gravelMat, grassMat, turfMat, blueRunoffMat, redRunoffMat, accentApronMat, forcePaintedApron, temporaryApron, runoffStyle, runoffPlanSide: plannedRunoff };
        if (currentRunoff.bands?.length >= 2) {
          let innerOffset = 0;
          for (const band of currentRunoff.bands) {
            this.createRunoffSegment(points, normals, runoffStart, i + 1, side, band.surface, band.widthMeters, mats, trackGroup, runoffAreas, 0, innerOffset, band.widthMeters, currentRunoff.explicitSurface || band.explicitSurface === true);
            innerOffset += band.widthMeters;
          }
        } else {
          this.createRunoffSegment(points, normals, runoffStart, i + 1, side, currentRunoff.type, currentRunoff.width, mats, trackGroup, runoffAreas, 0, 0, null, currentRunoff.explicitSurface);
        }
        runoffStart = i;
      }

      if (runoffChanged) {
        currentRunoff = { type: runoffType, width: runoffWidth, explicitSurface, bands: plannedRunoff?.bands?.[i], bandSignature: currentBandSignature };
      }
    }
    
    // Generate final segment
    if (currentRunoff) {
        const mats = { asphaltRunoffMat, plainAsphaltRunoffMat, gravelMat, grassMat, turfMat, blueRunoffMat, redRunoffMat, accentApronMat, forcePaintedApron, temporaryApron, runoffStyle, runoffPlanSide: runoffPlan?.sides?.[side] };
      if (currentRunoff.bands?.length >= 2) {
        let innerOffset = 0;
        for (const band of currentRunoff.bands) {
          this.createRunoffSegment(points, normals, runoffStart, n, side, band.surface, band.widthMeters, mats, trackGroup, runoffAreas, 0, innerOffset, band.widthMeters, currentRunoff.explicitSurface || band.explicitSurface === true);
          innerOffset += band.widthMeters;
        }
      } else {
        this.createRunoffSegment(points, normals, runoffStart, n, side, currentRunoff.type, currentRunoff.width, mats, trackGroup, runoffAreas, 0, 0, null, currentRunoff.explicitSurface);
      }
    }
  }
  
  console.log(`Generated ${runoffAreas.length} runoff areas`);
  return runoffAreas;
}

export function addTireMarks(segmentPoints, side, trackGroup) {
  // Add dark tire marks on asphalt runoff
  const markCount = Math.floor(segmentPoints.length / 3);
  const darkMat = new THREE.MeshLambertMaterial({ 
    color: 0x0a0a0a,
    transparent: true,
    opacity: 0.6
  });
  
  for (let i = 0; i < markCount; i++) {
    const idx = Math.floor(Math.random() * (segmentPoints.length - 1));
    const sp = segmentPoints[idx];
    const spNext = segmentPoints[idx + 1];
    
    // Random position within runoff
    const t = 0.2 + Math.random() * 0.6;
    const x = sp.inner.x + (sp.outer.x - sp.inner.x) * t;
    const z = sp.inner.z + (sp.outer.z - sp.inner.z) * t;
    const y = sp.inner.y + 0.004;
    
    // Create skid mark
    const length = 2 + Math.random() * 4;
    const width = 0.3 + Math.random() * 0.4;
    
    const markGeo = new THREE.PlaneGeometry(length, width);
    markGeo.rotateX(-Math.PI / 2);
    
    const angle = Math.atan2(spNext.inner.z - sp.inner.z, spNext.inner.x - sp.inner.x);
    markGeo.rotateY(-angle + (Math.random() - 0.5) * 0.3);
    
    const mark = new THREE.Mesh(markGeo, darkMat);
    mark.position.set(x, y, -z);
    mark.receiveShadow = true;
    trackGroup.add(mark);
  }
}

export function addGravelDetails(segmentPoints, side, trackGroup) {
  // Add small gravel mounds for visual detail
  if (segmentPoints.length < 4) return;
  
  const detailCount = Math.floor(segmentPoints.length / 4);
  const gravelColors = [0x8b7355, 0x7a6a55, 0x9a7f5f, 0x6b5d4f];
  
  for (let i = 0; i < detailCount; i++) {
    const idx = 2 + Math.floor(Math.random() * (segmentPoints.length - 4));
    const sp = segmentPoints[idx];
    
    const t = 0.3 + Math.random() * 0.5;
    const x = sp.inner.x + (sp.outer.x - sp.inner.x) * t;
    const z = sp.inner.z + (sp.outer.z - sp.inner.z) * t;
    const y = sp.inner.y + 0.01;
    
    // Small gravel mound
    const size = 0.5 + Math.random() * 1.0;
    const moundGeo = new THREE.ConeGeometry(size, size * 0.3, 6);
    const moundMat = new THREE.MeshLambertMaterial({ 
      color: gravelColors[Math.floor(Math.random() * gravelColors.length)]
    });
    
    const mound = new THREE.Mesh(moundGeo, moundMat);
    mound.position.set(x, y, -z);
    mound.rotation.y = Math.random() * Math.PI * 2;
    mound.receiveShadow = true;
    trackGroup.add(mound);
  }
}

export function _runoffPolygonFromSegmentPoints(segmentPoints, flipZ = false) {
  const polygon = [];
  const zSign = flipZ ? -1 : 1;

  for (const sp of segmentPoints) {
    polygon.push({ x: sp.inner.x, z: sp.inner.z * zSign });
  }
  for (let i = segmentPoints.length - 1; i >= 0; i--) {
    const sp = segmentPoints[i];
    polygon.push({ x: sp.outer.x, z: sp.outer.z * zSign });
  }

  return polygon;
}

export function _hasPolygonSelfIntersection(polygon) {
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    for (let j = i + 2; j < polygon.length; j++) {
      if (i === 0 && j === polygon.length - 1) continue;
      const c = polygon[j];
      const d = polygon[(j + 1) % polygon.length];
      if (this._segmentsIntersect2D(a, b, c, d)) return true;
    }
  }

  return false;
}

export function _pushUpwardTriangle(indices, aIndex, bIndex, cIndex, a, b, c) {
  const signedArea = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  if (signedArea >= 0) {
    indices.push(aIndex, bIndex, cIndex);
  } else {
    indices.push(aIndex, cIndex, bIndex);
  }
}

function runoffElevationDrop(gradeProfile, distanceMeters, totalWidthMeters) {
  if (!gradeProfile) return 0;

  const distance = Math.max(0, distanceMeters);
  const totalWidth = Math.max(0.001, totalWidthMeters || distance);
  const crossSlope = Math.max(0, gradeProfile.crossSlope || 0);
  const maxDrop = gradeProfile.maxDropMeters ?? Infinity;

  if (gradeProfile.mode === 'engineered_runoff') {
    const shelfWidth = Math.max(0, gradeProfile.wallShelfWidthMeters || 1.5);
    const outerCorridorWidth = Math.max(0, gradeProfile.outerCorridorWidthMeters || 6.0);
    const swaleDepth = Math.max(0, gradeProfile.swaleDepthMeters || 0.8);
    const corridorExponent = Math.max(1, gradeProfile.curveExponent || 2.2);

    const shelfStart = Math.max(0, totalWidth - shelfWidth);
    const corridorStart = Math.max(0, shelfStart - outerCorridorWidth);
    const shallowDrop = Math.min(corridorStart * crossSlope, maxDrop);
    const shelfDrop = Math.min(shallowDrop + swaleDepth, maxDrop);

    if (distance <= corridorStart) {
      return Math.min(distance * crossSlope, shallowDrop);
    }
    if (distance <= shelfStart) {
      const span = Math.max(0.001, shelfStart - corridorStart);
      const t = Math.max(0, Math.min(1, (distance - corridorStart) / span));
      const eased = Math.pow(t, corridorExponent);
      return shallowDrop + (shelfDrop - shallowDrop) * eased;
    }
    return shelfDrop;
  }

  const totalDrop = Math.min(totalWidth * crossSlope, maxDrop);
  const normalized = Math.max(0, Math.min(1, distance / totalWidth));
  const eased = Math.pow(normalized, gradeProfile.curveExponent ?? 1);
  return totalDrop * eased;
}

export function createRunoffSegment(points, normals, startIdx, endIdx, side, runoffType, maxWidth, materials, trackGroup, runoffAreas, splitDepth = 0, innerOffsetMeters = 0, overrideWidth = null, explicitSurface = false) {
  const n = points.length;
  const halfWidth = this.trackWidth / 2;
  // paintedApronUnderlap only applies to the track-adjacent strip (innermost band).
  // Tracks with an edge line band (which covers the track/apron seam itself) can
  // set runoffStyle.apronUnderlap to 0 so the apron doesn't paint onto the track.
  const configuredUnderlap = materials.runoffStyle?.apronUnderlap;
  const paintedApronUnderlap = (materials.forcePaintedApron && innerOffsetMeters === 0)
    ? (Number.isFinite(configuredUnderlap) ? configuredUnderlap : 0.35)
    : 0;
  const vertices = [];
  const indices = [];
  const uvs = [];
  
  const segmentPoints = [];
  let idx = startIdx;
  let count = 0;
  const maxCount = n;
  
  // Collect points for this segment
  while (count < maxCount) {
    const p = points[idx];
    const nm = normals[idx];
    const gradeProfile = materials.runoffPlanSide?.gradeProfiles?.[idx] || null;
    const totalPlannedWidth = materials.runoffPlanSide?.widths?.[idx] ?? maxWidth;
    const plannedWidth = overrideWidth ?? totalPlannedWidth;
    const bandOuterDistance = innerOffsetMeters + plannedWidth;
    const gradeDropAt = (distance) => runoffElevationDrop(gradeProfile, distance, totalPlannedWidth);
    
    // Inner edge — offset from track centre by halfWidth + innerOffsetMeters
    const innerDistance = halfWidth + innerOffsetMeters - paintedApronUnderlap;
    const innerX = p.x + nm.nx * innerDistance * side;
    const innerZ = p.z + nm.nz * innerDistance * side;
    const innerY = (p.y || 0) - gradeDropAt(innerOffsetMeters);

    // Outer edge — for banded runoff, the authored outer envelope only applies to the
    // outermost band. Inner bands should still use their own band widths, otherwise the
    // innermost painted strip expands across gravel/grass bands and visually fights them.
    const usesTotalOuterEdge = Math.abs(bandOuterDistance - totalPlannedWidth) <= 0.05;
    let outerOverride = usesTotalOuterEdge ? materials.runoffPlanSide?.outerPoints?.[idx] : null;
    // Reject a snapped outer point that sits far beyond the planned band width
    // from the track. At a tight hairpin the per-index nearest-point projection
    // of an authored wall can map a track index across the infield to a wall
    // vertex 100m+ away, flooding the runoff out to it. Beyond a sane margin we
    // fall back to the computed (bounded) width instead.
    if (outerOverride) {
      const od = Math.hypot(outerOverride.x - p.x, outerOverride.z - p.z);
      if (od > halfWidth + plannedWidth + 15) outerOverride = null;
    }
    const outerX = outerOverride?.x ?? (p.x + nm.nx * (halfWidth + innerOffsetMeters + plannedWidth) * side);
    const outerZ = outerOverride?.z ?? (p.z + nm.nz * (halfWidth + innerOffsetMeters + plannedWidth) * side);
    const outerY = outerOverride?.y ?? ((p.y || 0) - gradeDropAt(bandOuterDistance));
    
    segmentPoints.push({
      inner: { x: innerX, z: innerZ, y: innerY },
      outer: { x: outerX, z: outerZ, y: outerY },
      sourceIndex: idx
    });
    
    if (idx === ((endIdx - 1 + n) % n)) break;
    idx = (idx + 1) % n;
    count++;
    if (count > 0 && idx === startIdx) break;
  }
  
  if (segmentPoints.length < 2) return;

  const rawPolygon = this._runoffPolygonFromSegmentPoints(segmentPoints);
  if (this._hasPolygonSelfIntersection(rawPolygon)) {
    if (splitDepth < 5 && segmentPoints.length > 6) {
      const splitPoint = segmentPoints[Math.floor(segmentPoints.length / 2)];
      const splitIdx = splitPoint.sourceIndex;
      const firstEnd = (splitIdx + 1) % n;
      if (splitIdx !== startIdx && firstEnd !== endIdx) {
        this.createRunoffSegment(
          points, normals, startIdx, firstEnd, side, runoffType, maxWidth,
          materials, trackGroup, runoffAreas, splitDepth + 1, innerOffsetMeters, overrideWidth, explicitSurface
        );
        this.createRunoffSegment(
          points, normals, splitIdx, endIdx, side, runoffType, maxWidth,
          materials, trackGroup, runoffAreas, splitDepth + 1, innerOffsetMeters, overrideWidth, explicitSurface
        );
      }
    }
    return;
  }
  
  const visualSegmentPoints = densifyOpenPolyline(segmentPoints, 1.5, {
    interpolate: (a, b, t) => ({
      inner: {
        x: a.inner.x + (b.inner.x - a.inner.x) * t,
        z: a.inner.z + (b.inner.z - a.inner.z) * t,
        y: (a.inner.y || 0) + ((b.inner.y || 0) - (a.inner.y || 0)) * t,
      },
      outer: {
        x: a.outer.x + (b.outer.x - a.outer.x) * t,
        z: a.outer.z + (b.outer.z - a.outer.z) * t,
        y: (a.outer.y || 0) + ((b.outer.y || 0) - (a.outer.y || 0)) * t,
      },
      sourceIndex: a.sourceIndex,
    }),
  });

  // Drape the apron over authored terrain: runoff visuals keep their surface
  // type (gravel/asphalt/painted), but the OUTER edge follows the terrain
  // sampler (patches authoritative, heightmap rescues larger drifts) so the
  // apron ramps from the track up/down the real bank. The INNER edge keeps
  // its track-extruded height — an apron must stay seam-tight against the
  // ribbon it belongs to; draping both edges turns it into a shelf floating
  // beside the track. The deadband keeps already-consistent aprons
  // byte-identical. World z = -track z for the sampler.
  const _rwHalfWidth = this.trackWidth / 2;
  const distToCL = (x, z) => {
    let best = Infinity;
    for (const p of points) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
  // Authored roads own their corridor: any runoff vertex inside one is clamped
  // just beneath the road surface so the gravel cannot bridge over or z-fight
  // with it. Corridor y is the road's canonical terrain height (set in
  // track.js), the same height the road renders at.
  const roadYAt = (x, z) => {
    let best = null, bestD = Infinity;
    for (const c of this._authoredCorridors || []) {
      for (let i = 0; i < c.pts.length - 1; i++) {
        const a = c.pts[i], b = c.pts[i + 1];
        const abx = b.x - a.x, abz = b.z - a.z;
        const len2 = abx * abx + abz * abz;
        if (len2 < 1e-6) continue;
        let t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / len2));
        const dx = x - a.x - t * abx, dz = z - a.z - t * abz;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d < c.halfWidth + 0.5 && d < bestD) {
          bestD = d;
          best = (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t;
        }
      }
    }
    return best;
  };

  if (this._terrainConformSampler) {
    // Edge drape: track-attached aprons anchor their inner edge to the ribbon
    // and ramp outward; FREESTANDING strips drape both edges (else they bury
    // in risen ground and punch through surveyed walls).
    for (const sp of visualSegmentPoints) {
      const freestanding = distToCL(sp.inner.x, sp.inner.z) > _rwHalfWidth + 8;
      for (const v of freestanding ? [sp.inner, sp.outer] : [sp.outer]) {
        const ty = this._terrainConformSampler(v.x, -v.z, v.y || 0);
        if (Number.isFinite(ty) && Math.abs(ty - (v.y || 0)) > 0.15) v.y = ty;
      }
      for (const v of [sp.inner, sp.outer]) {
        const ry = roadYAt(v.x, v.z);
        if (ry != null) v.y = Math.min(v.y || 0, ry - 0.12);
      }
    }
  }

  const segmentDistances = [0];
  for (let i = 1; i < visualSegmentPoints.length; i++) {
    const prev = visualSegmentPoints[i - 1].inner;
    const current = visualSegmentPoints[i].inner;
    segmentDistances[i] = segmentDistances[i - 1] + Math.hypot(current.x - prev.x, current.z - prev.z);
  }

  // Wide runoff on rolling/rising terrain must conform across its width, not
  // ramp straight from the track to a distant raised wall (which floats the
  // surface above the real ground and buries authored roads under it). Add
  // intermediate cross-width columns sampled from the canonical terrain height
  // (the same one the road renders at, so they cannot z-fight). Narrow runoff
  // keeps the original 2-vertex strip byte-for-byte.
  let maxSegWidth = 0;
  for (const sp of visualSegmentPoints) {
    maxSegWidth = Math.max(maxSegWidth, Math.hypot(sp.outer.x - sp.inner.x, sp.outer.z - sp.inner.z));
  }
  const cols = (this._terrainSurfaceSampler && maxSegWidth > 12)
    ? Math.max(2, Math.ceil(maxSegWidth / 6) + 1)
    : 2;

  // Build geometry (stations × cols grid)
  const gp = [];
  for (let i = 0; i < visualSegmentPoints.length; i++) {
    const sp = visualSegmentPoints[i];
    const runoffWidth = Math.hypot(sp.outer.x - sp.inner.x, sp.outer.z - sp.inner.z);
    const uOuter = runoffWidth / ASPHALT_TEXTURE_SCALE.METERS_PER_REPEAT;
    const v = segmentDistances[i] / ASPHALT_TEXTURE_SCALE.METERS_PER_REPEAT;
    for (let j = 0; j < cols; j++) {
      const t = cols === 1 ? 0 : j / (cols - 1);
      const x = sp.inner.x + (sp.outer.x - sp.inner.x) * t;
      const z = sp.inner.z + (sp.outer.z - sp.inner.z) * t;
      let y;
      if (j === 0) {
        y = sp.inner.y;
      } else if (j === cols - 1) {
        y = sp.outer.y;
      } else {
        y = (sp.inner.y || 0) + ((sp.outer.y || 0) - (sp.inner.y || 0)) * t;
        const ty = this._terrainSurfaceSampler ? this._terrainSurfaceSampler(x, z) : null;
        if (Number.isFinite(ty)) y = ty;
        const ry = roadYAt(x, z);
        if (ry != null) y = Math.min(y, ry - 0.12);
      }
      vertices.push(x, z, y);
      uvs.push(t * uOuter, v);
      gp.push({ x, z, y });
    }
  }

  // Triangulate the grid (consistent winding, _pushUpwardTriangle keeps normals up)
  for (let i = 0; i < visualSegmentPoints.length - 1; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j, b = a + 1, c = (i + 1) * cols + j, d = c + 1;
      this._pushUpwardTriangle(indices, a, c, b, gp[a], gp[c], gp[b]);
      this._pushUpwardTriangle(indices, b, c, d, gp[b], gp[c], gp[d]);
    }
  }
  
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.rotateX(-Math.PI / 2);
  
  // Select material with some visual variety
  let material;
  switch (runoffType) {
    case 'asphalt':
      material = materials.plainAsphaltRunoffMat || materials.asphaltRunoffMat;
      break;
    case 'asphalt_runoff':
      if (materials.forcePaintedApron) {
        const accentEvery = materials.runoffStyle?.accentEvery || 7;
        const accentMinWidth = materials.runoffStyle?.accentMinWidth || 14;
        const accentSegment = (startIdx + (side === 1 ? 0 : 3)) % accentEvery === 0;
        material = materials.temporaryApron && materials.accentApronMat && maxWidth >= accentMinWidth && accentSegment
          ? materials.accentApronMat
          : materials.asphaltRunoffMat;
        break;
      }
      // Alternate between plain asphalt and painted areas for visual interest
      const useBlue = Math.random() > 0.85 && maxWidth > 15;
      const useRed = !useBlue && Math.random() > 0.9 && maxWidth > 20;
      if (useBlue) {
        material = materials.blueRunoffMat;
      } else if (useRed) {
        material = materials.redRunoffMat;
      } else {
        material = materials.asphaltRunoffMat;
      }
      break;
    case 'gravel':
      material = materials.gravelMat;
      break;
    case 'turf':
      material = materials.turfMat;
      break;
    default:
      material = materials.grassMat;
  }
  
  // Only create mesh in browser environment
  if (materials.asphaltRunoffMat) {
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    mesh.userData.renderSurface = {
      kind: materials.forcePaintedApron && !explicitSurface ? 'painted_apron' : runoffType,
      source: 'track/runoff.js:createRunoffSegment',
    };
    // Position by surface type: gravel lower, asphalt at track level, grass/turf in between
    if (runoffType === 'gravel') {
      mesh.position.y = SURFACE_LAYERS.WORLD_GROUND - 0.006;
    } else if (materials.forcePaintedApron) {
      mesh.position.y = SURFACE_LAYERS.TRACK_ASPHALT + 0.002;
    } else if (runoffType === 'asphalt_runoff' || runoffType === 'asphalt') {
      mesh.position.y = SURFACE_LAYERS.TRACK_ASPHALT; // Coplanar with track, polygonOffset handles layering
    } else {
      mesh.position.y = SURFACE_LAYERS.ASPHALT_RUNOFF;
    }
    mesh.renderOrder = materials.forcePaintedApron ? 2.1 : 1; // Painted apron sits visually above asphalt.
    trackGroup.add(mesh);
    
    // Add tire marks/skid marks on asphalt runoff for realism
    // Skip tire marks when forcePaintedApron is enabled to maintain uniform appearance
    if (runoffType === 'asphalt_runoff' && visualSegmentPoints.length > 3 && Math.random() > 0.3 && !materials.forcePaintedApron) {
      this.addTireMarks(visualSegmentPoints, side, trackGroup);
    }
  }
  
  // Add gravel trap details (small mounds/variation)
  if (runoffType === 'gravel' && visualSegmentPoints.length > 2) {
    this.addGravelDetails(visualSegmentPoints, side, trackGroup);
  }
  
  // Store runoff area for surface detection
  const polygon = this._runoffPolygonFromSegmentPoints(visualSegmentPoints, true);
  const polygons = [];
  for (let i = 0; i < visualSegmentPoints.length - 1; i++) {
    polygons.push(this._runoffPolygonFromSegmentPoints(visualSegmentPoints.slice(i, i + 2), true));
  }
  
  const normalizedSurface = materials.forcePaintedApron && !explicitSurface ? 'painted_apron' :
                            (runoffType === 'asphalt_runoff' || runoffType === 'asphalt' ? 'asphalt_runoff' : runoffType);
  const normalizedGrip = materials.forcePaintedApron && !explicitSurface ? 0.80 :
                         (runoffType === 'asphalt_runoff' ? 0.95 :
                          runoffType === 'gravel' || runoffType === 'deep_gravel' ? 0.15 :
                          runoffType === 'turf' ? 0.45 : 0.25);
  
  runoffAreas.push({
    polygon: polygon,
    polygons,
    surface: normalizedSurface,
    grip: normalizedGrip
  });
}

// Triangulate a polygon ring and subdivide (longest-edge bisection) until every
// edge is <= maxEdge, so the surface has enough interior vertices to follow the
// terrain when each is draped to the local elevation. Surveyed polygons can be
// just a few corners over hundreds of metres — without this they stretch a flat
// sheet over dips/climbs and float above the track. Returns { verts:[[x,z]],
// faces:[[a,b,c]] } in world XZ.
function tessellateRing(ring, maxEdge) {
  const verts = ring.map(p => [p.x, p.z]);
  const contour = ring.map(p => new THREE.Vector2(p.x, p.z));
  let queue = THREE.ShapeUtils.triangulateShape(contour, []).map(t => [t[0], t[1], t[2]]);
  const faces = [];
  const midCache = new Map();
  const midpoint = (a, b) => {
    const key = a < b ? a + '_' + b : b + '_' + a;
    let idx = midCache.get(key);
    if (idx === undefined) {
      idx = verts.length;
      verts.push([(verts[a][0] + verts[b][0]) / 2, (verts[a][1] + verts[b][1]) / 2]);
      midCache.set(key, idx);
    }
    return idx;
  };
  const len2 = (a, b) => (verts[a][0] - verts[b][0]) ** 2 + (verts[a][1] - verts[b][1]) ** 2;
  const max2 = maxEdge * maxEdge;
  let guard = 0;
  while (queue.length && guard++ < 500000) {
    const next = [];
    for (const [a, b, c] of queue) {
      const eab = len2(a, b), ebc = len2(b, c), eca = len2(c, a);
      const mx = Math.max(eab, ebc, eca);
      if (mx <= max2) { faces.push([a, b, c]); continue; }
      if (eab === mx) { const m = midpoint(a, b); next.push([a, m, c], [m, b, c]); }
      else if (ebc === mx) { const m = midpoint(b, c); next.push([a, b, m], [a, m, c]); }
      else { const m = midpoint(c, a); next.push([a, b, m], [m, b, c]); }
    }
    queue = next;
  }
  for (const f of queue) faces.push(f);
  return { verts, faces };
}

// Render surveyed runoff polygons (circuits/<id>.survey.json: gravel / grass /
// colored asphalt) as tessellated surfaces, draping every vertex (boundary +
// subdivided interior) to the local elevation via elevAt(worldX, worldZ). Points
// are WORLD-space ({x, z:-trackZ}); built directly in (x, y, z), no z-flip.
export function generateSurveyedSurfaces(surfaces, trackGroup, elevAt) {
  if (!surfaces || typeof document === 'undefined') return;
  const loader = new THREE.TextureLoader();

  const gravelDiff = loader.load('textures/08_gravel/diff.jpg');
  const gravelNrm = loader.load('textures/08_gravel/normal.jpg');
  [gravelDiff, gravelNrm].forEach(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; });
  gravelDiff.colorSpace = THREE.SRGBColorSpace;
  const gravelMat = new THREE.MeshStandardMaterial({
    map: gravelDiff, normalMap: gravelNrm, color: 0x888880,
    roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });

  const grassDiff = loader.load('textures/09_grass_field/diff.jpg');
  const grassNrm = loader.load('textures/09_grass_field/normal.png');
  const grassRough = loader.load('textures/09_grass_field/roughness.jpg');
  [grassDiff, grassNrm, grassRough].forEach(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; });
  grassDiff.colorSpace = THREE.SRGBColorSpace;
  const grassMat = new THREE.MeshStandardMaterial({
    map: grassDiff, normalMap: grassNrm, roughnessMap: grassRough,
    roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  });

  // Non-directional tear + expansion-joint detail multiplied over the apron color
  // (the track's wear texture has wheel-track bands that look wrong tiled on a
  // painted apron). Base white so the colour shows; dark mottle = tear; periodic
  // transverse + longitudinal dark lines = paving/expansion segments.
  const apronDetail = (() => {
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 512;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 512, 512);
    let seed = 0x9e3779b9; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };
    for (let i = 0; i < 150; i++) {
      const r = 14 + rnd() * 60;
      ctx.globalAlpha = 0.03 + rnd() * 0.07;
      ctx.fillStyle = rnd() > 0.45 ? '#000000' : '#7a7a7a';
      ctx.beginPath(); ctx.ellipse(rnd() * 512, rnd() * 512, r, r * (0.4 + rnd() * 0.7), rnd() * Math.PI, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 0.3; ctx.strokeStyle = '#161616'; ctx.lineWidth = 2.5;
    for (let p = 0; p < 512; p += 128) {
      ctx.beginPath(); ctx.moveTo(0, p + (rnd() - 0.5) * 4); ctx.lineTo(512, p + (rnd() - 0.5) * 4); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p + (rnd() - 0.5) * 4, 0); ctx.lineTo(p + (rnd() - 0.5) * 4, 512); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const tex = new THREE.CanvasTexture(cv);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();

  const COLOR_HEX = { austrian_red: '#b41e2e', white: '#cfcfcf', navy_blue: '#2c46a0', teal: '#1f8a8a', asphalt: '#6a6e6c' };
  const coloredCache = {};
  const coloredMat = (color) => {
    if (coloredCache[color]) return coloredCache[color];
    const m = createAsphaltMaterial({
      color: new THREE.Color(COLOR_HEX[color] || '#8a8a8a'),
      useAlbedoMap: false, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    // Painted aprons (teal/red/white/navy) get the tear + expansion-joint detail.
    // Plain paved runoff ('asphalt') stays clean like the main track — just the
    // asphalt normal/AO — since the mottle reads as cratered concrete over a big
    // grey run-off area.
    if (color !== 'asphalt') m.map = apronDetail;
    m.side = THREE.DoubleSide;
    return (coloredCache[color] = m);
  };

  const buildMesh = (pts, material, tile, maxEdge, yOffset = 0) => {
    let ring = pts;
    const a = ring[0], b = ring[ring.length - 1];
    if (Math.hypot(a.x - b.x, a.z - b.z) < 0.01) ring = ring.slice(0, -1);
    if (ring.length < 3) return null;
    const { verts, faces } = tessellateRing(ring, maxEdge);
    if (!faces.length) return null;
    const positions = [], uvs = [], indices = [];
    for (const v of verts) {
      const y = (elevAt ? elevAt(v[0], v[1]) : 0) + yOffset;
      positions.push(v[0], y, v[1]);
      uvs.push(v[0] / tile, v[1] / tile);
    }
    for (const f of faces) indices.push(f[0], f[1], f[2]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, material);
    mesh.receiveShadow = true;
    mesh.renderOrder = 1;
    mesh.userData.subsystem = 'runoff';
    mesh.userData.surfaceYOffset = yOffset; // re-draped via getElevationAt once the Track exists
    return mesh;
  };

  // Distinct heights from the SURFACE_LAYERS stack so coplanar polygons don't
  // z-fight — gravel lowest, grass, then painted aprons, all below TRACK_ASPHALT
  // (0.015) so the track edge always wins.
  const group = new THREE.Group();
  group.name = 'SURVEYED_RUNOFF';
  for (const s of surfaces.gravel || []) { const m = buildMesh(s.points, gravelMat, 2.6, 14, 0.005); if (m) group.add(m); }
  for (const s of surfaces.grass || []) { const m = buildMesh(s.points, grassMat, 3.0, 14, 0.007); if (m) group.add(m); }
  for (const s of surfaces.coloredAsphalt || []) { const m = buildMesh(s.points, coloredMat(s.color), 8.0, 10, 0.010); if (m) group.add(m); }
  trackGroup.add(group);
}

export function _getBarrierRepairZone(side, index) {
  if (!this._barrierRepairZones) return null;

  for (const zone of this._barrierRepairZones) {
    if (zone.side !== side) continue;
    if (zone.startIdx <= zone.endIdx) {
      if (index >= zone.startIdx && index <= zone.endIdx) return zone;
    } else if (index >= zone.startIdx || index <= zone.endIdx) {
      return zone;
    }
  }

  return null;
}

export function _getBarrierBasePoint(points, normals, edgePoints, index, side, halfWidth) {
  const p = points[index];
  const nm = normals[index];
  if (edgePoints) {
    return {
      x: edgePoints[index].x,
      z: -edgePoints[index].z,
      y: edgePoints[index].y || p.y || 0
    };
  }

  return {
    x: p.x + nm.nx * halfWidth * side,
    z: -(p.z + nm.nz * halfWidth * side),
    y: p.y || 0
  };
}

export function _getBarrierWorldNormal(normals, index, side) {
  const nm = normals[index];
  return {
    nx: nm.nx * side,
    nz: -nm.nz * side
  };
}

export function _makeBarrierPoint(points, normals, edgePoints, index, side, halfWidth, runoffDist, type, collidable = true) {
  const base = this._getBarrierBasePoint(points, normals, edgePoints, index, side, halfWidth);
  const normal = this._getBarrierWorldNormal(normals, index, side);
  return {
    x: base.x + normal.nx * runoffDist,
    z: base.z + normal.nz * runoffDist,
    y: base.y,
    type,
    collidable,
    sourceIndex: index,
    runoffDist
  };
}

export function _segmentsIntersect2D(a, b, c, d) {
  const orient = (p, q, r) => (q.x - p.x) * (r.z - p.z) - (q.z - p.z) * (r.x - p.x);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

export function _mergeBarrierRepairRanges(ranges, count) {
  if (ranges.length === 0) return [];

  const sorted = ranges
    .map(range => ({
      start: Math.max(0, Math.min(count - 1, range.start)),
      end: Math.max(0, Math.min(count - 1, range.end))
    }))
    .sort((a, b) => a.start - b.start);

  const merged = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = sorted[i];
    if (cur.start <= prev.end + 1) {
      prev.end = Math.max(prev.end, cur.end);
    } else {
      merged.push(cur);
    }
  }

  return merged;
}

export function _findBarrierRepairRanges(barrierPositions, pointCount) {
  const ranges = [];
  const n = barrierPositions.length;
  const expand = 12;

  for (let i = 0; i < n; i++) {
    const a = barrierPositions[i];
    const b = barrierPositions[(i + 1) % n];
    for (let j = i + 3; j < n; j++) {
      if (i === 0 && j >= n - 3) continue;
      const c = barrierPositions[j];
      const d = barrierPositions[(j + 1) % n];
      if (!this._segmentsIntersect2D(a, b, c, d)) continue;

      const start = Math.min(a.sourceIndex, c.sourceIndex) - expand;
      const end = Math.max(b.sourceIndex, d.sourceIndex) + expand;
      ranges.push({ start, end });
    }
  }

  for (let i = 0; i < n; i++) {
    const prev = barrierPositions[(i - 1 + n) % n];
    const curr = barrierPositions[i];
    const next = barrierPositions[(i + 1) % n];
    const ax = curr.x - prev.x;
    const az = curr.z - prev.z;
    const bx = next.x - curr.x;
    const bz = next.z - curr.z;
    const al = Math.hypot(ax, az);
    const bl = Math.hypot(bx, bz);
    if (al < 0.01 || bl < 0.01) continue;

    const dot = (ax * bx + az * bz) / (al * bl);
    if (dot < -0.65) {
      ranges.push({
        start: curr.sourceIndex - expand,
        end: curr.sourceIndex + expand
      });
    }
  }

  return this._mergeBarrierRepairRanges(ranges, pointCount).filter(range => {
    const rangeLength = range.end - range.start + 1;
    if (rangeLength > 80) return false;
    const touchesStartSeam = range.start === 0 && range.end <= 35;
    const touchesEndSeam = range.end === pointCount - 1 && range.start >= pointCount - 36;
    return !touchesStartSeam && !touchesEndSeam;
  });
}

export function _hasBarrierIntersections(barrierPositions, ranges) {
  const n = barrierPositions.length;
  const inRange = (idx) => ranges.some(range => idx >= range.start && idx <= range.end);

  for (let i = 0; i < n; i++) {
    const a = barrierPositions[i];
    const b = barrierPositions[(i + 1) % n];
    if (!inRange(a.sourceIndex) && !inRange(b.sourceIndex)) continue;

    for (let j = i + 3; j < n; j++) {
      if (i === 0 && j >= n - 3) continue;
      const c = barrierPositions[j];
      const d = barrierPositions[(j + 1) % n];
      if (this._segmentsIntersect2D(a, b, c, d)) return true;
    }
  }

  return false;
}

export function _enforceBarrierClearance(position, points, normals, edgePoints, index, side, halfWidth, minRunoff, maxRunoff = 45) {
  const base = this._getBarrierBasePoint(points, normals, edgePoints, index, side, halfWidth);
  const normal = this._getBarrierWorldNormal(normals, index, side);
  const dx = position.x - base.x;
  const dz = position.z - base.z;
  const clearance = dx * normal.nx + dz * normal.nz;

  if (clearance >= minRunoff && clearance <= maxRunoff) {
    position.runoffDist = clearance;
    return;
  }

  const clamped = Math.max(minRunoff, Math.min(maxRunoff, clearance));
  position.x = base.x + normal.nx * clamped;
  position.z = base.z + normal.nz * clamped;
  position.runoffDist = clamped;
}

export function _smoothBarrierRanges(positions, points, normals, edgePoints, ranges, side, halfWidth, minRunoffByIndex, passes = 8, fixedPositions = null) {
  const inRange = new Set();
  for (const range of ranges) {
    for (let i = range.start; i <= range.end; i++) inRange.add(i);
  }

  for (let pass = 0; pass < passes; pass++) {
    const copy = positions.map(p => ({ ...p }));
    for (const index of inRange) {
      if (fixedPositions?.[index]) {
        positions[index] = { ...fixedPositions[index] };
        continue;
      }
      if (index <= 0 || index >= positions.length - 1) continue;
      const prev = copy[index - 1];
      const curr = copy[index];
      const next = copy[index + 1];
      positions[index].x = curr.x * 0.5 + prev.x * 0.25 + next.x * 0.25;
      positions[index].z = curr.z * 0.5 + prev.z * 0.25 + next.z * 0.25;
      positions[index].y = curr.y * 0.5 + (prev.y || 0) * 0.25 + (next.y || 0) * 0.25;
      this._enforceBarrierClearance(
        positions[index],
        points,
        normals,
        edgePoints,
        index,
        side,
        halfWidth,
        minRunoffByIndex[index]
      );
    }
  }
}

export function _shortcutBarrierRanges(positions, points, normals, edgePoints, ranges, side, halfWidth, minRunoffByIndex, enforceClearance = true, fixedPositions = null) {
  for (const range of ranges) {
    const start = Math.max(1, range.start);
    const end = Math.min(positions.length - 2, range.end);
    if (end <= start) continue;

    const span = end - start + 2;
    const startRunoff = Math.max(4, Math.min(45, positions[start - 1].runoffDist ?? minRunoffByIndex[start]));
    const endRunoff = Math.max(4, Math.min(45, positions[end + 1].runoffDist ?? minRunoffByIndex[end]));

    for (let i = start; i <= end; i++) {
      if (fixedPositions?.[i]) {
        positions[i] = { ...fixedPositions[i] };
        continue;
      }
      const t = (i - start + 1) / span;
      const eased = t * t * (3 - 2 * t);
      const centerWeight = Math.sin(Math.PI * t);
      const baseRunoff = startRunoff + (endRunoff - startRunoff) * eased;
      const targetRunoff = enforceClearance
        ? Math.max(minRunoffByIndex[i], Math.min(45, baseRunoff + centerWeight * 4))
        : Math.max(2, Math.min(5, baseRunoff));
      const rebuilt = this._makeBarrierPoint(
        points,
        normals,
        edgePoints,
        i,
        side,
        halfWidth,
        targetRunoff,
        positions[i].type,
        positions[i].collidable !== false
      );
      positions[i].x = rebuilt.x;
      positions[i].z = rebuilt.z;
      positions[i].y = rebuilt.y;
      positions[i].runoffDist = rebuilt.runoffDist;
      if (enforceClearance) {
        this._enforceBarrierClearance(
          positions[i],
          points,
          normals,
          edgePoints,
          i,
          side,
          halfWidth,
          minRunoffByIndex[i]
        );
      } else {
        this._enforceBarrierClearance(
          positions[i],
          points,
          normals,
          edgePoints,
          i,
          side,
          halfWidth,
          Math.max(2, Math.min(minRunoffByIndex[i], 5)),
          10
        );
      }
    }
  }
}

export function _repairBarrierPath(barrierPositions, points, normals, runoffDist, barrierType, side, edgePoints, halfWidth, fixedPositions = null) {
  const ranges = this._findBarrierRepairRanges(barrierPositions, points.length);
  if (ranges.length === 0) {
    return { positions: barrierPositions, repairZones: [] };
  }
  let allRanges = [...ranges];

  const minRunoffByIndex = Array.from(runoffDist);
  for (const range of ranges) {
    for (let i = range.start; i <= range.end; i++) {
      const span = Math.max(1, range.end - range.start);
      const t = (i - range.start) / span;
      const centerWeight = Math.sin(Math.PI * t);
      minRunoffByIndex[i] = Math.max(
        minRunoffByIndex[i],
        Math.max(10, Math.min(runoffDist[i] + 4 + centerWeight * 4, 30))
      );
    }
  }

  let repaired = barrierPositions.map((pos, index) => fixedPositions?.[index]
    ? { ...fixedPositions[index] }
    : this._makeBarrierPoint(
      points,
      normals,
      edgePoints,
      index,
      side,
      halfWidth,
      minRunoffByIndex[index],
      barrierType[index],
      pos.collidable !== false
    )
  );

  this._smoothBarrierRanges(repaired, points, normals, edgePoints, ranges, side, halfWidth, minRunoffByIndex, 10, fixedPositions);
  if (this._hasBarrierIntersections(repaired, ranges)) {
    this._shortcutBarrierRanges(repaired, points, normals, edgePoints, ranges, side, halfWidth, minRunoffByIndex, true, fixedPositions);
    this._smoothBarrierRanges(repaired, points, normals, edgePoints, ranges, side, halfWidth, minRunoffByIndex, 4, fixedPositions);
  }
  if (this._hasBarrierIntersections(repaired, ranges)) {
    const fallbackRunoffByIndex = [...minRunoffByIndex];
    for (const range of ranges) {
      for (let i = range.start; i <= range.end; i++) {
        fallbackRunoffByIndex[i] = Math.max(8, Math.min(runoffDist[i], 18));
      }
    }
    this._shortcutBarrierRanges(repaired, points, normals, edgePoints, ranges, side, halfWidth, fallbackRunoffByIndex, false, fixedPositions);
  }

  for (let attempt = 0; attempt < 4; attempt++) {
    const remaining = this._findBarrierRepairRanges(repaired, points.length);
    if (remaining.length === 0) break;

    allRanges = this._mergeBarrierRepairRanges([...allRanges, ...remaining], points.length);
    const fallbackRunoffByIndex = Array.from(runoffDist, dist => Math.max(8, Math.min(dist, 18)));
    this._shortcutBarrierRanges(repaired, points, normals, edgePoints, remaining, side, halfWidth, fallbackRunoffByIndex, false, fixedPositions);
  }

  const repairZones = allRanges.map(range => {
    let runoffWidth = 0;
    for (let i = range.start; i <= range.end; i++) {
      runoffWidth = Math.max(runoffWidth, repaired[i].runoffDist || minRunoffByIndex[i]);
    }
    return {
      side,
      startIdx: range.start,
      endIdx: range.end,
      runoffWidth: Math.max(8, Math.min(45, runoffWidth - 0.5))
    };
  });

  return { positions: repaired, repairZones };
}
