#!/usr/bin/env node
/**
 * ERS economy harness — measures battery state-of-charge over a multi-lap clean
 * run in the REAL sim (physics + AI + track geometry), per track. This is the
 * cross-track validation for the 2026 energy economy: it reports per-lap SOC
 * (end + min), per-lap deploy/harvest energy, and the steady-state band.
 *
 * Usage:
 *   node scripts/measure-ers-economy.js --track miami --laps 10
 *   node scripts/measure-ers-economy.js                 # default track set, 10 laps
 *
 * Default track set spans the duty-cycle extremes: Miami/Monza (deploy-hungry,
 * long straights), Monaco (harvest-rich, heavy braking), Silverstone (high-speed
 * flow). A sane economy must keep MEDIUM out of permanent clipping on all of them.
 */
import { DeterministicSimulator } from '../test/deterministic-sim.js';

const DEFAULT_TRACKS = ['miami', 'monza', 'monaco', 'silverstone'];

function parseArgs(argv) {
  const o = { track: null, laps: 10, seed: 12345 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--track') o.track = argv[++i];
    else if (argv[i] === '--laps') o.laps = parseInt(argv[++i], 10);
    else if (argv[i] === '--seed') o.seed = parseInt(argv[++i], 10);
  }
  return o;
}

// Sim that samples ERS state alongside the normal AI-state capture.
class EconomySim extends DeterministicSimulator {
  captureAIState() {
    super.captureAIState();
    const last = this.aiStateHistory[this.aiStateHistory.length - 1];
    if (!last) return;
    last.cars.forEach((c, i) => {
      const p = this.aiDrivers[i].physics;
      c.soc = p.getBatteryPercent();
      c.deployKW = p.ersDeployKW || 0;
      c.harvestKW = p.ersHarvestKW || 0;
      c.deployMode = p.deployMode;
      c.lapCount = this.aiDrivers[i].lapCount;
    });
  }
}

async function measureTrack(track, laps, seed) {
  const sim = new EconomySim(track, {
    aiCount: 1,
    maxLaps: laps + 1,            // +1: lap 0 is the rolling start, discard it
    maxTime: laps * 200 + 120,
    gameMode: 'race',
    deterministic: true,
    seed,
    weather: 'clear',
    damageMode: 'none',
    benchmarkMode: false,
  });
  await sim.init();
  await sim.run();

  // Bucket samples by lap. dt between captures = 5 frames * timestep.
  const dt = 5 * (sim.options.timestep || 1 / 60);
  const byLap = new Map();
  for (const state of sim.aiStateHistory) {
    const c = state.cars[0];
    if (!c || c.soc == null) continue;
    if (!byLap.has(c.lapCount)) byLap.set(c.lapCount, []);
    byLap.get(c.lapCount).push(c);
  }

  const rows = [];
  for (const lap of [...byLap.keys()].sort((a, b) => a - b)) {
    if (lap === 0) continue; // discard rolling-start lap
    const s = byLap.get(lap);
    const socEnd = s[s.length - 1].soc;
    const socMin = Math.min(...s.map(x => x.soc));
    const deployKWh = s.reduce((a, x) => a + x.deployKW * dt, 0) / 3600;
    const harvestKWh = s.reduce((a, x) => a + x.harvestKW * dt, 0) / 3600;
    const clipFrac = s.filter(x => x.soc < 15).length / s.length;
    rows.push({ lap, socEnd, socMin, deployKWh, harvestKWh, clipFrac });
  }
  return rows;
}

(async () => {
  const args = parseArgs(process.argv.slice(2));
  const tracks = args.track ? [args.track] : DEFAULT_TRACKS;
  console.log(`\nERS economy — ${args.laps} laps, seed ${args.seed}\n`);
  for (const track of tracks) {
    let rows;
    try {
      rows = await measureTrack(track, args.laps, args.seed);
    } catch (e) {
      console.log(`${track}: ERROR ${e.message}`);
      continue;
    }
    console.log(`=== ${track.toUpperCase()} ===`);
    console.log('  lap | SOC end | SOC min | deploy kWh | harvest kWh | %clip');
    for (const r of rows) {
      console.log(
        `  ${String(r.lap).padStart(3)} | ${r.socEnd.toFixed(1).padStart(6)}% | ${r.socMin.toFixed(1).padStart(6)}% | ` +
        `${r.deployKWh.toFixed(2).padStart(9)} | ${r.harvestKWh.toFixed(2).padStart(10)} | ${(r.clipFrac * 100).toFixed(0).padStart(3)}%`
      );
    }
    if (rows.length >= 2) {
      const last = rows[rows.length - 1];
      const prev = rows[rows.length - 2];
      const drift = Math.abs(last.socEnd - prev.socEnd);
      console.log(`  -> steady SOC ~${last.socEnd.toFixed(0)}% (drift ${drift.toFixed(1)}%/lap), final-lap min ${last.socMin.toFixed(0)}%\n`);
    } else {
      console.log('  (insufficient laps captured)\n');
    }
  }
})();
