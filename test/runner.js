#!/usr/bin/env node
/**
 * Test Runner - CLI for AI behavior testing
 * 
 * Usage:
 *   node test/runner.js                           # Run all tests
 *   node test/runner.js overtaking/defensive      # Run specific test
 *   node test/runner.js --output results.json      # Save JSON report
 *   node test/runner.js --track monza overtaking/* # Run on specific track
 */

import { readdir, stat } from 'fs/promises';
import { join, relative, dirname } from 'path';
import { fileURLToPath } from 'url';
import { DeterministicSimulator } from './deterministic-sim.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ANSI colors for terminal output
const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
};

function colorize(text, color) {
  return `${colors[color]}${text}${colors.reset}`;
}

async function findTestFiles(dir, pattern = null) {
  const files = [];
  const entries = await readdir(dir, { withFileTypes: true });
  
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await findTestFiles(fullPath, pattern));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      const relPath = relative(join(__dirname, 'scenarios'), fullPath);
      if (!pattern || relPath.includes(pattern) || entry.name.includes(pattern)) {
        files.push(fullPath);
      }
    }
  }
  
  return files.sort();
}

async function loadScenario(filePath) {
  try {
    const module = await import(filePath);
    const scenario = module.default;
    
    if (!scenario) {
      throw new Error('No default export found');
    }
    
    // If it's a builder, build it
    if (typeof scenario.build === 'function') {
      return scenario.build();
    }
    
    return scenario;
  } catch (e) {
    throw new Error(`Failed to load ${filePath}: ${e.message}`);
  }
}

async function runScenario(scenario, options = {}) {
  const startTime = Date.now();
  
  // Override track if specified
  if (options.track) {
    scenario.track = options.track;
  }
  
  // Create simulator
  const sim = new DeterministicSimulator(scenario.track, {
    aiCount: scenario.cars.length,
    maxTime: scenario.maxTime || scenario.duration || 10,
    deterministic: scenario.deterministic !== false,
    seed: scenario.seed || 12345,
    scenario: scenario,
    weather: scenario.weather || 'clear',
    damageMode: 'none',
    benchmarkMode: false,
  });
  
  await sim.init();
  
  // Run simulation
  const results = await sim.run();
  
  // Evaluate assertions
  const assertionResults = [];
  let allPassed = true;
  
  for (let i = 0; i < scenario.assertions.length; i++) {
    const assertion = scenario.assertions[i];
    const description = assertion.description || `Assertion ${i + 1}`;
    
    try {
      const context = {
        game: sim,
        cars: sim.aiDrivers,
        positions: sim.racePositions,
        events: sim.events,
        results: results.results,
        telemetry: results.telemetry,
        time: sim.time,
        aiStateHistory: results.aiStateHistory,
      };
      
      const passed = await assertion(context);
      assertionResults.push({
        description,
        passed: !!passed,
        actual: passed,
      });
      
      if (!passed) allPassed = false;
    } catch (e) {
      assertionResults.push({
        description,
        passed: false,
        error: e.message,
      });
      allPassed = false;
    }
  }
  
  const duration = (Date.now() - startTime) / 1000;
  
  return {
    name: scenario.name,
    description: scenario.description,
    file: scenario.file,
    track: scenario.track,
    passed: allPassed,
    duration: sim.time,
    realDuration: duration,
    assertions: assertionResults,
    checkpointResults: results.checkpointResults || [],
    results: results.results,
    events: results.events,
    seed: results.seed,
    telemetry: results.telemetry,
    aiStateHistory: results.aiStateHistory,
    barriers: results.barriers,
  };
}

