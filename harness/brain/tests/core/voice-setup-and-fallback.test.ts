// tests/core/voice-setup-and-fallback.test.ts
// Verifies /voice readiness-aware UX, presets, fallbackToLocal toggle, and fail-closed vs fallback synthesis.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import config from '../../src/infra/config/index.js';
import runner from '../../src/core/engine/runner.js';
import { getSettingDescriptor } from '../../src/infra/config/self-registry-descriptors.js';
import { synthesizeAudioFileAsync } from '../../src/agent-tools/voice/index.js';
import { executeVoiceSetupCommand } from '../../src/wizards/voice-setup.js';

process.env.BRAIN_TEST_RUN = '1';

async function run() {
  const settingsPath = config.getSettingsFilePath();
  const hadSettingsFile = fs.existsSync(settingsPath);
  const prevSettingsRaw = hadSettingsFile ? fs.readFileSync(settingsPath, 'utf8') : null;
  const origFetch = globalThis.fetch;
  const prevGeminiKey = process.env.GEMINI_API_KEY;
  const ctx = {
    runner,
    session: { sessionId: 'voice-setup-test', context: {}, history: [] } as any,
    rawInput: '/voice',
  };

  try {
    // 1. SelfConfigRegistry descriptor for voice.tts.fallbackToLocal
    const desc = getSettingDescriptor('voice.tts.fallbackToLocal');
    assert.ok(desc, 'Missing voice.tts.fallbackToLocal descriptor');
    assert.equal(desc.riskTier, 2);
    assert.equal(desc.persistence, 'settings.json');

    // 2. /voice overview shows provider readiness & recommended voices (not just bare provider name)
    const overview = await executeVoiceSetupCommand([], ctx);
    assert.ok(overview);
    assert.ok(overview.output.includes('gemini'), 'Overview must mention gemini');
    assert.ok(overview.output.includes('Leda'), 'Overview must show gemini voice presets');
    assert.ok(overview.output.includes('edge-tts'), 'Overview must mention edge-tts');
    assert.ok(overview.output.includes('ko-KR-SunHiNeural'), 'Overview must show edge-tts voice presets');
    assert.ok(overview.output.includes('openai'), 'Overview must mention openai');
    assert.ok(overview.output.includes('Local Fallback'), 'Overview must show fallback status');
    console.log('  ✅ 1. /voice overview readiness & voice presets verified');

    // 3. /voice tts gemini [voice] saves provider + recommended/explicit voice
    config.setPersistent('voice.tts.voice', 'default');
    const autoGemini = await executeVoiceSetupCommand(['tts', 'gemini'], ctx);
    assert.ok(autoGemini);
    assert.equal(config.get('voice.tts.provider'), 'gemini');
    assert.equal(config.get('voice.tts.voice'), 'Leda');
    assert.ok(autoGemini.output.includes('Aoede'), 'Must list available Gemini voices');

    const explicitGemini = await executeVoiceSetupCommand(['tts', 'gemini', 'Aoede'], ctx);
    assert.ok(explicitGemini);
    assert.equal(config.get('voice.tts.provider'), 'gemini');
    assert.equal(config.get('voice.tts.voice'), 'Aoede');
    assert.ok(explicitGemini.output.includes('Aoede'));

    const voicesCmd = await executeVoiceSetupCommand(['voices', 'openai'], ctx);
    assert.ok(voicesCmd && voicesCmd.output.includes('nova'));
    console.log('  ✅ 2. /voice tts <provider> [voice] & /voice voices verified');

    // 4. /voice fallback on|off persists setting and rejects invalid input
    const badFb = await executeVoiceSetupCommand(['fallback', 'maybe'], ctx);
    assert.ok(badFb && (badFb.output.includes('Usage:') || badFb.output.includes('사용법:')));
    await executeVoiceSetupCommand(['fallback', 'on'], ctx);
    assert.equal(config.get('voice.tts.fallbackToLocal'), true);
    await executeVoiceSetupCommand(['fallback', 'off'], ctx);
    assert.equal(config.get('voice.tts.fallbackToLocal'), false);
    console.log('  ✅ 3. /voice fallback on|off toggle verified');

    // 5. synthesizeAudioFileAsync: fail-closed by default, os:local fallback when fallbackToLocal=true
    process.env.GEMINI_API_KEY = 'fixture-key';
    globalThis.fetch = (async () => new Response('quota exceeded', { status: 429 })) as typeof fetch;

    const failClosed = await synthesizeAudioFileAsync('테스트입니다', {
      provider: 'gemini',
      voice: 'Leda',
      fallbackToLocal: false,
    });
    assert.equal(failClosed.success, false, 'Default fallbackToLocal=false must stay fail-closed');
    assert.equal(failClosed.provider, 'gemini');

    const withFallback = await synthesizeAudioFileAsync('테스트입니다', {
      provider: 'gemini',
      voice: 'Leda',
      fallbackToLocal: true,
    });
    assert.equal(withFallback.success, true, 'fallbackToLocal=true must fall back cleanly to local TTS');
    assert.equal(withFallback.fallbackUsed, true);
    assert.equal(withFallback.fallbackFrom, 'gemini');
    assert.ok(withFallback.buffer && withFallback.buffer.length > 0);
    console.log('  ✅ 4. fail-closed default & fallbackToLocal=true verified');

    console.log('🎉 [voice-setup-and-fallback] All tests passed!');
  } finally {
    globalThis.fetch = origFetch;
    if (prevGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGeminiKey;
    config.unsetRuntime('voice');
    if (hadSettingsFile && prevSettingsRaw !== null) {
      fs.writeFileSync(settingsPath, prevSettingsRaw, 'utf8');
    } else if (!hadSettingsFile && fs.existsSync(settingsPath)) {
      fs.rmSync(settingsPath, { force: true });
    }
    config.reloadSettings();
  }
}

run().catch((err) => {
  console.error('❌ [voice-setup-and-fallback] FAILED:', err);
  process.exit(1);
});
