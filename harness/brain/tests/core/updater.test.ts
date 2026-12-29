// tests/core/updater.test.ts
// Hermetic unit & integration tests for Brain Self-Update, 12h cache, and ~/.brain safe sync

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import '../../src/composition/bootstrap.js';
import PATHS from '../../src/infra/paths.js';
import { ensureDir, writeJsonAtomic, readJson } from '../../src/infra/fs-utils.js';
import {
  BrainUpdater,
  UPDATE_CACHE_TTL_MS,
  compareSemver,
  detectInstallMode,
  mergeModelsJson,
  mergePolicyJson,
} from '../../src/infra/updater.js';
import runner from '../../src/core/engine/runner.js';

async function runUpdaterTests() {
  console.log('🧪 [Test Suite] Starting Brain Self-Update & Home Sync Tests...\n');

  const tmpRoot = path.join(PATHS.data, `test_updater_${Date.now()}`);
  ensureDir(tmpRoot);

  try {
    // ── 1. SemVer Comparison ─────────────────────────────────────────────────
    console.log('▶ 1. Testing compareSemver...');
    assert.strictEqual(compareSemver('2.0.4', '2.0.5'), -1);
    assert.strictEqual(compareSemver('v2.0.4', '2.0.4'), 0);
    assert.strictEqual(compareSemver('2.10.0', '2.2.0'), 1);
    assert.strictEqual(compareSemver('2.1.0-beta.1', '2.1.0'), -1);
    assert.strictEqual(compareSemver('2.1.0-alpha.2', '2.1.0-alpha.10'), -1);
    console.log('  ✅ SemVer comparison verified');

    // ── 2. Install Mode Detection ────────────────────────────────────────────
    console.log('\n▶ 2. Testing detectInstallMode...');
    const gitPkg = path.join(tmpRoot, 'mode-git');
    ensureDir(path.join(gitPkg, '.git'));
    writeJsonAtomic(path.join(gitPkg, 'package.json'), { name: 'ryuis-brain', version: '2.0.4' });
    assert.strictEqual(detectInstallMode(gitPkg), 'git');

    const monoRepo = path.join(tmpRoot, 'mode-workspace');
    const monoHarness = path.join(monoRepo, 'harness', 'brain');
    ensureDir(path.join(monoRepo, '.git'));
    ensureDir(monoHarness);
    fs.writeFileSync(path.join(monoRepo, 'pnpm-workspace.yaml'), "packages: ['harness/*']");
    writeJsonAtomic(path.join(monoRepo, 'package.json'), { name: 'workspace', version: '0.0.0', private: true });
    writeJsonAtomic(path.join(monoHarness, 'package.json'), { name: 'ryuis-brain', version: '2.0.9' });
    assert.strictEqual(detectInstallMode(monoHarness), 'git');
    assert.strictEqual(detectInstallMode(monoRepo), 'git');
    assert.strictEqual(new BrainUpdater({ packageRoot: monoRepo }).getCurrentVersion(), '2.0.9');

    const gitGlobalPkg = path.join(tmpRoot, 'node_modules', 'ryuis-brain-git');
    ensureDir(gitGlobalPkg);
    writeJsonAtomic(path.join(gitGlobalPkg, 'package.json'), {
      name: 'ryuis-brain',
      version: '2.0.4',
      _resolved: 'git+https://github.com/yoonjonglyu/brain.git#abc',
    });
    assert.strictEqual(detectInstallMode(gitGlobalPkg), 'git-global');

    const npmGlobalPkg = path.join(tmpRoot, 'node_modules', 'ryuis-brain');
    ensureDir(npmGlobalPkg);
    writeJsonAtomic(path.join(npmGlobalPkg, 'package.json'), {
      name: 'ryuis-brain',
      version: '2.0.4',
    });
    assert.strictEqual(detectInstallMode(npmGlobalPkg), 'npm-global');

    const unknownPkg = path.join(tmpRoot, 'mode-unknown');
    ensureDir(unknownPkg);
    writeJsonAtomic(path.join(unknownPkg, 'package.json'), { name: 'ryuis-brain', version: '2.0.4' });
    assert.strictEqual(detectInstallMode(unknownPkg), 'unknown');
    console.log('  ✅ Install mode detection verified');

    // ── 3. Non-Destructive Config Merge Helpers ──────────────────────────────
    console.log('\n▶ 3. Testing mergeModelsJson & mergePolicyJson...');
    const modelMerge = mergeModelsJson(
      {
        default: 'gemma-4-26b',
        endpoints: { google: { type: 'google' }, newEp: { type: 'openai' } },
        models: { 'gemma-4-26b': { endpoint: 'google' }, 'new-model': { endpoint: 'newEp' } },
        presets: [{ id: 'gemma-4-26b' }, { id: 'new-preset' }],
      },
      {
        default: 'my-custom-default',
        endpoints: { google: { type: 'google', custom: true } },
        models: { 'gemma-4-26b': { endpoint: 'google', temperature: 0.2 }, 'my-local': { endpoint: 'ollama' } },
        presets: [{ id: 'gemma-4-26b' }],
      }
    );
    assert.strictEqual(modelMerge.changed, true);
    assert.strictEqual(modelMerge.merged.default, 'my-custom-default');
    assert.strictEqual(modelMerge.merged.models['gemma-4-26b'].temperature, 0.2);
    assert.ok(modelMerge.merged.models['my-local']);
    assert.ok(modelMerge.merged.models['new-model']);
    assert.deepStrictEqual(modelMerge.modelsAdded, ['new-model']);
    assert.deepStrictEqual(modelMerge.endpointsAdded, ['newEp']);
    assert.deepStrictEqual(modelMerge.presetsUpdated, ['presets:new-preset']);

    // Dynamic routing & legacy built-in preset migration
    const migratedMerge = mergeModelsJson(
      {
        default: 'gemma-4-26b',
        routing: { strategy: 'balanced', autoSpecialized: true },
        endpoints: { google: { type: 'google' } },
        models: { 'gemma-4-26b': { endpoint: 'google' } },
      },
      {
        default: 'gemma-4-26b',
        endpoints: { google: { type: 'google' } },
        models: { 'gemma-4-26b': { endpoint: 'google' } },
        presets: [{ id: 'gemma-4-26b' }, { id: 'user-custom-preset', name: 'My Custom Preset' }],
        pipelinePresets: [{ id: 'balanced' }, { id: 'speed' }],
      }
    );
    assert.strictEqual(migratedMerge.changed, true);
    assert.deepStrictEqual(migratedMerge.merged.routing, { strategy: 'balanced', autoSpecialized: true });
    assert.deepStrictEqual(migratedMerge.merged.presets, [{ id: 'user-custom-preset', name: 'My Custom Preset' }]);
    assert.strictEqual(migratedMerge.merged.pipelinePresets, undefined);
    assert.ok(migratedMerge.presetsUpdated.includes('migrated:presets'));
    assert.ok(migratedMerge.presetsUpdated.includes('migrated:pipelinePresets'));

    // Preserve user custom routing if already present
    const customRoutingMerge = mergeModelsJson(
      { routing: { strategy: 'balanced', autoSpecialized: true } },
      { routing: { strategy: 'flagship', autoSpecialized: false } }
    );
    assert.deepStrictEqual(customRoutingMerge.merged.routing, { strategy: 'flagship', autoSpecialized: false });

    // v2 schemaVersion, features, and providerDefaults non-destructive merge
    const v2Merge = mergeModelsJson(
      {
        schemaVersion: 2,
        features: { stt: 'groq/whisper-large-v3-turbo', tts: 'openai/gpt-4o-mini-tts', decision: 'auto', worldModel: 'auto' },
        providerDefaults: {
          google: { default: 'gemma-4-26b' },
          groq: { default: 'groq/llama-3.3-70b-versatile' },
        },
        endpoints: { google: { type: 'google' }, groq: { type: 'openai' } },
        models: {},
      },
      {
        schemaVersion: 1,
        features: { stt: 'my-local-stt' },
        providerDefaults: { google: { default: 'my-google-default' } },
        endpoints: { google: { type: 'google' } },
        models: {},
      }
    );
    assert.strictEqual(v2Merge.changed, true);
    assert.strictEqual(v2Merge.merged.schemaVersion, 2);
    assert.strictEqual(v2Merge.merged.features.stt, 'my-local-stt');
    assert.strictEqual(v2Merge.merged.features.tts, 'openai/gpt-4o-mini-tts');
    assert.strictEqual(v2Merge.merged.features.decision, 'auto');
    assert.strictEqual(v2Merge.merged.providerDefaults.google.default, 'my-google-default');
    assert.strictEqual(v2Merge.merged.providerDefaults.groq.default, 'groq/llama-3.3-70b-versatile');
    assert.deepStrictEqual(v2Merge.endpointsAdded, ['groq']);

    const policyMerge = mergePolicyJson(
      {
        version: '2.1.0',
        global_security: { forbidden_commands: ['rm -rf /', 'mkfs', 'new-danger-cmd'] },
        sandbox: { enabled: true },
        role_guardrail_mapping: { developer: { additional_guards: ['coding'] }, architect: { additional_guards: ['design'] } },
      },
      {
        version: '2.0.0',
        global_security: { forbidden_commands: ['rm -rf /', 'custom-ban'] },
        role_guardrail_mapping: { developer: { additional_guards: ['custom-guard'] } },
      }
    );
    assert.strictEqual(policyMerge.changed, true);
    assert.strictEqual(policyMerge.merged.version, '2.1.0');
    assert.ok(policyMerge.merged.global_security.forbidden_commands.includes('custom-ban'));
    assert.ok(policyMerge.merged.global_security.forbidden_commands.includes('new-danger-cmd'));
    assert.ok(policyMerge.merged.sandbox?.enabled);
    assert.deepStrictEqual(policyMerge.merged.role_guardrail_mapping.developer.additional_guards, ['custom-guard']);
    assert.ok(policyMerge.merged.role_guardrail_mapping.architect);
    console.log('  ✅ Config merge preservation verified');

    // ── 4. Safe ~/.brain Home Asset Sync ─────────────────────────────────────
    console.log('\n▶ 4. Testing syncUserHomeAssets...');
    const fakePkgRoot = path.join(tmpRoot, 'sync-pkg');
    const fakeUserHome = path.join(tmpRoot, 'sync-home');
    ensureDir(path.join(fakePkgRoot, 'config', 'profiles'));
    ensureDir(path.join(fakeUserHome, 'config'));
    ensureDir(path.join(fakeUserHome, 'profiles'));

    writeJsonAtomic(path.join(fakePkgRoot, 'package.json'), { name: 'ryuis-brain', version: '2.0.5' });
    writeJsonAtomic(path.join(fakePkgRoot, 'config', 'models.json'), {
      default: 'gemma-4-26b',
      endpoints: { google: { type: 'google' } },
      models: { 'gemma-4-26b': { tier: 2 }, 'brand-new-model': { tier: 1 } },
    });
    writeJsonAtomic(path.join(fakePkgRoot, 'config', 'harness-policy.json'), {
      version: '2.0.5',
      global_security: { forbidden_commands: ['rm -rf /', 'dd if=/dev/zero'] },
    });
    writeJsonAtomic(path.join(fakePkgRoot, 'config', 'profiles', 'developer.json'), {
      profileId: 'developer',
      instruction: 'Updated package dev instruction',
      memoryPolicy: { enablePresence: true },
    });
    writeJsonAtomic(path.join(fakePkgRoot, 'config', 'profiles', 'chat.json'), {
      profileId: 'chat',
      instruction: 'Updated package chat instruction',
    });
    writeJsonAtomic(path.join(fakePkgRoot, 'config', 'profiles', 'reviewer.json'), {
      profileId: 'reviewer',
      instruction: 'New reviewer profile',
    });

    // Seed user home with one custom-edited developer profile, one outdated built-in mirror, and one older models.json
    writeJsonAtomic(path.join(fakeUserHome, 'config', 'models.json'), {
      default: 'user-preferred-model',
      endpoints: { google: { type: 'google' } },
      models: { 'gemma-4-26b': { tier: 2 }, 'my-personal-model': { tier: 1 } },
    });
    writeJsonAtomic(path.join(fakeUserHome, 'profiles', 'developer.json'), {
      profileId: 'developer',
      isUserCustom: true,
      instruction: 'My custom developer prompt must survive!',
    });
    writeJsonAtomic(path.join(fakeUserHome, 'profiles', 'chat.json'), {
      profileId: 'chat',
      instruction: 'Old built-in chat prompt',
    });
    writeJsonAtomic(path.join(fakeUserHome, 'config', 'settings.json'), {
      system: { locale: 'ko' },
    });

    const syncUpdater = new BrainUpdater({ packageRoot: fakePkgRoot, userHome: fakeUserHome });
    const syncRes = syncUpdater.syncUserHomeAssets();
    assert.deepStrictEqual(syncRes.modelsAdded, ['brand-new-model']);
    assert.deepStrictEqual(syncRes.profilesAdded, ['reviewer']);
    assert.ok(syncRes.profilesUpdated.includes('chat'));
    assert.ok(syncRes.profilesUpdated.includes('developer')); // memoryPolicy backfilled without overwriting instruction!
    assert.strictEqual(syncRes.settingsPreserved, true);
    assert.deepStrictEqual(readJson<any>(path.join(fakeUserHome, 'config', 'settings.json')), {
      system: { locale: 'ko' },
    });
    assert.ok(fs.existsSync(path.join(fakeUserHome, 'backups')));
    assert.ok(fs.existsSync(path.join(fakeUserHome, 'data', 'dolls')));

    const afterDev = readJson<any>(path.join(fakeUserHome, 'profiles', 'developer.json'));
    assert.strictEqual(afterDev.instruction, 'My custom developer prompt must survive!');
    assert.deepStrictEqual(afterDev.memoryPolicy, { enablePresence: true });
    assert.ok(fs.existsSync(path.join(fakeUserHome, 'profiles', 'chat.json.bak')));

    // Second sync should skip unmodified custom profile
    const syncRes2 = syncUpdater.syncUserHomeAssets();
    assert.deepStrictEqual(syncRes2.profilesSkippedCustom, ['developer']);
    console.log('  ✅ Safe ~/.brain home synchronization verified');

    // ── 5. Check & 12h Cache Mechanics (Git + npm-global + Offline Fallback) ──
    console.log('\n▶ 5. Testing checkForUpdateAsync (git, npm-global, 12h cache)...');
    let nowTs = 1_700_000_000_000;
    let execCount = 0;
    const gitUpdater = new BrainUpdater({
      packageRoot: gitPkg,
      userHome: path.join(tmpRoot, 'git-home'),
      now: () => nowTs,
      exec: async (cmd, args) => {
        execCount++;
        const joined = `${cmd} ${args.join(' ')}`;
        if (joined === 'git rev-parse --abbrev-ref HEAD') return { stdout: 'main\n', stderr: '', exitCode: 0 };
        if (joined === 'git rev-parse --short HEAD') return { stdout: 'aaa1111\n', stderr: '', exitCode: 0 };
        if (joined === 'git status --porcelain') return { stdout: '', stderr: '', exitCode: 0 };
        if (joined === 'git fetch --quiet origin') return { stdout: '', stderr: '', exitCode: 0 };
        if (joined === 'git rev-parse --verify origin/main') return { stdout: 'bbb2222\n', stderr: '', exitCode: 0 };
        if (joined === 'git rev-parse --short origin/main') return { stdout: 'bbb2222\n', stderr: '', exitCode: 0 };
        if (joined.startsWith('git rev-list')) return { stdout: '0\t3\n', stderr: '', exitCode: 0 };
        if (joined === 'git show origin/main:package.json') {
          return { stdout: JSON.stringify({ version: '2.1.0' }), stderr: '', exitCode: 0 };
        }
        return { stdout: '', stderr: 'unexpected', exitCode: 1 };
      },
    });

    const firstCheck = await gitUpdater.checkForUpdateAsync();
    assert.strictEqual(firstCheck.updateAvailable, true);
    assert.strictEqual(firstCheck.behindCount, 3);
    assert.strictEqual(firstCheck.latestVersion, '2.1.0');
    assert.strictEqual(firstCheck.source, 'git-remote');
    assert.strictEqual(firstCheck.fromCache, false);
    const execCountAfterFirst = execCount;

    // Cache hit within 12h -> 0 subprocess calls
    const cachedCheck = await gitUpdater.checkForUpdateAsync();
    assert.strictEqual(cachedCheck.fromCache, true);
    assert.strictEqual(execCount, execCountAfterFirst);

    // 0ms startup notice reads cache synchronously
    const startupNotice = gitUpdater.getStartupNoticeSync();
    assert.ok(startupNotice && startupNotice.updateAvailable);
    assert.strictEqual(startupNotice.latestVersion, '2.1.0');

    // Expire 12h cache
    nowTs += UPDATE_CACHE_TTL_MS + 1000;
    const expiredCheck = await gitUpdater.checkForUpdateAsync();
    assert.strictEqual(expiredCheck.fromCache, false);
    assert.ok(execCount > execCountAfterFirst);

    // npm-global check & raw GitHub fallback
    let fetchMode: 'npm' | 'raw' | 'offline' = 'npm';
    const npmUpdater = new BrainUpdater({
      packageRoot: npmGlobalPkg,
      userHome: path.join(tmpRoot, 'npm-home'),
      fetchJson: async (url) => {
        if (fetchMode === 'npm' && url.includes('registry.npmjs.org')) {
          return { ok: true, status: 200, data: { version: '2.3.0' } };
        }
        if (fetchMode === 'raw' && url.includes('raw.githubusercontent.com')) {
          return { ok: true, status: 200, data: { version: '2.4.0' } };
        }
        return { ok: false, status: fetchMode === 'offline' ? 503 : 404, data: null };
      },
    });

    const npmRes = await npmUpdater.checkForUpdateAsync({ force: true });
    assert.strictEqual(npmRes.source, 'npm-registry');
    assert.strictEqual(npmRes.latestVersion, '2.3.0');
    assert.strictEqual(npmRes.updateAvailable, true);

    fetchMode = 'raw';
    const rawRes = await npmUpdater.checkForUpdateAsync({ force: true });
    assert.strictEqual(rawRes.source, 'github-raw');
    assert.strictEqual(rawRes.latestVersion, '2.4.0');

    fetchMode = 'offline';
    const offlineRes = await npmUpdater.checkForUpdateAsync({ force: true });
    assert.strictEqual(offlineRes.updateAvailable, false);
    assert.ok(offlineRes.error);
    console.log('  ✅ Update check, 12h TTL cache & offline resilience verified');

    // ── 6. applyUpdateAsync (dirty guard, --stash, dryRun, npm/git-global) ───
    console.log('\n▶ 6. Testing applyUpdateAsync...');
    let dirtyState = true;
    const executedCmds: string[] = [];
    const applyGitPkg = path.join(tmpRoot, 'apply-git');
    ensureDir(path.join(applyGitPkg, '.git'));
    ensureDir(path.join(applyGitPkg, 'config', 'profiles'));
    writeJsonAtomic(path.join(applyGitPkg, 'package.json'), { name: 'ryuis-brain', version: '2.0.4' });
    writeJsonAtomic(path.join(applyGitPkg, 'config', 'models.json'), { models: { m1: {} } });

    const applyUpdater = new BrainUpdater({
      packageRoot: applyGitPkg,
      userHome: path.join(tmpRoot, 'apply-git-home'),
      exec: async (cmd, args) => {
        const line = `${cmd} ${args.join(' ')}`;
        executedCmds.push(line);
        if (line === 'git status --porcelain') {
          return { stdout: dirtyState ? ' M README.md\n' : '', stderr: '', exitCode: 0 };
        }
        if (line === 'git rev-parse --abbrev-ref HEAD') return { stdout: 'main\n', stderr: '', exitCode: 0 };
        if (line === 'git pull --ff-only origin main') {
          writeJsonAtomic(path.join(applyGitPkg, 'package.json'), { name: 'ryuis-brain', version: '2.0.5' });
          return { stdout: 'Updating aaa..bbb\n', stderr: '', exitCode: 0 };
        }
        return { stdout: 'ok', stderr: '', exitCode: 0 };
      },
    });

    const dryRes = await applyUpdater.applyUpdateAsync({ dryRun: true });
    assert.strictEqual(dryRes.success, true);
    assert.strictEqual(dryRes.dryRun, true);
    assert.strictEqual(dryRes.restartRequired, false);

    const blockedDirty = await applyUpdater.applyUpdateAsync();
    assert.strictEqual(blockedDirty.success, false);
    assert.ok(blockedDirty.error?.includes('Uncommitted local changes'));

    const stashedRes = await applyUpdater.applyUpdateAsync({ stash: true });
    assert.strictEqual(stashedRes.success, true);
    assert.strictEqual(stashedRes.previousVersion, '2.0.4');
    assert.strictEqual(stashedRes.newVersion, '2.0.5');
    assert.strictEqual(stashedRes.restartRequired, true);
    assert.ok(executedCmds.some((c) => c.startsWith('git stash push')));
    assert.ok(executedCmds.includes('git pull --ff-only origin main'));
    assert.ok(executedCmds.includes('git stash pop'));
    assert.strictEqual(stashedRes.homeSync?.modelsAdded.includes('m1'), true);

    const migrationRepo = path.join(tmpRoot, 'legacy-to-workspace');
    ensureDir(path.join(migrationRepo, '.git'));
    writeJsonAtomic(path.join(migrationRepo, 'package.json'), { name: 'ryuis-brain', version: '2.0.4' });
    const migrationCalls: Array<{ cmd: string; cwd?: string }> = [];
    const migrationUpdater = new BrainUpdater({
      packageRoot: migrationRepo, userHome: path.join(tmpRoot, 'migration-home'),
      exec: async (cmd, args, opts) => {
        const line = `${cmd} ${args.join(' ')}`;
        migrationCalls.push({ cmd: line, cwd: opts?.cwd });
        if (line === 'git status --porcelain') return { stdout: '', stderr: '', exitCode: 0 };
        if (line === 'git rev-parse --abbrev-ref HEAD') return { stdout: 'main', stderr: '', exitCode: 0 };
        if (line === 'git pull --ff-only origin main') {
          const pkg = path.join(migrationRepo, 'harness', 'brain');
          ensureDir(path.join(pkg, 'config'));
          fs.writeFileSync(path.join(migrationRepo, 'pnpm-workspace.yaml'), "packages: ['harness/*']");
          writeJsonAtomic(path.join(pkg, 'package.json'), { name: 'ryuis-brain', version: '2.0.9' });
          writeJsonAtomic(path.join(pkg, 'config', 'models.json'), { models: { relocated: {} } });
          writeJsonAtomic(path.join(migrationRepo, 'package.json'), { name: 'workspace', private: true, version: '0.0.0' });
        }
        return { stdout: 'ok', stderr: '', exitCode: 0 };
      },
    });
    const migrationResult = await migrationUpdater.applyUpdateAsync();
    assert.strictEqual(migrationResult.success, true);
    assert.strictEqual(migrationResult.newVersion, '2.0.9');
    assert.ok(migrationResult.homeSync?.modelsAdded.includes('relocated'));
    assert.ok(migrationCalls.some(c => c.cmd === 'npm run build' && c.cwd === migrationRepo));

    // npm-global & git-global apply commands
    const npmCommands: string[] = [];
    const npmApplyUpdater = new BrainUpdater({
      packageRoot: npmGlobalPkg,
      userHome: path.join(tmpRoot, 'apply-npm-home'),
      exec: async (cmd, args) => {
        npmCommands.push(`${cmd} ${args.join(' ')}`);
        return { stdout: 'installed', stderr: '', exitCode: 0 };
      },
    });
    const npmApplyRes = await npmApplyUpdater.applyUpdateAsync({ syncHome: false });
    assert.strictEqual(npmApplyRes.success, true);
    assert.ok(npmCommands.includes('npm install -g ryuis-brain@latest'));

    const migratedCheckout = path.join(tmpRoot, 'git-global-migrated');
    const gitGlobalCommands: string[] = [];
    const gitGlobalApplyUpdater = new BrainUpdater({
      packageRoot: gitGlobalPkg,
      userHome: path.join(tmpRoot, 'apply-gg-home'),
      gitSourceRoot: migratedCheckout,
      exec: async (cmd, args) => {
        gitGlobalCommands.push(`${cmd} ${args.join(' ')}`);
        if (cmd === 'git' && args[0] === 'clone') {
          const nested = path.join(migratedCheckout, 'harness', 'brain');
          ensureDir(nested);
          fs.writeFileSync(path.join(migratedCheckout, 'pnpm-workspace.yaml'), "packages: ['harness/*']");
          writeJsonAtomic(path.join(nested, 'package.json'), { name: 'ryuis-brain', version: '2.0.9' });
        }
        return { stdout: 'installed', stderr: '', exitCode: 0 };
      },
    });
    const ggDry = await gitGlobalApplyUpdater.applyUpdateAsync({ syncHome: false, dryRun: true });
    assert.strictEqual(ggDry.success, true);
    assert.strictEqual(gitGlobalCommands.length, 0, 'Dry run must not clone or link');
    const ggApplyRes = await gitGlobalApplyUpdater.applyUpdateAsync({ syncHome: false });
    assert.strictEqual(ggApplyRes.success, true);
    assert.strictEqual(ggApplyRes.newVersion, '2.0.9');
    assert.ok(gitGlobalCommands.includes('npm link --workspace=ryuis-brain'));
    assert.ok(!gitGlobalCommands.some(c => c.includes('npm install -g git+')));
    const conflict = await gitGlobalApplyUpdater.applyUpdateAsync({ syncHome: false });
    assert.strictEqual(conflict.success, false, 'Existing checkout must never be overwritten');
    console.log('  ✅ applyUpdateAsync modes verified');

    // ── 7. Slash Commands (/update, /doctor) ─────────────────────────────────
    console.log('\n▶ 7. Testing /update and /doctor slash commands...');
    const session = await runner.initialize();
    const updStatus = await runner.handleSlashCommand(session, '/update');
    assert.ok(updStatus && updStatus.output?.includes('Brain Update Status'));

    const updSync = await runner.handleSlashCommand(session, '/update sync');
    assert.ok(updSync && updSync.output?.includes('Brain Home Config & Profile Sync'));

    const updDry = await runner.handleSlashCommand(session, '/update apply --dry-run');
    assert.ok(updDry && updDry.output?.includes('Dry Run'));

    const docRes = await runner.handleSlashCommand(session, '/doctor');
    assert.ok(docRes && docRes.output?.includes('Brain Version:'));
    console.log('  ✅ Slash commands & doctor output verified');

    console.log('\n🎉 ALL BRAIN SELF-UPDATE & SYNC TESTS PASSED CLEANLY!');
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch (_) {}
  }
}

runUpdaterTests().catch((err) => {
  console.error('❌ Updater test failed:', err);
  process.exit(1);
});
