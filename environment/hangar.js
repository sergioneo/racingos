import * as THREE from 'three';

// Very-cheap, reusable airport-style buildings for hiding blind spots.
//
// Two box silhouettes plus a footprint-extrude:
//   - 'arched'    : curved-roof aircraft hangar (the hero, says "airport")
//   - 'block'     : flat-roof industrial storage block with roller doors
//   - 'footprint' : flat-roof building extruded from an arbitrary polygon
//
// Cost model: each box variant bakes all its detail into ONE geometry (positions,
// vertex colours, UVs) and draws every placed instance from a single
// InstancedMesh — N buildings = one draw call. Surface realism comes from a
// shared procedural texture (corrugated metal / concrete panels) generated once
// on a canvas, so it costs nothing per building. The per-instance colour tint
// multiplies the texture, giving variety for free.

// Base colours. The texture is near-white and only adds ribs/seams/dirt, so the
// real colour comes from here (then × per-instance tint at render time).
const C_WALL = [0.78, 0.78, 0.76]; // off-white metal/concrete
const C_ROOF = [0.46, 0.49, 0.53]; // cool grey roof
const C_DOOR = [0.22, 0.24, 0.28]; // dark recessed door

// Slight per-instance tints (kept muted so nothing looks candy-coloured).
const TINTS = [
  [0.98, 0.98, 0.96], // neutral off-white
  [0.88, 0.91, 0.96], // cool blue-grey
  [0.97, 0.93, 0.85], // warm sand
  [0.84, 0.87, 0.91], // pale steel
];

const TILE = 7; // metres per texture tile (UVs are emitted in tile units)

// Reference dimensions the baked geometry is built at. Per-instance width/
// height/depth (or scale) in the zone config scales relative to these.
export const HANGAR_DEFAULTS = {
  arched: { w: 40, h: 17, d: 55 },
  block:  { w: 45, h: 11, d: 35 },
};

// ───────────────────────── procedural textures ──────────────────────────
// Generated once on a 2D canvas and shared by every instance. Near-white base
// + dark ribs/seams/dirt so it multiplies cleanly onto the base colours.
function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}
function finishTexture(canvas) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let _metalTex = null;
function metalTexture() {
  if (_metalTex) return _metalTex;
  const s = 256, c = makeCanvas(s), x = c.getContext('2d');
  x.fillStyle = '#ededeb';
  x.fillRect(0, 0, s, s);
  // vertical corrugation ribs (alternating shade for a raised-fold look)
  for (let i = 0; i < s; i += 8) {
    x.fillStyle = `rgba(0,0,0,${(i / 8) % 2 ? 0.05 : 0.11})`;
    x.fillRect(i, 0, 4, s);
    x.fillStyle = 'rgba(255,255,255,0.05)';
    x.fillRect(i + 4, 0, 2, s);
  }
  // horizontal panel seams
  x.fillStyle = 'rgba(0,0,0,0.16)';
  for (let j = 0; j < s; j += 64) x.fillRect(0, j, s, 2);
  // faint vertical dirt streaks
  for (let k = 0; k < 16; k++) {
    x.fillStyle = `rgba(45,42,38,${0.03 + Math.random() * 0.06})`;
    x.fillRect(Math.random() * s, 0, 1 + Math.random() * 3, s);
  }
  _metalTex = finishTexture(c);
  return _metalTex;
}

let _concreteTex = null;
function concreteTexture() {
  if (_concreteTex) return _concreteTex;
  const s = 256, c = makeCanvas(s), x = c.getContext('2d');
  x.fillStyle = '#e8e6e2';
  x.fillRect(0, 0, s, s);
  // mottled concrete blotches
  for (let k = 0; k < 320; k++) {
    const r = 4 + Math.random() * 22;
    x.fillStyle = `rgba(${120 + Math.random() * 60 | 0},${120 + Math.random() * 60 | 0},${115 + Math.random() * 55 | 0},${0.02 + Math.random() * 0.05})`;
    x.beginPath();
    x.arc(Math.random() * s, Math.random() * s, r, 0, Math.PI * 2);
    x.fill();
  }
  // panel seam grid
  x.fillStyle = 'rgba(0,0,0,0.20)';
  for (let j = 0; j <= s; j += 64) { x.fillRect(0, j, s, 2); x.fillRect(j, 0, 2, s); }
  // a few hairline cracks/streaks
  for (let k = 0; k < 10; k++) {
    x.strokeStyle = `rgba(40,38,34,${0.05 + Math.random() * 0.05})`;
    x.lineWidth = 1;
    x.beginPath();
    let px = Math.random() * s, py = Math.random() * s;
    x.moveTo(px, py);
    for (let n = 0; n < 4; n++) { px += (Math.random() - 0.5) * 40; py += Math.random() * 40; x.lineTo(px, py); }
    x.stroke();
  }
  _concreteTex = finishTexture(c);
  return _concreteTex;
}

