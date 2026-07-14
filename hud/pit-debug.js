/** hud/pit-debug.js — pit debug raycast + pit/penalty status (HUDManager mixin, verbatim). */

import * as THREE from 'three';

export function updatePitDebug() {
    const debugEl = document.getElementById('pit-debug-readout');
    if (!debugEl || this.game.hudMode !== 6) return;

    this._pitDebugCounter++;
    if (this._pitDebugCounter % 8 !== 0) return;

    const car = this.game.car;
    const track = this.game.track;
    if (!car || !track) {
      debugEl.textContent = 'Pit debug unavailable';
      return;
    }
    const pitLane = track?.pitLane;

    const x = car.position.x;
    const z = car.position.z;
    const detectorSurface = track.getSurfaceAt ? track.getSurfaceAt(x, z) : 'unknown';
    const effectiveSurface = this.game.currentSurface || detectorSurface;
    const pitInfo = pitLane?.getDebugInfo ? pitLane.getDebugInfo(x, z) : null;
    const onTrack = track.isOnTrack ? track.isOnTrack(x, z) : false;
    const renderedHits = this.getRenderedSurfaceHitsAt(x, z, 5);
    const renderedSurface = renderedHits[0] || null;
    const renderedLine = renderedSurface
      ? `visual ${renderedSurface.kind}  ${renderedSurface.color || 'no-color'}  y ${renderedSurface.y.toFixed(3)}  tex ${renderedSurface.texture || 'none'}`
      : 'visual untagged/none';
    const renderedStack = renderedHits.length > 1
      ? renderedHits
        .map((surface, index) => `hit${index + 1} ${surface.kind}  y ${surface.y.toFixed(3)}  ${surface.color || 'no-color'}`)
        .join('\n')
      : null;
    const renderedMeta = renderedSurface
      ? [
          renderedSurface.meshName ? `mesh ${renderedSurface.meshName}` : null,
          renderedSurface.parentName ? `parent ${renderedSurface.parentName}` : null,
          renderedSurface.geometry ? `geom ${renderedSurface.geometry}` : null,
          renderedSurface.material ? `mat ${renderedSurface.material}` : null,
          renderedSurface.bounds ? `size ${renderedSurface.bounds}` : null,
          renderedSurface.source && renderedSurface.source !== 'unknown' ? `src ${renderedSurface.source}` : null,
        ].filter(Boolean).join('\n')
      : null;

    if (!pitInfo) {
      debugEl.textContent = `x ${x.toFixed(1)}  z ${z.toFixed(1)}\nraw ${detectorSurface}  effective ${effectiveSurface}\nonTrack ${onTrack}\n${renderedLine}${renderedMeta ? `\n${renderedMeta}` : ''}${renderedStack ? `\n${renderedStack}` : ''}`;
      return;
    }

    const lane = pitInfo.insideRenderedSurface
      ? (Math.abs(pitInfo.lateral) > pitInfo.fastLaneHalfWidth ? 'SLOW/SERVICE' : 'FAST')
      : 'OUTSIDE_RENDERED_PIT';
    const zone = pitLane.isInPitEntry(x, z) ? 'ENTRY' : pitLane.isInPitExit(x, z) ? 'EXIT' : pitLane.isInPitLane(x, z) ? 'LANE' : 'OUT';

    debugEl.textContent = [
      `x ${x.toFixed(1)}  z ${z.toFixed(1)}  zone ${zone}`,
      `raw ${detectorSurface}  effective ${effectiveSurface}  onTrack ${onTrack}`,
      `pit d ${pitInfo.distanceAlong.toFixed(1)} / ${pitInfo.totalLength.toFixed(1)}  lane ${lane}`,
      `offset ${pitInfo.lateral.toFixed(2)}  centerDist ${pitInfo.centerDistance.toFixed(2)}`,
      `half geom ${pitInfo.geometryHalfWidth.toFixed(2)}  render ${pitInfo.renderHalfWidth.toFixed(2)}  shoulder ${pitInfo.shoulder.toFixed(2)}`,
      `inside geom ${pitInfo.insideGeometry}  rendered ${pitInfo.insideRenderedSurface}`,
      renderedLine,
      ...(renderedMeta ? [renderedMeta] : []),
      ...(renderedStack ? [renderedStack] : []),
    ].join('\n');

    if (this._pitDebugCounter % 64 === 0) {
      console.debug('Pit debug', {
        x,
        z,
          detectorSurface,
          effectiveSurface,
          renderedSurface,
          onTrack,
          zone,
          ...pitInfo,
      });
    }
}

