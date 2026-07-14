/**
 * Kerb Generator v2 — Semantic procedural kerb system.
 *
 * Pipeline:
 *   signals → semantic zones → kerb type → cross-section profile
 *   → geometry + physics volumes + AI metadata
 *
 * No authored kerb data required. Works from curvature, speed profile,
 * barrier distances, runoff widths, chicane detection, and track profile.
 */

import * as THREE from 'three';
import { SURFACE_LAYERS } from '../layers.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export const KERB_TYPE = {
  NONE:       'NONE',       // No kerb (wall too close, or insufficient room)
  FLAT:       'FLAT',       // High-speed ramp, Silverstone-style
  STANDARD:   'STANDARD',  // Classic red/white rumble strip, Miami/Bahrain-style
  AGGRESSIVE: 'AGGRESSIVE',// Tall rumble strips, street-circuit style
  SAUSAGE:    'SAUSAGE',   // Raised tube deterrent, Monza T1-style
  EXIT:       'EXIT',       // Outside/exit kerb (lower profile)
};

// Known street circuits (affects kerb aggression and width)
const STREET_TRACKS = new Set([
  'monaco', 'baku', 'jeddah', 'singapore', 'vegas',
  'montreal', 'miami',
]);

// Cross-section columns: SAUSAGE uses a full profile; everything else uses the
// low solid-kerb cross-section below.
const N_COLS_PROFILE = 8;

// Flat-kerb cross-section as [lateralFrac, heightFrac] control points swept along
// the corner. Gives the kerb actual volume instead of a paper-thin ribbon:
//   inner ramp (0 → top) · flat top · vertical outer face (top → 0)
// The repeated lateralFrac at 1.0 with differing heightFrac is the outer lip; the
// underside sits flush on the track so there's no hollow "tent" to see through.
const FLAT_CROSS = [
  [0.00, 0.0],   // inner edge — flush with the track white line
  [0.12, 1.0],   // quick ramp up to the top
  [0.88, 1.0],   // flat top
  [1.00, 1.0],   // outer top corner
  [1.00, 0.0],   // outer bottom corner — vertical face down to track
];

// ---------------------------------------------------------------------------
// Track profile inference
// ---------------------------------------------------------------------------

export function inferTrackProfile(trackId, trackType) {
  const id = (trackId || '').toLowerCase();
  return {
    isStreet: STREET_TRACKS.has(id) || trackType === 'street',
    isHistoric: ['monza', 'spa', 'silverstone', 'monaco'].includes(id),
    isModernFIA: !STREET_TRACKS.has(id) && !['monza', 'spa'].includes(id),
  };
}

// ---------------------------------------------------------------------------
// Signal helpers
// ---------------------------------------------------------------------------

function distPointToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq === 0) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function nearestBarrierDist(x, z, barrierColliders) {
  if (!barrierColliders) return 999;
  let minDist = 999;
  for (const side of ['left', 'right']) {
    const pts = barrierColliders[side];
    if (!pts || pts.length < 2) continue;
    for (let i = 0; i < pts.length - 1; i++) {
      const d = distPointToSegment(x, z, pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z);
      if (d < minDist) minDist = d;
    }
  }
  return minDist;
}

function nearestRunoffWidth(x, z, runoffAreas) {
  // Approximate: find closest runoff polygon and return a width estimate
  if (!runoffAreas || runoffAreas.length === 0) return 20;
  let nearest = 20;
  for (const area of runoffAreas) {
    if (!area.polygon || area.polygon.length < 3) continue;
    // Use centroid distance as a proxy
    let cx = 0, cz = 0;
    for (const p of area.polygon) { cx += p.x; cz += p.z; }
    cx /= area.polygon.length; cz /= area.polygon.length;
    const d = Math.hypot(x - cx, z - cz);
    if (d < 30) {
      // Estimate runoff width from area polygon extent
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const p of area.polygon) {
        if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z; if (p.z > maxZ) maxZ = p.z;
      }
      const extentX = maxX - minX, extentZ = maxZ - minZ;
      const width = Math.min(extentX, extentZ);
      if (width < nearest) nearest = width;
    }
  }
  return nearest;
}

function computeCutRisk(maxCurvature, runoffWidth, barrierDist) {
  // High curvature = more time to gain from cutting.
  // Wide runoff = easier to cut without penalty.
  // Close barrier = cutting is blocked.
  const curvatureSignal = Math.min(1, maxCurvature / 0.15);
  const runoffSignal = Math.min(1, runoffWidth / 15);
  const barrierBlock = barrierDist < 6 ? 0 : 1;
  return curvatureSignal * runoffSignal * barrierBlock;
}

// ---------------------------------------------------------------------------
// Stage 1: Semantic zone generation
// ---------------------------------------------------------------------------

/**
 * Generate semantic corner zones from multi-signal analysis.
 * Returns one APEX zone + one EXIT zone per corner.
 */
export function generateSemanticZones({
  points, curvatures, speeds, corners, chicanes,
  barrierColliders, runoffAreas, trackId, trackType,
}) {
  const n = points.length;
  const profile = inferTrackProfile(trackId, trackType);
  const chicaneSet = new Set();
  for (const ch of (chicanes || [])) {
    for (const c of (ch.corners || [])) chicaneSet.add(c);
  }

  const zones = [];

  for (const corner of corners) {
    if (corner.length < 3 || corner.maxCurvature < 0.012) continue;

    const apexPt = points[corner.apexIdx];
    const barrierDist = nearestBarrierDist(apexPt.x, apexPt.z, barrierColliders);
    const runoff = nearestRunoffWidth(apexPt.x, apexPt.z, runoffAreas);
    const isChicane = chicaneSet.has(corner) || corner.type === 'chicane_apex';
    const cutRisk = computeCutRisk(corner.maxCurvature, runoff, barrierDist);
    const apexSpeed = speeds[corner.apexIdx] ?? corner.avgSpeed ?? 150;

    zones.push({
      startIdx: corner.startIdx,
      endIdx: corner.endIdx,
      apexIdx: corner.apexIdx,
      side: corner.direction,       // 1 = left turn (kerb on left/inside), -1 = right
      zoneType: 'APEX',
      speed: apexSpeed,
      isStreet: profile.isStreet,
      isChicane,
      barrierDist,
      runoff,
      cutRisk,
      maxCurvature: corner.maxCurvature,
      cornerType: corner.type,
    });

    // Exit zone: opposite side, starts at corner end, covers ~50% of corner length
    const cornerLen = corner.length;
    if (cornerLen > 10 && corner.maxCurvature < 0.10) {
      const exitStart = corner.endIdx;
      const exitLen = Math.max(4, Math.floor(cornerLen * 0.5));
      const exitEnd = (corner.endIdx + exitLen) % n;
      const exitPt = points[exitStart];
      const exitBarrierDist = nearestBarrierDist(exitPt.x, exitPt.z, barrierColliders);
      const exitRunoff = nearestRunoffWidth(exitPt.x, exitPt.z, runoffAreas);

      zones.push({
        startIdx: exitStart,
        endIdx: exitEnd,
        apexIdx: exitStart,
        side: -corner.direction,
        zoneType: 'EXIT',
        speed: speeds[exitStart] ?? apexSpeed * 1.2,
        isStreet: profile.isStreet,
        isChicane,
        barrierDist: exitBarrierDist,
        runoff: exitRunoff,
        cutRisk: cutRisk * 0.4,
        maxCurvature: corner.maxCurvature * 0.5,
        cornerType: corner.type,
      });
    }
  }

  return zones;
}

