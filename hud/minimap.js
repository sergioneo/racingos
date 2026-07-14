/** hud/minimap.js — mini-map build/draw/project (HUDManager mixin, verbatim). */

export function _ensureMiniMap() {
    if (this.miniMapCanvas) return this.miniMapCanvas;

    const panel = document.createElement('div');
    panel.id = 'race-minimap';
    panel.style.cssText = [
      'position:fixed',
      'left:20px',
      'bottom:20px',
      'z-index:175',
      'width:150px',
      'height:150px',
      'pointer-events:none',
      'display:none',
    ].join(';');

    const canvas = document.createElement('canvas');
    canvas.id = 'race-minimap-canvas';
    canvas.style.cssText = 'width:100%;height:100%;display:block;filter:drop-shadow(0 2px 2px rgba(0,0,0,0.75));';
    panel.appendChild(canvas);
    document.body.appendChild(panel);

    this.miniMapPanel = panel;
    this.miniMapCanvas = canvas;
    this.miniMapCtx = canvas.getContext('2d');
    return canvas;
}

export function _getMiniMapTrackPoints() {
    const g = this.game;
    const source = g.track?.worldCenterline?.length
      ? g.track.worldCenterline
      : g.track?.points?.map(point => ({ x: point.x, z: -point.z }));
    if (!source || source.length < 2) return null;

    const key = `${g.selectedTrack?.id || 'track'}:${source.length}`;
    if (this._miniMapTrackKey === key && this._miniMapTrackPoints) {
      return this._miniMapTrackPoints;
    }

    const points = source
      .filter(point => Number.isFinite(point.x) && Number.isFinite(point.z))
      .map(point => ({ x: point.x, z: point.z }));
    if (points.length < 2) return null;

    this._miniMapTrackKey = key;
    this._miniMapTrackPoints = points;
    return points;
}

export function _projectMiniMapPoint(point, origin, angle, center, scale) {
    const dx = point.x - origin.x;
    const dz = point.z - origin.z;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const right = -dx * sinA + dz * cosA;
    const forward = dx * cosA + dz * sinA;
    return {
      x: center + right * scale,
      y: center - forward * scale,
    };
}

export function _drawMiniMapTriangle(ctx, x, y, heading, size, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(heading);
    ctx.beginPath();
    ctx.moveTo(0, -size);
    ctx.lineTo(size * 0.72, size * 0.85);
    ctx.lineTo(0, size * 0.45);
    ctx.lineTo(-size * 0.72, size * 0.85);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
}

export function _getMiniMapYellowMarkers() {
    const g = this.game;
    const yellowState = g.flagController?.getYellowState?.();
    const racingLine = g.racingLine;
    if (!yellowState || yellowState.type !== 'local' || !racingLine?.waypoints?.length) return [];

    if (yellowState.incidentLocation) {
      return [{ x: yellowState.incidentLocation.x, z: yellowState.incidentLocation.z }];
    }

    const totalLength = racingLine.totalLength || 1;
    const zoneCount = Math.max(12, Math.round(totalLength / 250));
    const distances = racingLine.cumulativeDistances || [];
    const markers = [];

    for (const zone of yellowState.sectors || []) {
      const targetDistance = ((zone + 0.5) / zoneCount) * totalLength;
      let bestIdx = 0;
      let bestDelta = Infinity;
      for (let i = 0; i < distances.length; i++) {
        const delta = Math.abs((distances[i] || 0) - targetDistance);
        if (delta < bestDelta) {
          bestDelta = delta;
          bestIdx = i;
        }
      }
      const waypoint = racingLine.waypoints[bestIdx];
      if (waypoint) markers.push({ x: waypoint.x, z: waypoint.z });
    }

    return markers;
}

export function updateMiniMap() {
    const g = this.game;
    const canvas = this._ensureMiniMap();
    const ctx = this.miniMapCtx;
    const playerCar = g.spectatorMode
      ? (g.getCameraTargetCar?.() || g.aiCars?.[0]?.physics || g.car)
      : g.car;
    const trackPoints = this._getMiniMapTrackPoints();
    const visible = !!(
      ctx &&
      playerCar?.position &&
      trackPoints &&
      !['idle'].includes(g.lapState)
    );

    if (!visible) {
      if (this.miniMapPanel) this.miniMapPanel.style.display = 'none';
      return;
    }

    this.miniMapPanel.style.display = 'block';

    const cssSize = 150;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelSize = Math.round(cssSize * dpr);
    if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
      canvas.width = pixelSize;
      canvas.height = pixelSize;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const center = cssSize / 2;
    const scale = (cssSize - 18) / 200;
    const origin = playerCar.position;
    const angle = playerCar.angle || 0;

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cssSize, cssSize);
    ctx.clip();

    ctx.strokeStyle = 'rgba(0,0,0,0.68)';
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    trackPoints.forEach((point, index) => {
      const projected = this._projectMiniMapPoint(point, origin, angle, center, scale);
      if (index === 0) ctx.moveTo(projected.x, projected.y);
      else ctx.lineTo(projected.x, projected.y);
    });
    ctx.closePath();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(238,244,242,0.96)';
    ctx.lineWidth = 8.5;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(244,67,54,0.88)';
    ctx.lineWidth = 5.5;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,145,43,0.86)';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    const yellowMarkers = this._getMiniMapYellowMarkers();
    if (yellowMarkers.length > 0) {
      const pulse = 0.65 + Math.sin(performance.now() * 0.008) * 0.25;
      for (const marker of yellowMarkers) {
        const projected = this._projectMiniMapPoint(marker, origin, angle, center, scale);
        ctx.beginPath();
        ctx.fillStyle = `rgba(244,194,13,${pulse})`;
        ctx.arc(projected.x, projected.y, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.8)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    const aiCars = g.aiCars || [];
    for (const aiCar of aiCars) {
      const car = aiCar.physics;
      if (!car?.position || car.clearedFromTrack) continue;
      const projected = this._projectMiniMapPoint(car.position, origin, angle, center, scale);
      const color = aiCar.teamColor
        ? `#${aiCar.teamColor.toString(16).padStart(6, '0')}`
        : '#f4f4f4';
      ctx.beginPath();
      ctx.fillStyle = car.dnf ? '#666' : color;
      ctx.arc(projected.x, projected.y, car.dnf ? 2.3 : 3.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    this._drawMiniMapTriangle(ctx, center, center, 0, 7, '#1f8cff');
    ctx.restore();

    ctx.restore();
}

