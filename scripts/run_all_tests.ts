import path from 'path';
import fs from 'fs';
import { spawnSync } from 'child_process';

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SANDBOX_DIR = path.join(PROJECT_ROOT, '.brain', 'scratch', `test_sandbox_${Date.now()}`);

console.log('========================================================');
console.log('🧪 [Test Harness] Initializing Hermetic Test Sandbox...');
console.log(`📁 Sandbox Root: ${SANDBOX_DIR}`);
console.log('========================================================\n');

// 1. Create hermetic sandbox directories
const dirs = ['profiles', 'sessions', 'tasks', 'logs', 'domain_library', 'gateway', 'agent'];
for (const dir of dirs) {
  fs.mkdirSync(path.join(SANDBOX_DIR, dir), { recursive: true });
}

// 2. Seed baseline fixtures from config/profiles
const configProfilesDir = path.join(PROJECT_ROOT, 'config', 'profiles');
if (fs.existsSync(configProfilesDir)) {
  const profileFiles = fs.readdirSync(configProfilesDir);
  for (const file of profileFiles) {
    if (file.endsWith('.json')) {
      const src = path.join(configProfilesDir, file);
      const dest = path.join(SANDBOX_DIR, 'profiles', file);
      try {
        const raw = JSON.parse(fs.readFileSync(src, 'utf8'));
        const memoryRecord = {
          profileId: raw.profileId,
          currentFocus: raw.profileId === 'developer' ? 'Active engineering sprint' : '',
          recentBlocker: '',
          lastCompletedTask: '',
          currentScene: raw.character?.scenario || '',
          episodes: [],
          relational: raw.character ? { affinity: 10, mood: 'pleasant', sharedMemories: [] } : undefined,
          userFacts: {},
          updatedAt: new Date().toISOString(),
        };
        fs.writeFileSync(dest, JSON.stringify(memoryRecord, null, 2), 'utf8');
      } catch (_) {}
    }
  }
}

// Legacy JSON seeding removed: SQLite WAL engines (tasks.db, profiles.db, chronicle.db, sessions.db, domain_library.db, gates.db) initialize schemas automatically.