// ───────────── mesh accumulator: quads/tris with position+color+uv ─────────────
function makeBuilder() {
  const pos = [], col = [], uv = [], idx = [];
  const vert = (p, c, u) => {
    pos.push(p[0], p[1], p[2]); col.push(c[0], c[1], c[2]); uv.push(u[0], u[1]);
    return pos.length / 3 - 1;
  };
  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  // a→b and a→d are the two (perpendicular) edges of the rectangle.
  const quad = (a, b, c, d, color) => {
    const u1 = dist(a, b) / TILE, u2 = dist(a, d) / TILE;
    const ia = vert(a, color, [0, 0]), ib = vert(b, color, [u1, 0]);
    const ic = vert(c, color, [u1, u2]), id = vert(d, color, [0, u2]);
    idx.push(ia, ib, ic, ia, ic, id);
  };
  const tri = (a, b, c, color, ua, ub, uc) => {
    const ia = vert(a, color, ua), ib = vert(b, color, ub), ic = vert(c, color, uc);
    idx.push(ia, ib, ic);
  };
  const box = (cx, cy, cz, w, h, d, color) => {
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2, z0 = cz - d / 2, z1 = cz + d / 2;
    const P = (X, Y, Z) => [X, Y, Z];
    quad(P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1), color); // +Z
    quad(P(x1, y0, z0), P(x0, y0, z0), P(x0, y1, z0), P(x1, y1, z0), color); // -Z
    quad(P(x1, y0, z1), P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), color); // +X
    quad(P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0), color); // -X
    quad(P(x0, y1, z1), P(x1, y1, z1), P(x1, y1, z0), P(x0, y1, z0), color); // top
    quad(P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1), color); // bottom
  };
  const finish = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  };
  return { quad, tri, box, finish };
}

// Arched aircraft hangar: vertical side walls, a flattened arch roof, solid end
// caps, and a big door on the +Z (front) face.
function buildArchedGeometry() {
  const { w, d } = HANGAR_DEFAULTS.arched;
  const hw = w / 2, hd = d / 2;
  const wallH = 8, archRise = 9; // peak = 17m
  const segs = 8;
  const archY = (t) => wallH + archRise * Math.sin(Math.PI * t);
  const b = makeBuilder();

  for (let i = 0; i < segs; i++) {
    const t0 = i / segs, t1 = (i + 1) / segs;
    const x0 = -hw + t0 * w, x1 = -hw + t1 * w;
    const y0 = archY(t0), y1 = archY(t1);
    b.quad([x0, y0, -hd], [x1, y1, -hd], [x1, y1, hd], [x0, y0, hd], C_ROOF);     // roof strip
    b.quad([x0, 0, hd], [x1, 0, hd], [x1, y1, hd], [x0, y0, hd], C_WALL);          // front cap
    b.quad([x0, 0, -hd], [x1, 0, -hd], [x1, y1, -hd], [x0, y0, -hd], C_WALL);      // back cap
  }
  b.quad([-hw, 0, -hd], [-hw, 0, hd], [-hw, wallH, hd], [-hw, wallH, -hd], C_WALL); // left wall
  b.quad([hw, 0, -hd], [hw, 0, hd], [hw, wallH, hd], [hw, wallH, -hd], C_WALL);     // right wall

  const dw = w * 0.5, dh = wallH * 0.92, dz = hd + 0.08, sill = 0.2;
  b.quad([-dw / 2, sill, dz], [dw / 2, sill, dz], [dw / 2, dh, dz], [-dw / 2, dh, dz], C_DOOR);
  return b.finish();
}

// Flat-roof storage block: walls, an oversized roof slab (parapet lip), and
// three roller doors across the front.
function buildBlockGeometry() {
  const { w, h, d } = HANGAR_DEFAULTS.block;
  const b = makeBuilder();
  b.box(0, h / 2, 0, w, h, d, C_WALL);
  b.box(0, h + 0.35, 0, w + 1.4, 0.7, d + 1.4, C_ROOF);
  const dw = w * 0.2, dh = h * 0.66, dz = d / 2 + 0.1;
  for (const fx of [-0.32, 0, 0.32]) b.box(fx * w, dh / 2, dz, dw, dh, 0.3, C_DOOR);
  return b.finish();
}

