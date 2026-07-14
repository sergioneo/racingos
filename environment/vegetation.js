/** environment/vegetation.js — tree billboard rows/lines, fence scrim, forest band, bucket flushing (EnvironmentRenderer mixin, verbatim). */

import * as THREE from 'three';
import { TREE_RENDERING_ENABLED, TREE_DENSITY_SCALE, TREE_SPACING_MULTIPLIER } from './tree-config.js';

export function _outwardFromCenterline(x, z) {
    const pts = this.track?.points;
    if (!Array.isArray(pts) || pts.length === 0) return null;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const dx = x - pts[i].x;
      const dz = z - pts[i].z;
      const d = dx * dx + dz * dz;
      if (d < bd) { bd = d; bi = i; }
    }
    const ox = x - pts[bi].x;
    const oz = z - pts[bi].z;
    const ol = Math.hypot(ox, oz) || 1;
    return { nx: ox / ol, nz: oz / ol };
}

export function addTreeBillboardRowZone(zone, leftBarrier, rightBarrier) {
    if (!TREE_RENDERING_ENABLED || TREE_DENSITY_SCALE <= 0) return;
    if (!zone.segmentRange || !leftBarrier?.length || !rightBarrier?.length) return;

    const sideName = zone.side === 'right' ? 'right' : 'left';
    const sidePoints = sideName === 'right' ? rightBarrier : leftBarrier;
    const oppositePoints = sideName === 'right' ? leftBarrier : rightBarrier;
    const startIdx = Math.floor(zone.segmentRange[0] * sidePoints.length);
    const endIdx = Math.floor(zone.segmentRange[1] * sidePoints.length);
    const indices = [];

    if (endIdx >= startIdx) {
      for (let i = startIdx; i <= endIdx; i++) indices.push(i);
    } else {
      for (let i = startIdx; i < sidePoints.length; i++) indices.push(i);
      for (let i = 0; i <= endIdx; i++) indices.push(i);
    }

    if (indices.length < 2) return;

    const spacing = (zone.spacing || 12) * TREE_SPACING_MULTIPLIER;
    const rowCount = Math.max(1, Math.ceil((zone.rowCount || 3) * TREE_DENSITY_SCALE));
    const rowSpacing = zone.rowSpacing || 8;
    const baseDistance = zone.distance || 36;
    const jitter = zone.jitter || 2.5;
    const heightMin = zone.heightMin || zone.height || 10;
    const heightMax = zone.heightMax || zone.height || 15;
    const { variants, pickVariant } = this._parseTreeVariants(zone);

    const samples = [];
    let carry = 0;

    for (let k = 0; k < indices.length - 1; k++) {
      const idxA = indices[k];
      const idxB = indices[k + 1];
      const a = sidePoints[idxA];
      const b = sidePoints[idxB];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len < 0.001) continue;

      let d = spacing - carry;
      while (d <= len) {
        const t = d / len;
        const point = {
          x: a.x + (b.x - a.x) * t,
          z: a.z + (b.z - a.z) * t,
          idx: idxA,
        };
        samples.push(point);
        d += spacing;
      }
      carry = len - (d - spacing);
    }

    const positions = [];
    for (const sample of samples) {
      const p = sidePoints[sample.idx];
      let nx, nz;
      const cl = this._outwardFromCenterline(p.x, p.z);
      if (cl) {
        nx = cl.nx;
        nz = cl.nz;
      } else {
        const opp = oppositePoints[Math.min(sample.idx, oppositePoints.length - 1)];
        const outX = p.x - opp.x;
        const outZ = p.z - opp.z;
        const outLen = Math.hypot(outX, outZ) || 1;
        nx = outX / outLen;
        nz = outZ / outLen;
      }

      for (let row = 0; row < rowCount; row++) {
        const lateral = baseDistance + row * rowSpacing + (Math.random() - 0.5) * jitter;
        const longitudinal = (Math.random() - 0.5) * jitter;
        const tx = sample.x + nx * lateral - nz * longitudinal;
        const tz = sample.z + nz * lateral + nx * longitudinal;

        if (!zone.allowSurfaceOverlap && this._isVegetationPlacementBlocked(tx, tz, zone.pitPadding || 24)) continue;

        const clr = this._pushOutsideBarrier(tx, tz, zone.barrierClearance ?? 1.0);
        if (!clr) continue;
        positions.push({
          x: clr.x,
          z: clr.z,
          scale: 0.85 + Math.random() * 0.35,
          rotation: (zone.faceTrack ? Math.atan2(-nx, -nz) : Math.random() * Math.PI * 2),
          variant: pickVariant(),
        });
      }
    }

    this._collectTreeBillboards(zone, positions, variants, heightMin, heightMax);
}

  // Fraction of each texture's height that is INVISIBLE below the trunk once the
  // material's alphaTest (0.38) discards faint pixels — measured per texture.
  // Without sinking the plane by this much, the visible trunk base hovers above
  // the ground (the "floating trees" bug: oaks floated 1-2 m, palms sat fine).
