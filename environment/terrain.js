import * as THREE from 'three';

export class TerrainHeightmap {
  constructor(json) {
    this.origin  = json.origin;   // { x, z } sim-space bottom-left corner
    this.spacing = json.spacing;
    this.cols    = json.cols;
    this.rows    = json.rows;
    this.data    = json.data;
  }

  /** Bilinear interpolation — returns sim Y at any (x, z), 0 outside the grid. */
  getAt(x, z) {
    const col = (x - this.origin.x) / this.spacing;
    const row = (z - this.origin.z) / this.spacing;

    const c0 = Math.floor(col), c1 = c0 + 1;
    const r0 = Math.floor(row), r1 = r0 + 1;

    if (c0 < 0 || c1 >= this.cols || r0 < 0 || r1 >= this.rows) return 0;

    const tc = col - c0, tr = row - r0;
    const { cols, data } = this;

    const v00 = data[r0 * cols + c0];
    const v10 = data[r0 * cols + c1];
    const v01 = data[r1 * cols + c0];
    const v11 = data[r1 * cols + c1];

    return v00 * (1 - tc) * (1 - tr)
         + v10 * tc       * (1 - tr)
         + v01 * (1 - tc) * tr
         + v11 * tc       * tr;
  }

  static async load(trackId) {
    try {
      const res = await fetch(`/environments/${trackId}.terrain.json`);
      if (!res.ok) return null;
      return new TerrainHeightmap(await res.json());
    } catch {
      return null;
    }
  }
}

export function addBackgroundTerrain(scene, terrainConfig) {
  const hills = terrainConfig?.hills;
  if (!hills?.length) return;

  const color = new THREE.Color(terrainConfig.groundColor || '#5a6535');
  const mat = new THREE.MeshLambertMaterial({ color, fog: true, side: THREE.DoubleSide });

  for (const hill of hills) {
    const sigma = hill.sigma || 600;
    const radius = sigma * 2;
    const height = hill.height;

    // Top hemisphere scaled vertically to reach hill.height at the apex
    const geo = new THREE.SphereGeometry(radius, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, pos.getY(i) * (height / radius));
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(hill.x, 0, hill.z);
    scene.add(mesh);
  }
}
