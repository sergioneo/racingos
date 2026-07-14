/** environment/trackside-extras.js — terrain-patch builders + viewing/support area zones (EnvironmentRenderer mixin, verbatim). */

import * as THREE from 'three';
import { sampleTerrainPatchHeight } from '../track/terrain-patch-sampler.js';
import { mergeGroupByMaterial } from './merge-utils.js';

  // MLS plane-fit height sampling — math lives in track/terrain-patch-sampler.js
  // (shared with barrier generation so the two can't diverge).
export function _sampleTerrainPatchHeight(x, z, samples, maxNeighbors = 12, minBandwidth = 3) {
    return sampleTerrainPatchHeight(x, z, samples, maxNeighbors, minBandwidth);
}

export function _resamplePolyline(points, sampleCount) {
    if (!Array.isArray(points) || points.length < 2) return [];
    if (sampleCount <= 2) return [points[0], points[points.length - 1]];

    const cumulative = [0];
    for (let i = 1; i < points.length; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      cumulative.push(cumulative[i - 1] + Math.hypot(curr.x - prev.x, curr.z - prev.z));
    }
    const total = cumulative[cumulative.length - 1];
    if (total < 0.0001) return Array.from({ length: sampleCount }, () => ({ ...points[0] }));

    const result = [];
    let seg = 0;
    for (let i = 0; i < sampleCount; i++) {
      const target = (i / (sampleCount - 1)) * total;
      while (seg < cumulative.length - 2 && cumulative[seg + 1] < target) seg++;
      const a = points[seg];
      const b = points[seg + 1];
      const segStart = cumulative[seg];
      const segLen = Math.max(0.0001, cumulative[seg + 1] - segStart);
      const t = Math.max(0, Math.min(1, (target - segStart) / segLen));
      result.push({
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        y: (a.y ?? 0) + ((b.y ?? 0) - (a.y ?? 0)) * t,
      });
    }
    return result;
}

export function _registerTerrainPatch(zone, polygon, sampleFn, sampleSpacing) {
    if (!Array.isArray(this.track.terrainPatches)) this.track.terrainPatches = [];
    this.track.terrainPatches.push({
      name: zone.name || 'terrainPatch',
      polygon,
      sample: sampleFn,
      sampleSpacing,
    });
}

  // Build-time seam audit: compare patch heights against the track's own
  // elevation along the given boundary points. Must run BEFORE the patch is
  // registered so getElevationAt still reports the underlying track value.
  // Large deltas mean the patch and the loaded circuit disagree — usually a
  // stale geojson/env.json pairing in the browser session.
export function _auditTerrainPatchSeam(zone, boundaryPts, sampleFn) {
    if (!this.track?.getElevationAt || !Array.isArray(boundaryPts) || boundaryPts.length === 0) return;
    const rows = [];
    let worst = null;
    const step = Math.max(1, Math.floor(boundaryPts.length / 12));
    for (let i = 0; i < boundaryPts.length; i += step) {
      const p = boundaryPts[i];
      const trackY = this.track.getElevationAt(p.x, p.z)?.y;
      if (!Number.isFinite(trackY)) continue;
      const patchY = sampleFn(p.x, p.z);
      const delta = patchY - trackY;
      if (!worst || Math.abs(delta) > Math.abs(worst.delta)) worst = { x: p.x, z: p.z, delta };
      rows.push(`  (${p.x.toFixed(1)}, ${p.z.toFixed(1)})  track=${trackY.toFixed(2)}  patch=${patchY.toFixed(2)}  Δ=${delta >= 0 ? '+' : ''}${delta.toFixed(2)}`);
    }
    if (!worst) return;
    const name = zone.name || 'terrainPatch';
    console.log(`[terrain] ${name}: trackside seam audit (patch vs track elevation)\n${rows.join('\n')}`);
    if (Math.abs(worst.delta) > 0.5) {
      console.warn(`[terrain] ${name}: SEAM MISMATCH — worst Δ=${worst.delta.toFixed(2)} at (${worst.x.toFixed(1)}, ${worst.z.toFixed(1)}). ` +
        'Patch and loaded track disagree; if you just edited circuit/env data, hard-reload — the track mesh only rebuilds on full page load.');
    } else {
      console.log(`[terrain] ${name}: seam OK (worst Δ=${worst.delta.toFixed(2)})`);
    }
}

  // Rendered surfaces (track ribbon, authored/procedural runoff, pit) own
  // their own visuals — the terrain patch provides ELEVATION there, never
  // texture. Tuck patch vertices that land on a surface slightly beneath it
  // so the surface renders cleanly on top (no z-fighting, no grass bleeding
  // over gravel/asphalt). Tucked cells stay rendered: small surface slivers
  // inside a patch do not fully cover their cells, and culling them exposes
  // the carved world-ground beneath.
