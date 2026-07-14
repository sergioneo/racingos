/** hud/damage.js — damage HUD + consequences + engineer panel + tire telemetry (HUDManager mixin, verbatim). */

import { TIRE_COMPOUNDS } from '../physics.js';

export function onManualHudSwitch(newMode) {
    // If user manually switches, cancel any active auto-switch
    if (this._autoSwitchedFrom >= 0) {
      this._autoSwitchedFrom = -1;
      this._autoSwitchTimer = 0;
    }
}

export function _getDamageSnapshot(car) {
    if (!car || !car.components) return null;
    const c = car.components;
    return {
      frontWing: c.frontWing.damage,
      frontWingDetached: c.frontWing.detached,
      nose: c.nose.damage,
      noseDetached: c.nose.detached,
      rearWing: c.rearWing.damage,
      rearWingDetached: c.rearWing.detached,
      floor: c.floor.damage,
      floorDetached: c.floor.detached,
      suspFL: c.suspension.FL.damage,
      suspFR: c.suspension.FR.damage,
      suspRL: c.suspension.RL.damage,
      suspRR: c.suspension.RR.damage,
      suspFLBroken: c.suspension.FL.broken,
      suspFRBroken: c.suspension.FR.broken,
      suspRLBroken: c.suspension.RL.broken,
      suspRRBroken: c.suspension.RR.broken,
      wheelFL: c.wheels.FL.damage,
      wheelFR: c.wheels.FR.damage,
      wheelRL: c.wheels.RL.damage,
      wheelRR: c.wheels.RR.damage,
      wheelFLPunct: c.wheels.FL.punctured,
      wheelFRPunct: c.wheels.FR.punctured,
      wheelRLPunct: c.wheels.RL.punctured,
      wheelRRPunct: c.wheels.RR.punctured,
      wheelFLDetach: c.wheels.FL.detached,
      wheelFRDetach: c.wheels.FR.detached,
      wheelRLDetach: c.wheels.RL.detached,
      wheelRRDetach: c.wheels.RR.detached,
      engine: c.engine.damage,
      ers: c.ers.damage,
      gearbox: c.gearbox.damage,
    };
}

export function _getDamageColor(pct, detached) {
    if (detached) return '#1a1a1a';      // dark/black - destroyed
    if (pct >= 75) return '#ff0000';     // red - critical
    if (pct >= 50) return '#ff8800';     // orange - significant
    if (pct >= 20) return '#ffcc00';     // yellow - moderate
    if (pct >= 5) return '#556600';      // dark yellow-green - minor but felt in handling
    return '#2a2a2a';                     // dark grey - healthy
}

