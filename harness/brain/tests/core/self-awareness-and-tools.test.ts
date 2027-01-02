// tests/core/self-awareness-and-tools.test.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { bootstrapBrainComposition } from '../../src/composition/bootstrap.js';
bootstrapBrainComposition();
import { AppConfigSchema, STT_PROVIDERS, TTS_PROTOCOLS, TTS_PROVIDERS } from '../../src/infra/config/schema.js';
import { STATIC_SETTINGS } from '../../src/infra/config/self-registry-descriptors.js';
import config from '../../src/infra/config/index.js';
import { withLocale } from '../../src/infra/i18n/index.js';
import { globalEventBus } from '../../src/kernel/event-bus.js';
import promptBook from '../../src/prompts/index.js';
import {
  detectVoiceDeliveryClaim,
  projectDeckCapability,
  projectSelfCapabilities,
  projectVoiceCapability,
} from '../../src/core/self-awareness/index.js';
import selfSkill from '../../src/agent-tools/self/index.js';
import deckSkill from '../../src/agent-tools/deck/index.js';
import voiceSkill from '../../src/agent-tools/voice/index.js';
import { builtInToolModules } from '../../src/agent-tools/builtins.js';
import { RsiProposalStore } from '../../src/modules/rsi/proposal-store.js';
import { startRsiDiagnosisObserver } from '../../src/modules/rsi/diagnosis-observer.js';
import { envHandler, setupHandler } from '../../src/wizards/index.js';

test('voice schema and SelfConfigRegistry descriptors are unified with zero duplicate keys', () => {
  const keys = STATIC_SETTINGS.map((s) => s.key);
  const dupes = keys.filter((k, i) => keys.indexOf(k) !== i);
  assert.deepStrictEqual(dupes, [], `Duplicate STATIC_SETTINGS keys: ${dupes.join(', ')}`);

  const ttsProv = STATIC_SETTINGS.find((s) => s.key === 'voice.tts.provider')!;
  const ttsProto = STATIC_SETTINGS.find((s) => s.key === 'voice.tts.protocol')!;
  const sttProv = STATIC_SETTINGS.find((s) => s.key === 'voice.stt.provider')!;
  const cloudFallback = STATIC_SETTINGS.find((s) => s.key === 'voice.safety.allowSilentCloudFallback')!;

  assert.deepStrictEqual(ttsProv.allowedValues, [...TTS_PROVIDERS]);
  assert.deepStrictEqual(ttsProto.allowedValues, [...TTS_PROTOCOLS]);
  assert.deepStrictEqual(sttProv.allowedValues, [...STT_PROVIDERS]);
  assert.strictEqual(cloudFallback.riskTier, 4);
  assert.strictEqual(cloudFallback.resolveRiskTier?.(true), 4);
  assert.strictEqual(cloudFallback.resolveRiskTier?.(false), 2);

  const parsed = AppConfigSchema.parse({
    paths: { root: '.', data: '.', logs: '.', sessions: '.' },
    voice: {
      tts: { provider: 'custom-url', protocol: 'openai-compatible' },
      stt: { provider: 'local-cmd' },
    },
  });
  assert.strictEqual(parsed.voice.tts.provider, 'custom-url');
  assert.strictEqual(parsed.voice.tts.protocol, 'openai-compatible');
  assert.strictEqual(parsed.voice.stt.provider, 'local-cmd');
});

test('self-awareness capability projection, nested docs, voice status, and read-only deck tool work cleanly', async () => {
  const caps = await selfSkill.getSelfCapabilitiesAsync('telegram');
  assert.ok(Array.isArray(caps.capabilities) && caps.capabilities.length >= 5);
  assert.ok(caps.capabilities.some((c) => c.capabilityId === 'voice.outbound.telegram'));
  assert.ok(caps.capabilities.some((c) => c.capabilityId === 'action_deck'));
  assert.strictEqual(projectSelfCapabilities({ channel: 'desktop' }).length, 5);
  assert.strictEqual(projectDeckCapability({ transport: 'cli' }).effectiveConfig?.agentAccess, 'read_only');

  const voiceSelf = await selfSkill.inspectSelfAsync('voice');
  assert.ok(voiceSelf.sections.voice?.capabilitySnapshots?.telegram);
  assert.ok(voiceSelf.sections.voice?.channels?.webCockpit);
  assert.ok(voiceSelf.sections.voice?.channels?.yongyeon);

  const deckSelf = await selfSkill.inspectSelfAsync('deck');
  assert.strictEqual(deckSelf.sections.deck?.available, true);
  assert.strictEqual(deckSelf.sections.deck?.agentAccess, 'read_only');

  const docRes = await selfSkill.readHarnessDocAsync('docs/methodology/09-self-awareness-and-rsi');
  assert.strictEqual(docRes.success, true);
  assert.ok(docRes.content && docRes.content.includes('SelfCapabilitySnapshot'));

  const vStatus = await voiceSkill.getVoiceStatusAsync();
  assert.strictEqual(typeof vStatus.voiceEnabled, 'boolean');
  assert.strictEqual(typeof vStatus.hasCustomTtsUrl, 'boolean');
  assert.ok(vStatus.capabilitySnapshots.discord);

  const deckMod = builtInToolModules.find((m) => m.name === 'deck');
  assert.ok(deckMod, 'deck tool must be registered');
  const exposedFns = (deckMod.manifest.functions || []).map((f: any) => f.name);
  for (const forbidden of ['assistDraftAsync', 'registerActionAsync', 'invokeActionAsync', 'approveInvocationAsync', 'bindActorAsync', 'revokeActionAsync']) {
    assert.ok(!exposedFns.includes(forbidden), `deck tool must not expose mutating/admin fn ${forbidden}`);
  }
  const summary: any = await deckSkill.getDeckSummaryAsync();
  assert.strictEqual(summary.ok, true);
  assert.strictEqual(summary.agentAccess, 'read_only');
  const handlers: any = await deckSkill.listHandlersAsync();
  assert.strictEqual(handlers.ok, true);
  assert.ok(handlers.total >= 4);
  const actions: any = await deckSkill.listActionsAsync();
  assert.strictEqual(actions.ok, true);
  const invs: any = await deckSkill.listInvocationsAsync(5);
  assert.strictEqual(invs.ok, true);
});