export function _tuckPatchVertex(x, z, y) {
    if (this.track?.surfaceDetector?.isOnTrack?.(x, z)) {
      const surfY = this.track?.getElevationAt?.(x, z)?.y;
      return { y: Number.isFinite(surfY) ? Math.min(y, surfY - 0.12) : y, hidden: true };
    }
    return { y, hidden: false };
}

  // Material for terrain patch meshes. With zone.texture set (a directory
  // under textures/, e.g. "09_grass_field") it uses the same PBR set and
  // world-space UV tiling as the runoff grass so the patch blends with the
  // surrounding ground; otherwise a flat color.
export function _terrainPatchMaterial(zone) {
    const base = {
      roughness: zone.roughness ?? 1.0,
      metalness: 0.0,
      side: THREE.FrontSide,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 4,
    };
    if (zone.texture) {
      const loader = new THREE.TextureLoader();
      const diff = loader.load(`textures/${zone.texture}/diff.jpg`);
      const nrm = loader.load(`textures/${zone.texture}/normal.png`);
      const rough = loader.load(`textures/${zone.texture}/roughness.jpg`);
      [diff, nrm, rough].forEach(t => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(0.22, 0.22);
      });
      diff.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshStandardMaterial({
        map: diff,
        normalMap: nrm,
        roughnessMap: rough,
        color: new THREE.Color(zone.tint || '#ffffff'),
        ...base,
      });
    }
    return new THREE.MeshStandardMaterial({
      color: new THREE.Color(zone.color || this.envConfig?.ground?.color || '#8f8a72'),
      ...base,
    });
}

export function addTerrainPatchZone(zone) {
    const polygon = this._getTerrainZonePolygon(zone);
    const samples = Array.isArray(zone.samples) ? zone.samples : [];
    if (!Array.isArray(polygon) || polygon.length < 3 || samples.length < 3) return;

    const minX = Math.min(...polygon.map(p => p.x));
    const maxX = Math.max(...polygon.map(p => p.x));
    const minZ = Math.min(...polygon.map(p => p.z));
    const maxZ = Math.max(...polygon.map(p => p.z));
    const spacing = zone.gridSpacing || 1.75;
    const cols = Math.max(2, Math.ceil((maxX - minX) / spacing) + 1);
    const rows = Math.max(2, Math.ceil((maxZ - minZ) / spacing) + 1);
    const verts = [];
    const uvs = [];
    const indices = [];
    const vertexIndex = new Array(rows * cols).fill(-1);
    const sampleFn = (x, z) => this._sampleTerrainPatchHeight(x, z, samples, zone.maxNeighbors || 12);

    let vtx = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = minX + (c / (cols - 1)) * (maxX - minX);
        const z = minZ + (r / (rows - 1)) * (maxZ - minZ);
        if (!this.track?.pointInPolygon?.(x, z, polygon)) continue;
        const tuck = this._tuckPatchVertex(x, z, sampleFn(x, z));
        verts.push(x, tuck.y, z);
        uvs.push(x / 0.65, z / 0.65);
        vertexIndex[r * cols + c] = vtx++;
      }
    }

    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = vertexIndex[r * cols + c];
        const b = vertexIndex[r * cols + c + 1];
        const d = vertexIndex[(r + 1) * cols + c];
        const e = vertexIndex[(r + 1) * cols + c + 1];
        if (a >= 0 && b >= 0 && d >= 0) indices.push(a, d, b);
        if (b >= 0 && d >= 0 && e >= 0) indices.push(b, d, e);
      }
    }
    if (verts.length === 0 || indices.length === 0) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = this._terrainPatchMaterial(zone);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = zone.renderOrder ?? 0.6;
    mesh.userData.subsystem = 'terrain_patch';
    this.scene.add(mesh);

    this._auditTerrainPatchSeam(zone, polygon, sampleFn);
    this._registerTerrainPatch(zone, polygon, sampleFn, spacing);
}

