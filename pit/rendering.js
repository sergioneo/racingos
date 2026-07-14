import * as THREE from 'three';
import { ASPHALT_MATERIAL, ASPHALT_TEXTURE_SCALE, createAsphaltMaterial, createAsphaltWearTexture } from '../track/asphalt-material.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SafeBarrier } from '../tecpro-barrier.js';

function createPitPaintMaterial(color) {
  return new THREE.MeshBasicMaterial({
    color,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -8,
    polygonOffsetUnits: -8,
    depthWrite: false,
  });
}

function preparePitPaintMesh(mesh) {
  mesh.renderOrder = 8;
  mesh.frustumCulled = false;
  return mesh;
}

export function _isTrackGapPairContinuous(previousInner, previousOuter, inner, outer) {
    if (!previousInner || !previousOuter) return true;
    const innerStep = Math.hypot(inner.x - previousInner.x, inner.z - previousInner.z);
    const outerStep = Math.hypot(outer.x - previousOuter.x, outer.z - previousOuter.z);
    return innerStep <= Math.max(12, outerStep * 2.5);
  }

export function createMeshes(scene) {
    this._createTrackGapSurface(
      scene,
      this.pitServiceApronColor,
      this.pitServiceApronStartDistance,
      this.pitServiceApronEndDistance,
      this.pitServiceApronMaxGap
    );
    this._createTrackGapSurface(
      scene,
      this.pitExitApronColor,
      this.pitExitApronStartDistance,
      this.pitExitApronEndDistance,
      this.pitExitApronMaxGap
    );
    this._createPitMergeSurfaces(scene);
    this._createPitSurface(scene);
    this._createWorkingLaneSurface(scene);
    this._createPitRubberMarks(scene);
    this._createPitWall(scene);
    this._createOuterPitBarriers(scene);
    this._createPitEntryExitLines(scene);
    this._createFastLaneSeparationLine(scene);
    this._createPitBoxMarkings(scene);
    this._createSpeedLimitLines(scene);
  }

export function _createAsphaltMaterial(color, polygonOffsetFactor, polygonOffsetUnits, options = {}) {
    const style = this.asphaltStyle || {};
    const material = createAsphaltMaterial({
      color: options.useSurfaceStyle === false ? color : (style.color || color),
      roughness: style.roughness,
      metalness: style.metalness,
      normalScale: style.normalScale,
      envMapIntensity: style.envMapIntensity,
      useAlbedoMap: options.useAlbedoMap ?? (style.useAlbedoMap ?? false),
      polygonOffsetFactor,
      polygonOffsetUnits,
    });
    const repeatX = options.repeatX ?? style.acrossRepeat ?? ASPHALT_TEXTURE_SCALE.ACROSS_REPEAT;
    const repeatY = options.repeatY ?? (20 / (style.metersPerRepeat || ASPHALT_TEXTURE_SCALE.METERS_PER_REPEAT));
    if (material.map) material.map.repeat.set(repeatX, repeatY);
    material.normalMap.repeat.set(repeatX, repeatY);
    material.aoMap.repeat.set(repeatX, repeatY);
    const asphaltWearMap = createAsphaltWearTexture(style.wearIntensity ?? 0.2);
    if (asphaltWearMap) {
      asphaltWearMap.repeat.set(repeatX, repeatY);
      material.map = asphaltWearMap;
      material.needsUpdate = true;
    }
    material.depthWrite = options.depthWrite !== undefined ? options.depthWrite : true;
    return material;
  }

export function _createPitMergeSurfaces(scene) {
    const mergeLength = 36;
    const entryEnd = Math.min(
      this.entryEndDistance ?? 0,
      this.wallStartDistance ?? this.totalLength
    );
    if (entryEnd > 1) {
      this._createTrackGapSurface(scene, 'asphalt', 0, Math.min(entryEnd, mergeLength), this.pitServiceApronMaxGap, {
        kind: 'pit_entry_asphalt_merge',
        renderOrder: 5.5,
        polygonOffsetFactor: -7,
        polygonOffsetUnits: -7,
        depthWrite: false,
      });
    }

    const exitStart = this.exitStartDistance ?? this.wallEndDistance ?? this.totalLength;
    if (this.totalLength - exitStart > 1) {
      this._createTrackGapSurface(scene, 'asphalt', Math.max(exitStart, this.totalLength - mergeLength), this.totalLength, this.pitExitApronMaxGap, {
        kind: 'pit_exit_asphalt_merge',
        renderOrder: 5.5,
        polygonOffsetFactor: -7,
        polygonOffsetUnits: -7,
        depthWrite: false,
      });
    }
  }