test('PromptBook keeps <system> byte-identical and injects JIT <self_awareness> only for disabled voice requests', () => {
  const originalGet = config.get;
  config.get = ((key: string, fallback?: unknown) => {
    if (key === 'voice.channels.telegram.outboundVoiceReply') return 'disabled';
    if (key === 'voice.tts.provider') return 'browser:local';
    return originalGet.call(config, key, fallback);
  }) as typeof config.get;

  try {
    const session = {
      sessionId: 'telegram-12345',
      context: { gateway: { platform: 'telegram', targetId: '12345' } },
    };
    const normal = promptBook.compose('developer', 'code-edit', ['agent'], '오늘 일정 알려줘', { session });
    const voiceReq = promptBook.compose('developer', 'code-edit', ['agent'], '음성으로 답변해줘', { session });

    assert.strictEqual(normal.system, voiceReq.system, '<system> must stay byte-identical');
    assert.match(normal.user, /voice_reply="disabled"/);
    assert.doesNotMatch(normal.user, /<self_awareness /);
    assert.match(voiceReq.user, /<self_awareness capability="voice\.outbound\.telegram" availability="disabled" reason="policy_disabled">/);

    assert.strictEqual(projectVoiceCapability({ channel: 'telegram' }).availability, 'disabled');
    assert.strictEqual(detectVoiceDeliveryClaim('음성 메시지를 보냈습니다.'), true);
    assert.strictEqual(detectVoiceDeliveryClaim('I sent a voice reply!'), true);
    assert.strictEqual(detectVoiceDeliveryClaim('음성 응답이 꺼져 있어 보내지 못했습니다.'), false);
    assert.strictEqual(detectVoiceDeliveryClaim('Outbound voice replies are disabled and cannot be sent.'), false);
  } finally {
    config.get = originalGet;
  }
});

test('RSI diagnosis observer captures effect:claim_mismatch and deduplicates operationId', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rsi-mismatch-'));
  const store = new RsiProposalStore(path.join(tmpDir, 'rsi.db'));
  const stop = startRsiDiagnosisObserver(store, { threshold: 2 });
  try {
    const base = {
      turnId: 'turn-1',
      sessionId: 'telegram-123',
      capabilityId: 'voice.outbound.telegram',
      scopeRef: 'telegram:123',
      effectState: 'skipped' as const,
      reasonCode: 'policy_disabled',
      summary: 'Claimed voice sent while disabled',
      observedAt: new Date().toISOString(),
    };
    globalEventBus.emit('effect:claim_mismatch', { ...base, operationId: 'op-1' });
    globalEventBus.emit('effect:claim_mismatch', { ...base, operationId: 'op-1' }); // duplicate ignored
    let list = store.listDiagnoses({ limit: 10 });
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].domain, 'self-awareness');
    assert.strictEqual(list[0].occurrences, 1);

    globalEventBus.emit('effect:claim_mismatch', { ...base, operationId: 'op-2' });
    list = store.listDiagnoses({ limit: 10 });
    assert.strictEqual(list[0].occurrences, 2);
    assert.strictEqual(list[0].status, 'open');
  } finally {
    stop();
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('/setup, /voice, and /env localize cleanly between en and ko', async () => {
  const dummyCtx: any = {
    session: { context: {} },
    runner: { handleSlashCommand: async () => ({ output: 'ok', stats: { apiCalls: 0, tokens: 0 } }) },
  };
  const enMenu = await withLocale('en', () => setupHandler.execute([], dummyCtx));
  const koMenu = await withLocale('ko', () => setupHandler.execute([], dummyCtx));
  assert.match(enMenu!.output, /Brain Setup Wizard/);
  assert.match(koMenu!.output, /Brain 설정 마법사/);

  const koVoice = await withLocale('ko', () => setupHandler.execute(['10'], dummyCtx));
  assert.match(koVoice!.output, /통합 음성 및 채널 응답 설정/);

  const koEnv = await withLocale('ko', () => envHandler.execute(['check'], dummyCtx));
  assert.match(koEnv!.output, /\.env 준비 상태 요약/);
});
