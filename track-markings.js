// Track Markings System
// Procedurally generates track markings: center lines, grid, pit entry/exit, safety car lines

import * as THREE from 'three';
import { SURFACE_LAYERS } from './layers.js';
import { SafeBarrier } from './tecpro-barrier.js';
import { densifyOpenPolyline, smoothOpenPolyline } from './track/polyline-utils.js';

export class TrackMarkings {
  constructor(trackGroup, points, normals, curvature, speeds, corners, runoffPlan = null) {
    this.trackGroup = trackGroup;
    this.points = points;
    this.normals = normals;
    this.curvature = curvature;
    this.speeds = speeds;
    this.corners = corners;
    this.trackWidth = 14;
    this.runoffPlan = runoffPlan;
  }

  createPaintMaterial(options = {}) {
    const shared = {
      side: options.side || THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
      depthWrite: false,
    };

    // Canvas-textured markings (numbers, SC text, speed limit icons)
    if (options.map) {
      return new THREE.MeshStandardMaterial({
        map: options.map,
        roughness: 0.85,
        metalness: 0.0,
        transparent: true,
        opacity: options.opacity !== undefined ? options.opacity : 1.0,
        ...shared,
      });
    }

    // White/light markings with procedural aging
    if (options.markingType) {
      const cfg = this._wearConfig(options.markingType);
      const alphaMap = this._createWearAlphaMap(cfg);
      return new THREE.MeshStandardMaterial({
        color: options.color !== undefined ? options.color : 0xC2BDB0,
        roughness: 0.88,
        metalness: 0.0,
        transparent: true,
        opacity: options.opacity !== undefined ? options.opacity : cfg.opacity,
        alphaMap,
        ...shared,
      });
    }

    // Colored markings (yellow, black) — no aging treatment
    return new THREE.MeshStandardMaterial({
      color: options.color !== undefined ? options.color : 0xC2BDB0,
      roughness: 0.85,
      metalness: 0.0,
      transparent: options.transparent !== undefined ? options.transparent : false,
      opacity: options.opacity !== undefined ? options.opacity : 1.0,
      ...shared,
    });
  }

  _wearConfig(type) {
    const table = {
      'start-finish': { bands: 22, bandIntensity: 0.65, edgeFade: 0.50, patches: true,  opacity: 0.60 },
      'start-line':   { bands: 6,  bandIntensity: 0.35, edgeFade: 0.20, patches: false, opacity: 0.88 },
      'grid-box':     { bands: 10, bandIntensity: 0.50, edgeFade: 0.38, patches: false, opacity: 0.68 },
      'grid-row':     { bands: 8,  bandIntensity: 0.45, edgeFade: 0.32, patches: false, opacity: 0.58 },
      'center-line':  { bands: 6,  bandIntensity: 0.38, edgeFade: 0.28, patches: false, opacity: 0.72 },
      'edge-line':    { bands: 4,  bandIntensity: 0.28, edgeFade: 0.22, patches: false, opacity: 0.80 },
      'pit-line':     { bands: 18, bandIntensity: 0.60, edgeFade: 0.45, patches: true,  opacity: 0.52 },
    };
    return table[type] || table['edge-line'];
  }