export function updateDamageHud() {
    const car = this.game.car;
    if (!car || !car.components) return;

    const now = performance.now();
    const c = car.components;

    // --- Auto-switch logic ---
    const snapshot = this._getDamageSnapshot(car);
    if (this._prevDamageSnapshot) {
      const prev = this._prevDamageSnapshot;
      let significantChange = false;

      // Check all numeric damage values for threshold crossing or large delta
      const keys = [
        'frontWing', 'nose', 'rearWing', 'floor',
        'suspFL', 'suspFR', 'suspRL', 'suspRR',
        'wheelFL', 'wheelFR', 'wheelRL', 'wheelRR',
        'engine', 'ers', 'gearbox'
      ];
      for (const key of keys) {
        const cur = snapshot[key];
        const old = prev[key];
        const delta = cur - old;
        // Significant if: crossed above 15% threshold or changed by more than 5%
        if (delta > 5 || (cur >= 15 && old < 15)) {
          significantChange = true;
          break;
        }
      }

      // Also check for newly broken/detached/punctured
      const boolKeys = [
        'frontWingDetached', 'noseDetached', 'rearWingDetached', 'floorDetached',
        'suspFLBroken', 'suspFRBroken', 'suspRLBroken', 'suspRRBroken',
        'wheelFLPunct', 'wheelFRPunct', 'wheelRLPunct', 'wheelRRPunct',
        'wheelFLDetach', 'wheelFRDetach', 'wheelRLDetach', 'wheelRRDetach',
      ];
      for (const key of boolKeys) {
        if (snapshot[key] && !prev[key]) {
          significantChange = true;
          break;
        }
      }

      if (significantChange) {
        if (this.game.hudMode !== 4 && this._autoSwitchCooldown <= 0) {
          // Auto-switch to damage mode
          this._autoSwitchedFrom = this.game.hudMode;
          this.game.hudMode = 4;
          this._autoSwitchTimer = 4000; // 4 seconds
          this._autoSwitchCooldown = 2000; // 2 second cooldown before next auto-switch
          this.updateVisibility();
        } else if (this._autoSwitchedFrom >= 0) {
          // Already auto-switched; extend the timer on new damage
          this._autoSwitchTimer = 4000;
        }
      }
    }
    this._prevDamageSnapshot = snapshot;

    // Tick down timers (assume ~16ms per frame)
    const dt = 16;
    if (this._autoSwitchCooldown > 0) {
      this._autoSwitchCooldown -= dt;
    }
    if (this._autoSwitchTimer > 0) {
      this._autoSwitchTimer -= dt;
      if (this._autoSwitchTimer <= 0 && this._autoSwitchedFrom >= 0) {
        // Revert to user's previous mode
        this.game.hudMode = this._autoSwitchedFrom;
        this._autoSwitchedFrom = -1;
        this.updateVisibility();
      }
    }

    // --- Update damage visualization (only if mode 4 is visible) ---
    if (this.game.hudMode !== 4) return;

    // Layer 1: Individual component visualization using SVG
    
    // Aerodynamic components
    if (this.dmgFrontWingLeft) {
      this.dmgFrontWingLeft.setAttribute('fill', this._getDamageColor(c.frontWing.damage, c.frontWing.detached));
    }
    if (this.dmgFrontWingRight) {
      this.dmgFrontWingRight.setAttribute('fill', this._getDamageColor(c.frontWing.damage, c.frontWing.detached));
    }
    if (this.dmgRearWing) {
      this.dmgRearWing.setAttribute('fill', this._getDamageColor(c.rearWing.damage, c.rearWing.detached));
    }
    if (this.dmgFloor) {
      this.dmgFloor.setAttribute('fill', this._getDamageColor(c.floor.damage, c.floor.detached));
    }
    if (this.dmgNose) {
      this.dmgNose.setAttribute('fill', this._getDamageColor(c.nose.damage, c.nose.detached));
    }
    
    // Sidepods (aggregate from floor and side damage)
    if (this.dmgSidepodLeft) {
      const leftDamage = Math.max(c.floor.damage * 0.5, c.suspension.FL.damage * 0.3, c.suspension.RL.damage * 0.3);
      this.dmgSidepodLeft.setAttribute('fill', this._getDamageColor(leftDamage, false));
    }
    if (this.dmgSidepodRight) {
      const rightDamage = Math.max(c.floor.damage * 0.5, c.suspension.FR.damage * 0.3, c.suspension.RR.damage * 0.3);
      this.dmgSidepodRight.setAttribute('fill', this._getDamageColor(rightDamage, false));
    }
    
    // Wheels (individual)
    if (this.dmgWheelFL) {
      this.dmgWheelFL.setAttribute('fill', this._getDamageColor(c.wheels.FL.damage, c.wheels.FL.detached));
      this.dmgWheelFL.setAttribute('stroke', c.wheels.FL.punctured ? '#ff0000' : '#3a3a3a');
      this.dmgWheelFL.setAttribute('stroke-width', c.wheels.FL.punctured ? '2' : '1');
    }
    if (this.dmgWheelFR) {
      this.dmgWheelFR.setAttribute('fill', this._getDamageColor(c.wheels.FR.damage, c.wheels.FR.detached));
      this.dmgWheelFR.setAttribute('stroke', c.wheels.FR.punctured ? '#ff0000' : '#3a3a3a');
      this.dmgWheelFR.setAttribute('stroke-width', c.wheels.FR.punctured ? '2' : '1');
    }
    if (this.dmgWheelRL) {
      this.dmgWheelRL.setAttribute('fill', this._getDamageColor(c.wheels.RL.damage, c.wheels.RL.detached));
      this.dmgWheelRL.setAttribute('stroke', c.wheels.RL.punctured ? '#ff0000' : '#3a3a3a');
      this.dmgWheelRL.setAttribute('stroke-width', c.wheels.RL.punctured ? '2' : '1');
    }
    if (this.dmgWheelRR) {
      this.dmgWheelRR.setAttribute('fill', this._getDamageColor(c.wheels.RR.damage, c.wheels.RR.detached));
      this.dmgWheelRR.setAttribute('stroke', c.wheels.RR.punctured ? '#ff0000' : '#3a3a3a');
      this.dmgWheelRR.setAttribute('stroke-width', c.wheels.RR.punctured ? '2' : '1');
    }
    
    // Suspension (individual corners)
    if (this.dmgSuspFL) {
      this.dmgSuspFL.setAttribute('fill', this._getDamageColor(c.suspension.FL.damage, c.suspension.FL.broken));
    }
    if (this.dmgSuspFR) {
      this.dmgSuspFR.setAttribute('fill', this._getDamageColor(c.suspension.FR.damage, c.suspension.FR.broken));
    }
    if (this.dmgSuspRL) {
      this.dmgSuspRL.setAttribute('fill', this._getDamageColor(c.suspension.RL.damage, c.suspension.RL.broken));
    }
    if (this.dmgSuspRR) {
      this.dmgSuspRR.setAttribute('fill', this._getDamageColor(c.suspension.RR.damage, c.suspension.RR.broken));
    }
    
    // Power Unit components
    if (this.dmgEngine) {
      this.dmgEngine.setAttribute('fill', this._getDamageColor(c.engine.damage, false));
    }
    if (this.dmgErs) {
      this.dmgErs.setAttribute('fill', this._getDamageColor(c.ers.damage, false));
    }
    if (this.dmgGearbox) {
      this.dmgGearbox.setAttribute('fill', this._getDamageColor(c.gearbox.damage, false));
    }
    
    // Halo
    if (this.dmgHalo) {
      this.dmgHalo.setAttribute('stroke', this._getDamageColor(c.halo.damage, c.halo.compromised));
    }
    
    // Status icons for punctures and broken suspension
    if (this.iconWheelFL) {
      this.iconWheelFL.setAttribute('display', c.wheels.FL.punctured ? 'block' : 'none');
    }
    if (this.iconWheelFR) {
      this.iconWheelFR.setAttribute('display', c.wheels.FR.punctured ? 'block' : 'none');
    }
    if (this.iconWheelRL) {
      this.iconWheelRL.setAttribute('display', c.wheels.RL.punctured ? 'block' : 'none');
    }
    if (this.iconWheelRR) {
      this.iconWheelRR.setAttribute('display', c.wheels.RR.punctured ? 'block' : 'none');
    }
    if (this.iconSuspFL) {
      this.iconSuspFL.setAttribute('display', c.suspension.FL.broken ? 'block' : 'none');
    }
    if (this.iconSuspFR) {
      this.iconSuspFR.setAttribute('display', c.suspension.FR.broken ? 'block' : 'none');
    }
    if (this.iconSuspRL) {
      this.iconSuspRL.setAttribute('display', c.suspension.RL.broken ? 'block' : 'none');
    }
    if (this.iconSuspRR) {
      this.iconSuspRR.setAttribute('display', c.suspension.RR.broken ? 'block' : 'none');
    }

    // Overall damage display
    if (this.dmgOverall) {
      const overall = Math.round(car.damage || 0);
      this.dmgOverall.textContent = `${overall}%`;
      if (overall >= 75) {
        this.dmgOverall.style.color = '#ff0000';
      } else if (overall >= 50) {
        this.dmgOverall.style.color = '#ff8800';
      } else if (overall >= 20) {
        this.dmgOverall.style.color = '#ffcc00';
      } else {
        this.dmgOverall.style.color = '#666';
      }
    }
    
    // Layer 3: Damage consequences
    this._updateDamageConsequences(car);
}