export function _createTrackGapSurface(scene, color, startDistance, endDistance, maxGap, options = {}) {
    if (!color || !this.innerEdge || !this.trackPoints || this.trackPoints.length < 2) return;

    const vertices = [];
    const indices = [];
    const uvs = [];
    const surfacePairs = [];
    const startIdx = this._getIndexAtDistance(startDistance);
    const endIdx = this._getIndexAtDistance(endDistance);
    let previousPairIdx = null;
    let previousInner = null;
    let previousOuter = null;
    const isPitExitApron = color === this.pitExitApronColor;

    const flushPolygon = pairs => {
      if (!isPitExitApron || pairs.length < 2) return;
      const polygon = [];
      for (const pair of pairs) polygon.push({ x: pair.inner.x, z: pair.inner.z });
      for (let i = pairs.length - 1; i >= 0; i--) {
        polygon.push({ x: pairs[i].outer.x, z: pairs[i].outer.z });
      }

      this.surfaceAreas.push({
        polygon,
        surface: color === 'asphalt' ? 'asphalt' : 'painted_apron',
        grip: color === 'asphalt' ? 1.0 : 0.80,
      });
    };

    const flushSurfacePairs = () => {
      flushPolygon(surfacePairs);
      surfacePairs.length = 0;
    };

    for (let i = startIdx; i <= endIdx && i < this.innerEdge.length; i++) {
      const pitEdge = this.innerEdge[i];
      const progress = endDistance > startDistance
        ? (this.cumulativeDistances[i] - startDistance) / (endDistance - startDistance)
        : 0;
      const trackEdge = this._getNearestMainTrackEdge(pitEdge, progress);
      if (!trackEdge) continue;

      const dx = pitEdge.x - trackEdge.x;
      const dz = pitEdge.z - trackEdge.z;
      const gap = Math.sqrt(dx * dx + dz * dz);
      if (gap < 0.75 || gap > maxGap) {
        flushSurfacePairs();
        previousPairIdx = null;
        previousInner = null;
        previousOuter = null;
        continue;
      }
      const inset = Math.min(0.15, gap * 0.2);
      const ux = gap > 0.0001 ? dx / gap : 0;
      const uz = gap > 0.0001 ? dz / gap : 0;

      const inner = {
        x: trackEdge.x + ux * inset,
        z: trackEdge.z + uz * inset,
        y: trackEdge.y || 0,
      };
      const outer = {
        x: pitEdge.x - ux * inset,
        z: pitEdge.z - uz * inset,
        y: pitEdge.y || 0,
      };
      if (!this._isTrackGapPairContinuous(previousInner, previousOuter, inner, outer)) {
        flushSurfacePairs();
        previousPairIdx = null;
      }

      const y = Math.max(inner.y || 0, outer.y || 0) + 0.035;
      const pairIdx = vertices.length / 3;
      vertices.push(inner.x, y, inner.z);
      vertices.push(outer.x, y, outer.z);
      uvs.push(0, this.cumulativeDistances[i] / 20);
      uvs.push(1, this.cumulativeDistances[i] / 20);

      if (previousPairIdx !== null) {
        indices.push(previousPairIdx, previousPairIdx + 1, pairIdx);
        indices.push(previousPairIdx + 1, pairIdx + 1, pairIdx);
      }
      previousPairIdx = pairIdx;
      previousInner = inner;
      previousOuter = outer;
      surfacePairs.push({ inner, outer });

    }

    flushSurfacePairs();

    if (vertices.length < 12 || indices.length < 6) return;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    const isAsphalt = color === 'asphalt';
    const material = this._createAsphaltMaterial(
      isAsphalt ? ASPHALT_MATERIAL.COLOR : new THREE.Color(color),
      options.polygonOffsetFactor ?? (isAsphalt ? -3 : -6),
      options.polygonOffsetUnits ?? (isAsphalt ? -3 : -6),
      { useAlbedoMap: isAsphalt, depthWrite: options.depthWrite ?? isAsphalt, useSurfaceStyle: isAsphalt }
    );

    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = options.receiveShadow ?? true;
    mesh.renderOrder = options.renderOrder ?? (isAsphalt ? 2 : 2.1);
    mesh.frustumCulled = false;
    mesh.userData.renderSurface = {
      kind: options.kind || (isAsphalt ? 'pit_exit_asphalt_connector' : (color === this.pitExitApronColor ? 'pit_exit_apron' : 'pit_service_apron')),
      source: 'pit/rendering.js:_createTrackGapSurface',
    };
    scene.add(mesh);
  }

export function _getNearestMainTrackEdge(point, progress = 0) {
    // Edges mode: pair against the surveyed track edge polyline. Projection
    // onto one continuous authored line moves continuously with the station,
    // unlike nearest-vertex pairing against generated edges, so the apron
    // strip cannot tear or cross-pair.
    if (this.trackEdgeRefPoints && this.trackEdgeRefPoints.length >= 2) {
      let bestPt = null;
      let bestD = Infinity;
      const edge = this.trackEdgeRefPoints;
      for (let i = 0; i < edge.length - 1; i++) {
        const a = edge[i];
        const b = edge[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 1e-9) continue;
        const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lenSq));
        const x = a.x + dx * t;
        const z = a.z + dz * t;
        const d = Math.hypot(point.x - x, point.z - z);
        if (d < bestD) {
          bestD = d;
          bestPt = { x, z, y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t, pairingDistance: d };
        }
      }
      if (bestPt) return bestPt;
    }

    let best = null;
    let bestDist = Infinity;
    const trackWindow = this.trackConnectionIndices?.length > 1 ? this.trackConnectionIndices : null;
    const expectedPos = trackWindow ? Math.round(Math.max(0, Math.min(1, progress)) * (trackWindow.length - 1)) : 0;
    const searchRadius = trackWindow ? Math.max(6, Math.ceil(trackWindow.length * 0.12)) : 0;

    const considerSegment = (trackIdx) => {
      const i = trackIdx % this.trackPoints.length;
      const nextIdx = (i + 1) % this.trackPoints.length;
      const a = {
        x: this.trackPoints[i].x,
        z: -this.trackPoints[i].z,
        y: this.trackPoints[i].y || 0,
      };
      const b = {
        x: this.trackPoints[nextIdx].x,
        z: -this.trackPoints[nextIdx].z,
        y: this.trackPoints[nextIdx].y || 0,
      };
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 0.0001) return;

      const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lenSq));
      const center = {
        x: a.x + dx * t,
        z: a.z + dz * t,
        y: a.y + (b.y - a.y) * t,
      };
      const offX = point.x - center.x;
      const offZ = point.z - center.z;
      const distSq = offX * offX + offZ * offZ;
      if (distSq >= bestDist) return;

      const len = Math.sqrt(lenSq) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const sign = (offX * nx + offZ * nz) >= 0 ? 1 : -1;
      bestDist = distSq;
      best = {
        x: center.x + nx * this.trackHalfWidth * sign,
        z: center.z + nz * this.trackHalfWidth * sign,
        y: center.y,
        pairingDistance: Math.sqrt(distSq),
      };
    };

    if (trackWindow) {
      for (let offset = -searchRadius; offset <= searchRadius; offset++) {
        const pos = Math.max(0, Math.min(trackWindow.length - 1, expectedPos + offset));
        considerSegment(trackWindow[pos]);
      }
    } else {
      for (let i = 0; i < this.trackPoints.length - 1; i++) considerSegment(i);
    }

    return best;
  }

