function countSceneObjects(scene) {
  const counts = {
    totalObjects: 0,
    visibleObjects: 0,
    meshes: 0,
    visibleMeshes: 0,
    lights: 0,
    groups: 0,
    sprites: 0,
    lines: 0,
    points: 0,
    skinnedMeshes: 0,
    shadowCasters: 0,
    receiveShadowMeshes: 0,
  };

  if (!scene?.traverse) return counts;

  scene.traverse(obj => {
    counts.totalObjects++;
    if (obj.visible) counts.visibleObjects++;
    if (obj.isGroup) counts.groups++;
    if (obj.isMesh) {
      counts.meshes++;
      if (obj.visible) counts.visibleMeshes++;
      if (obj.castShadow) counts.shadowCasters++;
      if (obj.receiveShadow) counts.receiveShadowMeshes++;
      if (obj.isSkinnedMesh) counts.skinnedMeshes++;
    }
    if (obj.isLight) counts.lights++;
    if (obj.isSprite) counts.sprites++;
    if (obj.isLine) counts.lines++;
    if (obj.isPoints) counts.points++;
  });

  return counts;
}

function normalizeSubsystemLabel(label) {
  const value = String(label || '').trim().toLowerCase();
  if (!value) return null;
  if (value.includes('car') || value.includes('wheel')) return 'cars';
  if (value.includes('track')) return 'track';
  if (value.includes('pit')) return 'pit';
  if (value.includes('grandstand') || value.includes('stand')) return 'grandstand';
  if (value.includes('stadium') || value.includes('landmark')) return 'landmark';
  if (value.includes('terrain') || value.includes('ground')) return 'terrain';
  if (value.includes('barrier')) return 'barriers';
  if (value.includes('particle') || value.includes('smoke') || value.includes('spark')) return 'particles';
  if (value.includes('light')) return 'lights';
  if (value.includes('hud') || value.includes('ui')) return 'ui';
  if (value.includes('weather')) return 'weather';
  if (value.includes('environment') || value.includes('zone') || value.includes('building')) return 'environment';
  if (value.includes('surface') || value.includes('runoff') || value.includes('kerb')) return 'track_surface';
  return value;
}

function inferSubsystemLabel(obj) {
  let current = obj;
  while (current) {
    const tagged = current.userData?.subsystem || current.userData?.perfSubsystem;
    const taggedLabel = normalizeSubsystemLabel(tagged);
    if (taggedLabel) return taggedLabel;

    const nameLabel = normalizeSubsystemLabel(current.name);
    if (nameLabel) return nameLabel;

    current = current.parent;
  }

  if (obj.isLight) return 'lights';
  if (obj.isPoints) return 'particles';
  if (obj.isSprite) return 'ui';
  if (obj.isLine) return 'lines';
  if (obj.isMesh) {
    const surface = normalizeSubsystemLabel(obj.userData?.renderSurface?.kind);
    if (surface) return surface;
    return 'mesh';
  }
  return normalizeSubsystemLabel(obj.type) || 'object';
}

function collectSubsystemHints(scene) {
  const subsystems = new Map();
  const record = (label, obj) => {
    if (!label) return;
    if (!subsystems.has(label)) {
      subsystems.set(label, {
        name: label,
        totalObjects: 0,
        visibleObjects: 0,
        meshes: 0,
        visibleMeshes: 0,
        lights: 0,
        groups: 0,
        points: 0,
        lines: 0,
        sprites: 0,
        shadowCasters: 0,
      });
    }
    const bucket = subsystems.get(label);
    bucket.totalObjects++;
    if (obj.visible) bucket.visibleObjects++;
    if (obj.isGroup) bucket.groups++;
    if (obj.isMesh) {
      bucket.meshes++;
      if (obj.visible) bucket.visibleMeshes++;
      if (obj.castShadow) bucket.shadowCasters++;
    }
    if (obj.isLight) bucket.lights++;
    if (obj.isPoints) bucket.points++;
    if (obj.isLine) bucket.lines++;
    if (obj.isSprite) bucket.sprites++;
    const weight = obj.userData?.perfCostWeight ?? 0;
    if (Number.isFinite(weight) && weight > 0) {
      bucket.weightScore = (bucket.weightScore || 0) + weight;
    }
  };

  if (scene?.traverse) {
    scene.traverse(obj => record(inferSubsystemLabel(obj), obj));
  }

  return Array.from(subsystems.values())
    .sort((a, b) => (b.weightScore || 0) - (a.weightScore || 0) || (b.meshes - a.meshes) || (b.shadowCasters - a.shadowCasters))
    .slice(0, 10);
}

