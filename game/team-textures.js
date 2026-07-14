import * as THREE from 'three';

export const TEAM_TEXTURES = {
  'Titan Dynamics': 'Titan_Dynamics.png',
  'Scuderia Aurora': 'Scuderia_Aurora.png',
  'Nova Racing': 'Nova_Racing.png',
  'Zenith Motorsport': 'Zenith_Motorsport.png',
  'Emerald GP': 'Emerald_GP.png',
  'Atlas Motorsport': 'Atlas_Motorsport.png',
  'Orion Racing': 'Orion_Racing.png',
  'Pulse Academy Racing': 'Pulse_Academy_Racing.png',
  'Forge Competition': 'Forge_Competition.png',
  'Falcon Racing': 'Falcon_Racing.png',
  'Vanguard Motors': 'Vanguard_Motors.png',
  'Apex Velocity GP': 'Apex_Velocity_GP.png',
};

const TEAM_IMAGE_CACHE = {};

export function loadTeamImage(teamName) {
  if (TEAM_IMAGE_CACHE[teamName]) {
    return TEAM_IMAGE_CACHE[teamName];
  }

  const textureFile = TEAM_TEXTURES[teamName];
  const texturePath = textureFile
    ? `models/racecar/gltf/textures/${textureFile}`
    : 'models/racecar/gltf/textures/car_chassis_baseColor.png';

  const promise = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      const fallback = new Image();
      fallback.onload = () => resolve(fallback);
      fallback.src = 'models/racecar/gltf/textures/car_chassis_baseColor.png';
    };
    img.src = texturePath;
  });

  TEAM_IMAGE_CACHE[teamName] = promise;
  return promise;
}

export function createTeamTexture(refTexture, teamImage) {
  if (!refTexture) {
    const fallback = new THREE.Texture(teamImage);
    fallback.colorSpace = THREE.SRGBColorSpace;
    fallback.flipY = false;
    fallback.needsUpdate = true;
    return fallback;
  }

  const tex = new THREE.Texture(
    teamImage,
    refTexture.mapping,
    refTexture.wrapS,
    refTexture.wrapT,
    refTexture.magFilter,
    refTexture.minFilter,
    refTexture.format,
    refTexture.type,
    refTexture.anisotropy
  );
  tex.flipY = refTexture.flipY;
  tex.colorSpace = refTexture.colorSpace;
  tex.generateMipmaps = refTexture.generateMipmaps;
  tex.premultiplyAlpha = refTexture.premultiplyAlpha;
  tex.unpackAlignment = refTexture.unpackAlignment;
  if (refTexture.channel !== undefined) tex.channel = refTexture.channel;
  tex.needsUpdate = true;
  return tex;
}
