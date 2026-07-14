import * as THREE from 'three';

export const ASPHALT_TEXTURE_SCALE = {
  ACROSS_REPEAT: 42,
  METERS_PER_REPEAT: 0.65,
};

export const ASPHALT_MATERIAL = {
  COLOR: 0x5f6361,
  WHITE_TINT: 0xffffff,
  ROUGHNESS: 0.96,
  METALNESS: 0.0,
  NORMAL_SCALE: 0.025,
  ENV_MAP_INTENSITY: 0.1,
  ANISOTROPY: 8,
};

export function createAsphaltWearTexture(intensity = 0) {
  if (typeof document === 'undefined' || intensity <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 2048;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(canvas.width, canvas.height);
  let seed = 0x4d49414d;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  for (let y = 0; y < canvas.height; y++) {
    const along = y / canvas.height;
    const longWave =
      Math.sin(along * Math.PI * 8) * 0.45
      + Math.sin(along * Math.PI * 22 + 1.7) * 0.25
      + Math.sin(along * Math.PI * 46 + 0.4) * 0.12;

    for (let x = 0; x < canvas.width; x++) {
      const across = x / (canvas.width - 1);
      const trafficBand =
        Math.exp(-((across - 0.36) ** 2) / 0.012)
        + Math.exp(-((across - 0.64) ** 2) / 0.012);
      const broadMottle =
        Math.sin(along * Math.PI * 14 + across * 7.3) * 0.18
        + Math.sin(along * Math.PI * 31 - across * 11.1) * 0.1;
      const grain = (random() - 0.5) * 0.05;
      const wear = intensity * (0.28 + trafficBand * 0.2 + longWave * 0.18 + broadMottle + grain);
      const value = Math.max(205, Math.min(252, Math.round(252 - wear * 95)));
      const index = (y * canvas.width + x) * 4;
      image.data[index] = value;
      image.data[index + 1] = value;
      image.data[index + 2] = value - 1;
      image.data[index + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  ctx.globalAlpha = Math.min(0.22, intensity * 0.52);
  ctx.fillStyle = '#8d908c';
  for (let i = 0; i < 18; i++) {
    const width = 18 + random() * 78;
    const height = 12 + random() * 46;
    ctx.fillRect(12 + random() * (canvas.width - width - 24), 110 + random() * (canvas.height - height - 220), width, height);
  }

  ctx.globalAlpha = Math.min(0.2, intensity * 0.45);
  ctx.strokeStyle = '#777a76';
  ctx.lineWidth = 1;
  for (let i = 0; i < 14; i++) {
    const y = 100 + random() * (canvas.height - 200);
    ctx.beginPath();
    ctx.moveTo(8 + random() * 42, y);
    ctx.lineTo(canvas.width - 8 - random() * 42, y + (random() - 0.5) * 5);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = ASPHALT_MATERIAL.ANISOTROPY;
  return texture;
}

// Procedural detail/albedo for painted runoff aprons (e.g. Miami's teal).
// The apron is paint over tarmac, so a single flat colour reads as a vinyl
// sheet up close. This bakes the authored colour into a tiling CanvasTexture
// with: fine aggregate grain, broad low-contrast tonal mottle (uneven paint
// coverage), a few worn grey scuffs where the paint has thinned to bare
// asphalt, faint dirt, and subtle transverse paving seams. Used as `.map`
// with material colour left white so the baked tones show true.
// Tiling: integer-frequency mottle + per-pixel grain are seamless; scuff/dirt
// blobs are kept off the tile edges and run at low alpha so no seam reads.
const _paintedApronTextureCache = new Map();
export function createPaintedApronTexture(color, { size = 1024 } = {}) {
  if (typeof document === 'undefined') return null;

  const base = color instanceof THREE.Color ? color : new THREE.Color(color);
  const cacheKey = `${base.getHexString()}:${size}`;
  if (_paintedApronTextureCache.has(cacheKey)) return _paintedApronTextureCache.get(cacheKey);

  // sRGB 0–255 of the authored colour (getStyle reports sRGB).
  const [br, bg, bb] = base.getStyle().match(/\d+/g).map(Number);

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  let seed = 0x4d49414d;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const clamp255 = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

  // Base colour + seamless tonal mottle + per-pixel aggregate grain.
  const image = ctx.createImageData(size, size);
  const TWO_PI = Math.PI * 2;
  for (let y = 0; y < size; y++) {
    const w = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Integer cycle counts → perfectly periodic over the tile (no seam).
      const tone =
        Math.sin(TWO_PI * (1 * u) + 0.0) * 0.5 +
        Math.sin(TWO_PI * (2 * w) + 1.0) * 0.4 +
        Math.sin(TWO_PI * (1 * u + 1 * w) + 2.0) * 0.3 +
        Math.sin(TWO_PI * (3 * w - 2 * u) + 0.6) * 0.18;
      const f = 1 + tone * 0.045 + (rnd() - 0.5) * 0.085; // ±~4.5% mottle, ±~4% grain
      const idx = (y * size + x) * 4;
      image.data[idx] = clamp255(Math.round(br * f));
      image.data[idx + 1] = clamp255(Math.round(bg * f));
      image.data[idx + 2] = clamp255(Math.round(bb * f));
      image.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);

  // Worn scuffs — paint thinned to bare grey asphalt. Desaturated, low alpha,
  // kept off the tile edges so they don't need wrapping.
  for (let i = 0; i < 9; i++) {
    const rx = 24 + rnd() * 90;
    const ry = rx * (0.35 + rnd() * 0.6);
    const g = 96 + Math.round(rnd() * 36);
    ctx.globalAlpha = 0.05 + rnd() * 0.09;
    ctx.fillStyle = `rgb(${g},${g},${g - 2})`;
    ctx.beginPath();
    ctx.ellipse(
      size * (0.15 + rnd() * 0.7),
      size * (0.15 + rnd() * 0.7),
      rx, ry, rnd() * Math.PI, 0, Math.PI * 2,
    );
    ctx.fill();
  }

  // Faint dirt / rubber smudges.
  for (let i = 0; i < 5; i++) {
    const r = 60 + rnd() * 120;
    ctx.globalAlpha = 0.03 + rnd() * 0.05;
    ctx.fillStyle = '#171a18';
    ctx.beginPath();
    ctx.ellipse(
      size * (0.12 + rnd() * 0.76),
      size * (0.12 + rnd() * 0.76),
      r, r * (0.45 + rnd() * 0.6), rnd() * Math.PI, 0, Math.PI * 2,
    );
    ctx.fill();
  }

  // Subtle transverse paving seam (one per tile → ~one per tile length along
  // track). Full width so it wraps seamlessly across.
  ctx.globalAlpha = 0.07;
  ctx.strokeStyle = '#10120f';
  ctx.lineWidth = 2;
  const seamY = size * (0.5 + (rnd() - 0.5) * 0.1);
  ctx.beginPath();
  ctx.moveTo(0, seamY);
  ctx.lineTo(size, seamY + (rnd() - 0.5) * 3);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = ASPHALT_MATERIAL.ANISOTROPY;
  _paintedApronTextureCache.set(cacheKey, texture);
  return texture;
}

export function createAsphaltMaterial({
  color = ASPHALT_MATERIAL.COLOR,
  roughness = ASPHALT_MATERIAL.ROUGHNESS,
  metalness = ASPHALT_MATERIAL.METALNESS,
  normalScale = ASPHALT_MATERIAL.NORMAL_SCALE,
  envMapIntensity = ASPHALT_MATERIAL.ENV_MAP_INTENSITY,
  repeatX = ASPHALT_TEXTURE_SCALE.ACROSS_REPEAT,
  repeatY = 1,
  useAlbedoMap = false,
  polygonOffsetFactor = -2,
  polygonOffsetUnits = -2,
  side = THREE.DoubleSide,
} = {}) {
  const loader = new THREE.TextureLoader();
  const albedoMap = useAlbedoMap ? loader.load('textures/03_asphalt/albedo.png') : null;
  const normalMap = loader.load('textures/03_asphalt/normal.png');
  const aoMap = loader.load('textures/03_asphalt/ao.png');

  [albedoMap, normalMap, aoMap].filter(Boolean).forEach(map => {
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeatX, repeatY);
    map.anisotropy = ASPHALT_MATERIAL.ANISOTROPY;
  });
  if (albedoMap) albedoMap.colorSpace = THREE.SRGBColorSpace;

  return new THREE.MeshStandardMaterial({
    map: albedoMap,
    normalMap,
    aoMap,
    color,
    roughness,
    metalness,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    envMapIntensity,
    side,
    polygonOffset: polygonOffsetFactor !== 0 || polygonOffsetUnits !== 0,
    polygonOffsetFactor,
    polygonOffsetUnits,
  });
}