function printScenarioResult(result, verbose = false) {
  const status = result.passed ? colorize('✓', 'green') : colorize('✗', 'red');
  const name = colorize(result.name, 'bright');
  
  console.log(`\n${status} ${name}`);
  if (result.description) {
    console.log(`  ${colorize(result.description, 'gray')}`);
  }
  console.log(`  ${colorize(`Track: ${result.track}, Duration: ${result.duration.toFixed(1)}s, Seed: ${result.seed}`, 'gray')}`);
  
  if (result.results && result.results.length > 0) {
    console.log(`  ${colorize('Cars:', 'cyan')}`);
    for (const r of result.results) {
      const pos = r.position ? `P${r.position}` : '-';
      const speed = r.maxSpeed ? `${r.maxSpeed.toFixed(0)} km/h` : '-';
      console.log(`    ${r.driver}: ${pos}, ${speed} max`);
    }
  }
  
  console.log(`  ${colorize('Assertions:', 'cyan')}`);
  for (const assertion of result.assertions) {
    const sym = assertion.passed ? colorize('✓', 'green') : colorize('✗', 'red');
    console.log(`    ${sym} ${assertion.description}`);
    if (!assertion.passed && assertion.error) {
      console.log(`      ${colorize(`Error: ${assertion.error}`, 'red')}`);
    }
  }
  
  if (result.checkpointResults && result.checkpointResults.length > 0) {
    console.log(`  ${colorize('Checkpoints:', 'cyan')}`);
    for (const cp of result.checkpointResults) {
      const sym = cp.passed ? colorize('✓', 'green') : colorize('✗', 'red');
      console.log(`    ${sym} ${cp.description} ${colorize(`(@ ${cp.time.toFixed(1)}s)`, 'gray')}`);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  
  // Parse args
  const options = {
    output: null,
    track: null,
    verbose: false,
    pattern: null,
  };
  
  const patterns = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--output' || arg === '-o') {
      options.output = args[++i];
    } else if (arg === '--track' || arg === '-t') {
      options.track = args[++i];
    } else if (arg === '--verbose' || arg === '-v') {
      options.verbose = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(`
AI Behavior Test Runner

Usage:
  node test/runner.js [pattern] [options]

Arguments:
  pattern              Test file pattern to match (e.g., "overtaking", "defensive")

Options:
  --output, -o FILE    Write JSON report to file
  --track, -t TRACK    Override track for all tests
  --verbose, -v        Verbose output
  --help, -h           Show this help
      `);
      process.exit(0);
    } else if (!arg.startsWith('-')) {
      patterns.push(arg);
    }
  }
  
  const pattern = patterns[0] || null;
  
  // Find test files
  const scenariosDir = join(__dirname, 'scenarios');
  const testFiles = await findTestFiles(scenariosDir, pattern);
  
  if (testFiles.length === 0) {
    console.log(colorize('No test files found', 'yellow'));
    process.exit(1);
  }
  
  console.log(colorize(`\nRunning ${testFiles.length} scenario(s)...\n`, 'bright'));
  
  const results = [];
  let passed = 0;
  let failed = 0;
  
  for (const file of testFiles) {
    const relPath = relative(scenariosDir, file).replace(/\.js$/, '');
    
    try {
      const scenario = await loadScenario(file);
      scenario.file = relPath;
      
      const result = await runScenario(scenario, options);
      results.push(result);
      
      printScenarioResult(result, options.verbose);
      
      if (result.passed) {
        passed++;
      } else {
        failed++;
      }
    } catch (e) {
      console.log(`\n${colorize('✗', 'red')} ${colorize(relPath, 'bright')}`);
      console.log(`  ${colorize(`Error: ${e.message}`, 'red')}`);
      if (options.verbose) {
        console.log(`  ${colorize(e.stack, 'gray')}`);
      }
      failed++;
      results.push({
        name: relPath,
        file: relPath,
        passed: false,
        error: e.message,
      });
    }
  }
  
  // Summary
  console.log(`\n${colorize('─'.repeat(60), 'gray')}`);
  const total = passed + failed;
  const summary = `${passed} passed, ${failed} failed`;
  const summaryColor = failed === 0 ? 'green' : 'red';
  console.log(`\n${colorize(summary, summaryColor)} (${total} total)\n`);
  
  // Write JSON report if requested
  if (options.output) {
    const fs = await import('fs');
    const report = {
      summary: { passed, failed, total },
      results,
      timestamp: new Date().toISOString(),
    };
    fs.writeFileSync(options.output, JSON.stringify(report, null, 2));
    console.log(colorize(`Report written to ${options.output}`, 'cyan'));
    console.log(colorize(`View replay: open test/replay-viewer.html and load ${options.output}`, 'cyan'));
  }
  
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(e => {
  console.error(colorize(`Fatal error: ${e.message}`, 'red'));
  console.error(e.stack);
  process.exit(1);
});