export const TEXTURE_BASE_INSET = {
  '/textures/vegetation/oak.png': 0.12,
  '/textures/vegetation/palm2.png': 0.03,
};

  // Parse a vegetation zone's billboard variants (a row can mix several textures,
  // e.g. oak + two palm types). Returns the variant list plus a weighted picker.
export function _parseTreeVariants(zone) {
    const defaultWidthRatio = zone.widthRatio || 0.62;
    const makeVariant = (v) => {
      const texture = v.texture || '/textures/vegetation/oak.png';
      return {
        texture,
        widthRatio: v.widthRatio || defaultWidthRatio,
        weight: v.weight ?? 1,
        baseInset: v.baseInset ?? zone.baseInset ?? TEXTURE_BASE_INSET[texture] ?? 0,
      };
    };
    const variants = (Array.isArray(zone.variants) && zone.variants.length)
      ? zone.variants.map(makeVariant)
      : [makeVariant(zone)];
    const weightTotal = variants.reduce((s, v) => s + v.weight, 0);
    const pickVariant = () => {
      let r = Math.random() * weightTotal;
      for (let v = 0; v < variants.length; v++) {
        r -= variants[v].weight;
        if (r <= 0) return v;
      }
      return variants.length - 1;
    };
    return { variants, pickVariant };
}

  // Collect crossed-billboard trees from a list of {x,z,scale,rotation,variant}
  // positions into per-texture buckets. Each instance bakes its final
  // width/height/ground-height, so all zones sharing a texture merge into ONE
  // instanced pair at flush time (see _flushTreeBuckets) — a few draw calls for
  // the whole map instead of ~2 per variant per zone. Shared by
  // treeBillboardRow (barrier-relative) and treeLine (explicit polyline).
export function _collectTreeBillboards(zone, positions, variants, heightMin, heightMax) {
    if (!positions.length) return;
    if (!this._treeBuckets) this._treeBuckets = new Map();
    const alphaTest = zone.alphaTest ?? 0.38;
    const crossed = zone.crossed !== false;

    for (const tp of positions) {
      const variant = variants[tp.variant] || variants[0];
      const h = heightMin + Math.random() * (heightMax - heightMin);
      const w = h * variant.widthRatio * tp.scale; // final world width
      const hh = h * tp.scale;                      // final world height
      // Sit on the true displaced ground (off-track ground slopes away, so the
      // centerline elevation alone would float the trunks — see displaceTerrain).
      const gy = this.sampleGroundHeight?.(tp.x, tp.z);
      const baseY = Number.isFinite(gy) ? gy : (this.track.getElevationAt?.(tp.x, tp.z)?.y || 0);

      // baseInset: fraction of the texture height that is empty padding below the
      // trunk (e.g. oak.png). Sink the plane by that much so the visible trunk
      // base lands on the ground instead of floating above it.
      const inset = (variant.baseInset ?? 0) * hh;

      const key = `${variant.texture}|${crossed ? 1 : 0}|${alphaTest}`;
      let b = this._treeBuckets.get(key);
      if (!b) { b = { texture: variant.texture, alphaTest, crossed, inst: [] }; this._treeBuckets.set(key, b); }
      b.inst.push({ x: tp.x, y: baseY + hh * 0.5 - inset, z: tp.z, w, h: hh, rot: tp.rotation });
    }
}

  // Emit all collected tree billboards: one InstancedMesh (pair if crossed) per
  // texture bucket, shadow-casting OFF (alpha-tested shadow casters are very
  // expensive and these are background trees). Called once after all zones.
