import * as THREE from 'three';

// Pure mapping from the live ERS energy flow to the steering-LCD status chip.
// Deploy and harvest are mutually exclusive by construction (see
// computeEnergyFlow), so HARV is driven by harvestKW — NOT by a small deployKW,
// which was the original mislabel. A capped on-power deploy (low SOC) reads LIM
// so the driver can see the battery is limiting them.
export function ersStatusLabel({ overtakeActive = false, deployKW = 0, harvestKW = 0, clipping = false } = {}) {
  if (overtakeActive) return { label: 'OT', color: '#ff00ff' };
  if (harvestKW > 0) return { label: 'HARV', color: '#dddd00' };
  if (deployKW > 0) {
    if (clipping) return { label: 'LIM', color: '#ff6600' };
    if (deployKW > 200) return { label: 'DEP+', color: '#00ddff' };
    return { label: 'DEP', color: '#00cc44' };
  }
  return { label: 'OFF', color: '#2a5a2a' };
}

export class SteeringDisplay {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 512;
    this.canvas.height = 512;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;

    this.lcdMesh = null;
    this.ledMeshes = [];
    this.lastDrawTime = 0;
  }

  attach(carModel) {
    const lcdNode = carModel.getObjectByName('STEER_HR_LCD');
    if (lcdNode) {
      lcdNode.traverse((child) => {
        if (child.isMesh) {
          child.material.map = this.texture;
          child.material.emissiveMap = this.texture;
          child.material.emissive = new THREE.Color(1, 1, 1);
          child.material.emissiveIntensity = 1.0;
          child.material.needsUpdate = true;
          this.lcdMesh = child;
        }
      });
    }

    for (let i = 0; i < 15; i++) {
      const ledNode = carModel.getObjectByName('LED_RPM_' + i);
      if (ledNode) {
        ledNode.traverse((child) => {
          if (child.isMesh) {
            child.material = child.material.clone();
            this.ledMeshes.push(child);
          }
        });
      }
    }

    this.drawDisplay({ speed: 0, gear: 1, rpm: 4000, throttle: 0, brake: 0,
      batteryPct: 100, ersDeployKW: 0, overtakeActive: false, aeroMode: 'CORNER' });
    this.texture.needsUpdate = true;
  }

  update(car) {
    if (!this.lcdMesh) return;

    const now = performance.now();
    if (now - this.lastDrawTime < 55) return;
    this.lastDrawTime = now;

    this.drawDisplay({
      speed: Math.round(car.getSpeedKmh()),
      gear: car.gear,
      rpm: car.rpm,
      throttle: car.lastThrottle,
      brake: car.lastBrake,
      batteryPct: car.getBatteryPercent(),
      ersDeployKW: car.ersDeployKW,
      ersHarvestKW: car.ersHarvestKW || 0,
      clipping: car.isClipping ? car.isClipping() : false,
      overtakeActive: car.overtakeActive || car.boostActive,
      aeroMode: car.getAeroMode(),
    });
    this.updateRPMLEDs(car.rpm);
    this.texture.needsUpdate = true;
  }

  drawDisplay({ speed, gear, rpm, throttle, brake, batteryPct, ersDeployKW, ersHarvestKW = 0, clipping = false, overtakeActive, aeroMode }) {
    const ctx = this.ctx;
    const W = 512;
    const H = 512;
    const M = 100;

    ctx.fillStyle = '#0a2a0a';
    ctx.fillRect(0, 0, W, H);

    const iw = W - 2 * M;
    const ih = H - 2 * M;

    this.drawGear(ctx, gear, M, M, iw, ih);
    this.drawSpeed(ctx, speed, M, M, iw, ih);
    this.drawStatusRow(ctx, batteryPct, ersDeployKW, ersHarvestKW, clipping, overtakeActive, aeroMode, M, M, iw, ih);
    this.drawInputBars(ctx, throttle, brake, M, M, iw, ih);
  }

  drawRPMBar(ctx, rpm, mx, my, iw) {
    const barY = my;
    const barH = 24;
    const segCount = 15;
    const gap = 2;
    const segW = (iw - (segCount - 1) * gap) / segCount;
    const rpmFrac = Math.max(0, Math.min(1, (rpm - 4000) / 11000));
    const litCount = Math.ceil(rpmFrac * segCount);

    for (let i = 0; i < segCount; i++) {
      const x = mx + i * (segW + gap);
      const lit = i < litCount;

      let color;
      if (i < 5) color = lit ? '#00dd00' : '#0f2a0f';
      else if (i < 10) color = lit ? '#dddd00' : '#1a1a08';
      else if (i < 13) color = lit ? '#dd0000' : '#1a0808';
      else color = lit ? '#0066ff' : '#08081a';

      ctx.fillStyle = color;
      ctx.fillRect(x, barY, segW, barH);
    }

    ctx.fillStyle = '#2a5a2a';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(Math.round(rpm), mx + iw, barY + barH + 3);
  }

  drawGear(ctx, gear, mx, my, iw, ih) {
    const gearStr = gear === -1 ? 'R' : gear === 0 ? 'N' : String(gear);
    let color;
    if (gear === 0) color = '#00cc00';
    else if (gear === -1) color = '#ffaa00';
    else color = '#ff0000';

    ctx.fillStyle = color;
    ctx.font = 'bold 120px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(gearStr, mx + iw / 2, my + ih * 0.32);
  }

  drawSpeed(ctx, speed, mx, my, iw, ih) {
    ctx.fillStyle = '#bbddbb';
    ctx.font = 'bold 40px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(speed, mx + iw / 2 - 20, my + ih * 0.55);

    ctx.fillStyle = '#4a7a4a';
    ctx.font = '20px monospace';
    ctx.fillText('km/h', mx + iw / 2 + 50, my + ih * 0.55);
  }

  drawStatusRow(ctx, batteryPct, ersDeployKW, ersHarvestKW, clipping, overtakeActive, aeroMode, mx, my, iw, ih) {
    const rowY = my + ih * 0.67;
    const rowH = 20;

    // --- Battery (SOC) bar on the left ---
    const batX = mx;
    const batW = iw * 0.32;
    const batFrac = Math.max(0, Math.min(1, batteryPct / 100));

    ctx.fillStyle = '#2a5a2a';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText('SOC', batX, rowY - 2);

    ctx.fillStyle = '#0f250f';
    ctx.fillRect(batX, rowY, batW, rowH);

    let batColor;
    if (batteryPct < 15) batColor = '#cc0000';
    else if (batteryPct < 40) batColor = '#cc8800';
    else batColor = '#00aacc';

    ctx.fillStyle = batColor;
    ctx.fillRect(batX, rowY, batW * batFrac, rowH);

    ctx.fillStyle = '#cccccc';
    ctx.font = 'bold 13px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(Math.round(batteryPct) + '%', batX + batW / 2, rowY + rowH / 2);

    // --- ERS deploy indicator (center) ---
    const ersX = mx + iw / 2;
    const { label: ersLabel, color: ersColor } = ersStatusLabel({
      overtakeActive,
      deployKW: ersDeployKW,
      harvestKW: ersHarvestKW,
      clipping,
    });

    ctx.fillStyle = '#2a5a2a';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('ERS', ersX, rowY - 2);

    ctx.fillStyle = ersColor;
    ctx.font = 'bold 18px monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(ersLabel, ersX, rowY + rowH / 2);

    // --- ERS/Override indicator (right) ---
    const isOverride = aeroMode === 'STRAIGHT' || overtakeActive;

    ctx.fillStyle = '#2a5a2a';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('ERS', mx + iw, rowY - 2);

    ctx.fillStyle = isOverride ? '#00ddff' : '#2a5a2a';
    ctx.font = 'bold 18px monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(isOverride ? 'OVRD' : 'OFF', mx + iw, rowY + rowH / 2);
  }

  drawInputBars(ctx, throttle, brake, mx, my, iw, ih) {
    const barW = iw * 0.65;
    const barH = 14;
    const startX = mx + 30;
    const thrY = my + ih * 0.82;
    const brkY = my + ih * 0.91;

    ctx.fillStyle = '#2a5a2a';
    ctx.font = 'bold 12px monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('T', mx, thrY + barH / 2);
    ctx.fillText('B', mx, brkY + barH / 2);

    ctx.fillStyle = '#0f250f';
    ctx.fillRect(startX, thrY, barW, barH);
    ctx.fillRect(startX, brkY, barW, barH);

    ctx.fillStyle = '#00cc44';
    ctx.fillRect(startX, thrY, barW * throttle, barH);
    ctx.fillStyle = '#cc2200';
    ctx.fillRect(startX, brkY, barW * brake, barH);

    ctx.fillStyle = '#99cc99';
    ctx.font = '12px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(Math.round(throttle * 100) + '%', startX + barW + 6, thrY + barH / 2);
    ctx.fillText(Math.round(brake * 100) + '%', startX + barW + 6, brkY + barH / 2);
  }

  updateRPMLEDs(rpm) {
    if (this.ledMeshes.length === 0) return;

    const rpmFrac = Math.max(0, Math.min(1, (rpm - 4000) / 11000));
    const litCount = Math.ceil(rpmFrac * this.ledMeshes.length);
    const flashing = rpm > 14200;
    const flashOn = flashing && (Math.floor(performance.now() / 125) % 2 === 0);

    for (let i = 0; i < this.ledMeshes.length; i++) {
      const mat = this.ledMeshes[i].material;

      if (flashing) {
        mat.emissive.setHex(flashOn ? 0x0066ff : 0x000000);
        mat.emissiveIntensity = flashOn ? 2.0 : 0;
        continue;
      }

      const lit = i < litCount;
      let color;
      if (i < 5) color = 0x00dd00;
      else if (i < 10) color = 0xdddd00;
      else if (i < 13) color = 0xdd0000;
      else color = 0x0066ff;

      mat.emissive.setHex(lit ? color : 0x000000);
      mat.emissiveIntensity = lit ? 1.5 : 0;
    }
  }

  dispose() {
    if (this.texture) {
      this.texture.dispose();
      this.texture = null;
    }
    this.lcdMesh = null;
    this.ledMeshes = [];
  }
}
