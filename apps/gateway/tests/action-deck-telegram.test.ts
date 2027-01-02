// apps/gateway/tests/action-deck-telegram.test.ts
// Phase 2 regression suite: Telegram /deck inline keyboard, opaque callback tickets,
// context binding (actor/chat/topic/message), idempotency, restart persistence, and zero HITL/kill-switch regression.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { test } from 'node:test';
import {
  ActionDeckService,
  ActionDeckStore,
  DECK_CALLBACK_PREFIX,
  type DeckHandlerAdapter,
  type DeckPrincipal,
} from 'ryuis-brain/runtime';
import HarnessGateway from '../src/gateway-core.js';
import {
  handleTelegramDeckCallback,
  handleTelegramDeckCommand,
  isDeckSlashCommand,
} from '../src/action-deck-adapter.js';

function createTempDeckEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-deck-tg-'));
  const dbPath = path.join(tmpDir, 'action_deck.db');
  const store = new ActionDeckStore(dbPath);
  const service = new ActionDeckService(store);

  let execCount = 0;
  const pingHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.read.test-ping',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Deterministic ping for Telegram Action Deck tests',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute(ctx) {
      execCount += 1;
      return {
        summary: `pong #${execCount} for ${ctx.principal.actorId}`,
        data: { count: execCount },
      };
    },
  };
  service.registerHandler(pingHandler);

  const localOwner: DeckPrincipal = {
    actorId: 'local-owner',
    ownerId: 'local-owner',
    role: 'owner',
    transport: 'cli',
  };

  return {
    tmpDir,
    dbPath,
    store,
    service,
    pingHandler,
    localOwner,
    getExecCount: () => execCount,
    cleanup: () => {
      service.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('isDeckSlashCommand matches /deck and /deck@BotName forms only', () => {
  assert.strictEqual(isDeckSlashCommand('/deck'), true);
  assert.strictEqual(isDeckSlashCommand('/deck list'), true);
  assert.strictEqual(isDeckSlashCommand('/deck@BrainBot'), true);
  assert.strictEqual(isDeckSlashCommand('/deck@BrainBot history 5'), true);
  assert.strictEqual(isDeckSlashCommand('/desktop'), false);
  assert.strictEqual(isDeckSlashCommand('/status'), false);
});

test('Telegram /deck fails closed for unbound actors and blocks remote lifecycle mutations', async () => {
  const env = createTempDeckEnv();
  try {
    const reg = env.service.registerAction(env.localOwner, {
      slug: 'ping',
      handlerId: 'builtin.read.test-ping',
      display: { label: 'Ping Host' },
      enableImmediately: true,
    });
    assert.ok(reg.ok);

    const sent: Array<{ text: string; opts: any }> = [];
    const res = await handleTelegramDeckCommand(
      '/deck',
      { from: { id: 777 }, chat: { id: -100999 }, message_thread_id: 42 },
      {
        actionDeck: env.service,
        resolveRole: () => 'admin',
        sendMessage: async (text, opts) => {
          sent.push({ text, opts });
          return { ok: true, result: { message_id: 500 } };
        },
        answerCallbackQuery: async () => ({ ok: true }),
      }
    );

    assert.strictEqual(res.handled, false);
    assert.strictEqual(sent.length, 0);
    assert.ok(res.output?.includes('ACTOR_UNBOUND'));
    assert.ok(res.output?.includes('brain deck bind telegram 777 --channel -100999 --thread 42'));

    const mutateRes = await handleTelegramDeckCommand(
      '/deck register evil builtin.read.test-ping --enable',
      { from: { id: 777 }, chat: { id: -100999 } },
      {
        actionDeck: env.service,
        resolveRole: () => 'admin',
        sendMessage: async () => ({ ok: true }),
        answerCallbackQuery: async () => ({ ok: true }),
      }
    );
    assert.ok(mutateRes.output?.includes('PERMISSION_DENIED'));
  } finally {
    env.cleanup();
  }
});

test('Telegram /deck renders opaque inline keyboard, ACKs fast, deduplicates callback retries, and blocks forged/cross-context callbacks', async () => {
  const env = createTempDeckEnv();
  try {
    const reg = env.service.registerAction(env.localOwner, {
      slug: 'ping',
      handlerId: 'builtin.read.test-ping',
      display: { label: 'Ping Host' },
      enableImmediately: true,
    });
    assert.ok(reg.ok);

    const bound = env.service.bindActor(env.localOwner, {
      actorId: '777',
      transport: 'telegram',
      channelId: '-100999',
      threadId: '42',
      allowedRole: 'operator',
    });
    assert.ok(bound.ok);

    const sent: Array<{ text: string; opts: any }> = [];
    const acks: Array<{ id: string; text?: string }> = [];

    const cmdRes = await handleTelegramDeckCommand(
      '/deck',
      { from: { id: 777 }, chat: { id: -100999 }, message_thread_id: 42 },
      {
        actionDeck: env.service,
        resolveRole: () => 'operator',
        sendMessage: async (text, opts) => {
          sent.push({ text, opts });
          return { ok: true, result: { message_id: 501 } };
        },
        answerCallbackQuery: async (id, text) => {
          acks.push({ id, text });
          return { ok: true };
        },
      }
    );

    assert.strictEqual(cmdRes.handled, true);
    assert.strictEqual(cmdRes.ticketCount, 1);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].opts.chat_id, -100999);
    assert.strictEqual(sent[0].opts.message_thread_id, 42);

    const cbData: string = sent[0].opts.reply_markup.inline_keyboard[0][0].callback_data;
    assert.ok(cbData.startsWith(DECK_CALLBACK_PREFIX));
    assert.ok(Buffer.byteLength(cbData, 'utf8') <= 64);
    const token = cbData.slice(DECK_CALLBACK_PREFIX.length);

    // 1. Valid callback execution
    const cbRes1 = await handleTelegramDeckCallback(
      {
        token,
        callbackQueryId: 'cbq_1001',
        userId: '777',
        userName: 'isa',
        chatId: -100999,
        threadId: '42',
        messageId: '501',
      },
      {
        actionDeck: env.service,
        resolveRole: () => 'operator',
        sendMessage: async (text, opts) => {
          sent.push({ text, opts });
          return { ok: true };
        },
        answerCallbackQuery: async (id, text) => {
          acks.push({ id, text });
          return { ok: true };
        },
      }
    );
    assert.strictEqual(cbRes1.ok, true);
    assert.strictEqual(cbRes1.status, 'succeeded');
    assert.strictEqual(cbRes1.deduped, false);
    assert.strictEqual(env.getExecCount(), 1);
    assert.strictEqual(acks.length, 1);
    assert.strictEqual(acks[0].id, 'cbq_1001');
    assert.strictEqual(sent[1].opts.message_thread_id, 42);
    assert.ok(sent[1].text.includes('pong #1 for 777'));

    // 2. Duplicate callback_query.id retry is deduplicated (handler NOT executed again)
    const cbResDup = await handleTelegramDeckCallback(
      {
        token,
        callbackQueryId: 'cbq_1001',
        userId: '777',
        userName: 'isa',
        chatId: -100999,
        threadId: '42',
        messageId: '501',
      },
      {
        actionDeck: env.service,
        resolveRole: () => 'operator',
        sendMessage: async (text, opts) => {
          sent.push({ text, opts });
          return { ok: true };
        },
        answerCallbackQuery: async (id, text) => {
          acks.push({ id, text });
          return { ok: true };
        },
      }
    );
    assert.strictEqual(cbResDup.ok, true);
    assert.strictEqual(cbResDup.deduped, true);
    assert.strictEqual(cbResDup.invocationId, cbRes1.invocationId);
    assert.strictEqual(env.getExecCount(), 1);

    // 3. Forged token rejected
    const forged = await handleTelegramDeckCallback(
      {
        token: 'forged_random_token_abc123',
        callbackQueryId: 'cbq_forged',
        userId: '777',
        userName: 'isa',
        chatId: -100999,
        threadId: '42',
        messageId: '501',
      },
      {
        actionDeck: env.service,
        resolveRole: () => 'operator',
        sendMessage: async () => ({ ok: true }),
        answerCallbackQuery: async () => ({ ok: true }),
      }
    );
    assert.strictEqual(forged.ok, false);
    assert.strictEqual(forged.errorCode, 'TICKET_INVALID');

    // 4. Cross-sender / cross-topic / cross-message replay rejected
    const wrongSender = await handleTelegramDeckCallback(
      {
        token,
        callbackQueryId: 'cbq_other_user',
        userId: '888',
        userName: 'mallory',
        chatId: -100999,
        threadId: '42',
        messageId: '501',
      },
      {
        actionDeck: env.service,
        resolveRole: () => 'admin',
        sendMessage: async () => ({ ok: true }),
        answerCallbackQuery: async () => ({ ok: true }),
      }
    );
    assert.strictEqual(wrongSender.ok, false);
    assert.strictEqual(wrongSender.errorCode, 'TICKET_CONTEXT_MISMATCH');

    const wrongTopic = await handleTelegramDeckCallback(
      {
        token,
        callbackQueryId: 'cbq_other_topic',
        userId: '777',
        userName: 'isa',
        chatId: -100999,
        threadId: '99',
        messageId: '501',
      },
      {
        actionDeck: env.service,
        resolveRole: () => 'operator',
        sendMessage: async () => ({ ok: true }),
        answerCallbackQuery: async () => ({ ok: true }),
      }
    );
    assert.strictEqual(wrongTopic.ok, false);
    assert.strictEqual(wrongTopic.errorCode, 'TICKET_CONTEXT_MISMATCH');

    // 5. Restart persistence: reopen SQLite store and verify ticket & dedupe survive restart
    env.service.close();
    const reopenedStore = new ActionDeckStore(env.dbPath);
    const reopenedService = new ActionDeckService(reopenedStore);
    reopenedService.registerHandler(env.pingHandler);
    try {
      const afterRestartDup = await handleTelegramDeckCallback(
        {
          token,
          callbackQueryId: 'cbq_1001',
          userId: '777',
          userName: 'isa',
          chatId: -100999,
          threadId: '42',
          messageId: '501',
        },
        {
          actionDeck: reopenedService,
          resolveRole: () => 'operator',
          sendMessage: async () => ({ ok: true }),
          answerCallbackQuery: async () => ({ ok: true }),
        }
      );
      assert.strictEqual(afterRestartDup.ok, true);
      assert.strictEqual(afterRestartDup.deduped, true);
      assert.strictEqual(env.getExecCount(), 1);

      // Disabling action immediately revokes active tickets
      const dis = reopenedService.setActionState(env.localOwner, 'ping', 'disabled');
      assert.ok(dis.ok);
      const afterDisable = await handleTelegramDeckCallback(
        {
          token,
          callbackQueryId: 'cbq_after_disable',
          userId: '777',
          userName: 'isa',
          chatId: -100999,
          threadId: '42',
          messageId: '501',
        },
        {
          actionDeck: reopenedService,
          resolveRole: () => 'operator',
          sendMessage: async () => ({ ok: true }),
          answerCallbackQuery: async () => ({ ok: true }),
        }
      );
      assert.strictEqual(afterDisable.ok, false);
      assert.strictEqual(afterDisable.errorCode, 'TICKET_REVOKED');
    } finally {
      reopenedService.close();
    }
  } finally {
    env.cleanup();
  }
});

