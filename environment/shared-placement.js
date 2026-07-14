/** environment/shared-placement.js — placement-blocking, grandstand-blocker bookkeeping, barrier-distance + surface-ground-mask helpers shared by all builders (EnvironmentRenderer mixin, verbatim). */

import * as THREE from 'three';
import { Grandstand } from '../grandstand.js';

export function _getTerrainZonePolygon(zone) {
    if (!zone) return null;
    if (zone.type === 'terrainStripPatch' &&
        Array.isArray(zone.lineA) && zone.lineA.length >= 2 &&
        Array.isArray(zone.lineB) && zone.lineB.length >= 2) {
      return [...zone.lineA, ...[...zone.lineB].reverse()];
    }
    if (Array.isArray(zone.polygon) && zone.polygon.length >= 3) return zone.polygon;
    return null;
}

export function _getTerrainPatchZones() {
    return Array.isArray(this.envZones)
      ? this.envZones.filter(zone => {
        if (zone?.enabled === false) return false;
        if (zone?.type !== 'terrainPatch' && zone?.type !== 'terrainStripPatch') return false;
        const polygon = this._getTerrainZonePolygon(zone);
        return Array.isArray(polygon) && polygon.length >= 3;
      })
      : [];
}

export function _isPitServiceCorridor(x, z, padding = 12) {
    const pitLane = this.track?.pitLane;
    if (!pitLane || !pitLane.getDebugInfo) return false;

    if (Array.isArray(pitLane.surfaceAreas)) {
      for (const area of pitLane.surfaceAreas) {
        if (this.track?.pointInPolygon?.(x, z, area.polygon)) return true;
      }
    }

    const info = pitLane.getDebugInfo(x, z);
    if (info.insideRenderedSurface) return true;

    const start = -30;
    const end = (pitLane.outerBarrierEndDistance ?? pitLane.totalLength) + 40;
    if (info.distanceAlong < start || info.distanceAlong > end) return false;

    return info.centerDistance < info.renderHalfWidth + padding;
}

export function _isVegetationPlacementBlocked(x, z, pitPadding = 18) {
    if (this.track?.isOnSurface?.(x, z)) return true;
    if (this._isPitServiceCorridor(x, z, pitPadding)) return true;
    if (this._isInsideGrandstandBlocker(x, z, 20)) return true;

    const barrierInfo = this._getNearestBarrierInfo(x, z);
    if (barrierInfo && !this._isBeyondBarrier(x, z, 3.0, barrierInfo)) return true;

    if (this.track?.surfaceDetector?.getRunoffAreaAt?.(x, z)) return true;

    for (const zone of this._getTerrainPatchZones()) {
      const polygon = this._getTerrainZonePolygon(zone);
      if (polygon && this.track?.pointInPolygon?.(x, z, polygon)) return true;
    }

    if (Array.isArray(this.track?.kerbVolumes)) {
      for (const volume of this.track.kerbVolumes) {
        if (this.track?.pointInPolygon?.(x, z, volume.polygon)) return true;
      }
    }

    if (Array.isArray(this.track?.runoffAreas)) {
      for (const area of this.track.runoffAreas) {
        if (area.polygon && this.track?.pointInPolygon?.(x, z, area.polygon)) return true;
        if (area.polygons?.some(polygon => this.track?.pointInPolygon?.(x, z, polygon))) return true;
      }
    }

    // Surveyed runoff (gravel/grass/asphalt polygons from the KML survey) is not in
    // runoffAreas — without this check, procedural props/buildings spawn on it.
    if (Array.isArray(this.track?.surveyedSurfaces)) {
      for (const s of this.track.surveyedSurfaces) {
        if (s.polygon && this.track?.pointInPolygon?.(x, z, s.polygon)) return true;
      }
    }

    return false;
}

export function _grandstandDimensions(zone = {}) {
    const gsPreset = Grandstand.SIZES[zone.size] || Grandstand.SIZES.medium;
    return {
      width: zone.width || gsPreset.width,
      depth: zone.depth || gsPreset.depth,
    };
}

