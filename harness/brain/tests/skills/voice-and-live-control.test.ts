// tests/skills/voice-and-live-control.test.ts
// Verification for Phase 1 (voice agent tool + voice-control skill + kill-switch)
// and Phase 2 Prototype (live-control module: ScreenStreamer, LiveSafetyGate, LiveControlOrchestrator)

import assert from 'assert';
import test from 'node:test';
import os from 'node:os';
import config from '../../src/infra/config/index.js';
import { createBuiltInToolModules } from '../../src/agent-tools/index.js';
import {
  speakAsync,
  listenOnceAsync,
  triggerKillSwitchAsync,
  getVoiceStatusAsync,
  registerSessionAbortController,
  unregisterSessionAbortController,
  setVoiceCommandRunnerForTest,
} from '../../src/agent-tools/voice/index.js';
import skillLoader from '../../src/core/skills/skill-loader.js';
import {
  LiveSessionClient,
  type LiveTransport,
} from '../../src/models/live-session-client.js';
import {
  LiveControlOrchestrator,
  ScreenStreamer,
  LiveSafetyGate,
} from '../../src/modules/live-control/index.js';

class MockLiveTransport implements LiveTransport {
  public sentPayloads: any[] = [];
  public closed = false;
  private _onMsg?: (raw: string) => void;
  private _onClose?: (code?: number, reason?: string) => void;

  async connect(): Promise<void> {}
  send(payload: string): void {
    this.sentPayloads.push(JSON.parse(payload));
  }
  close(code?: number, reason?: string): void {
    this.closed = true;
    this._onClose?.(code, reason);
  }
  onMessage(handler: (raw: string) => void): void {
    this._onMsg = handler;
  }
  onClose(handler: (code?: number, reason?: string) => void): void {
    this._onClose = handler;
  }
  onError(): void {}

  emitServerJson(obj: Record<string, any>): void {
    this._onMsg?.(JSON.stringify(obj));
  }
}

test('Phase 1: voice tool is registered in builtins and voice-control SKILL.md loads cleanly', () => {
  const modules = createBuiltInToolModules();
  const voiceMod = modules.find((m) => m.name === 'voice');
  assert.ok(voiceMod, 'voice tool module must be registered in builtInToolModules');
  assert.ok(
    voiceMod.manifest.functions?.some((f: any) => f.name === 'triggerKillSwitchAsync'),
    'voice manifest must declare triggerKillSwitchAsync'
  );

  skillLoader.ensureFresh();
  const voiceSkill = skillLoader.getSkill('voice-control');
  assert.ok(voiceSkill, 'skills/voice-control/SKILL.md must be discovered by skillLoader');
});

test('Phase 1: speakAsync, listenOnceAsync, getVoiceStatusAsync, and kill-switch session abort work', async () => {
  const invoked: Array<{ cmd: string; args: string[] }> = [];
  const previousSttCommand = process.env.BRAIN_STT_CMD;
  process.env.BRAIN_STT_CMD = 'mock-stt --fixture';
  setVoiceCommandRunnerForTest(async (cmd, args) => {
    invoked.push({ cmd, args });
    return { stdout: '안티그래비티 열어줘', stderr: '' };
  });

  try {
    const speakRes = await speakAsync('**작업**을 시작합니다.', 1, 'ko-KR');
    assert.strictEqual(speakRes.success, true);
    assert.ok(speakRes.spokenChars > 0);

    const listenRes = await listenOnceAsync(5, 'ko-KR');
    assert.strictEqual(listenRes.success, true);
    assert.strictEqual(listenRes.transcript, '안티그래비티 열어줘');
    assert.strictEqual(listenRes.provider, 'custom-stt');
    assert.deepStrictEqual(invoked[1], { cmd: 'mock-stt', args: ['--fixture', '--timeout', '5', '--language', 'ko-KR'] });
    delete process.env.BRAIN_STT_CMD;
    config.set('voice.stt.cmd', '');
    config.set('voice.stt.customCmd', '');
    const unconfigured = await listenOnceAsync(5, 'ko-KR');
    if (os.platform() === 'win32') {
      assert.strictEqual(unconfigured.success, true);
      assert.strictEqual(unconfigured.provider, 'windows-sapi-stt');
    } else {
      assert.strictEqual(unconfigured.success, false);
      assert.strictEqual(unconfigured.provider, 'unconfigured');
      assert.ok(unconfigured.error?.includes('BRAIN_STT_CMD'));
    }

    const ctrl = new AbortController();
    registerSessionAbortController('sess-voice-test', ctrl);
    assert.strictEqual(ctrl.signal.aborted, false);

    const ksRes = await triggerKillSwitchAsync('sess-voice-test', 'esc-double-tap');
    assert.strictEqual(ksRes.success, true);
    assert.deepStrictEqual(ksRes.abortedSessions, ['sess-voice-test']);
    assert.strictEqual(ctrl.signal.aborted, true);

    unregisterSessionAbortController('sess-voice-test', ctrl);
    const status = await getVoiceStatusAsync();
    assert.strictEqual(status.lastKillSwitch?.reason, 'esc-double-tap');
  } finally {
    config.unsetRuntime('voice.stt.cmd');
    config.unsetRuntime('voice.stt.customCmd');
    if (previousSttCommand === undefined) delete process.env.BRAIN_STT_CMD;
    else process.env.BRAIN_STT_CMD = previousSttCommand;
    setVoiceCommandRunnerForTest(null);
  }
});

