// tests/harness/dolls-companion-mode.test.ts
// Phase 2 Configurable Companion Mode verification:
// config schema & validation, incognito zero-persistence gate, <user> recall cue (byte-immutable <system>),
// conversational heartbeat openings, cadence deferral, Live Control Doll instruction, and /doll CLI.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import config from '../../src/infra/config/index.js';
import { getSettingDescriptor } from '../../src/infra/config/self-registry-descriptors.js';
import promptBook from '../../src/prompts/index.js';
import { clearPromptContributors } from '../../src/prompts/contributors.js';
import profileMemory from '../../src/core/memory/profile-memory.js';
import longTermMemory from '../../src/core/memory/long-term-memory.js';
import runner from '../../src/core/engine/runner.js';
import dollManager, {
  DollManager,
  DEFAULT_COMPANION_CONFIG,
  MAX_RECALL_CUE_CHARS,
  buildConversationalHeartbeatAddon,
  buildConversationalRecallCue,
  buildDriveTaskPrompt,
  buildLiveCompanionInstruction,
  buildMemoryDrawerSnapshot,
  getCompanionConfig,
  handleTurnCompletedForDoll,
  registerDollListeners,
  resolveEffectiveIncognito,
  shouldDeferProactiveByCadence,
  updateCompanionConfig,
} from '../../src/modules/dolls/index.js';
import { dollHandler } from '../../src/commands/doll.js';

function withTempDoll(fn: (mgr: DollManager, tmpDir: string) => void | Promise<void>) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-doll-companion-'));
  const mgr = new DollManager(path.join(tmpDir, 'dolls.db'));
  return Promise.resolve()
    .then(() => fn(mgr, tmpDir))
    .finally(() => {
      try { mgr.store.close(); } catch {}
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });
}

