// tests/skills/voice-and-live-control.test.ts
// Verification for Phase 1 local voice agent tool, voice-control skill, and kill-switch hook registry.
// (Live-control orchestrator, ScreenStreamer, and LiveSafetyGate moved to apps/live-control/tests/.)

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
  registerLiveKillSwitchHook,
  registerSessionAbortController,
  unregisterSessionAbortController,
  setVoiceCommandRunnerForTest,
} from '../../src/agent-tools/voice/index.js';
import skillLoader from '../../src/core/skills/skill-loader.js';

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

test('registerLiveKillSwitchHook notifies registered hooks on triggerKillSwitchAsync and unsubscribes cleanly', async () => {
  const reasons: string[] = [];
  const unregister = registerLiveKillSwitchHook((reason) => {
    reasons.push(reason);
  });

  try {
    const first = await triggerKillSwitchAsync(undefined, 'hook-check-1');
    assert.ok(first.liveHooksNotified >= 1);
    assert.deepStrictEqual(reasons, ['hook-check-1']);

    unregister();
    await triggerKillSwitchAsync(undefined, 'hook-check-2');
    assert.deepStrictEqual(reasons, ['hook-check-1']);
  } finally {
    unregister();
  }
});
