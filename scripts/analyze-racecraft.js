#!/usr/bin/env node
/**
 * scripts/analyze-racecraft.js — summarize racecraft signals from a telemetry
 * file to decide where to target AI improvements (overtaking + collision/spacing).
 *
 * Usage:  node scripts/analyze-racecraft.js <telemetry.json>
 *
 * Handles both formats:
 *   - browser  : { track, data: [ { t, player, ai:[...], flags } ] }
 *   - headless : { telemetry: [ { time, cars:[...] } ], events: [...] }
 *
 * Requires the racecraft instrumentation (each car row carries a `racecraft`
 * block). Files recorded before that was added report "no racecraft data".
 */
import { readFileSync } from 'node:fs';
import process from 'node:process';

const file = process.argv[2];
if (!file) {
  console.error('usage: node scripts/analyze-racecraft.js <telemetry.json>');
  process.exit(1);
}

const raw = JSON.parse(readFileSync(file, 'utf8'));

// --- normalize both formats to { t, cars:[{driver,rc,x,z,speed,damage}], player, yellow } ---
function normalize(doc) {
  if (Array.isArray(doc.data)) {
    return {
      kind: 'browser',
      track: doc.track,
      frames: doc.data.map(f => ({
        t: f.t,
        cars: (f.ai || []).map(a => ({
          driver: a.driver, rc: a.racecraft, x: a.x, z: a.z, speed: a.speed, damage: a.damage,
        })),
        player: f.player ? { x: f.player.x, z: f.player.z, speed: f.player.speed, damage: f.player.damage, nearby: f.player.nearby } : null,
        yellow: f.flags?.yellow || null,
      })),
      events: [],
    };
  }
  if (Array.isArray(doc.telemetry)) {
    return {
      kind: 'headless',
      track: doc.track,
      frames: doc.telemetry.map(s => ({
        t: s.time,
        cars: (s.cars || []).map(a => ({
          driver: a.driver, rc: a.racecraft, x: a.x, z: a.z, speed: a.speed, damage: a.damage,
        })),
        player: null,
        yellow: null,
      })),
      events: doc.events || [],
    };
  }
  console.error('Unrecognized telemetry format (no .data or .telemetry array).');
  process.exit(1);
}

const sim = normalize(raw);
const frames = sim.frames;
if (!frames.length) { console.error('No frames.'); process.exit(1); }

const hasRacecraft = frames.some(f => f.cars.some(c => c.rc));
console.log(`\n=== Racecraft analysis: ${file} ===`);
console.log(`format: ${sim.kind}  track: ${sim.track || '?'}  frames: ${frames.length}  duration: ${(frames[frames.length - 1].t - frames[0].t).toFixed(1)}s`);
if (!hasRacecraft) {
  console.log('\n⚠  No `racecraft` blocks found — re-record with the instrumented build.');
  process.exit(0);
}

// --- per-driver time-ordered sample series ---
const series = new Map(); // driver -> [{t, rc, damage}]
for (const f of frames) {
  for (const c of f.cars) {
    if (!c.rc) continue;
    if (!series.has(c.driver)) series.set(c.driver, []);
    series.get(c.driver).push({ t: f.t, rc: c.rc, damage: c.damage });
  }
}
const drivers = [...series.keys()].sort();

// ---------- 1. OVERTAKING ----------
console.log('\n--- Overtaking (state machine) ---');
console.log('driver  attempts  completed  alongside-stall  early-abort  avg-dur(s)');
let totAtt = 0, totComp = 0, totStall = 0, totAbort = 0;
for (const d of drivers) {
  const samples = series.get(d);
  const episodes = [];
  let inEp = false, along = false, comp = false, startT = 0;
  for (const s of samples) {
    const st = s.rc.state;
    if (!inEp && st && st !== 'following') { inEp = true; along = false; comp = false; startT = s.t; }
    if (inEp) {
      if (st === 'alongside') along = true;
      if (st === 'completing') comp = true;
      if (st === 'following') { episodes.push({ dur: s.t - startT, along, comp }); inEp = false; }
    }
  }
  if (inEp) episodes.push({ dur: samples[samples.length - 1].t - startT, along, comp });
  const attempts = episodes.length;
  const completed = episodes.filter(e => e.comp).length;
  const stall = episodes.filter(e => e.along && !e.comp).length;
  const abort = episodes.filter(e => !e.along && !e.comp).length;
  const avgDur = attempts ? (episodes.reduce((s, e) => s + e.dur, 0) / attempts) : 0;
  totAtt += attempts; totComp += completed; totStall += stall; totAbort += abort;
  if (attempts) console.log(`${d.padEnd(7)} ${String(attempts).padStart(8)} ${String(completed).padStart(10)} ${String(stall).padStart(16)} ${String(abort).padStart(12)} ${avgDur.toFixed(2).padStart(11)}`);
}
const rate = totAtt ? (100 * totComp / totAtt).toFixed(0) : '0';
console.log(`TOTAL   ${String(totAtt).padStart(8)} ${String(totComp).padStart(10)} ${String(totStall).padStart(16)} ${String(totAbort).padStart(12)}`);
console.log(`completion rate: ${rate}%  (alongside-stall = got side-by-side but never completed — likely failed move / contact)`);