// Flat-roof building extruded from an arbitrary footprint polygon (sim-space
// [x, z] corners). Walls from side quads + a triangulated flat roof.
function buildFootprintGeometry(polygon, height) {
  const cx = polygon.reduce((s, p) => s + p[0], 0) / polygon.length;
  const cz = polygon.reduce((s, p) => s + p[1], 0) / polygon.length;
  const rel = polygon.map(p => [p[0] - cx, p[1] - cz]);
  const n = rel.length;
  const b = makeBuilder();

  for (let i = 0; i < n; i++) {
    const p = rel[i], q = rel[(i + 1) % n];
    b.quad([p[0], 0, p[1]], [q[0], 0, q[1]], [q[0], height, q[1]], [p[0], height, p[1]], C_WALL);
  }
  // flat roof cap
  const pts2 = rel.map(p => new THREE.Vector2(p[0], p[1]));
  const tris = THREE.ShapeUtils.triangulateShape(pts2, []);
  for (const [a, bi, c] of tris) {
    const A = pts2[a], B = pts2[bi], C = pts2[c];
    b.tri([A.x, height, A.y], [B.x, height, B.y], [C.x, height, C.y], C_ROOF,
          [A.x / TILE, A.y / TILE], [B.x / TILE, B.y / TILE], [C.x / TILE, C.y / TILE]);
  }
  return { geo: b.finish(), cx, cz };
}

// Cached so repeated track loads reuse the same baked geometry.
let _archedGeo = null, _blockGeo = null;
function variantGeometry(variant) {
  if (variant === 'block') return (_blockGeo ||= buildBlockGeometry());
  return (_archedGeo ||= buildArchedGeometry());
}

function hangarMaterial(variant) {
  return new THREE.MeshLambertMaterial({
    map: variant === 'block' || variant === 'footprint' ? concreteTexture() : metalTexture(),
    vertexColors: true,
    side: THREE.DoubleSide,
  });
}

// Renderer method (mixed onto EnvironmentRenderer via Object.assign). Takes all
// collected hangar zones and emits one InstancedMesh per box variant plus an
// individual mesh per footprint building. Placed exactly where authored.
export function addHangars(zones) {
  // Footprint buildings are built individually.
  for (const z of zones.filter(z => z.variant === 'footprint' && Array.isArray(z.polygon))) {
    const { geo, cx, cz } = buildFootprintGeometry(z.polygon, z.height || 21);
    const gy = this.sampleGroundHeight?.(cx, cz);
    const baseY = Number.isFinite(gy) ? gy : (this.track?.getElevationAt?.(cx, cz)?.y || 0);
    const mesh = new THREE.Mesh(geo, hangarMaterial('footprint'));
    mesh.position.set(cx, baseY, cz);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.subsystem = 'environment';
    this.scene.add(mesh);
    console.log(`[hangar] footprint "${z.name || 'building'}": ${z.polygon.length}-gon (1 draw call)`);
  }

  const byVariant = new Map();
  for (const z of zones) {
    if (z.variant === 'footprint') continue;
    const v = z.variant === 'block' ? 'block' : 'arched';
    if (!byVariant.has(v)) byVariant.set(v, []);
    byVariant.get(v).push(z);
  }

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  for (const [variant, list] of byVariant) {
    const geo = variantGeometry(variant);
    const def = HANGAR_DEFAULTS[variant];
    const inst = new THREE.InstancedMesh(geo, hangarMaterial(variant), list.length);
    inst.castShadow = false;
    inst.receiveShadow = false;
    inst.userData.subsystem = 'environment';

    for (let i = 0; i < list.length; i++) {
      const z = list[i];
      const jitter = 0.94 + Math.random() * 0.12; // subtle size variety
      const sx = z.width ? z.width / def.w : (z.scale || 1) * jitter;
      const sy = z.height ? z.height / def.h : (z.scale || 1);
      const sz = z.depth ? z.depth / def.d : (z.scale || 1) * jitter;

      const gy = this.sampleGroundHeight?.(z.x, z.z);
      const baseY = Number.isFinite(gy) ? gy : (this.track?.getElevationAt?.(z.x, z.z)?.y || 0);

      dummy.position.set(z.x, baseY, z.z);
      dummy.rotation.set(0, z.rotation || 0, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);

      const t = TINTS[Math.floor(Math.random() * TINTS.length)];
      inst.setColorAt(i, tint.setRGB(t[0], t[1], t[2]));
    }

    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.scene.add(inst);
    console.log(`[hangar] ${variant}: ${list.length} instances (1 draw call)`);
  }
}
