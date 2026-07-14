import * as THREE from 'three';
import { RaceCar } from '../physics.js';
import { getGridPosition } from '../grid-positioning.js';
import { createTeamTexture, loadTeamImage } from './team-textures.js';
import { selectAIPitStrategy } from '../race/race-strategy.js';
import { hideCarInterior, buildCarLODProxy } from './car-interior.js';

function setCarShadowPolicy(root, { cast = false, receive = true } = {}) {
  root?.traverse?.((object) => {
    if (!object.isMesh) return;
    object.castShadow = cast;
    object.receiveShadow = receive;
  });
}

export async function initAICars() {
  const aiCount = this.carSetup.aiCount || 0;
  if (aiCount === 0) return;

  const { createRacingLine, AIDriver, generateDriverPersonalityFromDriver, getRandomDriverPool, findNearestWaypoint } = await import('../ai/index.js');
  this.findNearestWaypoint = findNearestWaypoint;

  const curvatures = this.track.circuitLoader.computeCurvature(this.track.points);
  const trackId = this.selectedTrack?.id || 'monza';
  this.racingLine = await createRacingLine(this.track.points, curvatures, this.track.barrierColliders, { 
    verbose: false,
    trackId: trackId,
    trackLimits: {
      leftPoints: this.track.leftPoints,
      rightPoints: this.track.rightPoints,
    }
  });

  // Phase 1: Evaluate the racing line
  const { evaluateLine } = await import('../ai/index.js');
  const evaluation = evaluateLine(this.racingLine, this.track.barrierColliders, null, {
    trackLimits: {
      leftPoints: this.track.leftPoints,
      rightPoints: this.track.rightPoints,
    }
  });
  console.log('=== Racing Line Evaluation (AI Mode) ===');
  console.log(`Lap Time: ${evaluation.lapTime.toFixed(3)}s`);
  console.log(`Avg Speed: ${(evaluation.avgSpeed * 3.6).toFixed(1)} km/h`);
  console.log(`Max Speed: ${(evaluation.maxSpeed * 3.6).toFixed(1)} km/h`);
  console.log(`Min Speed: ${(evaluation.minSpeed * 3.6).toFixed(1)} km/h`);
  console.log(`Total Score: ${evaluation.totalScore.toFixed(3)}`);
  console.log(`Penalties:`, evaluation.penalties);
  console.log(`Waypoints: ${evaluation.waypointCount}, Length: ${evaluation.totalLength.toFixed(0)}m`);

  if (this.findNearestWaypoint) {
    const n = this.racingLine.waypoints.length;
    const searchLimit = Math.floor(n * 0.1);
    let bestWp = 0;
    let bestDist = Infinity;
    for (let i = 0; i < searchLimit; i++) {
      const wp = this.racingLine.waypoints[i];
      const dx = this.car.position.x - wp.x;
      const dz = this.car.position.z - wp.z;
      const dist = dx * dx + dz * dz;
      if (dist < bestDist) {
        bestDist = dist;
        bestWp = i;
      }
    }
    // For race starts, calculate waypoint based on grid position
    // For practice/qualifying, use position-based waypoint
    // Use findNearestWaypoint for accurate positioning (same as AI cars)
    this.playerWaypoint = this.findNearestWaypoint(
      this.car.position.x,
      this.car.position.z,
      this.racingLine,
      0
    );
  }

  this.aiCars = [];

  // Get random driver pool for AI selection
  const playerTeam = this.spectatorMode ? null : (this.carSetup.team || null);
  const selectedDrivers = Array.isArray(this.carSetup.aiDriverPool) && this.carSetup.aiDriverPool.length >= aiCount
    ? this.carSetup.aiDriverPool.slice(0, aiCount)
    : getRandomDriverPool(aiCount, playerTeam, []);
  
  // Generate all personalities first so we can pre-load textures
  const personalities = [];
  for (let i = 0; i < selectedDrivers.length; i++) {
    personalities.push(generateDriverPersonalityFromDriver(selectedDrivers[i], i, this.carSetup.difficulty || 'hard'));
  }

  // Pre-load all unique team images before creating cars
  // Pre-load all unique team images and create one texture per team
  const uniqueTeams = [...new Set(personalities.map(p => p.teamName || 'Zenith Motorsport'))];
  const teamTextureMap = {};
  await Promise.all(uniqueTeams.map(async (team) => {
    const img = await loadTeamImage(team);
    teamTextureMap[team] = createTeamTexture(this.chassisRefTexture, img);
  }));

  for (let i = 0; i < aiCount; i++) {
    const aiCar = new RaceCar();
    const weather = this.carSetup.weatherConfig || {};
    const wetness = weather.initialWetness || 0;
    const rain = weather.rainIntensity || 0;
    const compounds = wetness >= 0.7 || rain >= 6
      ? ['WET']
      : (wetness >= 0.2 || rain > 0 ? ['INTER'] : ['SOFT', 'MEDIUM', 'HARD']);
    aiCar.setTireCompound(compounds[Math.floor(Math.random() * compounds.length)]);
    if (this.carSetup.tirePressure) {
      aiCar.setTirePressure(this.carSetup.tirePressure.front, this.carSetup.tirePressure.rear);
    }
    aiCar.setFuel(30 + Math.random() * 40);
    aiCar.setDamageMode('realistic');

    const performance = 0.97 + Math.random() * 0.03;
    aiCar.performanceMultiplier = performance;

    const startPos = this.track.getStartPosition();
    const startAngle = this.track.getStartAngle();

    // Calculate grid position, skipping player's position
    const playerGridPos = this.spectatorMode ? Infinity : (this.carSetup.gridPosition || 5);
    let gridPos = i + 1;
    if (gridPos >= playerGridPos) {
      gridPos++; // Skip player's grid spot
    }
    const gridPosition = getGridPosition(startPos, startAngle, gridPos);

    aiCar.position.x = gridPosition.x;
    aiCar.position.z = gridPosition.z;
    aiCar.angle = gridPosition.angle;

    const personality = personalities[i];
    aiCar.driverCode = personality.driverCode;
    aiCar.driverName = personality.driverName;
    aiCar.teamName = personality.teamName;
    const ai = new AIDriver(this.racingLine, personality, this.track.barrierColliders);
    ai.game = this;

    const carGroup = this.carVisualTemplate.clone();
    carGroup.userData.subsystem = 'cars';
    // A full AI grid casting detailed self-shadows dominates the shadow pass.
    // AI cars still receive shadows; the player/focus car provides the dynamic caster.
    setCarShadowPolicy(carGroup, { cast: false, receive: true });
    hideCarInterior(carGroup); // AI cockpit interior is never on-camera — pure draw-call win
    const bodyGroup = carGroup.children.find(child => child.name !== 'WHEEL_GROUP');

    const driverTeam = personality.teamName || 'Zenith Motorsport';
    const teamTex = teamTextureMap[driverTeam];

    // Clone materials and apply team texture to chassis parts
    let chassisCount = 0;
    carGroup.traverse((child) => {
      if (child.isMesh && child.material) {
        const processMat = (mat) => {
          const cloned = mat.clone();
          if (cloned.name && cloned.name.toLowerCase().includes('car_chassis')) {
            cloned.map = teamTex;
            cloned.color.setHex(0xffffff);
            if (cloned.roughness > 0.8) cloned.roughness = 0.5;
            if (cloned.metalness > 0.5) cloned.metalness = 0.2;
            cloned.needsUpdate = true;
            chassisCount++;
          }
          return cloned;
        };
        if (Array.isArray(child.material)) {
          child.material = child.material.map(processMat);
        } else {
          child.material = processMat(child.material);
        }
      }
    });
    const rearRainLight = this.setupRearRainLight(carGroup, { useGlow: false });

    const group = new THREE.Group();
    group.userData.subsystem = 'cars';
    group.add(carGroup);
    group.position.copy(aiCar.position);
    group.rotation.y = -aiCar.angle;
    this.scene.add(group);

    const label = this.createDriverLabel(personality.driverCode, '#ffffff');
    group.add(label);

    // Find wheel spin pivots in the cloned model.
    // The clone inherits the player car's pivot structure from setupWheelAnimation,
    // so wheel nodes are already inside pivot groups. Find each wheel node's
    // parent pivot (the Group that createPivotAt created) and rotate that.
    const aiWheels = {};
    for (const key of ['RF', 'LF', 'LR', 'RR']) {
      const wheelNode = carGroup.getObjectByName('WHEEL_' + key);
      if (wheelNode && wheelNode.parent && wheelNode.parent.isGroup) {
        // For front wheels, the structure is steerPivot > spinPivot > wheelNode
        // For rear wheels, it's spinPivot > wheelNode
        let spinPivot = wheelNode.parent;
        // If the parent's parent is also a Group (steer pivot), use the inner one
        if (spinPivot.parent && spinPivot.parent.isGroup && spinPivot.parent !== carGroup) {
          spinPivot = wheelNode.parent;
        }
        aiWheels[key] = spinPivot;
      }
    }

    // LOD proxy: distant AI cars render as a merged low-poly version (~20 draw calls
    // vs ~187). Added as a sibling of carGroup under the same positioned outer group;
    // updateAIShadowLOD flips full/proxy visibility by distance. null => keep full only.
    const proxy = buildCarLODProxy(carGroup);
    if (proxy) group.add(proxy);

    this.aiCars.push({
      physics: aiCar, group, carGroup, proxy, bodyGroup, ai,
      raceStrategy: selectAIPitStrategy({
        track: this.selectedTrack || this.track,
        weather: this.carSetup.weatherConfig,
        teamName: personality.teamName,
        difficulty: this.carSetup.difficulty || 'hard',
        aiIndex: i,
        playerStrategy: this.raceStrategy,
      }),
      lapCount: 0,
      prevSignedDist: this.track.getLineSignedDistance
        ? this.track.getLineSignedDistance('finish', aiCar.position)
        : 0,
      hasStartedLap: false,
      lapStartTime: 0, lastLapTime: null, bestLapTime: null,
      driverCode: personality.driverCode,
      driverName: personality.driverName,
      teamName: personality.teamName,
      teamColor: personality.teamColor,
      label,
      rearRainLight,
      wheels: aiWheels,
      gridPosition: gridPos,
      // Performance optimization: LOD tracking for physics updates
      physicsUpdateCounter: 0,
      physicsUpdateInterval: 1,
    });

    // Find the nearest waypoint to car position
    // This ensures accurate waypoint initialization regardless of grid position or game mode
    ai.currentWaypoint = findNearestWaypoint(
      aiCar.position.x,
      aiCar.position.z,
      this.racingLine,
      0
    );
  }

  for (const aiCar of this.aiCars) {
    this.updateRearRainLight?.(aiCar.rearRainLight, {
      forceVisible: true,
      lapState: 'racing',
      rainIntensity: 1,
      tireCompound: 'INTER',
      time: 0,
    });
    // Make LOD proxies visible for this warm-up so their (normalized-geometry + merged-
    // material) shader variants compile NOW, not lazily mid-race as cars spread — those
    // lazy compiles were the first-lap frame drops.
    if (aiCar.proxy) aiCar.proxy.visible = true;
  }
  this.renderer?.compile?.(this.scene, this.camera);
  this.renderer?.render?.(this.scene, this.camera);
  for (const aiCar of this.aiCars) {
    aiCar.rearRainLight.warmedUp = true;
    this.updateRearRainLight?.(aiCar.rearRainLight);
    if (aiCar.proxy) aiCar.proxy.visible = false; // back to hidden; updateAIShadowLOD manages it
  }
}