// ---------------------------------------------------------------------------
// Stage 2: Kerb type assignment
// ---------------------------------------------------------------------------

export function assignKerbType(zone) {
  const { zoneType, isChicane, speed, cutRisk, isStreet, barrierDist, runoff, maxCurvature } = zone;

  if (zoneType === 'EXIT') {
    if (barrierDist < 4 || runoff < 2) return KERB_TYPE.NONE;
    if (isStreet) return KERB_TYPE.FLAT;
    return KERB_TYPE.EXIT;
  }

  // APEX kerb rules (priority order)
  if (barrierDist < 3) return KERB_TYPE.NONE;      // Wall is right there
  if (isChicane && speed < 140 && cutRisk > 0.55) return KERB_TYPE.SAUSAGE;
  if (isStreet && barrierDist < 7) return KERB_TYPE.AGGRESSIVE;
  if (speed > 220) return KERB_TYPE.FLAT;
  if (isStreet) return KERB_TYPE.STANDARD;
  if (maxCurvature > 0.10) return KERB_TYPE.STANDARD;
  return KERB_TYPE.STANDARD;
}

// ---------------------------------------------------------------------------
// Stage 3: Cross-section profiles
// ---------------------------------------------------------------------------

// tileLengthMeters: how many world-metres one full texture tile covers along the kerb.
// This directly controls stripe width: tile / stripes = metres per stripe band.
// STANDARD: 8 bands × 0.35 m ≈ 2.8 m per tile  →  one red+white pair every 0.7 m
// EXIT:     8 bands × 0.50 m ≈ 4.0 m per tile  →  one pair every 1.0 m  (wider exit stripes)
// FLAT:     6 bands × 0.60 m ≈ 3.6 m per tile  →  white/grey, wider spacing
// SAUSAGE:  8 bands × 0.45 m ≈ 3.6 m per tile  →  yellow/red, moderate spacing
const PROFILES = {
  [KERB_TYPE.FLAT]: {
    width: 1.2, peakHeight: 0.03,        // Low solid kerb, wider stripes for high-speed
    shape: 'flat', rumbleAmp: 0, rumbleFreq: 0,
    tileLengthMeters: 4.0,
    stripeTex: { w: 512, h: 2048, stripes: 6, c0: '#D43A22', c1: '#E4DDD4' },
  },
  [KERB_TYPE.STANDARD]: {
    width: 1.5, peakHeight: 0.05,        // Classic raised rumble strip with a real lip
    shape: 'flat', rumbleAmp: 0, rumbleFreq: 0,
    tileLengthMeters: 2.8,
    stripeTex: { w: 512, h: 2048, stripes: 8, c0: '#D43A22', c1: '#E4DDD4' },
  },
  [KERB_TYPE.AGGRESSIVE]: {
    width: 1.3, peakHeight: 0.06,        // Taller street-circuit lip
    shape: 'flat', rumbleAmp: 0, rumbleFreq: 0,
    tileLengthMeters: 2.0,              // Tighter stripes = more visually "busy"
    endRampLength: 0.45,               // Sloped end skirt: ramps up to full height over 0.45 m
    stripeTex: { w: 512, h: 2048, stripes: 8, c0: '#D43A22', c1: '#E4DDD4' },
  },
  [KERB_TYPE.SAUSAGE]: {
    width: 1.0, peakHeight: 0.130,       // Actual raised tube — retains 3D profile
    shape: 'hump', rumbleAmp: 0, rumbleFreq: 0,
    tileLengthMeters: 3.6,
    endRampLength: 0.60,               // Sloped end skirt: ramps up to full height over 0.60 m
    stripeTex: { w: 512, h: 2048, stripes: 8, c0: '#D4A82A', c1: '#D43A22' },
  },
  [KERB_TYPE.EXIT]: {
    width: 1.5, peakHeight: 0.04,        // Lower-profile outside/exit kerb
    shape: 'flat', rumbleAmp: 0, rumbleFreq: 0,
    tileLengthMeters: 4.0,              // Wider stripes for exit kerbs
    stripeTex: { w: 512, h: 2048, stripes: 8, c0: '#D43A22', c1: '#E4DDD4' },
  },
};

// Per-track profile overrides — width (m), tileLengthMeters, stripes
const TRACK_PROFILE_OVERRIDES = {
  miami: {
    // Miami kerbs are burnt-orange / terracotta and white (not red/white).
    [KERB_TYPE.FLAT]:       { width: 0.70, tileLengthMeters: 5.2, stripes: 2, stripeTex: { c0: '#C96A33', c1: '#E8E2D8' } },
    [KERB_TYPE.STANDARD]:   { width: 0.70, tileLengthMeters: 5.2, stripes: 2, stripeTex: { c0: '#C96A33', c1: '#E8E2D8' } },
    [KERB_TYPE.AGGRESSIVE]: { width: 0.70, tileLengthMeters: 5.2, stripes: 2, stripeTex: { c0: '#C96A33', c1: '#E8E2D8' } },
    [KERB_TYPE.EXIT]:       { width: 0.70, tileLengthMeters: 5.2, stripes: 2, stripeTex: { c0: '#C96A33', c1: '#E8E2D8' } },
    [KERB_TYPE.SAUSAGE]:    { width: 0.70, tileLengthMeters: 5.2, stripes: 2, stripeTex: { c0: '#C96A33', c1: '#E8E2D8' } },
  },
  barcelona: {
    [KERB_TYPE.FLAT]:       { stripeTex: { c0: '#C60B1E', c1: '#FFC400' } },
    [KERB_TYPE.STANDARD]:   { stripeTex: { c0: '#C60B1E', c1: '#FFC400' } },
    [KERB_TYPE.AGGRESSIVE]: { stripeTex: { c0: '#C60B1E', c1: '#FFC400' } },
    [KERB_TYPE.SAUSAGE]:    { stripeTex: { c0: '#C60B1E', c1: '#FFC400' } },
    [KERB_TYPE.EXIT]:       { stripeTex: { c0: '#C60B1E', c1: '#FFC400' } },
  },
  silverstone: {
    // Silverstone kerbs are black and white, 2.61 m per colour band (tileLengthMeters
    // 15.66 / 6 stripes), and each section terminates in a long triangular taper (the
    // outer edge sweeps back to the track line over 10 m).
    [KERB_TYPE.FLAT]:       { tileLengthMeters: 15.66, stripes: 6, endTaperLength: 10, stripeTex: { c0: '#1c1c1c', c1: '#ececec' } },
    [KERB_TYPE.STANDARD]:   { tileLengthMeters: 15.66, stripes: 6, endTaperLength: 10, stripeTex: { c0: '#1c1c1c', c1: '#ececec' } },
    [KERB_TYPE.AGGRESSIVE]: { tileLengthMeters: 15.66, stripes: 6, endTaperLength: 10, stripeTex: { c0: '#1c1c1c', c1: '#ececec' } },
    [KERB_TYPE.SAUSAGE]:    { tileLengthMeters: 15.66, stripes: 6, endTaperLength: 10, stripeTex: { c0: '#1c1c1c', c1: '#ececec' } },
    [KERB_TYPE.EXIT]:       { tileLengthMeters: 15.66, stripes: 6, endTaperLength: 10, stripeTex: { c0: '#1c1c1c', c1: '#ececec' } },
  },
};

