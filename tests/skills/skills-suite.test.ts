// tests/skills/skills-suite.test.ts
// Automated test suite for atomic tools (web, git, editor, system)

import assert from 'assert';
import path from 'path';
import fs from 'fs';
import skills from '../../src/agent-tools/index.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

async function runSkillsTestSuite() {
  console.log('🧪 [Test Suite] Starting Comprehensive Skills Verification (Harness2 & Hermes)\n');

  // Test 1: Editor Skill (grepSearch, replaceInFile, executeSnippet)
  console.log('  📝 1. Testing skillbook/editor...');
  const editor = skills.editor.execute;

  // 1.1 Grep Search
  const grepRes = await editor.grepSearchAsync('HarnessSpec', 'src', false, true, 5);
  assert.strictEqual(typeof grepRes.count, 'number', 'Grep count should be a number');
  assert.ok(grepRes.count > 0, 'Should find HarnessSpec in src directory');
  console.log(`    ✅ grepSearchAsync found ${grepRes.count} occurrences of "HarnessSpec"`);

  // 1.2 Replace In File (Patch)
  const testDir = path.resolve(PROJECT_ROOT, 'data/test_editor');
  if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });
  fs.mkdirSync(testDir, { recursive: true });

  const testFilePath = path.join(testDir, 'sample.txt');
  fs.writeFileSync(testFilePath, 'hello world\nconst x = 10;\nfarewell world', 'utf8');

  const patchRes = await editor.replaceInFileAsync(
    path.relative(PROJECT_ROOT, testFilePath),
    'const x = 10;',
    'const x = 20; // patched'
  );
  assert.strictEqual(patchRes.success, true, 'replaceInFileAsync should succeed');
  const updatedContent = fs.readFileSync(testFilePath, 'utf8');
  assert.ok(updatedContent.includes('const x = 20; // patched'), 'File content should be patched');
  console.log('    ✅ replaceInFileAsync (targeted patch) verified');

  // 1.3 Inline Snippet Execution (REPL)
  const jsCode = 'const a = [1, 2, 3]; console.log("SUM:" + a.reduce((x, y) => x + y, 0));';
  const jsRes = await editor.executeSnippetAsync('javascript', jsCode);
  assert.strictEqual(jsRes.success, true, 'JS snippet should execute with code 0');
  assert.strictEqual(jsRes.stdout, 'SUM:6', 'JS snippet stdout should match');

  const pyCode = 'import sys; print("PY_VER:" + sys.version.split()[0])';
  const pyRes = await editor.executeSnippetAsync('python', pyCode);
  assert.strictEqual(pyRes.success, true, 'Python snippet should execute with code 0');
  assert.ok(pyRes.stdout.startsWith('PY_VER:'), 'Python snippet stdout should match');
  console.log(`    ✅ executeSnippetAsync (Node.js & Python REPL) verified (${pyRes.stdout})`);

  // Cleanup editor test dir
  if (fs.existsSync(testDir)) fs.rmSync(testDir, { recursive: true, force: true });

  // Test 2: Git Skill (getStatus, getDiff, getLog)
  console.log('\n  🌿 2. Testing skillbook/git...');
  const git = skills.git.execute;

  const status = await git.getStatusAsync();
  assert.ok(status.branch, 'Branch must be identified');
  console.log(`    ✅ getStatusAsync active branch: [${status.branch}]`);

  const log = await git.getLogAsync(3);
  assert.ok(Array.isArray(log.commits), 'Commits must be an array');
  assert.ok(log.commits.length > 0, 'Must retrieve recent commits');
  console.log(`    ✅ getLogAsync retrieved ${log.commits.length} recent commits (Latest: ${log.commits[0].hash})`);

  const diff = await git.getDiffAsync();
  assert.strictEqual(typeof diff.diff, 'string', 'Diff output should be a string');
  console.log('    ✅ getDiffAsync verified');

  // Test 3: System Skill (getDiagnostics, checkPort, checkDependencies)
  console.log('\n  🖥️ 3. Testing skillbook/system...');
  const system = skills.system.execute;

  const diag = await system.getDiagnosticsAsync();
  assert.ok(diag.platform, 'Platform must be identified');
  assert.ok(diag.memory.totalMB > 0, 'Total memory must be > 0');
  assert.ok(diag.nodeVersion, 'Node version must be identified');
  console.log(`    ✅ getDiagnosticsAsync: ${diag.platform} ${diag.arch}, Node ${diag.nodeVersion}, Python: ${diag.pythonVersion}`);

  // Test port check with an arbitrary port
  const portRes = await system.checkPortAsync(49152);
  assert.strictEqual(typeof portRes.inUse, 'boolean', 'inUse should be boolean');
  console.log(`    ✅ checkPortAsync: Port 49152 status = ${portRes.status}`);

  const depRes = await system.checkDependenciesAsync();
  assert.strictEqual(depRes.packageName, 'ryuis-brain', 'Package name should be ryuis-brain');
  assert.ok(depRes.installedCount > 0, 'Installed dependencies should be > 0');
  console.log(`    ✅ checkDependenciesAsync: ${depRes.installedCount} dependencies verified`);

  // Test 4: Web Skill (searchWebAsync, fetchUrlContentAsync)
  console.log('\n  🌐 4. Testing skillbook/web...');
  const web = skills.web.execute;

  const searchRes = await web.searchWebAsync('nodejs', 3);
  assert.strictEqual(searchRes.query, 'nodejs', 'Query must match');
  assert.ok(Array.isArray(searchRes.results), 'Results should be an array');
  console.log(`    ✅ searchWebAsync returned ${searchRes.results.length} results`);

  // Test 5: Antigravity-Style Scratch Script & Bundled Skill Script Execution
  console.log('\n  🚀 5. Testing Scratch Scripts (editor.runScratchScriptAsync) & Skill Bundled Scripts...');
  const skillTool = skills.skill.execute;

  const scratchRunRes = await editor.runScratchScriptAsync(
    'test_scratch_sum.js',
    'const nums = process.argv.slice(2).map(Number); console.log("SCRATCH_SUM:" + nums.reduce((a, b) => a + b, 0));',
    ['10', '32']
  );
  assert.strictEqual(scratchRunRes.success, true, `Scratch script should succeed: ${scratchRunRes.error || scratchRunRes.stderr}`);
  assert.ok(scratchRunRes.stdout.includes('SCRATCH_SUM:42'), 'Scratch script stdout should include SCRATCH_SUM:42');
  await editor.cleanScratchAsync('test_scratch_sum.js');
  console.log('    ✅ editor.runScratchScriptAsync & cleanScratchAsync verified');

  const tmpSkillName = 'tmp-script-distill-test';
  await skillTool.createSkillAsync(
    tmpSkillName,
    'Temporary test skill for bundled script verification',
    'Run cli.js via skill.runSkillScriptAsync.',
    ['skill'],
    ['tmp-test'],
    'local'
  );
  const writeScriptRes = await skillTool.writeSkillScriptAsync(
    tmpSkillName,
    'cli.js',
    'console.log("SKILL_CLI:" + process.argv.slice(2).join(","));',
    'local'
  );
  assert.strictEqual(writeScriptRes.success, true, `writeSkillScriptAsync failed: ${writeScriptRes.error}`);

  const runScriptRes = await skillTool.runSkillScriptAsync(tmpSkillName, 'cli.js', ['--mode', 'test']);
  assert.strictEqual(runScriptRes.success, true, `runSkillScriptAsync failed: ${runScriptRes.error || runScriptRes.stderr}`);
  assert.ok(runScriptRes.stdout.includes('SKILL_CLI:--mode,test'), 'Bundled skill script stdout must match');

  const removeRes = await skillTool.removeSkillAsync(tmpSkillName, 'local');
  assert.strictEqual(removeRes.success, true, 'Temporary test skill should be removed cleanly');
  console.log('    ✅ skill.writeSkillScriptAsync & skill.runSkillScriptAsync verified');

  // Cleanup & Summary
  console.log('\n🎉 [Success] All newly implemented skills (editor, git, system, web, scratch/skill scripts) passed 100% cleanly!\n');
}

runSkillsTestSuite().catch((err) => {
  console.error('❌ [Failure] Skills test suite failed:', err);
  process.exit(1);
});
