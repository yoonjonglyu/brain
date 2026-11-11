import assert from 'assert';
import engine from '../../src/core/engine/engine';

async function runCharacterizationTests() {
  console.log('🧪 Starting Engine Characterization Tests (Safety Net)...');

  // 1. _redirectToolCall
  console.log('▶ 1. Testing _redirectToolCall');
  const r1 = engine._redirectToolCall('task', 'getTaskStatusAsync', { taskId: 'abc' });
  assert.deepStrictEqual(r1, { skill: 'shell', skillName: 'getTaskStatusAsync', args: { taskId: 'abc' } });

  const r2 = engine._redirectToolCall('shell', 'getTaskAsync', { taskId: 'task_123' });
  assert.deepStrictEqual(r2, { skill: 'shell', skillName: 'getTaskStatusAsync', args: { taskId: 'task_123' } });

  const r3 = engine._redirectToolCall('file', 'searchFilesAsync', { pattern: '*.ts' });
  assert.deepStrictEqual(r3, { skill: 'file', skillName: 'findFilesAsync', args: { pattern: '*.ts' } });

  const r4 = engine._redirectToolCall('file', 'listDirAsync', { dirPath: '.' });
  assert.deepStrictEqual(r4, { skill: 'file', skillName: 'readDirAsync', args: { dirPath: '.' } });

  const r5 = engine._redirectToolCall('file', 'readFileAsync', { filePath: 'a.txt' });
  assert.strictEqual(r5, null);
  console.log('   ✅ _redirectToolCall behaves as expected.');

  // 2. _normalizeToolArgs
  console.log('▶ 2. Testing _normalizeToolArgs');
  const n1 = engine._normalizeToolArgs('file', 'readDirAsync', { path: '/tmp', query: '*.js' });
  assert.strictEqual(n1.dirPath, '/tmp');
  assert.strictEqual(n1.pattern, '*.js');

  const n2 = engine._normalizeToolArgs('file', 'readFileAsync', { target: 'hello.txt', text: 'data' });
  assert.strictEqual(n2.filePath, 'hello.txt');
  assert.strictEqual(n2.data, 'data');

  const n3 = engine._normalizeToolArgs('shell', 'executeCommandAsync', { script: 'ls -la' });
  assert.strictEqual(n3.command, 'ls -la');

  const n4 = engine._normalizeToolArgs('editor', 'replaceInFileAsync', { file: 'x.ts', find: 'foo', replace: 'bar' });
  assert.strictEqual(n4.filePath, 'x.ts');
  assert.strictEqual(n4.target, 'foo');
  assert.strictEqual(n4.replacement, 'bar');
  console.log('   ✅ _normalizeToolArgs behaves as expected.');

  console.log('🎉 ALL CHARACTERIZATION TESTS PASSED CLEANLY!\n');
  process.exit(0);
}

runCharacterizationTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

