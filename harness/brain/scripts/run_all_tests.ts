import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';
import { createTestSandbox, type TestSandbox } from '../tests/helpers/test-sandbox.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');

// Parse CLI arguments
const args = process.argv.slice(2);
const bail = args.includes('--bail');
const filterArg = args.find((a) => a.startsWith('--filter=') || a.startsWith('--grep='));
const filterPattern = filterArg ? filterArg.split('=')[1].toLowerCase() : null;

const shardArg = args.find((a) => a.startsWith('--shard='));
let shardIndex: number | null = null;
let shardTotal: number | null = null;
if (shardArg) {
  const rawShard = shardArg.slice('--shard='.length);
  const match = /^(\d+)\/(\d+)$/.exec(rawShard);
  if (!match) {
    console.error(`❌ Invalid --shard format "${rawShard}". Expected --shard=<index>/<total> (e.g. --shard=1/3).`);
    process.exit(1);
  }
  shardIndex = Number.parseInt(match[1], 10);
  shardTotal = Number.parseInt(match[2], 10);
  if (!Number.isInteger(shardIndex) || !Number.isInteger(shardTotal) || shardTotal < 1 || shardIndex < 1 || shardIndex > shardTotal) {
    console.error(`❌ Invalid --shard range "${rawShard}". Index must be between 1 and total.`);
    process.exit(1);
  }
}

const concurrencyArg = args.find((a) => a.startsWith('--concurrency=') || a.startsWith('-j='));
let concurrency = 1;
if (concurrencyArg) {
  const rawConc = concurrencyArg.split('=')[1];
  const parsed = Number.parseInt(rawConc, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    console.error(`❌ Invalid concurrency value "${rawConc}". Expected a positive integer.`);
    process.exit(1);
  }
  concurrency = parsed;
}

// Named category argument (e.g. 'core', 'memory', 'harness', 'infra', 'gateway', 'data', 'live-control')
const positionalCategory = args.find((a) => !a.startsWith('--') && !a.startsWith('-'))?.toLowerCase();

const KNOWN_CATEGORIES = [
  'core',
  'protocol',
  'context',
  'data',
  'gateway',
  'infra',
  'live-control',
  'memory',
  'skills',
  'harness',
  'server',
  'e2e',
];

interface DiscoveredSuite {
  name: string;
  category: string;
  file: string;
  relPath: string;
}

interface SuiteResult extends DiscoveredSuite {
  status: 'PASS' | 'FAIL';
  durationMs: number;
  error?: string;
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

const tsxBin = path.join(PROJECT_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');

function runSingleSuite(suite: DiscoveredSuite, sandboxDir: string): Promise<{ status: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; error?: Error; durationMs: number }> {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'test',
      BRAIN_TEST_RUN: 'true',
      BRAIN_DATA_DIR: sandboxDir,
      BRAIN_WORKSPACE: PROJECT_ROOT,
      FORCE_COLOR: '0',
    };
    delete env.WORKSPACE_ROOT;
    delete env.BRAIN_GATEWAY_MODE;
    delete env.BRAIN_SERVER_MODE;

    const child = spawn(tsxBin, [suite.file], {
      cwd: PROJECT_ROOT,
      env,
      shell: true,
    });

    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr?.on('data', (chunk: string) => { stderr += chunk; });

    child.on('error', (err) => {
      resolve({
        status: null,
        signal: null,
        stdout,
        stderr,
        error: err,
        durationMs: Date.now() - startTime,
      });
    });

    child.on('close', (code, signal) => {
      resolve({
        status: code,
        signal,
        stdout,
        stderr,
        durationMs: Date.now() - startTime,
      });
    });
  });
}

