import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  compareBuildStamps,
  formatUpdatePlan,
  inspectRunningGatewayStamp,
  type BuildStamp,
} from '../../src/infra/build-stamp.js';
import { cleanStaleGatewayPid, reapScratchDirectory } from '../../src/infra/scratch-reaper.js';
import { updateHandler } from '../../src/commands/update.js';
import { createTestSandbox } from '../helpers/test-sandbox.js';

async function run(): Promise<void> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-hygiene-'));
  try {
    // 1. Build stamp comparison & stale gateway detection
    const current: BuildStamp = {
      version: '2.0.9',
      commit: 'abc1234',
      installMode: 'git',
      distMtimeMs: 1_700_000_010_000,
      capturedAt: new Date().toISOString(),
    };

    assert.strictEqual(compareBuildStamps(current, current).stale, false);
    assert.strictEqual(compareBuildStamps(null, current).stale, true);
    assert.strictEqual(
      compareBuildStamps({ ...current, version: '2.0.8' }, current).stale,
      true
    );
    assert.strictEqual(
      compareBuildStamps({ ...current, commit: 'old9999' }, current).stale,
      true
    );
    assert.strictEqual(
      compareBuildStamps({ ...current, distMtimeMs: current.distMtimeMs! - 5000 }, current).stale,
      true
    );

    const gwDir = path.join(tmpRoot, 'gateway');
    fs.mkdirSync(gwDir, { recursive: true });
    fs.writeFileSync(
      path.join(gwDir, 'heartbeat.json'),
      JSON.stringify({
        pid: 42424,
        startedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        platforms: ['telegram'],
        buildStamp: { ...current, commit: 'old9999' },
      }),
      'utf8'
    );

    const liveStale = inspectRunningGatewayStamp({
      gatewayDir: gwDir,
      currentStamp: current,
      pidChecker: (pid) => pid === 42424,
    });
    assert.strictEqual(liveStale.running, true);
    assert.strictEqual(liveStale.stale, true);
    assert.ok(liveStale.reasons.some((r) => r.includes('commit mismatch')));

    const dead = inspectRunningGatewayStamp({
      gatewayDir: gwDir,
      currentStamp: current,
      pidChecker: () => false,
    });
    assert.strictEqual(dead.running, false);
    assert.strictEqual(dead.stale, false);

    // Dead PID cleanup
    const pidFile = path.join(gwDir, 'gateway.pid');
    fs.writeFileSync(pidFile, '99999', 'utf8');
    assert.strictEqual(cleanStaleGatewayPid(gwDir, () => false), true);
    assert.strictEqual(fs.existsSync(pidFile), false);

    // 2. Scratch TTL reaper (idle, active, clock-skew, locked, dryRun)
    const scratchDir = path.join(tmpRoot, 'scratch');
    fs.mkdirSync(scratchDir, { recursive: true });
    const now = Date.now();
    const oldTime = new Date(now - 30 * 60 * 60 * 1000); // 30h ago
    const freshTime = new Date(now - 2 * 60 * 60 * 1000); // 2h ago
    const futureTime = new Date(now + 48 * 60 * 60 * 1000); // +48h clock skew

    const idleFile = path.join(scratchDir, 'old-temp.txt');
    fs.writeFileSync(idleFile, 'stale data', 'utf8');
    fs.utimesSync(idleFile, oldTime, oldTime);

    const freshFile = path.join(scratchDir, 'fresh-temp.txt');
    fs.writeFileSync(freshFile, 'fresh data', 'utf8');
    fs.utimesSync(freshFile, freshTime, freshTime);

    const lockedDir = path.join(scratchDir, 'locked-job');
    fs.mkdirSync(lockedDir, { recursive: true });
    const lockMarker = path.join(lockedDir, 'active.lock');
    fs.writeFileSync(lockMarker, '', 'utf8');
    fs.utimesSync(lockMarker, oldTime, oldTime);
    fs.utimesSync(lockedDir, oldTime, oldTime);

    const skewFile = path.join(scratchDir, 'future-skew.txt');
    fs.writeFileSync(skewFile, 'future', 'utf8');
    fs.utimesSync(skewFile, futureTime, futureTime);

    const dryRes = reapScratchDirectory({ scratchDir, nowMs: now, dryRun: true });
    assert.deepStrictEqual(dryRes.removed, ['old-temp.txt']);
    assert.ok(fs.existsSync(idleFile), 'dryRun must not delete files');

    const realRes = reapScratchDirectory({ scratchDir, nowMs: now, dryRun: false });
    assert.deepStrictEqual(realRes.removed, ['old-temp.txt']);
    assert.strictEqual(fs.existsSync(idleFile), false);
    assert.strictEqual(fs.existsSync(freshFile), true);
    assert.strictEqual(fs.existsSync(lockedDir), true);
    assert.strictEqual(fs.existsSync(skewFile), true);

    // Test sandbox teardown must preserve sibling running jobs and user worktrees.
    const fixtureRepo = path.join(tmpRoot, 'fixture-repo');
    const sentinelWorktree = path.join(fixtureRepo, '.worktrees', 'subagent-real-user-work');
    const siblingScratch = path.join(fixtureRepo, '.brain', 'scratch', 'test_in_progress');
    for (const dir of [sentinelWorktree, siblingScratch]) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'keep.txt'), 'must survive');
    }
    const sandboxA = createTestSandbox('parallel', fixtureRepo);
    const sandboxB = createTestSandbox('parallel', fixtureRepo);
    assert.notStrictEqual(sandboxA.sandboxDir, sandboxB.sandboxDir);
    sandboxA.cleanup();
    assert.ok(!fs.existsSync(sandboxA.sandboxDir));
    assert.ok(fs.existsSync(sandboxB.sandboxDir), 'Concurrent suite sandbox must survive');
    assert.ok(fs.existsSync(path.join(sentinelWorktree, 'keep.txt')), 'User worktree must survive');
    assert.ok(fs.existsSync(path.join(siblingScratch, 'keep.txt')), 'Unowned scratch must survive');
    sandboxB.cleanup();

    // 3. /update plan read-only output
    const planText = formatUpdatePlan({
      installMode: 'git',
      currentVersion: '2.0.9',
      currentCommit: 'abc1234',
      packageRoot: '/repo',
      userHome: '/home',
      dataRoot: '/data',
      gateway: liveStale,
      restartCommand: 'brain gateway restart',
    });
    assert.ok(planText.includes('Brain Update Plan (Read-Only)'));
    assert.ok(planText.includes('commit mismatch'));
    assert.ok(planText.includes('brain gateway restart'));

    const cmdRes = await updateHandler.execute(['plan'], {
      session: {} as any,
      runner: {} as any,
      rawInput: '/update plan',
    });
    assert.ok(cmdRes && cmdRes.output.includes('Brain Update Plan (Read-Only)'));

    // 4. Prompt Surface Snapshot (narrow core tool waist + <runtime_environment> contract)
    const toolsRoot = path.resolve('src/agent-tools');
    const toolDirs = fs
      .readdirSync(toolsRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(toolsRoot, d.name, 'skill.json')))
      .map((d) => d.name)
      .sort();
    assert.deepStrictEqual(
      toolDirs,
      ['clarify', 'cron', 'deck', 'editor', 'file', 'git', 'memory', 'self', 'shell', 'skill', 'system', 'task', 'voice', 'web'],
      `Core tool surface changed unexpectedly: ${toolDirs.join(', ')}`
    );

    const promptSrc = fs.readFileSync(path.resolve('src/prompts/index.ts'), 'utf8');
    for (const attr of ['session=', 'channel=', 'version=', 'profile=', 'active_model=', 'approval_mode=', 'sandbox=']) {
      assert.ok(promptSrc.includes(attr), `Missing <runtime_environment> attribute '${attr}' in src/prompts/index.ts`);
    }

    console.log('✅ runtime-hygiene.test.ts passed (build-stamp, stale gateway, scratch reaper, /update plan, prompt surface)');
  } finally {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
