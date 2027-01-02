// tests/core/updater-clean.test.ts
// Hermetic unit & CLI tests for data-preserving Clean Update (updater-clean.ts + /update clean)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import '../../src/composition/bootstrap.js';
import PATHS from '../../src/infra/paths.js';
import { ensureDir, writeJsonAtomic, readJson } from '../../src/infra/fs-utils.js';
import brainUpdater, {
  BrainUpdater,
  assertUserDataOutsideTarget,
  isPathInside,
} from '../../src/infra/updater.js';
import { updateHandler } from '../../src/commands/update.js';
import { withLocale } from '../../src/infra/i18n/index.js';

async function runCleanUpdateTests() {
  console.log('🧪 [Test Suite] Starting Clean Update Tests...\n');

  const tmpRoot = path.join(PATHS.data, `test_updater_clean_${Date.now()}`);
  ensureDir(tmpRoot);

  try {
    // ── 1. Path containment helpers ──────────────────────────────────────────
    console.log('▶ 1. Testing isPathInside & assertUserDataOutsideTarget...');
    const codeDir = path.join(tmpRoot, 'code');
    const nestedData = path.join(codeDir, 'data');
    const safeHome = path.join(tmpRoot, 'home');
    const safeData = path.join(safeHome, 'data');
    assert.equal(isPathInside(nestedData, codeDir), true);
    assert.equal(isPathInside(codeDir, codeDir), true);
    assert.equal(isPathInside(safeHome, codeDir), false);
    assert.doesNotThrow(() => assertUserDataOutsideTarget(codeDir, safeHome, safeData));
    assert.throws(() => assertUserDataOutsideTarget(codeDir, codeDir, safeData), /user home/i);
    assert.throws(() => assertUserDataOutsideTarget(codeDir, safeHome, nestedData), /data directory/i);
    console.log('  ✅ Boundary checks verified');

    // ── 2. Safety boundary blocks even on dryRun or confirm:true ─────────────
    console.log('\n▶ 2. Testing safety boundary fail-closed in cleanUpdateAsync...');
    const overlapRepo = path.join(tmpRoot, 'overlap-repo');
    ensureDir(path.join(overlapRepo, '.git'));
    writeJsonAtomic(path.join(overlapRepo, 'package.json'), { name: 'ryuis-brain', version: '2.2.1' });
    const overlapHome = path.join(overlapRepo, '.brain');
    ensureDir(overlapHome);

    let overlapExecCalled = false;
    const overlapUpdater = new BrainUpdater({
      packageRoot: overlapRepo,
      userHome: overlapHome,
      dataDir: path.join(overlapHome, 'data'),
      exec: async () => {
        overlapExecCalled = true;
        return { stdout: '', stderr: '', exitCode: 0 };
      },
    });
    const overlapDry = await overlapUpdater.cleanUpdateAsync({ dryRun: true });
    assert.equal(overlapDry.success, false);
    assert.equal(overlapDry.clean, true);
    assert.match(overlapDry.error || '', /overlaps target code path/i);
    assert.equal(overlapExecCalled, false);

    const overlapConfirm = await overlapUpdater.cleanUpdateAsync({ confirm: true, force: true });
    assert.equal(overlapConfirm.success, false);
    assert.equal(overlapExecCalled, false);
    console.log('  ✅ Safety boundary blocks dryRun & confirm:true');

    // ── 3. Git mode: confirmation gate, dirty guard, and forced full sequence ─
    console.log('\n▶ 3. Testing git mode clean update...');
    const gitRepo = path.join(tmpRoot, 'git-repo');
    const gitHome = path.join(tmpRoot, 'git-home');
    const gitData = path.join(gitHome, 'data');
    ensureDir(path.join(gitRepo, '.git'));
    ensureDir(gitData);
    writeJsonAtomic(path.join(gitRepo, 'package.json'), { name: 'ryuis-brain', version: '2.2.1' });
    fs.writeFileSync(path.join(gitRepo, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
    const sentinelSettings = { customSetting: 'preserve-me', version: 42 };
    writeJsonAtomic(path.join(gitHome, 'config', 'settings.json'), sentinelSettings);
    const sentinelEnv = path.join(gitHome, '.env');
    fs.writeFileSync(sentinelEnv, 'GEMINI_API_KEY=keep-me\n');

    let gitCalls: string[] = [];
    const gitUpdater = new BrainUpdater({
      packageRoot: gitRepo,
      userHome: gitHome,
      dataDir: gitData,
      exec: async (cmd, args) => {
        const line = `${cmd} ${args.join(' ')}`;
        gitCalls.push(line);
        if (line === 'git status --porcelain') {
          return { stdout: ' M dirty.txt\n', stderr: '', exitCode: 0 };
        }
        if (line === 'git rev-parse --abbrev-ref HEAD') {
          return { stdout: 'main\n', stderr: '', exitCode: 0 };
        }
        if (line === 'pnpm --version') {
          return { stdout: '9.0.0\n', stderr: '', exitCode: 0 };
        }
        return { stdout: 'ok\n', stderr: '', exitCode: 0 };
      },
    });

    // Without confirm: blocked with confirmationRequired & zero destructive commands
    const noConfirm = await gitUpdater.cleanUpdateAsync({});
    assert.equal(noConfirm.success, false);
    assert.equal(noConfirm.confirmationRequired, true);
    assert.equal(noConfirm.dirtyWorkingTree, true);
    assert.equal(noConfirm.targetCodePath, path.resolve(gitRepo));
    assert.equal(noConfirm.preservedPaths.userHome, path.resolve(gitHome));
    assert.equal(noConfirm.preservedPaths.dataDir, path.resolve(gitData));
    assert.equal(gitCalls.some((c) => c.includes('reset --hard') || c.includes('clean -fdx')), false);

    // Invalid branch rejected
    const badBranch = await gitUpdater.cleanUpdateAsync({ confirm: true, force: true, branch: '-bad;rm' });
    assert.equal(badBranch.success, false);
    assert.match(badBranch.error || '', /Invalid git branch/i);

    // With confirm:true but dirty and without force: blocked
    gitCalls = [];
    const dirtyBlocked = await gitUpdater.cleanUpdateAsync({ confirm: true });
    assert.equal(dirtyBlocked.success, false);
    assert.match(dirtyBlocked.error || '', /--force/i);
    assert.equal(gitCalls.some((c) => c.includes('reset --hard')), false);

    // With confirm:true and force:true: executes full sequence even at same version, preserves user data
    gitCalls = [];
    const forced = await gitUpdater.cleanUpdateAsync({ confirm: true, force: true });
    assert.equal(forced.success, true, forced.error);
    assert.equal(forced.clean, true);
    assert.equal(forced.previousVersion, '2.2.1');
    assert.equal(forced.newVersion, '2.2.1');
    assert.ok(gitCalls.includes('git fetch --all --prune'));
    assert.ok(gitCalls.includes('git rev-parse --verify origin/main'));
    assert.ok(gitCalls.includes('git reset --hard origin/main'));
    assert.ok(gitCalls.includes('git clean -fdx'));
    assert.ok(gitCalls.includes('pnpm install'));
    assert.ok(gitCalls.includes('pnpm run build'));
    assert.deepEqual(readJson(path.join(gitHome, 'config', 'settings.json')), sentinelSettings);
    assert.equal(fs.readFileSync(sentinelEnv, 'utf8'), 'GEMINI_API_KEY=keep-me\n');
    console.log('  ✅ Git clean update sequence & data preservation verified');

    // ── 4. npm-global mode: dryRun + confirmed uninstall/sweep/reinstall ─────
    console.log('\n▶ 4. Testing npm-global mode clean update...');
    const npmPkg = path.join(tmpRoot, 'npm-global', 'node_modules', 'ryuis-brain');
    const npmHome = path.join(tmpRoot, 'npm-home');
    ensureDir(npmPkg);
    ensureDir(npmHome);
    writeJsonAtomic(path.join(npmPkg, 'package.json'), { name: 'ryuis-brain', version: '2.2.1' });

    const npmCalls: string[] = [];
    const npmUpdater = new BrainUpdater({
      packageRoot: npmPkg,
      userHome: npmHome,
      dataDir: path.join(npmHome, 'data'),
      exec: async (cmd, args) => {
        npmCalls.push(`${cmd} ${args.join(' ')}`);
        return { stdout: 'ok\n', stderr: '', exitCode: 0 };
      },
    });

    const npmDry = await npmUpdater.cleanUpdateAsync({ dryRun: true, version: '2.2.1' });
    assert.equal(npmDry.success, true);
    assert.equal(npmDry.dryRun, true);
    assert.equal(npmCalls.length, 0);

    const npmRun = await npmUpdater.cleanUpdateAsync({ confirm: true, version: '2.2.1', syncHome: false });
    assert.equal(npmRun.success, true, npmRun.error);
    assert.deepEqual(npmCalls, [
      'npm uninstall -g ryuis-brain',
      'npm install -g ryuis-brain@2.2.1 --force',
    ]);
    // Leftover directory was swept cleanly while npmHome remains intact
    assert.equal(fs.existsSync(npmPkg), false);
    assert.equal(fs.existsSync(npmHome), true);
    console.log('  ✅ npm-global clean update verified');

    // ── 5. git-global mode: removes old checkout, clones fresh, builds, links ─
    console.log('\n▶ 5. Testing git-global mode clean update...');
    const gitGlobalPkg = path.join(tmpRoot, 'gg', 'node_modules', 'ryuis-brain');
    const ggSource = path.join(tmpRoot, 'gg-source');
    const ggHome = path.join(tmpRoot, 'gg-home');
    ensureDir(gitGlobalPkg);
    ensureDir(ggSource);
    ensureDir(ggHome);
    fs.writeFileSync(path.join(ggSource, 'stale.txt'), 'old');
    writeJsonAtomic(path.join(gitGlobalPkg, 'package.json'), {
      name: 'ryuis-brain',
      version: '2.2.0',
      _resolved: 'git+https://github.com/yoonjonglyu/brain.git#abc',
    });

    const ggCalls: string[] = [];
    const ggUpdater = new BrainUpdater({
      packageRoot: gitGlobalPkg,
      userHome: ggHome,
      dataDir: path.join(ggHome, 'data'),
      gitSourceRoot: ggSource,
      exec: async (cmd, args) => {
        const line = `${cmd} ${args.join(' ')}`;
        ggCalls.push(line);
        if (cmd === 'git' && args[0] === 'clone') {
          ensureDir(path.join(ggSource, 'harness', 'brain'));
          fs.writeFileSync(path.join(ggSource, 'pnpm-workspace.yaml'), "packages: ['harness/*']");
          writeJsonAtomic(path.join(ggSource, 'harness', 'brain', 'package.json'), {
            name: 'ryuis-brain',
            version: '2.2.1',
          });
        }
        return { stdout: 'ok\n', stderr: '', exitCode: 0 };
      },
    });

    const ggRun = await ggUpdater.cleanUpdateAsync({ confirm: true, branch: 'main', syncHome: false });
    assert.equal(ggRun.success, true, ggRun.error);
    assert.equal(ggRun.newVersion, '2.2.1');
    assert.equal(fs.existsSync(path.join(ggSource, 'stale.txt')), false);
    assert.ok(ggCalls.some((c) => c.startsWith('git clone --depth 1 -b main ')));
    assert.ok(ggCalls.some((c) => c === 'npm link --workspace=ryuis-brain'));
    assert.equal(fs.existsSync(ggHome), true);
    console.log('  ✅ git-global clean update verified');

    // ── 6. /update clean CLI warning & dry-run (EN/KO) ───────────────────────
    console.log('\n▶ 6. Testing /update clean CLI warning output...');
    const dummyCtx: any = {
      rawInput: '/update clean',
      flags: {},
      session: { id: 's1', history: [] },
    };
    const origCleanUpdate = brainUpdater.cleanUpdateAsync.bind(brainUpdater);
    brainUpdater.cleanUpdateAsync = async () => ({
      clean: true,
      success: true,
      dryRun: true,
      installMode: 'git',
      previousVersion: '2.2.2',
      newVersion: '2.2.2',
      targetCodePath: codeDir,
      preservedPaths: { userHome: safeHome, dataDir: safeData },
      dirtyWorkingTree: false,
      steps: [],
      restartRequired: false,
      gatewayRestarted: false,
    });
    try {
      const warnOutEn = await withLocale('en', () => updateHandler.execute(['clean'], dummyCtx));
      assert.ok(warnOutEn);
      assert.match(warnOutEn.output, /Confirmation Required/i);
      assert.match(warnOutEn.output, /\/update clean --confirm/);
      assert.match(warnOutEn.output, /BRAIN_HOME/);
      assert.match(warnOutEn.output, /dataDir/);

      const warnOutKo = await withLocale('ko', () => updateHandler.execute(['clean'], dummyCtx));
      assert.ok(warnOutKo);
      assert.match(warnOutKo.output, /확인 필요/);
      assert.match(warnOutKo.output, /\/update clean --confirm/);
    } finally {
      brainUpdater.cleanUpdateAsync = origCleanUpdate;
    }

    const helpOut = await withLocale('en', () => updateHandler.execute(['help'], { ...dummyCtx, rawInput: '/update help' }));
    assert.ok(helpOut);
    assert.match(helpOut.output, /\/update clean/);
    console.log('  ✅ /update clean CLI warnings & help verified');

    console.log('\n🎉 All Clean Update tests passed!');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runCleanUpdateTests().catch((err) => {
  console.error('❌ Clean Update test failed:', err);
  process.exit(1);
});