export function _updateDamageConsequences(car) {
    if (!this.dmgConsequences || !car || !car.components) return;
    
    const c = car.components;
    const consequences = [];
    
    // Front wing damage
    if (c.frontWing.detached) {
      consequences.push('SEVERE UNDERSTEER - Pit for wing');
    } else if (c.frontWing.damage > 30) {
      consequences.push('Understeer + front aero loss');
    } else if (c.frontWing.damage > 15) {
      consequences.push('Mild understeer');
    }
    
    // Rear wing damage
    if (c.rearWing.detached) {
      consequences.push('CRITICAL OVERSTEER - High speed danger');
    } else if (c.rearWing.damage > 30) {
      consequences.push('Rear instability + drag increase');
    } else if (c.rearWing.damage > 15) {
      consequences.push('Reduced rear downforce');
    }
    
    // Floor damage
    if (c.floor.detached) {
      consequences.push('MAJOR AERO LOSS - Car undriveable');
    } else if (c.floor.damage > 40) {
      consequences.push('Global downforce loss');
    } else if (c.floor.damage > 20) {
      consequences.push('Reduced overall grip');
    }
    
    // Nose damage
    if (c.nose.damage > 50) {
      consequences.push('Front aero compromised');
    }
    
    // Suspension damage (check each corner)
    const brokenSusp = [];
    if (c.suspension.FL.broken) brokenSusp.push('FL');
    if (c.suspension.FR.broken) brokenSusp.push('FR');
    if (c.suspension.RL.broken) brokenSusp.push('RL');
    if (c.suspension.RR.broken) brokenSusp.push('RR');
    if (brokenSusp.length > 0) {
      consequences.push(`Suspension broken: ${brokenSusp.join(', ')} - Pulling`);
    } else {
      const highSuspDamage = [];
      if (c.suspension.FL.damage > 60) highSuspDamage.push('FL');
      if (c.suspension.FR.damage > 60) highSuspDamage.push('FR');
      if (c.suspension.RL.damage > 60) highSuspDamage.push('RL');
      if (c.suspension.RR.damage > 60) highSuspDamage.push('RR');
      if (highSuspDamage.length > 0) {
        consequences.push(`Suspension wear: ${highSuspDamage.join(', ')}`);
      }
    }
    
    // Wheel punctures
    const punctures = [];
    if (c.wheels.FL.punctured) punctures.push('FL');
    if (c.wheels.FR.punctured) punctures.push('FR');
    if (c.wheels.RL.punctured) punctures.push('RL');
    if (c.wheels.RR.punctured) punctures.push('RR');
    if (punctures.length > 0) {
      consequences.push(`PUNCTURE ${punctures.join(', ')} - Limp to pits`);
    }
    
    // Wheel detached (race ending)
    if (c.wheels.FL.detached || c.wheels.FR.detached || c.wheels.RL.detached || c.wheels.RR.detached) {
      consequences.push('WHEEL LOSS - Car retired');
    }
    
    // Engine damage
    if (c.engine.damage > 40) {
      const powerLoss = Math.round((c.engine.powerLoss || 0) * 100);
      consequences.push(`Engine power loss: -${powerLoss}%`);
    } else if (c.engine.damage > 20) {
      consequences.push('Engine performance reduced');
    }
    
    // ERS damage
    if (c.ers.damage > 40) {
      consequences.push('ERS deployment reduced');
    } else if (c.ers.damage > 20) {
      const eff = Math.round((c.ers.efficiency || 1) * 100);
      consequences.push(`ERS efficiency: ${eff}%`);
    }
    
    // Gearbox damage
    if (c.gearbox.damage > 60) {
      consequences.push('GEARBOX ISSUE - Shift problems');
    } else if (c.gearbox.damage > 30) {
      const delay = Math.round(c.gearbox.shiftDelay || 0);
      if (delay > 50) {
        consequences.push(`Slow shifts (+${delay}ms)`);
      }
    }
    
    // Halo damage
    if (c.halo.compromised) {
      consequences.push('Halo compromised - Safety risk');
    }
    
    // Display top 3 most critical consequences
    const displayText = consequences.slice(0, 3).join(' • ');
    this.dmgConsequences.textContent = displayText || 'No significant damage';
    this.dmgConsequences.style.color = consequences.length > 0 ? '#ffaa00' : '#666';
}

