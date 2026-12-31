// tests/harness/cron-hardening.test.ts
// Verifies Non-Hardcoded Cron Fixes: DOM/DOW OR, IANA Timezones, Slash Parser, Hybrid Script, Crash Recovery & Delivery

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  formatNextRun,
  getNextCronOccurrence,
  isValidCron,
  parseCronExpression,
} from '../../src/infra/cron-utils.js';
import assistant, { AssistantEngine } from '../../src/modules/tasks/assistant.js';
import cronTool from '../../src/agent-tools/cron/index.js';
import { TaskWorker } from '../../src/modules/tasks/worker.js';
import { dispatchDelivery } from '../../src/modules/tasks/delivery.js';
import { WebhookStore } from '../../src/modules/webhooks/webhook-store.js';
import { ProjectOrchestrator } from '../../src/modules/tasks/project-orchestrator.js';
import { buildToolFeedbackXml } from '../../src/protocol/builder.js';
import pathGuard from '../../src/guards/path-guard.js';
import orchestrator from '../../src/core/skills/orchestrator.js';
import runner from '../../src/core/engine/runner.js';
import promptBook from '../../src/prompts/index.js';
import stateManager from '../../src/infra/state/index.js';

async function run() {
  console.log('🧪 [Cron Hardening Suite] Testing Non-Hardcoded Fixes...');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-cron-hardening-'));
  const originalFetch = globalThis.fetch;
  const origAllowDelivery = process.env.BRAIN_ALLOW_TEST_DELIVERY;

  try {
    // 1. Standard Vixie Cron DOM/DOW OR Rule
    const bothRestricted = parseCronExpression('0 9 15 * 1'); // 15th OR Monday
    assert.strictEqual(bothRestricted.hasRestrictedDom, true);
    assert.strictEqual(bothRestricted.hasRestrictedDow, true);
    // 2026-11-15 is Sunday (NOT Monday), 2026-11-16 is Monday (NOT 15th) -> both must match!
    const fromBefore = new Date('2026-11-14T12:00:00Z');
    const nextOr = getNextCronOccurrence('0 9 15 * 1', fromBefore, 'UTC');
    assert.strictEqual(nextOr.toISOString(), '2026-11-15T09:00:00.000Z', 'DOM=15 must match even if DOW is Sunday (OR rule)');

    const dowOnly = parseCronExpression('0 9 * * 1'); // Every Monday
    assert.strictEqual(dowOnly.hasRestrictedDom, false);
    assert.strictEqual(dowOnly.hasRestrictedDow, true);
    const nextDow = getNextCronOccurrence('0 9 * * 1', fromBefore, 'UTC');
    assert.strictEqual(nextDow.toISOString(), '2026-11-16T09:00:00.000Z', 'Only Monday must match when DOM is *');
    console.log('  ✅ 1. Standard Vixie Cron DOM/DOW OR & AND matching verified');

    // 2. Dynamic IANA Timezone Evaluation & Non-Hardcoded Formatter
    const refUtc = new Date('2026-11-16T00:00:00Z');
    const seoulRun = getNextCronOccurrence('0 8 * * *', refUtc, 'Asia/Seoul'); // 08:00 KST = 23:00Z (previous UTC day) -> next after 00Z (09:00 KST) is 23:00Z
    assert.strictEqual(seoulRun.toISOString(), '2026-11-16T23:00:00.000Z');
    const nyRun = getNextCronOccurrence('0 8 * * *', refUtc, 'America/New_York'); // 08:00 EST (UTC-5 in Nov) = 13:00Z
    assert.strictEqual(nyRun.toISOString(), '2026-11-16T13:00:00.000Z');
    const fmtNy = formatNextRun(nyRun, { timeZone: 'America/New_York', locale: 'en' });
    assert(fmtNy.includes('America/New_York') && fmtNy.includes('08:00'), `Expected NY formatting, got: ${fmtNy}`);
    console.log('  ✅ 2. Dynamic IANA timezone evaluation & formatting verified');

    // 3. /cron add @daily Parsing, Auto-Deliver on Slack/Discord & Unified Remote --script Guard
    const session = await runner.initialize();
    session.sessionId = 'slack-C_CRON_TEST';
    session.context = {
      ...(session.context || {}),
      gateway: { platform: 'slack', targetId: 'C_CRON_TEST' },
    };

    // Mock assistant module used by /cron command to isolate SQLite DB to tmpDir
    const engine = new AssistantEngine({ dataDir: tmpDir });
    const blockedRes = await runner.handleSlashCommand(
      session,
      '/cron add "@daily" "BadRemoteScript" --script "node -v"'
    );
    assert(blockedRes && blockedRes.output.includes('Security Policy'), 'Slack remote session must block --script');

    // CLI local session with @daily + --deliver local + --tz UTC
    const localSession = { ...session, sessionId: 'cli-local', context: { ...(session.context || {}), gateway: undefined } } as any;
    const addRes = await runner.handleSlashCommand(
      localSession,
      '/cron add "@daily" "CLI Daily Check" | "Inspect git" --deliver slack:C_TEAM --tz UTC --catch-up run_once'
    );
    assert(addRes && addRes.output.includes('CLI Daily Check'), `Expected scheduled output, got: ${addRes?.output}`);
    assert(addRes.output.includes('slack:C_TEAM') && addRes.output.includes('run_once'));
    // Clean up registered test cron from active store
    await runner.handleSlashCommand(localSession, '/cron remove "CLI Daily Check"');
    console.log('  ✅ 3. /cron add @daily parsing, Slack auto-deliver & unified remote --script guard verified');

    // 4. Hybrid script + !noAgent execution & Crash Recovery preserving cronjobs
    let capturedPrompt = '';
    engine.runner = {
      run: async (_s: any, prompt: string) => {
        capturedPrompt = prompt;
        return { output: `Synthesized: ${prompt.slice(0, 60)}`, stats: { tokens: 10, apiCalls: 1 } };
      },
    };

    const hybridTask = engine.scheduleCron({
      name: 'hybrid-script-cron',
      schedule: '0 8 * * *',
      prompt: 'Summarize today calculation',
      script: 'node -e "console.log(\'HYBRID_SCRIPT_MARKER\')"',
      noAgent: false,
      metadata: { workspaceRoot: tmpDir },
    });
    await engine.executeTask(hybridTask);
    assert(
      capturedPrompt.includes('HYBRID_SCRIPT_MARKER'),
      'Hybrid !noAgent task must run task.script first and inject stdout into LLM prompt'
    );

    // Simulate crash while running
    hybridTask.status = 'running';
    hybridTask.failureStreak = 0;
    hybridTask.metadata.workerPid = 99999999; // dead PID
    engine.store.saveTask(hybridTask);

    const recovered = TaskWorker.recoverOrphanedTasks(engine.store);
    assert.strictEqual(recovered, 1);
    const afterRecover = engine.store.getTask(hybridTask.id)!;
    assert.strictEqual(
      afterRecover.status,
      'paused',
      'Crashed recurring cron must pause rather than automatically replay uncertain effects'
    );
    assert.strictEqual(afterRecover.failureStreak, 1);
    assert.equal(afterRecover.metadata.executionOutcome, 'uncertain');
    console.log('  ✅ 4. Hybrid script execution & Crash Recovery keeping cronjobs alive verified');

    // 5. Exception Path Delivery Alert & Table-Driven Slack/Discord Dispatch
    const sentUrls: string[] = [];
    process.env.BRAIN_ALLOW_TEST_DELIVERY = '1';
    const { default: config } = await import('../../src/infra/config/index.js');
    const origCfgGet = config.get.bind(config);
    config.get = (k: string, d?: any) => {
      if (k === 'gateway.slack.botToken') return 'xoxb-test-cron';
      if (k === 'gateway.discord.botToken') return 'dc-test-cron';
      return origCfgGet(k, d);
    };
    globalThis.fetch = (async (url: string) => {
      sentUrls.push(url);
      const body = { ok: true, id: 'msg-1' };
      return {
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => JSON.stringify(body),
      } as any;
    }) as any;

    const okSlack = await dispatchDelivery('slack:C_ALERT', hybridTask, 'Cron test OK');
    const okDiscord = await dispatchDelivery('discord:D_ALERT', hybridTask, 'Cron test OK');
    config.get = origCfgGet;
    assert.strictEqual(okSlack, true);
    assert.strictEqual(okDiscord, true);
    assert(sentUrls.some((u) => u.includes('chat.postMessage')));
    assert(sentUrls.some((u) => u.includes('/channels/D_ALERT/messages')));

    // Exception notification when failure occurs during executeTask
    sentUrls.length = 0;
    config.get = (k: string, d?: any) => (k === 'gateway.slack.botToken' ? 'xoxb-test-cron' : origCfgGet(k, d));
    const failingCron = engine.scheduleCron({
      name: 'failing-cron-alert',
      schedule: '0 8 * * *',
      prompt: 'Fail on purpose',
      deliver: 'slack:C_FAIL',
    });
    engine.runner = {
      run: async () => {
        throw new Error('Synthetic runner outage');
      },
    };
    const failedRun = await engine.executeTask(failingCron);
    config.get = origCfgGet;
    assert.strictEqual(failedRun?.error, 'Synthetic runner outage');
    const failedRow = engine.store.getTask(failingCron.id)!;
    assert.strictEqual(failedRow.status, 'pending', 'Recurring task must retain next schedule after failure');
    assert.strictEqual(failedRow.failureStreak, 1);
    assert.strictEqual(failedRow.metadata?.deliveryStatus, 'delivered', 'Delivery status is separate from scheduling state');
    assert(sentUrls.some((u) => u.includes('chat.postMessage')), 'Exception path must dispatch failure alert to deliver target');

    // A running executor must not write through the public task proxy after
    // a concurrent cancellation or deletion; neither may dispatch a result.
    for (const operation of ['cancel', 'delete'] as const) {
      const victim = engine.scheduleCron({ name: 'fence-' + operation, schedule: '0 8 * * *', prompt: 'Fence test', deliver: 'slack:C_FAIL' });
      sentUrls.length = 0;
      engine.runner = { run: async () => {
        if (operation === 'cancel') engine.cancelTask(victim.id, 'fixture cancellation');
        else engine.deleteTask(victim.id);
        throw new Error('late completion');
      }};
      const terminal = await engine.executeTask(victim);
      assert.ok(terminal?.cancelled, 'Late execution must not overwrite terminal state');
      assert.equal(engine.store.getTask(victim.id)?.status, operation === 'cancel' ? 'cancelled' : undefined);
      assert.equal(sentUrls.length, 0, 'No late delivery from cancelled/deleted execution');
    }
    engine.close();
    console.log('  ✅ 5. Table-driven Slack/Discord delivery & exception alert dispatch verified');

    // 6. Upstream Root Causes: HITL Goal Retention, .env Alternative Guidance & Profile Context Isolation
    const feedbackXml = buildToolFeedbackXml(
      { success: true, skill: 'shell', skillName: 'executeCommandAsync', output: 'v22.0.0' },
      undefined,
      'Run the test manually'
    );
    assert(
      feedbackXml.includes('<original_user_request>Run the test manually</original_user_request>'),
      'HITL feedback XML must anchor the original user request'
    );

    const envGuardRes = pathGuard.isProtectedFile(path.join(tmpDir, '.env'));
    assert.strictEqual(envGuardRes.isProtected, true);
    assert(
      envGuardRes.reason && envGuardRes.reason.includes('/env list'),
      '.env block reason must suggest safe alternatives to prevent retry storms'
    );

    const isoSession: any = {
      sessionId: 'root-cause-iso',
      profile: { profileId: 'character-elena' },
      history: [{ turn: 1, input: 'hi', output: 'Elena greets you' }],
      context: {
        role: 'character-elena',
        layer: { chat_summary: 'Elena reacts nervously', working_memory: ['old-elena-step'], active_plan: [] },
        cache: { taskGoal: 'elena roleplay', discoveredAssets: ['secret.md'], processedAssets: [], findings: {} },
        taskContext: { taskGoal: 'elena roleplay', discoveredAssets: ['secret.md'], processedAssets: [], findings: {} },
      },
    };
    orchestrator.switchProfile(isoSession, 'chat');
    assert.strictEqual(
      isoSession.context.layer.chat_summary,
      '',
      'Switching to new profile must not leak previous persona chat_summary'
    );
    assert.strictEqual(
      isoSession.context.taskContext,
      undefined,
      'Switching profile must drop legacy taskContext'
    );
    assert.strictEqual(
      isoSession.context.cache,
      undefined,
      'Switching profile must drop legacy cache'
    );
    assert(
      Array.isArray(isoSession.context.tools) && isoSession.context.tools.includes('cron'),
      'chat profile must include cron tool'
    );
    orchestrator.switchProfile(isoSession, 'character-elena');
    assert.strictEqual(
      isoSession.context.layer.chat_summary,
      'Elena reacts nervously',
      'Switching back to previous profile restores its own context layer'
    );
    console.log('  ✅ 6. HITL goal retention, .env alternative guidance & profile context isolation verified');

    // 7. Policy A Webhook Secret Preservation, Webhook HTTP Validation & Orchestrator profileId
    const tmpWebhookDb = path.join(tmpDir, 'webhooks-step6.db');
    const whStore = new WebhookStore(tmpWebhookDb);
    try {
      const firstHook = whStore.registerWebhook({
        id: 'github-pr-review',
        name: 'PR Review',
        promptTemplate: 'Review {{payload}}',
      });
      const secondHook = whStore.registerWebhook({
        id: 'github-pr-review',
        name: 'PR Review Updated',
        promptTemplate: 'Review v2 {{payload}}',
      });
      assert.strictEqual(secondHook.secret, firstHook.secret, 'Policy A: re-registering without secret must preserve existing HMAC secret');
      const rotatedHook = whStore.registerWebhook({
        id: 'github-pr-review',
        name: 'PR Review Rotated',
        secret: 'explicit-new-secret',
        promptTemplate: 'Review v3 {{payload}}',
      });
      assert.strictEqual(rotatedHook.secret, 'explicit-new-secret', 'Explicit secret override must update secret');
    } finally {
      whStore.close();
    }

    process.env.BRAIN_ALLOW_TEST_DELIVERY = '1';
    globalThis.fetch = (async () => ({ ok: false, status: 500, statusText: 'Internal Server Error' } as any)) as any;
    const webhookFailOk = await dispatchDelivery('webhook:https://example.invalid/hook', { id: 't-wh', title: 'WH' } as any, 'Done');
    assert.strictEqual(webhookFailOk, false, 'Webhook dispatch must return false when HTTP response is non-2xx');

    const projOrch = new ProjectOrchestrator(null);
    const non3dPlan = projOrch.decomposeProject('Refactor authentication service', {
      profileId: 'architect',
      autoEnqueue: false,
    });
    assert(
      non3dPlan.tasks.every((t) => t.profileId === 'architect'),
      'ProjectOrchestrator non-3D fallback steps must preserve caller profileId'
    );
    console.log('  ✅ 7. Webhook Policy A, HTTP status check & ProjectOrchestrator profileId verified');

    const { AppConfigSchema } = await import('../../src/infra/config/schema.js');
    const parsedCfg = AppConfigSchema.parse({
      system: { env: 'production', timezone: 'Asia/Seoul' },
      paths: { root: tmpDir, data: tmpDir, logs: tmpDir, sessions: tmpDir },
      gateway: {
        telegram: { botToken: 'tg-tok', chatId: '123', allowedChatIds: '123,456' },
        slack: { botToken: 'xoxb-1', appToken: 'xapp-1', channelId: 'C1', allowedChannelIds: 'C1,C2' },
        discord: { botToken: 'dc-1', channelId: 'D1', allowedChannelIds: 'D1' },
      },
    });
    assert.strictEqual(parsedCfg.gateway.slack.botToken, 'xoxb-1');
    assert.strictEqual(parsedCfg.gateway.discord.botToken, 'dc-1');
    assert.strictEqual(parsedCfg.gateway.telegram.allowedChatIds, '123,456');
    assert.strictEqual(parsedCfg.system.timezone, 'Asia/Seoul');
    console.log('  ✅ 8. AppConfigSchema preserves Slack/Discord/Telegram gateway fields & timezone');

    // 9. Default run_once Catch-Up Policy, Wake-from-Sleep Recovery, Error Reset, Briefing Status & Diagnostics
    const wakeDataDir = path.join(tmpDir, 'wake-and-status');
    fs.mkdirSync(wakeDataDir, { recursive: true });
    const prevAssistantDir = assistant.dataDir;
    const wakeEngine = new AssistantEngine({ dataDir: wakeDataDir, pollIntervalMs: 5000 });
    let capturedBriefingStatus: string | undefined;
    try {
      // 9-A. Default catchUpPolicy on scheduleCron must be 'run_once'
      const defaultCron = wakeEngine.scheduleCron({
        name: 'default-catchup-cron',
        schedule: '0 8 * * *',
        prompt: 'Morning check',
      });
      assert.strictEqual(defaultCron.catchUpPolicy, 'run_once', 'Default scheduleCron catchUpPolicy must be run_once');

      // Simulate stale crash error + recurring execution success
      defaultCron.error = 'Interrupted due to abnormal server/process termination (Crash Recovery)';
      wakeEngine.store.saveTask(defaultCron);

      let execCount = 0;
      wakeEngine.runner = {
        run: async () => {
          execCount++;
          return { output: 'Recovered morning fortune', stats: { tokens: 12, apiCalls: 1 } };
        },
      };

      const origRecordBriefing = wakeEngine.recordBriefing.bind(wakeEngine);
      wakeEngine.recordBriefing = (entry: any) => {
        capturedBriefingStatus = entry.status;
        return origRecordBriefing(entry);
      };

      // Simulate missed schedule (> 10 min past) + OS sleep/wake poll gap (> 60s)
      const pastDue = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      defaultCron.scheduledAt = pastDue;
      wakeEngine.store.saveTask(defaultCron);

      const skipCron = wakeEngine.scheduleCron({
        name: 'explicit-skip-cron',
        schedule: '0 8 * * *',
        prompt: 'Skip when missed',
        catchUpPolicy: 'skip',
      });
      skipCron.scheduledAt = pastDue;
      wakeEngine.store.saveTask(skipCron);

      (wakeEngine as any)._lastPollAt = Date.now() - 5 * 60 * 1000;
      await wakeEngine._pollAndExecute();

      assert.strictEqual(execCount, 1, 'Wake-from-sleep poll gap must catch up and execute missed run_once cron once');
      const reloadedRunOnce = wakeEngine.store.getTask(defaultCron.id)!;
      assert.strictEqual(reloadedRunOnce.status, 'pending', 'Recurring run_once cron must cycle back to pending');
      assert.strictEqual(reloadedRunOnce.error, null, 'Successful cron execution must clear stale task.error');
      assert.strictEqual(reloadedRunOnce.failureStreak, 0, 'Successful cron execution must reset failureStreak');
      assert(
        new Date(reloadedRunOnce.scheduledAt).getTime() > Date.now(),
        'Recurring run_once cron must advance scheduledAt into the future after catch-up execution'
      );
      assert.strictEqual(
        capturedBriefingStatus,
        'completed',
        'Briefing status for completed recurring cron must be recorded as completed, not pending'
      );

      const reloadedSkip = wakeEngine.store.getTask(skipCron.id)!;
      assert(
        new Date(reloadedSkip.scheduledAt).getTime() > Date.now(),
        'Explicit catchUpPolicy=skip cron must advance to next future cycle without executing on wake'
      );

      // 9-B. Agent tool scheduleCronAsync default & listCronJobsAsync timezone + diagnostics
      assistant.dataDir = wakeDataDir;
      const toolScheduled = await cronTool.scheduleCronAsync(
        'tz-diagnostic-cron',
        '0 8 * * *',
        'Check tz diagnostics',
        undefined,
        false,
        'local',
        'developer',
        'normal',
        undefined,
        'Asia/Seoul'
      );
      assert.strictEqual(toolScheduled.success, true);

      const listed = await cronTool.listCronJobsAsync();
      const tzJob = listed.jobs.find((j: any) => j.id === toolScheduled.cronId);
      assert(tzJob, 'listCronJobsAsync must return newly scheduled cron');
      assert.strictEqual(tzJob.catchUpPolicy, 'run_once', 'scheduleCronAsync default catchUpPolicy must be run_once');
      assert.strictEqual(tzJob.timezone, 'Asia/Seoul');
      assert.strictEqual(tzJob.failureStreak, 0);
      assert.strictEqual(tzJob.lastError, null);
      assert('lastRunAt' in tzJob, 'listCronJobsAsync must expose lastRunAt');
      assert(
        typeof tzJob.nextRunFormatted === 'string' && tzJob.nextRunFormatted !== 'N/A',
        'listCronJobsAsync must format nextRunFormatted with timezone'
      );

      const inspectedRecovered = listed.jobs.find((j: any) => j.id === defaultCron.id);
      assert(inspectedRecovered && inspectedRecovered.lastRunAt, 'Executed cron must populate lastRunAt');
      assert.strictEqual(inspectedRecovered?.lastError, null, 'Executed cron must report lastError=null');
    } finally {
      assistant.dataDir = prevAssistantDir;
      wakeEngine.close();
    }
    console.log('  ✅ 9. Default run_once catch-up, sleep/wake recovery, error reset, briefing status & diagnostics verified');

    // 10. Runtime Datetime Injection & Stateless Recurring Cron Execution
    // 10-A: <runtime_environment> includes now, tz, and deliverTarget fallback
    const composedDt = promptBook.compose('developer', 'code-edit', ['agent'], 'check schedule', {
      session: {
        sessionId: 'assistant-task-dt',
        context: { timezone: 'Asia/Seoul', deliverTarget: 'telegram' },
      },
      now: new Date('2026-12-02T23:05:00.000Z'),
    });
    assert(
      composedDt.user.includes('now="2026-12-03 Thu 08:05"'),
      `Expected KST formatted timestamp in runtime_environment, got:\n${composedDt.user.slice(0, 500)}`
    );
    assert(composedDt.user.includes('tz="Asia/Seoul"'), 'Expected tz="Asia/Seoul" in runtime_environment');
    assert(composedDt.user.includes('default_deliver="telegram"'), 'Expected deliverTarget fallback in runtime_environment');

    const composedDefault = promptBook.compose('developer', 'code-edit', ['agent'], 'hello', {});
    assert(
      composedDefault.user.includes('now="') && composedDefault.user.includes('tz="'),
      'Default composed prompt must include now and tz attributes in runtime_environment'
    );

    // 10-B: Recurring crons default to stateless execution (retainHistory: true opts in; one-off tasks keep history)
    const statelessTaskDir = path.join(tmpDir, 'stateless-cron-tasks');
    const statelessSessDir = path.join(tmpDir, 'stateless-cron-sessions');
    fs.mkdirSync(statelessTaskDir, { recursive: true });
    fs.mkdirSync(statelessSessDir, { recursive: true });
    const prevStateDir = stateManager.stateDir;
    stateManager.setStateDir(statelessSessDir);
    const statelessEngine = new AssistantEngine({ dataDir: statelessTaskDir });
    try {
      const recurringDefault = statelessEngine.scheduleCron({
        name: 'stateless-by-default',
        schedule: '0 8 * * *',
        prompt: 'Analyze today fortune',
        deliver: 'telegram',
        timezone: 'Asia/Seoul',
      });
      const sess1 = stateManager.loadSession(`assistant-${recurringDefault.id}`);
      sess1.history = [
        { turn: 1, timestamp: '2026-12-01T00:00:00Z', input: 'q1', output: 'old1' },
        { turn: 2, timestamp: '2026-12-02T00:00:00Z', input: 'q2', output: 'old2' },
        { turn: 3, timestamp: '2026-12-03T00:00:00Z', input: 'q3', output: 'old3' },
      ];
      sess1.context = {
        layer: { user_answer: 'q3', chat_summary: 'STALE_SUMMARY', working_memory: { scratchpad: 'old-wm' }, active_plan: ['old-plan'] },
        ledger: {
          entities: { 'file:old.ts': { key: 'file:old.ts', namespace: 'file', label: 'old.ts', status: 'active', attributes: {}, lastTool: 'file.readFileAsync', updatedTurn: 1, updatedAt: '2026-12-01T00:00:00Z' } },
          recentActions: [],
          pinnedFacts: [],
        },
        cache: { taskGoal: 'stale', discoveredAssets: ['old.ts'], processedAssets: [], findings: {} },
      };
      stateManager.saveSession(sess1);

      let capturedDefault: any = null;
      statelessEngine.runner = {
        run: async (sess: any, _prompt: string, hist: any[] = []) => {
          capturedDefault = {
            historyLen: hist.length,
            chatSummary: sess.context?.layer?.chat_summary,
            ledger: sess.context?.ledger,
            cache: sess.context?.cache,
            timezone: sess.context?.timezone,
            deliverTarget: sess.context?.deliverTarget,
          };
          return { output: 'Fresh stateless result', stats: { tokens: 10, apiCalls: 1 } };
        },
      };
      await statelessEngine.executeTask(recurringDefault);

      assert.strictEqual(capturedDefault.historyLen, 0, 'Default recurring cron must receive empty history');
      assert.strictEqual(capturedDefault.chatSummary, null, 'Default recurring cron must clear stale chat_summary');
      assert.strictEqual(capturedDefault.ledger, undefined, 'Default recurring cron must clear stale fact ledger');
      assert.strictEqual(capturedDefault.cache, undefined, 'Default recurring cron must clear stale cache');
      assert.strictEqual(capturedDefault.timezone, 'Asia/Seoul', 'Cron execution must expose task timezone');
      assert.strictEqual(capturedDefault.deliverTarget, 'telegram', 'Cron execution must expose deliver target');

      const recurringRetain = statelessEngine.scheduleCron({
        name: 'stateful-opt-in',
        schedule: '0 9 * * *',
        prompt: 'Continue stateful summary',
        metadata: { retainHistory: true },
      });
      const sess2 = stateManager.loadSession(`assistant-${recurringRetain.id}`);
      sess2.history = [
        { turn: 1, timestamp: '2026-12-01T00:00:00Z', input: 'q1', output: 'prev1' },
        { turn: 2, timestamp: '2026-12-02T00:00:00Z', input: 'q2', output: 'prev2' },
      ];
      sess2.context = {
        layer: { user_answer: 'q2', chat_summary: 'KEEP_ME', working_memory: undefined, active_plan: undefined },
      };
      stateManager.saveSession(sess2);

      let capturedRetain: any = null;
      statelessEngine.runner = {
        run: async (sess: any, _prompt: string, hist: any[] = []) => {
          capturedRetain = {
            historyLen: hist.length,
            chatSummary: sess.context?.layer?.chat_summary,
          };
          return { output: 'Retained result', stats: { tokens: 10, apiCalls: 1 } };
        },
      };
      await statelessEngine.executeTask(recurringRetain);
      assert.strictEqual(capturedRetain.historyLen, 2, 'Opt-in retainHistory cron must pass prior history');
      assert.strictEqual(capturedRetain.chatSummary, 'KEEP_ME', 'Opt-in retainHistory cron must preserve chat_summary');

      const oneOffTask = statelessEngine.enqueueTask({
        title: 'one-off-retain-history',
        prompt: 'Follow-up task',
      });
      const sess3 = stateManager.loadSession(`assistant-${oneOffTask.id}`);
      sess3.history = [
        { turn: 1, timestamp: '2026-12-01T00:00:00Z', input: 'q1', output: 'prev1' },
        { turn: 2, timestamp: '2026-12-02T00:00:00Z', input: 'q2', output: 'prev2' },
      ];
      stateManager.saveSession(sess3);

      let capturedOneOffLen = -1;
      statelessEngine.runner = {
        run: async (_sess: any, _prompt: string, hist: any[] = []) => {
          capturedOneOffLen = hist.length;
          return { output: 'One-off done', stats: { tokens: 10, apiCalls: 1 } };
        },
      };
      await statelessEngine.executeTask(oneOffTask);
      assert.strictEqual(capturedOneOffLen, 2, 'Non-cron one-off task must preserve prior session history');
    } finally {
      statelessEngine.close();
      stateManager.setStateDir(prevStateDir);
    }
    console.log('  ✅ 10. Runtime datetime injection & stateless recurring cron execution verified');

    console.log('\n🎉 [Success] Cron hardening suite passed cleanly!');
  } finally {
    globalThis.fetch = originalFetch;
    if (origAllowDelivery === undefined) delete process.env.BRAIN_ALLOW_TEST_DELIVERY;
    else process.env.BRAIN_ALLOW_TEST_DELIVERY = origAllowDelivery;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

run().catch((err) => {
  console.error('❌ Cron hardening test failed:', err);
  process.exit(1);
});