export function jumpToTrackWaypoint(direction = 1, step = 1) {
  const waypoints = this.track?.worldCenterline || [];
  if (!this.car || waypoints.length === 0) return;

  if (this.debugWaypointIndex === null) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < waypoints.length; i++) {
      const wp = waypoints[i];
      const dx = this.car.position.x - wp.x;
      const dz = this.car.position.z - wp.z;
      const dist = dx * dx + dz * dz;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    this.debugWaypointIndex = bestIdx;
  }

  const n = waypoints.length;
  this.debugWaypointIndex = (this.debugWaypointIndex + direction * step + n) % n;
  const wp = waypoints[this.debugWaypointIndex];
  const next = waypoints[(this.debugWaypointIndex + 1) % n];
  const angle = Math.atan2(next.z - wp.z, next.x - wp.x);
  const ground = this.track.getElevationAt ?
    this.track.getElevationAt(wp.x, wp.z) :
    { y: wp.y || 0 };

  this.car.position.x = wp.x;
  this.car.position.y = ground.y + (this.carGroundOffset || 0.35);
  this.car.position.z = wp.z;
  this.car.velocity.set(0, 0, 0);
  this.car.angularVelocity = 0;
  this.car.angle = angle;
  this.car.steerAngle = 0;
  this.car.lastThrottle = 0;
  this.car.lastBrake = 0;
  if (this.carGroup) {
    this.carGroup.position.set(this.car.position.x, this.car.position.y, this.car.position.z);
    this.carGroup.rotation.y = -this.car.angle;
  }

  this.playerWaypoint = this.debugWaypointIndex;
  this.prevSignedDist = null;
  console.log(`Jumped to track waypoint ${this.debugWaypointIndex}/${n - 1}`, {
    x: Number(wp.x.toFixed(1)),
    z: Number(wp.z.toFixed(1)),
  });
}

