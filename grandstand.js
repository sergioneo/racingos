import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Module-level material cache — shared across all mayan_pyramid grandstand instances
const _MAYAN_MAT_CACHE = new Map();
function _mayanMat(color, extra = {}) {
  const hex = typeof color === 'number' ? color : new THREE.Color(color).getHex();
  const key = JSON.stringify({ color: hex, ...extra });
  if (!_MAYAN_MAT_CACHE.has(key)) {
    _MAYAN_MAT_CACHE.set(key, new THREE.MeshLambertMaterial({ color: hex, ...extra }));
  }
  return _MAYAN_MAT_CACHE.get(key);
}

function _checkRenderBudget(group, style) {
  let meshCount = 0;
  group.traverse(obj => { if (obj.isMesh) meshCount++; });
  if (meshCount > 50) {
    console.warn(`[RenderBudget] ${style} grandstand has ${meshCount} meshes — must be merged, instanced, LODed, or explicitly justified`);
  }
}

export class Grandstand {
  static SIZES = {
    small:  { width: 60,  tiers: 8,  depth: 18 },
    medium: { width: 100, tiers: 12, depth: 24 },
    large:  { width: 140, tiers: 16, depth: 32 },
    main:   { width: 200, tiers: 20, depth: 40 },
  };

  static STYLES = {
    temporary_scaffold: 'temporary_scaffold',
    mayan_pyramid: 'mayan_pyramid',
    permanent_covered: 'permanent_covered',
    permanent_open: 'permanent_open',
    vip_hospitality: 'vip_hospitality',
  };

  static ROOF_TYPES = {
    full: 'full',
    partial: 'partial',
    canopy: 'canopy',
    none: 'none',
  };

  constructor({ 
    size = 'medium', 
    width, 
    tiers, 
    depth,
    style = 'mayan_pyramid',
    roofType = 'full',
    primaryColor = '#ffffff',
    secondaryColor = '#0066cc',
    structureColor = '#c0c0c0',
    roofColor = '#f0f0f0',
    hasVipBoxes = false,
    vipBoxCount = 8,
    vipBoxLevel = null,
    hasStairs = true,
    stairCount = 4,
    hasRailings = true,
    hasSponsorBoards = true,
    sponsorBoardCount = 6,
    occupancy = 0,
    crowdColors = null,
  } = {}) {
    const preset = Grandstand.SIZES[size] || Grandstand.SIZES.medium;
    this.width = width || preset.width;
    this.tiers = tiers || preset.tiers;
    this.depth = depth || preset.depth;
    this.style = style;
    this.roofType = roofType;
    this.primaryColor = primaryColor;
    this.secondaryColor = secondaryColor;
    this.structureColor = structureColor;
    this.roofColor = roofColor;
    this.hasVipBoxes = hasVipBoxes;
    this.vipBoxCount = vipBoxCount;
    this.vipBoxLevel = vipBoxLevel || Math.floor(this.tiers * 0.7);
    this.hasStairs = hasStairs;
    this.stairCount = stairCount;
    this.hasRailings = hasRailings;
    this.hasSponsorBoards = hasSponsorBoards;
    this.sponsorBoardCount = sponsorBoardCount;
    this.occupancy = occupancy;
    this.crowdColors = crowdColors;
  }

  createGroup() {
    const group = new THREE.Group();
    group.name = `GRANDSTAND_${this.style}`;
    group.userData.subsystem = 'grandstand';
    group.userData.perfCostWeight = Math.max(2, (this.width * this.depth * Math.max(1, this.tiers)) / 6000);

    if (this.style === 'mayan_pyramid') {
      this._createMayanPyramidStructure(group);
      _checkRenderBudget(group, 'mayan_pyramid');
      return group;
    }

    // Create materials
    const materials = this._createMaterials();

    // Foundation/base
    this._createFoundation(group, materials);

    // Main structure (style-specific)
    if (this.style === 'temporary_scaffold') {
      this._createScaffoldStructure(group, materials);
    } else {
      this._createConcreteStructure(group, materials);
    }

    // Seating tiers
    this._createTiers(group, materials);

    // VIP boxes (if enabled)
    if (this.hasVipBoxes) {
      this._createVipBoxes(group, materials);
    }

    // Roof (if not 'none')
    if (this.roofType !== 'none') {
      this._createRoof(group, materials);
    }

    // Stairs
    if (this.hasStairs) {
      this._createStairs(group, materials);
    }

    // Railings
    if (this.hasRailings) {
      this._createRailings(group, materials);
    }

    // Sponsor boards
    if (this.hasSponsorBoards) {
      this._createSponsorBoards(group, materials);
    }

    // Crowd (if occupancy > 0)
    if (this.occupancy > 0) {
      this._createCrowd(group, materials);
    }

    _checkRenderBudget(group, this.style);
    return group;
  }

  _createMaterials() {
    return {
      concrete: new THREE.MeshLambertMaterial({
        color: 0x444444,
      }),
      structure: new THREE.MeshLambertMaterial({
        color: this.structureColor,
      }),
      tier1: new THREE.MeshLambertMaterial({
        color: this.primaryColor,
      }),
      tier2: new THREE.MeshLambertMaterial({
        color: this.secondaryColor,
      }),
      roof: new THREE.MeshLambertMaterial({
        color: this.roofColor,
        side: THREE.DoubleSide,
      }),
      seat: new THREE.MeshLambertMaterial({
        color: this.primaryColor,
      }),
      railing: new THREE.MeshLambertMaterial({
        color: 0x888888,
      }),
      glass: new THREE.MeshLambertMaterial({
        color: 0x88aacc,
        transparent: true,
        opacity: 0.3,
      }),
      sponsorBoard: new THREE.MeshLambertMaterial({
        color: 0xffffff,
      }),
      shadowPanel: new THREE.MeshLambertMaterial({
        color: 0x6f7a7d,
        side: THREE.DoubleSide,
      }),
    };
  }

