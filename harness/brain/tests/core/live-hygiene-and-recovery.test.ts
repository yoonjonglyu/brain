// tests/core/live-hygiene-and-recovery.test.ts
// Hermetic regression tests for live-data fixes & recurrence prevention:
// 1. DesktopSessionProbe does not cache transient Windows timeout failures
// 2. AppCatalog preserves stale non-empty cache and avoids caching empty/failed scans
// 3. CheckpointManager default excludes, auto-prune, and compactStore()
// 4. ToolExecutionJournal.recoverStaleExecutions()
// 5. ProfileMemoryManager.queryAtomsSemanticAsync recall touch on lexical fallback & vector backfill
// 6. PluginLoader.scaffoldPlugin honors dynamic BRAIN_HOME override

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DesktopSessionProbe, isTransientProbeFailure } from '../../src/modules/desktop/session-probe.js';
import { AppCatalog } from '../../src/modules/desktop/app-catalog.js';
import {
  CheckpointManager,
  DEFAULT_CHECKPOINT_EXCLUDE_MARKER,
} from '../../src/core/checkpoints/checkpoint-manager.js';
import { ToolExecutionJournal } from '../../src/infra/tool-execution-journal.js';
import { ProfileMemoryManager } from '../../src/core/memory/profile-memory.js';
import { setCustomEmbedder } from '../../src/core/memory/vector-index.js';
import { PluginLoader } from '../../src/plugins/loader.js';
import { resolveCachedNpxBin } from '../../src/plugins/mcp/mcp-transport.js';

