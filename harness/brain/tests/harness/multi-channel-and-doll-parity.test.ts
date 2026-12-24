// tests/harness/multi-channel-and-doll-parity.test.ts
// Regression suite for Discord/Slack/Telegram channel parity, Doll per-channel policies,
// remote kill-switch button, voice note STT pipeline, Discord native slash commands,
// and code-fence-aware message splitting.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import { splitMessageChunks } from '../../src/gateway/providers/types.js';
import {
  DEFAULT_DISCORD_SLASH_COMMANDS,
  DiscordBotProvider,
} from '../../src/gateway/providers/discord.js';
import { SlackBotProvider } from '../../src/gateway/providers/slack.js';
import { TelegramBotProvider } from '../../src/gateway/providers/telegram.js';
import { HarnessGateway } from '../../src/gateway/index.js';
import { GatewayProgressStreamer } from '../../src/gateway/progress-updater.js';
import {
  extractAttachmentsFromMessage,
  setMediaSttRunnerForTest,
  transcribeAudioAttachmentsAsync,
} from '../../src/gateway/media-handler.js';
import {
  createGatewayDollCompanionHook,
  resetSessionStickerTrackers,
} from '../../src/gateway/doll-companion-hook.js';
import {
  registerSessionAbortController,
  unregisterSessionAbortController,
} from '../../src/agent-tools/voice/index.js';
import dollManager, { DollManager } from '../../src/modules/dolls/index.js';
import { dollHandler } from '../../src/commands/doll.js';