  _createMayanPyramidStructure(group) {
    const { width, tiers, depth } = this;
    const rowCount = Math.max(8, tiers) + 2;
    const rowDepth = depth / rowCount;
    const rowRise = Math.max(0.95, Math.min(1.4, depth / rowCount * 0.7));
    const totalHeight = 1.2 + rowCount * rowRise;
    const frontZ = depth / 2;
    const backZ = -depth / 2;

    // Shared materials from module-level cache
    const matConcrete  = _mayanMat(0x444444);
    const matPrimary   = _mayanMat(this.primaryColor);
    const matSecondary = _mayanMat(this.secondaryColor);
    const matShadow    = _mayanMat(0x6f7a7d, { side: THREE.DoubleSide });
    const matStructure = _mayanMat(this.structureColor);
    const matRailing   = _mayanMat(0x888888);
    const matBoard     = _mayanMat(0xffffff);

    // Geometry accumulator: materialUUID → { mat, geos[] }
    const geoMap = new Map();
    const addBox = (mat, w, h, d, px, py, pz, rx = 0) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      if (rx !== 0) {
        const m = new THREE.Matrix4().makeRotationX(rx);
        m.setPosition(px, py, pz);
        geo.applyMatrix4(m);
      } else {
        geo.applyMatrix4(new THREE.Matrix4().makeTranslation(px, py, pz));
      }
      if (!geoMap.has(mat.uuid)) geoMap.set(mat.uuid, { mat, geos: [] });
      geoMap.get(mat.uuid).geos.push(geo);
    };

    // Base slab
    addBox(matConcrete, width, 1.0, depth, 0, 0.5, 0);

    // Seating rows
    for (let row = 0; row < rowCount; row++) {
      const y = 1.2 + row * rowRise;
      const z = frontZ - (row + 0.5) * rowDepth;
      const rowWidth = width * 0.985;
      const matStripe = row % 2 === 0 ? matSecondary : matPrimary;

      addBox(matPrimary,  rowWidth,        0.16,           rowDepth * 0.92, 0, y, z);
      addBox(matStripe,   rowWidth * 0.96, 0.08,           rowDepth * 0.28, 0, y + 0.16, z - rowDepth * 0.16);
      addBox(matShadow,   rowWidth,        rowRise * 0.82, 0.14,            0, y - rowRise * 0.35, z + rowDepth * 0.46);

      for (const sideX of [-width / 2 - 0.08, width / 2 + 0.08]) {
        addBox(matShadow, 0.22, rowRise * 0.75, rowDepth * 0.88, sideX, y - rowRise * 0.28, z);
      }
    }

    // Rear posts
    const bayCount = Math.max(10, Math.floor(width / 11));
    const postHeight = totalHeight - 0.5;
    for (let i = 0; i <= bayCount; i++) {
      const x = -width / 2 + (i / bayCount) * width;
      addBox(matStructure, 0.18, postHeight, 0.18, x, postHeight / 2 + 0.5, backZ + 0.35);
    }

    // Rear beams
    const rearBeamCount = Math.max(4, Math.floor(rowCount / 3));
    for (let i = 0; i <= rearBeamCount; i++) {
      const y = 0.8 + (i / rearBeamCount) * (totalHeight - 0.8);
      addBox(matStructure, width, 0.12, 0.16, 0, y, backZ + 0.42);
    }

    // Corner posts and angled side rails
    for (const sideX of [-width / 2 - 0.22, width / 2 + 0.22]) {
      addBox(matStructure, 0.18, 1.4,         0.18,  sideX, 0.7,              frontZ - 0.2);
      addBox(matStructure, 0.18, totalHeight, 0.18,  sideX, totalHeight / 2,  backZ + 0.35);
      addBox(matRailing,   0.16, 0.16,        depth, sideX, (totalHeight + 1.4) / 2, -0.1,
             Math.atan2(1.4 - totalHeight, -depth));
    }

    // Sponsor boards
    if (this.hasSponsorBoards) {
      const boardCount = this.sponsorBoardCount;
      const boardWidth = (width * 0.82) / boardCount;
      for (let i = 0; i < boardCount; i++) {
        const x = (i - (boardCount - 1) / 2) * boardWidth * 1.06;
        addBox(matBoard, boardWidth * 0.9, 0.85, 0.08, x, 1.35, frontZ + 0.12);
      }
    }