export function _flushTreeBuckets() {
    if (!this._treeBuckets || !this._treeBuckets.size) return;
    const loader = new THREE.TextureLoader();
    const dummy = new THREE.Object3D();
    const geo = new THREE.PlaneGeometry(1, 1); // unit plane; per-instance scale carries size
    let calls = 0, trees = 0;

    for (const b of this._treeBuckets.values()) {
      const texture = loader.load(b.texture);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = true;
      const mat = new THREE.MeshLambertMaterial({
        map: texture, transparent: false, alphaTest: b.alphaTest, depthWrite: true, side: THREE.DoubleSide,
      });
      const meshA = new THREE.InstancedMesh(geo, mat, b.inst.length);
      const meshB = b.crossed ? new THREE.InstancedMesh(geo, mat, b.inst.length) : null;
      for (let i = 0; i < b.inst.length; i++) {
        const t = b.inst[i];
        dummy.position.set(t.x, t.y, t.z);
        dummy.scale.set(t.w, t.h, 1);
        dummy.rotation.set(0, t.rot, 0);
        dummy.updateMatrix();
        meshA.setMatrixAt(i, dummy.matrix);
        if (meshB) {
          dummy.rotation.set(0, t.rot + Math.PI / 2, 0);
          dummy.updateMatrix();
          meshB.setMatrixAt(i, dummy.matrix);
        }
      }
      for (const m of [meshA, meshB]) {
        if (!m) continue;
        m.instanceMatrix.needsUpdate = true;
        m.castShadow = false;   // background trees: keep them out of the shadow pass
        m.receiveShadow = false;
        m.userData.subsystem = 'vegetation';
        this.scene.add(m);
        calls++;
      }
      trees += b.inst.length;
    }
    console.log(`[vegetation] ${trees} trees across ${this._treeBuckets.size} textures -> ${calls} instanced draw calls`);
    this._treeBuckets.clear();
}

  // Author-driven tree row along an EXPLICIT world-space polyline (zone.points =
  // [{x,z},...]). Trees sit on the line itself (optionally offset/rowed). Used
  // for surveyed tree lines / palm rows. Reuses the billboard renderer.