async function main(): Promise<void> {
  const activeSandboxes = new Set<TestSandbox>();
  const cleanupAllSandboxes = () => {
    for (const sb of activeSandboxes) {
      sb.cleanup();
    }
    activeSandboxes.clear();
  };

  process.on('SIGINT', () => {
    cleanupAllSandboxes();
    process.exit(1);
  });
  process.on('SIGTERM', () => {
    cleanupAllSandboxes();
    process.exit(1);
  });

  // Discover and Filter Test Suites
  let allSuites = discoverTestSuites();

  if (positionalCategory) {
    if (!KNOWN_CATEGORIES.includes(positionalCategory)) {
      console.error(`❌ Unknown test category "${positionalCategory}". Known categories: ${KNOWN_CATEGORIES.join(', ')}`);
      process.exit(1);
    }
    allSuites = allSuites.filter((s) => s.category.toLowerCase() === positionalCategory);
  }

  if (filterPattern) {
    allSuites = allSuites.filter((s) =>
      s.name.toLowerCase().includes(filterPattern) ||
      s.file.toLowerCase().includes(filterPattern) ||
      s.category.toLowerCase().includes(filterPattern)
    );
  }

  // Sort deterministically before sharding so round-robin splits evenly across categories
  allSuites.sort((a, b) => {
    if (a.category !== b.category) return a.category.localeCompare(b.category);
    return a.name.localeCompare(b.name);
  });

  const totalDiscovered = allSuites.length;
  if (shardIndex !== null && shardTotal !== null) {
    allSuites = allSuites.filter((_, idx) => (idx % shardTotal!) === (shardIndex! - 1));
  }

  const effectiveConcurrency = Math.max(1, Math.min(concurrency, allSuites.length || 1));

  // Shared sandbox for serial runs; per-suite isolated sandboxes for parallel runs
  let sharedSandbox: TestSandbox | null = null;
  if (effectiveConcurrency === 1) {
    sharedSandbox = createTestSandbox('runner');
    activeSandboxes.add(sharedSandbox);
  }

  console.log('========================================================');
  console.log('🧪 [Test Harness] Initializing Hermetic Test Sandbox...');
  if (sharedSandbox) {
    console.log(`📁 Sandbox Root: ${sharedSandbox.sandboxDir}`);
  } else {
    console.log(`📁 Sandbox Mode: Per-suite isolated sandboxes (concurrency=${effectiveConcurrency})`);
  }
  console.log('========================================================\n');

  console.log(`🚀 Executing ${allSuites.length} Test Suites in Strict Hermetic Isolation...`);
  if (positionalCategory) console.log(`   🏷️  Target Category: [${positionalCategory}]`);
  if (filterPattern) console.log(`   🔍 Filter Pattern: "${filterPattern}"`);
  if (shardIndex !== null && shardTotal !== null) {
    console.log(`   🧩 Shard: ${shardIndex}/${shardTotal} (from ${totalDiscovered} matched suites)`);
  }
  if (effectiveConcurrency > 1) {
    console.log(`   ⚡ Concurrency: ${effectiveConcurrency} workers`);
  }
  console.log('');

  const runStartMs = Date.now();
  let failedCount = 0;
  let bailTriggered = false;
  const results: SuiteResult[] = [];
  let cursor = 0;
  let completedCount = 0;

  const executeOne = async (suite: DiscoveredSuite, idx: number): Promise<void> => {
    const suiteSandbox = sharedSandbox ? null : createTestSandbox(`suite_${idx + 1}`);
    if (suiteSandbox) activeSandboxes.add(suiteSandbox);
    const sandboxDir = sharedSandbox ? sharedSandbox.sandboxDir : suiteSandbox!.sandboxDir;

    try {
      const label = `[${idx + 1}/${allSuites.length}] [${suite.category}] ${suite.name}`;
      if (effectiveConcurrency === 1) {
        process.stdout.write(`${label}... `);
      }

      const result = await runSingleSuite(suite, sandboxDir);
      completedCount++;

      const prefix = effectiveConcurrency === 1 ? '' : `${label}... `;
      if (result.status === 0) {
        console.log(`${prefix}✅ PASS (${(result.durationMs / 1000).toFixed(2)}s)`);
        results.push({ ...suite, status: 'PASS', durationMs: result.durationMs });
      } else {
        console.log(`${prefix}❌ FAIL (${(result.durationMs / 1000).toFixed(2)}s)`);
        console.error('\n--- Failure Output ---');
        console.error(`Suite: ${suite.file}`);
        console.error(`Status code: ${result.status}, Signal: ${result.signal}`);
        if (result.error) console.error('Spawn error:', result.error);
        if (result.stdout) console.error(result.stdout);
        if (result.stderr) console.error(result.stderr);
        console.error('----------------------\n');
        results.push({
          ...suite,
          status: 'FAIL',
          durationMs: result.durationMs,
          error: (result.stdout || '') + '\n' + (result.stderr || ''),
        });
        failedCount++;

        if (bail) {
          bailTriggered = true;
          console.error('⚠️ [Bail] Halting test run immediately upon failure.');
        }
      }
    } finally {
      if (suiteSandbox) {
        suiteSandbox.cleanup();
        activeSandboxes.delete(suiteSandbox);
      }
    }
  };

  const worker = async () => {
    while (!bailTriggered) {
      const idx = cursor++;
      if (idx >= allSuites.length) break;
      await executeOne(allSuites[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: effectiveConcurrency }, () => worker()));

  // Final Sandbox & Artifact Teardown
  cleanupAllSandboxes();
  const totalWallMs = Date.now() - runStartMs;

  // Sort results back to deterministic order for summary display
  results.sort((a, b) => {
    if (a.category !== b.category) return a.category.localeCompare(b.category);
    return a.name.localeCompare(b.name);
  });

  console.log('\n========================================================================');
  console.log('📊 HERMETIC TEST EXECUTION SUMMARY');
  console.log('========================================================================');

  const grouped: Record<string, SuiteResult[]> = {};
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

  if (results.length > 0) {
    const slowest = [...results].sort((a, b) => b.durationMs - a.durationMs).slice(0, 5);
    console.log('\n⏱️  Slowest Suites:');
    for (const r of slowest) {
      console.log(`  • [${r.category}] ${r.name} (${(r.durationMs / 1000).toFixed(2)}s)`);
    }
  }

  console.log(`\n🕒 Total Wall Time: ${(totalWallMs / 1000).toFixed(2)}s (${completedCount}/${allSuites.length} executed)`);
  console.log('========================================================================');

  if (failedCount > 0) {
    console.error(`\n❌ ${failedCount} test suite(s) failed out of ${results.length}.\n`);
    process.exit(1);
  } else {
    console.log(`\n🎉 ALL ${results.length} TEST SUITES PASSED PERFECTLY!\n`);
    process.exit(0);
  }
}

main().catch((err) => {
  console.error('❌ [Test Harness] Unhandled runner error:', err);
  process.exit(1);
});