export function updateEngineerPanel() {
    const car = this.game.car;
    if (!car || !car.components || this.game.hudMode !== 5) return;
    
    const c = car.components;
    
    // Aerodynamic
    if (this.engFrontWing) {
      this.engFrontWing.textContent = `Front Wing: ${Math.round(c.frontWing.damage)}% damage, detached: ${c.frontWing.detached}`;
      this.engFrontWing.style.color = c.frontWing.damage > 50 ? '#ff8800' : c.frontWing.damage > 20 ? '#ffcc00' : '#ccc';
    }
    if (this.engRearWing) {
      this.engRearWing.textContent = `Rear Wing: ${Math.round(c.rearWing.damage)}% damage, detached: ${c.rearWing.detached}`;
      this.engRearWing.style.color = c.rearWing.damage > 50 ? '#ff8800' : c.rearWing.damage > 20 ? '#ffcc00' : '#ccc';
    }
    if (this.engFloor) {
      this.engFloor.textContent = `Floor: ${Math.round(c.floor.damage)}% damage, detached: ${c.floor.detached}`;
      this.engFloor.style.color = c.floor.damage > 50 ? '#ff8800' : c.floor.damage > 20 ? '#ffcc00' : '#ccc';
    }
    if (this.engNose) {
      this.engNose.textContent = `Nose: ${Math.round(c.nose.damage)}% damage, detached: ${c.nose.detached}`;
      this.engNose.style.color = c.nose.damage > 50 ? '#ff8800' : c.nose.damage > 20 ? '#ffcc00' : '#ccc';
    }
    
    // Suspension
    if (this.engSuspFL) {
      this.engSuspFL.textContent = `Suspension FL: ${Math.round(c.suspension.FL.damage)}% damage, broken: ${c.suspension.FL.broken}`;
      this.engSuspFL.style.color = c.suspension.FL.broken ? '#ff0000' : c.suspension.FL.damage > 50 ? '#ff8800' : '#ccc';
    }
    if (this.engSuspFR) {
      this.engSuspFR.textContent = `Suspension FR: ${Math.round(c.suspension.FR.damage)}% damage, broken: ${c.suspension.FR.broken}`;
      this.engSuspFR.style.color = c.suspension.FR.broken ? '#ff0000' : c.suspension.FR.damage > 50 ? '#ff8800' : '#ccc';
    }
    if (this.engSuspRL) {
      this.engSuspRL.textContent = `Suspension RL: ${Math.round(c.suspension.RL.damage)}% damage, broken: ${c.suspension.RL.broken}`;
      this.engSuspRL.style.color = c.suspension.RL.broken ? '#ff0000' : c.suspension.RL.damage > 50 ? '#ff8800' : '#ccc';
    }
    if (this.engSuspRR) {
      this.engSuspRR.textContent = `Suspension RR: ${Math.round(c.suspension.RR.damage)}% damage, broken: ${c.suspension.RR.broken}`;
      this.engSuspRR.style.color = c.suspension.RR.broken ? '#ff0000' : c.suspension.RR.damage > 50 ? '#ff8800' : '#ccc';
    }
    
    // Wheels
    if (this.engWheelFL) {
      this.engWheelFL.textContent = `Wheel FL: ${Math.round(c.wheels.FL.damage)}% damage, punctured: ${c.wheels.FL.punctured}, detached: ${c.wheels.FL.detached}`;
      this.engWheelFL.style.color = c.wheels.FL.punctured || c.wheels.FL.detached ? '#ff0000' : c.wheels.FL.damage > 30 ? '#ff8800' : '#ccc';
    }
    if (this.engWheelFR) {
      this.engWheelFR.textContent = `Wheel FR: ${Math.round(c.wheels.FR.damage)}% damage, punctured: ${c.wheels.FR.punctured}, detached: ${c.wheels.FR.detached}`;
      this.engWheelFR.style.color = c.wheels.FR.punctured || c.wheels.FR.detached ? '#ff0000' : c.wheels.FR.damage > 30 ? '#ff8800' : '#ccc';
    }
    if (this.engWheelRL) {
      this.engWheelRL.textContent = `Wheel RL: ${Math.round(c.wheels.RL.damage)}% damage, punctured: ${c.wheels.RL.punctured}, detached: ${c.wheels.RL.detached}`;
      this.engWheelRL.style.color = c.wheels.RL.punctured || c.wheels.RL.detached ? '#ff0000' : c.wheels.RL.damage > 30 ? '#ff8800' : '#ccc';
    }
    if (this.engWheelRR) {
      this.engWheelRR.textContent = `Wheel RR: ${Math.round(c.wheels.RR.damage)}% damage, punctured: ${c.wheels.RR.punctured}, detached: ${c.wheels.RR.detached}`;
      this.engWheelRR.style.color = c.wheels.RR.punctured || c.wheels.RR.detached ? '#ff0000' : c.wheels.RR.damage > 30 ? '#ff8800' : '#ccc';
    }
    
    // Power Unit
    if (this.engEngine) {
      this.engEngine.textContent = `Engine: ${Math.round(c.engine.damage)}% damage, powerLoss: ${(c.engine.powerLoss || 0).toFixed(2)}`;
      this.engEngine.style.color = c.engine.damage > 40 ? '#ff8800' : c.engine.damage > 20 ? '#ffcc00' : '#ccc';
    }
    if (this.engErs) {
      this.engErs.textContent = `ERS: ${Math.round(c.ers.damage)}% damage, efficiency: ${(c.ers.efficiency || 1).toFixed(2)}`;
      this.engErs.style.color = c.ers.damage > 40 ? '#ff8800' : c.ers.damage > 20 ? '#ffcc00' : '#ccc';
    }
    if (this.engGearbox) {
      this.engGearbox.textContent = `Gearbox: ${Math.round(c.gearbox.damage)}% damage, shiftDelay: ${Math.round(c.gearbox.shiftDelay || 0)}ms`;
      this.engGearbox.style.color = c.gearbox.damage > 40 ? '#ff8800' : c.gearbox.damage > 20 ? '#ffcc00' : '#ccc';
    }
    
    // Structural
    if (this.engHalo) {
      this.engHalo.textContent = `Halo: ${Math.round(c.halo.damage)}% damage, compromised: ${c.halo.compromised}`;
      this.engHalo.style.color = c.halo.compromised ? '#ff0000' : c.halo.damage > 30 ? '#ff8800' : '#ccc';
    }
    if (this.engChassis) {
      this.engChassis.textContent = `Chassis: ${Math.round(c.chassis.damage)}% damage, integrity: ${(c.chassis.integrity || 1).toFixed(2)}`;
      this.engChassis.style.color = c.chassis.damage > 40 ? '#ff8800' : c.chassis.damage > 20 ? '#ffcc00' : '#ccc';
    }
}