export function getRaceProgress(lapCount, waypoint, hasStartedLap) {
  const totalLength = this.racingLine?.totalLength || 0;
  const dist = this.racingLine?.cumulativeDistances?.[waypoint] || 0;

  // Cache finish-line racing-line distance. AI target waypoints don't reset to 0
  // immediately after crossing — they keep incrementing until the targeting window
  // wraps (~3s). During that window dist is near totalLength, which inflates progress
  // by almost a full lap. Correct by treating post-finish dist as dist - totalLength.
  if (this._finishLineRacingDist === undefined) {
    const finishCircuitDist = this.track?.lines?.finish?.distance;
    const trackLen = this.track?.length || 0;
    this._finishLineRacingDist = (finishCircuitDist != null && trackLen > 0 && totalLength > 0)
      ? (finishCircuitDist / trackLen) * totalLength
      : 0;
  }
  const finishLineDist = this._finishLineRacingDist;

  if (
    this.gameMode === 'race' &&
    (lapCount || 0) === 0 &&
    !hasStartedLap &&
    totalLength > 0 &&
    dist > totalLength * 0.5
  ) {
    return dist - totalLength;
  }

  // Post-finish zone: lapCount already incremented but waypoint hasn't wrapped yet.
  const withinLap = ((lapCount || 0) >= 1 && finishLineDist > 0 && dist > finishLineDist)
    ? dist - totalLength   // small negative value just past finish → correct ordering
    : dist;

  return (lapCount || 0) * totalLength + withinLap;
}

