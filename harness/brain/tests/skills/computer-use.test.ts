// tests/skills/computer-use.test.ts
// Comprehensive test suite for Antigravity-grade Computer Use & OS Skills

import assert from 'assert';
import path from 'path';
import fs from 'fs';
import { isTestEnvironment } from '../../src/infra/paths.js';
import skills from '../../src/agent-tools/index.js';
import { desktopDriver, type DesktopExecutor } from '../../src/modules/desktop/index.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '../..');

async function runComputerUseSuite() {
  console.log('🖥️ [Computer Use Suite] Starting Antigravity OS & Task Skills Verification\n');

  // ==========================================
  // 1. File Skill: Line ranges & Find Files
  // ==========================================
  console.log('  📂 1. Testing skillbook/file enhancements...');
  const file = skills.file.execute;

  // 1.1 Line-sliced reading
  const testLinesPath = path.resolve(PROJECT_ROOT, '.brain/scratch/lines_test.txt');
  fs.mkdirSync(path.dirname(testLinesPath), { recursive: true });
  fs.writeFileSync(testLinesPath, 'Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6\nLine 7', 'utf8');

  const fullContent = await file.readFileAsync('.brain/scratch/lines_test.txt');
  assert.strictEqual(fullContent.split('\n').length, 7, 'Full read must return all 7 lines');

  const sliceContent = await file.readFileAsync('.brain/scratch/lines_test.txt', 2, 4);
  assert.strictEqual(sliceContent, 'Line 2\nLine 3\nLine 4', 'startLine=2, endLine=4 must slice correctly');
  console.log('    ✅ readFileAsync line slicing (startLine=2, endLine=4) verified');

  // 1.2 findFilesAsync
  const findRes = await file.findFilesAsync('lines_test.txt');
  assert.strictEqual(findRes.success, true);
  assert.ok(findRes.count >= 1, 'Should find lines_test.txt');
  console.log(`    ✅ findFilesAsync matched ${findRes.count} file(s)`);

  // 1.3 moveFileAsync
  const movedPath = path.resolve(PROJECT_ROOT, '.brain/scratch/lines_test_moved.txt');
  if (fs.existsSync(movedPath)) fs.unlinkSync(movedPath);
  const fileMoveRes = await file.moveFileAsync('.brain/scratch/lines_test.txt', '.brain/scratch/lines_test_moved.txt');
  assert.strictEqual(fileMoveRes.success, true);
  assert.strictEqual(fs.existsSync(movedPath), true, 'Moved file should exist');
  assert.strictEqual(fs.existsSync(testLinesPath), false, 'Original file should no longer exist');
  console.log('    ✅ moveFileAsync verified');
  fs.unlinkSync(movedPath);

  // ==========================================
  // 2. Shell Skill: Background Tasks & Timeouts
  // ==========================================
  console.log('\n  ⚡ 2. Testing skillbook/shell background tasks & timeout management...');
  const shell = skills.shell.execute;

  // 2.1 Fast sync execution
  const syncOut = await shell.executeCommandAsync('node -e "console.log(\'SYNC_OK\')"');
  assert.ok(syncOut.includes('SYNC_OK'), 'Fast command should return output synchronously');
  console.log('    ✅ executeCommandAsync fast sync path verified');

  // 2.2 Background transition on timeout
  console.log('    ⏳ Testing automatic backgrounding on waitMsBeforeAsync (1200ms)...');
  const bgOut = await shell.executeCommandAsync('node -e "setTimeout(() => console.log(\'DONE_LATER\'), 5000)"', 1200);
  assert.ok(bgOut.includes('[Background Task Started]'), 'Should return background task message');
  const taskIdMatch = bgOut.match(/Task ID: (task_[^\s()]+)/);
  assert.ok(taskIdMatch, 'Task ID should be extracted');
  const taskId = taskIdMatch[1];
  console.log(`    ✅ Background transition triggered for Task ID: ${taskId}`);

  // 2.3 listTasksAsync
  const taskList = await shell.listTasksAsync();
  assert.strictEqual(taskList.success, true);
  assert.ok(taskList.tasks.some((t: any) => t.taskId === taskId), 'Task should be present in listTasksAsync');
  console.log(`    ✅ listTasksAsync verified (${taskList.count} tasks registered)`);

  // 2.4 getTaskStatusAsync
  const statusRes = await shell.getTaskStatusAsync(taskId);
  assert.strictEqual(statusRes.success, true);
  assert.strictEqual(statusRes.status, 'running');
  console.log(`    ✅ getTaskStatusAsync verified (status: ${statusRes.status}, PID: ${statusRes.pid})`);

  // 2.5 killTaskAsync
  const killRes = await shell.killTaskAsync(taskId);
  assert.strictEqual(killRes.success, true);
  const postKill = await shell.getTaskStatusAsync(taskId);
  assert.strictEqual(postKill.status, 'killed');
  console.log(`    ✅ killTaskAsync verified (Task ${taskId} killed)`);

  // ==========================================
  // 3. System Skill: Computer Use & GUI Automation
  // ==========================================
  console.log('\n  🖱️ 3. Testing skillbook/system Computer Use & GUI capabilities...');
  const system = skills.system.execute;

  const sessionHealth = await desktopDriver.getSessionHealth();
  if (isTestEnvironment() || !sessionHealth.interactive) {
    console.log(`    ℹ️ Headless/non-interactive session detected (${sessionHealth.reason || 'no display'}); installing mock DesktopExecutor.`);
    const headlessScreen = {
      virtualLeft: 0,
      virtualTop: 0,
      virtualWidth: 1920,
      virtualHeight: 1080,
      primaryWidth: 1920,
      primaryHeight: 1080,
      dpiScale: 1,
    };
    let cursor = { x: 0, y: 0 };
    const mockWin = {
      handle: '1001',
      pid: process.pid,
      processName: 'node',
      title: 'Headless CI Session',
      bounds: { x: 0, y: 0, width: 1280, height: 720 },
      isActive: true,
      isMinimized: false,
      isMaximized: false,
    };
    const dummyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const mockExec: DesktopExecutor = {
      async getScreenInfo() { return headlessScreen; },
      async getCursorPosition() { return cursor; },
      async listWindows() { return [mockWin]; },
      async getActiveWindow() { return mockWin; },
      async focusWindow() { return { success: true, window: mockWin }; },
      async capture(opts) {
        const buf = Buffer.from(dummyPngBase64, 'base64');
        if (opts.savePath) {
          fs.mkdirSync(path.dirname(opts.savePath), { recursive: true });
          fs.writeFileSync(opts.savePath, buf);
        }
        return {
          format: opts.format,
          width: headlessScreen.virtualWidth,
          height: headlessScreen.virtualHeight,
          originalWidth: headlessScreen.virtualWidth,
          originalHeight: headlessScreen.virtualHeight,
          screen: headlessScreen,
          activeWindow: mockWin,
          sizeBytes: buf.length,
          base64: opts.includeBase64 ? dummyPngBase64 : undefined,
          uiElements: [],
        };
      },
      async move(pxX, pxY) { cursor = { x: pxX, y: pxY }; },
      async click(pxX, pxY) { cursor = { x: pxX, y: pxY }; },
      async drag(_x1, _y1, x2, y2) { cursor = { x: x2, y: y2 }; },
      async scroll() {},
      async typeText() {},
      async sendHotkey() {},
      async getUiTree() { return []; },
    };
    desktopDriver.setCustomExecutor(mockExec);
  }

  try {
    // 3.1 Screen Capture
    const shotPath = path.resolve(PROJECT_ROOT, '.brain/scratch/cu_screenshot.png');
    if (fs.existsSync(shotPath)) fs.unlinkSync(shotPath);

    const shotRes = await system.captureScreenAsync(shotPath);
    assert.strictEqual(shotRes.success, true);
    assert.ok(shotRes.width > 0 && shotRes.height > 0, 'Screen bounds should be valid');
    assert.strictEqual(fs.existsSync(shotPath), true, 'Screenshot file must be created on disk');
    assert.ok(fs.statSync(shotPath).size > 0, 'Screenshot file must not be empty');
    console.log(`    ✅ captureScreenAsync: ${shotRes.width}x${shotRes.height} (${shotRes.sizeBytes} bytes) captured`);
    fs.unlinkSync(shotPath);

    // 3.2 Clipboard Get & Set
    const testClip = `Brain_CU_Clip_${Date.now()}`;
    await system.setClipboardAsync(testClip);
    const clipGet = await system.getClipboardAsync();
    assert.strictEqual(clipGet.content, testClip, 'Clipboard content must match written value');
    console.log(`    ✅ Clipboard set & get verified: "${clipGet.content}"`);

    // 3.3 List Processes
    const procRes = await system.listProcessesAsync('node');
    assert.strictEqual(procRes.success, true);
    assert.ok(procRes.count > 0, 'Should find running node processes');
    console.log(`    ✅ listProcessesAsync found ${procRes.count} node process(es)`);

    // 3.4 Mouse Move & Click
    const moveRes = await system.mouseMoveAsync(100, 100);
    assert.strictEqual(moveRes.success, true);
    assert.strictEqual(moveRes.x, 100);
    assert.strictEqual(moveRes.y, 100);
    console.log('    ✅ mouseMoveAsync verified');

    const clickRes = await system.mouseClickAsync(100, 100, 'left', false);
    assert.strictEqual(clickRes.success, true);
    assert.strictEqual(clickRes.button, 'left');
    console.log('    ✅ mouseClickAsync verified');

    // 3.5 Active Window
    const winRes = await system.getActiveWindowAsync();
    assert.strictEqual(winRes.success, true);
    console.log(`    ✅ getActiveWindowAsync verified (PID: ${winRes.pid}, Title: "${winRes.title}")`);

    // 3.6 Existing system diagnostics regression test
    const diag = await system.getDiagnosticsAsync();
    assert.ok(diag.platform);
    assert.ok(diag.memory.totalMB > 0);
    console.log('    ✅ Existing system diagnostics verified');
  } finally {
    desktopDriver.setCustomExecutor(null);
    await desktopDriver.dispose();
  }

  // ==========================================
  // Summary
  // ==========================================
  console.log('\n🎉 [Success] All Antigravity Computer Use & OS Skills passed 100% cleanly!\n');
}

runComputerUseSuite().catch((err) => {
  console.error('❌ [Failure] Computer Use test suite failed:', err);
  process.exit(1);
});