    // Merge geometries by material — one Mesh per material group
    for (const { mat, geos } of geoMap.values()) {
      const merged = mergeGeometries(geos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, mat);
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        group.add(mesh);
      }
      for (const g of geos) g.dispose();
    }
  }

  _createFoundation(group, materials) {
    const { width, depth } = this;
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(width, 2, depth),
      materials.concrete
    );
    base.position.y = 1;
    base.castShadow = false  // Performance: disabled for pit area FPS;
    base.receiveShadow = false  // Performance: static arch no shadows;
    group.add(base);
  }

  _createScaffoldStructure(group, materials) {
    const { width, tiers, depth } = this;
    const tierHeight = 2.8;
    
    // Temporary scaffold structure - visible metal framework like Miami bleachers
    const postSpacing = 5;  // Closer posts for more visible structure
    const postCount = Math.floor(width / postSpacing) + 1;
    
    for (let i = 0; i < postCount; i++) {
      const x = (i - (postCount - 1) / 2) * postSpacing;
      
      // Front vertical posts (visible from track side)
      const frontPost = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, tiers * tierHeight + 1),
        materials.structure
      );
      frontPost.position.set(x, tiers * tierHeight / 2 + 1.5, depth / 2 - 0.5);
      frontPost.castShadow = false;
      group.add(frontPost);
      
      // Back vertical posts
      const backPost = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, tiers * tierHeight + 1),
        materials.structure
      );
      backPost.position.set(x, tiers * tierHeight / 2 + 1.5, -depth / 2 + 0.5);
      backPost.castShadow = false;
      group.add(backPost);
      
      // Horizontal beams at each tier level (visible framework)
      for (let tier = 0; tier <= tiers; tier++) {
        const y = 1.5 + tier * tierHeight;
        
        // Front beam
        const frontBeam = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 0.08, depth - 1),
          materials.structure
        );
        frontBeam.position.set(x, y, 0);
        frontBeam.castShadow = false;
        group.add(frontBeam);
      }
      
      // Vertical ladder/steps on side (visible access)
      if (i === 0 || i === postCount - 1 || i % 3 === 0) {
        for (let tier = 0; tier < tiers; tier++) {
          const y = 1.5 + tier * tierHeight + tierHeight / 2;
          const ladder = new THREE.Mesh(
            new THREE.BoxGeometry(0.05, tierHeight * 0.8, 0.05),
            materials.structure
          );
          ladder.position.set(x, y, depth / 2 - 1);
          ladder.castShadow = false;
          group.add(ladder);
        }
      }
    }
    
    // Diagonal cross-bracing (characteristic of temporary scaffolding)
    for (let i = 0; i < postCount - 1; i++) {
      const x1 = (i - (postCount - 1) / 2) * postSpacing;
      const x2 = (i + 1 - (postCount - 1) / 2) * postSpacing;
      const midX = (x1 + x2) / 2;
      
      // Cross braces every 2 tiers
      for (let tier = 0; tier < tiers - 1; tier += 2) {
        const y1 = 1.5 + tier * tierHeight;
        const y2 = 1.5 + (tier + 2) * tierHeight;
        const braceLength = Math.hypot(postSpacing, y2 - y1);
        
        // Front-left to back-right diagonal
        const brace1 = new THREE.Mesh(
          new THREE.CylinderGeometry(0.025, 0.025, braceLength),
          materials.structure
        );
        brace1.position.set(midX, (y1 + y2) / 2, 0);
        brace1.rotation.z = Math.atan2(y2 - y1, postSpacing);
        brace1.rotation.x = Math.PI / 2;
        brace1.castShadow = false;
        group.add(brace1);
        
        // Front-right to back-left diagonal
        const brace2 = new THREE.Mesh(
          new THREE.CylinderGeometry(0.025, 0.025, braceLength),
          materials.structure
        );
        brace2.position.set(midX, (y1 + y2) / 2, 0);
        brace2.rotation.z = -Math.atan2(y2 - y1, postSpacing);
        brace2.rotation.x = Math.PI / 2;
        brace2.castShadow = false;
        group.add(brace2);
      }
    }
    
    // Base framework (visible platform structure)
    const baseFrame = new THREE.Mesh(
      new THREE.BoxGeometry(width, 0.15, depth),
      materials.structure
    );
    baseFrame.position.set(0, 0.8, 0);
    baseFrame.castShadow = false;
    group.add(baseFrame);
  }

  _createConcreteStructure(group, materials) {
    // For permanent grandstands - concrete pillars and beams
    const { width, tiers, depth } = this;
    const pillarCount = Math.max(3, Math.round(width / 25));
    const totalHeight = 2 + tiers * 3;
    
    for (let i = 0; i < pillarCount; i++) {
      const x = (i - (pillarCount - 1) / 2) * (width / (pillarCount - 1)) * 0.9;
      
      const pillar = new THREE.Mesh(
        new THREE.BoxGeometry(1.2, totalHeight, 1.2),
        materials.concrete
      );
      pillar.position.set(x, totalHeight / 2, 0);
      pillar.castShadow = false  // Performance: disabled for pit area FPS;
      pillar.receiveShadow = false  // Performance: static arch no shadows;
      group.add(pillar);
    }
  }

  _createTiers(group, materials) {
    const { width, tiers, depth } = this;
    // Temporary scaffolds use smaller tier height (bleacher style)
    // Permanent grandstands use larger tier height
    const tierHeight = this.style === 'temporary_scaffold' ? 1.8 : 2.8;
    const tierDepth = Math.min(2.2, (depth - 4) / tiers);
    
    for (let i = 0; i < tiers; i++) {
      const y = 1.8 + i * tierHeight;
      const z = -i * tierDepth * 0.85;
      const currentDepth = depth - i * tierDepth;
      
      // Tier platform - thinner for temporary scaffolds
      const platformThickness = this.style === 'temporary_scaffold' ? 0.12 : 0.25;
      const tierMat = i % 2 === 0 ? materials.tier1 : materials.tier2;
      const tier = new THREE.Mesh(
        new THREE.BoxGeometry(width * 0.98, platformThickness, currentDepth),
        tierMat
      );
      tier.position.set(0, y, z);
      tier.castShadow = false  // Performance: disabled for pit area FPS;
      tier.receiveShadow = false  // Performance: static arch no shadows;
      group.add(tier);
      
      // Seat rows - bleacher style for temporary scaffolds
      if (this.style === 'temporary_scaffold') {
        // Simple bleacher benches
        const bench = new THREE.Mesh(
          new THREE.BoxGeometry(width * 0.96, 0.08, tierDepth * 0.3),
          materials.seat
        );
        bench.position.set(0, y + 0.15, z - tierDepth * 0.15);
        bench.castShadow = false  // Performance: disabled for pit area FPS;
        bench.receiveShadow = false  // Performance: static arch no shadows;
        group.add(bench);
      } else {
        // Permanent style with seat blocks
        const seatRows = 3;
        for (let row = 0; row < seatRows; row++) {
          const seatBlock = new THREE.Mesh(
            new THREE.BoxGeometry(width * 0.95, 0.4, tierDepth * 0.25),
            materials.seat
          );
          seatBlock.position.set(
            0,
            y + 0.3 + row * 0.15,
            z - (row - 1) * tierDepth * 0.2
          );
          seatBlock.castShadow = false  // Performance: disabled for pit area FPS;
          seatBlock.receiveShadow = false  // Performance: static arch no shadows;
          group.add(seatBlock);
        }
      }
    }
  }

  _createRoof(group, materials) {
    const { width, tiers, depth } = this;
    const tierHeight = 2.8;
    const roofHeight = 2.5 + tiers * tierHeight + 2;
    
    if (this.roofType === 'canopy') {
      // Lightweight fabric canopy (Miami style)
      this._createCanopy(group, materials, roofHeight);
      return;
    }
    
    const roofDepth = this.roofType === 'partial' ? depth * 0.6 : depth + 4;
    const roofZ = this.roofType === 'partial' ? -tiers * 1.5 : -tiers * 1.2;
    
    // Main roof panel
    const roof = new THREE.Mesh(
      new THREE.PlaneGeometry(width + 6, roofDepth),
      materials.roof
    );
    roof.position.set(0, roofHeight, roofZ);
    roof.rotation.x = -Math.PI / 2 + 0.1; // Slight slope for drainage
    roof.castShadow = false  // Performance: disabled for pit area FPS;
    roof.receiveShadow = false  // Performance: static arch no shadows;
    group.add(roof);
    
    // Support structure
    const supportCount = Math.max(3, Math.round(width / 30));
    for (let i = 0; i < supportCount; i++) {
      const x = (i - (supportCount - 1) / 2) * (width / supportCount) * 0.85;
      
      // Front support column
      const column = new THREE.Mesh(
        new THREE.CylinderGeometry(0.15, 0.15, roofHeight - 2),
        materials.structure
      );
      column.position.set(x, (roofHeight - 2) / 2 + 2, depth / 2 - 1.5);
      column.castShadow = false  // Performance: disabled for pit area FPS;
      group.add(column);
      
      // Roof truss
      const truss = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.12, roofDepth * 0.7),
        materials.structure
      );
      truss.position.set(x, roofHeight - 0.5, roofZ);
      truss.rotation.x = -Math.PI / 2 + 0.1;
      truss.castShadow = false  // Performance: disabled for pit area FPS;
      group.add(truss);
    }
  }

  _createCanopy(group, materials, roofHeight) {
    const { width, depth } = this;
    
    // Tension fabric canopy with curved profile
    const canopyDepth = depth * 0.7;
    const segments = 20;
    const canopyGeo = new THREE.PlaneGeometry(width + 4, canopyDepth, segments, 8);
    
    // Create wave pattern for fabric tension
    const posAttr = canopyGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      // Add subtle sag in middle
      const sag = Math.sin((x / (width + 4)) * Math.PI) * 0.8;
      posAttr.setZ(i, -Math.abs(sag));
    }
    posAttr.needsUpdate = true;
    canopyGeo.computeVertexNormals();
    
    const canopy = new THREE.Mesh(canopyGeo, materials.roof);
    canopy.position.set(0, roofHeight, -depth * 0.15);
    canopy.rotation.x = -Math.PI / 2;
    canopy.castShadow = false  // Performance: disabled for pit area FPS;
    group.add(canopy);
    
    // Cable supports
    const cableCount = 6;
    for (let i = 0; i < cableCount; i++) {
      const x = (i - (cableCount - 1) / 2) * (width / cableCount) * 0.9;
      
      // Mast
      const mast = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.1, 4),
        materials.structure
      );
      mast.position.set(x, roofHeight + 2, depth / 2 - 2);
      mast.castShadow = false  // Performance: disabled for pit area FPS;
      group.add(mast);
    }
  }

  _createVipBoxes(group, materials) {
    const { width, tiers } = this;
    const boxLevel = Math.min(this.vipBoxLevel, tiers - 2);
    const boxCount = this.vipBoxCount;
    const boxWidth = (width * 0.9) / boxCount;
    const tierHeight = 2.8;
    const y = 2.5 + boxLevel * tierHeight + 1.5;
    const z = -boxLevel * 1.8;
    
    for (let i = 0; i < boxCount; i++) {
      const x = (i - (boxCount - 1) / 2) * boxWidth;
      
      // Box structure
      const box = new THREE.Group();
      
      // Floor and ceiling
      const floor = new THREE.Mesh(
        new THREE.BoxGeometry(boxWidth * 0.92, 0.15, 5),
        materials.concrete
      );
      floor.position.y = -1.4;
      floor.receiveShadow = false  // Performance: static arch no shadows;
      box.add(floor);
      
      const ceiling = new THREE.Mesh(
        new THREE.BoxGeometry(boxWidth * 0.92, 0.15, 5),
        materials.concrete
      );
      ceiling.position.y = 1.4;
      ceiling.castShadow = false  // Performance: disabled for pit area FPS;
      box.add(ceiling);
      
      // Back wall
      const backWall = new THREE.Mesh(
        new THREE.BoxGeometry(boxWidth * 0.92, 2.8, 0.15),
        materials.concrete
      );
      backWall.position.z = -2.4;
      backWall.castShadow = false  // Performance: disabled for pit area FPS;
      box.add(backWall);
      
      // Glass front
      const glass = new THREE.Mesh(
        new THREE.BoxGeometry(boxWidth * 0.88, 2.5, 0.05),
        materials.glass
      );
      glass.position.z = 2.4;
      box.add(glass);
      
      // Side walls (partial)
      const sideWallGeo = new THREE.BoxGeometry(0.1, 2.8, 3);
      const leftWall = new THREE.Mesh(sideWallGeo, materials.concrete);
      leftWall.position.set(-boxWidth * 0.46, 0, -0.5);
      box.add(leftWall);
      
      const rightWall = new THREE.Mesh(sideWallGeo, materials.concrete);
      rightWall.position.set(boxWidth * 0.46, 0, -0.5);
      box.add(rightWall);
      
      // Balcony railing
      const railing = new THREE.Mesh(
        new THREE.BoxGeometry(boxWidth * 0.88, 0.08, 0.08),
        materials.railing
      );
      railing.position.set(0, -0.8, 2.3);
      box.add(railing);
      
      box.position.set(x, y, z);
      group.add(box);
    }
  }

  _createStairs(group, materials) {
    const { width, tiers, depth } = this;
    // Reduce stair count for performance
    const stairCount = Math.min(2, Math.floor(width / 40));  // Max 2 stairs, spaced further apart
    const tierHeight = 2.8;
    const tierDepth = Math.min(2.2, (depth - 4) / tiers);
    
    for (let s = 0; s < stairCount; s++) {
      const stairX = (s - (stairCount - 1) / 2) * (width / stairCount) * 0.75;
      const stairWidth = Math.min(3, width / stairCount * 0.6);
      
      // Simplified stair - single ramp instead of individual steps
      const stairHeight = tiers * tierHeight;
      const stairLength = tiers * tierDepth * 0.8;
      
      const ramp = new THREE.Mesh(
        new THREE.BoxGeometry(stairWidth, 0.2, stairLength),
        materials.concrete
      );
      ramp.position.set(stairX, 2.5 + stairHeight / 2, -stairLength / 2);
      ramp.rotation.x = Math.atan2(stairHeight, stairLength);
      ramp.castShadow = false;
      ramp.receiveShadow = false  // Performance: static arch no shadows;
      group.add(ramp);
      
      // Handrails - simplified
      const railHeight = tiers * tierHeight + 1;
      const railGeo = new THREE.CylinderGeometry(0.04, 0.04, railHeight);
      
      const leftRail = new THREE.Mesh(railGeo, materials.railing);
      leftRail.position.set(stairX - stairWidth / 2 - 0.1, railHeight / 2 + 2, -stairLength / 4);
      leftRail.castShadow = false;
      group.add(leftRail);
      
      const rightRail = new THREE.Mesh(railGeo, materials.railing);
      rightRail.position.set(stairX + stairWidth / 2 + 0.1, railHeight / 2 + 2, -stairLength / 4);
      rightRail.castShadow = false;
      group.add(rightRail);
    }
  }

  _createRailings(group, materials) {
    const { width, tiers, depth } = this;
    const tierHeight = 2.8;
    const tierDepth = Math.min(2.2, (depth - 4) / tiers);
    
    for (let tier = 0; tier < tiers; tier++) {
      const y = 2.5 + tier * tierHeight + 0.6;
      const z = -tier * tierDepth * 0.8 + tierDepth * 0.4;
      const currentWidth = width * 0.98 - tier * 0.5;
      
      // Front railing
      const rail = new THREE.Mesh(
        new THREE.CylinderGeometry(0.03, 0.03, currentWidth),
        materials.railing
      );
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, y, z);
      rail.castShadow = false  // Performance: disabled for pit area FPS;
      group.add(rail);
      
      // Vertical posts
      const postCount = Math.floor(currentWidth / 3) + 1;
      for (let p = 0; p < postCount; p++) {
        const px = (p - (postCount - 1) / 2) * (currentWidth / (postCount - 1));
        const post = new THREE.Mesh(
          new THREE.CylinderGeometry(0.025, 0.025, 0.8),
          materials.railing
        );
        post.position.set(px, y - 0.4, z);
        post.castShadow = false  // Performance: disabled for pit area FPS;
        group.add(post);
      }
    }
  }

  _createSponsorBoards(group, materials) {
    const { width, depth } = this;
    const boardCount = this.sponsorBoardCount;
    const boardWidth = (width * 0.85) / boardCount;
    
    for (let i = 0; i < boardCount; i++) {
      const x = (i - (boardCount - 1) / 2) * boardWidth * 1.05;
      
      const board = new THREE.Mesh(
        new THREE.PlaneGeometry(boardWidth * 0.9, 1.2),
        materials.sponsorBoard
      );
      board.position.set(x, 2.8, depth / 2 - 0.15);
      board.rotation.y = Math.PI;
      board.castShadow = false  // Performance: disabled for pit area FPS;
      group.add(board);
      
      // Board frame
      const frame = new THREE.Mesh(
        new THREE.BoxGeometry(boardWidth * 0.92, 1.25, 0.05),
        materials.structure
      );
      frame.position.set(x, 2.8, depth / 2 - 0.12);
      frame.rotation.y = Math.PI;
      frame.castShadow = false  // Performance: disabled for pit area FPS;
      group.add(frame);
    }
  }

  _createCrowd(group, materials) {
    // Disabled for performance - creates too many meshes
    // Can be re-enabled with occupancy > 0 and simplified implementation
    return;
    
    const { width, tiers, depth } = this;
    const tierHeight = 2.8;
    const tierDepth = Math.min(2.2, (depth - 4) / tiers);
    const colors = this.crowdColors || [this.primaryColor, this.secondaryColor, '#ff0000', '#ffffff'];
    
    // Pre-create materials to reuse
    const crowdMats = colors.map(c => new THREE.MeshLambertMaterial({ color: c }));
    
    for (let tier = 0; tier < tiers; tier++) {
      // Skip VIP box level
      if (this.hasVipBoxes && tier === this.vipBoxLevel) continue;
      
      const y = 2.5 + tier * tierHeight + 0.5;
      const z = -tier * tierDepth * 0.8;
      const currentWidth = width * 0.95 - tier * 0.4;
      const currentDepth = depth - tier * tierDepth - 2;
      
      // Create crowd as blocks of color - REDUCED DENSITY
      const blocksAcross = Math.floor(currentWidth / 20);  // Was /8, now /20
      const blocksDeep = 1;  // Was 2, now 1
      
      for (let bx = 0; bx < blocksAcross; bx++) {
        for (let bz = 0; bz < blocksDeep; bz++) {
          if (Math.random() > this.occupancy) continue;
          
          const blockWidth = (currentWidth / blocksAcross) * 0.8;
          const blockDepth = (currentDepth / blocksDeep) * 0.6;
          
          const crowdMat = crowdMats[Math.floor(Math.random() * crowdMats.length)];
          
          const crowdBlock = new THREE.Mesh(
            new THREE.BoxGeometry(blockWidth, 0.6, blockDepth),
            crowdMat
          );
          
          crowdBlock.position.set(
            (bx - blocksAcross / 2 + 0.5) * (currentWidth / blocksAcross),
            y,
            z + (bz - blocksDeep / 2 + 0.5) * (currentDepth / blocksDeep) * 0.5
          );
          crowdBlock.castShadow = false;  // Disable shadows for performance
          crowdBlock.receiveShadow = false;
          group.add(crowdBlock);
        }
      }
    }
  }
}