export function addTreeLineZone(zone) {
    if (!TREE_RENDERING_ENABLED || TREE_DENSITY_SCALE <= 0) return;
    const pts = zone.points;
    if (!Array.isArray(pts) || pts.length < 2) return;

    const { variants, pickVariant } = this._parseTreeVariants(zone);
    const spacing = (zone.spacing || 8) * TREE_SPACING_MULTIPLIER;
    const rowCount = Math.max(1, Math.ceil((zone.rowCount || 1) * TREE_DENSITY_SCALE));
    const rowSpacing = zone.rowSpacing || 5;
    const baseDistance = zone.distance || 0; // trees sit ON the line by default
    const jitter = zone.jitter ?? 2.5;
    const heightMin = zone.heightMin || zone.height || 8;
    const heightMax = zone.heightMax || zone.height || 13;

    const positions = [];
    let carry = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const a = pts[k], b = pts[k + 1];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len < 0.001) continue;
      const tx = (b.x - a.x) / len, tz = (b.z - a.z) / len; // tangent
      const nx = -tz, nz = tx;                               // lateral normal
      let d = spacing - carry;
      while (d <= len) {
        const t = d / len;
        const sx = a.x + (b.x - a.x) * t, sz = a.z + (b.z - a.z) * t;
        for (let row = 0; row < rowCount; row++) {
          const lateral = baseDistance + row * rowSpacing + (Math.random() - 0.5) * jitter;
          const along = (Math.random() - 0.5) * jitter;
          const px = sx + nx * lateral + tx * along;
          const pz = sz + nz * lateral + tz * along;
          if (!zone.allowSurfaceOverlap && this._isVegetationPlacementBlocked(px, pz, zone.pitPadding ?? 6)) continue;
          const clr = this._pushOutsideBarrier(px, pz, zone.barrierClearance ?? 1.0);
          if (!clr) continue;
          positions.push({ x: clr.x, z: clr.z, scale: 0.85 + Math.random() * 0.35, rotation: Math.random() * Math.PI * 2, variant: pickVariant() });
        }
        d += spacing;
      }
      carry = len - (d - spacing);
    }

    this._collectTreeBillboards(zone, positions, variants, heightMin, heightMax);
    console.log(`[treeLine] "${zone.name || 'trees'}": ${positions.length} billboards`);
}

  // Procedural privacy/wind scrim cloth — dark woven fabric with panel seams and
  // mottling, so a scrim reads as tensioned cloth rather than a flat dark plane.