async function run() {
  console.log('🧪 [Test Suite] Starting Live Hygiene & Recovery Regression Tests...\n');
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-hygiene-test-'));

  try {
    // ── 1. DesktopSessionProbe negative-cache guard ───────────────────────────
    console.log('▶ 1. Testing DesktopSessionProbe transient failure caching...');
    const probe = new DesktopSessionProbe(30_000);
    let probeCalls = 0;
    probe.setCustomProbeForTests(async () => {
      probeCalls++;
      if (probeCalls === 1) {
        return {
          interactive: false,
          platform: 'win32',
          sessionId: null,
          userName: 'tester',
          isSystemAccount: false,
          reason: 'timeout',
          checkedAt: Date.now(),
        };
      }
      return {
        interactive: true,
        platform: 'win32',
        sessionId: 1,
        userName: 'tester',
        isSystemAccount: false,
        checkedAt: Date.now(),
      };
    });

    const first = await probe.probe();
    assert.equal(isTransientProbeFailure(first), true);
    assert.equal(probeCalls, 1);

    // Second call must retry immediately (transient failure not cached)
    const second = await probe.probe();
    assert.equal(second.interactive, true);
    assert.equal(probeCalls, 2);

    // Third call should hit cache for verified interactive session
    const third = await probe.probe();
    assert.equal(third.interactive, true);
    assert.equal(probeCalls, 2);
    console.log('  ✅ Transient failures bypass cache; verified interactive sessions are cached');

    // ── 2. AppCatalog stale-while-error & no empty-cache poisoning ───────────
    console.log('\n▶ 2. Testing AppCatalog empty/error cache guard...');
    const catalog = new AppCatalog(10); // tiny TTL to test expiry + stale fallback
    let failMode: 'empty' | 'throw' | 'ok' = 'empty';
    catalog.setCustomProviderForTests(async () => {
      if (failMode === 'throw') throw new Error('PS timeout');
      if (failMode === 'empty') return [];
      return [{ name: 'DemoApp', executablePath: 'C:\\demo\\demo.exe', source: 'start_menu' }];
    });

    const r1 = await catalog.list();
    assert.equal(r1.length, 0);

    // Empty result must not poison cache, so immediate next call retries
    failMode = 'ok';
    const r2 = await catalog.list();
    assert.equal(r2.length, 1);
    assert.equal(r2[0].name, 'DemoApp');

    // Wait for TTL expiry and simulate transient failure: stale entries preserved
    await new Promise((r) => setTimeout(r, 25));
    failMode = 'throw';
    const r3 = await catalog.list();
    assert.equal(r3.length, 1);
    assert.equal(r3[0].name, 'DemoApp');
    console.log('  ✅ Empty/failed scans do not poison cache; stale entries preserved');

    // ── 3. CheckpointManager default excludes & compactStore ─────────────────
    console.log('\n▶ 3. Testing CheckpointManager excludes, auto-prune & compactStore...');
    const cpBase = path.join(tmpRoot, 'checkpoints');
    const ws = path.join(tmpRoot, 'ws');
    fs.mkdirSync(path.join(ws, 'node_modules'), { recursive: true });
    fs.writeFileSync(path.join(ws, 'keep.txt'), 'hello checkpoint\n');
    fs.writeFileSync(path.join(ws, 'huge.vrm'), Buffer.alloc(1024, 7));
    fs.writeFileSync(path.join(ws, 'node_modules', 'dep.js'), 'module.exports = 1;\n');

    const cpMgr = new CheckpointManager(cpBase);
    const excludePath = path.join(cpMgr.storeDir, 'info', 'exclude');
    assert.equal(fs.existsSync(excludePath), true);
    const excludeContent = fs.readFileSync(excludePath, 'utf8');
    assert.ok(excludeContent.includes(DEFAULT_CHECKPOINT_EXCLUDE_MARKER));
    assert.ok(excludeContent.includes('*.vrm'));
    assert.ok(excludeContent.includes('node_modules/'));

    const cp = await cpMgr.createCheckpoint(ws, 's1', 1, 'hygiene-test');
    assert.ok(cp, 'checkpoint should be created');
    const treeFiles = execFileSync('git', ['ls-tree', '-r', '--name-only', cp.treeHash], {
      env: { ...process.env, GIT_DIR: cpMgr.storeDir },
      encoding: 'utf8',
      windowsHide: true,
    })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    assert.ok(treeFiles.includes('keep.txt'));
    assert.equal(treeFiles.includes('huge.vrm'), false);
    assert.equal(treeFiles.some((f) => f.startsWith('node_modules/')), false);

    // Delete metadata to simulate orphan ref, then compactStore should prune ref & run gc
    const projHash = cpMgr.getProjectHash(ws);
    fs.rmSync(path.join(cpMgr.metaDir, projHash), { recursive: true, force: true });
    const compacted = await cpMgr.compactStore();
    assert.equal(compacted.prunedRefs, 1);
    assert.equal(compacted.gcRan, true);
    console.log('  ✅ Excludes, tree hygiene & compactStore verified');

    // ── 4. ToolExecutionJournal.recoverStaleExecutions ───────────────────────
    console.log('\n▶ 4. Testing ToolExecutionJournal.recoverStaleExecutions...');
    const journalPath = path.join(tmpRoot, 'tool_executions.db');
    const journal = new ToolExecutionJournal(journalPath);
    journal.recordAttempt({ toolCallId: 'old-pending', sessionId: 's1', skill: 'file', skillName: 'copyFileAsync' });
    journal.recordAttempt({ toolCallId: 'old-exec', sessionId: 's1', skill: 'file', skillName: 'writeFileAsync' });
    journal.markExecuting('old-exec');
    journal.recordAttempt({ toolCallId: 'fresh-pending', sessionId: 's1', skill: 'file', skillName: 'readFileAsync' });
    journal.recordAttempt({ toolCallId: 'done-ok', sessionId: 's1', skill: 'file', skillName: 'readFileAsync' });
    journal.markOutcome('done-ok', { status: 'succeeded', summary: 'ok' });

    // Backdate only old-pending & old-exec
    const oldIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    (journal as any).ensureDb().prepare('UPDATE tool_executions SET updated_at = ? WHERE tool_call_id IN (?, ?)').run(oldIso, 'old-pending', 'old-exec');

    const recovered = journal.recoverStaleExecutions(15 * 60 * 1000);
    assert.equal(recovered, 2);
    assert.equal(journal.getByCallId('old-pending')?.status, 'uncertain');
    assert.equal(journal.getByCallId('old-exec')?.status, 'uncertain');
    assert.equal(journal.getByCallId('fresh-pending')?.status, 'pending');
    assert.equal(journal.getByCallId('done-ok')?.status, 'succeeded');
    journal.close();
    console.log('  ✅ Stale in-flight tool recovery verified');

    // ── 5. ProfileMemory semantic fallback recall_count & backfill ───────────
    console.log('\n▶ 5. Testing ProfileMemory recall touch & vector backfill...');
    const memDir = path.join(tmpRoot, 'profiles');
    const mem = new ProfileMemoryManager(memDir);
    const atom = mem.upsertAtom({
      scopeId: 'chat',
      kind: 'preference',
      content: 'Prefers concise Korean engineering summaries',
      importance: 5,
    });
    assert.equal(atom.recallCount, 0);

    // No vectors stored yet: lexical fallback MUST still increment recall_count
    const hits = await mem.queryAtomsSemanticAsync(['chat'], 'Korean engineering');
    assert.ok(hits.length >= 1);
    assert.equal(hits[0].recallCount, 1);

    const dbAtom = mem.getDatabase().prepare('SELECT recall_count FROM memory_atoms WHERE id = ?').get(atom.id) as { recall_count: number };
    assert.equal(dbAtom.recall_count, 1);

    // Backfill with custom embedder
    setCustomEmbedder(async () => Float32Array.from([0.1, 0.2, 0.3, 0.4]));
    const backfill = await mem.backfillMissingAtomVectorsAsync(20);
    assert.equal(backfill.attempted, 1);
    assert.equal(backfill.indexed, 1);
    const vecCount = (mem.getDatabase().prepare('SELECT COUNT(*) as c FROM memory_atom_vectors').get() as { c: number }).c;
    assert.equal(vecCount, 1);
    setCustomEmbedder(null);
    mem.close();
    console.log('  ✅ Lexical fallback recall touch & vector backfill verified');

    // ── 6. PluginLoader.scaffoldPlugin honors dynamic BRAIN_HOME ─────────────
    console.log('\n▶ 6. Testing PluginLoader.scaffoldPlugin dynamic BRAIN_HOME...');
    const prevHome = process.env.BRAIN_HOME;
    const altHome = path.join(tmpRoot, 'alt-brain-home');
    process.env.BRAIN_HOME = altHome;
    try {
      const loader = new PluginLoader();
      const sc = loader.scaffoldPlugin('dynamic-home-test', { description: 'isolation check' });
      assert.equal(sc.success, true, sc.error);
      assert.ok(sc.pluginDir && path.resolve(sc.pluginDir).startsWith(path.resolve(altHome) + path.sep));
    } finally {
      if (prevHome === undefined) delete process.env.BRAIN_HOME;
      else process.env.BRAIN_HOME = prevHome;
    }
    console.log('  ✅ PluginLoader dynamic BRAIN_HOME isolation verified');

    // ── 7. resolveCachedNpxBin fast-path & safety guards ─────────────────────
    console.log('\n▶ 7. Testing resolveCachedNpxBin fast-path & safety guards...');
    const fakeCache = path.join(tmpRoot, 'npm-cache');
    const fakePkgDir = path.join(fakeCache, '_npx', 'abc123', 'node_modules', '@scope', 'demo-mcp');
    fs.mkdirSync(path.join(fakePkgDir, 'dist'), { recursive: true });
    const fakeBin = path.join(fakePkgDir, 'dist', 'index.js');
    fs.writeFileSync(fakeBin, 'console.log("ok");\n');
    fs.writeFileSync(
      path.join(fakePkgDir, 'package.json'),
      JSON.stringify({ name: '@scope/demo-mcp', version: '1.0.0', bin: { 'demo-mcp': './dist/index.js' } })
    );
    const resolvedFast = resolveCachedNpxBin('npx', ['-y', '@scope/demo-mcp', '/ws'], {
      cacheDirs: [fakeCache],
      execPath: '/node',
    });
    assert.deepEqual(resolvedFast, { command: '/node', args: [path.resolve(fakeBin), '/ws'] });
    assert.equal(
      resolveCachedNpxBin('npx', ['-y', '@scope/demo-mcp@1.2.3', '/ws'], { cacheDirs: [fakeCache] }),
      null
    );
    assert.equal(
      resolveCachedNpxBin('npx', ['-y', '@scope/missing-mcp'], { cacheDirs: [fakeCache] }),
      null
    );
    // Reject path-escaping bin entries
    const evilPkgDir = path.join(fakeCache, '_npx', 'abc123', 'node_modules', 'evil-mcp');
    fs.mkdirSync(evilPkgDir, { recursive: true });
    fs.writeFileSync(path.join(fakeCache, '_npx', 'abc123', 'evil.js'), 'evil');
    fs.writeFileSync(
      path.join(evilPkgDir, 'package.json'),
      JSON.stringify({ name: 'evil-mcp', bin: '../../evil.js' })
    );
    assert.equal(
      resolveCachedNpxBin('npx', ['-y', 'evil-mcp'], { cacheDirs: [fakeCache] }),
      null
    );
    console.log('  ✅ resolveCachedNpxBin fast-path & safety guards verified');

    console.log('\n🎉 All Live Hygiene & Recovery tests passed!');
  } finally {
    setCustomEmbedder(null);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('❌ Live Hygiene & Recovery test failed:', err);
  process.exit(1);
});