export function _grandstandFootprintPolygon(x, z, rotationY, width, depth, padding = 8) {
    const hw = width / 2 + padding;
    const hd = depth / 2 + padding;
    const cos = Math.cos(rotationY || 0);
    const sin = Math.sin(rotationY || 0);
    return [
      { dx: -hw, dz: -hd },
      { dx: hw, dz: -hd },
      { dx: hw, dz: hd },
      { dx: -hw, dz: hd },
    ].map(p => ({
      x: x + p.dx * cos - p.dz * sin,
      z: z + p.dx * sin + p.dz * cos,
    }));
}

export function _registerGrandstandBlocker(zone, x, z, rotationY, padding = 8) {
    const { width, depth } = this._grandstandDimensions(zone);
    const polygon = this._grandstandFootprintPolygon(x, z, rotationY, width, depth, zone.treeExclusionPadding ?? padding);
    if (!Array.isArray(this.grandstandBlockerPolygons)) this.grandstandBlockerPolygons = [];
    this.grandstandBlockerPolygons.push(polygon);
    return polygon;
}

export function _isInsideGrandstandBlocker(x, z, paddingMeters = 0) {
    if (!Array.isArray(this.grandstandBlockerPolygons)) return false;
    for (const polygon of this.grandstandBlockerPolygons) {
      if (this.track?.pointInPolygon?.(x, z, polygon)) return true;
      if (paddingMeters > 0 && this._isNearPolygon(x, z, polygon, paddingMeters)) return true;
    }
    return false;
}

export function _hasCustomStructureZones(zones) {
    return Array.isArray(zones) && zones.some(
      z => z?.enabled !== false && (z.type === 'grandstand' || z.type === 'pitBuilding')
    );
}

export function _getDefaultStartGrandstandPlacement() {
    const startPos = this.track?.getStartPosition?.();
    const startAngle = this.track?.getStartAngle?.();
    if (!startPos || !Number.isFinite(startAngle)) return null;

    const pitSide = this.track?.pitLane?.side || 'right';
    const perpAngle = startAngle + (pitSide === 'right' ? -Math.PI / 2 : Math.PI / 2);
    let dist = 45;
    let x = startPos.x + Math.cos(perpAngle) * dist;
    let z = startPos.z + Math.sin(perpAngle) * dist;
    while ((this.track.isOnSurface?.(x, z) || this.track.getDistanceToTrackEdge?.(x, z) < 20) && dist < 150) {
      dist += 10;
      x = startPos.x + Math.cos(perpAngle) * dist;
      z = startPos.z + Math.sin(perpAngle) * dist;
    }

    return {
      zone: { size: 'large', treeExclusionPadding: 18 },
      x,
      z,
      rotationY: -startAngle,
    };
}

export function _scrubVegetationInsideGrandstands() {
    if (!Array.isArray(this.grandstandBlockerPolygons) || this.grandstandBlockerPolygons.length === 0) return;

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const hidden = new THREE.Matrix4().compose(
      new THREE.Vector3(0, -100, 0),
      new THREE.Quaternion(),
      new THREE.Vector3(0, 0, 0)
    );

    let hiddenCount = 0;
    this.scene.traverse(obj => {
      if (!obj.isInstancedMesh || obj.userData?.subsystem !== 'vegetation') return;
      for (let i = 0; i < obj.count; i++) {
        obj.getMatrixAt(i, matrix);
        matrix.decompose(position, quaternion, scale);
        if (!this._isInsideGrandstandBlocker(position.x, position.z, 0)) continue;
        obj.setMatrixAt(i, hidden);
        hiddenCount++;
      }
      obj.instanceMatrix.needsUpdate = true;
    });

    if (hiddenCount > 0) console.log(`[vegetation] hidden ${hiddenCount} tree instances inside grandstands`);
}