export function _createPitSurface(scene) {
    const vertices = [];
    const indices = [];
    const uvs = [];

    for (let i = 0; i < this.centerline.length; i++) {
      const shoulder = this._getSurfaceShoulderAtDistance(this.cumulativeDistances[i]);
      const l = this._expandFromCenter(this.leftPoints[i], this.centerline[i], shoulder);
      const r = this._expandFromCenter(this.rightPoints[i], this.centerline[i], shoulder);
      const u = this.cumulativeDistances[i] / 20;

      vertices.push(l.x, (l.y || 0) + 0.05, l.z);
      vertices.push(r.x, (r.y || 0) + 0.05, r.z);
      uvs.push(0, u);
      uvs.push(1, u);

      if (i > 0) {
        const base = (i - 1) * 2;
        indices.push(base, base + 1, base + 2);
        indices.push(base + 1, base + 3, base + 2);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    const material = this._createAsphaltMaterial(ASPHALT_MATERIAL.COLOR, -6, -6);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.renderOrder = 6;
    mesh.frustumCulled = false;
    mesh.userData.renderSurface = {
      kind: 'pit_surface_asphalt',
      source: 'pit/rendering.js:_createPitSurface',
    };
    scene.add(mesh);
    console.log('Pit surface mesh:', vertices.length / 3, 'vertices,', indices.length / 3, 'triangles');
    console.log('Pit surface bounds:', {
      xRange: [Math.min(...vertices.filter((_, i) => i % 3 === 0)), Math.max(...vertices.filter((_, i) => i % 3 === 0))],
      yRange: [Math.min(...vertices.filter((_, i) => i % 3 === 1)), Math.max(...vertices.filter((_, i) => i % 3 === 1))],
      zRange: [Math.min(...vertices.filter((_, i) => i % 3 === 2)), Math.max(...vertices.filter((_, i) => i % 3 === 2))],
    });
  }

export function _getSurfaceShoulderAtDistance(dist) {
    if (this.entrySurfaceShoulder > 0 && dist < this.wallStartDistance) {
      const t = Math.max(0, Math.min(1, dist / Math.max(1, this.wallStartDistance)));
      const eased = t * t * (3 - 2 * t);
      return this.entrySurfaceShoulder * (1 - eased);
    }

    if (this.exitSurfaceShoulder > 0 && dist > this.wallEndDistance) {
      const t = Math.max(0, Math.min(1, (dist - this.wallEndDistance) / Math.max(1, this.totalLength - this.wallEndDistance)));
      const eased = t * t * (3 - 2 * t);
      return this.exitSurfaceShoulder * eased;
    }

    return 0;
  }

export function _expandFromCenter(edge, center, amount) {
    if (!amount) return edge;
    const dx = edge.x - center.x;
    const dz = edge.z - center.z;
    const len = Math.sqrt(dx * dx + dz * dz) || 1;
    return {
      x: edge.x + (dx / len) * amount,
      z: edge.z + (dz / len) * amount,
      y: edge.y || 0,
    };
  }

export function _getOuterBarrierExitOffsetAtDistance(dist) {
    if (Array.isArray(this.outerBarrierExitProfile) && this.outerBarrierExitProfile.length > 0) {
      const profile = this.outerBarrierExitProfile;
      if (dist <= profile[0].distance) return profile[0].offset;
      for (let i = 1; i < profile.length; i++) {
        const prev = profile[i - 1];
        const next = profile[i];
        if (dist <= next.distance) {
          const span = Math.max(1e-6, next.distance - prev.distance);
          const t = Math.max(0, Math.min(1, (dist - prev.distance) / span));
          const eased = t * t * (3 - 2 * t);
          return prev.offset + (next.offset - prev.offset) * eased;
        }
      }
      return profile[profile.length - 1].offset;
    }

    const t = Math.max(0, Math.min(1, (dist - this.garageEndDistance) / Math.max(1, this.totalLength - this.garageEndDistance)));
    const eased = t * t * (3 - 2 * t);
    return this.outerBarrierExitOffset * eased;
  }

export function _createPitWall(scene) {
    if (!this.pitWallColliders || this.pitWallColliders.length < 2) return;

    // Tecpro/concrete barrier — same style as track and outer pit barriers
    const barrier = new SafeBarrier({
      bodyColor: this.barrierStyle?.tecproBodyColor ?? SafeBarrier.DEFAULT_BODY_COLOR,
      capColor: this.barrierStyle?.tecproCapColor ?? SafeBarrier.DEFAULT_CAP_COLOR,
    });
    barrier.addWall(this.pitWallColliders, scene);

    const barrierTopHeight = SafeBarrier.LAYERS * SafeBarrier.LAYER_HEIGHT
      + (SafeBarrier.LAYERS - 1) * SafeBarrier.GAP
      + SafeBarrier.CAP_HEIGHT;

    const postGeos = [];
    const fenceGeos = [];

    for (let i = 0; i < this.pitWallColliders.length - 1; i++) {
      const a = this.pitWallColliders[i];
      const b = this.pitWallColliders[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len < 0.1) continue;

      const angle = Math.atan2(dz, dx);
      const midX = (a.x + b.x) * 0.5;
      const midZ = (a.z + b.z) * 0.5;
      const midY = ((a.y || 0) + (b.y || 0)) * 0.5;
      const ux = dx / len;
      const uz = dz / len;

      const fenceHeight = 2.5;
      const fenceGeo = new THREE.PlaneGeometry(len, fenceHeight);
      fenceGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
      fenceGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(midX, midY + barrierTopHeight + fenceHeight / 2, midZ));
      fenceGeos.push(fenceGeo);

      const postCount = Math.max(1, Math.ceil(len / 8));
      for (let p = 0; p <= postCount; p++) {
        const t = p / postCount;
        const postX = a.x + dx * t;
        const postZ = a.z + dz * t;
        const postY = (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t;
        const postGeo = new THREE.BoxGeometry(0.08, fenceHeight, 0.08);
        postGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
        postGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(postX, postY + barrierTopHeight + fenceHeight / 2, postZ));
        postGeos.push(postGeo);
      }

      const railGeo = new THREE.BoxGeometry(len, 0.06, 0.06);
      railGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
      railGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(midX, midY + barrierTopHeight + fenceHeight, midZ));
      postGeos.push(railGeo);
    }

    const postMat = new THREE.MeshStandardMaterial({ color: 0x171a1c, roughness: 0.55, metalness: 0.35 });
    const fenceMat = new THREE.MeshStandardMaterial({
      map: this._createPitFenceTexture(),
      transparent: true,
      opacity: 0.42,
      roughness: 0.45,
      metalness: 0.2,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this._addMergedMesh(scene, postGeos, postMat, true);
    this._addMergedMesh(scene, fenceGeos, fenceMat, false);
  }

export function _createOuterPitBarriers(scene) {
    if (!this.outerEdge || this.outerEdge.length < 2) return;

    this.outerBarrierColliders = [];
    const allPolylines = [];
    const startIdx = this.outerBarrierStartIdx || 0;
    const startDistance = this.outerBarrierStartDistance || 0;

    const getEntryOffsetAtDistance = (dist) => {
      if (this.outerBarrierEntryOffsetHoldUntilDistance !== null) {
        if (dist < this.outerBarrierEntryOffsetHoldUntilDistance) return this.outerBarrierEntryOffset;
        const transition = Math.max(1, this.outerBarrierEntryOffsetTransitionDistance);
        const t = Math.max(0, Math.min(1, (dist - this.outerBarrierEntryOffsetHoldUntilDistance) / transition));
        const eased = t * t * (3 - 2 * t);
        return this.outerBarrierEntryOffset * (1 - eased);
      }
      const t = Math.max(0, Math.min(1, dist / Math.max(1, this.garageStartDistance)));
      const eased = t * t * (3 - 2 * t);
      return this.outerBarrierEntryOffset * (1 - eased);
    };

    const collectPoints = (points) => {
      this._appendOuterBarrierCollider(points);
      if (points.length >= 2) allPolylines.push(points);
    };

    const addRange = (startIdx, endIdx, getOffset) => {
      const points = [];
      for (let i = Math.max(0, startIdx); i <= Math.min(endIdx, this.outerEdge.length - 1); i++) {
        points.push(this._getOuterBarrierPoint(i, getOffset(i)));
      }
      collectPoints(points);
    };

    const authoredEntry = this.authoredEntryOuterBarrierPoints;
    if (authoredEntry && authoredEntry.length >= 2) {
      // Surveyed divergence from the main track wall into the pit outer wall.
      // The authored polyline is the barrier; generated offset points continue
      // from its end to the garage frontage, easing from the authored end's
      // actual lateral offset to the configured entry offset.
      collectPoints(authoredEntry.map(p => ({ ...p })));

      const end = authoredEntry[authoredEntry.length - 1];
      const endSample = this._getNearestCenterlineSample(end.x, end.z);
      const endIdx = Math.max(0, Math.min(this.outerEdge.length - 1, endSample.segmentIndex));
      const outerPt = this.outerEdge[endIdx];
      const centerPt = this.centerline[endIdx];
      const ox = outerPt.x - centerPt.x;
      const oz = outerPt.z - centerPt.z;
      const olen = Math.hypot(ox, oz) || 1;
      const endOffset = ((end.x - outerPt.x) * (ox / olen) + (end.z - outerPt.z) * (oz / olen));
      // Long easing: the real wall converges gradually along the entry road,
      // from the surveyed divergence offset down to the configured entry offset.
      const blend = 100;

      const contPoints = [{ ...end }];
      for (let i = Math.max(0, startIdx); i <= Math.min(this.garageStartIdx, this.outerEdge.length - 1); i++) {
        const dist = this.cumulativeDistances[i] || 0;
        if (dist <= endSample.distanceAlong + 0.5) continue;
        const t = Math.max(0, Math.min(1, (dist - endSample.distanceAlong) / blend));
        const eased = t * t * (3 - 2 * t);
        contPoints.push(this._getOuterBarrierPoint(i, endOffset * (1 - eased) + getEntryOffsetAtDistance(dist) * eased));
      }
      collectPoints(contPoints);
    } else {
      const entryPoints = [];
      if (this.outerBarrierEntryExtension > 0 && startIdx < this.outerEdge.length - 1) {
        const start = this._getOuterBarrierPointAtDistance(startDistance, getEntryOffsetAtDistance(startDistance));
        const next = this._getOuterBarrierPoint(startIdx + 1, this.outerBarrierEntryOffset);
        const dx = next.x - start.x;
        const dz = next.z - start.z;
        const len = Math.sqrt(dx * dx + dz * dz) || 1;
        entryPoints.push({
          x: start.x - (dx / len) * this.outerBarrierEntryExtension,
          z: start.z - (dz / len) * this.outerBarrierEntryExtension,
          y: start.y || 0,
        });
        entryPoints.push(start);
      }
      collectPoints(entryPoints);

      const entryRangePoints = [];
      if (startDistance > 0) {
        entryRangePoints.push(this._getOuterBarrierPointAtDistance(startDistance, getEntryOffsetAtDistance(startDistance)));
      }
      for (let i = Math.max(0, startIdx); i <= Math.min(this.garageStartIdx, this.outerEdge.length - 1); i++) {
        const dist = this.cumulativeDistances[i] || 0;
        if (dist <= startDistance + 0.001) continue;
        entryRangePoints.push(this._getOuterBarrierPoint(i, getEntryOffsetAtDistance(dist)));
      }
      collectPoints(entryRangePoints);
    }
    const authoredExit = this.authoredExitOuterBarrierPoints;
    if (authoredExit && authoredExit.length >= 2) {
      collectPoints(authoredExit.map(p => ({ ...p })));
    } else {
      const exitBarrierEndIdx = this.outerBarrierEndDistance !== null
        ? this._getIndexAtDistance(this.outerBarrierEndDistance)
        : this.outerEdge.length - 1;
      addRange(this.garageEndIdx, exitBarrierEndIdx, (idx) => {
        const dist = this.cumulativeDistances[idx] || this.garageEndDistance;
        return this._getOuterBarrierExitOffsetAtDistance(dist);
      });
    }
    if (!authoredExit && this.outerBarrierExitExtension > 0 && this.outerEdge.length > 1) {
      const lastIdx = this.outerEdge.length - 1;
      const prev = this._getOuterBarrierPoint(lastIdx - 1, this._getOuterBarrierExitOffsetAtDistance(this.cumulativeDistances[lastIdx - 1] || this.totalLength));
      const end = this._getOuterBarrierPoint(lastIdx, this._getOuterBarrierExitOffsetAtDistance(this.cumulativeDistances[lastIdx] || this.totalLength));
      const dx = end.x - prev.x;
      const dz = end.z - prev.z;
      const len = Math.sqrt(dx * dx + dz * dz) || 1;
      collectPoints([
        end,
        {
          x: end.x + (dx / len) * this.outerBarrierExitExtension,
          z: end.z + (dz / len) * this.outerBarrierExitExtension,
          y: end.y || 0,
        },
      ]);
    }

    const barrier = new SafeBarrier({
      bodyColor: this.barrierStyle?.tecproBodyColor ?? SafeBarrier.DEFAULT_BODY_COLOR,
      capColor: this.barrierStyle?.tecproCapColor ?? SafeBarrier.DEFAULT_CAP_COLOR,
    });
    const fenceGeos = [];
    const fencePostGeos = [];
    const barrierTopHeight = SafeBarrier.LAYERS * SafeBarrier.LAYER_HEIGHT
      + (SafeBarrier.LAYERS - 1) * SafeBarrier.GAP
      + SafeBarrier.CAP_HEIGHT;

    for (const polyline of allPolylines) {
      barrier.addWall(polyline, scene);
      for (let i = 0; i < polyline.length - 1; i++) {
        const a = polyline[i];
        const b = polyline[i + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const spanLen = Math.sqrt(dx * dx + dz * dz);
        if (spanLen < 0.1) continue;
        const angle = Math.atan2(dz, dx);
        const midX = (a.x + b.x) * 0.5;
        const midZ = (a.z + b.z) * 0.5;
        const midY = ((a.y || 0) + (b.y || 0)) * 0.5;
        const fenceHeight = 2.5;
        const fenceGeo = new THREE.PlaneGeometry(spanLen, fenceHeight);
        fenceGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
        fenceGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(midX, midY + barrierTopHeight + fenceHeight / 2, midZ));
        fenceGeos.push(fenceGeo);

        const ux = dx / spanLen;
        const uz = dz / spanLen;
        const postCount = Math.max(1, Math.ceil(spanLen / 8));
        for (let p = 0; p <= postCount; p++) {
          const t = p / postCount;
          const postX = a.x + dx * t;
          const postZ = a.z + dz * t;
          const postY = (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t;
          const postGeo = new THREE.BoxGeometry(0.08, fenceHeight, 0.08);
          postGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
          postGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(
            postX,
            postY + barrierTopHeight + fenceHeight / 2,
            postZ
          ));
          fencePostGeos.push(postGeo);
        }

        const railGeo = new THREE.BoxGeometry(spanLen, 0.06, 0.06);
        railGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
        railGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(
          midX + uz * 0.02,
          midY + barrierTopHeight + fenceHeight,
          midZ - ux * 0.02
        ));
        fencePostGeos.push(railGeo);
      }
    }

    if (fenceGeos.length > 0) {
      const fenceTex = this._createCatchFenceTexture();
      const fenceMat = new THREE.MeshStandardMaterial({
        map: fenceTex,
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
        roughness: 0.6,
        metalness: 0.4,
        depthWrite: false,
      });
      this._addMergedMesh(scene, fenceGeos, fenceMat, false);
    }

    const fencePostMat = new THREE.MeshStandardMaterial({
      color: 0x5f6668,
      roughness: 0.45,
      metalness: 0.55,
    });
    this._addMergedMesh(scene, fencePostGeos, fencePostMat, true);
  }

export function _addOuterBarrierPolyline(points, bodyGeos, capGeos, sponsorGeos = null) {
    this._appendOuterBarrierCollider(points);

    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len < 0.1) continue;

      const angle = Math.atan2(dz, dx);
      const midX = (a.x + b.x) * 0.5;
      const midZ = (a.z + b.z) * 0.5;
      const midY = ((a.y || 0) + (b.y || 0)) * 0.5;
      this._addOuterPitBarrierSegment(midX, midZ, midY, angle, len, bodyGeos, capGeos);
      if (sponsorGeos) {
        this._addOuterPitBarrierSponsors(a, b, angle, len, midY, sponsorGeos, i);
      }
    }
  }