export function getKerbProfile(kerbType) {
  return PROFILES[kerbType] ?? null;
}

function getEffectiveProfile(kerbType, trackId) {
  const base = PROFILES[kerbType];
  if (!base) return null;
  const ov = TRACK_PROFILE_OVERRIDES[trackId]?.[kerbType];
  if (!ov) return base;
  return {
    ...base,
    ...(ov.width !== undefined && { width: ov.width }),
    ...(ov.tileLengthMeters !== undefined && { tileLengthMeters: ov.tileLengthMeters }),
    ...(ov.endTaperLength !== undefined && { endTaperLength: ov.endTaperLength }),
    stripeTex: {
      ...base.stripeTex,
      ...(ov.stripes !== undefined && { stripes: ov.stripes }),
      ...(ov.stripeTex || {}),
    },
  };
}

/**
 * Height of the kerb cross-section at normalized lateral position x (0=inner, 1=outer).
 * h = baseRamp(x) + rumble(x)
 */
function sampleHeight(x, profile) {
  const { peakHeight, shape, rumbleAmp, rumbleFreq } = profile;
  let base;
  switch (shape) {
    case 'linear':
      // Gentle ramp: tallest at inner edge, zero at outer
      base = peakHeight * (1 - x);
      break;
    case 'hump':
      // Sausage: rises and falls, peak in middle
      base = peakHeight * Math.pow(Math.sin(Math.PI * x), 0.6);
      break;
    case 'sine':
    default:
      // Standard: smooth arch, zero at both edges
      base = peakHeight * Math.sin(Math.PI * x);
  }
  const rumble = rumbleAmp * Math.sin(rumbleFreq * Math.PI * x);
  return Math.max(0, base + rumble);
}

// ---------------------------------------------------------------------------
// Texture generation (per type)
// ---------------------------------------------------------------------------

const _textureCache = new Map();