export function _scrimTexture() {
    if (this._scrimTexCache) return this._scrimTexCache;
    const s = 128, c = document.createElement('canvas');
    c.width = c.height = s;
    const x = c.getContext('2d');
    // medium sage-green base (NOT near-black, so it reads as cloth not a void)
    x.fillStyle = '#56655a';
    x.fillRect(0, 0, s, s);
    // visible woven cross-hatch
    for (let i = 0; i < s; i += 3) {
      x.strokeStyle = 'rgba(255,255,255,0.13)';
      x.beginPath(); x.moveTo(i, 0); x.lineTo(i, s); x.stroke();
      x.strokeStyle = 'rgba(0,0,0,0.20)';
      x.beginPath(); x.moveTo(0, i); x.lineTo(s, i); x.stroke();
    }
    // vertical panel seams
    x.strokeStyle = 'rgba(0,0,0,0.42)'; x.lineWidth = 2;
    for (let j = 0; j <= s; j += 64) { x.beginPath(); x.moveTo(j, 0); x.lineTo(j, s); x.stroke(); }
    x.lineWidth = 1;
    // low-frequency dirt mottle
    for (let k = 0; k < 70; k++) {
      x.fillStyle = `rgba(20,28,22,${0.05 + Math.random() * 0.08})`;
      x.beginPath(); x.arc(Math.random() * s, Math.random() * s, 3 + Math.random() * 12, 0, Math.PI * 2); x.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    this._scrimTexCache = t;
    return t;
}

  // Author-driven catch-fence scrim: a near-opaque cloth panel along a barrier
  // section (side + segmentRange, or explicit points), sitting just behind the
  // chain-link fence to block the open-world view. One merged mesh per zone.
export function addFenceScrimZone(zone, leftBarrier, rightBarrier) {
    const side = zone.side === 'left' ? leftBarrier : rightBarrier;
    const range = (a, b) => { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; };
    let pts;
    if (Array.isArray(zone.points) && zone.points.length >= 2) {
      pts = zone.points;
    } else if (zone.segmentRange && side?.length) {
      const a = Math.floor(zone.segmentRange[0] * side.length);
      const b = Math.floor(zone.segmentRange[1] * side.length);
      pts = (b >= a ? range(a, b) : range(a, side.length - 1).concat(range(0, b))).map(i => side[i]);
    } else return;
    if (pts.length < 2) return;

    const baseH = zone.baseHeight ?? 1.0;   // start above the wall
    const scrimH = zone.height ?? 3.6;       // covers the catch-fence band
    const out = zone.outwardOffset ?? 0.15;  // sit just behind the chain-link
    const TILE = 3;
    const groundAt = (x, z) => {
      const g = this.sampleGroundHeight?.(x, z);
      return Number.isFinite(g) ? g : (this.track?.getElevationAt?.(x, z)?.y || 0);
    };

    // Consistent outward normal per input point: segment perpendicular with sign
    // continuity, oriented by a majority vote against the centerline. A per-point
    // nearest-centerline lookup flips ~180° where the circuit runs parallel to
    // itself (Miami back straight), which threw the scrim in front of the fence;
    // continuity + voting keep one consistent "behind the fence" side per zone.
    const segPerp = [];
    for (let k = 0; k < pts.length - 1; k++) {
      const dx = pts[k + 1].x - pts[k].x, dz = pts[k + 1].z - pts[k].z;
      const L = Math.hypot(dx, dz) || 1;
      let p = { nx: -dz / L, nz: dx / L };
      const prev = segPerp[segPerp.length - 1];
      if (prev && (p.nx * prev.nx + p.nz * prev.nz) < 0) { p = { nx: -p.nx, nz: -p.nz }; }
      segPerp.push(p);
    }
    if (segPerp.length === 0) return;
    let vote = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const o = this._outwardFromCenterline((pts[k].x + pts[k + 1].x) / 2, (pts[k].z + pts[k + 1].z) / 2);
      if (o) vote += (o.nx * segPerp[k].nx + o.nz * segPerp[k].nz) >= 0 ? 1 : -1;
    }
    if (vote < 0) for (const p of segPerp) { p.nx = -p.nx; p.nz = -p.nz; }
    const ptN = pts.map((_, i) => {
      const a = segPerp[Math.max(0, i - 1)], b = segPerp[Math.min(segPerp.length - 1, i)];
      const nx = a.nx + b.nx, nz = a.nz + b.nz, L = Math.hypot(nx, nz) || 1;
      return { nx: nx / L, nz: nz / L };
    });

    // Densify the run and bow it like tensioned fabric: each post-span billows
    // outward at mid-span and the top edge droops, so the scrim reads as cloth
    // pinned at the posts rather than a flat plane.
    const postSpacing = zone.postSpacing ?? 8.0;   // matches the catch-fence posts
    const billow = zone.billowSag ?? 0.18;         // outward bow at mid-span (m)
    const topSag = zone.topSag ?? 0.12;            // top-edge droop at mid-span (m)
    const STEP = 1.0;

    const nodes = [];
    let cum = 0;
    for (let k = 0; k < pts.length - 1; k++) {
      const A = pts[k], Bp = pts[k + 1];
      const dx = Bp.x - A.x, dz = Bp.z - A.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.01) continue;
      const nSub = Math.max(1, Math.round(len / STEP));
      for (let s = 0; s < nSub; s++) {
        const t = s / nSub;
        const nx = ptN[k].nx * (1 - t) + ptN[k + 1].nx * t;
        const nz = ptN[k].nz * (1 - t) + ptN[k + 1].nz * t;
        const nL = Math.hypot(nx, nz) || 1;
        nodes.push({ x: A.x + dx * t, z: A.z + dz * t, nx: nx / nL, nz: nz / nL, cum: cum + len * t });
      }
      cum += len;
    }
    const lastP = pts[pts.length - 1], lastN = ptN[pts.length - 1];
    nodes.push({ x: lastP.x, z: lastP.z, nx: lastN.nx, nz: lastN.nz, cum });
    if (nodes.length < 2) return;

    const pos = [], uv = [], idx = [];
    for (const nd of nodes) {
      const phase = (nd.cum % postSpacing) / postSpacing;   // 0 at a post, 0.5 at mid-span
      const sway = Math.sin(Math.PI * phase);
      const off = out + billow * sway;
      const wx = nd.x + nd.nx * off, wz = nd.z + nd.nz * off;
      const gy = groundAt(nd.x, nd.z) + baseH;
      const u = nd.cum / TILE;
      pos.push(wx, gy, wz,  wx, gy + scrimH - topSag * sway, wz);
      uv.push(u, 0,  u, scrimH / TILE);
    }
    for (let i = 0; i < nodes.length - 1; i++) {
      const b = i * 2;
      idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
    if (!pos.length) return;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const scrimTex = this._scrimTexture();
    const mat = new THREE.MeshLambertMaterial({
      map: scrimTex,
      color: new THREE.Color(zone.color || '#ffffff'), // let the texture define the colour
      // emissive map keeps the shaded/back side reading as cloth instead of black
      emissive: new THREE.Color('#5b665d'),
      emissiveMap: scrimTex,
      emissiveIntensity: zone.emissiveIntensity ?? 0.3,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: zone.opacity ?? 0.92,
      depthWrite: true,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.subsystem = 'environment';
    this.scene.add(mesh);
    console.log(`[fenceScrim] "${zone.name || 'scrim'}": ${pts.length - 1} segments`);
}

  // Dense background forest: fills an annular band outside the barriers with
  // instanced crossed billboards. Whatever the tree count, the zone costs two
  // draw calls (one InstancedMesh per plane orientation). Differences from
  // treeBillboardRow, all for scale: no shadow casting (thousands of
  // alpha-tested shadow casters would dominate the shadow pass), ground height
  // from the terrain heightmap (the centerline fallback is wrong hundreds of
  // meters out), and blocking reduced to bbox-prefiltered runoff/patch
  // polygons (bands start past the barriers, so track/pit/kerb tests are
  // irrelevant — keep innerDistance >= 60).
export function addForestBandZone(zone, leftBarrier, rightBarrier) {
    if (!TREE_RENDERING_ENABLED || TREE_DENSITY_SCALE <= 0) return;
    if (!zone.segmentRange || !leftBarrier?.length || !rightBarrier?.length) return;

    const sideName = zone.side === 'right' ? 'right' : 'left';
    const sidePoints = sideName === 'right' ? rightBarrier : leftBarrier;
    const oppositePoints = sideName === 'right' ? leftBarrier : rightBarrier;
    const startIdx = Math.floor(zone.segmentRange[0] * sidePoints.length);
    const endIdx = Math.floor(zone.segmentRange[1] * sidePoints.length);
    const indices = [];
    if (endIdx >= startIdx) {
      for (let i = startIdx; i <= endIdx; i++) indices.push(i);
    } else {
      for (let i = startIdx; i < sidePoints.length; i++) indices.push(i);
      for (let i = 0; i <= endIdx; i++) indices.push(i);
    }
    if (indices.length < 2) return;

    const inner = zone.innerDistance ?? 70;
    const outer = zone.outerDistance ?? 230;
    const treeSpacing = (zone.treeSpacing || 12) * TREE_SPACING_MULTIPLIER;
    const heightMin = zone.heightMin || 10;
    const heightMax = zone.heightMax || 17;
    const widthRatio = zone.widthRatio || 0.66;
    const texturePath = zone.texture || '/textures/vegetation/oak.png';

    // Anchors every treeSpacing along the barrier (same walk as tree rows).
    const anchors = [];
    let carry = 0;
    for (let k = 0; k < indices.length - 1; k++) {
      const a = sidePoints[indices[k]];
      const b = sidePoints[indices[k + 1]];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (len < 0.001) continue;
      let d = treeSpacing - carry;
      while (d <= len) {
        const t = d / len;
        anchors.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, idx: indices[k] });
        d += treeSpacing;
      }
      carry = len - (d - treeSpacing);
    }
    if (anchors.length === 0) return;

    // Placement contract (same as treeBillboardRow): never on the track
    // surface, never on runoff — procedural or authored (service roads and
    // pit surfaces are runoff areas) — never inside a terrain patch, and
    // never within 3m of a barrier. A band projected outward can cross other
    // sections of the circuit, so this must hold globally, not just against
    // the band's own barrier. Cheap spatial gates decide which trees need the
    // full _isVegetationPlacementBlocked check:
    //  - a coarse grid of barrier segments enforces the 3m wall rule in O(1);
    //  - a coarse grid of centerline points flags anything close enough to a
    //    track corridor to possibly sit on surface/runoff/kerbs;
    //  - far-field blockers that extend beyond walls (service roads, patches)
    //    are bbox-prefiltered polygons.
    let bandMinX = Infinity, bandMaxX = -Infinity, bandMinZ = Infinity, bandMaxZ = -Infinity;
    for (const a of anchors) {
      bandMinX = Math.min(bandMinX, a.x); bandMaxX = Math.max(bandMaxX, a.x);
      bandMinZ = Math.min(bandMinZ, a.z); bandMaxZ = Math.max(bandMaxZ, a.z);
    }
    const pad = outer + treeSpacing;
    const bboxOverlaps = (poly) => poly.some(p =>
      p.x >= bandMinX - pad && p.x <= bandMaxX + pad && p.z >= bandMinZ - pad && p.z <= bandMaxZ + pad);
    const farBlockers = [];
    for (const area of this.track?.runoffAreas || []) {
      if (area.polygon && bboxOverlaps(area.polygon)) farBlockers.push(area.polygon);
      for (const poly of area.polygons || []) {
        if (bboxOverlaps(poly)) farBlockers.push(poly);
      }
    }
    for (const tz of this._getTerrainPatchZones()) {
      const polygon = this._getTerrainZonePolygon(tz);
      if (polygon && bboxOverlaps(polygon)) farBlockers.push(polygon);
    }
    for (const polygon of this.grandstandBlockerPolygons || []) {
      if (bboxOverlaps(polygon)) farBlockers.push(polygon);
    }

    const CELL = 24;
    const cellKey = (cx, cz) => `${cx},${cz}`;
    const barrierCells = new Map();
    for (const sideKey of ['left', 'right']) {
      const pts = this.track?.barrierColliders?.[sideKey] || [];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        const cells = new Set();
        for (const p of [a, b]) {
          const cx = Math.round(p.x / CELL), cz = Math.round(p.z / CELL);
          for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) cells.add(cellKey(cx + dx, cz + dz));
        }
        for (const key of cells) {
          if (!barrierCells.has(key)) barrierCells.set(key, []);
          barrierCells.get(key).push([a.x, a.z, b.x, b.z]);
        }
      }
    }
    const WALL_CLEARANCE_SQ = 3 * 3;
    const nearWall = (x, z) => {
      const segs = barrierCells.get(cellKey(Math.round(x / CELL), Math.round(z / CELL)));
      if (!segs) return false;
      for (const [ax, az, bx, bz] of segs) {
        if (this._pointToSegmentDistanceSq(x, z, ax, az, bx, bz) <= WALL_CLEARANCE_SQ) return true;
      }
      return false;
    };

    const clCells = new Set();
    const CL_NEAR = 80; // half-width + max runoff + kerbs, with margin
    const clDilate = Math.ceil(CL_NEAR / CELL);
    for (const p of this.track?.worldCenterline || []) {
      const cx = Math.round(p.x / CELL), cz = Math.round(p.z / CELL);
      for (let dx = -clDilate; dx <= clDilate; dx++) {
        for (let dz = -clDilate; dz <= clDilate; dz++) clCells.add(cellKey(cx + dx, cz + dz));
      }
    }
    const nearTrackCorridor = (x, z) =>
      clCells.has(cellKey(Math.round(x / CELL), Math.round(z / CELL)));

    const blocked = (x, z) => {
      if (nearWall(x, z)) return true;
      if (farBlockers.some(poly => this.track?.pointInPolygon?.(x, z, poly))) return true;
      if (nearTrackCorridor(x, z)) return this._isVegetationPlacementBlocked(x, z, zone.pitPadding || 24);
      return false;
    };

    const positions = [];
    for (const anchor of anchors) {
      const p = sidePoints[anchor.idx];
      const opp = oppositePoints[Math.min(anchor.idx, oppositePoints.length - 1)];
      const outX = p.x - opp.x;
      const outZ = p.z - opp.z;
      const outLen = Math.hypot(outX, outZ) || 1;
      const nx = outX / outLen;
      const nz = outZ / outLen;
      for (let lateral = inner; lateral <= outer; lateral += treeSpacing) {
        const jx = (Math.random() - 0.5) * treeSpacing * 0.9;
        const jl = (Math.random() - 0.5) * treeSpacing * 0.9;
        const tx = anchor.x + nx * (lateral + jl) - nz * jx;
        const tz = anchor.z + nz * (lateral + jl) + nx * jx;
        if (blocked(tx, tz)) continue;
        positions.push({ x: tx, z: tz, scale: 0.8 + Math.random() * 0.4, rotation: Math.random() * Math.PI * 2 });
      }
    }
    if (positions.length === 0) return;

    const loader = new THREE.TextureLoader();
    const texture = loader.load(texturePath);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = true;
    const mat = new THREE.MeshLambertMaterial({
      map: texture,
      transparent: false,
      alphaTest: zone.alphaTest ?? 0.38,
      depthWrite: true,
      side: THREE.DoubleSide,
    });

    const baseHeight = (heightMin + heightMax) * 0.5;
    const baseWidth = baseHeight * widthRatio;
    const geo = new THREE.PlaneGeometry(baseWidth, baseHeight);
    const meshA = new THREE.InstancedMesh(geo, mat, positions.length);
    const meshB = new THREE.InstancedMesh(geo, mat, positions.length);
    const dummy = new THREE.Object3D();
    const groundY = (x, z) => {
      const gy = this.sampleGroundHeight(x, z); // true displaced surface, see displaceTerrain
      if (Number.isFinite(gy)) return gy;
      const hy = this.terrainHeightmap?.getAt?.(x, z);
      if (Number.isFinite(hy) && hy > 0) return hy - 0.15; // ground GAP, see displaceTerrain
      const elev = this.track?.getElevationAt?.(x, z);
      return elev ? elev.y : 0;
    };

    const baseInset = zone.baseInset ?? TEXTURE_BASE_INSET[texturePath] ?? 0;
    for (let i = 0; i < positions.length; i++) {
      const tp = positions[i];
      const h = heightMin + Math.random() * (heightMax - heightMin);
      const w = h * widthRatio;
      // hs: final world height AFTER per-instance scale — the plane center must
      // use it or scaled-up trees float by (scale-1)*h/2. Also sink by the
      // texture's invisible bottom padding (see TEXTURE_BASE_INSET) plus a small
      // slope-hover margin.
      const hs = h * tp.scale;
      dummy.position.set(tp.x, groundY(tp.x, tp.z) + hs * 0.5 - baseInset * hs - 0.4, tp.z);
      dummy.scale.set(w / baseWidth * tp.scale, h / baseHeight * tp.scale, 1);
      dummy.rotation.set(0, tp.rotation, 0);
      dummy.updateMatrix();
      meshA.setMatrixAt(i, dummy.matrix);
      dummy.rotation.set(0, tp.rotation + Math.PI / 2, 0);
      dummy.updateMatrix();
      meshB.setMatrixAt(i, dummy.matrix);
    }
    for (const mesh of [meshA, meshB]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData.subsystem = 'vegetation';
      this.scene.add(mesh);
    }
    console.log(`[forest] ${zone.name || 'forestBand'}: ${positions.length} trees (2 draw calls)`);
}