test('HarnessGateway.handleTelegramCallback isolates deck: callbacks from HITL and kill_switch without regression', async () => {
  const gw = new HarnessGateway({
    botToken: 'dummy-token',
    chatId: '12345',
    allowedChatIds: ['12345'],
  });

  const tg = gw.Providers.telegram!;
  let ackCount = 0;
  let markupCleared = 0;
  (tg as any).answerCallbackQuery = async () => {
    ackCount += 1;
    return { ok: true };
  };
  (tg as any).editMessageReplyMarkup = async () => {
    markupCleared += 1;
    return { ok: true };
  };

  let deckReceived: any = null;
  let hitlReceived: any = null;
  let killReceived: any = null;

  gw.setDeckCallbackHandler(async (ctx) => {
    deckReceived = ctx;
    return { ok: true, status: 'succeeded' };
  });
  gw.setHitlHandler(async (approved, interruptId, userName) => {
    hitlReceived = { approved, interruptId, userName };
    return { success: true };
  });
  gw.setKillSwitchHandler(async (sessionId, userName) => {
    killReceived = { sessionId, userName };
    return { success: true };
  });

  // 1. deck:<token> routes strictly to _deckCallbackHandler and does NOT clear keyboard
  await gw.handleTelegramCallback({
    id: 'cbq_deck_1',
    data: 'deck:opaque_token_xyz',
    from: { id: 777, username: 'isa' },
    message: { message_id: 901, message_thread_id: 12, chat: { id: 12345 } },
  });
  assert.strictEqual(deckReceived?.token, 'opaque_token_xyz');
  assert.strictEqual(deckReceived?.threadId, '12');
  assert.strictEqual(deckReceived?.messageId, '901');
  assert.strictEqual(hitlReceived, null);
  assert.strictEqual(killReceived, null);
  assert.strictEqual(markupCleared, 0);

  // 2. hitl_approve_once:<id> still routes to _hitlHandler and clears keyboard
  await gw.handleTelegramCallback({
    id: 'cbq_hitl_1',
    data: 'hitl_approve_once:int_42',
    from: { id: 777, username: 'isa' },
    message: { message_id: 902, chat: { id: 12345 } },
  });
  assert.deepStrictEqual(hitlReceived, { approved: true, interruptId: 'int_42', userName: 'isa' });
  assert.strictEqual(markupCleared, 1);

  // 3. kill_switch:<sessionId> still routes to _killSwitchHandler and clears keyboard
  await gw.handleTelegramCallback({
    id: 'cbq_kill_1',
    data: 'kill_switch:telegram-12345',
    from: { id: 777, username: 'isa' },
    message: { message_id: 903, chat: { id: 12345 } },
  });
  assert.deepStrictEqual(killReceived, { sessionId: 'telegram-12345', userName: 'isa' });
  assert.strictEqual(markupCleared, 2);
  assert.strictEqual(ackCount, 2); // HITL + kill_switch ACKed by GatewayCore; deck ACKed by adapter
});