export function _appendOuterBarrierCollider(points) {
    if (!points || points.length < 2) return;

    const maxGap = 3;
    if (!this.outerBarrierColliders) this.outerBarrierColliders = [];
    const polyline = [];

    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      if (i === 0) {
        polyline.push({
          x: a.x,
          z: a.z,
          y: a.y || 0,
          type: 2,
        });
        continue;
      }

      const prev = points[i - 1];
      const dx = a.x - prev.x;
      const dz = a.z - prev.z;
      const dy = (a.y || 0) - (prev.y || 0);
      const dist = Math.sqrt(dx * dx + dz * dz);
      const steps = Math.max(1, Math.ceil(dist / maxGap));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        polyline.push({
          x: prev.x + dx * t,
          z: prev.z + dz * t,
          y: (prev.y || 0) + dy * t,
          type: 2,
        });
      }
    }

    if (polyline.length >= 2) this.outerBarrierColliders.push(polyline);
  }

export function _addOuterPitBarrierSponsors(a, b, angle, len, midY, sponsorGeos, segmentIndex) {
    if (len < 4 || SafeBarrier.DEFAULT_SPONSORS.length === 0) return;

    const panelWidth = Math.min(7.5, len * 0.72);
    const panelHeight = 0.52;
    const panels = Math.max(1, Math.floor(len / 18));
    const dx = (b.x - a.x) / len;
    const dz = (b.z - a.z) / len;

    for (let p = 0; p < panels; p++) {
      const t = (p + 0.5) / panels;
      const cx = a.x + (b.x - a.x) * t;
      const cz = a.z + (b.z - a.z) * t;
      const sponsorIdx = (segmentIndex + p) % SafeBarrier.DEFAULT_SPONSORS.length;
      const geos = sponsorGeos.get(sponsorIdx) || [];
      sponsorGeos.set(sponsorIdx, geos);

      const plane = new THREE.PlaneGeometry(panelWidth, panelHeight);
      plane.rotateY(-angle);
      plane.translate(
        cx - dz * 0.286,
        midY + 0.46,
        cz + dx * 0.286
      );
      geos.push(plane);
    }
  }