export class PitBuilding {
  constructor({ 
    length = 100, 
    height = 8, 
    garageCount = 10,
    floors = 2,
    style = 'modern'
  } = {}) {
    this.length = length;
    this.height = height;
    this.garageCount = garageCount;
    this.floors = Math.max(1, Math.min(3, floors));
    this.style = style;
    this.depth = 12; // Building depth
  }

  createGroup() {
    const group = new THREE.Group();
    const { length, garageCount, floors, depth } = this;
    
    // Calculate floor heights
    const groundFloorHeight = 5.0;
    const upperFloorHeight = 3.5;
    const totalHeight = groundFloorHeight + (floors - 1) * upperFloorHeight;
    this.height = totalHeight;

    // Create materials
    const materials = this._createMaterials();

    // Foundation/base
    this._createFoundation(group, length, depth, materials);

    // Ground floor with garages
    this._createGroundFloor(group, length, depth, groundFloorHeight, garageCount, materials);

    // Upper floors
    if (floors > 1) {
      for (let floor = 1; floor < floors; floor++) {
        const y = groundFloorHeight + (floor - 1) * upperFloorHeight;
        this._createUpperFloor(group, length, depth, upperFloorHeight, y, floor, materials);
      }
    }

    // Roof and parapet
    this._createRoof(group, length, depth, totalHeight, materials);

    return group;
  }