export function updateTelemetry() {
    const car = this.game.car;
    if (!car || !car.tireTemp || !car.tireWear) return;

    const tires = ['fl', 'fr', 'rl', 'rr'];
    const compound = TIRE_COMPOUNDS[car.tireCompound] || TIRE_COMPOUNDS.MEDIUM;

    for (let i = 0; i < 4; i++) {
      const tempEl = document.getElementById(`temp-${tires[i]}`);
      const wearEl = document.getElementById(`wear-${tires[i]}`);
      const boxEl = document.getElementById(`tire-${tires[i]}`);

      if (tempEl) {
        const temp = Math.round(car.tireTemp[i]);
        tempEl.textContent = temp + '°';

        const tempDiff = Math.abs(temp - compound.optimalTemp);
        if (tempDiff < 10) {
          tempEl.style.color = '#00ff00';
        } else if (tempDiff < compound.tempWindow) {
          tempEl.style.color = '#ffff00';
        } else if (temp < compound.optimalTemp) {
          tempEl.style.color = '#0088ff';
        } else {
          tempEl.style.color = '#ff0000';
        }
      }

      if (wearEl) {
        const wear = Math.round(car.tireWear[i]);
        wearEl.textContent = wear + '%';
        wearEl.style.color = wear > 70 ? '#ff0000' : wear > 40 ? '#ffaa00' : '#888';
      }

      if (boxEl) {
        const wear = car.tireWear[i];
        if (wear > 80) {
          boxEl.style.borderColor = '#ff0000';
          boxEl.style.background = 'rgba(255, 0, 0, 0.1)';
        } else if (wear > 50) {
          boxEl.style.borderColor = '#ffaa00';
          boxEl.style.background = 'rgba(255, 170, 0, 0.05)';
        } else {
          boxEl.style.borderColor = '#2a2a2a';
          boxEl.style.background = '#1a1a1a';
        }
      }
    }
}