test('Slack and Discord /deck render platform buttons and route deck: callbacks through HarnessGateway.handleCallbackEvent', async () => {
  const { handleGatewayDeckCommand, handleGatewayDeckCallback } = await import('../src/action-deck-adapter.js');
  const env = createTempDeckEnv();
  try {
    const reg = env.service.registerAction(env.localOwner, {
      slug: 'ping',
      handlerId: 'builtin.read.test-ping',
      display: { label: 'Ping Host' },
      enableImmediately: true,
    });
    assert.ok(reg.ok);

    assert.ok(
      env.service.bindActor(env.localOwner, {
        actorId: 'U_SLACK_1',
        transport: 'slack',
        channelId: 'C_OPS',
        allowedRole: 'operator',
      }).ok
    );
    assert.ok(
      env.service.bindActor(env.localOwner, {
        actorId: 'D_USER_1',
        transport: 'discord',
        channelId: 'CH_OPS',
        allowedRole: 'operator',
      }).ok
    );

    const slackSent: any[] = [];
    const slackCmd = await handleGatewayDeckCommand(
      'slack',
      '/deck',
      { user: 'U_SLACK_1', channel: 'C_OPS' },
      {
        actionDeck: env.service,
        resolveRole: () => 'operator',
        sendMessage: async (text, opts) => {
          slackSent.push({ text, opts });
          return { ok: true, ts: '1700000000.000100' };
        },
      }
    );
    assert.strictEqual(slackCmd.handled, true);
    const slackVal: string = slackSent[0].opts.blocks[1].elements[0].value;
    assert.ok(slackVal.startsWith(DECK_CALLBACK_PREFIX));

    const slackCb = await handleGatewayDeckCallback(
      {
        platform: 'slack',
        token: slackVal.slice(DECK_CALLBACK_PREFIX.length),
        callbackQueryId: 'slack_evt_1',
        userId: 'U_SLACK_1',
        userName: 'ops',
        chatId: 'C_OPS',
        messageId: '1700000000.000100',
      },
      {
        actionDeck: env.service,
        resolveRole: () => 'operator',
        sendMessage: async (text, opts) => {
          slackSent.push({ text, opts });
          return { ok: true };
        },
      }
    );
    assert.strictEqual(slackCb.ok, true);
    assert.strictEqual(slackCb.status, 'succeeded');

    const discordSent: any[] = [];
    const discordCmd = await handleGatewayDeckCommand(
      'discord',
      '/deck',
      { author: { id: 'D_USER_1' }, channel_id: 'CH_OPS' },
      {
        actionDeck: env.service,
        resolveRole: () => 'operator',
        sendMessage: async (text, opts) => {
          discordSent.push({ text, opts });
          return { id: '999001' };
        },
      }
    );
    assert.strictEqual(discordCmd.handled, true);
    const discordCustomId: string = discordSent[0].opts.components[0].components[0].custom_id;
    assert.ok(discordCustomId.startsWith(DECK_CALLBACK_PREFIX));

    const gw = new HarnessGateway({});
    let routedCtx: any = null;
    gw.setDeckCallbackHandler(async (ctx) => {
      routedCtx = ctx;
      return { ok: true };
    });
    await gw.handleCallbackEvent({
      platform: 'discord',
      action: 'deck',
      gateId: discordCustomId.slice(DECK_CALLBACK_PREFIX.length),
      userId: 'D_USER_1',
      userName: 'ops',
      targetId: 'CH_OPS',
      messageId: '999001',
      interactionId: 'int_disc_1',
    });
    assert.strictEqual(routedCtx?.platform, 'discord');
    assert.strictEqual(routedCtx?.chatId, 'CH_OPS');
  } finally {
    env.cleanup();
  }
});