  _createMaterials() {
    // Concrete facade material
    const concreteMat = new THREE.MeshLambertMaterial({
      color: 0x3a3a3a,
    });

    // Lighter concrete for upper floors
    const concreteLightMat = new THREE.MeshLambertMaterial({
      color: 0x4a4a4a,
    });

    // Metal garage door material
    const doorMat = new THREE.MeshLambertMaterial({
      color: 0xcc0000,
    });

    // Dark door material (alternating)
    const doorDarkMat = new THREE.MeshLambertMaterial({
      color: 0x1a1a1a,
    });

    // Metal frame material
    const frameMat = new THREE.MeshLambertMaterial({
      color: 0x2a2a2a,
    });

    // Glass window material (opaque for performance)
    const glassMat = new THREE.MeshLambertMaterial({
      color: 0x556677,
      transparent: false,
      opacity: 1.0,
    });

    // Roof material
    const roofMat = new THREE.MeshLambertMaterial({
      color: 0x2a2a2a,
    });

    return {
      concrete: concreteMat,
      concreteLight: concreteLightMat,
      door: doorMat,
      doorDark: doorDarkMat,
      frame: frameMat,
      glass: glassMat,
      roof: roofMat,
    };
  }

  _createFoundation(group, length, depth, materials) {
    const foundationHeight = 0.5;
    const foundation = new THREE.Mesh(
      new THREE.BoxGeometry(length + 0.4, foundationHeight, depth + 0.4),
      materials.concrete
    );
    foundation.position.y = foundationHeight / 2;
    foundation.position.z = 0;
    foundation.castShadow = false;  // Performance: disable shadows for pit buildings
    foundation.receiveShadow = false  // Performance: static arch no shadows;
    group.add(foundation);
  }

