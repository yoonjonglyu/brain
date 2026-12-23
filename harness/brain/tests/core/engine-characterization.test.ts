import assert from 'assert';
import { redirectMiddleware } from '../../src/core/middleware/redirect-middleware.js';
import { normalizeMiddleware } from '../../src/core/middleware/normalize-middleware.js';
import type { ToolMiddleware } from '../../src/kernel/contracts/middleware.js';

async function execBefore(mw: ToolMiddleware, toolCall: any): Promise<any> {
  return mw.beforeExecute ? mw.beforeExecute({ session: null as any, iteration: 0, toolCall }) : null;
}

async function runCharacterizationTests() {
  console.log('🧪 Starting Engine Middleware Characterization Tests (Safety Net)...');

  // 1. redirectMiddleware
  console.log('▶ 1. Testing redirectMiddleware');
  const r1 = await execBefore(redirectMiddleware, { skill: 'task', skillName: 'getTaskStatusAsync', args: { taskId: 'abc' } });
  assert.deepStrictEqual(r1?.modifiedCall, { skill: 'shell', skillName: 'getTaskStatusAsync', args: { taskId: 'abc' } });

  const r2 = await execBefore(redirectMiddleware, { skill: 'shell', skillName: 'getTaskAsync', args: { taskId: 'task_123' } });
  assert.deepStrictEqual(r2?.modifiedCall, { skill: 'shell', skillName: 'getTaskStatusAsync', args: { taskId: 'task_123' } });

  const r3 = await execBefore(redirectMiddleware, { skill: 'file', skillName: 'searchFilesAsync', args: { pattern: '*.ts' } });
  assert.deepStrictEqual(r3?.modifiedCall, { skill: 'file', skillName: 'findFilesAsync', args: { pattern: '*.ts' } });

  const r4 = await execBefore(redirectMiddleware, { skill: 'file', skillName: 'listDirAsync', args: { dirPath: '.' } });
  assert.deepStrictEqual(r4?.modifiedCall, { skill: 'file', skillName: 'readDirAsync', args: { dirPath: '.' } });

  const r5 = await execBefore(redirectMiddleware, { skill: 'file', skillName: 'readFileAsync', args: { filePath: 'a.txt' } });
  assert.strictEqual(r5, null);
  console.log('   ✅ redirectMiddleware behaves as expected.');

  // 2. normalizeMiddleware
  console.log('▶ 2. Testing normalizeMiddleware');
  const n1 = await execBefore(normalizeMiddleware, { skill: 'file', skillName: 'readDirAsync', args: { path: '/tmp', query: '*.js' } });
  assert.strictEqual(n1?.modifiedCall?.args?.dirPath, '/tmp');
  assert.strictEqual(n1?.modifiedCall?.args?.pattern, '*.js');

  const n2 = await execBefore(normalizeMiddleware, { skill: 'file', skillName: 'readFileAsync', args: { target: 'hello.txt', text: 'data' } });
  assert.strictEqual(n2?.modifiedCall?.args?.filePath, 'hello.txt');
  assert.strictEqual(n2?.modifiedCall?.args?.data, 'data');

  const n3 = await execBefore(normalizeMiddleware, { skill: 'shell', skillName: 'executeCommandAsync', args: { script: 'ls -la' } });
  assert.strictEqual(n3?.modifiedCall?.args?.command, 'ls -la');

  const n4 = await execBefore(normalizeMiddleware, { skill: 'editor', skillName: 'replaceInFileAsync', args: { file: 'x.ts', find: 'foo', replace: 'bar' } });
  assert.strictEqual(n4?.modifiedCall?.args?.filePath, 'x.ts');
  assert.strictEqual(n4?.modifiedCall?.args?.target, 'foo');
  assert.strictEqual(n4?.modifiedCall?.args?.replacement, 'bar');
  console.log('   ✅ normalizeMiddleware behaves as expected.');

  console.log('🎉 ALL CHARACTERIZATION TESTS PASSED CLEANLY!\n');
  process.exit(0);
}

runCharacterizationTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