export function addTerrainStripPatchZone(zone) {
    const lineA = Array.isArray(zone.lineA) ? zone.lineA : [];
    const lineB = Array.isArray(zone.lineB) ? zone.lineB : [];
    const samples = Array.isArray(zone.samples) ? zone.samples : [];
    if (lineA.length < 2 || lineB.length < 2 || samples.length < 3) return;

    const polygon = this._getTerrainZonePolygon(zone);
    if (!Array.isArray(polygon) || polygon.length < 4) return;

    const polylineLength = (line) => line.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - line[i].x, p.z - line[i].z), 0);
    const spacing = zone.gridSpacing || 1.75;
    const lengthSamples = Math.max(6, Math.ceil(Math.max(polylineLength(lineA), polylineLength(lineB)) / spacing) + 1);
    const widthEstimate = Math.max(...lineA.map((p, i) => {
      const other = lineB[Math.min(i, lineB.length - 1)] || lineB[lineB.length - 1];
      return Math.hypot(other.x - p.x, other.z - p.z);
    }));
    const widthSamples = Math.max(2, zone.widthSamples || Math.ceil(widthEstimate / spacing) + 1);
    const aPts = this._resamplePolyline(lineA, lengthSamples);
    const bPts = this._resamplePolyline(lineB, lengthSamples);
    const sampleFn = (x, z) => this._sampleTerrainPatchHeight(x, z, samples, zone.maxNeighbors || 12);

    const verts = [];
    const uvs = [];
    const indices = [];
    for (let i = 0; i < lengthSamples; i++) {
      const a = aPts[i];
      const b = bPts[i];
      for (let j = 0; j < widthSamples; j++) {
        const t = widthSamples === 1 ? 0 : j / (widthSamples - 1);
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const tuck = this._tuckPatchVertex(x, z, sampleFn(x, z));
        verts.push(x, tuck.y, z);
        uvs.push(x / 0.65, z / 0.65);
      }
    }

    // Triangle winding depends on which side of lineA the authored lineB sits.
    // The material is FrontSide, so downward-facing triangles render invisible
    // from above (and raycasts miss them) — orient from the first cell so the
    // surface always faces up regardless of authoring direction.
    const du = { x: aPts[1].x - aPts[0].x, z: aPts[1].z - aPts[0].z };
    const dv = { x: bPts[0].x - aPts[0].x, z: bPts[0].z - aPts[0].z };
    const facesUp = (du.z * dv.x - du.x * dv.z) >= 0;
    for (let i = 0; i < lengthSamples - 1; i++) {
      for (let j = 0; j < widthSamples - 1; j++) {
        const a = i * widthSamples + j;
        const b = a + 1;
        const c = (i + 1) * widthSamples + j;
        const d = c + 1;
        if (facesUp) {
          indices.push(a, c, b);
          indices.push(b, c, d);
        } else {
          indices.push(a, b, c);
          indices.push(b, d, c);
        }
      }
    }
    if (verts.length === 0 || indices.length === 0) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = this._terrainPatchMaterial(zone);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.renderOrder = zone.renderOrder ?? 0.6;
    mesh.userData.subsystem = 'terrain_patch';
    this.scene.add(mesh);

    this._auditTerrainPatchSeam(zone, bPts, sampleFn);
    this._registerTerrainPatch(zone, polygon, sampleFn, spacing);
}

export function addViewingAreaZone(zone) {
    const width = zone.width || 40;
    const depth = zone.depth || 24;
    const height = zone.height || 1.2;
    const floors = zone.floors || 1;
    const floorHeight = zone.floorHeight || 3.2;
    const deckBaseY = floors > 1 ? floorHeight : 0;
      const group = new THREE.Group();
      group.userData.subsystem = 'trackside';
      group.userData.subsystem = 'trackside';

    const deckMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(zone.color || '#d8d6cc'),
      roughness: 0.75,
      metalness: 0.05,
    });
    const edgeMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(zone.edgeColor || '#f2f2f2'),
      roughness: 0.55,
      metalness: 0.1,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(zone.railColor || '#9aa4a7'),
      roughness: 0.35,
      metalness: 0.55,
    });

    if (floors > 1) {
      const lower = new THREE.Mesh(new THREE.BoxGeometry(width, floorHeight, depth * 0.72), deckMat);
      lower.position.y = floorHeight / 2;
      lower.castShadow = true;
      lower.receiveShadow = true;
      group.add(lower);

      const postMat = railMat;
      const postInsetX = width / 2 - 1.2;
      const postInsetZ = depth / 2 - 1.2;
      for (const x of [-postInsetX, 0, postInsetX]) {
        for (const z of [-postInsetZ, postInsetZ]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.28, floorHeight, 0.28), postMat);
          post.position.set(x, floorHeight / 2, z);
          post.castShadow = true;
          group.add(post);
        }
      }
    }

    const deck = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), deckMat);
    deck.position.y = deckBaseY + height / 2;
    deck.castShadow = true;
    deck.receiveShadow = true;
    group.add(deck);

    const edgeThickness = 0.35;
    const edgeHeight = Math.max(0.35, height * 0.35);
    const edgePieces = [
      { x: 0, z: depth / 2, w: width, d: edgeThickness },
      { x: 0, z: -depth / 2, w: width, d: edgeThickness },
      { x: width / 2, z: 0, w: edgeThickness, d: depth },
      { x: -width / 2, z: 0, w: edgeThickness, d: depth },
    ];
    for (const piece of edgePieces) {
      const edge = new THREE.Mesh(new THREE.BoxGeometry(piece.w, edgeHeight, piece.d), edgeMat);
      edge.position.set(piece.x, deckBaseY + height + edgeHeight / 2, piece.z);
      edge.castShadow = true;
      group.add(edge);
    }

    if (zone.hasRailings !== false) {
      const railHeight = deckBaseY + height + 1.15;
      for (let x = -width / 2; x <= width / 2 + 0.01; x += Math.max(8, width / 8)) {
        for (const z of [-depth / 2, depth / 2]) {
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.1, 0.14), railMat);
          post.position.set(x, railHeight - 0.55, z);
          group.add(post);
        }
      }
      for (const z of [-depth / 2, depth / 2]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(width, 0.12, 0.12), railMat);
        rail.position.set(0, railHeight, z);
        group.add(rail);
      }
    }

    if (zone.canopy) {
      const canopy = new THREE.Mesh(
        new THREE.BoxGeometry(width * 0.9, 0.25, depth * 0.55),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(zone.canopyColor || '#f7f7f2'),
          roughness: 0.5,
          metalness: 0.05,
        })
      );
      canopy.position.y = deckBaseY + height + 3.2;
      canopy.castShadow = true;
      group.add(canopy);
    }

    mergeGroupByMaterial(group);
    group.position.set(zone.x, this.track.getElevationAt?.(zone.x, zone.z)?.y || 0, zone.z);
    group.rotation.y = zone.rotation || 0;
    this.scene.add(group);
}