  _createGroundFloor(group, length, depth, height, garageCount, materials) {
    const foundationHeight = 0.5;
    const y = foundationHeight + height / 2;

    // Main building structure (behind garages)
    const buildingDepth = depth - 2; // Leave space for recessed garages
    const mainBuilding = new THREE.Mesh(
      new THREE.BoxGeometry(length, height, buildingDepth),
      materials.concrete
    );
    mainBuilding.position.set(0, y, -1); // Shift back
    mainBuilding.castShadow = false;  // Performance: disable shadows
    mainBuilding.receiveShadow = false  // Performance: static arch no shadows;
    group.add(mainBuilding);

    // Side walls (to enclose the recessed area)
    const sideWallThickness = 0.3;
    const sideWallDepth = 2;
    
    const leftWall = new THREE.Mesh(
      new THREE.BoxGeometry(sideWallThickness, height, sideWallDepth),
      materials.concrete
    );
    leftWall.position.set(-length / 2 + sideWallThickness / 2, y, depth / 2 - sideWallDepth / 2);
    leftWall.castShadow = false;  // Performance: disable shadows
    leftWall.receiveShadow = false  // Performance: static arch no shadows;
    group.add(leftWall);

    const rightWall = new THREE.Mesh(
      new THREE.BoxGeometry(sideWallThickness, height, sideWallDepth),
      materials.concrete
    );
    rightWall.position.set(length / 2 - sideWallThickness / 2, y, depth / 2 - sideWallDepth / 2);
    rightWall.castShadow = false;  // Performance: disable shadows
    rightWall.receiveShadow = false  // Performance: static arch no shadows;
    group.add(rightWall);

    // Create garage bays
    const doorSpacing = length / (garageCount + 1);
    const doorWidth = doorSpacing * 0.75;
    const doorHeight = height * 0.75;
    const bayDepth = 1.8; // Recess depth

    for (let i = 0; i < garageCount; i++) {
      const x = (i - (garageCount - 1) / 2) * doorSpacing;
      const isRed = i % 2 === 0;

      // Garage bay enclosure (top, back, sides)
      this._createGarageBay(group, x, doorWidth, doorHeight, bayDepth, height, foundationHeight, materials);

      // Garage door (recessed) - simplified, no frame or details for performance
      const doorMat = isRed ? materials.door : materials.doorDark;
      const door = new THREE.Mesh(
        new THREE.BoxGeometry(doorWidth, doorHeight, 0.08),
        doorMat
      );
      door.position.set(x, foundationHeight + doorHeight / 2, depth / 2 - bayDepth + 0.04);
      door.castShadow = false  // Performance: disabled for pit area FPS;
      door.receiveShadow = false  // Performance: static arch no shadows;
      group.add(door);

      // PERFORMANCE OPTIMIZATION: Removed door frames, panels, and signs
      // to reduce object count (saved ~5 objects per garage = 100 objects for 20 garages)
    }

    // Canopy over garages
    this._createCanopy(group, length, depth, foundationHeight + height, materials);
  }