export function getRenderedSurfaceHitsAt(x, z, limit = 1) {
    const scene = this.game.scene;
    if (!scene) return [];

    const candidates = [];
    scene.traverse(obj => {
      if (!obj.visible || !obj.isMesh) return;
      if (this.isDebugRaycastExcluded(obj)) return;
      candidates.push(obj);
    });
    if (candidates.length === 0) return [];

    this._surfaceDebugRaycaster.set(
      new THREE.Vector3(x, 1000, z),
      new THREE.Vector3(0, -1, 0)
    );
    this._surfaceDebugRaycaster.near = 0;
    this._surfaceDebugRaycaster.far = 2000;

    const hits = this._surfaceDebugRaycaster.intersectObjects(candidates, false);
    if (hits.length === 0) return [];

    const results = [];
    const seen = new Set();
    for (const hit of hits) {
      const mesh = hit.object;
      if (seen.has(mesh.uuid)) continue;
      seen.add(mesh.uuid);

      const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      const surface = mesh.userData.renderSurface || {};
      const texture = material?.map?.image?.currentSrc || material?.map?.image?.src || null;
      let bounds = null;
      if (mesh.geometry?.boundingBox || mesh.geometry?.computeBoundingBox) {
        if (!mesh.geometry.boundingBox && mesh.geometry.computeBoundingBox) {
          mesh.geometry.computeBoundingBox();
        }
        const box = mesh.geometry.boundingBox;
        if (box) {
          bounds = `${(box.max.x - box.min.x).toFixed(1)}x${(box.max.y - box.min.y).toFixed(1)}x${(box.max.z - box.min.z).toFixed(1)}`;
        }
      }

      results.push({
        kind: surface.kind || mesh.name || 'untagged_mesh',
        source: surface.source || 'unknown',
        material: material?.name || material?.type || 'unknown',
        color: material?.color ? `#${material.color.getHexString()}` : null,
        texture: texture ? texture.split('/').slice(-2).join('/') : null,
        meshName: mesh.name || null,
        parentName: mesh.parent?.name || mesh.parent?.userData?.subsystem || null,
        geometry: mesh.geometry?.type || null,
        bounds,
        y: hit.point.y,
        distance: hit.distance,
      });

      if (results.length >= limit) break;
    }

    return results;
}

export function isDebugRaycastExcluded(obj) {
    let current = obj;
    while (current) {
      if (current === this.game.carGroup) return true;
      current = current.parent;
    }
    return false;
}

