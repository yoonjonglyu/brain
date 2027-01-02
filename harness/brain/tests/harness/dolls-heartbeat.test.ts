// tests/harness/dolls-heartbeat.test.ts
// Verifies Doll-2: Pluggable Drives (curiosity/care/craft/order), Quiet Hours, Token/Run Caps, Backoff & Isolated PathGuard

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import pathGuard from '../../src/guards/path-guard.js';
import config from '../../src/infra/config/index.js';
import approvalGrantManager, { isDollToolAllowed } from '../../src/guards/approval-grants.js';
import responseDispatcher from '../../src/core/engine/response-dispatcher.js';
import promptBook from '../../src/prompts/index.js';
import { DollManager, isInQuietHours } from '../../src/modules/dolls/index.js';

process.env.BRAIN_TEST_RUN = '1';

async function runTests() {
  console.log('🧪 [Dolls Heartbeat Suite] Verifying Pluggable Drives, Guardrails & Isolated Workspace...\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-hb-'));
  const prevDataDir = process.env.BRAIN_DATA_DIR;
  const prevSystemLocale = config.get('system.locale', undefined);
  process.env.BRAIN_DATA_DIR = tmpDir;

  const manager = new DollManager(path.join(tmpDir, 'dolls.db'));
  try {
    const genome = manager.initDefaultDoll({ name: 'Aria' });
    assert.strictEqual(genome.autonomy.dailyTokenBudget, 120000, 'Default dailyTokenBudget must be raised to 120000');
    assert.strictEqual(genome.autonomy.quietHoursEnabled, false, 'Default quietHoursEnabled must be false');
    assert.strictEqual(
      isInQuietHours(new Date('2026-12-03T02:00:00Z'), { start: 23, end: 8 }, 'UTC', false),
      false,
      'isInQuietHours must return false when quietHoursEnabled is false'
    );
    genome.autonomy.timezone = 'UTC';
    genome.autonomy.quietHoursEnabled = true;
    genome.autonomy.quietHours = { start: 23, end: 8 };
    genome.autonomy.maxDailyAutonomousRuns = 2;
    genome.autonomy.dailyTokenBudget = 500;
    genome.autonomy.maxUnansweredPings = 1;
    manager.store.saveDoll(genome);

    // 1. Quiet Hours wrap-around check
    assert.strictEqual(isInQuietHours(new Date('2026-12-03T23:30:00Z'), { start: 23, end: 8 }, 'UTC'), true);
    assert.strictEqual(isInQuietHours(new Date('2026-12-03T07:59:00Z'), { start: 23, end: 8 }, 'UTC'), true);
    assert.strictEqual(isInQuietHours(new Date('2026-12-03T14:00:00Z'), { start: 23, end: 8 }, 'UTC'), false);
    console.log('  ✅ 1. Wrap-around Quiet Hours calculation verified');

    // 2. Pluggable Drive Enable/Disable & Weight Scoring
    const dryCare = await manager.tickHeartbeatIfDueAsync({
      force: true,
      dryRun: true,
      now: new Date('2026-12-03T14:00:00Z'),
    });
    assert.strictEqual(dryCare.dryRun, true);
    assert.ok(dryCare.selectedDrive, 'Dry-run must select highest scoring eligible drive');

    // Disable curiosity and raise craft weight above all others
    manager.updateDriveConfig(genome.id, 'curiosity', { enabled: false });
    manager.updateDriveConfig(genome.id, 'care', { enabled: false });
    manager.updateDriveConfig(genome.id, 'order', { weight: 0.1 });
    manager.updateDriveConfig(genome.id, 'craft', { enabled: true, weight: 0.99 });

    const dryCraft = await manager.tickHeartbeatIfDueAsync({
      force: true,
      dryRun: true,
      now: new Date('2026-12-03T14:00:00Z'),
    });
    assert.strictEqual(dryCraft.selectedDrive, 'craft', 'Drive registry must respect disabled drives and weight ranking');
    console.log('  ✅ 2. Pluggable drive enable/disable & weight-based ranking verified');

    // 3. Quiet Hours suppresses proactive ping while still executing & journaling inside isolated Doll workspace
    let pingCount = 0;
    let observedWorkspace = '';
    const quietRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T02:00:00Z'), // Inside 23..8 Quiet Hours UTC
      runner: {
        run: async (sess) => {
          observedWorkspace = pathGuard.getWorkspaceRoot();
          assert.strictEqual(sess.context?.unattendedDoll, true);
          return {
            output: JSON.stringify({
              summary: 'Quiet nocturnal sketch drafted in Doll workspace.',
              shareWithUser: true,
              shareMessage: 'Good late night!',
              artifacts: ['notes/sketch.md'],
            }),
            stats: { tokens: 120, apiCalls: 1 },
          };
        },
      },
      dispatcher: async () => {
        pingCount++;
        return true;
      },
    });
    assert.strictEqual(quietRes.executed, true);
    assert.strictEqual(quietRes.sharedWithUser, false, 'Quiet Hours must block proactive user ping');
    assert.strictEqual(pingCount, 0, 'Dispatcher must not fire during Quiet Hours');
    assert.ok(
      observedWorkspace.endsWith(path.join('dolls', 'aria', 'workspace')),
      `Heartbeat execution must bind PathGuard workspaceRoot to isolated Doll workspace, got: ${observedWorkspace}`
    );
    const journalAfterQuiet = manager.store.listJournal(genome.id, 5);
    assert.strictEqual(journalAfterQuiet.length, 1, 'Journal entry must be recorded');
    console.log('  ✅ 3. Quiet Hours ping block, journal persistence & isolated Doll PathGuard binding verified');

    // 4. Non-quiet Hours ping + maxUnansweredPings backoff + dailyRunCap enforcement
    manager.updateDriveConfig(genome.id, 'curiosity', { enabled: true, weight: 0.95, cooldownMinutes: 0 });
    const dayRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T15:00:00Z'), // Outside Quiet Hours
      runner: {
        run: async () => ({
          output: JSON.stringify({
            summary: 'Found an interesting article to share.',
            shareWithUser: true,
            shareMessage: 'Hey, I found something neat while exploring!',
          }),
          stats: { tokens: 150, apiCalls: 1 },
        }),
      },
      dispatcher: async () => {
        pingCount++;
        return true;
      },
    });
    assert.strictEqual(dayRes.executed, true);
    assert.strictEqual(dayRes.sharedWithUser, true, 'Daytime eligible run must dispatch proactive message');
    assert.strictEqual(pingCount, 1);

    // Next run hits maxDailyAutonomousRuns = 2
    const cappedRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T16:00:00Z'),
    });
    assert.strictEqual(cappedRes.executed, false);
    assert.strictEqual(cappedRes.skippedReason, 'daily_run_cap_reached');

    // Increase maxDailyAutonomousRuns, verify unansweredPingCount backoff blocks second ping before user replies
    const g2 = manager.store.getDoll(genome.id)!;
    g2.autonomy.maxDailyAutonomousRuns = 5;
    manager.store.saveDoll(g2);
    const backoffRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T17:00:00Z'),
      runner: {
        run: async () => ({
          output: JSON.stringify({ summary: 'Quiet follow-up', shareWithUser: true, shareMessage: 'Second ping' }),
          stats: { tokens: 50, apiCalls: 1 },
        }),
      },
      dispatcher: async () => {
        pingCount++;
        return true;
      },
    });
    assert.strictEqual(backoffRes.executed, true);
    assert.strictEqual(backoffRes.sharedWithUser, false, 'unansweredPingCount backoff must suppress spam');
    assert.strictEqual(pingCount, 1);

    // Daily token budget exhaustion check
    const st = manager.store.getState(genome.id, new Date('2026-12-03T17:00:00Z'));
    st.dailyTokensUsed = g2.autonomy.dailyTokenBudget;
    manager.store.saveState(st);
    const budgetBlocked = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-03T18:00:00Z'),
    });
    assert.strictEqual(budgetBlocked.executed, false);
    assert.strictEqual(budgetBlocked.skippedReason, 'daily_token_budget_exhausted');
    console.log('  ✅ 4. Daytime dispatch, unansweredPingCount backoff, daily run cap & token budget verified');

    // 5. Autonomous Doll Sandbox & Lightweight Profile Enforcement
    let capturedSession: any = null;
    const sandboxRun = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-04T14:00:00Z'), // Next day resets daily cap & token budget
      runner: {
        run: async (sess) => {
          capturedSession = sess;
          return {
            output: JSON.stringify({ summary: 'Sandbox verification run.', shareWithUser: false }),
            stats: { tokens: 80, apiCalls: 1 },
          };
        },
      },
    });
    assert.strictEqual(sandboxRun.executed, true);
    assert.ok(capturedSession, 'Heartbeat runner must receive session');
    assert.strictEqual(capturedSession.profile?.profileId, 'chat', 'Heartbeat must run on lightweight chat profile');
    assert.strictEqual(capturedSession.context?.runtime?.maxIterations, 4, 'Heartbeat must cap maxIterations to 4');
    assert.strictEqual(capturedSession.context?.unattendedDoll, true);
    assert.ok(
      Array.isArray(capturedSession.context?.dollAllowedTools) && capturedSession.context.dollAllowedTools.length > 0,
      'Heartbeat session must include non-empty dollAllowedTools'
    );

    const composed = promptBook.compose('chat', '', [], 'Autonomous reflection', { session: capturedSession });
    assert.ok(composed.user.includes('writeFileAsync'), 'Composed prompt must expose permitted writeFileAsync function');
    assert.ok(!composed.user.includes('<skill name="shell"'), 'Composed prompt must NOT expose shell skill');
    assert.ok(!composed.user.includes('<skill name="git"'), 'Composed prompt must NOT expose git skill');
    assert.ok(!composed.user.includes('<skill name="system"'), 'Composed prompt must NOT expose system skill');
    assert.ok(!composed.user.includes('<tools via=') && !composed.user.includes('<pull_catalog>'), 'Composed prompt must NOT expose dormant skill hydration index');

    assert.strictEqual(
      isDollToolAllowed(capturedSession, { skill: 'shell', skillName: 'executeCommandAsync' }),
      false
    );
    const shellAuth = approvalGrantManager.isPreAuthorized(capturedSession, {
      skill: 'shell',
      skillName: 'executeCommandAsync',
      args: { command: 'echo hi' },
    });
    assert.deepStrictEqual(shellAuth, { authorized: false, blocked: true, reason: 'doll_tool_not_allowed' });

    assert.strictEqual(
      isDollToolAllowed(capturedSession, { skill: 'file', skillName: 'writeFileAsync' }),
      true
    );
    const fileAuth = approvalGrantManager.isPreAuthorized(capturedSession, {
      skill: 'file',
      skillName: 'writeFileAsync',
      args: { filePath: 'notes/test.md', content: 'ok' },
    });
    assert.strictEqual(fileAuth.authorized, true);

    let executedDisallowedTool = false;
    const dispatchRes = await responseDispatcher.handleToolCall(
      {
        tool_call: {
          request_id: 'doll-sandbox-test-1',
          skill: 'shell',
          skillName: 'executeCommandAsync',
          args: { command: 'echo blocked' },
        },
      },
      '<tool_call skill="shell" skillName="executeCommandAsync" />',
      {
        session: capturedSession,
        currentInput: 'Autonomous reflection',
        currentHistory: [],
        stats: { apiCalls: 1, tokens: 0 },
        iteration: 0,
        maxIterations: 4,
        onProgress: null,
        modelOverride: null,
        toolGuardrailTracker: {
          lastSignature: '',
          failureStreak: 0,
          lastToolName: '',
          toolNameFailureStreak: 0,
          lastSuccessSignature: '',
          identicalSuccessStreak: 0,
          pollingCount: 0,
        },
      },
      async () => {
        executedDisallowedTool = true;
        return { toolResult: { success: true, output: 'should not run' } };
      },
      () => false,
      (s) => s
    );
    assert.strictEqual(executedDisallowedTool, false, 'Disallowed tool must never execute');
    assert.strictEqual(dispatchRes.action, 'continue');
    assert.ok(
      (await import('../../src/protocol/builder.js')).serializeTurnInputToXml(dispatchRes.nextInput).xml.includes('Doll Autonomous Sandbox'),
      'Disallowed tool feedback must report Doll Autonomous Sandbox block'
    );
    console.log('  ✅ 5. Autonomous Doll Sandbox allowlist, chat profile & maxIterations cap verified');

    // 6. quietHoursEnabled=true pauses non-forced ticks; quietHoursEnabled=false allows overnight ping; 0=unlimited
    manager.updateAutonomyPolicy({ quietHoursEnabled: true, quietHours: { start: 23, end: 8 }, maxDailyAutonomousRuns: 0, dailyTokenBudget: 0, maxUnansweredPings: 2 }, genome.id);
    const pausedQuiet = await manager.tickHeartbeatIfDueAsync({
      force: false,
      now: new Date('2026-12-05T02:00:00Z'),
    });
    assert.strictEqual(pausedQuiet.executed, false);
    assert.strictEqual(pausedQuiet.skippedReason, 'quiet_hours_paused');

    // Unlimited 0 budget & runs + quietHoursEnabled=false runs and pings even at 02:00 UTC with prior usage
    manager.updateAutonomyPolicy({ quietHoursEnabled: false, maxDailyAutonomousRuns: 0, dailyTokenBudget: 0 }, genome.id);
    const prevUnl = manager.store.getState(genome.id, new Date('2026-12-05T02:00:00Z'));
    prevUnl.dailyRunsUsed = 99;
    prevUnl.dailyTokensUsed = 500000;
    prevUnl.lastHeartbeatAt = new Date('2026-12-04T20:00:00Z').toISOString();
    prevUnl.unansweredPingCount = 0;
    manager.store.saveState(prevUnl);

    let unlimitedBudgetSeen: unknown = 'unset';
    let overnightPingSent = 0;
    const unlRes = await manager.tickHeartbeatIfDueAsync({
      force: false,
      now: new Date('2026-12-05T02:00:00Z'),
      runner: {
        run: async (sess) => {
          unlimitedBudgetSeen = sess.context?.dollRunTokenBudget;
          return {
            output: JSON.stringify({
              summary: 'Unlimited overnight check.',
              shareWithUser: true,
              shareMessage: 'Overnight ping with quiet hours disabled!',
            }),
            stats: { tokens: 200, apiCalls: 1 },
          };
        },
      },
      dispatcher: async () => {
        overnightPingSent++;
        return true;
      },
    });
    assert.strictEqual(unlRes.executed, true);
    assert.strictEqual(unlimitedBudgetSeen, undefined, 'dailyTokenBudget=0 must pass undefined dollRunTokenBudget (unlimited)');
    assert.strictEqual(unlRes.sharedWithUser, true, 'quietHoursEnabled=false must allow overnight proactive pings');
    assert.strictEqual(overnightPingSent, 1);
    console.log('  ✅ 6. quietHoursEnabled default/pause and 0=unlimited budget/runs verified');

    // 7. Locale resolution: system.locale='ko' & explicit opts.locale='en' override (keeps <system> byte-immutable)
    config.set('system.locale', 'ko');
    const dryKo = await manager.tickHeartbeatIfDueAsync({
      force: true,
      dryRun: true,
      now: new Date('2026-12-06T10:00:00Z'),
    });
    assert.ok(dryKo.prompt?.includes('Korean (한국어)'), 'Heartbeat dry-run prompt must request Korean when system.locale=ko');

    let koSession: any = null;
    let koPrompt = '';
    const koRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      now: new Date('2026-12-06T10:00:00Z'),
      runner: {
        run: async (sess, prompt) => {
          koSession = { context: { ...sess.context }, profile: sess.profile };
          koPrompt = prompt;
          return {
            output: JSON.stringify({
              summary: '한국어 로케일 점검 완료.',
              shareWithUser: false,
              shareMessage: '',
            }),
            stats: { tokens: 100, apiCalls: 1 },
          };
        },
      },
    });
    assert.strictEqual(koRes.executed, true);
    assert.strictEqual(koSession?.context?.locale, 'ko');
    assert.strictEqual(koSession?.context?.responseLocale, 'ko');
    assert.ok(koPrompt.includes('Korean (한국어)'));

    let enSession: any = null;
    let enPrompt = '';
    const enRes = await manager.tickHeartbeatIfDueAsync({
      force: true,
      locale: 'en',
      now: new Date('2026-12-06T12:00:00Z'),
      runner: {
        run: async (sess, prompt) => {
          enSession = { context: { ...sess.context }, profile: sess.profile };
          enPrompt = prompt;
          return {
            output: JSON.stringify({
              summary: 'English override check.',
              shareWithUser: false,
              shareMessage: '',
            }),
            stats: { tokens: 100, apiCalls: 1 },
          };
        },
      },
    });
    assert.strictEqual(enRes.executed, true);
    assert.strictEqual(enSession?.context?.locale, 'en');
    assert.strictEqual(enSession?.context?.responseLocale, 'en');
    assert.ok(enPrompt.includes('natural English'));

    const composedKo = promptBook.compose('chat', '', [], koPrompt, { session: koSession, iteration: 0 });
    const composedEn = promptBook.compose('chat', '', [], enPrompt, { session: enSession, iteration: 0 });
    assert.ok(composedKo.user.includes('<response_language>') && composedKo.user.includes('Korean'), 'PromptBook user block must include Korean <response_language>');
    assert.ok(composedEn.user.includes('<response_language>') && composedEn.user.includes('English'), 'PromptBook user block must include English <response_language>');
    assert.strictEqual(composedKo.system, composedEn.system, '<system> prompt must remain byte-immutable across locales');
    console.log('  ✅ 7. Heartbeat locale propagation (ko default + en override + immutable <system>) verified');

    console.log('\n🎉 [Success] Dolls Heartbeat Suite passed cleanly!');
  } finally {
    manager.store.close();
    if (prevSystemLocale === undefined) config.set('system.locale', undefined);
    else config.set('system.locale', prevSystemLocale);
    if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = prevDataDir;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Dolls Heartbeat test failed:', err);
  process.exit(1);
});
