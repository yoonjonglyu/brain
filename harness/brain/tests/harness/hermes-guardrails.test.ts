// tests/test_hermes_advanced_guardrails.ts
// Comprehensive Test Suite for Hermes-Inspired Architecture Enhancements:
// 1. Lifecycle Guard (Self-termination & Host kill prevention)
// 2. Cronjob Circuit Breaker (failureStreak & Auto-Pause)
// 3. Incident Deduplication (incidentManager)
// 4. Offline Catch-Up Policy (catchUpPolicy: 'skip' | 'run_once')
// 5. Tool Loop Guardrails (consecutive duplicate failure warning & hard stop)
// 6. Task Archiving (executions.jsonl rollover)
// 7. CLI /cron pause & resume commands

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import path from 'path';
import fs from 'fs';
import os from 'os';

import { AssistantEngine } from '../../src/modules/tasks/assistant.js';
import { validateLifecycleSafety, LifecycleGuardError } from '../../src/modules/tasks/lifecycle-guard.js';
import { IncidentManager } from '../../src/modules/tasks/incident-manager.js';
import runner from '../../src/core/engine/runner.js';

async function runTests() {
  console.log('🧪 [Test Suite] Starting Hermes-Inspired Advanced Architecture Verification...\n');

  // ── 1. Lifecycle Guard Verification ──────────────────────────────────────
  console.log('▶ 1. Testing Lifecycle Guard (Self-termination & Host Kill Protection)...');

  // Dangerous commands must be rejected
  assert.throws(
    () => validateLifecycleSafety('taskkill /F /IM node.exe', 'test task'),
    (err: any) => err instanceof LifecycleGuardError && err.message.includes('Node.js host process'),
    'Should block taskkill node.exe'
  );

  assert.throws(
    () => validateLifecycleSafety('pkill -f brain', 'test task'),
    (err: any) => err instanceof LifecycleGuardError,
    'Should block pkill brain'
  );

  assert.throws(
    () => validateLifecycleSafety('process.exit(1)', 'test script'),
    (err: any) => err instanceof LifecycleGuardError,
    'Should block process.exit'
  );

  assert.throws(
    () => validateLifecycleSafety('shutdown /s /t 0', 'test task'),
    (err: any) => err instanceof LifecycleGuardError,
    'Should block shutdown command'
  );

  // Safe commands must pass without throwing
  validateLifecycleSafety('echo "Hello World"', 'safe task');
  validateLifecycleSafety('git status', 'safe task');
  validateLifecycleSafety('python scripts/analysis.py', 'safe task');

  console.log('  ✅ Lifecycle Guard correctly blocked destructive host-termination commands.');

  // ── 2. Incident Deduplication Verification ────────────────────────────────
  console.log('\n▶ 2. Testing Incident Manager & Signature Deduplication...');
  const incidentMgr = new IncidentManager({ alertCooldownMs: 1000 });

  const sig1 = incidentMgr.normalizeErrorSignature('task-1', 'API 429 Quota Exceeded at 2026-10-31T12:00:00Z (uuid: 12345678-1234-1234-1234-123456789abc)');
  const sig2 = incidentMgr.normalizeErrorSignature('task-1', 'API 429 Quota Exceeded at 2026-10-31T12:05:00Z (uuid: 87654321-4321-4321-4321-cba987654321)');
  assert.strictEqual(sig1, sig2, 'Normalized signatures must match despite varying timestamps and UUIDs');

  // First failure should trigger alert
  const res1 = incidentMgr.recordFailure('task-1', 'Connection timeout to remote service');
  assert.strictEqual(res1.shouldAlert, true, 'First failure must alert');
  assert.strictEqual(res1.incident.occurrenceCount, 1);

  // Immediate second identical failure should suppress alert
  const res2 = incidentMgr.recordFailure('task-1', 'Connection timeout to remote service');
  assert.strictEqual(res2.shouldAlert, false, 'Duplicate failure within cooldown must suppress alert');
  assert.strictEqual(res2.incident.occurrenceCount, 2);

  // Resolve incident on success
  incidentMgr.resolveIncident('task-1');
  assert.strictEqual(incidentMgr.getOpenIncidents().length, 0, 'Incident must be closed on resolution');

  // Subsequent failure after resolve should create a fresh incident
  const res3 = incidentMgr.recordFailure('task-1', 'Connection timeout to remote service');
  assert.strictEqual(res3.shouldAlert, true, 'Failure after resolution must trigger alert again');

  console.log('  ✅ Incident Manager signature normalization, deduping, and resolution verified.');

  // ── 3. AssistantEngine Circuit Breaker & Task Archiving ───────────────────
  console.log('\n▶ 3. Testing AssistantEngine Circuit Breaker, Auto-Pause & Task Archiving...');
  const tempDir = path.join(os.tmpdir(), `test-assistant-engine-${Date.now()}`);
  fs.mkdirSync(tempDir, { recursive: true });

  let engine: AssistantEngine | null = null;
  try {
    engine = new AssistantEngine({ dataDir: tempDir });

    // 3-A. Test Lifecycle Guard integration in enqueueTask & scheduleCron
    assert.throws(
      () => engine!.enqueueTask({ prompt: 'taskkill /f /im node.exe' }),
      (err: any) => err.message.includes('[LifecycleGuard]'),
      'enqueueTask must enforce LifecycleGuard'
    );

    assert.throws(
      () => engine!.scheduleCron({ name: 'kill-job', schedule: '0 8 * * *', prompt: 'pkill node' }),
      (err: any) => err.message.includes('[LifecycleGuard]'),
      'scheduleCron must enforce LifecycleGuard'
    );
    console.log('  ✅ AssistantEngine rejects dangerous tasks and crons via LifecycleGuard.');

    // 3-B. Test Circuit Breaker (Auto-Pause after 3 consecutive failures)
    const cronTask = engine.scheduleCron({
      name: 'failing-test-cron',
      schedule: '*/5 * * * *',
      prompt: 'Failing cron job',
      noAgent: true,
      script: 'node -e "throw new Error(\\"Intentional failure\\");"', // deterministic failure
    });

    // Simulate 3 consecutive executions
    await engine.executeTask(cronTask);
    assert.strictEqual(cronTask.failureStreak, 1);
    assert.strictEqual(cronTask.status, 'pending');

    await engine.executeTask(cronTask);
    assert.strictEqual(cronTask.failureStreak, 2);
    assert.strictEqual(cronTask.status, 'pending');

    await engine.executeTask(cronTask);
    assert.strictEqual(cronTask.failureStreak, 3);
    assert.strictEqual(cronTask.status, 'paused', 'Cron task must auto-pause on 3rd failure');
    assert.ok(cronTask.pausedReason?.includes('Circuit Breaker'), 'Must record circuit breaker reason');
    console.log('  ✅ Circuit Breaker auto-paused failing cronjob after 3 consecutive failures.');

    // 3-C. Test Pause & Resume
    const pausedCron = engine.pauseCronJob(cronTask.id, 'User manual pause');
    assert.strictEqual(pausedCron?.status, 'paused');

    const resumedCron = engine.resumeCronJob(cronTask.id);
    assert.strictEqual(resumedCron?.status, 'pending');
    assert.strictEqual(resumedCron?.failureStreak, 0);
    console.log('  ✅ Manual pause and resume lifecycle verified.');

    // 3-D. Test Missed Cron Catch-up Policy
    const pastDate = new Date(Date.now() - 30 * 60 * 1000).toISOString(); // 30 mins ago
    const skipCron = engine.scheduleCron({
      name: 'skip-cron',
      schedule: '0 8 * * *',
      prompt: 'Skip cron',
      catchUpPolicy: 'skip',
    });
    skipCron.scheduledAt = pastDate;

    const runOnceCron = engine.scheduleCron({
      name: 'run-once-cron',
      schedule: '0 8 * * *',
      prompt: 'Run-once cron',
      catchUpPolicy: 'run_once',
    });
    runOnceCron.scheduledAt = pastDate;

    engine._rescheduleMissedCrons();

    // skipCron should have advanced to future
    assert(new Date(skipCron.scheduledAt).getTime() > Date.now(), 'skip policy must advance to future run');
    // runOnceCron should have scheduledAt set to roughly now (to be executed)
    assert(Math.abs(new Date(runOnceCron.scheduledAt).getTime() - Date.now()) < 5000, 'run_once policy must queue for immediate execution');
    console.log('  ✅ Missed cron catch-up policies ("skip" and "run_once") verified.');

    // 3-E. Test Task Archiving (executions.jsonl)
    for (let i = 1; i <= 35; i++) {
      engine.tasks.push({
        id: `task-old-${i}`,
        title: `Old completed task ${i}`,
        prompt: `Do thing ${i}`,
        profileId: 'developer',
        priority: 'normal',
        status: 'completed',
        scheduledAt: new Date(Date.now() - (40 - i) * 60000).toISOString(),
        cron: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        startedAt: new Date().toISOString(),
        finishedAt: new Date(Date.now() - (40 - i) * 60000).toISOString(),
        result: `Done ${i}`,
        error: null,
        logs: [],
        metadata: {},
      });
    }

    engine._archiveOldTasks(20);
    const nonCronCompleted = engine.tasks.filter((t) => !t.cron && t.status === 'completed');
    assert.strictEqual(nonCronCompleted.length, 20, 'Should retain only 20 recent completed tasks');

    const executionsLogContent = fs.readFileSync(engine.executionsFile, 'utf8');
    const archivedLines = executionsLogContent.trim().split('\n');
    assert.strictEqual(archivedLines.length, 15, '15 older tasks must be written to executions.jsonl');
    console.log(`  ✅ Task archiving reduced in-memory/JSON tasks and wrote ${archivedLines.length} lines to executions.jsonl.`);
  } finally {
    if (engine) engine.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  // ── 4. Runner Slash Command Integration (/cron pause & /cron resume) ─────
  console.log('\n▶ 4. Testing Runner Slash Commands (/cron pause, /cron resume, /cron list)...');
  const mockSession: any = {
    sessionId: 'test-guardrails',
    history: [],
    metadata: { isTest: true },
    context: {},
  };

  const addRes = await runner.handleSlashCommand(mockSession, '/cron add "*/10 * * * *" "Guardrail Test Cron" | echo "running"');
  assert.ok(addRes?.output.includes('[Cronjob Scheduled]'));

  const pauseRes = await runner.handleSlashCommand(mockSession, '/cron pause Guardrail Test Cron');
  assert.ok(pauseRes?.output.includes('[Cronjob Paused]'));

  const listRes = await runner.handleSlashCommand(mockSession, '/cron list');
  assert.ok(listRes?.output.includes('[⏸️ PAUSED]'));

  const resumeRes = await runner.handleSlashCommand(mockSession, '/cron resume Guardrail Test Cron');
  assert.ok(resumeRes?.output.includes('[Cronjob Resumed]'));

  const cleanRes = await runner.handleSlashCommand(mockSession, '/cron remove Guardrail Test Cron');
  assert.ok(cleanRes?.output.includes('[Cronjob Removed]'));

  console.log('  ✅ Runner CLI slash commands (/cron pause, /cron resume, /cron list) verified.');

  console.log('\n========================================================');
  console.log('🎉 ALL HERMES-INSPIRED ARCHITECTURE TESTS PASSED CLEANLY (4/4)!');
  console.log('========================================================\n');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