async function run() {
  const settingsPath = config.getSettingsFilePath();
  const hadSettingsFile = fs.existsSync(settingsPath);
  const prevSettingsRaw = hadSettingsFile ? fs.readFileSync(settingsPath, 'utf8') : null;
  try {
    // 1. Default config & validation + SelfConfigRegistry descriptors
    config.unsetRuntime('companion');
    updateCompanionConfig(DEFAULT_COMPANION_CONFIG, { persist: false });
    const def = getCompanionConfig();
    assert.deepEqual(def, DEFAULT_COMPANION_CONFIG);
    assert.equal(def.enabled, false);
    assert.equal(def.openingStyle, 'warm');

    for (const key of [
      'companion.enabled',
      'companion.incognitoDefault',
      'companion.recallCuesEnabled',
      'companion.conversationalHeartbeat',
      'companion.cadenceAdaptive',
      'companion.openingStyle',
      'companion.liveBindDoll',
      'companion.collapseToolLogsInUi',
    ]) {
      const desc = getSettingDescriptor(key);
      assert.ok(desc, `Missing SelfConfigRegistry descriptor for ${key}`);
      assert.equal(desc.persistence, 'settings.json');
      assert.equal(desc.riskTier, 2);
    }

    const updated = updateCompanionConfig(
      { enabled: true, openingStyle: 'playful', recallCuesEnabled: true },
      { persist: false }
    );
    assert.equal(updated.enabled, true);
    assert.equal(updated.openingStyle, 'playful');
    assert.throws(() => updateCompanionConfig({ openingStyle: 'invalid' as any }, { persist: false }));
    assert.throws(() => updateCompanionConfig({ enabled: 'yes' as any }, { persist: false }));
    assert.throws(() => updateCompanionConfig({ unknownKey: true } as any, { persist: false }));
    console.log('  ✅ 1. Config schema defaults, validation, and SelfConfigRegistry descriptors verified');

    // 2. Recall cue generation, cap, and <system> prompt byte-immutability
    await withTempDoll(async (mgr) => {
      const genome = mgr.initDefaultDoll({ name: 'Aria' });
      mgr.store.saveIntention({
        id: 'int-test-1',
        dollId: genome.id,
        driveId: 'curiosity',
        focus: 'Follow up on the Blender rigging export verification script and check UV parity',
        status: 'active',
        checkpoint: 'script drafted',
        nextAction: 'review output',
        attempts: 1,
        nextEligibleAt: new Date(Date.now() + 60_000).toISOString(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      mgr.store.addJournalEntry({
        dollId: genome.id,
        driveId: 'craft',
        kind: 'reflection',
        summary: 'Noticed the user prefers concise verification receipts after every refactor.',
        artifacts: [],
        sharedWithUser: false,
      });

      const cue = buildConversationalRecallCue(mgr.store, genome.id);
      assert.ok(cue);
      assert.equal(cue.dollName, 'Aria');
      assert.ok(cue.xml.startsWith('<companion_cue '));
      assert.ok(cue.xml.includes('<open_thread>'));
      assert.ok(cue.xml.includes('<recent_note>'));
      assert.ok(cue.xml.length <= MAX_RECALL_CUE_CHARS, `Cue exceeded ${MAX_RECALL_CUE_CHARS} chars`);

      // Conversational heartbeat addons & cadence adaptation
      const state = mgr.store.getState(genome.id);
      const oldInteraction = {
        ...state,
        lastInteractionAt: new Date(Date.now() - 15 * 3_600_000).toISOString(),
        lastHeartbeatAt: new Date(Date.now() - 30 * 60_000).toISOString(),
        unansweredPingCount: 1,
      };
      for (const style of ['warm', 'concise', 'playful'] as const) {
        const addon = buildConversationalHeartbeatAddon(genome, oldInteraction, { ...def, enabled: true, openingStyle: style });
        assert.ok(addon.includes(`Companion Conversational Style: ${style}`));
        assert.ok(addon.includes('15 hours'));
        assert.ok(addon.includes('keep shareWithUser=false'), 'Unanswered ping must advise caution');
      }
      const responsiveAddon = buildConversationalHeartbeatAddon(
        genome,
        { ...oldInteraction, unansweredPingCount: 0 },
        { ...def, enabled: true, openingStyle: 'warm' }
      );
      assert.ok(responsiveAddon.includes('prefer shareWithUser=true'), 'Zero unanswered pings should favor thoughtful sharing');

      const drivePrompt = buildDriveTaskPrompt(
        'Care & Presence',
        { driveId: 'care', urgency: 0.7, focus: 'Check in', reason: '6h idle', journalKind: 'care' },
        { genome, state, beliefs: [], recentJournal: [], now: new Date(), workspaceDir: '/tmp/ws', idleHours: 6 },
        'Share a thoughtful check-in when natural.'
      );
      assert.ok(drivePrompt.includes('"shareWithUser": <true|false>'));
      assert.ok(!drivePrompt.includes('"shareWithUser": false'));

      assert.equal(
        buildConversationalHeartbeatAddon(genome, oldInteraction, { ...def, enabled: false }),
        ''
      );

      const deferRes = shouldDeferProactiveByCadence(
        oldInteraction,
        genome.autonomy,
        { ...def, enabled: true, cadenceAdaptive: true }
      );
      assert.equal(deferRes.defer, true);
      assert.equal(deferRes.reason, 'cadence_deferred');

      const noDeferRes = shouldDeferProactiveByCadence(
        oldInteraction,
        genome.autonomy,
        { ...def, enabled: true, cadenceAdaptive: false }
      );
      assert.equal(noDeferRes.defer, false);

      // Live Control instruction projection
      const liveOff = buildLiveCompanionInstruction(mgr, 'Base live instruction.');
      updateCompanionConfig({ enabled: false }, { persist: false });
      const liveDisabled = buildLiveCompanionInstruction(mgr, 'Base live instruction.');
      assert.equal(liveDisabled.active, false);
      assert.equal(liveDisabled.systemInstruction, 'Base live instruction.');

      updateCompanionConfig({ enabled: true, liveBindDoll: true, openingStyle: 'concise' }, { persist: false });
      const liveOn = buildLiveCompanionInstruction(mgr, 'Keep it brief.');
      assert.equal(liveOn.active, true);
      assert.equal(liveOn.dollId, genome.id);
      assert.ok(liveOn.systemInstruction.includes('Aria'));
      assert.ok(liveOn.systemInstruction.includes('Keep it brief.'));
      assert.ok(liveOff.systemInstruction.length > 0);

      // Memory drawer reuses existing store tables
      const drawer = buildMemoryDrawerSnapshot(mgr, genome.id);
      assert.equal(drawer.dollId, genome.id);
      assert.ok(drawer.beliefs.length > 0);
      assert.equal(drawer.intentions.length, 1);
      assert.equal(drawer.recentJournal.length, 1);

      // Incognito defense in depth on Doll turn:completed handler
      const prevAttach = mgr.store.getState(genome.id).attachment;
      const incRes = handleTurnCompletedForDoll(mgr, {
        session: { sessionId: 'chat-inc', context: { incognito: true } } as any,
        sessionId: 'chat-inc',
        profileId: 'developer',
        taskPrompt: 'secret chat',
        output: 'secret reply',
        toolCalls: [],
        isSuccess: true,
        isConversational: true,
        isSafetyRefusal: false,
        isAborted: false,
        interrupted: false,
      });
      assert.equal(incRes.applied, false);
      assert.equal(mgr.store.getState(genome.id).attachment, prevAttach);

      console.log('  ✅ 2. Recall cue, heartbeat styles, cadence deferral, Live binding, drawer, and Doll incognito verified');
    });

    // 3. Prompt contributor targets <user> only — <system> MUST stay byte-identical
    clearPromptContributors();
    registerDollListeners();
    const fakeSession: any = { sessionId: 'prompt-prefix-check', context: { channel: 'cli' }, profile: { profileId: 'chat' } };
    updateCompanionConfig({ enabled: false }, { persist: false });
    const builtOff = promptBook.compose('chat', '', [], 'hello there', { session: fakeSession, iteration: 0 });
    updateCompanionConfig({ enabled: true, recallCuesEnabled: true, incognitoDefault: false }, { persist: false });
    const builtOn = promptBook.compose('chat', '', [], 'hello there', { session: fakeSession, iteration: 0 });
    assert.equal(builtOn.system, builtOff.system, '<system> prefix must stay byte-immutable when Companion Mode is toggled');
    console.log('  ✅ 3. <system> prompt prefix byte-immutability verified');

    // 4. Runner incognito zero-persistence gate (profileMemory & longTermMemory untouched)
    const testProfile = `companion-inc-test-${Date.now()}`;
    const origEnv = process.env.NODE_ENV;
    const origTestFlag = process.env.BRAIN_TEST_RUN;
    const origRecordEpisode = profileMemory.recordEpisode;
    const origAppendEntry = longTermMemory.appendEntry;
    let episodeCalls = 0;
    let ltmCalls = 0;
    (profileMemory as any).recordEpisode = () => { episodeCalls++; };
    (longTermMemory as any).appendEntry = () => { ltmCalls++; };
    try {
      delete process.env.NODE_ENV;
      delete process.env.BRAIN_TEST_RUN;
      const finalize = (runner as any)._finalizeRunResult.bind(runner);

      finalize(
        { sessionId: 'live-incognito-1', profile: { profileId: testProfile }, context: { incognito: true } },
        'Always remember my secret preference foo bar baz!',
        { output: 'Okay, noted in session only.', history: [], error: undefined, interrupted: false }
      );
      assert.equal(episodeCalls, 0, 'Incognito session must not record profile episodes');
      assert.equal(ltmCalls, 0, 'Incognito session must not append long-term memory');

      updateCompanionConfig({ enabled: true, incognitoDefault: true }, { persist: false });
      assert.equal(resolveEffectiveIncognito({}), true);
      finalize(
        { sessionId: 'live-incognito-2', profile: { profileId: testProfile }, context: {} },
        'Always remember my secret default incognito rule!',
        { output: 'Okay.', history: [], error: undefined, interrupted: false }
      );
      assert.equal(episodeCalls, 0, 'Global incognitoDefault must suppress profile episodes');
      assert.equal(ltmCalls, 0, 'Global incognitoDefault must suppress long-term memory');
    } finally {
      (profileMemory as any).recordEpisode = origRecordEpisode;
      (longTermMemory as any).appendEntry = origAppendEntry;
      if (origEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = origEnv;
      if (origTestFlag === undefined) delete process.env.BRAIN_TEST_RUN; else process.env.BRAIN_TEST_RUN = origTestFlag;
    }
    console.log('  ✅ 4. Runner incognito zero-persistence gate verified');

    // 5. /doll companion, /doll incognito, /doll drawer CLI subcommands
    updateCompanionConfig({ enabled: false, incognitoDefault: false, openingStyle: 'warm' }, { persist: false });
    const baseCtx = (sess: any, rawInput: string) => ({ runner, session: sess, rawInput });
    const showRes = await dollHandler.execute(['companion', 'show'], baseCtx({ sessionId: 'cli-test', context: {} }, '/doll companion show'));
    assert.ok(showRes && showRes.output.includes('enabled: `false`'));
    const onRes = await dollHandler.execute(['companion', 'on'], baseCtx({ sessionId: 'cli-test', context: {} }, '/doll companion on'));
    assert.ok(onRes && onRes.output.includes('true'));
    assert.equal(getCompanionConfig().enabled, true);

    const styleRes = await dollHandler.execute(['companion', 'style', 'concise'], baseCtx({ sessionId: 'cli-test', context: {} }, '/doll companion style concise'));
    assert.ok(styleRes && styleRes.output.includes('concise'));
    assert.equal(getCompanionConfig().openingStyle, 'concise');

    const cliSession: any = { sessionId: 'cli-inc-test', context: {} };
    const incOnRes = await dollHandler.execute(['incognito', 'on'], baseCtx(cliSession, '/doll incognito on'));
    assert.equal(cliSession.context.incognito, true);
    assert.ok(incOnRes && incOnRes.output.includes('on'));
    const incOffRes = await dollHandler.execute(['incognito', 'off'], baseCtx(cliSession, '/doll incognito off'));
    assert.equal(cliSession.context.incognito, false);
    assert.ok(incOffRes && incOffRes.output.includes('off'));

    // Reset default doll manager check is non-destructive (handles both mounted and unmounted cleanly)
    const drawerRes = await dollHandler.execute(['drawer'], baseCtx(cliSession, '/doll drawer'));
    assert.ok(drawerRes && drawerRes.output.length > 0);
    assert.ok(dollManager.getStatusSnapshot() !== undefined);
    console.log('  ✅ 5. /doll companion, /doll incognito, and /doll drawer CLI verified');

    // 6. /doll autonomy CLI (budget 0, runs 0, quiet on/HH-HH/off) on isolated DollManager
    await withTempDoll(async (tmpMgr) => {
      const origSnap = dollManager.getStatusSnapshot;
      const origUpdate = dollManager.updateAutonomyPolicy;
      (dollManager as any).getStatusSnapshot = (id?: string) => tmpMgr.getStatusSnapshot(id);
      (dollManager as any).updateAutonomyPolicy = (patch: any, id?: string) => tmpMgr.updateAutonomyPolicy(patch, id);
      try {
        tmpMgr.initDefaultDoll({ name: 'Aria' });
        const showAuto = await dollHandler.execute(['autonomy', 'show'], baseCtx(cliSession, '/doll autonomy show'));
        assert.ok(showAuto && showAuto.output.includes('120000'));
        assert.ok(showAuto && showAuto.output.includes('quietHoursEnabled: `false`'));

        const b0 = await dollHandler.execute(['autonomy', 'budget', '0'], baseCtx(cliSession, '/doll autonomy budget 0'));
        assert.ok(b0 && b0.output.includes('unlimited'));
        assert.equal(tmpMgr.getStatusSnapshot().genome?.autonomy.dailyTokenBudget, 0);

        const r0 = await dollHandler.execute(['autonomy', 'runs', '0'], baseCtx(cliSession, '/doll autonomy runs 0'));
        assert.ok(r0 && r0.output.includes('unlimited'));
        assert.equal(tmpMgr.getStatusSnapshot().genome?.autonomy.maxDailyAutonomousRuns, 0);

        await dollHandler.execute(['autonomy', 'quiet', '22-7'], baseCtx(cliSession, '/doll autonomy quiet 22-7'));
        assert.equal(tmpMgr.getStatusSnapshot().genome?.autonomy.quietHoursEnabled, true);
        assert.deepEqual(tmpMgr.getStatusSnapshot().genome?.autonomy.quietHours, { start: 22, end: 7 });

        await dollHandler.execute(['autonomy', 'quiet', 'off'], baseCtx(cliSession, '/doll autonomy quiet off'));
        assert.equal(tmpMgr.getStatusSnapshot().genome?.autonomy.quietHoursEnabled, false);
        console.log('  ✅ 6. /doll autonomy CLI (budget/runs 0=unlimited, quiet on/HH-HH/off) verified');
      } finally {
        (dollManager as any).getStatusSnapshot = origSnap;
        (dollManager as any).updateAutonomyPolicy = origUpdate;
      }
    });

    console.log('🎉 [dolls-companion-mode] All Phase 2 Companion Mode tests passed!');
  } finally {
    config.unsetRuntime('companion');
    if (hadSettingsFile && prevSettingsRaw !== null) {
      fs.writeFileSync(settingsPath, prevSettingsRaw, 'utf8');
    } else if (!hadSettingsFile && fs.existsSync(settingsPath)) {
      fs.rmSync(settingsPath, { force: true });
    }
    config.reloadSettings();
  }
}

run().catch((err) => {
  console.error('❌ [dolls-companion-mode] FAILED:', err);
  process.exit(1);
});