export function _getOuterBarrierPoint(index, offset) {
    const edge = this.outerEdge[index];
    const clearance = Math.max(offset || 0, this.outerBarrierMinClearance || 0);
    if (!clearance) return edge;

    const center = this.centerline[index];
    const dx = edge.x - center.x;
    const dz = edge.z - center.z;
    const len = Math.sqrt(dx * dx + dz * dz) || 1;
    return {
      x: edge.x + (dx / len) * clearance,
      z: edge.z + (dz / len) * clearance,
      y: edge.y || 0,
    };
  }

export function _getOuterBarrierPointAtDistance(distance, offset) {
    const edges = this._getLaneEdgesAtDistance(distance);
    const center = this._getPositionAtDistance(distance);
    const edge = edges.outer;
    const clearance = Math.max(offset || 0, this.outerBarrierMinClearance || 0);
    if (!clearance) return edge;

    const dx = edge.x - center.x;
    const dz = edge.z - center.z;
    const len = Math.sqrt(dx * dx + dz * dz) || 1;
    return {
      x: edge.x + (dx / len) * clearance,
      z: edge.z + (dz / len) * clearance,
      y: edge.y || 0,
    };
  }

export function _addOuterPitBarrierSegment(midX, midZ, midY, angle, len, bodyGeos, capGeos) {
    const bodyHeight = 0.82;
    const bodyDepth = 0.5;
    const capHeight = 0.13;
    const capDepth = 0.56;

    const bodyGeo = new THREE.BoxGeometry(len, bodyHeight, bodyDepth);
    bodyGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
    bodyGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(midX, midY + bodyHeight / 2, midZ));
    bodyGeos.push(bodyGeo);

    const capGeo = new THREE.BoxGeometry(len, capHeight, capDepth);
    capGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
    capGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(midX, midY + bodyHeight + capHeight / 2, midZ));
    capGeos.push(capGeo);
  }