test('Action Deck command and callback presentation respects EN/KO per request across messengers', async () => {
  const { handleGatewayDeckCommand, handleGatewayDeckCallback } = await import('../src/action-deck-adapter.js');
  const env = createTempDeckEnv();
  try {
    for (const platform of ['telegram', 'discord', 'slack'] as const) {
      const message = { from: { id: '777' }, chat: { id: '999' } };
      const sent: string[] = [];
      let ack = '';
      const deps = {
        actionDeck: env.service,
        resolveRole: () => 'operator',
        sendMessage: async (text: string) => { sent.push(text); return { id: '501' }; },
        answerCallbackQuery: async (_id: string, text?: string) => { ack = text || ''; },
      };
      const ko = { ...message, _brainGatewayLocale: 'ko' };
      const en = { ...message, _brainGatewayLocale: 'en' };
      const unbound = await handleGatewayDeckCommand(platform, '/deck', ko, deps);
      assert.ok(unbound.output?.includes('권한이 등록되지 않았습니다'));
      assert.ok(unbound.output?.includes('ACTOR_UNBOUND'));
      assert.ok(unbound.output?.includes('brain deck bind'));
      const bound = env.service.bindActor(env.localOwner, { actorId: '777', transport: platform, channelId: '999', allowedRole: 'operator' });
      assert.ok(bound.ok);
      const empty = await handleGatewayDeckCommand(platform, '/deck list', ko, deps);
      assert.ok(empty.output?.includes('활성화된 액션덱 액션이 없습니다'));
      assert.ok((await handleGatewayDeckCommand(platform, '/deck list', en, deps)).output?.includes('No enabled Action Deck'));
      assert.ok((await handleGatewayDeckCommand(platform, '/deck history', ko, deps)).output?.includes('기록된 액션덱 실행'));
      assert.ok((await handleGatewayDeckCommand(platform, '/deck status', ko, deps)).output?.includes('사용법'));
      assert.ok((await handleGatewayDeckCommand(platform, '/deck setup', ko, deps)).output?.includes('로컬 CLI/API'));
      assert.ok((await handleGatewayDeckCommand(platform, '/deck typo', ko, deps)).output?.includes('알 수 없는'));
      // Callback locale is independently resolved; a forged ticket cannot invoke a handler.
      const cb = await handleGatewayDeckCallback({ platform, token: 'invalid', callbackQueryId: 'locale-' + platform, userId: '777', userName: 'test', chatId: '999', locale: 'ko' }, deps);
      assert.equal(cb.ok, false);
      assert.ok(ack.includes('액션덱 실행 중'));
      assert.equal(env.getExecCount(), 0);
    }
    assert.ok(env.service.registerAction(env.localOwner, { slug: 'locale-ping', handlerId: 'builtin.read.test-ping', display: { label: 'Custom label' }, enableImmediately: true }).ok);
    for (const platform of ['telegram', 'discord', 'slack'] as const) {
      const output: string[] = [];
      const deps = { actionDeck: env.service, resolveRole: () => 'operator', sendMessage: async (text: string) => { output.push(text); return { id: 'locale-panel-' + output.length }; } };
      const input = { from: { id: '777' }, chat: { id: '999' } };
      assert.ok((await handleGatewayDeckCommand(platform, '/deck', { ...input, _brainGatewayLocale: 'ko' }, deps)).handled);
      assert.ok((await handleGatewayDeckCommand(platform, '/deck', { ...input, _brainGatewayLocale: 'en' }, deps)).handled);
      assert.ok(output[0].includes('액션덱') && output[0].includes('15분'));
      assert.ok(output[1].includes('Action Deck') && output[1].includes('15m'));
      const list = await handleGatewayDeckCommand(platform, '/deck list', { ...input, _brainGatewayLocale: 'ko' }, deps);
      assert.ok(list.output?.includes('Custom label'));
    }
  } finally { env.cleanup(); }
});