function collectRendererInfo(renderer) {
  const info = renderer?.info;
  if (!info) return null;

  return {
    calls: info.render?.calls ?? null,
    triangles: info.render?.triangles ?? null,
    points: info.render?.points ?? null,
    lines: info.render?.lines ?? null,
    frame: info.render?.frame ?? null,
    geometries: info.memory?.geometries ?? null,
    textures: info.memory?.textures ?? null,
    programs: Array.isArray(info.programs) ? info.programs.length : null,
  };
}

function collectRuntimeInfo({
  car = null,
  aiCars = [],
  particleEffects = null,
  weatherSystem = null,
  track = null,
  selectedTrack = null,
  carGroup = null,
} = {}) {
  return {
    carCount: (car ? 1 : 0) + (Array.isArray(aiCars) ? aiCars.length : 0),
    aiCount: Array.isArray(aiCars) ? aiCars.length : 0,
    particleSmokeActive: particleEffects?.smoke?.activeCount ?? null,
    particleGrassDirtActive: particleEffects?.grassDirt?.activeCount ?? null,
    particleGravelDirtActive: particleEffects?.gravelDirt?.activeCount ?? null,
    particleSparksActive: particleEffects?.sparks?.activeCount ?? null,
    weather: weatherSystem ? {
      rainIntensity: weatherSystem.rainIntensity ?? null,
      wetness: weatherSystem.wetness ?? null,
      visibility: weatherSystem.visibility ?? null,
      clouds: weatherSystem.cloudCover ?? null,
    } : null,
    trackMeshes: track?.group?.children?.length ?? null,
    trackChildren: track?.children?.length ?? null,
    selectedTrackObjects: selectedTrack?.objects?.length ?? null,
    carGroupChildren: carGroup?.children?.length ?? null,
  };
}

export function collectPerformanceTelemetry(context = {}) {
  const {
    fps = null,
    scene = null,
    renderer = null,
    car = null,
    aiCars = [],
    particleEffects = null,
    weatherSystem = null,
    track = null,
    selectedTrack = null,
    carGroup = null,
    timings = null,
  } = context;

  const frameBudgetMs = Number.isFinite(fps) && fps > 0 ? +(1000 / fps).toFixed(2) : null;

  return {
    fps: Number.isFinite(fps) ? Math.round(fps) : fps,
    frameBudgetMs,
    renderer: collectRendererInfo(renderer),
    scene: {
      ...countSceneObjects(scene),
      sceneChildren: scene?.children?.length ?? null,
      subsystemHints: collectSubsystemHints(scene),
    },
    runtime: collectRuntimeInfo({
      car,
      aiCars,
      particleEffects,
      weatherSystem,
      track,
      selectedTrack,
      carGroup,
    }),
    timings: timings ? {
      frameMs: timings.frameMs ?? null,
      simulationMs: timings.simulationMs ?? null,
      playerMs: timings.playerMs ?? null,
      aiMs: timings.aiMs ?? null,
      uiMs: timings.uiMs ?? null,
      renderMs: timings.renderMs ?? null,
    } : null,
  };
}

export function collectPerformanceTelemetryCached(context = {}, cacheState = {}, timestampMs = 0, sampleIntervalMs = 1000) {
  const state = cacheState || {};
  if (
    state.snapshot &&
    Number.isFinite(state.lastCollectedAt) &&
    Number.isFinite(timestampMs) &&
    timestampMs - state.lastCollectedAt < sampleIntervalMs
  ) {
    return state.snapshot;
  }

  const snapshot = collectPerformanceTelemetry(context);
  state.lastCollectedAt = timestampMs;
  state.snapshot = snapshot;
  return snapshot;
}
