/**
 * game/loop.js — the per-frame render/sim loop (animate) + terrain-pitch / chassis-vibration
 * helpers, extracted verbatim from game.js, re-installed on Game.prototype via Object.assign.
 * The update ORDER inside animate is load-bearing; body unchanged.
 */

import { Track } from '../track.js';
import { VEHICLE_DYNAMICS } from '../physics.js';
import { CAMERA_MODES } from '../camera.js';
import { PIT_STATES } from '../pit-stop-manager.js';
import { getSpatialAwareness } from '../race/spatial-awareness.js';
import { planAIPitStop, getMandatoryPitPenaltyMs } from '../race/race-strategy.js';
import { SURFACES, OFF_TRACK_SURFACES, isKerbSurface } from '../surface-detection.js';
import { advanceCarPhysics } from '../sim-core/step-car.js';

const SURFACE_ROUGHNESS = {
  asphalt: 0,
  asphalt_runoff: 0.03,
  painted_apron: 0.08,  painted_runoff: 0.08,
  anti_cut_paint: 0.12,
  flat_kerb: 0.30,  sawtooth_kerb: 0.65,  sausage_kerb: 1.0,  kerb: 0.65,
  turf: 0.35,
  grass: 0.50,
  gravel: 1.0,  deep_gravel: 0.80,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

// Whole-car terrain pitch: sample the ground at virtual front/rear axle
// positions along the heading. Applied to the car GROUP (wheels included) as
// rotation.z — group forward is local +X, so +z rotation pitches the nose up,
// and the default XYZ euler order applies it in the body frame before yaw.
// Works on centerline, heightmap, and terrain-patch ground alike, and stays
// correct when driving against the track direction.
const TERRAIN_PITCH_HALF_BASE = 1.7; // ~half the wheelbase, meters
const TERRAIN_PITCH_LIMIT = 0.18;    // rad (~10°) sanity clamp

function getTerrainPitch(track, x, z, angle) {
  if (!track?.getElevationAt) return 0;
  const cosA = Math.cos(angle);
  const sinA = Math.sin(angle);
  const d = TERRAIN_PITCH_HALF_BASE;
  const front = track.getElevationAt(x + cosA * d, z + sinA * d);
  const rear = track.getElevationAt(x - cosA * d, z - sinA * d);
  if (!Number.isFinite(front?.y) || !Number.isFinite(rear?.y)) return 0;
  return clamp(Math.atan2(front.y - rear.y, 2 * d), -TERRAIN_PITCH_LIMIT, TERRAIN_PITCH_LIMIT);
}

// Body-relative dynamic pitch (squat/dive/aero rake) only. Terrain slope is
// handled by getTerrainPitch on the car group so the wheels incline with the
// body — the tight MIN/MAX clamp here exists to keep the body near its wheels
// and must not be asked to express hills.
function getVisualPitch(car) {
  const pitch = VEHICLE_DYNAMICS.VISUAL_PITCH;
  const speedMs = car.getSpeed();
  const downforceRatio = Math.min(1, (speedMs * speedMs) / (pitch.DOWNFORCE_REF_SPEED * pitch.DOWNFORCE_REF_SPEED));
  const downforcePitch = -pitch.DOWNFORCE_AMOUNT * downforceRatio;
  const brakeInput = car.lastBrake || 0;
  const handbrakePitch = car.lastHandbrake ? 0 : 0;
  const accelPitch = pitch.THROTTLE_SQUAT * (car.lastThrottle || 0) - pitch.BRAKE_DIVE * brakeInput - handbrakePitch;
  const rawPitch = downforcePitch + accelPitch;
  const handbrakeFlatten = car.lastHandbrake ? 0.35 : 1;
  const visualImpact = clamp(car.visualImpactPitch || 0, -0.035, 0.035);

  return clamp(rawPitch * handbrakeFlatten, pitch.MIN * handbrakeFlatten, pitch.MAX * handbrakeFlatten) + visualImpact;
}

function getChassisVibration(car, roughness, time) {
  const speedMs = car.getSpeed();
  const motion = clamp((speedMs - 3) / 25, 0, 1);
  const lateralG = Math.abs((car.angularVelocity || 0) * speedMs) / 9.81;
  const cornerLoad = clamp((lateralG - 0.6) / 2.8, 0, 1);
  const slipLoad = clamp(((car._bodySlipAngle || 0) - 0.025) / 0.16, 0, 1);
  const roadAmp = motion * (0.00045 + cornerLoad * 0.00075 + slipLoad * 0.0012);
  const surfaceAmp = roughness * Math.min(1, speedMs / 20) * 0.008;
  const roadFreq = 47 + motion * 11 + cornerLoad * 6;
  const surfaceFreq = roughness > 0.7 ? 44 : 27;

  return {
    heave:
      (Math.sin(time * roadFreq) * 0.58 + Math.sin(time * roadFreq * 1.79 + 1.7) * 0.42) * roadAmp +
      (Math.sin(time * surfaceFreq) * 0.6 + Math.sin(time * surfaceFreq * 1.83 + 1.7) * 0.4) * surfaceAmp,
    pitch:
      (Math.sin(time * roadFreq * 0.93 + 0.5) * 0.55 + Math.sin(time * roadFreq * 1.37 + 2.1) * 0.45) * roadAmp * 0.45 +
      (Math.sin(time * surfaceFreq * 0.91 + 0.5) * 0.6 + Math.sin(time * surfaceFreq * 1.4 + 2.1) * 0.4) * surfaceAmp * 0.4,
    roll:
      (Math.sin(time * roadFreq * 0.81 + 2.8) * 0.6 + Math.sin(time * roadFreq * 1.51 + 0.9) * 0.4) * roadAmp * cornerLoad * 0.35,
  };
}

export function animate(time) {
    if (this.disposed || !this.isActiveGame()) return;
    this.animationId = requestAnimationFrame((t) => this.animate(t));

    const frameStartMs = performance.now();
    let playerMs = 0;
    let aiMs = 0;
    let uiMs = 0;
    let renderMs = 0;

    const dt = Math.min(0.02, (time - (this.lastTime || time)) / 1000);
    this.lastTime = time;
    this.frameCount = (this.frameCount || 0) + 1;

    // Always update input to catch pause toggle
    const inputs = this.input.update(dt);

    // Skip game updates if paused (but still render)
    if (this.isPaused) {
      // Still render the scene
      const renderStartMs = performance.now();
      this.renderer.render(this.scene, this.camera);
      renderMs = performance.now() - renderStartMs;
      this.performanceTimingSnapshot = {
        frameMs: +(performance.now() - frameStartMs).toFixed(3),
        simulationMs: 0,
        playerMs: 0,
        aiMs: 0,
        uiMs: 0,
        renderMs: +renderMs.toFixed(3),
      };
      return;
    }

    if (dt > 0) {
      const simulationStartMs = performance.now();
      const playerActive = !this.spectatorMode;
      const playerInputs = playerActive ? { ...inputs } : {};
      if (playerActive && this.pitStopManager) {
        const pitState = this.pitStopManager.getState('player')?.pitState;
        if (pitState === PIT_STATES.STOPPED) {
          playerInputs.throttle = 0;
          playerInputs.brake = 1;
          playerInputs.handbrake = false;
        }
      }

      if (playerActive && this.car.isDestroyed && !this.car.isWrecked) {
        this.raceManager.showCrashScreen();
        return;
      }

      // Check for player DNF
      if (playerActive && this.car.checkDNFStatus(this.playerLapCount)) {
        console.warn(`*** PLAYER DNF *** - ${this.car.dnfReason} on lap ${this.car.dnfLap}`);
        // Record DNF time for delayed screen display
        this.playerDnfTime = performance.now();
        // Stop the car gradually
        this.car.velocity.multiplyScalar(0.5);
      }
      
      // If player DNF, handle retirement with delay before showing screen
      if (playerActive && this.car.dnf) {
        // Car is retired - drastically reduce power and grip
        this.car.performanceMultiplier = 0.1;
        
        // Show DNF screen after 3 seconds to let player see the crash
        if (this.playerDnfTime && performance.now() - this.playerDnfTime > 3000) {
          if (!this.dnfScreenShown) {
            this.raceManager.showDNFScreen(this.car.dnfReason, this.car.getDNFDetail?.());
            this.dnfScreenShown = true;
          }
          // Return early to stop game loop from processing inputs
          this.renderer.render(this.scene, this.camera);
          return;
        }
      }

      let tireSurfaces, tireSurfaceObjs;
      if (this.track.getSurfaceAt && this.car.getTirePositions) {
        const tirePositions = this.car.getTirePositions();
        const pitLane = this.track.pitLane;
        tireSurfaces = tirePositions.map(pos =>
          (pitLane && pitLane.isInPitLane(pos.x, pos.z)) ? 'asphalt' : this.track.getSurfaceAt(pos.x, pos.z)
        );
        tireSurfaceObjs = tireSurfaces.map(s => SURFACES[s] || SURFACES.asphalt);
        this.currentSurface = this.raceManager.getDominantSurface(tireSurfaces);
        this.tireSurfaces = tireSurfaces;
      } else {
        const pitLaneFb = this.track.pitLane;
        this.currentSurface = (pitLaneFb && pitLaneFb.isInPitLane(this.car.position.x, this.car.position.z))
          ? 'asphalt'
          : (this.track.getSurfaceAt ? this.track.getSurfaceAt(this.car.position.x, this.car.position.z) : 'asphalt');
        const surface = SURFACES[this.currentSurface] || SURFACES.asphalt;
        tireSurfaceObjs = surface;
        this.tireSurfaces = [this.currentSurface, this.currentSurface, this.currentSurface, this.currentSurface];
      }

      // Track limits / advantage detection
      // Only penalise if advantage was actually gained — not just for leaving the track.
      if (playerActive && this.lapState === 'racing' && this.tireSurfaces) {
        const offTrackTires = this.tireSurfaces.filter(s => OFF_TRACK_SURFACES.has(s)).length;
        const allowedWheelsOff = this.selectedTrack?.legalityPolicy?.allowWheelsOffCount ?? 1;
        const isOffTrack = offTrackTires > allowedWheelsOff;

        if (isOffTrack && !this._offTrackExcursion) {
          const wpIdx = this.playerWaypoint || 0;
          this._offTrackExcursion = {
            timer: 0,
            entryWpDist: this.racingLine?.cumulativeDistances?.[wpIdx] ?? 0,
            entrySpeedMs: this.car.getSpeed ? this.car.getSpeed() : 0,
          };
        } else if (isOffTrack && this._offTrackExcursion) {
          this._offTrackExcursion.timer += dt;
        } else if (!isOffTrack && this._offTrackExcursion) {
          const exc = this._offTrackExcursion;
          this._offTrackExcursion = null;
          // Mark the rejoin window so collision steward can flag unsafe rejoin
          if (exc.timer >= 0.5) this._rejoinTimer = 3.0;

          // Only evaluate excursions lasting 0.5 s+ — brief touches don't warrant review
          if (exc.timer >= 0.5) {
            const exitWpIdx = this.playerWaypoint || 0;
            const exitWpDist = this.racingLine?.cumulativeDistances?.[exitWpIdx] ?? 0;
            const exitSpeedMs = this.car.getSpeed ? this.car.getSpeed() : 0;
            const totalLen = this.racingLine?.totalLength || 1;

            // Racing-line distance the excursion spanned (handle lap wrap)
            let rlDist = exitWpDist - exc.entryWpDist;
            if (rlDist < 0) rlDist += totalLen;

            // Actual distance driven estimated from average speed × time
            const avgSpeedMs = (exc.entrySpeedMs + exitSpeedMs) * 0.5;
            const worldDist = avgSpeedMs * exc.timer;

            // Positive = bypassed racing-line distance (shortcut).
            // Only flag when the gap is substantial — small values arise from
            // measurement noise and the driver genuinely losing time off-track.
            const shortcutM = rlDist - worldDist;

            if (shortcutM > 50) {
              // Clear shortcut — bypass 50 m+ of racing line → immediate investigation
              this.raceStewards?.report({
                type: 'track_limits_shortcut',
                carId: 'player',
                data: { shortcutM: Math.round(shortcutM) },
                lapNumber: this.playerLapCount,
              });
            } else if (shortcutM > 25) {
              // Meaningful advantage → warning system
              this.raceStewards?.report({ type: 'track_limits_repeat', carId: 'player', lapNumber: this.playerLapCount });
            }
            // Below 25 m gain or negative → no meaningful advantage, no report
          }
        }
        if (this._rejoinTimer > 0) this._rejoinTimer = Math.max(0, this._rejoinTimer - dt);
      }

      const ground = this.track.getElevationAt ?
        this.track.getElevationAt(this.car.position.x, this.car.position.z) :
        { y: 0, gradient: 0 };

      this.car.setOvertake(playerInputs.overtake);
      this.car.setBoost(playerInputs.boost);
      if (this.car.setRecharge) this.car.setRecharge(playerInputs.recharge);
      if (this.car.setAeroMode && this.racingLine?.curvatures?.length && this.findNearestWaypoint) {
        const playerAeroWaypoint = this.findNearestWaypoint(
          this.car.position.x,
          this.car.position.z,
          this.racingLine,
          this.playerWaypoint || 0
        );
        const n = this.racingLine.curvatures.length;
        const speed = this.car.getSpeed ? this.car.getSpeed() : 0;
        const aeroLookahead = speed > 65 ? 26 : 20;
        let maxUpcomingCurvature = 0;
        for (let i = 0; i < aeroLookahead; i++) {
          const idx = (playerAeroWaypoint + i) % n;
          const curvature = Math.abs(this.racingLine.curvatures[idx] || 0);
          if (curvature > maxUpcomingCurvature) maxUpcomingCurvature = curvature;
        }
        const useLowDrag = playerInputs.brake <= 0.1 && speed > 40 && maxUpcomingCurvature < 0.012;
        this.car.setAeroMode(useLowDrag ? 'LOW_DRAG_STRAIGHT' : 'STANDARD');
      }

      const steps = 3;
      const subDt = dt / steps;
      
      // Get weather data for player position
      let playerWeather = null;
      if (this.weatherSystem) {
        const wpIdx = this.weatherSystem.findNearestWaypoint(this.car.position.x, this.car.position.z);
        const lateralOffset = 0; // TODO: Calculate actual lateral offset from racing line
        playerWeather = this.weatherSystem.getSurfaceState(wpIdx, lateralOffset);
      }
      
      if (playerActive) {
        const playerStartMs = performance.now();
        for (let i = 0; i < steps; i++) {
          this.car.update(playerInputs, subDt, tireSurfaceObjs, ground, playerWeather);
          // Check barriers after every sub-step so a spinning car can't arc a body
          // check point through the wall between sub-steps.
          if (this.track.barrierColliders) this.checkBarrierCollisionForCar(this.car);
        }
        playerMs += performance.now() - playerStartMs;
      }

      // False start detection
      if (playerActive && this.lapState === 'countdown' && this.playerGridPos && !this.jumpStart) {
        const dx = this.car.position.x - this.playerGridPos.x;
        const dz = this.car.position.z - this.playerGridPos.z;
        if (dx * dx + dz * dz > 1.0) {
          this.jumpStart = true;
          this.jumpStartTime = performance.now();
          this.raceStewards?.report({ type: 'jump_start', carId: 'player', lapNumber: 0 });
        }
      }

      // Telemetry recording (10 Hz)
      if (this.telemetryRecording && ++this.telemetryFrameCounter % 6 === 0) {
        this.recordTelemetryFrame();
      }
      this.recordPlayerLapTraceFrame();
      // Ghost recorder: sample the player's authoritative state read-only. Sits
      // beside the existing trace recorder, inside if(dt>0) so it auto-pauses.
      this.ghostManager?.recordFrame();

      // Update weather system
      if (this.weatherSystem) {
        const allCars = this.spectatorMode
          ? (this.aiCars || []).map(ai => ai.physics)
          : [this.car, ...(this.aiCars || []).map(ai => ai.physics)];
        this.weatherSystem.update(dt, allCars);
        this.weatherVisuals?.update(dt);
      }

      // Haptic feedback for controller
      if (playerActive && this.input) {
        // Kerb vibration
        const tirePositions = this.car.getTirePositions();
        const tireSurfaces = tirePositions.map(pos => 
          this.track.getSurfaceAt(pos.x, pos.z)
        );
        const onKerb = tireSurfaces.some(s => isKerbSurface(s));
        if (onKerb && this.car.getSpeed() > 10) {
          const intensity = Math.min(1, this.car.getSpeed() / 80);
          this.input.vibrateKerb(intensity * 0.6);
        }
        
        // Wheel lockup vibration
        if (this.car.isLockingUp) {
          this.input.vibrateLockup(0.7);
        }
        
        // Wheelspin vibration
        if (this.car.isWheelspinning) {
          this.input.vibrateWheelspin(0.5);
        }
        
        // ERS deployment vibration
        if (playerInputs.overtake && !this._wasOvertaking) {
          this.input.vibrateERS();
        }
        this._wasOvertaking = playerInputs.overtake;
      }

      // Update pit stop state machine
      if (this.pitStopManager) {
        this.pitStopManager.update(dt);
      }

      const AI_SKIP = 3;
      if (this.aiCars) {
        const aiStartMs = performance.now();
        const allCarsForAI = this.spectatorMode
          ? this.aiCars.map(c => c.physics)
          : [this.car, ...this.aiCars.map(c => c.physics)];
        for (let aiIdx = 0; aiIdx < this.aiCars.length; aiIdx++) {
          const aiCar = this.aiCars[aiIdx];
          if (aiCar.physics.isDestroyed) continue;
          
          // Check for AI DNF
          if (aiCar.physics.checkDNFStatus(aiCar.lapCount)) {
            console.warn(`*** ${aiCar.driverCode} DNF *** - ${aiCar.physics.dnfReason} on lap ${aiCar.physics.dnfLap}`);
            // Stop the car
            aiCar.physics.velocity.multiplyScalar(0.3);
          }

          // Sustained crawl retirement: car is flat-out (throttle > 0.9) but still
          // below 65 km/h for 15s — damage is too severe to race. Throttle guard
          // prevents false retirements under yellow flags or safety car.
          // Time-based retirement (crawl/stuck) applies only once the race is green —
          // a car sitting on the grid during waiting/countdown (e.g. a slow start)
          // must not be retired for being stationary.
          if (!aiCar.physics.dnf && this.lapState === 'racing') {
            const crawling = aiCar.physics.getSpeedKmh() < 65
              && (aiCar.lastInputs?.throttle ?? 0) > 0.9;
            if (crawling) {
              aiCar._crawlTimer = (aiCar._crawlTimer || 0) + dt;
              if (aiCar._crawlTimer >= 15) {
                aiCar.physics.dnf = true;
                aiCar.physics.dnfLap = aiCar.lapCount;
                aiCar.physics.dnfReason = 'Mechanical failure';
                aiCar.physics.velocity.multiplyScalar(0.3);
                console.warn(`*** ${aiCar.driverCode} retired - crawling at ${aiCar.physics.getSpeedKmh().toFixed(0)} km/h`);
              }
            } else {
              aiCar._crawlTimer = 0;
            }

            // Stuck retirement: car has been below 5 km/h for 45s regardless of
            // throttle. Catches jammed cars whose speed controller never goes
            // flat-out, so the crawl timer above never fires.
            const aiPitState = this.pitStopManager?.getState(aiCar.driverCode)?.pitState;
            const inPit = aiPitState && aiPitState !== 'RACING';
            const stuck = aiCar.physics.getSpeedKmh() < 5 && !inPit;
            if (stuck) {
              aiCar._stuckTimer = (aiCar._stuckTimer || 0) + dt;
              if (aiCar._stuckTimer >= 45) {
                aiCar.physics.dnf = true;
                aiCar.physics.dnfLap = aiCar.lapCount;
                aiCar.physics.dnfReason = 'Mechanical failure';
                aiCar.physics.velocity.multiplyScalar(0.3);
                console.warn(`*** ${aiCar.driverCode} retired - stuck for 45s`);
              }
            } else {
              aiCar._stuckTimer = 0;
            }

            // Green-track slow-pace retirement: a car that cannot sustain race
            // pace while the track is GREEN is too damaged to continue. Gated on
            // green so a car merely slowed by a (legitimate) yellow or safety car
            // is never wrongly retired. Catches the damaged limper that the
            // throttle-gated crawl timer and the <5 km/h stuck timer both miss.
            const trackGreen = !(this.flagController?.isYellowActive?.());
            const greenSlow = trackGreen && !inPit && aiCar.physics.getSpeedKmh() < 60;
            if (greenSlow) {
              aiCar._greenSlowTimer = (aiCar._greenSlowTimer || 0) + dt;
              if (aiCar._greenSlowTimer >= 20) {
                aiCar.physics.dnf = true;
                aiCar.physics.dnfLap = aiCar.lapCount;
                aiCar.physics.dnfReason = 'Damage too severe to continue';
                aiCar.physics.velocity.multiplyScalar(0.3);
                console.warn(`*** ${aiCar.driverCode} retired - unable to maintain pace`);
              }
            } else {
              aiCar._greenSlowTimer = 0;
            }
          } else if (!aiCar.physics.dnf) {
            // Not racing yet (waiting/countdown) or finished: keep retirement timers
            // reset so a delayed start never accumulates phantom "stuck" time on the grid.
            aiCar._crawlTimer = 0;
            aiCar._stuckTimer = 0;
            aiCar._greenSlowTimer = 0;
          }
          if (aiCar.physics.dnf) {
            aiCar.physics.velocity.multiplyScalar(0.98);
            aiCar._dnfTimer = (aiCar._dnfTimer || 0) + dt;
            if (aiCar._dnfTimer > 25.0 && !aiCar.physics.clearedFromTrack) {
              aiCar.physics.clearedFromTrack = true;
              if (aiCar.group) aiCar.group.visible = false;
            }
            continue;
          }

          // Race physics must advance in real time for every car. Older
          // distance LOD skipped physics frames for distant AI without
          // accumulating the skipped dt, which made backmarkers run at
          // half/third speed once they fell away from the player.
          const lodReferenceCar = this.spectatorMode
            ? (this.getCameraTargetCar() || aiCar.physics)
            : this.car;
          const dx = aiCar.physics.position.x - lodReferenceCar.position.x;
          const dz = aiCar.physics.position.z - lodReferenceCar.position.z;
          const distSq = dx * dx + dz * dz;
          const dist = Math.sqrt(distSq);
          
          const forceFullAI = !!this.aiDebugOptions.forceFullPhysics;
          const physicsSteps = forceFullAI ? steps : (dist > 260 ? 1 : (dist > 140 ? 2 : steps));
          const shouldUpdatePhysics = true;

          let aiSurfaceObjs;
          let aiGround;
          let aiWeather = null;
          let aiInputs;
          aiCar.lastDistanceToPlayer = dist;
          aiCar.lastLODTier = forceFullAI ? 'forced_full' : (dist > 200 ? 'far' : (dist > 100 ? 'medium' : 'near'));
          
          if (aiCar.physics.getTirePositions) {
            const aiTirePositions = aiCar.physics.getTirePositions();
            const aiTireSurfaces = aiTirePositions.map(pos =>
              this.track.getSurfaceAt(pos.x, pos.z)
            );
            aiSurfaceObjs = aiTireSurfaces.map(s => SURFACES[s] || SURFACES.asphalt);
          } else {
            aiSurfaceObjs = SURFACES[this.track.getSurfaceAt(aiCar.physics.position.x, aiCar.physics.position.z)] || SURFACES.asphalt;
          }

          aiGround = this.track.getElevationAt ?
            this.track.getElevationAt(aiCar.physics.position.x, aiCar.physics.position.z) :
            { y: 0, gradient: 0 };
          
          if (this.weatherSystem && this.track.points) {
            const aiWpIdx = this.findNearestWaypoint(
              aiCar.physics.position.x,
              aiCar.physics.position.z,
              this.racingLine,
              aiCar.ai.currentWaypoint
            );
            aiWeather = this.weatherSystem.getSurfaceState(aiWpIdx, 0);
            aiWeather.rainIntensity = this.weatherSystem.rainIntensity || 0;
            aiWeather.windSpeed = this.weatherSystem.windSpeed || 0;
          }

          if (this.lapState === 'countdown' || this.lapState === 'waiting' || this.lapState === 'finished') {
            if (this.lapState === 'countdown') {
              const maxRpm = 15000;
              const targetRpm = maxRpm * (0.55 + Math.sin(performance.now() * 0.003 + aiIdx) * 0.15);
              aiCar.physics.rpm += (targetRpm - aiCar.physics.rpm) * 0.04;
            }
            // Get ground for rendering even when skipping physics
            const renderGround = this.track.getElevationAt ?
              this.track.getElevationAt(aiCar.physics.position.x, aiCar.physics.position.z) :
              { y: 0, gradient: 0 };
            aiCar.group.position.set(aiCar.physics.position.x, renderGround.y + (this.carGroundOffset || 0.35), aiCar.physics.position.z);
            aiCar.group.rotation.y = -aiCar.physics.angle;
            aiCar.group.rotation.z = getTerrainPitch(this.track, aiCar.physics.position.x, aiCar.physics.position.z, aiCar.physics.angle);
            this.updateRearRainLight?.(aiCar.rearRainLight, {
              lapState: this.lapState,
              tireCompound: aiCar.physics.tireCompound,
              rainIntensity: aiWeather?.rainIntensity || this.weatherSystem?.rainIntensity || 0,
              ersHarvestKW: aiCar.physics.ersHarvestKW,
              pitLimiterActive: aiCar.physics.pitLimiterActive,
              yellowFlagActive: false,
            });
            continue;
          }

          const shouldUpdateAI = forceFullAI || (this.frameCount % AI_SKIP === aiIdx % AI_SKIP) || !aiCar.lastInputs;
          if (shouldUpdateAI) {
            aiCar.aiDtAccum = (aiCar.aiDtAccum || 0) + dt;
            aiInputs = aiCar.ai.update(aiCar.physics, allCarsForAI, aiCar.aiDtAccum, {
              gradient: aiGround.gradient,
              lapCount: aiCar.lapCount,
              racePositions: this.racePositions,
              lapState: this.lapState,
              gridPosition: aiCar.gridPosition,
              weather: aiWeather,
              raceStrategy: aiCar.raceStrategy || this.raceStrategy,
              debugTelemetry: !!this.aiDebugOptions.debugTelemetry,
              disableAITrailBrakeReduction: !!this.aiDebugOptions.disableTrailBrakeReduction,
            });
            aiCar.lastAIDt = aiCar.aiDtAccum;
            aiCar.lastInputs = aiInputs;
            aiCar.aiDtAccum = 0;
          } else {
            aiCar.aiDtAccum = (aiCar.aiDtAccum || 0) + dt;
            aiInputs = aiCar.lastInputs;
          }

          // AI pit strategy: request a stop when tires are significantly worn
          if (this.pitStopManager && this.lapState === 'racing' && this.gameMode === 'race') {
            const aiPitState = this.pitStopManager.getState(aiCar.driverCode);
            if (aiPitState && aiPitState.pitState === PIT_STATES.RACING && !aiPitState.pitRequested) {
              const pitPlan = planAIPitStop({
                car: aiCar.physics,
                pitState: aiPitState,
                strategy: aiCar.raceStrategy || this.raceStrategy,
                weather: aiWeather || this.carSetup.weatherConfig,
                lapCount: aiCar.lapCount,
                raceLaps: this.raceLaps,
                totalStops: aiPitState.totalStops,
              });
              if (pitPlan?.compound) {
                this.pitStopManager.requestPit(aiCar.driverCode, pitPlan.compound);
              }
            }
            // Override AI inputs while in pit lane
            const aiPitOverride = this.pitStopManager.getInputOverride(aiCar.driverCode);
            if (aiPitOverride) aiInputs = { ...aiInputs, ...aiPitOverride };
          }

          aiCar.physics.setOvertake(aiInputs.overtake);
          aiCar.physics.setBoost(aiInputs.boost);
          if (aiCar.physics.setRecharge) aiCar.physics.setRecharge(aiInputs.recharge);

          if (shouldUpdatePhysics) {
            const physicsSubDt = dt / physicsSteps;
            aiCar.lastPhysicsDt = physicsSubDt;
            aiCar.lastPhysicsSteps = physicsSteps;
            advanceCarPhysics(aiCar.physics, {
              inputs: aiInputs, steps: physicsSteps, subDt: physicsSubDt, surfaceObjs: aiSurfaceObjs,
              ground: aiGround, weather: aiWeather,
              disableBrakeSteerReduction: this.aiDebugOptions.disableBrakeSteerReduction,
            });

            this.checkBarrierCollisionForCar(aiCar.physics);
          }
          this.updateRearRainLight?.(aiCar.rearRainLight, {
            lapState: this.lapState,
            tireCompound: aiCar.physics.tireCompound,
            rainIntensity: aiWeather?.rainIntensity || this.weatherSystem?.rainIntensity || 0,
            ersHarvestKW: aiCar.physics.ersHarvestKW,
            pitLimiterActive: aiCar.physics.pitLimiterActive,
            yellowFlagActive: this.flagController?.isYellowFlagActive?.() || false,
          });

          // Get ground elevation for rendering (needed even when physics is skipped)
          const renderGround = this.track.getElevationAt ?
            this.track.getElevationAt(aiCar.physics.position.x, aiCar.physics.position.z) :
            { y: 0, gradient: 0 };
          
          aiCar.group.position.set(aiCar.physics.position.x, renderGround.y + (this.carGroundOffset || 0.35), aiCar.physics.position.z);
          aiCar.group.rotation.y = -aiCar.physics.angle;
          aiCar.group.rotation.x = 0;
          const aiTerrainPitch = getTerrainPitch(this.track, aiCar.physics.position.x, aiCar.physics.position.z, aiCar.physics.angle);
          aiCar.smoothedTerrainPitch = (aiCar.smoothedTerrainPitch || 0) +
            (aiTerrainPitch - (aiCar.smoothedTerrainPitch || 0)) * Math.min(1, 8 * dt);
          aiCar.group.rotation.z = aiCar.smoothedTerrainPitch;
          const aiSpeedMs = aiCar.physics.getSpeed();
          const aiTargetPitch = getVisualPitch(aiCar.physics);
          aiCar.smoothedPitch = (aiCar.smoothedPitch || 0) + (aiTargetPitch - (aiCar.smoothedPitch || 0)) * Math.min(1, VEHICLE_DYNAMICS.VISUAL_PITCH.RESPONSE * dt);
          if (aiCar.bodyGroup) {
            aiCar.bodyGroup.position.y = 0;
            aiCar.bodyGroup.rotation.x = aiCar.smoothedPitch;
          }

          // Body roll from lateral velocity
          const aiCosA = Math.cos(aiCar.physics.angle);
          const aiSinA = Math.sin(aiCar.physics.angle);
          const aiVLat = -aiCar.physics.velocity.x * aiSinA + aiCar.physics.velocity.z * aiCosA;
          aiCar.smoothedRoll = (aiCar.smoothedRoll || 0) + (-aiVLat * 0.004 - (aiCar.smoothedRoll || 0)) * Math.min(1, 4 * dt);
          if (aiCar.bodyGroup) {
            const vibration = getChassisVibration(aiCar.physics, 0, performance.now() * 0.001);
            aiCar.bodyGroup.position.y += vibration.heave;
            aiCar.bodyGroup.rotation.x += vibration.pitch;
            aiCar.bodyGroup.rotation.z = aiCar.smoothedRoll + (aiCar.physics.visualImpactRoll || 0) + vibration.roll;
          }

          // Spin and steer AI car wheels
          if (aiCar.wheels) {
            const wheelRadius = 0.335;
            aiCar.wheelSpinAngle = (aiCar.wheelSpinAngle || 0) + (aiSpeedMs / wheelRadius) * dt;
            for (const key of ['RF', 'LF', 'LR', 'RR']) {
              if (aiCar.wheels[key]) {
                aiCar.wheels[key].rotation.x = aiCar.wheelSpinAngle;
              }
            }
            // Front wheel steer (Ackermann: inner wheel turns more than outer)
            const aiSteer = aiCar.physics.steerAngle;
            if (aiSteer > 0) {
              if (aiCar.wheels.LF?.steerPivot) aiCar.wheels.LF.steerPivot.rotation.z = -aiSteer * 1.10;
              if (aiCar.wheels.RF?.steerPivot) aiCar.wheels.RF.steerPivot.rotation.z = -aiSteer * 0.90;
            } else {
              if (aiCar.wheels.RF?.steerPivot) aiCar.wheels.RF.steerPivot.rotation.z = -aiSteer * 1.10;
              if (aiCar.wheels.LF?.steerPivot) aiCar.wheels.LF.steerPivot.rotation.z = -aiSteer * 0.90;
            }
          }

          if (this.lapState === 'racing') {
            const finishLine = this.track.getFinishLine ? this.track.getFinishLine() : null;
            const sp = finishLine?.position || this.track.getStartPosition();
            const sa = finishLine?.angle ?? this.track.getStartAngle();
            const ldx = aiCar.physics.position.x - sp.x;
            const ldz = aiCar.physics.position.z - sp.z;
            const signedDist = this.track.getLineSignedDistance
              ? this.track.getLineSignedDistance('finish', aiCar.physics.position)
              : ldx * Math.cos(sa) + ldz * Math.sin(sa);
            
            // Initialize lap start time if not set
            if (!aiCar.lapStartTime) {
              aiCar.lapStartTime = performance.now();
            }
            
            if (aiCar.prevSignedDist < 0 && signedDist >= 0) {
              const lateralDist = this.track.getLineLateralDistance
                ? this.track.getLineLateralDistance('finish', aiCar.physics.position)
                : Math.abs(-ldx * Math.sin(sa) + ldz * Math.cos(sa));
              const aiInPitLane = this.pitStopManager?.pitLane?.isInPitLane(aiCar.physics.position.x, aiCar.physics.position.z);
              if (lateralDist < 40 && (aiInPitLane || this.track.isOnTrack(aiCar.physics.position.x, aiCar.physics.position.z))) {
                if (!aiCar.hasStartedLap) {
                  aiCar.hasStartedLap = true;
                  aiCar.lapStartTime = performance.now();
                } else {
                  const lapTime = performance.now() - aiCar.lapStartTime;
                  // Minimum lap time validation (5 seconds for race, 3 for practice)
                  const minLapTime = this.gameMode === 'race' ? 15000 : 3000;
                  if (lapTime > minLapTime) {
                    aiCar.lapCount++;
                    aiCar.lastLapTime = lapTime;
                    if (!aiCar.bestLapTime || lapTime < aiCar.bestLapTime) {
                      aiCar.bestLapTime = lapTime;
                    }
                    if (this.gameMode === 'race' && aiCar.lapCount >= this.raceLaps) {
                      const stewardPenaltyMs = this.raceStewards?.servePenalty(aiCar.driverCode) ?? 0;
                      const mandatoryPenaltyMs = getMandatoryPitPenaltyMs(
                        this.raceStrategy,
                        this.raceLaps,
                        this.pitStopManager?.getState(aiCar.driverCode)?.totalStops || 0
                      );
                      const penaltyMs = stewardPenaltyMs + mandatoryPenaltyMs;
                      aiCar.finishPenaltyMs = penaltyMs;
                      aiCar.finishTimeMs = (performance.now() - aiCar.lapStartTime) + penaltyMs;
                      this.raceManager.noteRaceFinisher({
                        type: 'ai',
                        car: aiCar,
                        driverCode: aiCar.driverCode,
                        penaltyMs,
                      });
                    }
                    aiCar.lapStartTime = performance.now();
                    // Reset ERS lap energy budget for AI car
                    if (aiCar.physics && aiCar.physics.resetLapEnergy) {
                      aiCar.physics.resetLapEnergy();
                    }
                  }
                }
              }
            }
            aiCar.prevSignedDist = signedDist;

            // Track AI sector transitions to update session-best sector times
            if (this.getSectorForDistance && this.getRaceLapDistance) {
              const aiDist = this.getRaceLapDistance(aiCar.ai.currentWaypoint);
              const aiSector = this.getSectorForDistance(aiDist);
              if (aiSector !== '?') {
                if (aiCar._prevSector == null) {
                  aiCar._prevSector = aiSector;
                  aiCar._sectorStartTime = performance.now();
                } else if (aiSector !== aiCar._prevSector) {
                  const sectorTime = performance.now() - aiCar._sectorStartTime;
                  if (sectorTime > 2000 && sectorTime < 120000) {
                    const idx = aiCar._prevSector - 1;
                    if (!this.sessionBestSectorTimes) this.sessionBestSectorTimes = [Infinity, Infinity, Infinity];
                    if (sectorTime < this.sessionBestSectorTimes[idx]) {
                      this.sessionBestSectorTimes[idx] = sectorTime;
                    }
                  }
                  aiCar._prevSector = aiSector;
                  aiCar._sectorStartTime = performance.now();
                }
              }
            }
          } else {
            // During countdown/waiting, keep prevSignedDist forced negative
            // so the first crossing of the finish line correctly initializes
            // hasStartedLap instead of counting as a completed lap.
            aiCar.prevSignedDist = -1;
            aiCar._prevSector = null;
          }
        }
        aiMs += performance.now() - aiStartMs;

        // Update player waypoint (for all modes with an active player car)
        if (!this.spectatorMode && this.racingLine && this.findNearestWaypoint) {
          const prevWaypoint = this.playerWaypoint;
          this.playerWaypoint = this.findNearestWaypoint(
            this.car.position.x, this.car.position.z,
            this.racingLine, this.playerWaypoint || 0
          );
          
          // Legacy waypoint fallback only applies when waypoint zero is still the
          // finish line. Authored tracks use the semantic finish line above.
          const useWaypointLapFallback = !this.track?.hasAuthoredFinishLine?.();
          if (useWaypointLapFallback && this.lapState === 'racing' && this.racingLine.waypoints.length > 0) {
            const n = this.racingLine.waypoints.length;
            const threshold = Math.floor(n * 0.1); // 10% from start/end
            
            // If we were near the end and now we're near the start, we completed a lap
            // Only use waypoint detection in solo_practice mode (race-manager handles qualifying/race)
            if (this.gameMode === 'solo_practice' && prevWaypoint > n - threshold && this.playerWaypoint < threshold) {
              if (!this.playerHasStartedLap) {
                this.playerHasStartedLap = true;
                this.lapStartTime = performance.now();
                this.startPlayerLapTrace('waypoint_wrap');
                console.log('Lap started via waypoint');
              } else {
                const lapTime = performance.now() - this.lapStartTime;
                const minLapTime = 3000;
                if (lapTime > minLapTime) {
                  this.lastLapTime = lapTime;
                  this.bestLapTime = Math.min(this.bestLapTime, lapTime);
                  this.completePlayerLapTrace(lapTime, 'waypoint_wrap');
                  this.lapStartTime = performance.now();
                  this.playerLapCount++;
                  this.startPlayerLapTrace('waypoint_wrap');
                  if (this.car && this.car.resetLapEnergy) this.car.resetLapEnergy();
                  console.log(`Lap ${this.playerLapCount} completed: ${Math.floor(lapTime)}ms`);
                }
              }
            }
          }
          
          // Waypoint-based lap counting fallback for AI cars on legacy tracks.
          if (useWaypointLapFallback && this.lapState === 'racing' && this.aiCars && this.racingLine.waypoints.length > 0) {
            const n = this.racingLine.waypoints.length;
            const threshold = Math.floor(n * 0.1);
            
            for (const aiCar of this.aiCars) {
              if (!aiCar.prevWaypoint) aiCar.prevWaypoint = 0;
              
              const aiPrevWp = aiCar.prevWaypoint;
              const aiCurrWp = aiCar.ai.currentWaypoint;
              aiCar.prevWaypoint = aiCurrWp;
              
              // Detect lap completion via waypoints
              if (aiPrevWp > n - threshold && aiCurrWp < threshold) {
                if (!aiCar.hasStartedLap) {
                  aiCar.hasStartedLap = true;
                  aiCar.lapStartTime = performance.now();
                } else {
                  const lapTime = performance.now() - (aiCar.lapStartTime || performance.now());
                  const minLapTime = this.gameMode === 'race' ? 15000 : 3000;
                  if (lapTime > minLapTime) {
                    aiCar.lapCount++;
                    aiCar.lastLapTime = lapTime;
                    if (!aiCar.bestLapTime || lapTime < aiCar.bestLapTime) {
                      aiCar.bestLapTime = lapTime;
                    }
                    if (this.gameMode === 'race' && aiCar.lapCount >= this.raceLaps) {
                      this.raceManager.noteRaceFinisher({
                        type: 'ai',
                        car: aiCar,
                        driverCode: aiCar.driverCode,
                      });
                    }
                    aiCar.lapStartTime = performance.now();
                    // Reset ERS lap energy budget for AI car
                    if (aiCar.physics && aiCar.physics.resetLapEnergy) {
                      aiCar.physics.resetLapEnergy();
                    }
                  }
                }
              }
            }
          }
        }

        // Position tracking (only for qualifying and race modes)
        if (this.racingLine && this.findNearestWaypoint && 
            (this.gameMode === 'qualifying' || this.gameMode === 'race')) {
          const entries = [];
          const n = this.racingLine.waypoints.length;

          if (!this.spectatorMode) {
            const playerLap = this.playerLapCount || 0;

            const playerProgress = this.car.dnf ? -1 : this.getRaceProgress(
              playerLap,
              this.playerWaypoint,
              this.playerHasStartedLap
            );
            entries.push({
              key: 'player',
              type: 'player',
              progress: playerProgress,
              lapCount: playerLap,
              hasStartedLap: this.playerHasStartedLap,
              lapDistance: this.getRaceLapDistance(this.playerWaypoint),
              signedDist: this.getStartLineSignedDistance(this.car.position),
              wp: this.playerWaypoint,
              speed: this.car.getSpeed ? this.car.getSpeed() : 0,
              bestLap: this.bestLapTime === Infinity ? null : this.bestLapTime,
              lastLap: this.lastLapTime || null,
              dnf: this.car.dnf || false,
              dnfLap: this.car.dnfLap || 0,
            });
          }

          for (const aiCar of this.aiCars) {
            const wp = aiCar.ai.currentWaypoint;
            const lap = aiCar.lapCount;

            const progress = aiCar.physics.dnf ? -1 : this.getRaceProgress(lap, wp, aiCar.hasStartedLap);
            entries.push({ 
              key: aiCar.driverCode || `ai-${this.aiCars.indexOf(aiCar)}`,
              type: 'ai', 
              car: aiCar, 
              driverCode: aiCar.driverCode,
              progress, 
              lapCount: lap, 
              hasStartedLap: aiCar.hasStartedLap,
              lapDistance: this.getRaceLapDistance(wp),
              signedDist: this.getStartLineSignedDistance(aiCar.physics.position),
              wp,
              speed: aiCar.physics.getSpeed ? aiCar.physics.getSpeed() : 0,
              bestLap: aiCar.bestLapTime || null,
              lastLap: aiCar.lastLapTime || null,
              dnf: aiCar.physics.dnf || false,
              dnfLap: aiCar.physics.dnfLap || 0,
            });
          }
          
          // Sort by mode
          if (this.gameMode === 'qualifying') {
            // Sort by best lap time (fastest first)
            entries.sort((a, b) => {
              if (!a.bestLap && !b.bestLap) return b.progress - a.progress;
              if (!a.bestLap) return 1;
              if (!b.bestLap) return -1;
              return a.bestLap - b.bestLap;
            });
          } else {
            // Race: sort by classification rules
            // 1. Finishers sorted by progress
            // 2. DNFs sorted by laps completed (desc), then progress
            entries.sort((a, b) => {
              // Both finished - sort by progress
              if (!a.dnf && !b.dnf) {
                return b.progress - a.progress;
              }
              // One finished, one DNF - finisher comes first
              if (!a.dnf && b.dnf) return -1;
              if (a.dnf && !b.dnf) return 1;
              // Both DNF - sort by laps completed, then progress
              if (a.lapCount !== b.lapCount) {
                return b.lapCount - a.lapCount;
              }
              return b.progress - a.progress;
            });
          }
          
          this.racePositions = entries;
        }

        this.checkCarCollisions();
      }
      const simulationMs = performance.now() - simulationStartMs;

      if (this.carGroup) {
        const ground = this.track.getElevationAt ?
          this.track.getElevationAt(this.car.position.x, this.car.position.z) :
          { y: 0, gradient: 0 };
        const carY = ground.y + (this.carGroundOffset || 0.35);
        this.carGroup.position.set(this.car.position.x, carY, this.car.position.z);
        this.carGroup.rotation.y = -this.car.angle;
        this.carGroup.rotation.x = 0;
        const playerTerrainPitch = getTerrainPitch(this.track, this.car.position.x, this.car.position.z, this.car.angle);
        this.smoothedTerrainPitch = (this.smoothedTerrainPitch || 0) +
          (playerTerrainPitch - (this.smoothedTerrainPitch || 0)) * Math.min(1, 8 * dt);
        this.carGroup.rotation.z = this.smoothedTerrainPitch;
        if (this.f1Model) this.f1Model.position.y = 0;
        
        // Update visual damage
        this.updateCarVisualDamage();
        
        // Update tire visuals if compound changed
        if (this.car && this.car.tireCompound !== this.lastTireCompound) {
          this.lastTireCompound = this.car.tireCompound;
          this.updateTireVisuals();
        }
        const speedMs = this.car.getSpeed();
        const targetPitch = getVisualPitch(this.car);
        this.smoothedPitch += (targetPitch - this.smoothedPitch) * Math.min(1, VEHICLE_DYNAMICS.VISUAL_PITCH.RESPONSE * dt);
        if (this.f1Model) this.f1Model.rotation.x = this.smoothedPitch;

        // Body roll from lateral velocity (outward lean in corners)
        const cosA = Math.cos(this.car.angle);
        const sinA = Math.sin(this.car.angle);
        const vLat = -this.car.velocity.x * sinA + this.car.velocity.z * cosA;
        const rollGain = this.car.lastHandbrake ? 0.0015 : 0.004;
        this.smoothedRoll += (-vLat * rollGain - this.smoothedRoll) * Math.min(1, 4 * dt);
        this.smoothedRoll = clamp(this.smoothedRoll, -0.045, 0.045);
        if (this.f1Model) this.f1Model.rotation.z = (this.car.lastHandbrake ? this.smoothedRoll * 0.35 : this.smoothedRoll) + (this.car.visualImpactRoll || 0);

        // Chassis-only road texture, with stronger vibration on loaded tires and rough surfaces.
        const roughness = SURFACE_ROUGHNESS[this.currentSurface] || 0;
        if (this.f1Model) {
          const vibration = getChassisVibration(this.car, roughness, performance.now() * 0.001);
          this.f1Model.position.y += vibration.heave;
          this.f1Model.rotation.x += vibration.pitch;
          this.f1Model.rotation.z += vibration.roll;
        }
        this.updateRearRainLight?.(this.rearRainLight, {
          lapState: this.lapState,
          tireCompound: this.car.tireCompound,
          rainIntensity: this.car.currentWeather?.rainIntensity || this.weatherSystem?.rainIntensity || 0,
          ersHarvestKW: this.car.ersHarvestKW,
          pitLimiterActive: this.car.pitLimiterActive,
          yellowFlagActive: this.flagController?.isYellowFlagActive?.() || false,
        });

        if (this.wheels) {
          const wheelRadius = 0.335;
          this.wheelSpinAngle += (speedMs / wheelRadius) * dt;

          for (const key of ['RF', 'LF', 'LR', 'RR']) {
            const wheel = this.wheels[key];
            if (wheel && wheel.spinPivot) {
              if (wheel.spinAxis) {
                // Spin about the true (cambered) axle to avoid the coning wobble.
                wheel.spinPivot.quaternion.setFromAxisAngle(wheel.spinAxis, this.wheelSpinAngle);
              } else {
                wheel.spinPivot.rotation.x = this.wheelSpinAngle;
              }
            }
          }

          const steerAngle = this.car.steerAngle;
          
          // Ackermann geometry: inner wheel turns more than outer wheel
          // Positive steer = right turn, negative = left turn
          if (steerAngle > 0) {
            // Turning right: LF is inner wheel, RF is outer
            if (this.wheels.LF && this.wheels.LF.steerPivot) {
              this.wheels.LF.steerPivot.rotation.z = -steerAngle * 1.10;  // Inner: +10%
            }
            if (this.wheels.RF && this.wheels.RF.steerPivot) {
              this.wheels.RF.steerPivot.rotation.z = -steerAngle * 0.90;  // Outer: -10%
            }
          } else {
            // Turning left: RF is inner wheel, LF is outer
            if (this.wheels.RF && this.wheels.RF.steerPivot) {
              this.wheels.RF.steerPivot.rotation.z = -steerAngle * 1.10;  // Inner: +10%
            }
            if (this.wheels.LF && this.wheels.LF.steerPivot) {
              this.wheels.LF.steerPivot.rotation.z = -steerAngle * 0.90;  // Outer: -10%
            }
          }
        }

        if (this.steeringWheelPivot) {
          this.steeringWheelPivot.rotation.z = this.car.steerAngle * 2.0;
        }

        if (this.rimNodes) {
          const speedKmh = this.car.getSpeedKmh();
          for (const key of ['RF', 'LF', 'LR', 'RR']) {
            const rims = this.rimNodes[key];
            if (rims && rims.static && rims.blur) {
              rims.static.visible = speedKmh < 80;
              rims.blur.visible = speedKmh >= 80;
            }
          }
        }
      }

      // Ghost playback: drive the translucent reference car from the recorded
      // lap. Visual region only — sets a render group transform, never physics.
      this.ghostManager?.updatePlayback();

      const uiStartMs = performance.now();
      if (!this.spectatorMode && this.particleEffects) {
        const ground = this.track.getElevationAt(this.car.position.x, this.car.position.z);
        this.particleEffects.update(dt, {
          car: this.car,
          groundY: ground.y,
          tirePositions: this.car.getTirePositions(),
          tireSurfaces: this.tireSurfaces,
        });
      }

      if (this.audioManager) {
        const audioCar = this.getCameraTargetCar() || this.car;
        this.audioManager.update(dt, {
          car: audioCar,
          tireSurfaces: this.tireSurfaces,
          aiCars: this.aiCars,
          cameraPosition: this.camera.position,
          cameraQuaternion: this.camera.quaternion,
        });
      }

      this.raceManager.updateLightSequence();
      this.raceManager.checkFinishLineCrossing();
      this.raceManager.updateRaceFlags();
      this.flagController.update(dt);
      this.raceStewards?.update(dt);

      this.cameraController.update();
      this.updateSunShadowFocus?.(this.getCameraTargetCar() || this.car);
      if (this.aiCars && this.frameCount % 10 === 0) this.updateAIShadowLOD();
      this.spatialAwareness = playerActive && this.aiCars
        ? getSpatialAwareness(this.car, this.aiCars.map(aiCar => aiCar.physics))
        : null;
      if (this.cockpitLight) {
        const isOnboard = [
          CAMERA_MODES.COCKPIT,
          CAMERA_MODES.TV_POD,
          CAMERA_MODES.NOSE,
        ].includes(this.cameraMode);
        // Modulate INTENSITY only — never toggle .visible. Adding/removing a light
        // changes the scene's light COUNT, which is baked into every lit material's
        // shader, forcing a full-scene shader recompile (a big stutter) on each
        // onboard<->external camera switch. Keep it always in the light set at 0.
        this.cockpitLight.intensity = isOnboard
          ? (this.cameraMode === CAMERA_MODES.COCKPIT ? 0.4 : 0.2)
          : 0;
        if (isOnboard) this.cockpitLight.position.copy(this.camera.position);
      }
      this.timeKeeper?.updateSectorTiming?.();
      this.hudManager.update(inputs);
      this.hudManager.updateLapTimer();
      this.raceEngineer?.update();
      this.hudManager.updateRaceEngineerRadio();
      if (this.steeringDisplay) this.steeringDisplay.update(this.getCameraTargetCar() || this.car);
      uiMs = performance.now() - uiStartMs;

      this.performanceTimingSnapshot = {
        frameMs: +(performance.now() - frameStartMs).toFixed(3),
        simulationMs: +simulationMs.toFixed(3),
        playerMs: +playerMs.toFixed(3),
        aiMs: +aiMs.toFixed(3),
        uiMs: +uiMs.toFixed(3),
        renderMs: +renderMs.toFixed(3),
      };
    }

    const renderStartMs = performance.now();
    this.renderer.render(this.scene, this.camera);
    renderMs = performance.now() - renderStartMs;
    this.performanceTimingSnapshot = {
      frameMs: +(performance.now() - frameStartMs).toFixed(3),
      simulationMs: this.performanceTimingSnapshot?.simulationMs ?? 0,
      playerMs: this.performanceTimingSnapshot?.playerMs ?? 0,
      aiMs: this.performanceTimingSnapshot?.aiMs ?? 0,
      uiMs: this.performanceTimingSnapshot?.uiMs ?? 0,
      renderMs: +renderMs.toFixed(3),
    };
}
