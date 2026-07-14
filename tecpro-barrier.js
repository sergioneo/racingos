import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export class SafeBarrier {
  static DEFAULT_BODY_COLOR = 0x0055bb;
  static DEFAULT_CAP_COLOR = 0xdd2200;
  static BLOCK_WIDTH = 2.0;
  static LAYERS = 3;
  static LAYER_HEIGHT = 0.38;
  static GAP = 0.02;
  static CAP_HEIGHT = 0.17;
  static BASE_DEPTH = 0.80;
  static TAPER_STEP = 0.04;
  static CORNER_RADIUS = 0.07;

  static DEFAULT_SPONSORS = [
    'textures/sponsors/petrova.png',
    'textures/sponsors/nimbus.png',
    'textures/sponsors/chronis.png',
    'textures/sponsors/velocity.png',
    'textures/sponsors/vortex.png',
    'textures/sponsors/quantum.png',
    'textures/sponsors/falcon_shield.png',
    'textures/sponsors/skybridge.png',
    'textures/sponsors/meridian.png',
    'textures/sponsors/blocksphere.png',
  ];

  constructor({ bodyColor = SafeBarrier.DEFAULT_BODY_COLOR, capColor = SafeBarrier.DEFAULT_CAP_COLOR, sponsors = SafeBarrier.DEFAULT_SPONSORS } = {}) {
    this._bodyColor = bodyColor;
    this._capColor = capColor;
    this._sponsors = sponsors;
    this._bodyMaterial = null;
    this._capMaterial = null;
    this._sponsorMaterials = null;
  }

  get sponsorCount() {
    return this._sponsors.length;
  }

  setColors({ bodyColor = this._bodyColor, capColor = this._capColor } = {}) {
    if (bodyColor === this._bodyColor && capColor === this._capColor) return;
    this._bodyColor = bodyColor;
    this._capColor = capColor;
    this._bodyMaterial = null;
    this._capMaterial = null;
  }

  _createFoamTexture(color) {
    const w = 128, h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');

    const c = new THREE.Color(color);
    ctx.fillStyle = `#${c.getHexString()}`;
    ctx.fillRect(0, 0, w, h);

    // Subtle horizontal ridges
    for (let y = 16; y < h; y += 24) {
      ctx.fillStyle = 'rgba(0,0,0,0.06)';
      ctx.fillRect(0, y, w, 2);
    }

    // Subtle noise for foam-like surface
    const imgData = ctx.getImageData(0, 0, w, h);
    for (let i = 0; i < imgData.data.length; i += 4) {
      const noise = (Math.random() - 0.5) * 10;
      imgData.data[i] = Math.max(0, Math.min(255, imgData.data[i] + noise));
      imgData.data[i + 1] = Math.max(0, Math.min(255, imgData.data[i + 1] + noise));
      imgData.data[i + 2] = Math.max(0, Math.min(255, imgData.data[i + 2] + noise));
    }
    ctx.putImageData(imgData, 0, 0);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  _ensureSponsorMaterials() {
    if (this._sponsorMaterials) return;
    this._sponsorMaterials = [];
    const loader = new THREE.TextureLoader();
    for (const path of this._sponsors) {
      const tex = loader.load(path);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.92,
        metalness: 0.0,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        color: 0xffffff, // Keep white so texture displays correctly
      });
      
      this._sponsorMaterials.push(mat);
    }
  }

  _getSponsorBrandColor(texturePath) {
    // Brand colors extracted from actual sponsor images
    const brandColors = {
      'dhl': 0xfac800,        // RGB(250, 200, 0) - DHL yellow
      'rolex': 0x005028,      // RGB(0, 80, 40) - Rolex green
      'aramco1': 0x009646,    // RGB(0, 150, 70) - Aramco green
      'aramco2': 0x006ec8,    // RGB(0, 110, 200) - Aramco blue
      'aws': 0x0a0a0a,        // RGB(10, 10, 10) - AWS dark
      'crypto': 0x00143c,     // RGB(0, 20, 60) - Crypto.com dark blue
      'emirates': 0xdc000a,   // RGB(220, 0, 10) - Emirates red
      'heiniken': 0x00641e,   // RGB(0, 100, 30) - Heineken green
      'pirelli': 0xfad200,    // RGB(250, 210, 0) - Pirelli yellow
    };
    
    const path = texturePath.toLowerCase();
    for (const [brand, color] of Object.entries(brandColors)) {
      if (path.includes(brand)) {
        return color;
      }
    }
    return null;
  }

  _extractTextureBackgroundColor(texture) {
    try {
      const image = texture.image;
      if (!image || !image.width || !image.height) return null;
      
      const canvas = document.createElement('canvas');
      const size = 64;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      
      ctx.drawImage(image, 0, 0, size, size);
      
      const samples = [];
      const edgeOffset = 2;
      const points = [
        [edgeOffset, edgeOffset],
        [size - edgeOffset, edgeOffset],
        [edgeOffset, size - edgeOffset],
        [size - edgeOffset, size - edgeOffset],
        [size / 2, edgeOffset],
        [size / 2, size - edgeOffset],
        [edgeOffset, size / 2],
        [size - edgeOffset, size / 2],
      ];
      
      for (const [x, y] of points) {
        const data = ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
        if (data[3] > 128) {
          samples.push([data[0], data[1], data[2]]);
        }
      }
      
      if (samples.length === 0) return null;
      
      let r = 0, g = 0, b = 0;
      for (const [sr, sg, sb] of samples) {
        r += sr;
        g += sg;
        b += sb;
      }
      r = Math.round(r / samples.length);
      g = Math.round(g / samples.length);
      b = Math.round(b / samples.length);
      
      return (r << 16) | (g << 8) | b;
    } catch (e) {
      return null;
    }
  }

  get bodyMaterial() {
    if (!this._bodyMaterial) {
      const tex = this._createFoamTexture(this._bodyColor);
      this._bodyMaterial = new THREE.MeshStandardMaterial({
        map: tex, roughness: 0.95, metalness: 0.0, side: THREE.DoubleSide
      });
    }
    return this._bodyMaterial;
  }

  get capMaterial() {
    if (!this._capMaterial) {
      const tex = this._createFoamTexture(this._capColor);
      this._capMaterial = new THREE.MeshStandardMaterial({
        map: tex, roughness: 0.92, metalness: 0.0, side: THREE.DoubleSide
      });
    }
    return this._capMaterial;
  }

  getMaterials() {
    this._ensureSponsorMaterials();
    const mats = {
      tecproBody: this.bodyMaterial,
      tecproTop: this.capMaterial,
    };
    for (let i = 0; i < this._sponsors.length; i++) {
      mats[`tecproSponsor_${i}`] = this._sponsorMaterials[i];
    }
    return mats;
  }

  _roundedRectShape(w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    const s = new THREE.Shape();
    s.moveTo(-w / 2 + r, -h / 2);
    s.lineTo(w / 2 - r, -h / 2);
    s.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
    s.lineTo(w / 2, h / 2 - r);
    s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
    s.lineTo(-w / 2 + r, h / 2);
    s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
    s.lineTo(-w / 2, -h / 2 + r);
    s.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
    return s;
  }

  addBlock(bx, bz, by, angle, width, geoCollections, sponsorIndex = -1, sponsorWidth = 0, trackSide = 1, sponsorU0 = 0, sponsorU1 = 1) {
    const { LAYERS, LAYER_HEIGHT, GAP, CAP_HEIGHT, BASE_DEPTH, TAPER_STEP, CORNER_RADIUS } = SafeBarrier;
    let y = by;

    for (let i = 0; i < LAYERS; i++) {
      const depth = BASE_DEPTH - i * TAPER_STEP;
      const shape = this._roundedRectShape(depth, LAYER_HEIGHT, CORNER_RADIUS);
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth: width, bevelEnabled: false, curveSegments: 3
      });
      geo.translate(0, 0, -width / 2);
      geo.rotateY(Math.PI / 2);

      geo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
      geo.applyMatrix4(new THREE.Matrix4().makeTranslation(bx, y + LAYER_HEIGHT / 2, bz));

      geoCollections.tecproBody.push(geo);
      y += LAYER_HEIGHT + GAP;
    }

    const capDepth = BASE_DEPTH - LAYERS * TAPER_STEP;
    const capShape = this._roundedRectShape(capDepth, CAP_HEIGHT, CORNER_RADIUS * 0.8);
    const capGeo = new THREE.ExtrudeGeometry(capShape, {
      depth: width, bevelEnabled: false, curveSegments: 3
    });
    capGeo.translate(0, 0, -width / 2);
    capGeo.rotateY(Math.PI / 2);

    capGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(-angle));
    capGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(bx, y + CAP_HEIGHT / 2, bz));

    geoCollections.tecproTop.push(capGeo);

    if (sponsorIndex >= 0 && sponsorIndex < this._sponsors.length && sponsorWidth > 0) {
      const bodyH = LAYERS * LAYER_HEIGHT + (LAYERS - 1) * GAP;
      const key = `tecproSponsor_${sponsorIndex}`;
      if (!geoCollections[key]) geoCollections[key] = [];

      for (const side of [1, -1]) {
        const plane = new THREE.PlaneGeometry(sponsorWidth, bodyH);
        const uvs = plane.attributes.uv;
        const uMin = Math.max(0, Math.min(1, sponsorU0));
        const uMax = Math.max(0, Math.min(1, sponsorU1));
        const uSpan = uMax - uMin;

        for (let j = 0; j < uvs.count; j++) {
          const baseU = uvs.getX(j);
          const mappedU = side === 1
            ? uMax - baseU * uSpan
            : uMin + baseU * uSpan;
          uvs.setX(j, mappedU);
        }
        uvs.needsUpdate = true;

        if (side === 1) {
          plane.rotateY(Math.PI - angle);
        } else {
          plane.rotateY(-angle);
        }

        const offset = (BASE_DEPTH / 2 + 0.005) * side;
        plane.translate(
          bx + Math.sin(angle) * offset,
          by + bodyH / 2,
          bz - Math.cos(angle) * offset
        );

        geoCollections[key].push(plane);
      }
    }
  }

  addWall(points, scene) {
    const collections = { tecproBody: [], tecproTop: [] };
    const blockW = SafeBarrier.BLOCK_WIDTH;
    let globalK = 0;

    for (let i = 0; i < points.length - 1; i++) {
      const a = points[i];
      const b = points[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const spanLen = Math.sqrt(dx * dx + dz * dz);
      if (spanLen < 0.01) continue;

      const angle = Math.atan2(dz, dx);
      const count = Math.max(1, Math.ceil(spanLen / blockW));
      const step = spanLen / count;
      const ux = dx / spanLen;
      const uz = dz / spanLen;

      for (let k = 0; k < count; k++) {
        const t = (k + 0.5) * step;
        const bx = a.x + ux * t;
        const bz = a.z + uz * t;
        const by = (a.y || 0) + ((b.y || 0) - (a.y || 0)) * (t / spanLen);
        const sponsorSpan = 4;
        const groupSize = 30;
        const gapSize = 8;
        const cycleStep = groupSize + gapSize;
        const posInCycle = globalK % (cycleStep * this._sponsors.length);
        const groupIdx = Math.floor(posInCycle / cycleStep);
        const posInGroup = posInCycle % cycleStep;
        const isInGroup = posInGroup < groupSize;
        let sponsorIdx = -1;
        let sponsorW = 0;
        let sponsorU0 = 0;
        let sponsorU1 = 1;
        if (isInGroup) {
          const spanOffset = posInGroup % sponsorSpan;
          const spanStart = posInGroup - spanOffset;
          const spanBlocks = Math.min(sponsorSpan, groupSize - spanStart);
          sponsorIdx = groupIdx;
          sponsorW = step;
          sponsorU0 = spanOffset / spanBlocks;
          sponsorU1 = (spanOffset + 1) / spanBlocks;
        }
        this.addBlock(bx, bz, by, angle, step, collections, sponsorIdx, sponsorW, 1, sponsorU0, sponsorU1);
        globalK++;
      }
    }

    const materials = this.getMaterials();
    for (const [key, geos] of Object.entries(collections)) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, materials[key]);
      mesh.castShadow = true;
      scene.add(mesh);
    }
  }

  static getCollectionKeys() {
    return ['tecproBody', 'tecproTop'];
  }
}