// 3. Define the full comprehensive test suites (34 suites, 100% repository coverage)
const TEST_SUITES = [
  { name: 'Autonomous Growth Loop', file: 'tests/test_autonomous_growth.js' },
  { name: 'Skill Package Installer', file: 'tests/test_skill_installer.js' },
  { name: 'Skill Ecosystem & JIT Assembly', file: 'tests/test_skill_ecosystem.js' },
  { name: 'Elastic Context Engine', file: 'tests/test_elastic_context.js' },
  { name: 'CLI & Model Config', file: 'tests/test_cli_and_config.js' },
  { name: 'Enterprise Harness v2.0', file: 'tests/test_harness_v2.js' },
  { name: 'Google Research Harness²', file: 'tests/test_harness2.js' },
  { name: 'TypeScript Module Suite', file: 'tests/test_ts_execution.ts' },
  { name: 'Server & Token Budget', file: 'tests/test_server_and_budget.js' },
  { name: 'Virtual Sandbox Isolation', file: 'tests/test_sandbox.js' },
  { name: 'Profile Memory Engine', file: 'tests/test_profile_memory.js' },
  { name: 'Agent Chronicle Journal', file: 'tests/test_agent_chronicle.js' },
  { name: '24/7 Secretary & Cron Engine', file: 'tests/test_cron_and_assistant_tools.ts' },
  { name: 'Data Management & Proactive Sensor', file: 'tests/test_data_and_proactive_sensor.ts' },
  { name: 'Hermes Architecture Guardrails', file: 'tests/test_hermes_advanced_guardrails.ts' },
  { name: 'Character Roleplay & Profile Scope Isolation', file: 'tests/test_character_and_profile_isolation.ts' },
  { name: 'Character Active Memory & Relational Dynamics', file: 'tests/test_character_active_memory.ts' },
  { name: 'SQLite Concurrency & Security', file: 'tests/test_sqlite_concurrency_and_hitl.ts' },
  { name: 'Transient Artifacts & Scratchpad', file: 'tests/test_artifact_system.js' },
  { name: 'Computer Use & OS Skills', file: 'tests/test_computer_use.js' },
  { name: 'Web & CLI Gateways', file: 'tests/test_gateways.js' },
  { name: 'Hermes Architecture & Parsing', file: 'tests/test_hermes_integration.js' },
  { name: 'Hermes E2E Real Execution', file: 'tests/test_hermes_e2e.js' },
  { name: 'Long-Term Memory & Semantics', file: 'tests/test_memory_system.js' },
  { name: 'OS Path Security Defense', file: 'tests/test_path_security.js' },
  { name: 'Project & Goal Decomposition', file: 'tests/test_project_orchestrator.js' },
  { name: '24/7 Secretary Assistant Engine', file: 'tests/test_secretary.js' },
  { name: 'Atomic Tools Suite (Editor/Git/System/Web)', file: 'tests/test_skills_suite.js' },
  { name: 'UI Spinner & Progress Events', file: 'tests/test_ui_progress.js' },
  { name: 'Kernel Primitives (Registry/EventBus/Container)', file: 'tests/test_kernel.ts' },
  { name: 'Command Registry & Domain Routing', file: 'tests/test_command_registry.ts' },
  { name: 'Engine Loop Characterization & Normalization', file: 'tests/test_engine_characterization.ts' },
  { name: 'Plugin Loader & Package Integration', file: 'tests/test_plugin_loader.ts' },
  { name: 'Production AI Agent Backend Subsystem', file: 'tests/test_agent_backend.ts' },
  { name: 'i18n Localization Engine', file: 'tests/test_i18n.ts' },
  { name: 'Hermes v0.22/v0.23 Upgrades (Checkpoints/Clarify/Worktrees)', file: 'tests/test_hermes_v23_upgrades.ts' },
  { name: 'Server Remote Security & Auth Token', file: 'tests/test_server_remote_security.ts' },
  { name: 'Semantic Intent Dictionary & Matcher', file: 'tests/test_semantic_matcher.ts' },
];

let failedCount = 0;
const results: Array<{ name: string; status: 'PASS' | 'FAIL'; durationMs: number; error?: string }> = [];