export function updatePitStatus() {
    const pitEl = document.getElementById('hud-pit-status');
    if (!pitEl) return;

    const psm = this.game.pitStopManager;
    if (!psm) { pitEl.style.display = 'none'; return; }

    const state = psm.getState('player');
    if (!state) { pitEl.style.display = 'none'; return; }

    const car = this.game.car;
    const speedKmh = car ? Math.round(Math.abs(car.getSpeedKmh())) : null;
    const overLimit = speedKmh !== null && speedKmh > 80;

    let distanceToBox = null;
    if (car && psm.pitLane) {
      distanceToBox = psm.getDistanceToPitBox('player', car.position.x, car.position.z);
    }

    if (state.pitRequested && state.pitState === 'RACING') {
      pitEl.style.display = 'block';
      pitEl.textContent = `PIT → ${state.newCompound}`;
      pitEl.style.color = '#ff8800';
    } else if (state.pitState === 'PIT_ENTRY') {
      // Braking zone: not yet enforced, but warn if still too fast
      pitEl.style.display = 'block';
      const spd = speedKmh !== null ? `  ${speedKmh} km/h` : '';
      pitEl.textContent = `BRAKE TO 80${spd}`;
      pitEl.style.color = overLimit ? '#ffcc00' : '#ff8800';
    } else if (state.pitState === 'PIT_LANE') {
      // Enforcement zone: over limit is a penalty
      pitEl.style.display = 'block';
      const boxNum = (state.pitBoxIndex || 0) + 1;
      const dist = distanceToBox !== null ? `  ${Math.round(distanceToBox)}m` : '';
      const spd = speedKmh !== null ? `  ${speedKmh} km/h` : '';
      pitEl.textContent = `PIT  80 LIM${spd}  BOX ${boxNum}${dist}`;
      pitEl.style.color = overLimit ? '#ff2200' : '#ff8800';
    } else if (state.pitState === 'STOPPING') {
      pitEl.style.display = 'block';
      const dist = distanceToBox !== null ? ` ${Math.round(distanceToBox)}m` : '';
      const spd = speedKmh !== null ? `  ${speedKmh} km/h` : '';
      pitEl.textContent = `STOPPING${spd}${dist}`;
      pitEl.style.color = overLimit ? '#ff2200' : '#ffcc00';
    } else if (state.pitState === 'STOPPED') {
      const progress = psm.getStopProgress('player');
      const pct = Math.round(progress * 100);
      pitEl.style.display = 'block';
      pitEl.textContent = `TIRE CHANGE ${pct}%`;
      pitEl.style.color = '#00ff00';
    } else if (state.pitState === 'PIT_EXIT') {
      pitEl.style.display = 'block';
      const spd = speedKmh !== null ? `  ${speedKmh} km/h` : '';
      pitEl.textContent = `PIT EXIT  80 LIM${spd}`;
      pitEl.style.color = overLimit ? '#ff2200' : '#ff8800';
    } else {
      pitEl.style.display = 'none';
    }
}

export function updatePenaltyStatus() {
    let el = document.getElementById('hud-penalty-status');
    if (!el) {
      el = document.createElement('div');
      el.id = 'hud-penalty-status';
      el.style.cssText = 'display:none;position:fixed;top:52px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.85);border:1px solid #ff2200;border-radius:6px;padding:5px 14px;font-family:monospace;font-size:13px;font-weight:700;z-index:500;letter-spacing:1px;color:#ff2200;';
      document.body.appendChild(el);
    }

    const stewards = this.game.raceStewards;
    if (!stewards) { el.style.display = 'none'; return; }

    const pendingMs = stewards.getPendingPenaltyMs('player');
    const investigating = stewards.getInvestigating('player');
    const now = performance.now();

    // Track when a new penalty is confirmed so we can auto-hide the banner after 10s.
    // The leaderboard badge provides the persistent reminder.
    if (pendingMs > (this._lastConfirmedPenaltyMs || 0)) {
      this._lastConfirmedPenaltyMs = pendingMs;
      this._penaltyBannerShownAt = now;
    }

    const bannerAge = now - (this._penaltyBannerShownAt || 0);
    const showPenaltyBanner = pendingMs > 0 && bannerAge < 10000;

    if (showPenaltyBanner) {
      el.style.display = 'block';
      el.style.borderColor = '#ff2200';
      el.style.color = '#ff2200';
      el.textContent = `PENALTY  +${pendingMs / 1000}s  APPLIED AT LINE`;
    } else if (investigating.length > 0) {
      el.style.display = 'block';
      el.style.borderColor = '#ffcc00';
      el.style.color = '#ffcc00';
      el.textContent = 'UNDER INVESTIGATION';
    } else {
      el.style.display = 'none';
    }
}

  // Called when the user manually cycles HUD mode (via ; key)