  _createWearAlphaMap({ bands, bandIntensity, edgeFade, patches }, seed = 0) {
    const canvas = document.createElement('canvas');
    const W = 256, H = 512;
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    const rng = this._seededRng(seed || (bands * 17 + Math.round(bandIntensity * 100)));

    // Paint edge degradation — feather left and right edges
    if (edgeFade > 0) {
      const fadeW = Math.max(10, Math.round(W * edgeFade * 0.2));
      for (const [x0, x1] of [[0, fadeW], [W - fadeW, W]]) {
        const lg = ctx.createLinearGradient(x0, 0, x1, 0);
        const dir = x0 === 0 ? 1 : -1;
        lg.addColorStop(dir > 0 ? 0 : 1, `rgba(0,0,0,${edgeFade.toFixed(2)})`);
        lg.addColorStop(dir > 0 ? 1 : 0, 'rgba(0,0,0,0)');
        ctx.fillStyle = lg;
        ctx.fillRect(x0, 0, fadeW, H);
      }
    }

    // Perpendicular tire crossing bands
    for (let b = 0; b < bands; b++) {
      const yc = rng() * H;
      const bh = 3 + rng() * 10;
      const alpha = bandIntensity * (0.4 + rng() * 0.6);
      ctx.fillStyle = `rgba(0,0,0,${alpha.toFixed(2)})`;
      ctx.fillRect(0, yc - bh / 2, W, bh);
    }

    // Paint worn-through patches (elliptical, center-biased)
    if (patches) {
      for (let p = 0; p < 6; p++) {
        const px = rng() * W * 0.5 + W * 0.25;
        const py = rng() * H;
        const rx = 12 + rng() * 28;
        const ry = 4 + rng() * 9;
        const angle = rng() * Math.PI * 0.25;
        const alpha = 0.22 + rng() * 0.30;
        ctx.fillStyle = `rgba(0,0,0,${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.ellipse(px, py, rx, ry, angle, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    return new THREE.CanvasTexture(canvas);
  }

  _seededRng(seed) {
    let s = seed >>> 0;
    return () => {
      s = Math.imul(s ^ (s >>> 16), 0x45d9f3b);
      s = Math.imul(s ^ (s >>> 16), 0x45d9f3b);
      s ^= s >>> 16;
      return (s >>> 0) / 0xffffffff;
    };
  }

  preparePaintMesh(mesh, renderOrder = 6) {
    mesh.renderOrder = renderOrder;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    return mesh;
  }

  generateAllMarkings(options = {}) {
    // Generate all procedural markings
    // Note: Center lines NOT added - racing circuits do not have center lines on straights
    // per Grade 1 regulations (unlike public roads)
    const startPoint = options.startPoint;
    const finishPoint = options.finishPoint || startPoint;
    const gridPoint = options.gridPoint || startPoint;
    const startAngle = options.startAngle;
    const finishAngle = options.finishAngle ?? startAngle;
    const gridAngle = options.gridAngle ?? startAngle;

    this.addStartFinishLine(finishPoint, finishAngle);
    this.addStartLine(startPoint, startAngle, finishPoint); // no-op if start ≈ finish

    this.addGridMarkings(gridPoint, gridAngle);
    this.addGridNumbers(gridPoint, gridAngle);

    // Pit markings added separately when pit lane data is available
  }

  // Track surface elevation at a world (x, z): nearest centerline point's y.
  // Start/grid markings were placed at absolute y ≈ SURFACE_LAYERS.* (flat-track
  // assumption); on tracks with real elevation (Silverstone start straight ≈ 3.4 m)
  // that buried them under the surface — invisible up close, but bleeding through
  // at distance where depth precision collapses and polygonOffset wins.
  _surfaceYAt(x, z) {
    let best = 0, bestD = Infinity;
    for (const p of this.points) {
      const dx = p.x - x, dz = -p.z - z; // points are track-space: world z = -p.z
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = p.y || 0; }
    }
    return best;
  }

  addStartLine(startPoint, startAngle, finishPoint) {
    if (!startPoint || !finishPoint || startAngle == null) return;
    if (Math.hypot(startPoint.x - finishPoint.x, startPoint.z - finishPoint.z) < 1) return;

    const line = new THREE.Mesh(
      new THREE.PlaneGeometry(this.trackWidth + 1.0, 0.35),
      this.createPaintMaterial({ markingType: 'start-line' })
    );
    line.name = 'StartLine';
    line.position.set(startPoint.x, this._surfaceYAt(startPoint.x, startPoint.z) + SURFACE_LAYERS.START_BOXES + 0.002, startPoint.z);
    line.rotation.x = -Math.PI / 2;
    line.rotation.z = -startAngle - Math.PI / 2;
    this.preparePaintMesh(line, 9);
    this.trackGroup.add(line);
  }

  addStartFinishLine(startPoint, startAngle) {
    if (!startPoint) return;

    const trackWidth = this.trackWidth;
    const lineLength = trackWidth + 1.0; // 0.5m overhang each side
    const totalBandWidth = 1.0; // 1m in racing direction

    // Canvas: X axis = across track, Y axis = racing direction
    // Layout: white(0.15m) | checker row 1(0.35m) | checker row 2(0.35m) | white(0.15m)
    const cw = 512, ch = 128;
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');

    // Aged off-white background (white bands and white checker squares)
    ctx.fillStyle = '#C2BDB0';
    ctx.fillRect(0, 0, cw, ch);

    const whiteH = Math.round(ch * 0.15);           // 19px = 0.15m
    const checkerH = Math.round((ch - 2 * whiteH) / 2); // 45px = 0.35m
    const y1 = whiteH;
    const y2 = y1 + checkerH;

    // Square size: 0.35m world → pixels in canvas X direction
    const squareW = Math.max(4, Math.round(0.35 * cw / lineLength)); // ~12px
    const numSquares = Math.ceil(cw / squareW) + 1;

    for (let i = 0; i < numSquares; i++) {
      const x = i * squareW;
      // Row 1: black on odd columns
      if (i % 2 === 1) {
        ctx.fillStyle = '#0E0E0E';
        ctx.fillRect(x, y1, squareW, checkerH);
      }
      // Row 2: black on even columns (opposite → classic checkerboard)
      if (i % 2 === 0) {
        ctx.fillStyle = '#0E0E0E';
        ctx.fillRect(x, y2, squareW, checkerH);
      }
    }

    // Subtle tire-track aging lines across the band
    const rng = this._seededRng(42);
    for (let m = 0; m < 10; m++) {
      const mx = rng() * cw;
      const mw = 2 + rng() * 5;
      ctx.fillStyle = `rgba(0,0,0,${(0.05 + rng() * 0.10).toFixed(2)})`;
      ctx.fillRect(mx, 0, mw, ch);
    }

    const texture = new THREE.CanvasTexture(canvas);

    const geo = new THREE.PlaneGeometry(lineLength, totalBandWidth);
    const mesh = new THREE.Mesh(geo, this.createPaintMaterial({ map: texture, opacity: 0.92 }));
    mesh.name = 'FinishLine';
    mesh.position.set(startPoint.x, this._surfaceYAt(startPoint.x, startPoint.z) + SURFACE_LAYERS.ROAD_MARKINGS, startPoint.z);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = -startAngle - Math.PI / 2;
    this.preparePaintMesh(mesh, 8);
    this.trackGroup.add(mesh);
  }

  addCenterLines() {
    // Add dashed center line on straights
    const n = this.points.length;
    const centerLineWidth = 0.2;
    const dashLength = 6; // 6m dashes
    const gapLength = 9;  // 9m gaps (standard)
    const lineY = SURFACE_LAYERS.ROAD_MARKINGS;
    
    const whiteMat = this.createPaintMaterial({ markingType: 'center-line' });

    const vertices = [];
    const indices = [];
    const uvs = [];

    let vertexCount = 0;
    let distanceAlong = 0;
    let inDash = true;
    let dashStart = 0;
    
    for (let i = 0; i < n; i++) {
      const p = this.points[i];
      const next = this.points[(i + 1) % n];
      
      const dx = next.x - p.x;
      const dz = next.z - p.z;
      const segLen = Math.sqrt(dx * dx + dz * dz);
      
      // Check if this is a straight (low curvature)
      const isStraight = this.curvature[i] < 0.008 && this.curvature[(i + 1) % n] < 0.008;
      
      if (isStraight && segLen > 0.1) {
        // Add dashes along this segment
        let segPos = 0;
        while (segPos < segLen) {
          const remainingInSeg = segLen - segPos;
          const remainingInDash = inDash ? (dashLength - (distanceAlong - dashStart)) : (gapLength - (distanceAlong - dashStart));
          const stepLen = Math.min(remainingInSeg, remainingInDash);
          
          if (inDash && stepLen > 0.1) {
            // Create dash segment
            const t1 = segPos / segLen;
            const t2 = (segPos + stepLen) / segLen;
            
            const x1 = p.x + dx * t1;
            const z1 = p.z + dz * t1;
            const y1 = (p.y || 0) + lineY;
            
            const x2 = p.x + dx * t2;
            const z2 = p.z + dz * t2;
            const y2 = (next.y || 0) + lineY;
            
            // Create quad for dash
            const halfWidth = centerLineWidth / 2;
            const perpX = -dz / segLen;
            const perpZ = dx / segLen;
            
            // Four vertices for the dash quad
            vertices.push(
              x1 + perpX * halfWidth, z1 + perpZ * halfWidth, y1,
              x1 - perpX * halfWidth, z1 - perpZ * halfWidth, y1,
              x2 + perpX * halfWidth, z2 + perpZ * halfWidth, y2,
              x2 - perpX * halfWidth, z2 - perpZ * halfWidth, y2
            );
            
            uvs.push(0, 0, 1, 0, 0, 1, 1, 1);
            
            const v = vertexCount;
            indices.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
            vertexCount += 4;
          }
          
          segPos += stepLen;
          distanceAlong += stepLen;
          
          // Check if we need to toggle dash/gap
          const cyclePos = distanceAlong - dashStart;
          if (inDash && cyclePos >= dashLength) {
            inDash = false;
            dashStart = distanceAlong;
          } else if (!inDash && cyclePos >= gapLength) {
            inDash = true;
            dashStart = distanceAlong;
          }
        }
      } else {
        // Not a straight, skip and reset dash pattern
        distanceAlong += segLen;
        inDash = true;
        dashStart = distanceAlong;
      }
    }
    
    if (vertices.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      geo.rotateX(-Math.PI / 2);
      
      const mesh = new THREE.Mesh(geo, whiteMat);
      this.preparePaintMesh(mesh);
      mesh.name = 'CenterLine';
      this.trackGroup.add(mesh);
    }
  }

  addGridMarkings(startPoint, startAngle) {
    if (!startPoint) return;

    const gridSize = 22; // 22 cars max
    const boxWidth = 2.5; // Width of grid box
    const boxLength = 5.0; // Length of grid box
    const lineWidth = 0.12; // Width of painted lines (12cm)
    const rowSpacing = 8; // 8m between rows

    const whiteMat = this.createPaintMaterial({ markingType: 'grid-box' });
    const yellowMat = this.createPaintMaterial({ color: 0xDDCC00, transparent: true, opacity: 0.88 });
    
    for (let i = 0; i < gridSize; i++) {
      const slot = i;
      const lateralOffset = i % 2 === 0 ? 0 : 7; // gridOrigin is the pole box
      
      const distance = slot * rowSpacing;
      const centerX = startPoint.x - Math.cos(startAngle) * distance - Math.sin(startAngle) * lateralOffset;
      const centerZ = startPoint.z - Math.sin(startAngle) * distance + Math.cos(startAngle) * lateralOffset;
      
      const isPole = (i === 0);
      const currentLineWidth = isPole ? 0.15 : lineWidth; // Thicker lines for pole position
      const boxY = this._surfaceYAt(centerX, centerZ) + SURFACE_LAYERS.START_BOXES;

      // Create |_| shaped grid marking (U-shape, open at back)
      // Using flat PlaneGeometry instead of BoxGeometry for proper painted appearance
      // Rotate -90 degrees so opening faces back of cars (away from racing direction)
      
      // Front line (across track width)
      const frontGeo = new THREE.PlaneGeometry(boxWidth, currentLineWidth);
      const frontLine = new THREE.Mesh(frontGeo, yellowMat);
      frontLine.position.set(centerX, boxY, centerZ);
      frontLine.rotation.x = -Math.PI / 2;
      frontLine.rotation.z = -startAngle - Math.PI / 2;
      // Translate forward by half box length
      frontLine.translateY(boxLength / 2);
      this.preparePaintMesh(frontLine);
      this.trackGroup.add(frontLine);
      
      // Left side line
      const sideGeo = new THREE.PlaneGeometry(currentLineWidth, boxLength);
      const leftLine = new THREE.Mesh(sideGeo, whiteMat);
      leftLine.position.set(centerX, boxY, centerZ);
      leftLine.rotation.x = -Math.PI / 2;
      leftLine.rotation.z = -startAngle - Math.PI / 2;
      leftLine.translateX(-boxWidth / 2);
      this.preparePaintMesh(leftLine);
      this.trackGroup.add(leftLine);
      
      // Right side line
      const rightLine = new THREE.Mesh(sideGeo, whiteMat);
      rightLine.position.set(centerX, boxY, centerZ);
      rightLine.rotation.x = -Math.PI / 2;
      rightLine.rotation.z = -startAngle - Math.PI / 2;
      rightLine.translateX(boxWidth / 2);
      this.preparePaintMesh(rightLine);
      this.trackGroup.add(rightLine);
    }
  }

  addGridRowLines(startPoint, startAngle) {
    if (!startPoint) return;
    
    const gridSize = 22;
    const rowSpacing = 8;
    const lineWidth = 0.1; // 10cm wide
    const trackWidth = this.trackWidth;
    
    const whiteMat = this.createPaintMaterial({ markingType: 'grid-row' });
    
    // Add transverse lines at the front of each grid position (staggered grid)
    for (let i = 0; i < gridSize; i++) {
      const slot = i;
      const distance = slot * rowSpacing;
      
      const centerX = startPoint.x - Math.cos(startAngle) * distance;
      const centerZ = startPoint.z - Math.sin(startAngle) * distance;
      
      const lineGeo = new THREE.PlaneGeometry(trackWidth + 2, lineWidth);
      const line = new THREE.Mesh(lineGeo, whiteMat);
      line.position.set(centerX, this._surfaceYAt(centerX, centerZ) + SURFACE_LAYERS.ROAD_MARKINGS, centerZ);
      line.rotation.x = -Math.PI / 2;
      line.rotation.z = -startAngle - Math.PI / 2;
      // Position at front of grid boxes (2.5m forward from center)
      line.translateY(2.5);
      this.preparePaintMesh(line);
      this.trackGroup.add(line);
    }
  }

  addGridNumbers(startPoint, startAngle) {
    if (!startPoint) return;
    
    const gridSize = 22;
    const rowSpacing = 8;
    
    for (let i = 0; i < gridSize; i++) {
      const slot = i;
      const lateralOffset = i % 2 === 0 ? 0 : 7;
      const distance = slot * rowSpacing;
      
      const centerX = startPoint.x - Math.cos(startAngle) * distance - Math.sin(startAngle) * lateralOffset;
      const centerZ = startPoint.z - Math.sin(startAngle) * distance + Math.cos(startAngle) * lateralOffset;
      
      // Position number 1m in front of grid box
      const forwardOffset = 3.5;
      const numX = centerX + Math.cos(startAngle) * forwardOffset;
      const numZ = centerZ + Math.sin(startAngle) * forwardOffset;
      
      const position = i + 1;
      const isPole = (i === 0);
      
      // Create canvas for number
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      const ctx = canvas.getContext('2d');
      
      // Background (transparent)
      ctx.clearRect(0, 0, 128, 128);
      
      // Number
      ctx.fillStyle = isPole ? '#ffff00' : '#ffffff';
      ctx.font = 'bold 96px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(position.toString(), 64, 64);
      
      // Add outline for visibility
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 4;
      ctx.strokeText(position.toString(), 64, 64);
      
      const texture = new THREE.CanvasTexture(canvas);
      const mat = this.createPaintMaterial({ 
        map: texture,
        transparent: true,
        side: THREE.DoubleSide
      });
      
      const numGeo = new THREE.PlaneGeometry(1.5, 1.5);
      const numMesh = new THREE.Mesh(numGeo, mat);
      numMesh.position.set(numX, this._surfaceYAt(numX, numZ) + SURFACE_LAYERS.ROAD_MARKINGS + 0.001, numZ);
      numMesh.rotation.x = -Math.PI / 2;
      numMesh.rotation.z = -startAngle - Math.PI / 2;
      this.preparePaintMesh(numMesh, 7);
      this.trackGroup.add(numMesh);
    }
  }

  addPitEntryExitLines(pitLaneData) {
    if (!pitLaneData) return;

    const whiteMat = this.createPaintMaterial({ markingType: 'pit-line' });
    const yellowMat = this.createPaintMaterial({ color: 0xDDCC00, transparent: true, opacity: 0.88 });
    
    // Pit entry line (solid white, no crossing)
    if (pitLaneData.entryPoints && pitLaneData.entryPoints.length > 1) {
      this.createLineStrip(pitLaneData.entryPoints, 0.4, SURFACE_LAYERS.ROAD_MARKINGS, whiteMat, false);
    }
    
    // Pit exit line (solid white blend line)
    if (pitLaneData.exitPoints && pitLaneData.exitPoints.length > 1) {
      this.createLineStrip(pitLaneData.exitPoints, 0.4, SURFACE_LAYERS.ROAD_MARKINGS, whiteMat, false);
    }
    
    // Pit lane speed limit markings
    if (pitLaneData.points && pitLaneData.points.length > 0) {
      // Find straight section in pit lane for speed limit marking
      const midIdx = Math.floor(pitLaneData.points.length / 2);
      const p = pitLaneData.points[midIdx];
      if (p) {
        this.createSpeedLimitMarking(p.x, p.z, p.y || 0, 60);
      }
    }
  }

  createLineStrip(points, width, y, material, dashed = false) {
    if (points.length < 2) return;

    const smoothPoints = smoothOpenPolyline(points, 2, 0.6);
    const densePoints = densifyOpenPolyline(smoothPoints, 1.0);
    
    const vertices = [];
    const indices = [];
    const uvs = [];
    
    for (let i = 0; i < densePoints.length; i++) {
      const p = densePoints[i];
      const next = densePoints[Math.min(i + 1, densePoints.length - 1)];
      const prev = densePoints[Math.max(i - 1, 0)];
      
      const dx1 = p.x - prev.x;
      const dz1 = p.z - prev.z;
      const len1 = Math.sqrt(dx1 * dx1 + dz1 * dz1) || 1;
      const dx2 = next.x - p.x;
      const dz2 = next.z - p.z;
      const len2 = Math.sqrt(dx2 * dx2 + dz2 * dz2) || 1;
      const avgDx = dx1 / len1 + dx2 / len2;
      const avgDz = dz1 / len1 + dz2 / len2;
      const avgLen = Math.sqrt(avgDx * avgDx + avgDz * avgDz) || 1;
      const nx = avgDz / avgLen;
      const nz = -avgDx / avgLen;
      
      const py = (p.y || 0) + y;
      
      vertices.push(p.x + nx * width / 2, p.z + nz * width / 2, py);
      uvs.push(0, i / densePoints.length);
      vertices.push(p.x - nx * width / 2, p.z - nz * width / 2, py);
      uvs.push(1, i / densePoints.length);
    }
    
    for (let i = 0; i < densePoints.length - 1; i++) {
      const i2 = i * 2;
      indices.push(i2, i2 + 2, i2 + 1);
      indices.push(i2 + 1, i2 + 2, i2 + 3);
    }
    
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    geo.rotateX(-Math.PI / 2);
    
    const mesh = new THREE.Mesh(geo, material);
    this.preparePaintMesh(mesh);
    this.trackGroup.add(mesh);
  }

  createSpeedLimitMarking(x, z, y, speed) {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    
    // White circle
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(64, 64, 60, 0, Math.PI * 2);
    ctx.fill();
    
    // Red border
    ctx.strokeStyle = '#ff0000';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(64, 64, 56, 0, Math.PI * 2);
    ctx.stroke();
    
    // Speed number
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 64px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(speed.toString(), 64, 64);
    
    const tex = new THREE.CanvasTexture(canvas);
    const mat = this.createPaintMaterial({ 
      map: tex,
      transparent: true,
      side: THREE.DoubleSide
    });
    
    const geo = new THREE.PlaneGeometry(2, 2);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y + SURFACE_LAYERS.ROAD_MARKINGS + 0.001, -z);
    mesh.rotation.x = -Math.PI / 2;
    this.preparePaintMesh(mesh, 7);
    this.trackGroup.add(mesh);
  }

  addBrakeDistanceSigns() {
    if (!this.points || this.points.length === 0) return;
    if (!this.curvature || !this.speeds) return;
    if (!this.normals || this.normals.length === 0) return;

    const n = this.points.length;
    
    // Build cumulative distances along track
    const cumulativeDist = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      const dx = this.points[i].x - this.points[i - 1].x;
      const dz = this.points[i].z - this.points[i - 1].z;
      cumulativeDist[i] = cumulativeDist[i - 1] + Math.sqrt(dx * dx + dz * dz);
    }
    
    // Detect significant braking zones
    const brakingZones = [];
    const sharpThreshold = 0.008; // Higher threshold for sharper corners only
    const minGap = 80; // Minimum distance between detected turns
    let inTurn = false;
    let lastTurnDist = -Infinity;
    
    for (let i = 30; i < n - 30; i++) {
      const curv = this.curvature[i];
      const speed = this.speeds[i] || 0;
      
      // Look for high curvature areas (corners) with significant speed drop
      if (!inTurn && curv > sharpThreshold && speed < 280) {
        // Check if this is far enough from last turn
        if (cumulativeDist[i] - lastTurnDist > minGap) {
          // Find apex (peak curvature in this corner)
          let apexIdx = i;
          let maxCurv = curv;
          for (let j = i; j < Math.min(i + 120, n - 1); j++) {
            if (this.curvature[j] > maxCurv) {
              maxCurv = this.curvature[j];
              apexIdx = j;
            }
            if (this.curvature[j] < 0.001 && j > i + 15) break;
          }
          
          // Verify this is a significant corner by checking speed drop
          const entrySpeed = this.speeds[Math.max(0, apexIdx - 40)] || 0;
          const apexSpeed = this.speeds[apexIdx] || 0;
          const speedDrop = entrySpeed - apexSpeed;
          
          // Only consider corners with significant braking (> 40 km/h drop)
          if (speedDrop > 40) {
            brakingZones.push({
              apexIdx: apexIdx,
              apexDist: cumulativeDist[apexIdx],
              apexSpeed: apexSpeed
            });
            
            lastTurnDist = cumulativeDist[i];
          }
        }
        inTurn = true;
      } else if (inTurn && curv < sharpThreshold * 0.3) {
        inTurn = false;
      }
    }
    
    // Place distance markers before each significant braking zone
    const distances = [200, 150, 100, 50];
    const colors = [0x8844ff, 0x2266ff, 0xffaa00, 0xff3333]; // purple, blue, orange, red
    const labels = ['200', '150', '100', '50'];
    
    let lastMarkerApexDist = -Infinity;
    const placedSigns = new Set(); // Track placed signs to avoid duplicates
    
    for (const zone of brakingZones) {
      // Only place markers if this apex is far enough from previous marker apex
      if (zone.apexDist - lastMarkerApexDist < 250) continue;
      
      for (let di = 0; di < distances.length; di++) {
        const distBeforeApex = distances[di];
        const targetDist = zone.apexDist - distBeforeApex;
        
        // Skip if target is before start or too close to start/finish
        if (targetDist < 50 || targetDist > cumulativeDist[n - 1] - 50) continue;
        
        // Find the track point at this distance
        let markerIdx = 0;
        let minDistDiff = Infinity;
        for (let i = 0; i < n; i++) {
          const distDiff = Math.abs(cumulativeDist[i] - targetDist);
          if (distDiff < minDistDiff) {
            minDistDiff = distDiff;
            markerIdx = i;
          }
        }
        
        // Only place if we're within reasonable range
        if (minDistDiff > 25) continue;
        
        // Avoid duplicate signs at same location
        const signKey = `${markerIdx}-${labels[di]}`;
        if (placedSigns.has(signKey)) continue;
        placedSigns.add(signKey);
        
        this.createBrakeSign(markerIdx, labels[di], colors[di]);
      }
      
      lastMarkerApexDist = zone.apexDist;
    }
  }

  createBrakeSign(pointIdx, label, color) {
    const point = this.points[pointIdx];
    if (!point) return;

    const normal = this.normals[pointIdx];
    if (!normal) return;

    const halfWidth = this.trackWidth / 2;

    // Compute board rotation once — both sides face oncoming traffic identically.
    // Track local direction (dx, dz); world z = -track z, so world dir = (dx, 0, -dz).
    // Board normal should oppose travel: (-dx, 0, dz). PlaneGeometry normal is +Z;
    // after rotation.y = α the normal is (sin α, 0, cos α).
    // sin α = -dx/len, cos α = dz/len  →  α = atan2(-dx, dz)
    const prevIdx = (pointIdx - 1 + this.points.length) % this.points.length;
    const nextIdx = (pointIdx + 1) % this.points.length;
    const dx = this.points[nextIdx].x - this.points[prevIdx].x;
    const dz = this.points[nextIdx].z - this.points[prevIdx].z;
    const boardAngle = Math.atan2(-dx, dz);

    // TecPro barrier top height — boards are mounted on the fence at this height.
    // Derived from SafeBarrier so it tracks the layer count instead of drifting.
    const BARRIER_TOP = SafeBarrier.LAYERS * SafeBarrier.LAYER_HEIGHT
      + (SafeBarrier.LAYERS - 1) * SafeBarrier.GAP
      + SafeBarrier.CAP_HEIGHT;
    const BOARD_W = 1.0;
    const BOARD_H = 0.7;
    const STRIPE_H = 0.12;
    const BRACKET_H = 0.08;

    // Mounting frame material (dark steel)
    const mountMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8, metalness: 0.6 });

    for (const side of [-1, 1]) {
      let runoffWidth = 3;
      if (this.runoffPlan) {
        const plan = this.runoffPlan.sides[side];
        if (plan) runoffWidth = plan.widths[pointIdx] || 3;
      }
      // Place at the barrier face (inner/track-facing side)
      const offsetDist = halfWidth + runoffWidth;

      const signX = point.x + normal.nx * offsetDist * side;
      const signZ = point.z + normal.nz * offsetDist * side;
      const baseY = (point.y || 0);

      // Thin horizontal mounting bracket sitting on top of the barrier
      const bracketGeo = new THREE.BoxGeometry(BOARD_W + 0.1, BRACKET_H, 0.1);
      bracketGeo.applyMatrix4(new THREE.Matrix4().makeRotationY(boardAngle));
      bracketGeo.applyMatrix4(new THREE.Matrix4().makeTranslation(signX, baseY + BARRIER_TOP + BRACKET_H / 2, -signZ));
      const bracket = new THREE.Mesh(bracketGeo, mountMat);
      this.trackGroup.add(bracket);

      // Board sits on top of the bracket
      const boardCenterY = baseY + BARRIER_TOP + BRACKET_H + BOARD_H / 2;
      const boardGeo = new THREE.PlaneGeometry(BOARD_W, BOARD_H);

      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 180;
      const ctx = canvas.getContext('2d');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 256, 180);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, 246, 170);
      ctx.fillStyle = '#000000';
      ctx.font = 'bold 130px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 128, 90);

      const texture = new THREE.CanvasTexture(canvas);
      texture.needsUpdate = true;
      const boardMat = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });

      const board = new THREE.Mesh(boardGeo, boardMat);
      board.position.set(signX, boardCenterY, -signZ);
      board.rotation.y = boardAngle;
      this.trackGroup.add(board);

      // Color stripe just below board (still on bracket)
      const stripeCenterY = baseY + BARRIER_TOP + BRACKET_H / 2;
      const stripeGeo = new THREE.PlaneGeometry(BOARD_W, STRIPE_H);
      const stripeMat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide });
      const stripe = new THREE.Mesh(stripeGeo, stripeMat);
      stripe.position.set(signX, stripeCenterY, -signZ);
      stripe.rotation.y = boardAngle;
      this.trackGroup.add(stripe);
    }
  }
}
