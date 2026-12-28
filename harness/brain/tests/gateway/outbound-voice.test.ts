// tests/gateway/outbound-voice.test.ts
import assert from 'assert';
import { test } from 'node:test';
import {
  synthesizeAudioFileAsync,
  getVoiceStatusAsync,
} from '../../src/agent-tools/voice/index.js';
import TelegramProvider from '../../src/gateway/providers/telegram.js';
import HarnessGateway from '../../src/gateway/index.js';

test('synthesizeAudioFileAsync respects disabled mode and keeps browser:local offline without silent cloud fallback', async () => {
  const disabled = await synthesizeAudioFileAsync('안녕하세요', { provider: 'disabled' });
  assert.strictEqual(disabled.success, false);
  assert.strictEqual(disabled.provider, 'disabled');

  // Headless outbound call with browser:local stays local (os:local mock in test env), never jumps to cloud
  const localFallback = await synthesizeAudioFileAsync('테스트 음성 응답입니다.', { provider: 'browser:local' });
  assert.strictEqual(localFallback.success, true);
  assert.strictEqual(localFallback.mimeType, 'audio/wav');
  assert.ok(Buffer.isBuffer(localFallback.buffer) && localFallback.buffer.length > 44);

  const status = await getVoiceStatusAsync();
  assert.strictEqual(status.channels.telegramOutboundVoiceSupported, true);
});

test('TelegramProvider.sendVoice routes OGG/OPUS to /sendVoice and WAV/MP3 to /sendAudio automatically', async () => {
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];
  (globalThis as any).fetch = async (url: string | URL) => {
    calledUrls.push(String(url));
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, result: { message_id: 101 } }),
    };
  };

  try {
    const tg = new TelegramProvider({ botToken: 'test-token', chatId: '12345' });
    const dummy = Buffer.from('RIFF0000WAVEfmt ', 'utf8');

    // OGG/OPUS -> /sendVoice
    await tg.sendVoice({ base64: dummy.toString('base64'), mimeType: 'audio/ogg', filename: 'reply.ogg' }, '');
    assert.ok(calledUrls[0].endsWith('/sendVoice'));

    // WAV -> auto-routed to /sendAudio so Telegram accepts it
    await tg.sendVoice({ base64: dummy.toString('base64'), mimeType: 'audio/wav', filename: 'reply.wav' }, '');
    assert.ok(calledUrls[1].endsWith('/sendAudio'));

    // Direct sendAudio -> /sendAudio
    await tg.sendAudio({ base64: dummy.toString('base64'), mimeType: 'audio/mpeg', filename: 'reply.mp3' }, 'caption');
    assert.ok(calledUrls[2].endsWith('/sendAudio'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('GatewayManager.sendVoiceToPlatform delegates to provider.sendVoice and falls back to text when unsupported', async () => {
  const gw = new HarnessGateway();
  let voiceCalled = false;
  let textFallbackCalled = false;

  gw.registerProvider({
    platform: 'telegram',
    initialize: () => {},
    sendMessage: async () => ({ ok: true }),
    sendApprovalKeyboard: async () => ({ ok: true }),
    sendHitlKeyboard: async () => ({ ok: true }),
    webhook: () => {},
    stop: async () => {},
    sendVoice: async () => {
      voiceCalled = true;
      return { ok: true };
    },
  });

  gw.registerProvider({
    platform: 'slack',
    initialize: () => {},
    sendMessage: async () => {
      textFallbackCalled = true;
      return { ok: true };
    },
    sendApprovalKeyboard: async () => ({ ok: true }),
    sendHitlKeyboard: async () => ({ ok: true }),
    webhook: () => {},
    stop: async () => {},
  });

  await gw.sendVoiceToPlatform('telegram', '12345', Buffer.from('audio'), 'hi');
  assert.strictEqual(voiceCalled, true);

  await gw.sendVoiceToPlatform('slack', 'C123', Buffer.from('audio'), 'fallback text');
  assert.strictEqual(textFallbackCalled, true);
});