export function _addPitWallSegment(midX, midZ, midY, angle, len, concreteGeos, capGeos, postGeos, fenceGeos) {
    const wallHeight = 1.05;
    const wallDepth = 0.42;
    const capHeight = 0.14;
    const capDepth = 0.5;

    const wallGeo = new THREE.BoxGeometry(len, wallHeight, wallDepth);
    wallGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
    wallGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(midX, midY + wallHeight / 2, midZ));
    concreteGeos.push(wallGeo);

    const capGeo = new THREE.BoxGeometry(len, capHeight, capDepth);
    capGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
    capGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(midX, midY + wallHeight + capHeight / 2, midZ));
    capGeos.push(capGeo);

    const postSpacing = 4;
    const postCount = Math.max(1, Math.ceil(len / postSpacing));
    const ux = Math.cos(angle);
    const uz = Math.sin(angle);
    for (let p = 0; p <= postCount; p++) {
      const t = (p / postCount - 0.5) * len;
      const postX = midX + ux * t;
      const postZ = midZ + uz * t;
      const postGeo = new THREE.BoxGeometry(0.08, 2.35, 0.08);
      postGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
      postGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(postX, midY + wallHeight + capHeight + 1.175, postZ));
      postGeos.push(postGeo);
    }

    const fenceHeight = 2.15;
    const fenceGeo = new THREE.PlaneGeometry(len, fenceHeight);
    fenceGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
    fenceGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(midX, midY + wallHeight + capHeight + fenceHeight / 2, midZ));
    fenceGeos.push(fenceGeo);
  }

export function _createCatchFenceTexture() {
    const w = 256, h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(180,180,180,0.7)';
    ctx.lineWidth = 1.5;
    const spacing = 16;
    for (let y = -h; y < h * 2; y += spacing) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y + w); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y - w); ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1.5, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