export function _seedGrandstandBlockers(zones, leftBarrier, rightBarrier) {
    this.grandstandBlockerPolygons = [];
    if (!Array.isArray(zones)) return;

    for (const zone of zones) {
      if (zone?.enabled === false || zone?.type !== 'grandstand') continue;
      const { width } = this._grandstandDimensions(zone);

      if (zone.x !== undefined && zone.z !== undefined) {
        const rotationY = (zone.rotation !== undefined ? zone.rotation : 0) + (zone.facingOffset || 0);
        this._registerGrandstandBlocker(zone, zone.x, zone.z, rotationY);
        continue;
      }

      let startIdx = 0;
      let endIdx = 0;
      if (Array.isArray(zone.segmentRange) && leftBarrier?.length) {
        startIdx = Math.floor(zone.segmentRange[0] * leftBarrier.length);
        endIdx = Math.floor(zone.segmentRange[1] * leftBarrier.length);
      }

      const pitDistance = zone.pitStartDistance !== undefined
        ? zone.pitStartDistance + width / 2
        : zone.pitDistance;
      const isPitRelative = zone.reference === 'pitLane' && pitDistance !== undefined;
      const placement = isPitRelative
        ? this._getPitLaneOuterPlacementAtDistance(pitDistance)
        : (zone.segmentRange ? this._computeZonePlacement(zone, leftBarrier, rightBarrier, startIdx, endIdx) : null);
      if (!placement) continue;

      const { p, nx, nz } = placement;
      const dist = zone.distance || 30;
      const gx = p.x + nx * dist;
      const gz = p.z + nz * dist;
      const facingAngle = Math.atan2(p.z - gz, p.x - gx);
      const standAngle = facingAngle - Math.PI / 2;
      const rotationY = (isPitRelative ? Math.atan2(-nx, -nz) : standAngle + Math.PI) + (zone.facingOffset || 0);
      this._registerGrandstandBlocker(zone, gx, gz, rotationY);
    }

    if (!this._hasCustomStructureZones(zones)) {
      const placement = this._getDefaultStartGrandstandPlacement();
      if (placement) this._registerGrandstandBlocker(placement.zone, placement.x, placement.z, placement.rotationY);
    }
}

export function _getNearestBarrierInfo(x, z) {
    const barrierColliders = this.track?.barrierColliders;
    if (!barrierColliders) return null;

    let best = null;
    for (const sideName of ['left', 'right']) {
      const pts = barrierColliders[sideName] || [];
      const oppPts = barrierColliders[sideName === 'left' ? 'right' : 'left'] || [];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const dx = x - p.x;
        const dz = z - p.z;
        const distSq = dx * dx + dz * dz;
        if (!best || distSq < best.distSq) {
          best = {
            side: sideName,
            index: i,
            point: p,
            opposite: oppPts[Math.min(i, oppPts.length - 1)] || null,
            distSq,
          };
        }
      }
    }
    return best;
}

export function _isBeyondBarrier(x, z, bufferMeters = 0, barrierInfo = null) {
    const info = barrierInfo || this._getNearestBarrierInfo(x, z);
    if (!info?.point || !info?.opposite) return true;

    const outX = info.point.x - info.opposite.x;
    const outZ = info.point.z - info.opposite.z;
    const outLen = Math.hypot(outX, outZ) || 1;
    const nx = outX / outLen;
    const nz = outZ / outLen;
    const relX = x - info.point.x;
    const relZ = z - info.point.z;
    return (relX * nx + relZ * nz) >= bufferMeters;
}

  // Guarantee a tree sits at least `clearance` metres outside the nearest wall.
  // If it's already clear, returns it unchanged; if it's too close (but on the
  // outside), nudges it straight out along the barrier's outward normal; if it's
  // on the track side of the wall, returns null so the caller drops it. Applied
  // to every tree placement — including allowSurfaceOverlap rows (palm lines)
  // that otherwise skip blocking and can clip the wall.
export function _pushOutsideBarrier(x, z, clearance = 1.0) {
    const d = this._minDistanceToBarriers(x, z);
    if (d >= clearance) return { x, z };
    const info = this._getNearestBarrierInfo(x, z);
    if (!info?.point || !info?.opposite) return { x, z };
    let nx = info.point.x - info.opposite.x;
    let nz = info.point.z - info.opposite.z;
    const L = Math.hypot(nx, nz) || 1;
    nx /= L; nz /= L;
    // Signed distance along the outward normal: negative means inside the track.
    const rel = (x - info.point.x) * nx + (z - info.point.z) * nz;
    if (rel < 0) return null;
    const push = clearance - d;
    return { x: x + nx * push, z: z + nz * push };
}

export function _minDistanceToBarriers(x, z) {
    const barrierColliders = this.track?.barrierColliders;
    if (!barrierColliders) return Infinity;
    let min = Infinity;
    for (const pts of [barrierColliders.left || [], barrierColliders.right || []]) {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const d = Math.sqrt(this._pointToSegmentDistanceSq(x, z, a.x, a.z, b.x, b.z));
        if (d < min) min = d;
      }
    }
    return min;
}

