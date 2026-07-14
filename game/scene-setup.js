/**
 * game/scene-setup.js — Three.js scene / car-model / lighting / skybox construction
 * (setupScene, setupThree, createCar + helpers, rain-light, loadSkybox, prewarmRenderPipeline),
 * extracted verbatim from the misnamed game/camera-controls.js. Game.prototype mixin.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RaceCar } from '../physics.js';
import { Track } from '../track.js';
import { EnvironmentLoader } from '../environment-loader.js';
import { ParticleEffects } from '../particle-effects.js';
import { AudioManager } from '../audio.js';
import { SteeringDisplay } from '../steering-display.js';
import { getGridPosition } from '../grid-positioning.js';
import { PitStopManager } from '../pit-stop-manager.js';
import { createAsphaltMaterial, createAsphaltWearTexture } from '../track/asphalt-material.js';
import { WeatherSystem } from '../weather-system.js';
import { WeatherVisuals } from '../weather-visuals.js';
import { CAMERA_MODES, CAMERA_MODE_LABELS, DRIVING_CAMERA_MODES } from '../camera.js';
import { TEAM_TEXTURES, createTeamTexture } from './team-textures.js';
import { disableStaticShadowCasting, freezeStaticMatrices } from './camera-controls.js';
import { GhostManager } from '../ghosts/ghost-manager.js';
import { ghostsEnabled } from '../ghosts/config.js';

export async function setupScene() {
    const envLoader = new EnvironmentLoader();
    const trackId = this.selectedTrack?.id || 'silverstone';
    const { config: envConfig, zones: envZones } = await envLoader.loadEnvironment(trackId);
    if (this.disposed || !this.isActiveGame?.()) return;
    this.envConfig = envConfig;
    this.envZones = envZones;

    const sc = envConfig.sky;
    this.scene.fog = new THREE.Fog(
      new THREE.Color(sc.fogColor), sc.fogNear, sc.fogFar * 0.7
    );

    const lc = envConfig.lighting;

    this.ambientLight = new THREE.AmbientLight(
      new THREE.Color(lc.ambient.color), lc.ambient.intensity
    );
    this.scene.add(this.ambientLight);

    this.sunLight = new THREE.DirectionalLight(
      new THREE.Color(lc.sun.color), lc.sun.intensity
    );
    this.sunShadowOffset = new THREE.Vector3(...lc.sun.position);
    this.sunLight.position.copy(this.sunShadowOffset);
    this.sunLight.target.position.set(0, 0, 0);
    this.sunLight.target.userData.dynamic = true;
    this.scene.add(this.sunLight.target);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 2048;
    this.sunLight.shadow.mapSize.height = 2048;
    this.sunLight.shadow.camera.left = -120;
    this.sunLight.shadow.camera.right = 120;
    this.sunLight.shadow.camera.top = 120;
    this.sunLight.shadow.camera.bottom = -120;
    this.sunLight.shadow.camera.near = 0.5;
    this.sunLight.shadow.camera.far = 400;
    this.sunLight.shadow.bias = -0.0002;
    this.sunLight.shadow.radius = lc.sun.shadowRadius ?? 2;
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight(
      new THREE.Color(lc.rim.color), lc.rim.intensity
    );
    this.rimLight.position.set(...lc.rim.position);
    this.scene.add(this.rimLight);

    this.hemiLight = new THREE.HemisphereLight(
      new THREE.Color(lc.hemisphere.skyColor),
      new THREE.Color(lc.hemisphere.groundColor),
      lc.hemisphere.intensity
    );
    this.scene.add(this.hemiLight);

    if (Number.isFinite(lc.exposure)) {
      this.renderer.toneMappingExposure = lc.exposure;
    }

    this.cockpitLight = new THREE.PointLight(0xfff8f0, 0, 5, 2);
    this.scene.add(this.cockpitLight);

    const gc = envConfig.ground;
    const groundGeo = new THREE.PlaneGeometry(5000, 5000, 320, 320);
    groundGeo.rotateX(-Math.PI / 2);

    let groundMat;
    if (gc.asphalt) {
      // Asphalt ground: reuse the main track's asphalt material (solid hue +
      // normal/AO detail, no photo albedo) with a light wear map for tear/mottle.
      // Used by surveyed tracks whose runoff is asphalt (e.g. Spielberg) — a
      // different hue from the racing surface.
      const tile = gc.asphaltTile || 2.5;            // metres per texture repeat
      const rep = 5000 / tile;
      groundMat = createAsphaltMaterial({
        color: new THREE.Color(gc.color || '#4e524e'),
        roughness: gc.roughness ?? 0.97,
        metalness: gc.metalness ?? 0.0,
        repeatX: rep,
        repeatY: rep,
        useAlbedoMap: false,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 4,
        side: THREE.DoubleSide,
      });
      const wear = createAsphaltWearTexture(gc.wearIntensity ?? 0.35);
      if (wear) {
        wear.wrapS = wear.wrapT = THREE.RepeatWrapping;
        wear.repeat.set(rep * 0.12, rep * 0.12);
        groundMat.map = wear;
      }
    } else {
      const loader = new THREE.TextureLoader();
      const texDir = `textures/${gc.texture}`;
      const useTextureMaps = gc.useTextureMaps !== false;
      const useAlbedoMap = useTextureMaps && gc.useAlbedoMap !== false;
      const grassAlbedo = useAlbedoMap ? loader.load(`${texDir}/albedo.png`) : null;
      const grassNormal = useTextureMaps && gc.useNormalMap !== false ? loader.load(`${texDir}/normal.png`) : null;
      const grassRoughness = useTextureMaps && gc.useRoughnessMap !== false ? loader.load(`${texDir}/roughness.png`) : null;
      const grassAO = useTextureMaps && gc.useAoMap !== false ? loader.load(`${texDir}/ao.png`) : null;

      const repeat = gc.textureRepeat || 25;
      [grassAlbedo, grassNormal, grassRoughness, grassAO].filter(Boolean).forEach(map => {
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.repeat.set(repeat, repeat);
      });
      if (grassAlbedo) grassAlbedo.colorSpace = THREE.SRGBColorSpace;

      const groundMaterialOptions = {
        color: new THREE.Color(gc.color),
        polygonOffset: true,
        polygonOffsetFactor: 2,
        polygonOffsetUnits: 4,
        side: THREE.DoubleSide,
      };
      groundMat = gc.unlit === true
        ? new THREE.MeshBasicMaterial(groundMaterialOptions)
        : new THREE.MeshStandardMaterial({
          ...groundMaterialOptions,
          map: grassAlbedo,
          normalMap: grassNormal,
          roughnessMap: grassRoughness,
          aoMap: grassAO,
          roughness: gc.roughness,
          metalness: gc.metalness,
          normalScale: new THREE.Vector2(gc.normalScale ?? 1.0, gc.normalScale ?? 1.0),
        });
    }

    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.y = 0;
    ground.receiveShadow = true;
    ground.renderOrder = 0; // Render first (before runoffs at 1)
    ground.userData.renderSurface = {
      kind: 'world_ground',
      source: 'game/camera-controls.js:setupScene',
    };
    this.scene.add(ground);
    this.groundMesh = ground;

    this.backgrounds = [
      '/backgrounds/clear.exr',
      '/backgrounds/cloudy.exr',
      '/backgrounds/golden.exr',
      '/backgrounds/rainy.exr',
      '/backgrounds/night.exr'
    ];
    const biomeIdx = this.backgrounds.indexOf(envConfig.sky.background);
    this.currentBackground = biomeIdx >= 0 ? biomeIdx : 1;

    const weatherPreset = this.carSetup?.weather;
    let initialSkyUrl;
    if (weatherPreset === 'clear') initialSkyUrl = '/backgrounds/clear.exr';
    else if (weatherPreset === 'light_cloud') initialSkyUrl = '/backgrounds/cloudy.exr';
    else if (weatherPreset === 'light_rain' || weatherPreset === 'heavy_rain') initialSkyUrl = '/backgrounds/rainy.exr';
    else initialSkyUrl = this.backgrounds[this.currentBackground];

    this.skyTexture = null;
    const tSky = performance.now();
    await this.loadSkybox(initialSkyUrl);
    console.log(`[load] skybox (${initialSkyUrl}): ${(performance.now() - tSky).toFixed(0)}ms`);
    if (this.disposed || !this.isActiveGame?.()) return;

    const tTrack = performance.now();
    if (this.selectedTrack) this.selectedTrack.envZones = envZones;
    this.track = new Track(this.scene, this.selectedTrack);
    await this.track.ready;
    console.log(`[load] track build: ${(performance.now() - tTrack).toFixed(0)}ms`);
    if (this.disposed || !this.isActiveGame?.()) return;

    // Initialize weather system
    const weatherConfig = this.carSetup.weatherConfig || {
      initialWetness: 0.0,
      rainIntensity: 0,
      trackTemp: 35,
      ambientTemp: 25,
      windSpeed: 0,
      windDirection: 0,
      dynamic: false
    };
    this.weatherSystem = new WeatherSystem(this.track.points, weatherConfig, null);
    this.weatherVisuals = new WeatherVisuals(this);

    await this.envRenderer.loadTerrainHeightmap(trackId);
    this.envRenderer.displaceTerrain();

    this.startingLights = this.track.startingLights || null;

    const tEnv = performance.now();
    this.envRenderer.addTracksideDetails();
    console.log(`[load] trackside details: ${(performance.now() - tEnv).toFixed(0)}ms`);

    this.car = new RaceCar();
    this.car.setTireCompound(this.carSetup.tireCompound);
    if (this.carSetup.tirePressure) {
      this.car.setTirePressure(this.carSetup.tirePressure.front, this.carSetup.tirePressure.rear);
    }
    this.car.setFuel(this.carSetup.fuel);
    this.car.setDamageMode(this.carSetup.damageMode);
    if (this.carSetup.tcEnabled !== undefined) this.car.setTC(this.carSetup.tcEnabled);
    if (this.carSetup.absEnabled !== undefined) this.car.setABS(this.carSetup.absEnabled);

    const startPos = this.track.getStartPosition();
    const startAngle = this.track.getStartAngle();
    const latX = -Math.sin(startAngle);
    const latZ = Math.cos(startAngle);
    
    // Position player car using the same grid function as AI cars. In
    // qualifying, start at pit exit so the out lap begins naturally and timing
    // waits for the first start-line crossing.
    const playerGridPos = this.carSetup.gridPosition || 5;
    const playerGridPosition = this.gameMode === 'qualifying'
      ? this.getQualifyingStartPosition(startPos, startAngle)
      : getGridPosition(startPos, startAngle, playerGridPos);
    this.car.position.x = playerGridPosition.x;
    this.car.position.z = playerGridPosition.z;
    this.car.position.y = (playerGridPosition.y ?? startPos.y ?? 0) + 0.35;
    this.car.angle = playerGridPosition.angle;

    await this.createCar();
    if (this.disposed || !this.isActiveGame?.()) return;
    await this.initAICars();
    if (this.disposed || !this.isActiveGame?.()) return;

    if (this.spectatorMode && this.carGroup) {
      this.carGroup.visible = false;
      this.car.position.x = startPos.x + latX * 5000;
      this.car.position.z = startPos.z + latZ * 5000;
      this.car.velocity.set(0, 0, 0);
      this.playerGridPos = null;
    }

    // Set up pit stop system
    this.pitStopManager = null;
    if (!this.spectatorMode && this.track.pitLane) {
      this.pitStopManager = new PitStopManager(this.track.pitLane, this);
      const playerTeamForPit = this.carSetup?.team || 'Zenith Motorsport';
      const playerBoxIndex = this.pitStopManager.getPitBoxForTeam(playerTeamForPit, 0);
      this.pitStopManager.registerCar('player', this.car, playerBoxIndex, playerTeamForPit);

      // Create pit box marker for player
      const marker = this.track.pitLane.createPitBoxMarker(
        playerBoxIndex,
        this.scene,
        0x00d2be
      );
      this.pitStopManager.pitBoxMarker = marker;
      
      // Create stopping zone visualization
      const stoppingZone = this.track.pitLane.createStoppingZone(
        playerBoxIndex,
        this.scene
      );
      this.pitStopManager.stoppingZone = stoppingZone;
      
      // Highlight player's pit box
      this.track.pitLane.highlightPitBox(playerBoxIndex, 0xff8000);

      // Register AI cars with their team pit boxes
      if (this.aiCars) {
        for (const aiCar of this.aiCars) {
          this.pitStopManager.registerCar(aiCar.driverCode, aiCar.physics, -1, aiCar.teamName);
        }
      }
    }

    // Generate racing line for solo practice and qualifying modes (no AI cars).
    // The line provides waypoint distance for lap/sector timing even when hidden.
    if ((this.gameMode === 'solo_practice' || this.gameMode === 'qualifying') && !this.racingLine) {
      await this.generateRacingLineForSoloPractice();
    }

    this.hudManager.setup();

    if (this.aiCars && this.aiCars.length > 0) {
      this.lapState = 'waiting';
    } else {
      // Solo practice - start in waiting state so user can press L to begin
      this.lapState = 'waiting';
    }
    this.prevSignedDist = null;
    this.playerLapCount = 0;
    this.playerWaypoint = 0;
    this.playerHasStartedLap = false;

    if (this.spectatorMode && this.aiCars && this.aiCars.length > 0) {
      this.startRaceCountdown();
    }

    disableStaticShadowCasting(this.scene);
    freezeStaticMatrices(this.scene);

    // Pre-warm shaders and materials for all camera modes to avoid first-time frame drops
    // This compiles all materials and uploads textures to GPU before gameplay starts
    await this.prewarmRenderPipeline?.();

    // Ghost subsystem: built after the car template + racing line exist and
    // after the static-matrix freeze (the ghost group flags itself dynamic).
    // init() opens IndexedDB and loads the compatible personal-best ghost.
    if (ghostsEnabled() && !this.disposed) {
      this.ghostManager = new GhostManager(this);
      await this.ghostManager.init();
    }

    this.startTelemetry?.();
    this.animate(0);
  }

export function getQualifyingStartPosition(fallbackStartPos, fallbackStartAngle) {
    const pitLane = this.track?.pitLane;
    if (!pitLane || !pitLane.centerline || pitLane.centerline.length < 2) {
      return getGridPosition(fallbackStartPos, fallbackStartAngle, this.carSetup.gridPosition || 5);
    }

    const startDistance = Math.max(0, pitLane.exitStartDistance ?? pitLane.totalLength * 0.7);
    const sampleDistance = Math.min(pitLane.totalLength || startDistance + 5, startDistance + 6);
    const start = pitLane._getPositionAtDistance(startDistance);
    const next = pitLane._getPositionAtDistance(sampleDistance);
    const angle = Math.atan2(next.z - start.z, next.x - start.x);
    const ground = this.track.getElevationAt
      ? this.track.getElevationAt(start.x, start.z)
      : { y: start.y || fallbackStartPos.y || 0 };

    return {
      x: start.x,
      z: start.z,
      y: ground.y,
      angle: Number.isFinite(angle) ? angle : fallbackStartAngle,
    };
  }

export function setupThree() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0x9bb0c4, 150, 560);

    this.camera = new THREE.PerspectiveCamera(75,
      this.canvas.clientWidth / this.canvas.clientHeight, 0.1, 5000);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true
    });
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.75;
    
    console.log('WebGL Renderer Info:', {
      outputColorSpace: this.renderer.outputColorSpace,
      toneMapping: this.renderer.toneMapping,
      toneMappingExposure: this.renderer.toneMappingExposure
    });
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    this.handleResize = () => {
      if (this.disposed || !this.camera || !this.renderer) return;
      this.camera.aspect = this.canvas.clientWidth / this.canvas.clientHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight);
    };
    window.addEventListener('resize', this.handleResize);
  }

export function createProceduralCar() {
    const chassisGeo = new THREE.BoxGeometry(4.8, 0.5, 1.6);
    const chassisMat = new THREE.MeshPhongMaterial({
      color: 0xcc0000, shininess: 80, specular: 0x222222
    });
    const chassis = new THREE.Mesh(chassisGeo, chassisMat);
    chassis.position.y = 0.35;
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    this.carGroup.add(chassis);
  }

export function createPivotAt(node, center) {
    const pivot = new THREE.Group();
    pivot.position.set(center.x, center.y, center.z);
    const parent = node.parent;
    const origPos = node.position.clone();
    parent.remove(node);
    node.position.set(origPos.x - center.x, origPos.y - center.y, origPos.z - center.z);
    pivot.add(node);
    parent.add(pivot);
    return pivot;
  }

// Smallest-eigenvector (best-fit plane normal) of a symmetric 3x3 covariance
// [xx,xy,xz,yy,yz,zz], via a few Jacobi sweeps. For a thin tyre ring this is the
// axle direction. Returns a normalized THREE.Vector3.
function smallestPrincipalAxis([xx, xy, xz, yy, yz, zz]) {
  const M = [[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]];
  const V = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let it = 0; it < 24; it++) {
    let p = 0, q = 1, mx = Math.abs(M[0][1]);
    if (Math.abs(M[0][2]) > mx) { mx = Math.abs(M[0][2]); p = 0; q = 2; }
    if (Math.abs(M[1][2]) > mx) { mx = Math.abs(M[1][2]); p = 1; q = 2; }
    if (mx < 1e-12) break;
    const th = 0.5 * Math.atan2(2 * M[p][q], M[q][q] - M[p][p]);
    const c = Math.cos(th), s = Math.sin(th);
    for (let k = 0; k < 3; k++) { const a = M[p][k], b = M[q][k]; M[p][k] = c * a - s * b; M[q][k] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = M[k][p], b = M[k][q]; M[k][p] = c * a - s * b; M[k][q] = s * a + c * b; }
    for (let k = 0; k < 3; k++) { const a = V[k][p], b = V[k][q]; V[k][p] = c * a - s * b; V[k][q] = s * a + c * b; }
  }
  const eig = [M[0][0], M[1][1], M[2][2]];
  let si = 0;
  if (eig[1] < eig[si]) si = 1;
  if (eig[2] < eig[si]) si = 2;
  return new THREE.Vector3(V[0][si], V[1][si], V[2][si]).normalize();
}

// The tyre meshes carry realistic camber baked in (~4° front, ~1° rear), so the
// true axle is tilted off the WHEEL node's local X. Spinning about local X coned
// the tyre — a visible roll wobble. Derive the real axle by PCA over the tyre
// vertices in world space (smallest spread = axle), returned as a world-space dir.
function computeTyreAxleWorld(carModel, key) {
  const tyre = carModel.getObjectByName('TYRE_' + key);
  if (!tyre) return null;
  carModel.updateMatrixWorld(true);
  const samples = [];
  let n = 0, mx = 0, my = 0, mz = 0;
  const v = new THREE.Vector3();
  tyre.traverse((o) => {
    const pos = o.isMesh && o.geometry?.attributes?.position;
    if (!pos) return;
    const stride = Math.max(1, Math.floor(pos.count / 600)); // subsample for speed
    for (let i = 0; i < pos.count; i += stride) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      samples.push(v.x, v.y, v.z);
      mx += v.x; my += v.y; mz += v.z; n++;
    }
  });
  if (n < 8) return null;
  mx /= n; my /= n; mz /= n;
  let xx = 0, xy = 0, xz = 0, yy = 0, yz = 0, zz = 0;
  for (let i = 0; i < samples.length; i += 3) {
    const dx = samples[i] - mx, dy = samples[i + 1] - my, dz = samples[i + 2] - mz;
    xx += dx * dx; xy += dx * dy; xz += dx * dz; yy += dy * dy; yz += dy * dz; zz += dz * dz;
  }
  return smallestPrincipalAxis([xx, xy, xz, yy, yz, zz]);
}

export function setupWheelAnimation(carModel) {
    // Update matrix world to ensure accurate bounding box calculations
    carModel.updateMatrixWorld(true);

    for (const key of ['RF', 'LF', 'LR', 'RR']) {
      const wheelNode = carModel.getObjectByName('WHEEL_' + key);
      if (wheelNode) {
        // Use bounding box of entire wheel node hierarchy
        const box = new THREE.Box3().setFromObject(wheelNode);
        const worldCenter = box.getCenter(new THREE.Vector3());
        const parent = wheelNode.parent;
        const localCenter = parent.worldToLocal(worldCenter.clone());

        const pivot = this.createPivotAt(wheelNode, {
          x: localCenter.x,
          y: localCenter.y,
          z: localCenter.z
        });
        this.wheels[key].spinPivot = pivot;

        // Spin about the tyre's TRUE (cambered) axle rather than the node's
        // untilted X, so the tyre rolls in-plane instead of coning. Store the
        // axle in the pivot's local frame; with steer applied on the parent
        // above it, the spin axis steers along with the wheel.
        const axleWorld = computeTyreAxleWorld(carModel, key);
        let spinAxis = new THREE.Vector3(1, 0, 0);
        if (axleWorld) {
          pivot.updateWorldMatrix(true, false);
          const invRot = new THREE.Matrix4().extractRotation(pivot.matrixWorld).invert();
          spinAxis = axleWorld.clone().applyMatrix4(invRot).normalize();
          // PCA axis sign is arbitrary; keep the existing +X spin direction.
          if (spinAxis.x < 0) spinAxis.negate();
        }
        this.wheels[key].spinAxis = spinAxis;
      }
    }

    for (const key of ['RF', 'LF']) {
      const spinPivot = this.wheels[key].spinPivot;
      if (spinPivot) {
        const steerPivot = new THREE.Group();
        const parent = spinPivot.parent;
        steerPivot.position.copy(spinPivot.position);
        parent.remove(spinPivot);
        spinPivot.position.set(0, 0, 0);
        steerPivot.add(spinPivot);
        parent.add(steerPivot);
        this.wheels[key].steerPivot = steerPivot;
      }
    }

    const steerNode = carModel.getObjectByName('STEER_HR');
    if (steerNode) {
      carModel.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(steerNode);
      const worldCenter = box.getCenter(new THREE.Vector3());
      const parent = steerNode.parent;
      const localCenter = parent.worldToLocal(worldCenter.clone());
      this.steeringWheelPivot = this.createPivotAt(steerNode, { x: localCenter.x, y: localCenter.y, z: localCenter.z });
    }

    this.rimNodes = {};
  for (const key of ['RF', 'LF', 'LR', 'RR']) {
    this.rimNodes[key] = {
      static: carModel.getObjectByName('RIM_' + key),
      blur: carModel.getObjectByName('RIM_BLUR_' + key),
    };
  }

  if (this.wheelGroup) {
    carModel.updateMatrixWorld(true);
    this.wheelGroup.updateMatrixWorld(true);
    for (const key of ['RF', 'LF', 'LR', 'RR']) {
      const wheelData = this.wheels[key];
      const wheelRoot = wheelData?.steerPivot || wheelData?.spinPivot;
      if (wheelRoot) {
        this.wheelGroup.attach(wheelRoot);
      }
    }
  }
  }

export function setupComponentMeshes(carModel) {
    // Track component meshes for visual damage
    this.carComponentMeshes = {
      frontWing: carModel.getObjectByName('FWING'),
      rearWing: carModel.getObjectByName('_ADD_RWING'),
      nose: carModel.getObjectByName('NOSE2') || carModel.getObjectByName('NOSE3'),
      body: carModel.getObjectByName('MAIN_BODY'),
      halo: carModel.getObjectByName('HALO'),
      floor: null, // May not have separate mesh
    };
    
    // Find tire meshes for compound color updates
    this.tireMeshes = [];
    carModel.traverse((child) => {
      if (child.isMesh && child.name && 
          (child.name.includes('TIRE') || child.name.includes('TYRE'))) {
        this.tireMeshes.push(child);
        // Store original material for restoration
        if (!child.userData.originalMaterial) {
          child.userData.originalMaterial = child.material;
        }
      }
    });
    
    // Store original positions/rotations for damage deformation
    this.originalTransforms = {};
    for (const [key, mesh] of Object.entries(this.carComponentMeshes)) {
      if (mesh) {
        this.originalTransforms[key] = {
          position: mesh.position.clone(),
          rotation: mesh.rotation.clone(),
          scale: mesh.scale.clone()
        };
      }
    }
    
    // Initialize tire visuals with current compound
    this.updateTireVisuals();
  }
  
export function updateTireVisuals() {
    if (!this.tireMeshes || !this.car) return;
    
    const compound = this.car.tireCompound || 'MEDIUM';
    const colors = {
      SOFT: 0xff0000,    // Red
      MEDIUM: 0xffff00,  // Yellow
      HARD: 0xffffff,    // White
      INTER: 0x00ff00,   // Green
      WET: 0x0088ff      // Blue
    };
    
    const color = colors[compound] || colors.MEDIUM;
    
    this.tireMeshes.forEach(mesh => {
      if (mesh.material) {
        // Clone material if it's shared to avoid affecting other cars
        if (!mesh.userData.tireMaterial) {
          mesh.userData.tireMaterial = mesh.material.clone();
          mesh.material = mesh.userData.tireMaterial;
        }
        // Update tire sidewall color
        mesh.material.color.setHex(color);
        mesh.material.needsUpdate = true;
      }
    });
  }
  
export function updateCarVisualDamage() {
    if (!this.carComponentMeshes || !this.car) return;
    
    const components = this.car.components;
    
    // Update front wing
    const fwMesh = this.carComponentMeshes.frontWing;
    if (fwMesh) {
      const fwDamage = components.frontWing.damage / 100;
      if (components.frontWing.detached) {
        fwMesh.visible = false;
      } else if (fwDamage > 0.15) {
        // Bend wing based on damage (more visible)
        const bendAmount = fwDamage * 0.5;
        fwMesh.rotation.x = this.originalTransforms.frontWing.rotation.x + bendAmount;
        // More noticeable opacity change
        fwMesh.traverse((child) => {
          if (child.isMesh && child.material) {
            child.material.transparent = true;
            child.material.opacity = Math.max(0.4, 1 - fwDamage * 0.6);
            // Tint red for damage
            if (fwDamage > 0.4 && child.material.color) {
              child.material.color.setRGB(1, 1 - fwDamage * 0.5, 1 - fwDamage * 0.5);
            }
          }
        });
      }
    }
    
    // Update rear wing
    const rwMesh = this.carComponentMeshes.rearWing;
    if (rwMesh) {
      const rwDamage = components.rearWing.damage / 100;
      if (components.rearWing.detached) {
        rwMesh.visible = false;
      } else if (rwDamage > 0.15) {
        const bendAmount = rwDamage * 0.4;
        rwMesh.rotation.x = this.originalTransforms.rearWing.rotation.x - bendAmount;
        rwMesh.traverse((child) => {
          if (child.isMesh && child.material) {
            child.material.transparent = true;
            child.material.opacity = Math.max(0.4, 1 - rwDamage * 0.6);
            if (rwDamage > 0.4 && child.material.color) {
              child.material.color.setRGB(1, 1 - rwDamage * 0.5, 1 - rwDamage * 0.5);
            }
          }
        });
      }
    }
    
    // Update nose
    const noseMesh = this.carComponentMeshes.nose;
    if (noseMesh) {
      const noseDamage = components.nose.damage / 100;
      if (noseDamage > 0.5) {
        // Crumple nose
        const scale = 1 - noseDamage * 0.2;
        noseMesh.scale.set(
          this.originalTransforms.nose.scale.x * scale,
          this.originalTransforms.nose.scale.y,
          this.originalTransforms.nose.scale.z
        );
      }
    }
    
    // Update wheels for suspension damage
    for (const wheelKey of ['FL', 'FR', 'RL', 'RR']) {
      const suspension = components.suspension[wheelKey];
      const wheel = components.wheels[wheelKey];
      const wheelData = this.wheels[wheelKey];
      
      if (wheelData && wheelData.spinPivot) {
        if (wheel.detached) {
          wheelData.spinPivot.visible = false;
        } else if (suspension.broken) {
          // Tilt wheel for broken suspension
          wheelData.spinPivot.rotation.z = wheelKey.includes('L') ? 0.5 : -0.5;
          wheelData.spinPivot.rotation.x = 0.3;
        } else if (suspension.damage > 50) {
          // Slight tilt for damaged suspension
          const tilt = (suspension.damage - 50) / 50 * 0.2;
          wheelData.spinPivot.rotation.z = wheelKey.includes('L') ? tilt : -tilt;
        }
      }
    }
  }

export function setupRearRainLight(carModel, options = {}) {
    if (!carModel) return null;

    const rearRainLightMeshes = [];
    const rearRainLightMaterials = [];
    const addLightMesh = (mesh) => {
      if (!mesh?.isMesh || !mesh.material || rearRainLightMeshes.includes(mesh)) return;
      rearRainLightMeshes.push(mesh);
      const processMaterial = (material) => {
        const cloned = material.clone();
        cloned.transparent = true;
        cloned.opacity = 0;
        cloned.depthWrite = false;
        cloned.color?.setHex(0x050000);
        if (cloned.emissive) {
          cloned.emissive.setHex(0x000000);
          cloned.emissiveIntensity = 0;
        }
        cloned.needsUpdate = true;
        rearRainLightMaterials.push(cloned);
        return cloned;
      };

      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map(processMaterial)
        : processMaterial(mesh.material);
    };

    const getMaterialNames = (mesh) => {
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      return materials.map(material => material?.name || '').filter(Boolean);
    };

    carModel.updateMatrixWorld(true);
    const candidates = [];
    carModel.traverse((child) => {
      if (!child.isMesh || !child.material) return;
      const materialNames = getMaterialNames(child);
      const isRearLightName = /g_light_rain|rain/i.test(child.name || '');
      const usesF1RearLightMaterial = materialNames.some(name => /2022_light/i.test(name));
      if (!isRearLightName && !usesF1RearLightMaterial) return;

      const box = new THREE.Box3().setFromObject(child);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      candidates.push({
        mesh: child,
        name: child.name || '(unnamed)',
        materialNames,
        center: center.toArray().map(value => Number(value.toFixed(3))),
        size: size.toArray().map(value => Number(value.toFixed(3))),
        score: Math.max(size.x, size.y, size.z),
        exactRainName: isRearLightName,
      });
    });

    candidates.sort((a, b) => {
      if (a.exactRainName !== b.exactRainName) return a.exactRainName ? -1 : 1;
      return a.score - b.score;
    });

    const selectedCandidate = candidates[0];
    if (selectedCandidate) addLightMesh(selectedCandidate.mesh);

    // No "glow" PointLight: an omnidirectional point light at the tail leaked red into
    // the cockpit (flashing at ~5Hz with the rear light) and added a per-car point light
    // to every material's shader. The emissive rear-light meshes above already provide
    // the visible glow, so the light itself is pure downside.
    const glow = null;

    const rearRainLight = { meshes: rearRainLightMeshes, materials: rearRainLightMaterials, glow };
    carModel.userData.rearRainLight = rearRainLight;
    this.updateRearRainLight(rearRainLight);
    return rearRainLight;
  }

export function warmupRearRainLight(rearRainLight) {
    if (!rearRainLight || rearRainLight.warmedUp) return;

    this.updateRearRainLight(rearRainLight, {
      forceVisible: true,
      lapState: 'racing',
      rainIntensity: 1,
      tireCompound: 'INTER',
      time: 0,
    });
    this.renderer?.compile?.(this.scene, this.camera);
    this.updateRearRainLight(rearRainLight);

    rearRainLight.warmedUp = true;
  }

export function updateRearRainLight(rearRainLight, state = {}) {
    if (!rearRainLight) return;

    const time = state.time ?? performance.now() * 0.001;
    const tireCompound = state.tireCompound || 'MEDIUM';
    const rainIntensity = Number.isFinite(state.rainIntensity) ? state.rainIntensity : 0;
    const wetTyre = tireCompound === 'INTER' || tireCompound === 'WET';
    const wetRunning = wetTyre || rainIntensity > 0.05;
    const harvesting = (state.ersHarvestKW || 0) > 8;
    const neutralized = !!state.pitLimiterActive || !!state.yellowFlagActive || !!state.safetyCarActive;
    const sessionActive = state.lapState === 'countdown' || state.lapState === 'racing';
    const active = !!state.forceVisible || (sessionActive && (wetRunning || harvesting || neutralized));
    const flashHz = wetRunning ? 4.0 : neutralized ? 3.0 : 5.0;
    const flashOn = active && Math.sin(time * Math.PI * 2 * flashHz) > -0.15;
    const visibleAmount = flashOn
      ? state.forceVisible ? 1 : wetRunning ? 1 : neutralized ? 0.85 : 0.7
      : 0;
    const emissiveIntensity = visibleAmount * (wetRunning ? 3.2 : 2.4);
    const isVisible = visibleAmount > 0;
    rearRainLight.lastState = {
      active,
      flashOn,
      harvesting,
      neutralized,
      rainIntensity,
      sessionActive,
      tireCompound,
      visibleAmount,
      wetRunning,
    };

    for (const mesh of rearRainLight.meshes || []) {
      mesh.visible = true;
      mesh.frustumCulled = false;
    }

    for (const material of rearRainLight.materials || []) {
      material.opacity = visibleAmount;
      if (visibleAmount > 0) {
        material.color?.setRGB(1, 0.06 + visibleAmount * 0.12, 0.04 + visibleAmount * 0.04);
      } else {
        material.color?.setHex(0x050000);
      }
      if (material.emissive) {
        material.emissive.setRGB(visibleAmount, visibleAmount * 0.08, visibleAmount * 0.02);
        material.emissiveIntensity = emissiveIntensity;
      }
      material.needsUpdate = true;
    }

    if (rearRainLight.glow) {
      rearRainLight.glow.intensity = visibleAmount > 0 ? 0.25 + visibleAmount * 1.15 : 0;
      rearRainLight.glow.distance = 1.1 + visibleAmount * 1.4;
    }
  }

export function createCar() {
    return new Promise((resolve) => {
      this.carGroup = new THREE.Group();
      this.carGroup.name = 'CAR_GROUP';
      this.carGroup.userData.subsystem = 'cars';
      this.wheelGroup = new THREE.Group();
      this.wheelGroup.name = 'WHEEL_GROUP';
      this.wheelGroup.userData.subsystem = 'cars';
      this.carGroup.add(this.wheelGroup);
      this.wheels = {
        RF: { spinPivot: null, steerPivot: null },
        LF: { spinPivot: null, steerPivot: null },
        LR: { spinPivot: null },
        RR: { spinPivot: null },
      };
      this.steeringWheelPivot = null;
      this.wheelSpinAngle = 0;

      const loader = new GLTFLoader();
      loader.load('models/racecar/gltf/car.gltf', (gltf) => {
        if (this.disposed || !this.isActiveGame?.()) {
          resolve();
          return;
        }
        const carModel = gltf.scene;
        carModel.userData.subsystem = 'cars';
        carModel.scale.set(0.5, 0.5, 0.5);
        carModel.position.y = 0;
        carModel.rotation.y = Math.PI / 2;
        this.wheelGroup.position.copy(carModel.position);
        this.wheelGroup.rotation.copy(carModel.rotation);
        this.wheelGroup.scale.copy(carModel.scale);

        // Get team from carSetup or default to Zenith Motorsport
        const playerTeam = this.carSetup?.team || 'Zenith Motorsport';
        const textureFile = TEAM_TEXTURES[playerTeam] || 'car_chassis_baseColor.png';
        const texturePath = `models/racecar/gltf/textures/${textureFile}`;
        
        console.log(`Loading player car with team: ${playerTeam}, texture: ${texturePath}`);
        
        let chassisMaterials = [];
        
        // First, collect all chassis materials
        carModel.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach(mat => {
              if (mat.isMeshStandardMaterial) {
                mat.envMapIntensity = 0.3;
              }
              // Collect chassis materials to apply texture when loaded
              if (mat.name && mat.name.toLowerCase().includes('car_chassis')) {
                chassisMaterials.push(mat);
              }
            });
          }
        });
        
        console.log(`Player: Found ${chassisMaterials.length} chassis materials`);

        // Save a reference to the GLTF chassis texture for AI cars to copy properties from
        this.chassisRefTexture = chassisMaterials[0]?.map;

        // Load player team image and create an independent texture
        const playerImg = new Image();
        playerImg.onload = () => {
          if (this.disposed || !this.isActiveGame?.()) return;
          const playerTex = createTeamTexture(this.chassisRefTexture, playerImg);
          chassisMaterials.forEach(mat => {
            mat.map = playerTex;
            mat.color.setHex(0xffffff);
            if (mat.roughness > 0.8) mat.roughness = 0.5;
            if (mat.metalness > 0.5) mat.metalness = 0.2;
            mat.needsUpdate = true;
          });
        };
        playerImg.onerror = () => console.error(`Failed to load player texture: ${texturePath}`);
        playerImg.src = texturePath;

        this.carGroup.add(carModel);
        this.f1Model = carModel;
        this.setupComponentMeshes(carModel);
        this.rearRainLight = this.setupRearRainLight(carModel, { useGlow: true });
        this.warmupRearRainLight(this.rearRainLight);

        carModel.updateMatrixWorld(true);
        const modelBox = new THREE.Box3().setFromObject(carModel);
        this.carGroundOffset = -modelBox.min.y;

        this.setupWheelAnimation(carModel);
        this.steeringDisplay = new SteeringDisplay();
        this.steeringDisplay.attach(carModel);
        this.carVisualTemplate = this.carGroup.clone();

        resolve();
      }, undefined, (error) => {
        console.error('Error loading car model:', error);
        this.createProceduralCar();
        resolve();
      });

      this.scene.add(this.carGroup);
      this.particleEffects = new ParticleEffects(this.scene);
      this.audioManager = new AudioManager(this);
    });
  }

export function createDriverLabel(text, color = '#ffffff') {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    canvas.width = 128;
    canvas.height = 32;

    context.fillStyle = 'rgba(0, 0, 0, 0.6)';
    context.fillRect(0, 0, canvas.width, canvas.height);

    context.strokeStyle = color;
    context.lineWidth = 2;
    context.strokeRect(0, 0, canvas.width, canvas.height);

    context.font = 'Bold 20px "SF Mono", "Roboto Mono", monospace';
    context.fillStyle = '#ffffff';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(text, canvas.width / 2, canvas.height / 2);

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;

    const spriteMaterial = new THREE.SpriteMaterial({
      map: texture, transparent: true, opacity: 0.9
    });
    const sprite = new THREE.Sprite(spriteMaterial);
    sprite.scale.set(2.0, 0.5, 1);
    sprite.position.y = 2.0;

    return sprite;
  }

export function loadSkybox(url) {
    return new Promise((resolve) => {
      if (this.disposed || !this.scene || !this.isActiveGame?.()) {
        resolve();
        return;
      }

      const isEXR = url.toLowerCase().endsWith('.exr');

      if (isEXR) {
        import('three/addons/loaders/EXRLoader.js').then(({ EXRLoader }) => {
          if (this.disposed || !this.scene || !this.isActiveGame?.()) {
            resolve();
            return;
          }

          const loader = new EXRLoader();
          loader.load(url, (texture) => {
            if (this.disposed || !this.scene || !this.isActiveGame?.()) {
              texture.dispose();
              resolve();
              return;
            }
            texture.mapping = THREE.EquirectangularReflectionMapping;
            this.scene.background = texture;
            if (this.skyTexture) this.skyTexture.dispose();
            this.skyTexture = texture;
            if (this.pmremGenerator) {
              const envMap = this.pmremGenerator.fromEquirectangular(texture).texture;
              if (this.envMap) this.envMap.dispose();
              this.envMap = envMap;
              this.scene.environment = envMap;
            }
            resolve();
          }, undefined, (error) => {
            if (this.disposed || !this.scene || !this.isActiveGame?.()) {
              resolve();
              return;
            }
            console.error('Error loading EXR:', error);
            this.loadSkybox('/sky-clear.png').then(resolve);
          });
        });
      } else {
        const loader = new THREE.TextureLoader();
        loader.load(url, (texture) => {
          if (this.disposed || !this.scene || !this.isActiveGame?.()) {
            texture.dispose();
            resolve();
            return;
          }
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.mapping = THREE.EquirectangularReflectionMapping;
          this.scene.background = texture;
          if (this.skyTexture) this.skyTexture.dispose();
          this.skyTexture = texture;
          if (this.pmremGenerator) {
            const envMap = this.pmremGenerator.fromEquirectangular(texture).texture;
            if (this.envMap) this.envMap.dispose();
            this.envMap = envMap;
            this.scene.environment = envMap;
          }
          resolve();
        }, undefined, (error) => {
          if (this.disposed || !this.scene || !this.isActiveGame?.()) {
            resolve();
            return;
          }
          console.error('Error loading skybox texture:', url, error);
          this.scene.background = new THREE.Color(0x87CEEB);
          resolve();
        });
      }
    });
  }

export async function prewarmRenderPipeline() {
  if (!this.renderer || !this.scene || !this.camera) return;

  const originalCameraMode = this.cameraMode;
  const originalHudMode = this.hudMode;

  // Lazy materials that otherwise compile MID-RACE (the stutters). Warm them here, in
  // the FINAL scene state (shadows/lights configured), by forcing them to actually
  // render during the compile passes below:
  //  - AI LOD proxies: their normalized-geometry programs differ from the full car, so
  //    they compile when the distant pack first appears (the big +70-program batches).
  //  - particle pools: never render (drawRange 0) until first emission (wheelspin/lockup/
  //    dirt), so each compiles on its first in-race event.
  const _pools = this.particleEffects
    ? [this.particleEffects.smoke, this.particleEffects.sparks, this.particleEffects.grassDirt, this.particleEffects.gravelDirt]
    : [];
  for (const a of (this.aiCars || [])) { if (a.proxy) a.proxy.visible = true; }
  for (const pool of _pools) { if (pool) { pool.emit(0, -1000, 0, 0, 0, 0, 0.001, 1); pool.update(0.0001); } }
  // Force every car to CAST shadows during warm-up so the shadow-pass DEPTH programs
  // (~37 per car) compile now. At runtime updateAIShadowLOD enables casting only on the
  // nearest few cars, so otherwise each car's depth programs compiled the first time it
  // entered the caster set mid-race — the recurring ~37-program stall batches.
  const _shadowGroups = [];
  for (const a of (this.aiCars || [])) { if (a.group) _shadowGroups.push(a.group); }
  if (this.carGroup) _shadowGroups.push(this.carGroup);
  for (const g of _shadowGroups) g.traverse(o => { if (o.isMesh) o.castShadow = true; });

  try {
    // Force compile all materials in the scene
    this.renderer.compile(this.scene, this.camera);

    // Pre-render from each camera angle to warm up shaders / textures
    // This prevents first-time frame drops when switching cameras
    const cameraModesToWarm = [
      ...DRIVING_CAMERA_MODES,
      CAMERA_MODES.BROADCAST,
      CAMERA_MODES.OVERHEAD_DEBUG,
    ];

    // Ensure camera controller is ready
    if (this.cameraController) {
      for (const mode of cameraModesToWarm) {
        try {
          // Temporarily switch camera mode
          this.cameraMode = mode;
          this.cameraController.resetSmoothing();
          // Update camera position for this mode
          this.cameraController.update();
          // Compile shaders for this camera view
          this.renderer.compile(this.scene, this.camera);
          // Render one frame to upload textures / compile shaders
          this.renderer.render(this.scene, this.camera);
        } catch (e) {
          console.warn(`[prewarm] Failed to warm camera mode ${mode}:`, e);
        }
      }
    }

    // Pre-warm with fog enabled and disabled (both shader variants)
    // Fog toggle was causing shader recompiles - now we keep fog object always present,
    // but still warm both near/far configurations
    if (this.scene.fog) {
      const fog = this.scene.fog;
      const origNear = fog.near;
      const origFar = fog.far;

      // Warm with fog "disabled" (far plane pushed out)
      fog.near = 1e6;
      fog.far = 2e6;
      this.renderer.compile(this.scene, this.camera);
      this.renderer.render(this.scene, this.camera);

      // Restore
      fog.near = origNear;
      fog.far = origFar;
    }

    console.log('[prewarm] Render pipeline pre-warmed for all camera modes');
  } catch (e) {
    console.warn('[prewarm] Render pipeline pre-warm failed:', e);
  } finally {
    // Restore the lazy materials we forced on for warming.
    for (const a of (this.aiCars || [])) {
      if (a.proxy) { a.proxy.visible = false; if (a.carGroup) a.carGroup.visible = true; a._lodNear = undefined; }
      // Restore AI cast policy (off); updateAIShadowLOD re-enables the nearest few each frame.
      if (a.group) { a.group.traverse(o => { if (o.isMesh) o.castShadow = false; }); a._shadowCasting = undefined; }
    }
    for (const pool of _pools) { if (pool) { pool.activeCount = 0; pool.update(0); } }

    // Restore original camera mode
    this.cameraMode = originalCameraMode;
    this.hudMode = originalHudMode;
    if (this.cameraController) {
      this.cameraController.resetSmoothing();
      this.cameraController.update();
    }
    if (this.hudManager) {
      this.hudManager.updateVisibility();
    }
  }
}
