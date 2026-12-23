// tests/skills/agent-tools-hardening.test.ts
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { test } from 'node:test';
import pathGuard from '../../src/guards/path-guard.js';
import selfBoundaryGuard from '../../src/guards/rsi-boundary.js';
import editorSkill from '../../src/agent-tools/editor/index.js';
import fileSkill from '../../src/agent-tools/file/index.js';
import webSkill from '../../src/agent-tools/web/index.js';
import gitSkill from '../../src/agent-tools/git/index.js';
import taskSkill from '../../src/agent-tools/task/index.js';
import memorySkill from '../../src/agent-tools/memory/index.js';
import profileMemory from '../../src/core/memory/profile-memory.js';
import { ArtifactManager } from '../../src/core/memory/artifact-manager.js';
import { MUTATING_TOOL_OPERATIONS } from '../../src/core/seeds/index.js';

async function withTempWorkspace(fn: (wsRoot: string) => Promise<void>): Promise<void> {
  const prevRoot = pathGuard.getExplicitWorkspaceRoot();
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-tools-hardening-'));
  pathGuard.setWorkspaceRoot(tmpWs);
  try {
    await fn(tmpWs);
  } finally {
    pathGuard.setWorkspaceRoot(prevRoot);
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
}

test('editor tool handles single-file grep, invalid regex, empty-string patch, ambiguity guard, line-range validation, and scratch traversal', async () => {
  await withTempWorkspace(async (wsRoot) => {
    const fileA = path.join(wsRoot, 'single.js');
    fs.writeFileSync(fileA, 'const a = 1;\nconst dup = 10;\nconst dup = 10;\n', 'utf8');

    // 1. Single-file grepSearchAsync
    const singleGrep = await editorSkill.grepSearchAsync('dup', 'single.js');
    assert.strictEqual(singleGrep.success, true);
    assert.strictEqual(singleGrep.count, 2);

    // 2. Invalid regex returns structured error instead of throwing
    const badRegex = await editorSkill.grepSearchAsync('[unclosed', '.', true);
    assert.strictEqual(badRegex.success, false);
    assert.match(String(badRegex.error || ''), /regex/i);

    // 3. Ambiguous target is rejected unless replaceAll or startLine/endLine is set
    const ambig = await editorSkill.replaceInFileAsync('single.js', 'const dup = 10;', 'const dup = 20;');
    assert.strictEqual(ambig.success, false);
    assert.strictEqual(ambig.errorType, 'AmbiguousPatchTarget');
    assert.strictEqual(ambig.matchCount, 2);
    assert.deepStrictEqual(ambig.matchLines, [2, 3]);

    // With line anchor -> patches only line 3
    const anchored = await editorSkill.replaceInFileAsync('single.js', 'const dup = 10;', 'const dup = 30;', {
      startLine: 3,
      endLine: 3,
    });
    assert.strictEqual(anchored.success, true);
    assert.ok(fs.readFileSync(fileA, 'utf8').includes('const dup = 10;\nconst dup = 30;'));

    // With replaceAll: true -> patches all remaining occurrences
    const fileB = path.join(wsRoot, 'all.txt');
    fs.writeFileSync(fileB, 'foo\nbar\nfoo\n', 'utf8');
    const repAll = await editorSkill.replaceInFileAsync('all.txt', 'foo', 'baz', { replaceAll: true });
    assert.strictEqual(repAll.success, true);
    assert.strictEqual(fs.readFileSync(fileB, 'utf8'), 'baz\nbar\nbaz\n');

    // 4. Replacing entire content with empty string '' succeeds instead of falsy PatchTargetNotFound
    const fileClear = path.join(wsRoot, 'clear.txt');
    fs.writeFileSync(fileClear, 'ONLY_THIS', 'utf8');
    const cleared = await editorSkill.replaceInFileAsync('clear.txt', 'ONLY_THIS', '');
    assert.strictEqual(cleared.success, true, cleared.error);
    assert.strictEqual(fs.readFileSync(fileClear, 'utf8'), '');

    // 5. Invalid targetContent rejected cleanly
    const emptyTarget = await editorSkill.replaceInFileAsync('all.txt', '', 'x');
    assert.strictEqual(emptyTarget.success, false);
    assert.strictEqual(emptyTarget.errorType, 'InvalidPatchTarget');

    // 6. replaceLinesAsync rejects NaN/invalid ranges and verifies JS syntax
    const nanLines = await editorSkill.replaceLinesAsync('single.js', 'NaN', 2, 'bad');
    assert.strictEqual(nanLines.success, false);
    assert.strictEqual(nanLines.errorType, 'InvalidLineRange');

    const badJsSyntax = await editorSkill.replaceLinesAsync('single.js', 1, 1, 'const a = {{{;');
    assert.strictEqual(badJsSyntax.success, true);
    assert.strictEqual(badJsSyntax.syntaxVerified, false);
    assert.ok(badJsSyntax.syntaxError);

    // 7. writeScratchAsync rejects traversal
    const badScratch = await editorSkill.writeScratchAsync('../escape.js', 'console.log(1)');
    assert.strictEqual(badScratch.success, false);
  });
});

test('ArtifactManager preserves $&/$1 tokens in updatePlanStep and rejects invalid scratch filenames', () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-artifacts-'));
  try {
    const am = new ArtifactManager(tmpBase);
    am.createPlanFile('sess-dollar', 'Test Plan', [{ id: '1', description: 'Check price output' }]);
    const ok = am.updatePlanStep('sess-dollar', '1', true, "Cost is $& and $1 '$` test");
    assert.strictEqual(ok, true);
    const planText = am.readPlanFile('sess-dollar') || '';
    assert.ok(planText.includes("Cost is $& and $1 '$` test"), `Outcome corrupted: ${planText}`);

    assert.throws(() => am.createScratchFile('../bad.txt', 'nope'), /Invalid scratch filename/);
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});

test('file tool handles NaN endLine, creates parent dirs atomically, protects workspace root, and covers checkpoint operations', async () => {
  await withTempWorkspace(async (wsRoot) => {
    await fileSkill.writeFileAsync('nested/dir/doc.txt', 'L1\nL2\nL3');
    const sliceNan = await fileSkill.readFileAsync('nested/dir/doc.txt', 2, 'bad-end');
    assert.strictEqual(sliceNan, 'L2\nL3');

    await fileSkill.appendFileAsync('append/sub/log.txt', 'entry1\n');
    assert.ok(fs.existsSync(path.join(wsRoot, 'append/sub/log.txt')));

    await fileSkill.copyFileAsync('nested/dir/doc.txt', 'copied/sub/doc.txt');
    assert.strictEqual(fs.readFileSync(path.join(wsRoot, 'copied/sub/doc.txt'), 'utf8'), 'L1\nL2\nL3');

    // Exact missing-data error required by contract
    await assert.rejects(
      () => (fileSkill.writeFileAsync as any)('x.txt', undefined),
      /Missing required string argument 'data' for file\.writeFileAsync\(filePath, data\)\./
    );

    // Workspace root deletion must be refused
    await assert.rejects(
      () => fileSkill.deleteDirAsync('.'),
      /workspace root/i
    );

    // Checkpoint coverage checks
    for (const op of ['file.copyFileAsync', 'file.deleteDirAsync', 'web.downloadFileAsync', 'skill.updateSkillAsync', 'skill.patchSkillAsync']) {
      assert.ok(MUTATING_TOOL_OPERATIONS.has(op), `MUTATING_TOOL_OPERATIONS should include ${op}`);
    }
  });
});

test('web.downloadFileAsync enforces RSI Tier 0 write guard without touching local files on error', async () => {
  await assert.rejects(
    () =>
      selfBoundaryGuard.runInRsiMode(async () => {
        return webSkill.downloadFileAsync('https://example.com/file.txt', 'src/guards/path-guard.ts');
      }),
    /Tier 0/i
  );
});

test('git, task, and memory tools validate inputs and normalize string/numeric parameters', async () => {
  await withTempWorkspace(async (wsRoot) => {
    // 1. Git validation & isolated commit with comma-separated files string
    const emptyCommit = await gitSkill.commitAsync('   ');
    assert.strictEqual(emptyCommit.success, false);
    assert.match(String(emptyCommit.error || ''), /message/i);

    const badBranch = await gitSkill.createBranchAsync('--orphan');
    assert.strictEqual(badBranch.success, false);

    execFileSync('git', ['init'], { cwd: wsRoot, windowsHide: true });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: wsRoot, windowsHide: true });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: wsRoot, windowsHide: true });
    fs.writeFileSync(path.join(wsRoot, 'tracked.txt'), 'v1\n', 'utf8');
    fs.writeFileSync(path.join(wsRoot, 'untracked.txt'), 'skip\n', 'utf8');

    const commitRes = await gitSkill.commitAsync('Add tracked file only', 'tracked.txt' as any);
    assert.strictEqual(commitRes.success, true, commitRes.error);
    const statusAfter = await gitSkill.getStatusAsync();
    assert.ok(statusAfter.untracked.includes('untracked.txt'), 'untracked.txt should remain unstaged when only tracked.txt was passed');

    // 2. Task date validation & string status normalization
    await assert.rejects(
      () => taskSkill.enqueueTaskAsync('Bad Date Task', 'noop', 'normal', 'not-a-valid-date'),
      /Invalid scheduledAt/i
    );

    const clearRes = await taskSkill.clearTasksAsync('completed, failed' as any);
    assert.strictEqual(clearRes.success, true);

    // 3. Memory upsertAtomAsync numeric string importance coercion
    const atomRes = await memorySkill.upsertAtomAsync(
      'Preferred editor line ending check',
      'fact',
      undefined,
      undefined,
      '5' as any,
      'test-agent-hardening'
    );
    assert.strictEqual(atomRes.success, true);
    assert.strictEqual(atomRes.atom.importance, 5);
    if (atomRes.atom?.id) {
      profileMemory.deleteAtom(atomRes.atom.id);
    }
  });
});