  _createGarageBay(group, x, doorWidth, doorHeight, bayDepth, floorHeight, foundationHeight, materials) {
    const wallThickness = 0.15;
    
    // Back wall of bay
    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(doorWidth + wallThickness * 2, doorHeight, wallThickness),
      materials.concrete
    );
    backWall.position.set(x, foundationHeight + doorHeight / 2, 6 - bayDepth - wallThickness / 2);
    backWall.receiveShadow = false  // Performance: static arch no shadows;
    group.add(backWall);

    // Side walls of bay
    const sideWall = new THREE.Mesh(
      new THREE.BoxGeometry(wallThickness, doorHeight, bayDepth),
      materials.concrete
    );
    
    const leftSideWall = sideWall.clone();
    leftSideWall.position.set(x - doorWidth / 2 - wallThickness / 2, foundationHeight + doorHeight / 2, 6 - bayDepth / 2);
    leftSideWall.receiveShadow = false  // Performance: static arch no shadows;
    group.add(leftSideWall);

    const rightSideWall = sideWall.clone();
    rightSideWall.position.set(x + doorWidth / 2 + wallThickness / 2, foundationHeight + doorHeight / 2, 6 - bayDepth / 2);
    rightSideWall.receiveShadow = false  // Performance: static arch no shadows;
    group.add(rightSideWall);

