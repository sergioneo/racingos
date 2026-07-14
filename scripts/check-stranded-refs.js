#!/usr/bin/env node
/**
 * Stranded-reference lint (AST-based).
 *
 * The honest-mixin extraction moved cohesive method/function GROUPS verbatim out of
 * god-object files (physics.js, environment-renderer.js, game/camera-controls.js, …) into
 * sibling modules. A body that referenced a MODULE-SCOPE const OR helper FUNCTION in its old
 * home (e.g. `TREE_RENDERING_ENABLED`, or a bare `disableStaticShadowCasting(scene)`) keeps
 * compiling after the move — `node --check` passes, the module imports fine, and browser-smoke's
 * prototype check sees the method installed — but the identifier is now a free variable that
 * throws `ReferenceError` the instant the code RUNS. That render-time crash is invisible to
 * every load-only gate, which is how two of these reached the browser.
 *
 * Detection (real parser, no regex guessing → no false positives from method defs / object
 * keys / property access): for each file, a name is STRANDED iff it is
 *   (a) a genuine identifier REFERENCE (not a member `.prop`, object key, or declaration id),
 *   (b) bound NOWHERE in the file (no decl/param/destructure/catch/import in any scope), and
 *   (c) a top-level declaration in some OTHER project source file.
 * Cross-file-decl filter (c) naturally excludes real globals (Math, window, …). Binding
 * collection is flattened across scopes — conservative: it can only MISS a bug, never invent one.
 *
 * Usage: node scripts/check-stranded-refs.js
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { parseAst } from 'rollup/parseAst';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIR = new Set(['node_modules', '.worktrees', '.claude', '.git', 'dist', 'docs', 'circuits']);
const SKIP_FILE = new Set(['three.module.js', 'three.core.js', 'GLTFLoader.js', 'BufferGeometryUtils.js']);
// Rare globals that could collide with a same-named top-level decl elsewhere.
const GLOBAL_DENY = new Set(['name', 'event', 'status', 'length', 'top', 'parent', 'self', 'origin', 'closed', 'location', 'history', 'screen', 'frames', 'global']);

function walkFiles(dir, out = []) {
  for (const e of readdirSync(dir)) {
    if (SKIP_DIR.has(e)) continue;
    const p = join(dir, e);
    const s = statSync(p);
    if (s.isDirectory()) walkFiles(p, out);
    else if (e.endsWith('.js') && !SKIP_FILE.has(e)) out.push(p);
  }
  return out;
}

// Recurse over any ESTree node / array, calling visit(node) on each node.
function each(node, visit) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const n of node) each(n, visit); return; }
  if (typeof node.type !== 'string') return;
  visit(node);
}

// Collect every identifier name bound by a pattern (Identifier/Object/Array/Assignment/Rest).
function collectPattern(node, out) {
  if (!node) return;
  switch (node.type) {
    case 'Identifier': out.add(node.name); break;
    case 'ObjectPattern': for (const p of node.properties) collectPattern(p.type === 'RestElement' ? p.argument : p.value, out); break;
    case 'ArrayPattern': for (const el of node.elements) collectPattern(el, out); break;
    case 'AssignmentPattern': collectPattern(node.left, out); break;
    case 'RestElement': collectPattern(node.argument, out); break;
    default: break;
  }
}

function analyze(code) {
  const ast = parseAst(code);
  const bound = new Set();
  const refs = new Set();

  // Pass 1: all bindings anywhere (flattened scopes).
  (function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const n of node) visit(n); return; }
    if (typeof node.type !== 'string') return;
    switch (node.type) {
      case 'VariableDeclarator': collectPattern(node.id, bound); break;
      case 'FunctionDeclaration': case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (node.id) bound.add(node.id.name);
        for (const p of node.params) collectPattern(p, bound);
        break;
      case 'ClassDeclaration': case 'ClassExpression': if (node.id) bound.add(node.id.name); break;
      case 'CatchClause': if (node.param) collectPattern(node.param, bound); break;
      case 'ImportDefaultSpecifier': case 'ImportNamespaceSpecifier': case 'ImportSpecifier':
        bound.add(node.local.name); break;
      default: break;
    }
    for (const k of Object.keys(node)) if (k !== 'type') visit(node[k]);
  })(ast);

  // Pass 2: genuine references. Custom recursion that skips non-reference identifier slots.
  (function visit(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const n of node) visit(n); return; }
    if (typeof node.type !== 'string') return;
    switch (node.type) {
      case 'Identifier': refs.add(node.name); return;
      case 'MemberExpression': visit(node.object); if (node.computed) visit(node.property); return;
      case 'Property':
        if (node.computed) visit(node.key);
        visit(node.value);
        return;
      case 'MethodDefinition': case 'PropertyDefinition':
        if (node.computed) visit(node.key);
        visit(node.value);
        return;
      case 'ImportDeclaration': return; // import locals handled as bindings, not refs
      case 'ExportNamedDeclaration':
        if (node.source) return; // re-export `export { x } from '...'` — not a local reference
        visit(node.declaration); visit(node.specifiers); return;
      case 'ExportSpecifier': visit(node.local); return;
      case 'LabeledStatement': visit(node.body); return; // skip label name
      case 'BreakStatement': case 'ContinueStatement': return; // skip label
      default: break;
    }
    for (const k of Object.keys(node)) if (k !== 'type') visit(node[k]);
  })(ast);

  // free = referenced but never bound/imported in this module
  const free = [...refs].filter((n) => !bound.has(n));
  return free;
}

const files = walkFiles(ROOT);
const sources = new Map();
const topDecls = new Map(); // name -> Set(files)
const parseErrors = [];

for (const f of files) {
  const code = readFileSync(f, 'utf8');
  sources.set(f, code);
  try {
    const ast = parseAst(code);
    for (const node of ast.body) {
      let ids = [];
      const d = node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration' ? node.declaration : node;
      if (!d) continue;
      if (d.type === 'VariableDeclaration') for (const decl of d.declarations) { const s = new Set(); collectPattern(decl.id, s); ids.push(...s); }
      else if (d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration') if (d.id) ids.push(d.id.name);
      for (const id of ids) { if (!topDecls.has(id)) topDecls.set(id, new Set()); topDecls.get(id).add(f); }
    }
  } catch (e) { parseErrors.push(`${f}: ${e.message}`); }
}

let findings = 0;
for (const f of files) {
  let free;
  try { free = analyze(sources.get(f)); } catch { continue; }
  for (const name of free) {
    if (GLOBAL_DENY.has(name)) continue;
    const defIn = [...(topDecls.get(name) || [])].filter((of) => of !== f);
    if (defIn.length) {
      findings++;
      console.error(`  STRANDED  ${f.replace(ROOT + '/', '')}: '${name}' is referenced but not declared/imported here (top-level in ${defIn.map((x) => x.replace(ROOT + '/', '')).join(', ')})`);
    }
  }
}

if (parseErrors.length) { for (const e of parseErrors) console.error(`  parse-error ${e}`); }
if (findings) {
  console.error(`\ncheck-stranded-refs FAILED — ${findings} stranded reference(s). ` +
    `Export the symbol from its defining module and import it here, or move it into a shared module both import.`);
  process.exit(1);
}
console.log('check-stranded-refs passed (no constants/functions stranded by extraction)');