// Cleanup handler for hermetic sandboxes and temporary test artifacts
function cleanupSandbox() {
  // 1. Clean current suite sandbox with native retry
  try {
    if (fs.existsSync(SANDBOX_DIR)) {
      fs.rmSync(SANDBOX_DIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  } catch (_) {}

  // 2. Clean orphaned test folders in scratch
  const scratchDir = path.join(PROJECT_ROOT, '.brain', 'scratch');
  if (fs.existsSync(scratchDir)) {
    try {
      const entries = fs.readdirSync(scratchDir);
      for (const entry of entries) {
        if (entry.startsWith('test_')) {
          try {
            fs.rmSync(path.join(scratchDir, entry), { recursive: true, force: true });
          } catch (_) {}
        }
      }
    } catch (_) {}
  }

  // 3. Clean test_e2e and orphaned test worktrees if left over
  const testE2eDir = path.join(PROJECT_ROOT, 'data', 'test_e2e');
  if (fs.existsSync(testE2eDir)) {
    try {
      fs.rmSync(testE2eDir, { recursive: true, force: true });
    } catch (_) {}
  }

  // 4. Clean only test-created worktrees in .worktrees directory
  const worktreesDir = path.join(PROJECT_ROOT, '.worktrees');
  if (fs.existsSync(worktreesDir)) {
    try {
      const entries = fs.readdirSync(worktreesDir);
      for (const entry of entries) {
        if (entry.startsWith('subagent-test-') || entry.startsWith('test-')) {
          try {
            fs.rmSync(path.join(worktreesDir, entry), { recursive: true, force: true });
          } catch (_) {}
        }
      }
      if (fs.readdirSync(worktreesDir).length === 0) {
        try { fs.rmdirSync(worktreesDir); } catch (_) {}
      }
    } catch (_) {}
  }

  // 5. Prune git worktrees and remove any stale test branches in PROJECT_ROOT
  try {
    spawnSync('git', ['worktree', 'prune'], { cwd: PROJECT_ROOT, stdio: 'ignore' });
    const branchRes = spawnSync('git', ['branch'], { cwd: PROJECT_ROOT, encoding: 'utf8' });
    if (branchRes.stdout) {
      const branches = branchRes.stdout.split('\n').map((b) => b.trim().replace(/^\*\s*/, ''));
      for (const b of branches) {
        if (b.startsWith('brain-subagent/subagent-test-') || b.startsWith('brain-subagent/test-')) {
          spawnSync('git', ['branch', '-D', b], { cwd: PROJECT_ROOT, stdio: 'ignore' });
        }
      }
    }
  } catch (_) {}
}

// Initial hygiene sweep before running tests
cleanupSandbox();

process.on('SIGINT', () => {
  cleanupSandbox();
  process.exit(1);
});
process.on('SIGTERM', () => {
  cleanupSandbox();
  process.exit(1);
});

console.log(`🚀 Executing ${TEST_SUITES.length} Test Suites in Strict Hermetic Isolation...\n`);

for (let i = 0; i < TEST_SUITES.length; i++) {
  const suite = TEST_SUITES[i];
  const startTime = Date.now();
  process.stdout.write(`[${i + 1}/${TEST_SUITES.length}] Running: ${suite.name}... `);

  const env = {
    ...process.env,
    NODE_ENV: 'test',
    BRAIN_DATA_DIR: SANDBOX_DIR,
    FORCE_COLOR: '0',
  };

  const tsxBin = path.join(PROJECT_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const result = spawnSync(tsxBin, [suite.file], {
    cwd: PROJECT_ROOT,
    env,
    encoding: 'utf8',
    shell: true,
  });

  const durationMs = Date.now() - startTime;

  if (result.status === 0) {
    console.log(`✅ PASS (${(durationMs / 1000).toFixed(2)}s)`);
    results.push({ name: suite.name, status: 'PASS', durationMs });
  } else {
    console.log(`❌ FAIL (${(durationMs / 1000).toFixed(2)}s)`);
    console.error('\n--- Failure Output ---');
    console.error(`Status code: ${result.status}, Signal: ${result.signal}`);
    if (result.error) console.error('Spawn error:', result.error);
    if (result.stdout) console.error(result.stdout);
    if (result.stderr) console.error(result.stderr);
    console.error('----------------------\n');
    results.push({
      name: suite.name,
      status: 'FAIL',
      durationMs,
      error: (result.stdout || '') + '\n' + (result.stderr || ''),
    });
    failedCount++;
  }
}

// Cleanup hermetic sandbox
cleanupSandbox();

console.log('\n========================================================');
console.log('📊 HERMETIC TEST EXECUTION SUMMARY');
console.log('========================================================');
for (const r of results) {
  const icon = r.status === 'PASS' ? '✅' : '❌';
  console.log(`  ${icon} ${r.name.padEnd(46)} [${r.status}] (${(r.durationMs / 1000).toFixed(2)}s)`);
}
console.log('========================================================');

if (failedCount > 0) {
  console.error(`\n❌ ${failedCount} test suite(s) failed out of ${TEST_SUITES.length}.\n`);
  process.exit(1);
} else {
  console.log(`\n🎉 ALL ${TEST_SUITES.length} TEST SUITES PASSED CLEANLY (100% Hermetic Isolation)!\n`);
  process.exit(0);
}

