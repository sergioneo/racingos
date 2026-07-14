import { readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const WARN_LIMIT = 1000;
const FAIL_LIMIT = 1500;
const ROOT = process.cwd();
const SOURCE_EXTENSIONS = new Set(['.css', '.html', '.js', '.mjs']);

const EXCLUDED_DIRS = new Set([
  '.git',
  '.claude',
  '.opencode',
  '.worktrees',
  '.ruff_cache',
  'dist',
  'node_modules',
  'f1-circuits-master',
  'racetrack-database-master',
]);

const EXCLUDED_FILES = new Set([
  'BufferGeometryUtils.js',
  'GLTFLoader.js',
  'three.core.js',
  'three.module.js',
]);

function extensionOf(path) {
  const idx = path.lastIndexOf('.');
  return idx === -1 ? '' : path.slice(idx);
}

function collectFiles(dir, files = []) {
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const relPath = relative(ROOT, fullPath);
    const stat = statSync(fullPath);

    if (stat.isDirectory()) {
      if (!EXCLUDED_DIRS.has(entry)) {
        collectFiles(fullPath, files);
      }
      continue;
    }

    if (!stat.isFile()) continue;
    if (EXCLUDED_FILES.has(entry)) continue;
    if (!SOURCE_EXTENSIONS.has(extensionOf(entry))) continue;
    if (relPath.includes('node_modules/.vite')) continue;

    files.push(relPath);
  }
  return files;
}

async function main() {
  const { readFileSync } = await import('fs');
  const oversized = [];
  const warnings = [];

  for (const file of collectFiles(ROOT)) {
    const lines = readFileSync(join(ROOT, file), 'utf8').split(/\r\n|\r|\n/).length;
    if (lines > FAIL_LIMIT) oversized.push({ file, lines });
    else if (lines > WARN_LIMIT) warnings.push({ file, lines });
  }

  for (const item of warnings.sort((a, b) => b.lines - a.lines)) {
    console.warn(`WARN ${item.lines.toString().padStart(5)} ${item.file}`);
  }

  for (const item of oversized.sort((a, b) => b.lines - a.lines)) {
    console.error(`FAIL ${item.lines.toString().padStart(5)} ${item.file}`);
  }

  if (oversized.length > 0) {
    console.error(`\n${oversized.length} file(s) exceed ${FAIL_LIMIT} lines.`);
    process.exit(1);
  }

  console.log(`File size check passed (${WARN_LIMIT}/${FAIL_LIMIT} warn/fail limits).`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