test('Phase 2 Prototype: ScreenStreamer skips identical frames and streams changed frames via frame-diff', async () => {
  const sent: string[] = [];
  let frameIndex = 0;
  const frames = [
    Buffer.from('FRAME_A_'.repeat(64)),
    Buffer.from('FRAME_A_'.repeat(64)), // identical -> skipped
    Buffer.from('FRAME_B_'.repeat(64)), // changed -> sent
  ];

  const streamer = new ScreenStreamer({
    intervalMs: 1000,
    changeThreshold: 0.01,
    captureFrame: async () => ({ buffer: frames[frameIndex++], mimeType: 'image/jpeg' }),
    onFrame: (b64) => sent.push(b64),
  });

  const t1 = await streamer.tick(false);
  const t2 = await streamer.tick(false);
  const t3 = await streamer.tick(false);

  assert.strictEqual(t1.sent, true);
  assert.strictEqual(t2.sent, false);
  assert.strictEqual(t3.sent, true);
  assert.strictEqual(streamer.framesCaptured, 3);
  assert.strictEqual(streamer.framesSent, 2);
  assert.strictEqual(streamer.framesSkipped, 1);
  assert.strictEqual(sent.length, 2);
});

test('Phase 2 Prototype: LiveSafetyGate blocks high-risk live calls and LiveControlOrchestrator handles tool, bargeIn, and kill-switch', async () => {
  const gate = new LiveSafetyGate();
  const blockedDelete = gate.evaluateToolCall({ id: 'c1', name: 'delete_files', args: {} });
  assert.strictEqual(blockedDelete.allowed, false);
  assert.strictEqual(blockedDelete.code, 'LIVE_HIGH_RISK_TOOL_BLOCKED');

  const blockedText = gate.evaluateToolCall({ id: 'c2', name: 'desktop_type', args: { text: '100만원 송금' } });
  assert.strictEqual(blockedText.allowed, false);
  assert.strictEqual(blockedText.code, 'LIVE_SENSITIVE_TEXT_BLOCKED');

  const transport = new MockLiveTransport();
  const client = new LiveSessionClient({ transport });
  const executedCalls: string[] = [];
  let frameCounter = 0;

  const orch = new LiveControlOrchestrator(
    { frameIntervalMs: 60_000, idlePauseMs: 60_000 },
    {
      client,
      captureFrame: async () => ({ buffer: Buffer.from(`frame-${++frameCounter}-${'x'.repeat(64)}`) }),
      executeTool: async (call) => {
        executedCalls.push(call.name);
        return { ok: true, clicked: call.args };
      },
    }
  );

  await orch.start();
  assert.strictEqual(orch.state, 'active');
  assert.strictEqual(orch.sendAudioChunk('AAAA'), true);

  // Trigger a safe click tool call from simulated Gemini Live server
  transport.emitServerJson({
    toolCall: {
      functionCalls: [{ id: 'live-1', name: 'desktop_click', args: { x: 420, y: 240, label: 'Run button' } }],
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(executedCalls, ['desktop_click']);
  assert.ok(orch.overlay.getAnnotations().some((a) => a.kind === 'circle' && a.x === 420));

  // Trigger a blocked high-risk tool call
  transport.emitServerJson({
    toolCall: {
      functionCalls: [{ id: 'live-2', name: 'shell_exec', args: { cmd: 'rm -rf' } }],
    },
  });
  await new Promise((r) => setTimeout(r, 20));

  // Barge-in steering
  assert.strictEqual(orch.bargeIn('잠깐 멈추고 브라우저 탭 먼저 열어줘'), true);
  assert.strictEqual(orch.getStats().bargeInCount, 1);
  assert.strictEqual(orch.getStats().toolCallsBlocked, 1);

  // Emergency kill-switch via Phase 1 voice tool automatically stops Phase 2 LiveControlOrchestrator
  const ks = await triggerKillSwitchAsync(undefined, 'esc-double-tap');
  assert.ok(ks.liveHooksNotified >= 1);
  assert.strictEqual(orch.state, 'stopped');
  assert.strictEqual(transport.closed, true);
});