export function getRaceLapDistance(waypoint) {
  return this.racingLine?.cumulativeDistances?.[waypoint] || 0;
}

export function getSectorForDistance(distance) {
  const totalLength = this.racingLine?.totalLength || this.track?.length || 0;
  if (!Number.isFinite(distance) || totalLength <= 0) return '?';

  const wrapped = ((distance % totalLength) + totalLength) % totalLength;
  const lineSector2 = this.track?.lines?.sector2;
  const lineSector3 = this.track?.lines?.sector3;
  if (lineSector2 && lineSector3) {
    const sourceLength = this.track?.length || totalLength;
    const scale = sourceLength > 0 ? totalLength / sourceLength : 1;
    if (wrapped < lineSector2.distance * scale) return 1;
    if (wrapped < lineSector3.distance * scale) return 2;
    return 3;
  }

  const splits = this.track?.sectorSplits || [];
  const sector2 = splits.find(split => split.sector === 2);
  const sector3 = splits.find(split => split.sector === 3);

  if (sector2 && sector3) {
    const sourceLength = this.track?.length || totalLength;
    const scale = sourceLength > 0 ? totalLength / sourceLength : 1;
    const sector2Distance = sector2.distance * scale;
    const sector3Distance = sector3.distance * scale;
    if (wrapped < sector2Distance) return 1;
    if (wrapped < sector3Distance) return 2;
    return 3;
  }

  return Math.min(3, Math.floor((wrapped / totalLength) * 3) + 1);
}

export function getStartLineSignedDistance(position) {
  if (!this.track || !position) return 0;
  if (this.track.getLineSignedDistance) {
    return this.track.getLineSignedDistance('start', position);
  }
  const sp = this.track.getStartPosition();
  const sa = this.track.getStartAngle();
  const dx = position.x - sp.x;
  const dz = position.z - sp.z;
  return dx * Math.cos(sa) + dz * Math.sin(sa);
}

export function getFinishLineSignedDistance(position) {
  if (!this.track || !position) return 0;
  if (this.track.getLineSignedDistance) {
    return this.track.getLineSignedDistance('finish', position);
  }
  return this.getStartLineSignedDistance(position);
}