function seededRng(seed) {
  let s = (seed | 0) >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return (s >>> 0) / 0x100000000;
  };
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function createKerbTexture(stripeTex) {
  const key = JSON.stringify(stripeTex);
  if (_textureCache.has(key)) return _textureCache.get(key);

  const { w, h, stripes, c0, c1 } = stripeTex;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(w, h);
  const px = imgData.data;

  const rgb0 = hexToRgb(c0);
  const rgb1 = hexToRgb(c1);
  const concrete = [122, 118, 112];
  const stripeH = h / stripes;
  const rng = seededRng(stripes * 31 + rgb0[0] * 17 + rgb1[0]);

  // Layer 1: Concrete base with grain noise
  for (let i = 0; i < w * h; i++) {
    const g = Math.round((rng() - 0.5) * 16);
    const o = i * 4;
    px[o    ] = Math.max(0, Math.min(255, concrete[0] + g));
    px[o + 1] = Math.max(0, Math.min(255, concrete[1] + g));
    px[o + 2] = Math.max(0, Math.min(255, concrete[2] + g));
    px[o + 3] = 255;
  }

  // Layer 2: Solid paint stripes, sharp edges, rare thin spots to hint at concrete
  for (let y = 0; y < h; y++) {
    const si = Math.floor(y / stripeH);
    const paintRgb = (si % 2 === 0) ? rgb0 : rgb1;
    const tInStripe = (y % stripeH) / stripeH;
    const edge = Math.min(tInStripe, 1 - tInStripe);
    const edgeAlpha = Math.min(1, edge / 0.02);
    for (let x = 0; x < w; x++) {
      const thinSpot = rng() < 0.008 ? 0.55 : 1.0;
      const alpha = edgeAlpha * thinSpot * 0.96;
      const o = (y * w + x) * 4;
      px[o    ] = Math.round(px[o    ] * (1 - alpha) + paintRgb[0] * alpha);
      px[o + 1] = Math.round(px[o + 1] * (1 - alpha) + paintRgb[1] * alpha);
      px[o + 2] = Math.round(px[o + 2] * (1 - alpha) + paintRgb[2] * alpha);
    }
  }

  // Layer 3: Rubber crossing smears (diagonal, heavy coverage like real F1 kerbs)
  const numMarks = 52 + Math.floor(rng() * 18);
  for (let m = 0; m < numMarks; m++) {
    const yc = h * (0.01 + rng() * 0.88);
    const xc = w * (0.02 + rng() * 0.96);
    const angle = Math.PI / 4 + (rng() - 0.5) * (Math.PI / 2.2);
    const len = 140 + rng() * 140;
    const mw = 5 + rng() * 10;
    const alpha0 = 0.60 + rng() * 0.28;
    for (let i = -len / 2; i < len / 2; i++) {
      const mx = Math.round(xc + i * Math.cos(angle));
      const my = Math.round(yc + i * Math.sin(angle));
      if (my < 0 || my >= h) continue;
      for (let dx = -Math.ceil(mw / 2); dx <= Math.ceil(mw / 2); dx++) {
        const fx = ((mx + dx) % w + w) % w;
        const dist = Math.abs(dx) / (mw / 2);
        const alpha = alpha0 * Math.max(0, 1 - dist * dist);
        const o = (my * w + fx) * 4;
        px[o    ] = Math.round(px[o    ] * (1 - alpha) + 10 * alpha);
        px[o + 1] = Math.round(px[o + 1] * (1 - alpha) + 7 * alpha);
        px[o + 2] = Math.round(px[o + 2] * (1 - alpha) + 5 * alpha);
      }
    }
  }
  // Layer 3b: Dense dark concentration at the inner edge (first tire contact zone)
  const innerMarks = 20 + Math.floor(rng() * 10);
  for (let m = 0; m < innerMarks; m++) {
    const yc = h * rng();
    const xc = w * (rng() * 0.35);
    const angle = Math.PI / 4 + (rng() - 0.5) * (Math.PI / 3);
    const len = 60 + rng() * 80;
    const mw = 6 + rng() * 8;
    const alpha0 = 0.72 + rng() * 0.22;
    for (let i = -len / 2; i < len / 2; i++) {
      const mx = Math.round(xc + i * Math.cos(angle));
      const my = Math.round(yc + i * Math.sin(angle));
      if (my < 0 || my >= h || mx < 0 || mx >= w) continue;
      for (let dx = -Math.ceil(mw / 2); dx <= Math.ceil(mw / 2); dx++) {
        const fx = mx + dx;
        if (fx < 0 || fx >= w) continue;
        const dist = Math.abs(dx) / (mw / 2);
        const alpha = alpha0 * Math.max(0, 1 - dist * dist);
        const o = (my * w + fx) * 4;
        px[o    ] = Math.round(px[o    ] * (1 - alpha) + 8 * alpha);
        px[o + 1] = Math.round(px[o + 1] * (1 - alpha) + 5 * alpha);
        px[o + 2] = Math.round(px[o + 2] * (1 - alpha) + 4 * alpha);
      }
    }
  }

  // Layer 4: Paint chips at leading edge — expose concrete underneath
  const chipZone = h * 0.20;
  const numChips = 10 + Math.floor(rng() * 8);
  for (let c = 0; c < numChips; c++) {
    const cx = Math.round(rng() * w);
    const cy = Math.round(rng() * chipZone);
    const cw = 4 + Math.round(rng() * 12);
    const ch = 2 + Math.round(rng() * 5);
    for (let dy = 0; dy < ch; dy++) {
      for (let dx = 0; dx < cw; dx++) {
        const fx = ((cx + dx - (cw >> 1)) % w + w) % w;
        const fy = cy + dy;
        if (fy >= h) continue;
        const chipAlpha = 0.65 + rng() * 0.30;
        const cg = Math.round((rng() - 0.5) * 14);
        const o = (fy * w + fx) * 4;
        px[o    ] = Math.round(px[o    ] * (1 - chipAlpha) + Math.min(255, concrete[0] + cg) * chipAlpha);
        px[o + 1] = Math.round(px[o + 1] * (1 - chipAlpha) + Math.min(255, concrete[1] + cg) * chipAlpha);
        px[o + 2] = Math.round(px[o + 2] * (1 - chipAlpha) + Math.min(255, concrete[2] + cg) * chipAlpha);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 1);
  tex.anisotropy = 8;
  _textureCache.set(key, tex);
  return tex;
}

let _kerbRubberOverlayTex = null;
function getKerbRubberOverlayTexture() {
  if (_kerbRubberOverlayTex) return _kerbRubberOverlayTex;
  const w = 256, h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const px = img.data;
  // Transparent base
  for (let i = 0; i < w * h * 4; i += 4) { px[i + 3] = 0; }
  const rng = seededRng(0xDEADBEEF);
  const numMarks = 55 + Math.floor(rng() * 20);
  for (let m = 0; m < numMarks; m++) {
    const yc = h * rng();
    const xc = w * rng();
    const angle = (rng() - 0.5) * Math.PI * 0.8 + Math.PI / 3;
    const len = 60 + rng() * 110;
    const mw = 4 + rng() * 10;
    const alpha0 = Math.round((0.55 + rng() * 0.35) * 255);
    for (let i = -len / 2; i < len / 2; i++) {
      const mx = Math.round(xc + i * Math.cos(angle));
      const my = Math.round(yc + i * Math.sin(angle));
      if (my < 0 || my >= h || mx < 0 || mx >= w) continue;
      for (let dx = -Math.ceil(mw / 2); dx <= Math.ceil(mw / 2); dx++) {
        const fx = mx + dx;
        if (fx < 0 || fx >= w) continue;
        const dist = Math.abs(dx) / (mw / 2);
        const a = Math.round(alpha0 * Math.max(0, 1 - dist * dist));
        const o = (my * w + fx) * 4;
        const prev = px[o + 3];
        if (a > prev) {
          px[o] = 10; px[o + 1] = 7; px[o + 2] = 5; px[o + 3] = a;
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  _kerbRubberOverlayTex = tex;
  return tex;
}

function buildKerbRubberOverlay(zone, points, normals, profile, trackWidth, elevAt = null, drape = false, edgeHalf = null) {
  const n = points.length;
  const { startIdx, endIdx, side } = zone;
  const { width } = profile;
  const baseHalf = zone.baseOffset ?? trackWidth / 2;
  // Follow the actual (variable-width) track edge per centerline index, matching the
  // kerb body; fall back to the constant half-width off-survey / for pit kerbs.
  const halfWAt = (i) => {
    if (zone.baseOffset != null) return zone.baseOffset;
    if (edgeHalf) {
      const arr = side > 0 ? edgeHalf.left : edgeHalf.right;
      const v = arr ? arr[i] : null;
      if (v != null && Number.isFinite(v)) return v;
    }
    return baseHalf;
  };
  // Match the kerb body's tapered top (asphalt-level lip at the inner edge → ground
  // at the outer edge) so the overlay rides the top consistently. peakHeight + 6 mm
  // keeps it just above the body surface.
  const peakHeight = profile.peakHeight || 0.03;
  const innerOffset = SURFACE_LAYERS.TRACK_ASPHALT * (1 - 0.18) + peakHeight + 0.006;
  const outerOffset = SURFACE_LAYERS.TRACK_ASPHALT * (1 - 0.85) + peakHeight + 0.006;
  const groundOffsets = [];

  const kerbPts = [];
  let idx = startIdx;
  let safety = 0;
  while (safety++ < 200) {
    kerbPts.push({ p: points[idx], nm: normals[idx], idx });
    if (idx === endIdx) break;
    idx = (idx + 1) % n;
  }
  if (kerbPts.length < 2) return null;

  // Clip the overlay to the full-width body, leaving the solid-white tapered ends
  // (the last endTaperLength arc-metres at each end) bare — the rubber only builds up
  // on the striped body, and this keeps the sheet from overhanging the collapsing tip.
  const taperLen = profile.endTaperLength || 0;
  if (taperLen > 0 && kerbPts.length > 3) {
    const cum = [0];
    for (let i = 1; i < kerbPts.length; i++) {
      const dx = kerbPts[i].p.x - kerbPts[i - 1].p.x, dz = kerbPts[i].p.z - kerbPts[i - 1].p.z;
      cum.push(cum[i - 1] + Math.hypot(dx, dz));
    }
    const total = cum[cum.length - 1];
    const tl = Math.min(taperLen, total * 0.45);
    const body = kerbPts.filter((_, i) => Math.min(cum[i], total - cum[i]) >= tl - 1e-3);
    if (body.length >= 2) { kerbPts.length = 0; kerbPts.push(...body); }
  }

  const nPts = kerbPts.length;
  const vertices = [];
  const uvs = [];
  const indices = [];
  const cumDist = [0];
  for (let i = 1; i < nPts; i++) {
    const dx = kerbPts[i].p.x - kerbPts[i - 1].p.x;
    const dz = kerbPts[i].p.z - kerbPts[i - 1].p.z;
    cumDist.push(cumDist[i - 1] + Math.sqrt(dx * dx + dz * dz));
  }
  for (let i = 0; i < nPts; i++) {
    const { p, nm } = kerbPts[i];
    const halfW = halfWAt(kerbPts[i].idx);
    const innerEdge = halfW + width * 0.18;
    const outerEdge = halfW + width * 0.85;
    const vAlong = cumDist[i] / 4.0;
    const innerX = p.x + nm.nx * innerEdge * side;
    const innerZ = p.z + nm.nz * innerEdge * side;
    const outerX = p.x + nm.nx * outerEdge * side;
    const outerZ = p.z + nm.nz * outerEdge * side;
    // Ride just above the kerb's tapered top, sampling the same ground the body does.
    const baseInner = elevAt ? (elevAt(innerX, innerZ) ?? (p.y || 0)) : (p.y || 0);
    const baseOuter = elevAt ? (elevAt(outerX, outerZ) ?? (p.y || 0)) : (p.y || 0);
    vertices.push(innerX, innerZ, baseInner + innerOffset, outerX, outerZ, baseOuter + outerOffset);
    uvs.push(0, vAlong, 1, vAlong);
    groundOffsets.push(innerOffset, outerOffset);
  }
  for (let i = 0; i < nPts - 1; i++) {
    const tl = i * 2, tr = tl + 1, bl = tl + 2, br = tl + 3;
    indices.push(tl, bl, tr, tr, bl, br);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.MeshBasicMaterial({
    map: getKerbRubberOverlayTexture(),
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -6,
    polygonOffsetUnits: -6,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 3.5;
  mesh.userData.terrainDrapeOffsets = groundOffsets;
  mesh.userData.kerbDrapeToGround = !!drape;
  return mesh;
}

let _kerbNormalMap = null;
function getKerbNormalMap() {
  if (_kerbNormalMap) return _kerbNormalMap;
  const nw = 128, nh = 256;
  const canvas = document.createElement('canvas');
  canvas.width = nw; canvas.height = nh;
  const ctx = canvas.getContext('2d');
  const imgData = ctx.createImageData(nw, nh);
  const data = imgData.data;
  const rng = seededRng(1337);
  for (let i = 0; i < nw * nh; i++) {
    const nx = (rng() - 0.5) * 0.4;
    const ny = (rng() - 0.5) * 0.4;
    const nz = Math.sqrt(Math.max(0.01, 1 - nx * nx - ny * ny));
    const o = i * 4;
    data[o    ] = Math.round((nx * 0.5 + 0.5) * 255);
    data[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
    data[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    data[o + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  _kerbNormalMap = new THREE.CanvasTexture(canvas);
  _kerbNormalMap.wrapS = THREE.RepeatWrapping;
  _kerbNormalMap.wrapT = THREE.RepeatWrapping;
  return _kerbNormalMap;
}

// Solid-colour kerb material for the tapered end wedges (no stripe map). Matches the
// striped material's surface params/normal map so the wedge reads as the same kerb,
// just painted plain. Cached per colour.
const _solidKerbMatCache = new Map();
function getSolidKerbMaterial(hexColor) {
  if (_solidKerbMatCache.has(hexColor)) return _solidKerbMatCache.get(hexColor);
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(hexColor),
    normalMap: getKerbNormalMap(),
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.88,
    metalness: 0,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  _solidKerbMatCache.set(hexColor, mat);
  return mat;
}

// ---------------------------------------------------------------------------
// Stage 4: Geometry building
// ---------------------------------------------------------------------------

/**
 * Build the Three.js mesh for one kerb zone.
 *
 * Flat types (FLAT, STANDARD, AGGRESSIVE, EXIT): sweep the FLAT_CROSS section —
 * a short inner ramp, a flat top, and a vertical outer face — so the kerb has a
 * real (if low) solid profile rather than a paper-thin ribbon. The underside sits
 * flush on the track, so there's no hollow "tent" to see through.
 *
 * SAUSAGE: 8-column profiled cross-section with a hump shape.
 *
 * End skirts: profiles that set `endRampLength` (the taller SAUSAGE / AGGRESSIVE
 * kerbs) get a sloped lead-in/lead-out ramp prepended/appended to the sweep. Each
 * ramp lifts the cross-section from the ground up to full height just before the
 * kerb starts and back down just after it ends, closing the otherwise-open ends so
 * the kerb reads as a solid wedge instead of a floating ribbon.
 *
 * UV V-axis is keyed to cumulative metres / tileLengthMeters so one texture tile
 * covers a fixed real-world distance, giving consistent stripe width regardless of
 * corner arc length.
 */
function buildKerbMesh(zone, points, normals, profile, material) {
  const n = points.length;
  const { width, peakHeight, shape, tileLengthMeters } = profile;
  const { startIdx, endIdx, side } = zone;
  const useProfile = shape === 'hump';        // only SAUSAGE gets a hump cross-section
  const cross = useProfile ? null : (profile.crossSection || FLAT_CROSS);
  const nCols = useProfile ? N_COLS_PROFILE : cross.length;

  // Collect track points (with their centerline index) for this zone.
  const kerbPts = [];
  let idx = startIdx;
  let safety = 0;
  while (safety++ < 200) {
    kerbPts.push({ p: points[idx], nm: normals[idx], idx });
    if (idx === endIdx) break;
    idx = (idx + 1) % n;
  }
  if (kerbPts.length < 2) return null;

  // Build the list of "stations" the cross-section sweeps over. Two mutually-exclusive
  // end treatments:
  //   • endTaperLength — the Silverstone long triangle. The taper is carved from WITHIN
  //     the kerb's own length: over the last `endTaperLength` arc-metres at each end both
  //     the height AND width ramp to a point. Because it rides the real (curved) station
  //     path, the taper stays glued to the track edge on corner exits instead of flying
  //     off a straight tangent extrapolation.
  //   • endRampLength — a short height-only skirt (sausage/aggressive) extended a few
  //     stations PAST each end along the tangent, lifting the section off the ground so
  //     the open end reads as a solid wedge. Keeps full width.
  const taperLen = profile.endTaperLength || 0;
  const taperWidth = taperLen > 0;
  let stations;
  if (taperWidth) {
    const cum = [0];
    for (let i = 1; i < kerbPts.length; i++) {
      const dx = kerbPts[i].p.x - kerbPts[i - 1].p.x, dz = kerbPts[i].p.z - kerbPts[i - 1].p.z;
      cum.push(cum[i - 1] + Math.hypot(dx, dz));
    }
    const total = cum[cum.length - 1];
    const tl = Math.min(taperLen, total * 0.45);   // keep a full-width sliver on short kerbs
    stations = kerbPts.map((kp, i) => {
      const distEnd = Math.min(cum[i], total - cum[i]);
      const s = tl > 0 ? Math.max(0, Math.min(1, distEnd / tl)) : 1;
      return { p: kp.p, nm: kp.nm, idx: kp.idx, heightScale: s, widthScale: s };
    });
  } else {
    stations = kerbPts.map((kp) => ({ p: kp.p, nm: kp.nm, idx: kp.idx, heightScale: 1, widthScale: 1 }));
    const rampLen = profile.endRampLength || 0;
    if (rampLen > 0) {
      const RAMP_STEPS = 4;
      const unitTangent = (from, to) => {
        const dx = to.x - from.x, dz = to.z - from.z;
        const len = Math.hypot(dx, dz) || 1;
        return { tx: dx / len, tz: dz / len };
      };
      const head = kerbPts[0];
      const tIn = unitTangent(kerbPts[1].p, head.p);
      const leadIn = [];
      for (let r = RAMP_STEPS; r >= 1; r--) {
        leadIn.push({
          p: { x: head.p.x + tIn.tx * (r / RAMP_STEPS) * rampLen, z: head.p.z + tIn.tz * (r / RAMP_STEPS) * rampLen, y: head.p.y },
          nm: head.nm, idx: head.idx, heightScale: 1 - r / RAMP_STEPS, widthScale: 1,
        });
      }
      const tail = kerbPts[kerbPts.length - 1];
      const tOut = unitTangent(kerbPts[kerbPts.length - 2].p, tail.p);
      const leadOut = [];
      for (let r = 1; r <= RAMP_STEPS; r++) {
        leadOut.push({
          p: { x: tail.p.x + tOut.tx * (r / RAMP_STEPS) * rampLen, z: tail.p.z + tOut.tz * (r / RAMP_STEPS) * rampLen, y: tail.p.y },
          nm: tail.nm, idx: tail.idx, heightScale: 1 - r / RAMP_STEPS, widthScale: 1,
        });
      }
      stations.unshift(...leadIn);
      stations.push(...leadOut);
    }
  }

  const nPts = stations.length;
  const vertices = [];
  const uvs = [];
  const indices = [];

  // Cumulative distance along the swept stations — drives UV V so stripes keep a
  // consistent real-world width and flow continuously across the end ramps.
  const cumDist = [0];
  for (let i = 1; i < nPts; i++) {
    const dx = stations[i].p.x - stations[i - 1].p.x;
    const dz = stations[i].p.z - stations[i - 1].p.z;
    cumDist.push(cumDist[i - 1] + Math.sqrt(dx * dx + dz * dz));
  }

  // Inner kerb edge sits on the actual track edge (white line). For variable-width
  // tracks the edge offset varies per centerline index (edgeHalf.left/right), so the
  // kerb follows the real edge instead of a constant half-width. Authored pit kerbs
  // keep their traced baseOffset; everything else falls back to trackWidth/2.
  const edgeHalf = this?.edgeHalf || null;
  const baseHalf = zone.baseOffset ?? (this?.trackWidth ?? 14) / 2;
  const halfWForStation = (st) => {
    if (zone.baseOffset != null) return zone.baseOffset;
    if (edgeHalf) {
      const arr = side > 0 ? edgeHalf.left : edgeHalf.right;
      const v = arr ? arr[st.idx] : null;
      if (v != null && Number.isFinite(v)) return v;
    }
    return baseHalf;
  };
  // Per-vertex terrain sampler (track coords) so the kerb sits on the real ground —
  // like the surrounding runoff/grass — instead of the flat centerline elevation.
  const elevAt = this?.elevAt || null;
  // Height above the ground tapers across the kerb width: the inner edge meets the
  // track asphalt surface (TRACK_ASPHALT) and the outer edge sits down on the
  // grass/runoff (ground level). Replaces the old flat BASE_LIFT that left the
  // outer lip hovering over the lower ground beside the track. Stored per vertex so
  // surveyed tracks can re-drape onto getElevationAt without losing the profile.
  const groundOffsets = [];

  for (let i = 0; i < nPts; i++) {
    const { p, nm, heightScale, widthScale = 1 } = stations[i];
    const halfW = halfWForStation(stations[i]);
    // V UV: metres along kerb divided by tile length → wraps naturally via RepeatWrapping
    const vAlong = cumDist[i] / tileLengthMeters;

    for (let c = 0; c < nCols; c++) {
      // frac = lateral position (0 = inner/track edge, 1 = outer); profileShape = the
      // raised section height above the ground. SAUSAGE walks uniform columns through
      // its hump; flat kerbs sweep FLAT_CROSS. heightScale tapers the section to the
      // ground over the end ramps.
      let frac, profileShape;
      if (useProfile) {
        frac = c / (nCols - 1);
        profileShape = sampleHeight(frac, profile);
      } else {
        frac = cross[c][0];
        profileShape = cross[c][1] * peakHeight;
      }
      // widthScale collapses the cross-section toward the inner (track-edge) line at the
      // tapered ends, so the outer columns converge to a point → the long-triangle terminus.
      const lateralDist = halfW + width * frac * widthScale;

      const wx = p.x + nm.nx * lateralDist * side;
      const wz = p.z + nm.nz * lateralDist * side;

      // Asphalt-level lip at the inner edge → ground at the outer edge, plus the
      // (skirt-scaled) raised profile on top.
      const groundOffset = SURFACE_LAYERS.TRACK_ASPHALT * (1 - frac) + profileShape * heightScale;
      const baseY = elevAt ? (elevAt(wx, wz) ?? (p.y || 0)) : (p.y || 0);
      groundOffsets.push(groundOffset);

      // Buffer order: (world_x, world_z, elevation) — rotateX(-π/2) maps to Three.js Y-up
      vertices.push(wx, wz, baseY + groundOffset);
      uvs.push(frac, vAlong);
    }
  }

  for (let i = 0; i < nPts - 1; i++) {
    for (let c = 0; c < nCols - 1; c++) {
      const tl = i * nCols + c;
      const tr = tl + 1;
      const bl = tl + nCols;
      const br = bl + 1;
      indices.push(tl, bl, tr);
      indices.push(tr, bl, br);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.rotateX(-Math.PI / 2);

  // The long-triangle tapers render in SOLID white (the kerb's c1), not the stripe
  // pattern — real Silverstone kerbs fade to a plain painted point. Split the index
  // buffer into three contiguous material groups: [lead-in wedge | striped body |
  // lead-out wedge]. Stations run lead-in → body → lead-out, so the full-width body
  // is a single contiguous slice bounded by the first/last full-width station.
  let meshMaterial = material;
  if (taperWidth) {
    // The tapered ends render SOLID white (c1); the full-width body keeps the stripe
    // pattern. Find the contiguous full-width body span from the station widthScales
    // and split the index buffer into [lead-in wedge | striped body | lead-out wedge].
    let firstFull = 0;
    while (firstFull < nPts && stations[firstFull].widthScale < 0.999) firstFull++;
    let lastFull = nPts - 1;
    while (lastFull > 0 && stations[lastFull].widthScale < 0.999) lastFull--;
    const idxPerRow = (nCols - 1) * 6;
    const totalRows = nPts - 1;
    const leadInRows = Math.max(0, Math.min(firstFull, totalRows));
    const leadOutRows = Math.max(0, Math.min(totalRows - lastFull, totalRows - leadInRows));
    const bodyRows = Math.max(0, totalRows - leadInRows - leadOutRows);
    geo.clearGroups();
    if (leadInRows) geo.addGroup(0, leadInRows * idxPerRow, 1);
    if (bodyRows) geo.addGroup(leadInRows * idxPerRow, bodyRows * idxPerRow, 0);
    if (leadOutRows) geo.addGroup((leadInRows + bodyRows) * idxPerRow, leadOutRows * idxPerRow, 1);
    meshMaterial = [material, getSolidKerbMaterial(profile.stripeTex.c1)];
  }

  const mesh = new THREE.Mesh(geo, meshMaterial);
  mesh.receiveShadow = true;
  mesh.renderOrder = 3;
  mesh.userData.kerbType = zone.kerbType;
  mesh.userData.kerbZoneType = zone.zoneType;
  // Per-vertex height-above-ground + opt-in flag so the Track can re-drape this
  // kerb onto getElevationAt once the elevation field exists (see track.js).
  mesh.userData.terrainDrapeOffsets = groundOffsets;
  mesh.userData.kerbDrapeToGround = !!(this?.drape);
  return mesh;
}

// ---------------------------------------------------------------------------
// Stage 4b: Physics polygon volumes
// ---------------------------------------------------------------------------

/**
 * Generate a flat 2D polygon (XZ plane) representing the physical kerb footprint.
 * Used by surface-detection instead of distanceToEdge < 1.5.
 */
function buildKerbVolume(zone, points, normals, profile, trackWidth, edgeHalf = null) {
  const n = points.length;
  const { startIdx, endIdx, side } = zone;
  const { width } = profile;
  const baseHalf = zone.baseOffset ?? trackWidth / 2;
  // Follow the actual (variable-width) track edge per centerline index, matching the
  // rendered kerb mesh; fall back to the constant half-width off-survey / for pit kerbs.
  const halfWAt = (i) => {
    if (zone.baseOffset != null) return zone.baseOffset;
    if (edgeHalf) {
      const arr = side > 0 ? edgeHalf.left : edgeHalf.right;
      const v = arr ? arr[i] : null;
      if (v != null && Number.isFinite(v)) return v;
    }
    return baseHalf;
  };

  const outerPts = [];
  const innerPts = [];

  let idx = startIdx;
  let safety = 0;
  while (safety++ < 200) {
    const p = points[idx];
    const nm = normals[idx];

    const innerDist = halfWAt(idx);
    const outerDist = innerDist + width;

    innerPts.push({ x: p.x + nm.nx * innerDist * side, z: p.z + nm.nz * innerDist * side });
    outerPts.push({ x: p.x + nm.nx * outerDist * side, z: p.z + nm.nz * outerDist * side });

    if (idx === endIdx) break;
    idx = (idx + 1) % n;
  }

  // Polygon: inner edge forward + outer edge backward
  const polygon = [...innerPts, ...outerPts.reverse()];
  return {
    polygon,
    kerbType: zone.kerbType,
    zoneType: zone.zoneType,
    profile,
  };
}

// ---------------------------------------------------------------------------
// Stage 6: AI metadata
// ---------------------------------------------------------------------------

function buildKerbAIMetadata(zone, kerbType, profile) {
  const { speed, isChicane, cutRisk, barrierDist, maxCurvature, zoneType } = zone;

  // How dangerous is it for AI to use this kerb
  const kerbRisk = kerbType === KERB_TYPE.SAUSAGE ? 0.85
    : kerbType === KERB_TYPE.AGGRESSIVE ? 0.65
    : kerbType === KERB_TYPE.FLAT ? 0.20
    : kerbType === KERB_TYPE.EXIT ? 0.25
    : 0.40; // STANDARD

  // Whether AI can ride it without serious consequence
  const rideable = kerbType !== KERB_TYPE.SAUSAGE && kerbType !== KERB_TYPE.NONE;

  // Risk of car getting launched / destabilized
  const launchRisk = kerbType === KERB_TYPE.SAUSAGE ? 0.80
    : kerbType === KERB_TYPE.AGGRESSIVE ? 0.45
    : profile.peakHeight > 0.06 ? 0.30
    : 0.15;

  // How aggressively AI attacks this kerb (0=avoids, 1=full attack)
  const aiAggression = kerbType === KERB_TYPE.SAUSAGE ? 0.10
    : kerbType === KERB_TYPE.NONE ? 0
    : kerbType === KERB_TYPE.FLAT ? 0.85
    : kerbType === KERB_TYPE.EXIT ? 0.70
    : 0.55; // STANDARD / AGGRESSIVE

  return {
    startIdx: zone.startIdx,
    endIdx: zone.endIdx,
    apexIdx: zone.apexIdx,
    side: zone.side,
    zoneType: zone.zoneType,
    kerbType,
    kerbRisk,
    rideable,
    launchRisk,
    aiAggression,
  };
}

// ---------------------------------------------------------------------------
// Stage 8: Physics surface query helper
// ---------------------------------------------------------------------------

function pointInPolygon(x, z, polygon) {
  let inside = false;
  const n = polygon.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i].x, zi = polygon[i].z;
    const xj = polygon[j].x, zj = polygon[j].z;
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / (zj - zi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Test a world position against all kerb volumes.
 * Returns the matching volume object, or null.
 */
export function findKerbVolumeAt(x, z, kerbVolumes) {
  if (!kerbVolumes) return null;
  for (const vol of kerbVolumes) {
    if (pointInPolygon(x, z, vol.polygon)) return vol;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * Generate all kerbs for a track.
 *
 * @param {object} inputs  - { points, normals, curvatures, speeds, corners, chicanes,
 *                             barrierColliders, runoffAreas, trackId, trackType, trackWidth }
 * @param {THREE.Group} trackGroup - Scene group to add meshes to
 * @returns {{ kerbVolumes: Array, kerbAIMetadata: Array, kerbZones: Array }}
 */
export function generateKerbs(inputs, trackGroup) {
  const {
    points, normals, curvatures, speeds, corners = [], chicanes = [],
    barrierColliders, runoffAreas, trackId, trackType, trackWidth = 14,
    elevationSampler = null,
  } = inputs;

  // Stage 1: semantic zones
  const zones = generateSemanticZones({
    points, curvatures, speeds, corners, chicanes,
    barrierColliders, runoffAreas, trackId, trackType,
  });

  // Per-type material cache (keyed by type; profile resolved with track overrides)
  const materialCache = new Map();
  function getMaterial(kerbType, prof) {
    if (materialCache.has(kerbType)) return materialCache.get(kerbType);
    const tex = createKerbTexture(prof.stripeTex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      normalMap: getKerbNormalMap(),
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.88,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    materialCache.set(kerbType, mat);
    return mat;
  }

  const kerbVolumes = [];
  const kerbAIMetadata = [];
  const kerbZones = [];

  for (const zone of zones) {
    // Stage 2: kerb type
    const kerbType = assignKerbType(zone);
    if (kerbType === KERB_TYPE.NONE) continue;

    zone.kerbType = kerbType;

    // Stage 3: profile (with per-track overrides)
    const profile = getEffectiveProfile(kerbType, trackId);
    if (!profile) continue;

    // Stage 4a: geometry — use this-binding approach for trackWidth + ground draping
    const fakeThis = { trackWidth, elevAt: elevationSampler, drape: true };
    const mesh = buildKerbMesh.call(fakeThis, zone, points, normals, profile, getMaterial(kerbType, profile));
    if (mesh) trackGroup.add(mesh);

    // Stage 4c: rubber tire-mark overlay on top of kerb
    const overlay = buildKerbRubberOverlay(zone, points, normals, profile, trackWidth, elevationSampler, true);
    if (overlay) trackGroup.add(overlay);

    // Stage 4b: physics volume
    const vol = buildKerbVolume(zone, points, normals, profile, trackWidth);
    kerbVolumes.push(vol);

    // Stage 6: AI metadata
    kerbAIMetadata.push(buildKerbAIMetadata(zone, kerbType, profile));

    kerbZones.push({ ...zone, kerbType });
  }

  console.log(`Kerbs v2: ${kerbZones.length} zones (${zones.length} semantic zones evaluated)`);
  return { kerbVolumes, kerbAIMetadata, kerbZones };
}

// ---------------------------------------------------------------------------
// Authored kerbs (KML-traced) — replaces procedural generation per-track.
// ---------------------------------------------------------------------------

const KERB_NAME_TO_TYPE = {
  flat: KERB_TYPE.FLAT,
  standard: KERB_TYPE.STANDARD,
  aggressive: KERB_TYPE.AGGRESSIVE,
  sausage: KERB_TYPE.SAUSAGE,
  exit: KERB_TYPE.EXIT,
};

function nearestCenterlineIdx(x, z, points) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < points.length; i++) {
    const dx = points[i].x - x, dz = points[i].z - z;
    const d = dx * dx + dz * dz;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/**
 * Build kerbs from authored polylines instead of the procedural pipeline.
 *
 * Each authored kerb carries a `kerbType` and a traced polyline. Only the
 * endpoints + type are authoritative: we project the first/last point onto the
 * centerline, walk the shorter arc between them, and sweep the SAME cross-section
 * builders the procedural path uses — so the kerb follows the real track edge
 * rather than the (throwaway) traced vertices. Side is inferred from which side
 * of the centerline the polyline's centroid lies, measured against the very
 * normal the builders offset along (so it can never come out mirrored).
 *
 * @param {object} inputs - { authoredKerbs, points, normals, speeds, curvatures,
 *                            barrierColliders, trackId, trackWidth }
 * @returns {{ kerbVolumes: Array, kerbAIMetadata: Array, kerbZones: Array }}
 */
export function buildAuthoredKerbs(inputs, trackGroup) {
  const {
    authoredKerbs = [], points, normals, speeds = [], curvatures = [],
    barrierColliders, trackId, trackWidth = 14, loop = true,
    honorTracedOffset = false, elevationSampler = null, drapeToGround = false,
    edgeHalf = null,
  } = inputs;
  const n = points.length;

  const materialCache = new Map();
  function getMaterial(kerbType, prof) {
    if (materialCache.has(kerbType)) return materialCache.get(kerbType);
    const tex = createKerbTexture(prof.stripeTex);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      normalMap: getKerbNormalMap(),
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughness: 0.88,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    materialCache.set(kerbType, mat);
    return mat;
  }

  const kerbVolumes = [];
  const kerbAIMetadata = [];
  const kerbZones = [];

  for (const k of authoredKerbs) {
    const kerbType = KERB_NAME_TO_TYPE[(k.kerbType || '').toLowerCase()];
    if (!kerbType || kerbType === KERB_TYPE.NONE) continue;
    const pts = k.points;
    if (!pts || pts.length < 2) continue;

    // Project endpoints → centerline indices.
    const a = nearestCenterlineIdx(pts[0].x, pts[0].z, points);
    const b = nearestCenterlineIdx(pts[pts.length - 1].x, pts[pts.length - 1].z, points);
    let startIdx, endIdx, apexIdx;
    if (loop) {
      // Closed loop: walk the shorter arc (may wrap past index 0).
      startIdx = a; endIdx = b;
      if (((b - a + n) % n) > n - ((b - a + n) % n)) { startIdx = b; endIdx = a; }
      apexIdx = (startIdx + Math.floor(((endIdx - startIdx + n) % n) / 2)) % n;
    } else {
      // Open path (pit lane): walk linearly between the endpoints, no wrap.
      startIdx = Math.min(a, b); endIdx = Math.max(a, b);
      apexIdx = startIdx + Math.floor((endIdx - startIdx) / 2);
    }

    // Side: sign of (centroid - centerline) · normal at the apex.
    let cx = 0, cz = 0;
    for (const p of pts) { cx += p.x; cz += p.z; }
    cx /= pts.length; cz /= pts.length;
    const ap = points[apexIdx], anm = normals[apexIdx];
    const dot = (cx - ap.x) * anm.nx + (cz - ap.z) * anm.nz;
    const side = dot < 0 ? -1 : 1;

    const profile = getEffectiveProfile(kerbType, trackId);
    if (!profile) continue;

    // Honor the traced lateral offset (pit kerbs): place the kerb where it was
    // drawn instead of snapping to the lane edge. Base offset = mean perpendicular
    // distance of the traced points from the centerline, centered on the kerb width.
    let baseOffset;
    if (honorTracedOffset) {
      let sum = 0;
      for (const q of pts) {
        const i = nearestCenterlineIdx(q.x, q.z, points);
        const nm = normals[i];
        sum += Math.abs((q.x - points[i].x) * nm.nx + (q.z - points[i].z) * nm.nz);
      }
      baseOffset = Math.max(0, sum / pts.length - profile.width / 2);
    }

    const zone = {
      startIdx, endIdx, apexIdx, side, baseOffset,
      zoneType: 'APEX',
      kerbType,
      speed: speeds[apexIdx] ?? 150,
      isChicane: kerbType === KERB_TYPE.SAUSAGE,
      cutRisk: 0.5,
      barrierDist: nearestBarrierDist(ap.x, ap.z, barrierColliders),
      maxCurvature: Math.abs(curvatures[apexIdx] ?? 0),
    };

    const mesh = buildKerbMesh.call({ trackWidth, elevAt: elevationSampler, drape: drapeToGround, edgeHalf }, zone, points, normals, profile, getMaterial(kerbType, profile));
    if (mesh) trackGroup.add(mesh);
    const overlay = buildKerbRubberOverlay(zone, points, normals, profile, trackWidth, elevationSampler, drapeToGround, edgeHalf);
    if (overlay) trackGroup.add(overlay);

    kerbVolumes.push(buildKerbVolume(zone, points, normals, profile, trackWidth, edgeHalf));
    kerbAIMetadata.push(buildKerbAIMetadata(zone, kerbType, profile));
    kerbZones.push({ ...zone });
  }

  console.log(`Kerbs (authored): ${kerbZones.length} kerbs placed for ${trackId}`);
  return { kerbVolumes, kerbAIMetadata, kerbZones };
}
