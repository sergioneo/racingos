#!/usr/bin/env node
/**
 * scripts/harm-metrics.js — aggregate real START HARM across headless result
 * files, instead of contact-frame counts. Measures what actually ruins a race:
 * DNFs, damage gained in the first 25s, distinct collision events (deduped by
 * car-pair within a window), and peak contact speed.
 *
 * Usage: node scripts/harm-metrics.js run1.json run2.json ...
 */
import { readFileSync } from 'node:fs';
import process from 'node:process';

const files = process.argv.slice(2);
if (!files.length) { console.error('usage: node scripts/harm-metrics.js <result.json>...'); process.exit(1); }

function harm(r) {
  const res = r.results || [];
  const dnf = res.filter(x => x.dnf);
  const finalDmg = res.map(x => x.damage || 0);

  // damage gained in the first 25s (from telemetry deltas)
  const first = {}, last = {};
  for (const s of (r.telemetry || [])) {
    if (s.time > 25) continue;
    for (const c of (s.cars || [])) {
      if (!(c.driver in first)) first[c.driver] = c.damage || 0;
      last[c.driver] = c.damage || 0;
    }
  }
  let dmg25 = 0;
  for (const d in first) dmg25 += Math.max(0, (last[d] - first[d]));

  // distinct collision events in first 25s: dedup by sorted car-pair within 1.5s
  const details = [];
  for (const x of res) for (const c of (x.carCollisionDetails || [])) {
    if (c.time < 25) details.push({ a: x.driver, b: c.otherDriver || '?', t: c.time, s: c.speed || 0 });
  }
  details.sort((p, q) => p.t - q.t);
  const open = []; let distinct = 0, maxS = 0;
  for (const c of details) {
    const key = [c.a, c.b].sort().join('|');
    maxS = Math.max(maxS, c.s);
    const e = open.find(o => o.key === key && c.t - o.t < 1.5);
    if (e) e.t = c.t; else { open.push({ key, t: c.t }); distinct++; }
  }
  return {
    dnf: dnf.length,
    dnfReasons: dnf.map(x => `${x.driver}:${x.dnfReason}`),
    dmg25: Math.round(dmg25),
    maxFinalDmg: Math.max(0, ...finalDmg),
    totalFinalDmg: finalDmg.reduce((a, b) => a + b, 0),
    distinct25: distinct,
    maxContactSpeed: Math.round(maxS),
  };
}

const agg = { dnf: [], dmg25: [], distinct25: [], maxFinalDmg: [], totalFinalDmg: [], maxContactSpeed: [] };
for (const f of files) {
  const h = harm(JSON.parse(readFileSync(f, 'utf8')));
  for (const k of Object.keys(agg)) agg[k].push(h[k]);
  console.log(`${f.split('/').pop()}: DNF=${h.dnf} dmg(first25s)=${h.dmg25} distinctColl=${h.distinct25} maxFinalDmg=${h.maxFinalDmg} maxContactSpd=${h.maxContactSpeed}`
    + (h.dnfReasons.length ? `  [${h.dnfReasons.join(', ')}]` : ''));
}
const avg = (x) => (x.reduce((a, b) => a + b, 0) / x.length).toFixed(1);
console.log('\nAVG  DNF=' + avg(agg.dnf) + '  dmg25=' + avg(agg.dmg25) + '  distinctColl25=' + avg(agg.distinct25)
  + '  maxFinalDmg=' + avg(agg.maxFinalDmg) + '  totalFinalDmg=' + avg(agg.totalFinalDmg) + '  maxContactSpd=' + avg(agg.maxContactSpeed));
