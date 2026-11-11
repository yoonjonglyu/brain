// tests/test_cron_and_assistant_tools.ts
// 24/7 Autonomous Secretary, Cronjob Engine & Agent Tools Integration Test

import assert from 'assert';
import path from 'path';
import fs from 'fs';
import { isValidCron, getNextCronOccurrence, parseCronExpression } from '../../src/infra/cron-utils';
import { AssistantEngine } from '../../src/modules/tasks/assistant';
import taskTool from '../../src/agent-tools/task';
import cronTool from '../../src/agent-tools/cron';
import runner from '../../src/core/engine/runner';
import stateManager from '../../src/infra/state';

async function runTests() {
  console.log('🧪 [Test Suite] Starting 24/7 Secretary, Cronjob Engine & Agent Tools Verification...\n');

  process.env.NODE_ENV = 'test';
  const tempDir = path.join(__dirname, '../..', '.brain', 'scratch', 'test_assistant_cron');
  if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
  fs.mkdirSync(tempDir, { recursive: true });

  const engine = new AssistantEngine({ dataDir: tempDir });
  const mockRunner = {
    run: async (_s: any, prompt: string) => ({
      output: `[Mock Execution Result for: ${prompt}]`,
      stats: { tokens: 50, apiCalls: 1 },
    }),
  };
  engine.runner = mockRunner;
  const assistant = require('../../src/modules/tasks/assistant');
  assistant.dataDir = tempDir;
  assistant.runner = mockRunner;

  // ── 1. Cron Utils Verification ───────────────────────────────────────────
  console.log('▶ 1. Testing Cron Expression Parsing & Next Occurrence...');
  assert.strictEqual(isValidCron('0 8 * * *'), true, '0 8 * * * must be valid');
  assert.strictEqual(isValidCron('*/15 * * * *'), true, '*/15 * * * * must be valid');
  assert.strictEqual(isValidCron('@daily'), true, '@daily alias must be valid');
  assert.strictEqual(isValidCron('invalid cron'), false, 'invalid string must be false');
  assert.strictEqual(isValidCron('60 * * * *'), false, 'minute 60 must be false');

  const baseDate = new Date('2026-10-31T07:30:00');
  const next8am = getNextCronOccurrence('0 8 * * *', baseDate);
  assert.strictEqual(next8am.getHours(), 8, 'Next occurrence should be at 08:00 local time');
  assert.strictEqual(next8am.getMinutes(), 0, 'Next occurrence minute should be 0');
  assert(next8am > baseDate, 'Next occurrence must be in the future');
  console.log('  ✅ Cron parsing and next run calculation verified.');

  // ── 2. Assistant Engine Recurring Cron Rescheduling Loop ─────────────────
  console.log('\n▶ 2. Testing Recurring Cron Loop Rescheduling...');
  const cronTask = engine.scheduleCron({
    name: 'daily-system-audit',
    schedule: '0 8 * * *',
    prompt: 'Audit all files and logs',
    deliver: 'telegram:test_chat',
    profileId: 'developer',
  });

  assert.strictEqual(cronTask.status, 'pending');
  assert.strictEqual(cronTask.cron, '0 8 * * *');
  assert.strictEqual(cronTask.deliver, 'telegram:test_chat');
  assert(new Date(cronTask.scheduledAt) > new Date(), 'Initial scheduledAt must be in the future');

  // 강제로 스케줄을 현재로 당겨서 1회 실행
  cronTask.scheduledAt = new Date().toISOString();
  await engine.executeTask(cronTask);

  // 중요: 실행 후 크론잡은 완료로 소멸하지 않고 다시 pending으로 순환해야 함
  assert.strictEqual(cronTask.status, 'pending', 'Cron task must be returned to pending after execution');
  assert(cronTask.result !== null, 'Task must contain execution result');
  assert(new Date(cronTask.scheduledAt) > new Date(), 'ScheduledAt must be updated to the next cycle');
  console.log('  ✅ Cron task successfully executed and automatically rescheduled to next cycle.');

  // ── 3. no_agent: true Fast Deterministic Script Execution ───────────────
  console.log('\n▶ 3. Testing no_agent: true Deterministic Script Execution Path...');
  const noAgentTask = engine.enqueueTask({
    title: 'quick-disk-check',
    prompt: 'node -e "console.log(\'DISK_OK_100_PERCENT\')"',
    noAgent: true,
  });

  await engine.executeTask(noAgentTask);
  assert.strictEqual(noAgentTask.status, 'completed');
  assert(typeof noAgentTask.result === 'string');
  assert(noAgentTask.result.includes('DISK_OK_100_PERCENT'), 'Script output must be captured in result');
  assert.strictEqual(noAgentTask.metadata.stats?.tokens, 0, 'no_agent execution must consume 0 LLM tokens');
  console.log('  ✅ no_agent execution verified (0 tokens consumed, stdout captured).');

  // ── 4. Agent Tool: task (enqueue, list, get, cancel) ────────────────────
  console.log('\n▶ 4. Testing Agent Tool "task"...');
  const enqRes = await taskTool.enqueueTaskAsync(
    'Refactor Database Indexing',
    'Run indexing optimization on session sqlite',
    'high',
    undefined,
    'telegram:test_chat'
  );
  assert.strictEqual(enqRes.success, true);
  assert(enqRes.taskId.startsWith('task-'));

  const listRes = await taskTool.listTasksAsync();
  assert(listRes.total >= 1);
  const foundTask = listRes.tasks.find((t) => t.id === enqRes.taskId);
  assert(foundTask !== undefined);
  assert.strictEqual(foundTask.priority, 'high');

  const getRes = await taskTool.getTaskAsync(enqRes.taskId);
  assert.strictEqual(getRes.success, true);
  assert.strictEqual(getRes.task?.title, 'Refactor Database Indexing');

  const cancelRes = await taskTool.cancelTaskAsync(enqRes.taskId, 'Test done');
  assert.strictEqual(cancelRes.success, true);
  assert.strictEqual(cancelRes.status, 'cancelled');

  const delRes = await taskTool.deleteTaskAsync(enqRes.taskId);
  assert.strictEqual(delRes.success, true);
  const afterDel = await taskTool.getTaskAsync(enqRes.taskId);
  assert.strictEqual(afterDel.success, false, 'Deleted task must not be found');
  console.log('  ✅ Agent Tool "task" (enqueue, list, get, cancel, delete) verified.');

  // ── 5. Agent Tool: cron (schedule, list, trigger, pause, resume, remove) ──
  console.log('\n▶ 5. Testing Agent Tool "cron"...');
  const cronRes = await cronTool.scheduleCronAsync(
    'morning-git-summary',
    '0 9 * * *',
    'Summarize commits from yesterday',
    undefined,
    false,
    'telegram:test_chat'
  );
  assert.strictEqual(cronRes.success, true);
  assert(cronRes.cronId && cronRes.cronId.startsWith('task-'));
  assert.strictEqual(cronRes.schedule, '0 9 * * *');

  const cronListRes = await cronTool.listCronJobsAsync();
  assert(cronListRes.total >= 1);
  const registeredCron = cronListRes.jobs.find((j) => j.id === cronRes.cronId);
  assert(registeredCron !== undefined);
  assert.strictEqual(registeredCron.name, 'morning-git-summary');

  const pauseRes = await cronTool.pauseCronJobAsync(cronRes.cronId!);
  assert.strictEqual(pauseRes.success, true);
  assert.strictEqual(pauseRes.status, 'paused');

  const resumeRes = await cronTool.resumeCronJobAsync(cronRes.cronId!);
  assert.strictEqual(resumeRes.success, true);
  assert.strictEqual(resumeRes.status, 'pending');

  const trigRes = await cronTool.triggerCronJobAsync(cronRes.cronId!);
  assert.strictEqual(trigRes.success, true);

  const remRes = await cronTool.removeCronJobAsync(cronRes.cronId!);
  assert.strictEqual(remRes.success, true);
  console.log('  ✅ Agent Tool "cron" (schedule, list, pause, resume, trigger, remove) verified.');

  // ── 6. Runner CLI Slash Command Integration (/cron & /task) ──────────────
  console.log('\n▶ 6. Testing Runner CLI /cron & /task Slash Commands...');
  const testSession = stateManager.loadSession('test-cron-runner-session');

  // /cron list
  const listCmdRes = await runner.handleSlashCommand(testSession, '/cron');
  assert(listCmdRes !== null);
  assert(listCmdRes.output.includes('정기 크론잡'));

  // /cron add
  const addCmdRes = await runner.handleSlashCommand(
    testSession,
    '/cron add "0 8 * * *" "데일리 아키텍트 브리핑" | "전날 코드 커밋 요약" --deliver telegram:test_chat'
  );
  assert(addCmdRes !== null);
  assert(addCmdRes.output.includes('크론잡 등록 완료'));
  assert(addCmdRes.output.includes('데일리 아키텍트 브리핑'));

  // /task add, /task status, /task list, /task delete
  const taskAddCmd = await runner.handleSlashCommand(testSession, '/task add 테스트 태스크 | echo hello');
  assert(taskAddCmd !== null && taskAddCmd.output.includes('비서 업무 접수 완료'));
  const taskIdMatch = taskAddCmd.output.match(/ID:\s*(task-[a-z0-9-]+)/i);
  assert(taskIdMatch, 'Task ID must be present in /task add output');
  const createdTaskId = taskIdMatch![1];

  const taskStatusCmd = await runner.handleSlashCommand(testSession, `/task status ${createdTaskId}`);
  assert(taskStatusCmd !== null && taskStatusCmd.output.includes('태스크 상세 정보'));
  assert(taskStatusCmd.output.includes('테스트 태스크'));

  const taskListCmd = await runner.handleSlashCommand(testSession, '/task list');
  assert(taskListCmd !== null && taskListCmd.output.includes('24/7 비서 태스크 현황'));

  await runner.handleSlashCommand(testSession, `/task delete ${createdTaskId}`);
  await runner.handleSlashCommand(testSession, '/cron remove 데일리 아키텍트 브리핑');
  console.log('  ✅ /cron and /task slash commands (add, status, list, delete, remove) verified.');

  // ── 7. HITL Interrupt Infinite-Loop Prevention & Sync Verification ────────
  console.log('\n▶ 7. Testing HITL Interrupt Polling Guard & syncHitlDecision...');
  let runCallCount = 0;
  engine.runner = {
    run: async () => {
      runCallCount++;
      return {
        output: '⏸️ Tier 4 approval required',
        interrupted: true,
        interruptId: 'int-test-999',
        stats: { tokens: 10, apiCalls: 1 },
      };
    },
  };
  const hitlTask = engine.enqueueTask({
    title: 'Sensitive DB Migration',
    prompt: 'Drop legacy tables',
    priority: 'critical',
  });
  await engine.executeTask(hitlTask);
  assert.strictEqual(hitlTask.status, 'pending');
  assert.strictEqual(hitlTask.metadata.interrupted, true);
  assert.strictEqual(runCallCount, 1);

  // _pollAndExecute should NOT re-execute an interrupted task awaiting HITL approval
  await engine._pollAndExecute();
  assert.strictEqual(runCallCount, 1, 'Interrupted task must NOT be re-executed by _pollAndExecute while awaiting HITL');

  // Now simulate HITL approval via syncHitlDecision
  const synced = engine.syncHitlDecision(hitlTask.id, true, {
    output: 'Migration completed safely.',
    interrupted: false,
    stats: { tokens: 25, apiCalls: 1 },
  });
  assert(synced !== null);
  assert.strictEqual(synced!.status, 'completed');
  assert.strictEqual(synced!.metadata.interrupted, undefined);
  assert.strictEqual(synced!.result, 'Migration completed safely.');
  console.log('  ✅ HITL interrupt infinite-loop prevention and syncHitlDecision verified.');

  // Clean temp
  engine.close();
  assistant.close();
  fs.rmSync(tempDir, { recursive: true, force: true });

  console.log('\n🎉 [Success] All 24/7 Secretary, Cronjob Engine & Agent Tools tests passed 100% cleanly!');
}

runTests().catch((err) => {
  console.error('❌ Test failed with error:', err);
  process.exit(1);
});
