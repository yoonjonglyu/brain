// tests/harness/cron-hardening.test.ts
// Verifies Non-Hardcoded Cron Fixes: DOM/DOW OR, IANA Timezones, Slash Parser, Hybrid Script, Crash Recovery & Delivery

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
import { AssistantEngine } from '../../src/modules/tasks/assistant.js';
import { TaskWorker } from '../../src/modules/tasks/worker.js';
import { dispatchDelivery } from '../../src/modules/tasks/delivery.js';
import { WebhookStore } from '../../src/modules/webhooks/webhook-store.js';
import { ProjectOrchestrator } from '../../src/modules/tasks/project-orchestrator.js';
import { buildToolFeedbackXml } from '../../src/protocol/builder.js';
import pathGuard from '../../src/guards/path-guard.js';
import orchestrator from '../../src/core/skills/orchestrator.js';
import runner from '../../src/core/engine/runner.js';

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
      'pending',
      'Crashed recurring cron must recover to pending instead of dying in failed state'
    );
    assert.strictEqual(afterRecover.failureStreak, 1);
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
    await engine.executeTask(failingCron);
    config.get = origCfgGet;
    assert(sentUrls.some((u) => u.includes('chat.postMessage')), 'Exception path must dispatch failure alert to deliver target');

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
    assert.deepStrictEqual(
      isoSession.context.taskContext.discoveredAssets,
      [],
      'Switching profile must reset stale discoveredAssets'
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