export function addSupportAreaZone(zone) {
      const group = new THREE.Group();
      group.userData.subsystem = 'trackside';
      group.userData.subsystem = 'trackside';
    const tentColor = new THREE.Color(zone.tentColor || '#f5f2e9');
    const trimColor = new THREE.Color(zone.trimColor || '#9aa4a7');
    const trailerColor = new THREE.Color(zone.trailerColor || '#d8d8d2');
    const tentMat = new THREE.MeshStandardMaterial({
      color: tentColor,
      roughness: 0.72,
      metalness: 0.02,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: trimColor,
      roughness: 0.45,
      metalness: 0.35,
    });
    const trailerMat = new THREE.MeshStandardMaterial({
      color: trailerColor,
      roughness: 0.6,
      metalness: 0.08,
    });

    const tentCount = zone.tentCount || 6;
    const columns = zone.columns || Math.ceil(Math.sqrt(tentCount));
    const tentSize = zone.tentSize || 7;
    const spacing = zone.spacing || tentSize * 1.25;
    const rows = Math.ceil(tentCount / columns);

    for (let i = 0; i < tentCount; i++) {
      const col = i % columns;
      const row = Math.floor(i / columns);
      const x = (col - (columns - 1) / 2) * spacing;
      const z = (row - (rows - 1) / 2) * spacing;

      const tent = new THREE.Group();
      tent.userData.subsystem = 'trackside';
      tent.userData.subsystem = 'trackside';
      const base = new THREE.Mesh(
        new THREE.BoxGeometry(tentSize, 0.18, tentSize),
        trailerMat
      );
      base.position.y = 0.09;
      base.receiveShadow = true;
      tent.add(base);

      const roofHeight = zone.tentRoofHeight || tentSize * 0.65;
      const roof = new THREE.Mesh(
        new THREE.ConeGeometry(tentSize * 0.78, roofHeight, 4),
        tentMat
      );
      roof.position.y = 0.18 + roofHeight / 2;
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      tent.add(roof);

      const pole = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, roofHeight, 0.22),
        trimMat
      );
      pole.position.y = 0.18 + roofHeight / 2;
      tent.add(pole);

      tent.position.set(x, 0, z);
      group.add(tent);
    }

    const trailerCount = zone.trailerCount || 2;
    for (let i = 0; i < trailerCount; i++) {
      const trailer = new THREE.Mesh(
        new THREE.BoxGeometry(zone.trailerWidth || 12, zone.trailerHeight || 3.2, zone.trailerDepth || 4),
        trailerMat
      );
      trailer.position.set(
        (i - (trailerCount - 1) / 2) * ((zone.trailerWidth || 12) + 3),
        (zone.trailerHeight || 3.2) / 2,
        (rows * spacing) / 2 + (zone.trailerDepth || 4)
      );
      trailer.castShadow = true;
      trailer.receiveShadow = true;
      group.add(trailer);
    }

    const ground = new THREE.Mesh(
      new THREE.BoxGeometry(zone.width || columns * spacing + 8, 0.08, zone.depth || rows * spacing + 16),
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(zone.groundColor || '#bdb8aa'),
        roughness: 0.9,
        metalness: 0.0,
      })
    );
    ground.position.y = -0.04;
    ground.receiveShadow = true;
    group.add(ground);

    mergeGroupByMaterial(group);
    group.position.set(zone.x, this.track.getElevationAt?.(zone.x, zone.z)?.y || 0, zone.z);
    group.rotation.y = zone.rotation || 0;
    this.scene.add(group);
}