// ── Track 3: Code-fence-aware safe message splitting ─────────────────────────
test('splitMessageChunks closes and re-opens Markdown code fences across chunks', () => {
  const codeBody = Array.from({ length: 40 }, (_, i) => `const line_${i} = ${i};`).join('\n');
  const text = `Intro paragraph\n\n\`\`\`ts\n${codeBody}\n\`\`\`\n\nOutro`;
  const chunks = splitMessageChunks(text, 220);

  assert.ok(chunks.length >= 3, `expected >=3 chunks, got ${chunks.length}`);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 220, `chunk exceeded limit: ${chunk.length}`);
    const fenceCount = (chunk.match(/```/g) || []).length;
    assert.strictEqual(fenceCount % 2, 0, `unbalanced code fences in chunk:\n${chunk}`);
  }
  assert.ok(chunks[1].startsWith('```ts\n'), 'continuation chunk should preserve language tag');
});

// ── Track 2: Voice note extraction & local STT pipeline ──────────────────────
test('extractAttachmentsFromMessage detects Telegram voice/audio, Discord voice flag, and Slack audio', () => {
  const tgAtts = extractAttachmentsFromMessage('telegram', {
    voice: { file_id: 'v1', file_unique_id: 'vu1', mime_type: 'audio/ogg', duration: 6, file_size: 4096 },
    audio: { file_id: 'a1', file_name: 'memo.mp3', mime_type: 'audio/mpeg', duration: 12 },
  });
  assert.strictEqual(tgAtts.length, 2);
  assert.strictEqual(tgAtts[0].isAudio, true);
  assert.strictEqual(tgAtts[0].durationSeconds, 6);
  assert.strictEqual(tgAtts[1].isAudio, true);

  const discordAtts = extractAttachmentsFromMessage('discord', {
    flags: 1 << 13,
    attachments: [{ id: 'd1', filename: 'voice-message.ogg', size: 2048, duration_secs: 4.5 }],
  });
  assert.strictEqual(discordAtts.length, 1);
  assert.strictEqual(discordAtts[0].isAudio, true);
  assert.strictEqual(discordAtts[0].durationSeconds, 4.5);

  const slackAtts = extractAttachmentsFromMessage('slack', {
    files: [{ id: 's1', name: 'standup.m4a', mimetype: 'audio/mp4', size: 8192 }],
  });
  assert.strictEqual(slackAtts.length, 1);
  assert.strictEqual(slackAtts[0].isAudio, true);
});

test('transcribeAudioAttachmentsAsync invokes local STT command and handles unconfigured fallback', async () => {
  const tmpFile = path.join(os.tmpdir(), `brain-voice-test-${Date.now()}.ogg`);
  fs.writeFileSync(tmpFile, Buffer.from('OggS-mock'));
  try {
    // 1. Unconfigured STT returns gracefully without throwing
    const unconfigured = await transcribeAudioAttachmentsAsync(
      [{ platform: 'telegram', name: 'note.ogg', mimeType: 'audio/ogg', localPath: tmpFile, isAudio: true }],
      { sttCmd: '' }
    );
    assert.strictEqual(unconfigured.combinedTranscript, '');

    // 2. Configured STT runner returns transcript
    setMediaSttRunnerForTest(async (bin, args) => {
      assert.strictEqual(bin, 'whisper-cli');
      assert.ok(args.includes('--file'));
      assert.ok(args.includes(tmpFile));
      return { stdout: '내일 오전 회의 일정 확인해줘', stderr: '' };
    });

    const transcribed = await transcribeAudioAttachmentsAsync(
      [{ platform: 'telegram', name: 'note.ogg', mimeType: 'audio/ogg', localPath: tmpFile, isAudio: true }],
      { sttCmd: 'whisper-cli --model base', language: 'ko-KR' }
    );
    assert.strictEqual(transcribed.combinedTranscript, '내일 오전 회의 일정 확인해줘');
    assert.strictEqual(transcribed.attachments[0].transcript, '내일 오전 회의 일정 확인해줘');
  } finally {
    setMediaSttRunnerForTest(null);
    fs.rmSync(tmpFile, { force: true });
  }
});

// ── Track 2: Remote Kill-Switch Inline Button & Progress Streamer ────────────
test('GatewayProgressStreamer passes showKillSwitch on start/flush and clears on finish', async () => {
  const events: Array<{ op: string; showKillSwitch?: boolean; sessionId?: string }> = [];
  const streamer = new GatewayProgressStreamer({
    minIntervalMs: 200,
    killSwitchSessionId: 'discord-12345',
    sendMessage: async (_text, meta) => {
      events.push({ op: 'send', showKillSwitch: meta?.showKillSwitch, sessionId: meta?.sessionId });
      return 'msg-1';
    },
    updateMessage: async (_id, _text, meta) => {
      events.push({ op: 'update', showKillSwitch: meta?.showKillSwitch, sessionId: meta?.sessionId });
      return { ok: true };
    },
  });

  await streamer.start('⏳ Working...');
  await streamer.finish('✅ Done');

  assert.strictEqual(events[0].op, 'send');
  assert.strictEqual(events[0].showKillSwitch, true);
  assert.strictEqual(events[0].sessionId, 'discord-12345');
  assert.strictEqual(events[1].op, 'update');
  assert.strictEqual(events[1].showKillSwitch, false);
});

test('HarnessGateway kill_switch callback aborts active session controller', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-gw-ks-'));
  const gw = new HarnessGateway({ dataDir: tmpDir });
  const ctrl = new AbortController();
  const sid = `discord-ks-${Date.now()}`;
  registerSessionAbortController(sid, ctrl);

  try {
    const res = await gw.handleCallbackEvent({
      platform: 'discord',
      action: 'kill_switch',
      gateId: sid,
      userId: 'u1',
      userName: 'admin',
      targetId: 'chan-1',
    });
    assert.strictEqual(res.success, true);
    assert.strictEqual(ctrl.signal.aborted, true);
    assert.ok(res.abortedSessions.includes(sid));
  } finally {
    unregisterSessionAbortController(sid, ctrl);
    await gw.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ── Track 3: Discord Native Slash Commands & Provider Helpers ────────────────
test('DiscordBotProvider syncSlashCommands and handles Type 2 APPLICATION_COMMAND interaction', async () => {
  const apiCalls: Array<{ method: string; url: string; body: any }> = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (url: any, init: any) => {
    const method = init?.method || 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    apiCalls.push({ method, url: String(url), body });
    return new Response(JSON.stringify({ ok: true, id: 'm1' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as any;

  try {
    const provider = new DiscordBotProvider({
      botToken: 'mock-token',
      channelId: 'ch-100',
      applicationId: 'app-999',
      guildId: 'guild-777',
      apiBaseUrl: 'http://localhost:1/api/v10',
    });

    await provider.syncSlashCommands(DEFAULT_DISCORD_SLASH_COMMANDS);
    assert.strictEqual(apiCalls[0].method, 'PUT');
    assert.ok(apiCalls[0].url.endsWith('/applications/app-999/guilds/guild-777/commands'));
    assert.ok(Array.isArray(apiCalls[0].body) && apiCalls[0].body.length >= 10);

    let receivedCmd = '';
    provider.webhook(
      async () => ({ output: 'chat' }),
      async (cmdText) => {
        receivedCmd = cmdText;
        return { output: 'Doll status: Aria mounted' };
      }
    );

    await provider.handleGatewayPayload({
      op: 0,
      t: 'INTERACTION_CREATE',
      d: {
        type: 2,
        id: 'inter-1',
        token: 'tok-1',
        application_id: 'app-999',
        channel_id: 'ch-100',
        user: { id: 'u1', username: 'ryu' },
        data: {
          name: 'doll',
          options: [{ name: 'args', type: 3, value: 'status' }],
        },
      },
    });

    assert.strictEqual(receivedCmd, '/doll status');
    const deferredCall = apiCalls.find((c) => c.url.includes('/interactions/inter-1/tok-1/callback'));
    assert.strictEqual(deferredCall?.body?.type, 5);
    const editCall = apiCalls.find((c) => c.url.includes('/webhooks/app-999/tok-1/messages/@original'));
    assert.strictEqual(editCall?.method, 'PATCH');
    assert.ok(String(editCall?.body?.content || '').includes('Aria mounted'));

    // Verify kill-switch button helpers across all 3 providers
    const dBtns = provider.buildKillSwitchComponents('s1');
    assert.strictEqual(dBtns[0].components[0].custom_id, 'kill_switch:s1');

    const slack = new SlackBotProvider({ botToken: 'xoxb-mock', channelId: 'C1' });
    const sBlocks = slack.buildKillSwitchBlocks('Working', 's1');
    assert.strictEqual(sBlocks[1].elements[0].value, 'kill_switch:s1');

    const tg = new TelegramBotProvider({ botToken: '123:abc', chatId: '100' });
    const tMarkup = tg.buildKillSwitchReplyMarkup('s1');
    assert.strictEqual(tMarkup.inline_keyboard[0][0].callback_data, 'kill_switch:s1');
  } finally {
    globalThis.fetch = origFetch;
  }
});

// ── Track 1: Doll Per-Channel Policy, Discord/Slack Parity & Quiet Hours ─────
test('DollManager per-platform policy, proactive target, and Discord/Slack companion hook parity', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-doll-ch-'));
  const isolated = new DollManager(path.join(tmpDir, 'dolls.db'));
  try {
    const genome = isolated.initDefaultDoll({ name: 'Aria' });
    const updatedTarget = isolated.setProactiveTarget('discord:998877', genome.id);
    assert.strictEqual(updatedTarget.channel.proactiveTarget, 'discord:998877');

    const updatedPolicy = isolated.setPlatformChannelPolicy(
      'discord',
      { density: 'milestone', sendStickers: true, quietHours: { start: 23, end: 7 } },
      genome.id
    );
    const resolved = isolated.resolveChannelPolicy(updatedPolicy, 'discord');
    assert.strictEqual(resolved.density, 'milestone');
    assert.deepStrictEqual(resolved.quietHours, { start: 23, end: 7 });

    // Verify invalid proactive target is rejected
    assert.throws(() => isolated.setProactiveTarget('invalid-target', genome.id));
  } finally {
    isolated.store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Exercise Discord & Slack companion hook dispatch with mounted singleton doll
  resetSessionStickerTrackers();
  const prevMounted = dollManager.getMountedDoll();
  const createdTemp = !prevMounted;
  const activeDoll = prevMounted || dollManager.initDefaultDoll({ name: 'Aria' });
  const origChannel = { ...activeDoll.channel };
  const origAutonomy = { ...activeDoll.autonomy };
  activeDoll.autonomy.timezone = 'UTC';
  dollManager.store.saveDoll(activeDoll);

  try {
    dollManager.setPlatformChannelPolicy(
      'discord',
      { density: 'expressive', sendStickers: true, quietHours: { start: 2, end: 3 } },
      activeDoll.id
    );
    dollManager.setPlatformChannelPolicy(
      'slack',
      { density: 'expressive', sendStickers: true, quietHours: { start: 2, end: 3 } },
      activeDoll.id
    );

    const discordEvents: string[] = [];
    const discordHook = createGatewayDollCompanionHook({
      platform: 'discord',
      targetId: 'ch-discord-1',
      sourceMessageId: 'm-99',
      sessionId: `discord-hook-${Date.now()}`,
      now: new Date('2026-12-24T12:00:00Z'),
      provider: {
        platform: 'discord',
        updatePresence: () => { discordEvents.push('presence'); },
        sendEmbed: async () => { discordEvents.push('embed'); return { ok: true }; },
        addReaction: async () => { discordEvents.push('reaction'); return { ok: true }; },
      },
    });
    discordHook.onProgress({ type: 'tool_call', skillName: 'git_status', iteration: 1 });
    assert.ok(discordEvents.includes('presence'));
    assert.ok(discordEvents.includes('embed'));
    assert.ok(discordEvents.includes('reaction'));

    // Quiet hours check: 02:30 UTC (inside 2..3) suppresses routine tool_call card, but allows critical interrupt
    const slackEvents: string[] = [];
    const slackHook = createGatewayDollCompanionHook({
      platform: 'slack',
      targetId: 'C-slack-1',
      sourceMessageId: '1700000000.000100',
      sessionId: `slack-hook-${Date.now()}`,
      now: new Date('2026-12-24T02:30:00Z'),
      provider: {
        platform: 'slack',
        sendDollCard: async (card) => { slackEvents.push(`card:${card.state}`); return { ok: true }; },
        addReaction: async (_c, _ts, emoji) => { slackEvents.push(`react:${emoji}`); return { ok: true }; },
      },
    });
    slackHook.onProgress({ type: 'tool_call', skillName: 'read_file', iteration: 1 });
    assert.strictEqual(slackEvents.length, 0, 'routine dispatch should be suppressed during quiet hours');
    slackHook.onFinal({ interrupted: true });
    assert.ok(slackEvents.some((e) => e.startsWith('card:awaiting')), 'critical HITL must bypass quiet hours');

    // Verify /doll command subcommands for channel target & per-platform density
    const cmdRes = await dollHandler.execute(['density', 'slack', 'milestone', 'quiet:22-8'], {} as any);
    assert.ok(cmdRes?.output.includes('[slack]') && cmdRes.output.includes('milestone'));
    const targetRes = await dollHandler.execute(['channel', 'target', 'discord'], {} as any);
    assert.ok(targetRes?.output.includes('discord'));
  } finally {
    const latest = dollManager.store.getDoll(activeDoll.id);
    if (latest) {
      latest.channel = origChannel;
      latest.autonomy = origAutonomy;
      dollManager.store.saveDoll(latest);
      if (createdTemp) {
        dollManager.store.setEnabled(activeDoll.id, false);
      }
    }
    resetSessionStickerTrackers();
  }
});

// ── Kill-Switch Full Loop Propagation (Cascade, AgentLoop, PlanCoordinator) ──
test('abortActiveSession cascades to child sessions and aborts AgentLoop + PlanCoordinator immediately', async () => {
  const parentCtrl = new AbortController();
  const childCtrl = new AbortController();
  const parentId = `parent-ks-${Date.now()}`;
  const childId = `child-ks-${Date.now()}`;

  registerSessionAbortController(parentId, parentCtrl);
  registerSessionAbortController(childId, childCtrl, [parentId]);

  try {
    const { abortActiveSession } = await import('../../src/agent-tools/voice/index.js');
    const aborted = abortActiveSession(parentId, 'inline-stop-test');
    assert.ok(aborted.includes(parentId));
    assert.ok(aborted.includes(childId));
    assert.strictEqual(parentCtrl.signal.aborted, true);
    assert.strictEqual(childCtrl.signal.aborted, true);

    // AgentLoop.runStep must exit immediately with isAborted: true without invoking model/tools
    const { default: agentLoop } = await import('../../src/core/engine/agent-loop.js');
    const abortedSession: any = {
      sessionId: parentId,
      context: { _activeAbortSignal: parentCtrl.signal, layer: {}, cache: {} },
      profile: { profileId: 'developer' },
      history: [],
    };
    const loopRes = await agentLoop.runStep(
      abortedSession,
      'run long task',
      [],
      { apiCalls: 0, tokens: 0 },
      0,
      null,
      null,
      {
        executeTool: async () => { throw new Error('Should not execute tool after abort'); },
        isReadOnlyShellCommand: () => true,
        formatOutput: (t) => t,
        truncateForHistory: (t) => t,
      }
    );
    assert.strictEqual(loopRes.isAborted, true);
    assert.strictEqual(loopRes.stats.apiCalls, 0);

    // PlanCoordinator.executeStepsAndVerify must stop before executing remaining steps or verifier
    const { default: planCoordinator } = await import('../../src/core/engine/plan-coordinator.js');
    let stepCalls = 0;
    const planRes = await planCoordinator.executeStepsAndVerify({
      session: abortedSession,
      userInput: 'plan task',
      steps: [
        { id: '1', description: 'Step 1', goal: 'g1' },
        { id: '2', description: 'Step 2', goal: 'g2' },
      ],
      history: [],
      stats: { apiCalls: 0, tokens: 0 },
      runStepFn: async () => {
        stepCalls++;
        return { output: 'ok', stats: { apiCalls: 0, tokens: 0 } };
      },
    });
    assert.strictEqual(planRes.isAborted, true);
    assert.strictEqual(stepCalls, 0);
  } finally {
    unregisterSessionAbortController(childId, childCtrl);
    unregisterSessionAbortController(parentId, parentCtrl);
  }
});
