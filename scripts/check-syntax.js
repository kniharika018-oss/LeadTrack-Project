// =============================================================================
// LeadTrack Static Hygiene & Syntax Checker
// Verifies:
//   - All frontend JS files pass `node --check`
//   - Zero React/Vue/Angular/TypeScript imports or `.ts` files in repo
//   - Zero exposed service_role keys in frontend files
//   - Zero LIC logo references
//   - Every referenced local asset in index.html / dashboard.html / manifest exists
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const errors = [];
const checked = [];

function walk(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walk(full));
    else results.push(full);
  }
  return results;
}

const allFiles = walk(ROOT);

// 1. No TypeScript files anywhere
const tsFiles = allFiles.filter((f) => /\.(ts|tsx|vue)$/i.test(f));
if (tsFiles.length > 0) {
  errors.push(`Forbidden framework/TS files found: ${tsFiles.join(', ')}`);
}

// 2. Check all JS files syntax (skip Deno Edge Function ESM URL check? node --check parses syntax cleanly!)
const jsFiles = allFiles.filter((f) => f.endsWith('.js'));
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    checked.push(path.relative(ROOT, file));
  } catch (err) {
    errors.push(`Syntax error in ${path.relative(ROOT, file)}: ${err.stderr?.toString() || err.message}`);
  }
}

// 3. Security & tech-stack scan on frontend code
const frontendFiles = allFiles.filter((f) => {
  const rel = path.relative(ROOT, f);
  return (rel.startsWith('js' + path.sep) || rel.startsWith('css' + path.sep) || rel.endsWith('.html') || rel === 'sw.js');
});

for (const file of frontendFiles) {
  const content = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);

  if (/SUPABASE_SERVICE_ROLE_KEY/i.test(content)) {
    errors.push(`Secret reference found in frontend file: ${rel}`);
  }
  if (/from\s+['"](react|vue|@angular)/i.test(content)) {
    errors.push(`Forbidden frontend framework import in: ${rel}`);
  }
  if (/lic_logo|lic-logo|liclogo/i.test(content)) {
    errors.push(`Forbidden LIC logo reference in: ${rel}`);
  }
}

// 4. Verify manifest icons & HTML local assets exist (and use portable relative ./ paths)
const manifestPath = path.join(ROOT, 'manifest.webmanifest');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
for (const icon of manifest.icons || []) {
  if (/^\/(?!\/)/.test(icon.src)) {
    errors.push(`Root-relative icon path in manifest.webmanifest (use ./): ${icon.src}`);
  }
  const target = path.resolve(ROOT, icon.src);
  if (!fs.existsSync(target)) {
    errors.push(`Missing manifest icon: ${icon.src}`);
  }
}

for (const htmlFile of ['index.html', 'dashboard.html', 'offline.html']) {
  const html = fs.readFileSync(path.join(ROOT, htmlFile), 'utf8');
  const matches = [...html.matchAll(/(?:href|src)="(\.?\/[^"]+)"/g)];
  for (const m of matches) {
    const raw = m[1];
    if (/^\/(?!\/)/.test(raw)) {
      errors.push(`Root-relative asset path in ${htmlFile} (use ./): ${raw}`);
    }
    const clean = raw.split('?')[0].split('#')[0];
    const target = path.resolve(ROOT, clean);
    if (!fs.existsSync(target)) {
      errors.push(`Broken asset reference in ${htmlFile}: ${raw}`);
    }
  }
}

// 4b. Verify all JS ES module named imports match exports in target files
const jsModules = allFiles.filter((f) => path.relative(ROOT, f).startsWith('js' + path.sep) && f.endsWith('.js'));
const exportsMap = new Map();
for (const f of jsModules) {
  const src = fs.readFileSync(f, 'utf8');
  const names = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z0-9_$]+)/g)) {
    names.add(m[1]);
  }
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const p of m[1].split(',')) {
      const parts = p.trim().split(/\s+as\s+/);
      if (parts[parts.length - 1]) names.add(parts[parts.length - 1].trim());
    }
  }
  exportsMap.set(path.resolve(f), names);
}
for (const f of jsModules) {
  const src = fs.readFileSync(f, 'utf8');
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const target = path.resolve(path.dirname(f), m[2]);
    if (!exportsMap.has(target)) {
      errors.push(`Missing imported module in ${path.relative(ROOT, f)}: ${m[2]}`);
      continue;
    }
    const avail = exportsMap.get(target);
    for (const p of m[1].split(',')) {
      const cleaned = p.trim();
      if (!cleaned) continue;
      const orig = cleaned.split(/\s+as\s+/)[0].trim();
      if (!avail.has(orig)) {
        errors.push(`Missing export "${orig}" imported by ${path.relative(ROOT, f)} from ${m[2]}`);
      }
    }
  }
}

// 5. Verify SQL schema has all 9 required tables
const schemaSql = fs.readFileSync(path.join(ROOT, 'supabase', 'schema.sql'), 'utf8');
const rlsSql = fs.readFileSync(path.join(ROOT, 'supabase', 'rls.sql'), 'utf8');
const requiredTables = [
  'profiles', 'leads', 'lead_stage_history', 'monthly_targets',
  'meetings', 'agent_visits', 'products', 'lead_sources', 'lead_stages'
];
for (const tbl of requiredTables) {
  if (!new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}\\b`, 'i').test(schemaSql)) {
    errors.push(`Missing table in schema.sql: ${tbl}`);
  }
  if (!new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY`, 'i').test(rlsSql)) {
    errors.push(`Missing RLS enable in rls.sql: ${tbl}`);
  }
}

if (errors.length > 0) {
  console.error('CHECKS FAILED:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`ALL CHECKS PASSED: ${checked.length} JS files syntax-verified, ${frontendFiles.length} frontend files scanned, ${requiredTables.length}/9 SQL tables + RLS verified, all assets present.`);
