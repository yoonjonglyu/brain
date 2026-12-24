import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadGatewaySession } from '../../src/gateway.js';
import stateManager from '../../src/infra/state/index.js';
import { gatewayChannelLocale, gatewayReplyLocale } from '../../src/gateway/locale.js';
import { localizeGatewayDollExpression } from '../../src/gateway/doll-companion-hook.js';
import { resolveDollExpression } from '../../src/modules/dolls/expression-mapper.js';
import { GatewayProgressStreamer } from '../../src/gateway/progress-updater.js';
import { buildHitlPromptMessage } from '../../src/gateway/providers/types.js';
import TelegramBotProvider from '../../src/gateway/providers/telegram.js';
import SlackBotProvider from '../../src/gateway/providers/slack.js';
import DiscordBotProvider from '../../src/gateway/providers/discord.js';

test('gateway locale resolves per session, preserves explicit override and never leaks into another channel', () => {
  const tgKo = { platform: 'telegram', targetId: 'locale-ko-test', from: { language_code: 'ko-KR' } };
  const tgEn = { platform: 'telegram', targetId: 'locale-en-test', from: { language_code: 'en-US' } };
  const a = loadGatewaySession(tgKo);
  const b = loadGatewaySession(tgEn);
  try {
    assert.equal(a.locale, 'ko');
    assert.equal(b.locale, 'en');
    assert.equal(a.session.context.locale, undefined);
    assert.equal(a.session.context.gateway.locale, 'ko');
    assert.equal(gatewayReplyLocale('telegram', tgKo), 'ko');
    assert.equal(gatewayReplyLocale('telegram', tgEn), 'en');
    a.session.context.locale = 'en';
    stateManager.saveSessionSync(a.session);
    const explicit = loadGatewaySession(tgKo);
    assert.equal(explicit.locale, 'en');
    assert.equal(explicit.session.context.gateway.locale, 'ko');
    assert.equal(gatewayReplyLocale('telegram', tgKo), 'en');
    assert.equal(gatewayChannelLocale('telegram', { from: { language_code: 'xx' } }), undefined);
    assert.equal(gatewayChannelLocale('slack', { locale: 'ko' }), undefined);
  } finally {
    stateManager.deleteSession(a.sessionId);
    stateManager.deleteSession(b.sessionId);
  }
});

test('concurrent gateway progress and approval controls use their own locale and stable action IDs', async () => {
  const messages: Record<string, string[]> = { en: [], ko: [] };
  await Promise.all((['en', 'ko'] as const).map(async locale => {
    const streamer = new GatewayProgressStreamer({
      locale, minIntervalMs: 200, killSwitchSessionId: 'test-session',
      sendMessage: async text => { messages[locale].push(text); return 1; },
      updateMessage: async (_id, text) => { messages[locale].push(text); },
    });
    await streamer.start();
    await streamer.pushStep('desktop.click');
    await streamer.flush();
    await streamer.finish();
  }));
  assert.match(messages.en.join(' '), /In Progress/);
  assert.match(messages.ko.join(' '), /진행 중/);
  const payload = { toolCall: { skill: 'shell', skillName: 'executeCommandAsync', args: { command: 'echo test' } } };
  const en = buildHitlPromptMessage('', 'id-test', payload, 'Interactive Session', 'en');
  const ko = buildHitlPromptMessage('', 'id-test', payload, 'Interactive Session', 'ko');
  assert.match(en, /Approval Required/);
  assert.match(ko, /사용자 승인 필요/);
  for (const text of [en, ko]) {
    assert.match(text, /shell.executeCommandAsync/);
    assert.match(text, /echo test/);
  }
  const tg = new TelegramBotProvider({ botToken: '123:abc', chatId: '123' });
  const sl = new SlackBotProvider({ botToken: 'mock', channelId: '123' });
  const dc = new DiscordBotProvider({ botToken: 'mock', channelId: '123' });
  for (const locale of ['en', 'ko'] as const) {
    const button = locale === 'en' ? '🛑 Stop' : '🛑 중단';
    const t = tg.buildKillSwitchReplyMarkup('session-id', locale).inline_keyboard[0][0];
    const s = sl.buildKillSwitchBlocks('test', 'session-id', locale)[1].elements[0];
    const d = dc.buildKillSwitchComponents('session-id', locale)[0].components[0];
    assert.deepEqual([t.text, s.text.text, d.label], [button, button, button]);
    assert.deepEqual([t.callback_data, s.value, d.custom_id], Array(3).fill('kill_switch:session-id'));
  }
  const sent: any[] = [];
  for (const provider of [tg, sl, dc]) {
    provider.sendMessage = async (_text, options) => { sent.push(options); return {}; };
    await provider.sendHitlKeyboard('interrupt-id', 'test', '123', 'en');
    await provider.sendHitlKeyboard('interrupt-id', 'test', '123', 'ko');
  }
  assert.equal(sent[0].reply_markup.inline_keyboard[0][0].text, '✅ Approve once');
  assert.equal(sent[1].reply_markup.inline_keyboard[0][0].text, '✅ 1회 승인');
  assert.equal(sent[2].blocks[1].elements[0].value, 'hitl_approve_once:interrupt-id');
  assert.equal(sent[3].blocks[1].elements[0].text.text, '✅ 1회 승인');
  assert.equal(sent[4].components[0].components[0].custom_id, 'hitl_approve_once:interrupt-id');
  assert.equal(sent[5].components[0].components[0].label, '✅ 1회 승인');
});

test('Doll presentation localizes its deterministic tool status but preserves state and identifiers', () => {
  const signal = {type: 'tool_call', skill: 'desktop', skillName: 'inspect'};
  const original = resolveDollExpression(signal);
  const localized = localizeGatewayDollExpression(original, signal, 'en');
  assert.equal(localized.state, original.state);
  assert.equal(localized.isCritical, original.isCritical);
  assert.equal(localized.statusText, 'Inspecting desktop.inspect...');
  assert.equal(localizeGatewayDollExpression(original, signal, 'ko').statusText, original.statusText);
});