    // Top of bay
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(doorWidth + wallThickness * 2, wallThickness, bayDepth),
      materials.concrete
    );
    top.position.set(x, foundationHeight + doorHeight + wallThickness / 2, 6 - bayDepth / 2);
    top.receiveShadow = false  // Performance: static arch no shadows;
    group.add(top);
  }

  _createCanopy(group, length, depth, y, materials) {
    const canopyDepth = 2.5;
    const canopyThickness = 0.15;
    
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(length * 0.98, canopyThickness, canopyDepth),
      materials.concreteLight
    );
    canopy.position.set(0, y + 0.2, depth / 2 - canopyDepth / 2 + 0.5);
    canopy.castShadow = false  // Performance: disabled for pit area FPS;
    canopy.receiveShadow = false  // Performance: static arch no shadows;
    group.add(canopy);

    // Support beams
    const beamCount = Math.max(3, Math.floor(length / 20));
    for (let i = 0; i < beamCount; i++) {
      const bx = (i - (beamCount - 1) / 2) * (length * 0.9 / (beamCount - 1));
      const beam = new THREE.Mesh(
        new THREE.BoxGeometry(0.15, 0.3, canopyDepth * 0.8),
        materials.frame
      );
      beam.position.set(bx, y + 0.1, depth / 2 - canopyDepth / 2 + 0.5);
      beam.castShadow = false  // Performance: disabled for pit area FPS;
      group.add(beam);
    }
  }

  _createUpperFloor(group, length, depth, floorHeight, y, floorNum, materials) {
    const foundationHeight = 0.5;
    const baseY = foundationHeight + y + floorHeight / 2;

    // Floor slab
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(length, 0.2, depth),
      materials.concrete
    );
    slab.position.set(0, foundationHeight + y, 0);
    slab.receiveShadow = false  // Performance: static arch no shadows;
    group.add(slab);

    // Front wall with windows
    const wallHeight = floorHeight - 0.2;
    const windowHeight = wallHeight * 0.65;
    const windowY = baseY + (wallHeight - windowHeight) / 2 - 0.1;

    // Create window band (reduced for performance)
    const windowSpacing = length / 10;  // Reduced from 20 to 10 windows
    const windowWidth = windowSpacing * 0.7;
    
    for (let i = 0; i < 10; i++) {
      const wx = (i - 4.5) * windowSpacing;
      
      // Window (no frame for performance)
      const window = new THREE.Mesh(
        new THREE.BoxGeometry(windowWidth, windowHeight, 0.05),
        materials.glass
      );
      window.position.set(wx, windowY, depth / 2 - 0.025);
      group.add(window);
    }

    // Solid wall sections above and below windows
    const lowerWall = new THREE.Mesh(
      new THREE.BoxGeometry(length, windowY - (foundationHeight + y) - windowHeight / 2, 0.2),
      materials.concreteLight
    );
    lowerWall.position.set(0, (foundationHeight + y + windowY - windowHeight / 2) / 2, depth / 2 - 0.1);
    lowerWall.castShadow = false  // Performance: disabled for pit area FPS;
    lowerWall.receiveShadow = false  // Performance: static arch no shadows;
    group.add(lowerWall);

    const upperWall = new THREE.Mesh(
      new THREE.BoxGeometry(length, (foundationHeight + y + floorHeight) - (windowY + windowHeight / 2), 0.2),
      materials.concreteLight
    );
    upperWall.position.set(0, (windowY + windowHeight / 2 + foundationHeight + y + floorHeight) / 2, depth / 2 - 0.1);
    upperWall.castShadow = false  // Performance: disabled for pit area FPS;
    upperWall.receiveShadow = false  // Performance: static arch no shadows;
    group.add(upperWall);

    // Side walls
    const sideWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, wallHeight, depth),
      materials.concreteLight
    );
    sideWall.position.set(-length / 2 + 0.1, baseY, 0);
    sideWall.castShadow = false  // Performance: disabled for pit area FPS;
    sideWall.receiveShadow = false  // Performance: static arch no shadows;
    group.add(sideWall.clone());
    sideWall.position.set(length / 2 - 0.1, baseY, 0);
    group.add(sideWall);

    // Back wall
    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(length, wallHeight, 0.2),
      materials.concreteLight
    );
    backWall.position.set(0, baseY, -depth / 2 + 0.1);
    backWall.castShadow = false  // Performance: disabled for pit area FPS;
    backWall.receiveShadow = false  // Performance: static arch no shadows;
    group.add(backWall);
  }

  _createRoof(group, length, depth, totalHeight, materials) {
    const foundationHeight = 0.5;
    const roofY = foundationHeight + totalHeight;

    // Roof slab
    const roof = new THREE.Mesh(
      new THREE.BoxGeometry(length + 0.2, 0.3, depth + 0.2),
      materials.roof
    );
    roof.position.set(0, roofY + 0.15, 0);
    roof.castShadow = false  // Performance: disabled for pit area FPS;
    roof.receiveShadow = false  // Performance: static arch no shadows;
    group.add(roof);

    // Parapet wall
    const parapetHeight = 0.8;
    const parapetThickness = 0.2;
    
    // Front parapet
    const frontParapet = new THREE.Mesh(
      new THREE.BoxGeometry(length, parapetHeight, parapetThickness),
      materials.concrete
    );
    frontParapet.position.set(0, roofY + 0.3 + parapetHeight / 2, depth / 2 - parapetThickness / 2);
    frontParapet.castShadow = false  // Performance: disabled for pit area FPS;
    group.add(frontParapet);

    // Back parapet
    const backParapet = frontParapet.clone();
    backParapet.position.set(0, roofY + 0.3 + parapetHeight / 2, -depth / 2 + parapetThickness / 2);
    group.add(backParapet);

    // Side parapets
    const sideParapet = new THREE.Mesh(
      new THREE.BoxGeometry(parapetThickness, parapetHeight, depth),
      materials.concrete
    );
    sideParapet.position.set(-length / 2 + parapetThickness / 2, roofY + 0.3 + parapetHeight / 2, 0);
    sideParapet.castShadow = false  // Performance: disabled for pit area FPS;
    group.add(sideParapet.clone());
    sideParapet.position.set(length / 2 - parapetThickness / 2, roofY + 0.3 + parapetHeight / 2, 0);
    group.add(sideParapet);

    // Roof equipment (AC units, etc.)
    this._createRoofEquipment(group, length, depth, roofY + 0.3, materials);
  }

  _createRoofEquipment(group, length, depth, roofY, materials) {
    const equipmentCount = Math.floor(length / 30);
    
    for (let i = 0; i < equipmentCount; i++) {
      const x = (i - (equipmentCount - 1) / 2) * (length / equipmentCount) * 0.8;
      const z = (Math.random() - 0.5) * depth * 0.6;
      
      // AC unit
      const acUnit = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 1.0, 1.0),
        materials.frame
      );
      acUnit.position.set(x, roofY + 0.5, z);
      acUnit.castShadow = false  // Performance: disabled for pit area FPS;
      group.add(acUnit);

      // Vent
      if (Math.random() > 0.5) {
        const vent = new THREE.Mesh(
          new THREE.CylinderGeometry(0.3, 0.3, 0.8, 8),
          materials.frame
        );
        vent.position.set(x + 2, roofY + 0.4, z);
        vent.castShadow = false  // Performance: disabled for pit area FPS;
        group.add(vent);
      }
    }
  }
}