export function _addMergedMesh(scene, geos, material, castShadow) {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

export function _createPitFenceTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = 'rgba(210,225,230,0.72)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= canvas.width; x += 16) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += 16) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1.5, 1);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

export function _createWorkingLaneSurface(scene) {
    if (!this.innerEdge || !this.outerEdge) return;

    const vertices = [];
    const indices = [];
    const uvs = [];
    let vertexPair = 0;

    for (let i = this.garageStartIdx; i <= this.garageEndIdx; i++) {
      const separator = this._getPitLaneSplitPoint(i);
      const outer = this.outerEdge[i];
      const u = this.cumulativeDistances[i] / 20;

      vertices.push(separator.x, (separator.y || 0) + 0.04, separator.z);
      vertices.push(outer.x, (outer.y || 0) + 0.04, outer.z);
      uvs.push(0, u);
      uvs.push(1, u);

      if (vertexPair > 0) {
        const base = (vertexPair - 1) * 2;
        indices.push(base, base + 1, base + 2);
        indices.push(base + 1, base + 3, base + 2);
      }
      vertexPair++;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    const material = this._createAsphaltMaterial(ASPHALT_MATERIAL.COLOR, 0, 0);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    mesh.userData.renderSurface = {
      kind: 'pit_working_lane',
      source: 'pit/rendering.js:_createWorkingLaneSurface',
    };
    scene.add(mesh);
  }

export function _createPitEntryExitLines(scene) {
    if (!this.innerEdge) return;
    const lineMat = createPitPaintMaterial(0xffffff);

    // White line along inner edge at pit entry (from start to wall start)
    for (let i = 0; i < this.wallStartIdx && i < this.innerEdge.length - 1; i++) {
      const a = this.innerEdge[i];
      const b = this.innerEdge[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len < 0.1) continue;
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      const angle = Math.atan2(dz, dx);
      const geo = new THREE.PlaneGeometry(len, 0.15);
      const mesh = new THREE.Mesh(geo, lineMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = -angle;
      mesh.position.set(mx, (a.y || 0) + 0.058, mz);
      preparePitPaintMesh(mesh);
      scene.add(mesh);
    }

    const entryOuterLineEdge = this.side === 'left' ? this.leftPoints : this.rightPoints;
    if (this.entryOuterLineStartDistance !== null && this.entryOuterLineEndDistance !== null && entryOuterLineEdge) {
      const startIdx = this._getIndexAtDistance(this.entryOuterLineStartDistance);
      const endIdx = this._getIndexAtDistance(this.entryOuterLineEndDistance);
      for (let i = startIdx; i < endIdx && i < entryOuterLineEdge.length - 1; i++) {
        this._addLineSegment(scene, entryOuterLineEdge[i], entryOuterLineEdge[i + 1], lineMat, 0.059);
      }
    }

    // White line along inner edge at pit exit (from wall end to end)
    for (let i = this.wallEndIdx; i < this.innerEdge.length - 1; i++) {
      const a = this.innerEdge[i];
      const b = this.innerEdge[i + 1];
      const dx = b.x - a.x, dz = b.z - a.z;
      const len = Math.sqrt(dx * dx + dz * dz);
      if (len < 0.1) continue;
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
      const angle = Math.atan2(dz, dx);
      const geo = new THREE.PlaneGeometry(len, 0.15);
      const mesh = new THREE.Mesh(geo, lineMat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = -angle;
      mesh.position.set(mx, (a.y || 0) + 0.058, mz);
      preparePitPaintMesh(mesh);
      scene.add(mesh);
    }
  }

export function _createFastLaneSeparationLine(scene) {
    if (!this.innerEdge || !this.outerEdge) return;
    const color = 0xffd24a;
    for (let i = this.garageStartIdx; i < this.garageEndIdx && i < this.innerEdge.length - 1; i++) {
      this._addFlatSegment(scene, this._getPitLaneSplitPoint(i), this._getPitLaneSplitPoint(i + 1), 0.16, color, 0.06);
    }
  }

export function _createPitBoxMarkings(scene) {
    if (!this.innerEdge || !this.outerEdge) return;
    const color = 0xffffff;

    for (const box of this.pitBoxes) {
      const edges = this._getLaneEdgesAtDistance(box.distance);
      const outerInset = this._lerpPoint(edges.separator, edges.outer, 0.9);
      this._addFlatSegment(scene, edges.separator, outerInset, 0.14, color, 0.064);
    }

    // Garage-side boundary of the working lane.
    for (let i = this.garageStartIdx; i < this.garageEndIdx && i < this.outerEdge.length - 1; i++) {
      this._addFlatSegment(scene, this.outerEdge[i], this.outerEdge[i + 1], 0.12, color, 0.062);
    }
  }

export function _addLineSegment(scene, a, b, lineMat, yOffset = 0.058) {
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.sqrt(dx * dx + dz * dz);
    if (len < 0.1) return;
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    const angle = Math.atan2(dz, dx);
    const geo = new THREE.PlaneGeometry(len, 0.15);
    const mesh = new THREE.Mesh(geo, lineMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = -angle;
    mesh.position.set(mx, (a.y || 0) + yOffset, mz);
    preparePitPaintMesh(mesh);
    scene.add(mesh);
  }

export function _createSpeedLimitLines(scene) {
    // Orange lines at pit entry and exit
    for (const idx of [this.entryEndIdx, this.exitStartIdx]) {
      if (idx >= this.leftPoints.length || idx >= this.rightPoints.length) continue;
      const l = this.leftPoints[idx];
      const r = this.rightPoints[idx];
      const midX = (l.x + r.x) / 2;
      const midZ = (l.z + r.z) / 2;
      const dx = r.x - l.x, dz = r.z - l.z;
      const angle = Math.atan2(dz, dx);
      const width = Math.sqrt(dx * dx + dz * dz);

      const geo = new THREE.PlaneGeometry(width, 0.3);
      const mat = createPitPaintMaterial(0xff8800);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.z = -angle;
      mesh.position.set(midX, 0.06, midZ);
      preparePitPaintMesh(mesh);
      scene.add(mesh);
    }
  }

export function _getPitLaneSplitPoint(index) {
    // Edges mode: the fast/slow separator is a surveyed line, not a fraction.
    if (this.separatorPoints && this.separatorPoints[index]) return this.separatorPoints[index];
    return this._lerpPoint(this.innerEdge[index], this.outerEdge[index], this.workingLaneStart);
  }

export function _getLaneEdgesAtDistance(dist) {
    for (let i = 1; i < this.cumulativeDistances.length; i++) {
      if (this.cumulativeDistances[i] >= dist) {
        const prevDist = this.cumulativeDistances[i - 1];
        const t = (dist - prevDist) / (this.cumulativeDistances[i] - prevDist);
        const inner = this._lerpPoint(this.innerEdge[i - 1], this.innerEdge[i], t);
        const outer = this._lerpPoint(this.outerEdge[i - 1], this.outerEdge[i], t);
        return {
          inner,
          outer,
          separator: this.separatorPoints
            ? this._lerpPoint(this.separatorPoints[i - 1], this.separatorPoints[i], t)
            : this._lerpPoint(inner, outer, this.workingLaneStart),
        };
      }
    }

    const last = this.innerEdge.length - 1;
    return {
      inner: this.innerEdge[last],
      outer: this.outerEdge[last],
      separator: this._getPitLaneSplitPoint(last),
    };
  }

export function _lerpPoint(a, b, t) {
    return {
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      y: (a.y || 0) + ((b.y || 0) - (a.y || 0)) * t,
    };
  }

export function _createPitRubberMarks(scene) {
    if (!this.innerEdge?.length || !this.outerEdge?.length || !this.centerline?.length) return;

    const n = this.centerline.length;
    const totalLen = this.totalLength || this.cumulativeDistances[n - 1] || 1;
    const sepFrac = this.workingLaneStart ?? 0.42;

    // Build a quad-strip geometry between two inner→outer fractions
    const buildStrip = (fracA, fracB, yLift = 0.07) => {
      const verts = [], uvs = [], idxs = [];
      for (let i = 0; i < n; i++) {
        const a = this._lerpPoint(this.innerEdge[i], this.outerEdge[i], fracA);
        const b = this._lerpPoint(this.innerEdge[i], this.outerEdge[i], fracB);
        const v = this.cumulativeDistances[i] / totalLen;
        verts.push(a.x, (a.y || 0) + yLift, a.z, b.x, (b.y || 0) + yLift, b.z);
        uvs.push(0, v, 1, v);
        if (i > 0) {
          const base = (i - 1) * 2;
          idxs.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(idxs);
      return geo;
    };

    // Simple longitudinal grain texture — uniform density, no signal variation
    const makeTex = (seed, density) => {
      const canvas = document.createElement('canvas');
      canvas.width = 64; canvas.height = 512;
      const ctx = canvas.getContext('2d');
      const img = ctx.createImageData(64, 512);
      let s = seed;
      const rng = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0x100000000; };
      for (let y = 0; y < 512; y++) {
        for (let x = 0; x < 64; x++) {
          const across = Math.abs((x / 63) * 2 - 1);
          const edge = across < 0.72 ? 1 : Math.max(0, 1 - (across - 0.72) / 0.28);
          const flow = 0.80 + 0.13 * Math.sin(y * Math.PI * 14 / 512) + 0.07 * Math.sin(y * Math.PI * 39 / 512);
          const grain = 0.87 + 0.08 * Math.sin(x * 13.9 + y * 0.17) + 0.05 * Math.sin(x * 4.3 - y * 0.08);
          const a = Math.max(0, Math.min(255, 255 * density * edge * flow * grain));
          const o = (y * 64 + x) * 4;
          img.data[o] = img.data[o + 1] = img.data[o + 2] = a;
          img.data[o + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.NoColorSpace;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      return tex;
    };

    const makeMat = (tex, opacity) => new THREE.MeshBasicMaterial({
      color: 0x1A1510,
      alphaMap: tex,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    });

    const addMesh = (geo, mat, order) => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = order;
      mesh.frustumCulled = false;
      scene.add(mesh);
    };

    // 1. Wide soft background graying — general rubber haze across full pit width
    addMesh(buildStrip(0.02, 0.96, 0.065), makeMat(makeTex(0xDEADBEEF, 0.22), 0.12), 6.3);

    // 2. Fast-lane rubber strip — where cars run at speed along the inside lane
    const fastCtr = sepFrac * 0.48;
    const fastHW  = sepFrac * 0.20;
    addMesh(buildStrip(fastCtr - fastHW, fastCtr + fastHW), makeMat(makeTex(0x52555242, 0.38), 0.40), 6.5);

    // 3. Working lane light rubber — foot traffic and crew carts near garages
    addMesh(buildStrip(sepFrac + 0.03, 0.90, 0.066), makeMat(makeTex(0xCAFEBABE, 0.24), 0.18), 6.4);

    // 4. Scatter marks: short lateral smears at the lane separator and near pit boxes
    const scatVerts = [], scatUvs = [], scatIdxs = [];
    let seed = 0x50495421;
    const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };

    const addMark = (cx, cy, cz, fwdX, fwdZ, w, len) => {
      const angle = (rng() - 0.5) * 0.7;
      const cs = Math.cos(angle), sn = Math.sin(angle);
      const fl = Math.sqrt(fwdX * fwdX + fwdZ * fwdZ) || 1;
      const dx = (fwdX * cs - fwdZ * sn) / fl;
      const dz = (fwdX * sn + fwdZ * cs) / fl;
      const px = -dz, pz = dx;
      const hw = w / 2;
      const base = scatVerts.length / 3;
      scatVerts.push(
        cx + px * hw, cy, cz + pz * hw,
        cx - px * hw, cy, cz - pz * hw,
        cx + dx * len + px * hw, cy, cz + dz * len + pz * hw,
        cx + dx * len - px * hw, cy, cz + dz * len - pz * hw,
      );
      scatUvs.push(0, 0, 1, 0, 0, 1, 1, 1);
      scatIdxs.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    };

    // Marks along the lane separator — occasional lateral smears
    for (let i = 1; i < n - 1; i++) {
      if (rng() > 0.28) continue;
      const sep = this._getPitLaneSplitPoint(i);
      const next = this._getPitLaneSplitPoint(Math.min(i + 1, n - 1));
      const fwdX = next.x - sep.x, fwdZ = next.z - sep.z;
      const lat = (rng() - 0.5) * 1.2;
      const fl = Math.sqrt(fwdX * fwdX + fwdZ * fwdZ) || 1;
      addMark(
        sep.x + (-fwdZ / fl) * lat, (sep.y || 0) + 0.08, sep.z + (fwdX / fl) * lat,
        fwdX, fwdZ, 0.18 + rng() * 0.44, 1.2 + rng() * 3.5,
      );
    }

    // Marks at pit box positions — cars turning in and out
    if (this.pitBoxes) {
      for (const box of this.pitBoxes) {
        const edges = this._getLaneEdgesAtDistance(box.distance);
        const fwdX = edges.outer.x - edges.inner.x;
        const fwdZ = edges.outer.z - edges.inner.z;
        for (let k = 0; k < 3 + Math.floor(rng() * 3); k++) {
          const frac = sepFrac + 0.04 + rng() * (0.88 - sepFrac);
          const pt = this._lerpPoint(edges.inner, edges.outer, frac);
          addMark(
            pt.x + (rng() - 0.5) * 1.5, (pt.y || 0) + 0.08, pt.z + (rng() - 0.5) * 1.5,
            fwdX, fwdZ, 0.22 + rng() * 0.55, 0.8 + rng() * 2.5,
          );
        }
      }
    }

    if (scatVerts.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(scatVerts, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(scatUvs, 2));
      geo.setIndex(scatIdxs);
      addMesh(geo, makeMat(makeTex(0xABCDEF12, 0.45), 0.25), 6.6);
    }
  }

export function _addFlatSegment(scene, a, b, width, color, yOffset) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.sqrt(dx * dx + dz * dz);
    if (len < 0.05) return;

    const geo = new THREE.PlaneGeometry(len, width);
    const mat = createPitPaintMaterial(color);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = -Math.atan2(dz, dx);
    mesh.position.set(
      (a.x + b.x) * 0.5,
      ((a.y || 0) + (b.y || 0)) * 0.5 + yOffset,
      (a.z + b.z) * 0.5
    );
    preparePitPaintMesh(mesh);
    scene.add(mesh);
  }
