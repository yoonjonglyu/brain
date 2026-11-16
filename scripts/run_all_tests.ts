import path from 'path';
import fs from 'fs';
import { spawnSync } from 'child_process';
import { createTestSandbox, cleanupGlobalTestArtifacts } from '../tests/helpers/test-sandbox.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');

// Parse CLI arguments
const args = process.argv.slice(2);
const bail = args.includes('--bail');
const filterArg = args.find((a) => a.startsWith('--filter=') || a.startsWith('--grep='));
const filterPattern = filterArg ? filterArg.split('=')[1].toLowerCase() : null;

// Named category argument (e.g. 'core', 'memory', 'harness', 'skills', 'server', 'protocol', 'e2e')
const positionalCategory = args.find((a) => !a.startsWith('--') && !a.startsWith('-'))?.toLowerCase();

const KNOWN_CATEGORIES = ['core', 'protocol', 'context', 'memory', 'skills', 'harness', 'server', 'e2e'];

interface DiscoveredSuite {
  name: string;
  category: string;
  file: string;
  relPath: string;
}

/**
 * Discovers all test files in the tests/ directory recursively.
 */
function discoverTestSuites(): DiscoveredSuite[] {
  const testsDir = path.join(PROJECT_ROOT, 'tests');
  if (!fs.existsSync(testsDir)) return [];

  const suites: DiscoveredSuite[] = [];

  function scan(dir: string, currentCategory: string) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        // Skip helpers/fixtures directories from being run directly as test suites
        if (entry.name === 'helpers' || entry.name === 'fixtures' || entry.name === 'scratch') continue;
        const subCategory = KNOWN_CATEGORIES.includes(entry.name) ? entry.name : currentCategory;
        scan(fullPath, subCategory);
      } else if (entry.isFile()) {
        const isTest = (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.js') || entry.name.startsWith('test_')) &&
          (entry.name.endsWith('.ts') || entry.name.endsWith('.js'));
        
        if (isTest) {
          const rel = path.relative(PROJECT_ROOT, fullPath).replace(/\\/g, '/');
          const cleanName = entry.name
            .replace(/^test_/, '')
            .replace(/\.test\.(ts|js)$/, '')
            .replace(/\.(ts|js)$/, '')
            .replace(/[_-]/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase());

          suites.push({
            name: cleanName,
            category: currentCategory || 'uncategorized',
            file: rel,
            relPath: rel,
          });
        }
      }
    }
  }

  scan(testsDir, 'root');
  return suites;
}

// 1. Initial hygiene sweep before running tests
cleanupGlobalTestArtifacts(PROJECT_ROOT);

// 2. Initialize Hermetic Test Sandbox
const sandbox = createTestSandbox('runner');
console.log('========================================================');
console.log('🧪 [Test Harness] Initializing Hermetic Test Sandbox...');
console.log(`📁 Sandbox Root: ${sandbox.sandboxDir}`);
console.log('========================================================\n');

process.on('SIGINT', () => {
  sandbox.cleanup();
  cleanupGlobalTestArtifacts(PROJECT_ROOT);
  process.exit(1);
});
process.on('SIGTERM', () => {
  sandbox.cleanup();
  cleanupGlobalTestArtifacts(PROJECT_ROOT);
  process.exit(1);
});

// 3. Discover and Filter Test Suites
let allSuites = discoverTestSuites();

// Filter by category if supplied (e.g., 'core', 'memory')
if (positionalCategory && KNOWN_CATEGORIES.includes(positionalCategory)) {
  allSuites = allSuites.filter((s) => s.category.toLowerCase() === positionalCategory);
}

// Filter by keyword/pattern if supplied (--filter=...)
if (filterPattern) {
  allSuites = allSuites.filter((s) =>
    s.name.toLowerCase().includes(filterPattern) ||
    s.file.toLowerCase().includes(filterPattern) ||
    s.category.toLowerCase().includes(filterPattern)
  );
}

// Sort alphabetically by category, then by name
allSuites.sort((a, b) => {
  if (a.category !== b.category) return a.category.localeCompare(b.category);
  return a.name.localeCompare(b.name);
});

console.log(`🚀 Executing ${allSuites.length} Test Suites in Strict Hermetic Isolation...`);
if (positionalCategory) console.log(`   🏷️  Target Category: [${positionalCategory}]`);
if (filterPattern) console.log(`   🔍 Filter Pattern: "${filterPattern}"`);
console.log('');

let failedCount = 0;
const results: Array<{ name: string; category: string; file: string; status: 'PASS' | 'FAIL'; durationMs: number; error?: string }> = [];

const tsxBin = path.join(PROJECT_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');

for (let i = 0; i < allSuites.length; i++) {
  const suite = allSuites[i];
  const startTime = Date.now();
  const label = `[${i + 1}/${allSuites.length}] [${suite.category}] ${suite.name}`;
  process.stdout.write(`${label}... `);

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    BRAIN_TEST_RUN: 'true',
    BRAIN_DATA_DIR: sandbox.sandboxDir,
    FORCE_COLOR: '0',
  };

  const result = spawnSync(tsxBin, [suite.file], {
    cwd: PROJECT_ROOT,
    env,
    encoding: 'utf8',
    shell: true,
  });

  const durationMs = Date.now() - startTime;

  if (result.status === 0) {
    console.log(`✅ PASS (${(durationMs / 1000).toFixed(2)}s)`);
    results.push({ ...suite, status: 'PASS', durationMs });
  } else {
    console.log(`❌ FAIL (${(durationMs / 1000).toFixed(2)}s)`);
    console.error('\n--- Failure Output ---');
    console.error(`Status code: ${result.status}, Signal: ${result.signal}`);
    if (result.error) console.error('Spawn error:', result.error);
    if (result.stdout) console.error(result.stdout);
    if (result.stderr) console.error(result.stderr);
    console.error('----------------------\n');
    results.push({
      ...suite,
      status: 'FAIL',
      durationMs,
      error: (result.stdout || '') + '\n' + (result.stderr || ''),
    });
    failedCount++;

    if (bail) {
      console.error('⚠️ [Bail] Halting test run immediately upon failure.');
      break;
    }
  }
}

// 4. Final Sandbox & Artifact Teardown
sandbox.cleanup();
cleanupGlobalTestArtifacts(PROJECT_ROOT);

console.log('\n========================================================================');
console.log('📊 HERMETIC TEST EXECUTION SUMMARY');
console.log('========================================================================');

// Group results by category for clean readable output
const grouped: Record<string, typeof results> = {};
for (const r of results) {
  if (!grouped[r.category]) grouped[r.category] = [];
  grouped[r.category].push(r);
}

for (const [cat, items] of Object.entries(grouped)) {
  console.log(`\n📂 [Category: ${cat.toUpperCase()}]`);
  for (const r of items) {
    const icon = r.status === 'PASS' ? '✅' : '❌';
    console.log(`  ${icon} ${r.name.padEnd(42)} [${r.status}] (${(r.durationMs / 1000).toFixed(2)}s)`);
  }
}

console.log('\n========================================================================');

if (failedCount > 0) {
  console.error(`\n❌ ${failedCount} test suite(s) failed out of ${results.length}.\n`);
  process.exit(1);
} else {
  console.log(`\n🎉 ALL ${results.length} TEST SUITES PASSED CLEANLY (100% Hermetic Isolation)!\n`);
  process.exit(0);
}