// ---------- 2. SPACING / COLLISION AVOIDANCE ----------
console.log('\n--- Spacing & collision avoidance ---');
const NEAR = 3.0; // metres — "near-miss" gap
let alongsideFrames = 0, nearMissFrames = 0, totalCarFrames = 0;
const minGapByDriver = new Map();
for (const f of frames) {
  for (const c of f.cars) {
    if (!c.rc) continue;
    totalCarFrames++;
    if (c.rc.alongsideLeft || c.rc.alongsideRight) alongsideFrames++;
    const a = c.rc.aheadDist, b = c.rc.behindDist;
    const near = (a != null && a < NEAR) || (b != null && b < NEAR);
    if (near) nearMissFrames++;
    const g = Math.min(a == null ? Infinity : a, b == null ? Infinity : b);
    if (g < (minGapByDriver.get(c.driver) ?? Infinity)) minGapByDriver.set(c.driver, g);
  }
}
console.log(`alongside (side-by-side) frames: ${alongsideFrames} (${(100 * alongsideFrames / totalCarFrames).toFixed(1)}% of car-frames)`);
console.log(`near-miss frames (gap < ${NEAR}m): ${nearMissFrames} (${(100 * nearMissFrames / totalCarFrames).toFixed(1)}%)`);
const tightest = [...minGapByDriver.entries()].filter(([, g]) => Number.isFinite(g)).sort((a, b) => a[1] - b[1]).slice(0, 5);
if (tightest.length) console.log('tightest min-gaps: ' + tightest.map(([d, g]) => `${d} ${g.toFixed(1)}m`).join('  '));

// ---------- 3. CONTACTS (damage jumps + events) ----------
console.log('\n--- Contacts ---');
let contactCount = 0;
const haveDamage = frames.some(f => f.cars.some(c => Number.isFinite(c.damage)));
if (haveDamage) {
  for (const d of drivers) {
    const samples = series.get(d);
    let prev = null;
    for (const s of samples) {
      if (prev != null && Number.isFinite(s.damage) && s.damage - prev >= 1) {
        contactCount++;
        console.log(`  ${s.t.toFixed(1)}s  ${d}  damage ${prev}→${s.damage}`);
      }
      if (Number.isFinite(s.damage)) prev = s.damage;
    }
  }
}
// player damage jumps (browser)
if (sim.kind === 'browser') {
  let prev = null;
  for (const f of frames) {
    const dmg = f.player?.damage;
    if (prev != null && Number.isFinite(dmg) && dmg - prev >= 1) {
      contactCount++;
      console.log(`  ${f.t.toFixed(1)}s  PLAYER  damage ${prev}→${dmg}`);
    }
    if (Number.isFinite(dmg)) prev = dmg;
  }
}
const collisionEvents = sim.events.filter(e => /collision|contact/i.test(e.type || ''));
if (collisionEvents.length) console.log(`  + ${collisionEvents.length} collision events in results log`);
if (!contactCount && !collisionEvents.length) console.log('  none detected');

// ---------- 4. YELLOW FLAGS (browser) ----------
if (sim.kind === 'browser') {
  console.log('\n--- Yellow flags ---');
  const periods = [];
  let open = null;
  for (const f of frames) {
    const y = f.yellow;
    const active = !!(y && y.active);
    if (active && !open) open = { start: f.t, type: y.type, cause: y.cause, loc: y.incidentLocation };
    if (!active && open) { open.end = f.t; periods.push(open); open = null; }
  }
  if (open) { open.end = frames[frames.length - 1].t; periods.push(open); }
  if (!periods.length) console.log('  none');
  for (const p of periods) {
    console.log(`  ${p.start.toFixed(1)}–${p.end.toFixed(1)}s  ${p.type || '?'}  cause=${p.cause || '?'}` +
      (p.loc ? `  @(${p.loc.x},${p.loc.z})` : ''));
  }
}

// ---------- 5. AI AROUND THE PLAYER (browser) ----------
if (sim.kind === 'browser') {
  console.log('\n--- AI around the player ---');
  const sides = { ahead: 0, behind: 0, left: 0, right: 0 };
  let targetingPlayer = 0, crowdFrames = 0, withNearby = 0;
  const CROWD = 5.0;
  let minDist = Infinity, minAt = null, minDriver = null;
  for (const f of frames) {
    const n = f.player?.nearby;
    if (!n) continue;
    withNearby++;
    if (sides[n.side] != null) sides[n.side]++;
    if (n.targetingPlayer) targetingPlayer++;
    if (n.dist < CROWD) crowdFrames++;
    if (n.dist < minDist) { minDist = n.dist; minAt = f.t; minDriver = n.driver; }
  }
  if (!withNearby) {
    console.log('  no player.nearby data (older build or no AI cars)');
  } else {
    console.log(`  nearest-AI side split: ahead ${sides.ahead}  behind ${sides.behind}  left ${sides.left}  right ${sides.right}`);
    console.log(`  frames AI within ${CROWD}m of you: ${crowdFrames} (${(100 * crowdFrames / withNearby).toFixed(1)}%)`);
    console.log(`  frames an AI was actively overtaking you: ${targetingPlayer}`);
    if (Number.isFinite(minDist)) console.log(`  closest approach: ${minDist.toFixed(1)}m by ${minDriver} at ${minAt.toFixed(1)}s`);
  }
}

console.log('');