export function _pointToSegmentDistanceSq(px, pz, ax, az, bx, bz) {
    const abx = bx - ax;
    const abz = bz - az;
    const lenSq = abx * abx + abz * abz;
    const t = lenSq > 0
      ? Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq))
      : 0;
    const qx = ax + abx * t;
    const qz = az + abz * t;
    const dx = px - qx;
    const dz = pz - qz;
    return dx * dx + dz * dz;
}

export function _isNearPolygon(x, z, polygon, paddingMeters) {
    if (!Array.isArray(polygon) || polygon.length < 2) return false;
    const paddingSq = paddingMeters * paddingMeters;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      if (this._pointToSegmentDistanceSq(x, z, a.x, a.z, b.x, b.z) <= paddingSq) return true;
    }
    return false;
}

export function _isSurfaceGroundMasked(x, z, paddingMeters = 42) {
    if (this.track?.isOnSurface?.(x, z)) return true;
    if (this.track?.getDistanceToTrackEdge?.(x, z) < paddingMeters) return true;
    if (this._isPitServiceCorridor(x, z, 10)) return true;

    if (Array.isArray(this.track?.kerbVolumes)) {
      for (const volume of this.track.kerbVolumes) {
        if (this.track?.pointInPolygon?.(x, z, volume.polygon)) return true;
        if (this._isNearPolygon(x, z, volume.polygon, paddingMeters)) return true;
      }
    }

    if (Array.isArray(this.track?.runoffAreas)) {
      for (const area of this.track.runoffAreas) {
        if (area.polygon && this.track?.pointInPolygon?.(x, z, area.polygon)) return true;
        if (area.polygon && this._isNearPolygon(x, z, area.polygon, paddingMeters)) return true;
        if (area.polygons?.some(polygon => (
          this.track?.pointInPolygon?.(x, z, polygon) || this._isNearPolygon(x, z, polygon, paddingMeters)
        ))) return true;
      }
    }

    for (const zone of this._getTerrainPatchZones()) {
      const polygon = this._getTerrainZonePolygon(zone);
      if (!polygon) continue;
      if (this.track?.pointInPolygon?.(x, z, polygon)) return true;
      if (this._isNearPolygon(x, z, polygon, paddingMeters)) return true;
    }

    return false;
}

export function _surfaceGroundMaskDistance(x, z, paddingMeters = 42) {
    let best = Infinity;

    const updateDistance = (polygon) => {
      if (!Array.isArray(polygon) || polygon.length < 2) return;
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i];
        const b = polygon[(i + 1) % polygon.length];
        const distSq = this._pointToSegmentDistanceSq(x, z, a.x, a.z, b.x, b.z);
        best = Math.min(best, Math.sqrt(distSq));
      }
    };

    if (Array.isArray(this.track?.kerbVolumes)) {
      for (const volume of this.track.kerbVolumes) {
        if (this.track?.pointInPolygon?.(x, z, volume.polygon)) return 0;
        updateDistance(volume.polygon);
      }
    }

    if (Array.isArray(this.track?.runoffAreas)) {
      for (const area of this.track.runoffAreas) {
        if (area.polygon && this.track?.pointInPolygon?.(x, z, area.polygon)) return 0;
        if (area.polygon) updateDistance(area.polygon);
        if (area.polygons) {
          for (const polygon of area.polygons) {
            if (this.track?.pointInPolygon?.(x, z, polygon)) return 0;
            updateDistance(polygon);
          }
        }
      }
    }

    for (const zone of this._getTerrainPatchZones()) {
      const polygon = this._getTerrainZonePolygon(zone);
      if (!polygon) continue;
      if (this.track?.pointInPolygon?.(x, z, polygon)) return 0;
      updateDistance(polygon);
    }

    if (this.track?.isOnSurface?.(x, z)) return 0;
    const trackEdgeDist = this.track?.getDistanceToTrackEdge?.(x, z);
    if (Number.isFinite(trackEdgeDist)) best = Math.min(best, Math.max(0, trackEdgeDist));

    if (this._isPitServiceCorridor(x, z, 10)) return 0;
    return best <= paddingMeters ? best : Infinity;
}
