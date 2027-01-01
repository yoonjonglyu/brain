// apps/gateway/src/action-deck-adapter.ts
// Gateway Telegram Action Deck adapter — explicit DeckPrincipal mapping, opaque callback tickets,
// fast ACK, async status reply, and strict zero-LLM direct execution.

import {
  DECK_CALLBACK_PREFIX,
  defaultActionDeck,
  resolveSenderRole,
  type ActionDeckService,
  type DeckPrincipal,
  type DeckRole,
  type IssuedDeckTicket,
  type SupportedLocale,
} from 'ryuis-brain/runtime';

export interface TelegramDeckCallbackContext {
  token: string;
  callbackQueryId?: string;
  userId: string;
  userName: string;
  chatId: string | number;
  threadId?: string;
  messageId?: string;
  locale?: SupportedLocale;
}

export interface TelegramDeckAdapterDeps {
  actionDeck?: ActionDeckService;
  resolveRole?: (senderId: string | number, platform: 'telegram') => string;
  sendMessage: (text: string, options?: Record<string, any>) => Promise<any>;
  answerCallbackQuery: (callbackQueryId: string, text?: string) => Promise<any>;
}

export interface TelegramDeckCommandResult {
  handled: boolean;
  output?: string;
  sent?: boolean;
  messageId?: string | number;
  ticketCount?: number;
}

const MAX_TELEGRAM_DECK_TILES = 20;
const TELEGRAM_CALLBACK_DATA_MAX_BYTES = 64;

export function mapGatewayRoleToDeckRole(rawRole: string): DeckRole {
  const norm = String(rawRole || '').trim().toLowerCase();
  // Never elevate a remote messenger sender to local 'owner'.
  if (norm === 'owner' || norm === 'admin') return 'admin';
  if (norm === 'operator') return 'operator';
  return 'viewer';
}

export function buildTelegramDeckPrincipal(params: {
  userId: string | number;
  chatId: string | number;
  threadId?: string | number | null;
  role: string;
}): DeckPrincipal {
  const threadStr =
    params.threadId !== undefined && params.threadId !== null && String(params.threadId).trim() !== ''
      ? String(params.threadId).trim()
      : undefined;
  return {
    actorId: String(params.userId ?? '').trim(),
    role: mapGatewayRoleToDeckRole(params.role),
    transport: 'telegram',
    channelId: String(params.chatId ?? '').trim(),
    ...(threadStr ? { threadId: threadStr } : {}),
  };
}

export function isDeckSlashCommand(cmdInput: string): boolean {
  return /^\/deck(?:@[a-zA-Z0-9_]+)?(?:\s|$)/i.test(String(cmdInput || '').trim());
}

export function parseDeckSlashArgs(cmdInput: string): string[] {
  const trimmed = String(cmdInput || '').trim();
  const withoutCmd = trimmed.replace(/^\/deck(?:@[a-zA-Z0-9_]+)?/i, '').trim();
  if (!withoutCmd) return [];
  return withoutCmd.split(/\s+/).filter(Boolean);
}

function buildThreadSendOptions(chatId: string | number, threadId?: string): Record<string, any> {
  const opts: Record<string, any> = { chat_id: chatId };
  if (threadId && threadId.trim() !== '') {
    const num = Number(threadId);
    opts.message_thread_id = Number.isFinite(num) && String(num) === threadId.trim() ? num : threadId.trim();
  }
  return opts;
}

export function buildTelegramDeckInlineKeyboard(
  tickets: readonly IssuedDeckTicket[],
  columns: number = 2
): { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> } {
  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  const safeCols = Math.max(1, Math.min(3, columns));
  let currentRow: Array<{ text: string; callback_data: string }> = [];

  for (const ticket of tickets) {
    const cbData = ticket.callbackData.startsWith(DECK_CALLBACK_PREFIX)
      ? ticket.callbackData
      : `${DECK_CALLBACK_PREFIX}${ticket.token}`;
    if (Buffer.byteLength(cbData, 'utf8') > TELEGRAM_CALLBACK_DATA_MAX_BYTES) {
      continue;
    }
    currentRow.push({
      text: String(ticket.label || ticket.actionSlug).slice(0, 48),
      callback_data: cbData,
    });
    if (currentRow.length >= safeCols) {
      rows.push(currentRow);
      currentRow = [];
    }
  }
  if (currentRow.length > 0) {
    rows.push(currentRow);
  }
  return { inline_keyboard: rows };
}

export async function handleTelegramDeckCommand(
  cmdInput: string,
  msg: any,
  deps: TelegramDeckAdapterDeps
): Promise<TelegramDeckCommandResult> {
  const deck = deps.actionDeck || defaultActionDeck;
  const resolveRole = deps.resolveRole || resolveSenderRole;

  const senderId = msg?.from?.id ?? msg?.userId ?? '';
  const chatId = msg?.chat?.id ?? msg?.targetId ?? '';
  const threadId =
    msg?.message_thread_id !== undefined && msg?.message_thread_id !== null
      ? String(msg.message_thread_id)
      : msg?.threadId !== undefined && msg?.threadId !== null
        ? String(msg.threadId)
        : undefined;

  const rawRole = resolveRole(senderId, 'telegram');
  const principal = buildTelegramDeckPrincipal({
    userId: senderId,
    chatId,
    threadId,
    role: rawRole,
  });

  const args = parseDeckSlashArgs(cmdInput);
  const sub = (args[0] || 'panel').toLowerCase();

  if (sub === 'help') {
    return {
      handled: false,
      output: [
        '=== 🎛️ Telegram Action Deck (Zero-LLM) ===',
        '• /deck               Open interactive Action Deck buttons',
        '• /deck list          List enabled actions for this chat',
        '• /deck history [N]   Show recent invocation history',
        '• /deck status <id>   Inspect a specific invocation',
        'Note: Action registration & actor bindings are managed locally via `brain deck`.',
      ].join('\n'),
    };
  }

  if (
    sub === 'register' ||
    sub === 'enable' ||
    sub === 'disable' ||
    sub === 'unregister' ||
    sub === 'revoke' ||
    sub === 'bind' ||
    sub === 'bindings' ||
    sub === 'unbind'
  ) {
    return {
      handled: false,
      output: '🔒 [PERMISSION_DENIED] Action Deck lifecycle and binding changes are restricted to local CLI/API (`brain deck`).',
    };
  }

  if (sub === 'list') {
    const res = deck.listActions(principal, { includeRevoked: false });
    if (!res.ok) {
      return { handled: false, output: formatDeckErrorForTelegram(res.errorCode, res.message, principal) };
    }
    const enabled = res.data.filter((a) => a.state === 'enabled');
    if (enabled.length === 0) {
      return {
        handled: false,
        output: 'ℹ️ No enabled Action Deck actions available. Register and enable actions locally via `brain deck register`.',
      };
    }
    const lines = ['=== 🎛️ Action Deck ==='];
    for (const a of enabled) {
      lines.push(`• ✅ ${a.display.label} (\`${a.slug}\` @ r${a.revision}) → \`${a.handlerId}\``);
    }
    return { handled: false, output: lines.join('\n') };
  }

  if (sub === 'history') {
    const limit = args[1] && /^\d+$/.test(args[1]) ? Math.min(20, Math.max(1, Number(args[1]))) : 10;
    const res = deck.listInvocations(principal, { limit });
    if (!res.ok) {
      return { handled: false, output: formatDeckErrorForTelegram(res.errorCode, res.message, principal) };
    }
    if (res.data.length === 0) {
      return { handled: false, output: 'No Action Deck invocations recorded yet.' };
    }
    const lines = ['=== 📜 Action Deck History ==='];
    for (const inv of res.data) {
      const icon = inv.status === 'succeeded' ? '✅' : inv.status === 'awaiting_approval' ? '⏳' : '❌';
      lines.push(`• ${icon} \`${inv.actionSlug}@r${inv.actionRevision}\` ${inv.status} (${inv.invocationId})`);
    }
    return { handled: false, output: lines.join('\n') };
  }

  if (sub === 'status') {
    const invocationId = args[1];
    if (!invocationId) {
      return { handled: false, output: 'Usage: /deck status <invocationId>' };
    }
    const res = deck.getInvocation(principal, invocationId);
    if (!res.ok) {
      return { handled: false, output: formatDeckErrorForTelegram(res.errorCode, res.message, principal) };
    }
    const inv = res.data;
    return {
      handled: false,
      output: [
        `=== 📋 Invocation ${inv.invocationId} ===`,
        `• Action: ${inv.actionSlug}@r${inv.actionRevision}`,
        `• Status: ${inv.status}${inv.errorCode ? ` [${inv.errorCode}]` : ''}`,
        `• Duration: ${inv.durationMs ?? '-'}ms`,
        `• Summary: ${inv.summary || '-'}`,
      ].join('\n'),
    };
  }

  if (sub === 'panel' || sub === 'open' || sub === 'buttons') {
    const listRes = deck.listActions(principal, { includeRevoked: false });
    if (!listRes.ok) {
      return {
        handled: false,
        output: formatDeckErrorForTelegram(listRes.errorCode, listRes.message, principal),
      };
    }

    const enabled = listRes.data.filter((a) => a.state === 'enabled').slice(0, MAX_TELEGRAM_DECK_TILES);
    if (enabled.length === 0) {
      return {
        handled: false,
        output: 'ℹ️ No enabled Action Deck actions available.\nRegister and enable one locally via `brain deck register <slug> <handlerId> --enable`.',
      };
    }

    const issuedTickets: IssuedDeckTicket[] = [];
    for (const action of enabled) {
      const issued = deck.issueTicket(principal, {
        actionId: action.id,
        actionRevision: action.revision,
      });
      if (issued.ok) {
        issuedTickets.push(issued.data);
      }
    }

    if (issuedTickets.length === 0) {
      return {
        handled: false,
        output: '⚠️ No executable Action Deck tiles are permitted for your current role/binding.',
      };
    }

    const replyMarkup = buildTelegramDeckInlineKeyboard(issuedTickets, 2);
    const panelText = [
      '🎛️ **Action Deck** (Zero-LLM Direct Execution)',
      `Select an action below (${issuedTickets.length} tile${issuedTickets.length > 1 ? 's' : ''}). Buttons expire in 15m.`,
    ].join('\n');

    const sent = await deps.sendMessage(panelText, {
      ...buildThreadSendOptions(chatId, threadId),
      reply_markup: replyMarkup,
    });

    const sentMessageId = sent?.result?.message_id ?? sent?.message_id;
    if (sentMessageId !== undefined && sentMessageId !== null) {
      const msgRef = String(sentMessageId);
      for (const ticket of issuedTickets) {
        deck.bindTicketMessageRef(ticket.token, msgRef);
      }
    }

    return {
      handled: true,
      sent: true,
      messageId: sentMessageId,
      ticketCount: issuedTickets.length,
    };
  }

  return {
    handled: false,
    output: `Unknown /deck subcommand '${sub}'. Run \`/deck\` to open buttons or \`/deck help\`.`,
  };
}

function formatDeckErrorForTelegram(errorCode: string, message: string, principal: DeckPrincipal): string {
  if (errorCode === 'ACTOR_UNBOUND') {
    const threadFlag = principal.threadId ? ` --thread ${principal.threadId}` : '';
    return [
      `🔒 [ACTOR_UNBOUND] Telegram actor \`${principal.actorId}\` is not bound for Action Deck in chat \`${principal.channelId}\`.`,
      'Bind locally on the host via:',
      `\`brain deck bind telegram ${principal.actorId} --channel ${principal.channelId}${threadFlag} --role operator\``,
    ].join('\n');
  }
  return `❌ [${errorCode}] ${message}`;
}

export async function handleTelegramDeckCallback(
  ctx: TelegramDeckCallbackContext,
  deps: TelegramDeckAdapterDeps
): Promise<{
  ok: boolean;
  errorCode?: string;
  invocationId?: string;
  status?: string;
  deduped?: boolean;
}> {
  const deck = deps.actionDeck || defaultActionDeck;
  const resolveRole = deps.resolveRole || resolveSenderRole;

  const rawRole = resolveRole(ctx.userId, 'telegram');
  const principal = buildTelegramDeckPrincipal({
    userId: ctx.userId,
    chatId: ctx.chatId,
    threadId: ctx.threadId,
    role: rawRole,
  });

  // Fast ACK immediately so Telegram clears the button spinner before execution completes.
  if (ctx.callbackQueryId) {
    try {
      await deps.answerCallbackQuery(ctx.callbackQueryId, '⚡ Running Action Deck...');
    } catch {
      // Non-fatal: continue deterministic execution even if ACK timed out
    }
  }

  const res = await deck.invokeByTicket(principal, {
    token: ctx.token,
    eventKey: ctx.callbackQueryId || undefined,
    messageRef: ctx.messageId,
  });

  const sendOpts = buildThreadSendOptions(ctx.chatId, ctx.threadId);

  if (!res.ok) {
    const errText = formatDeckErrorForTelegram(res.errorCode, res.message, principal);
    await deps.sendMessage(errText, sendOpts).catch(() => {});
    return { ok: false, errorCode: res.errorCode };
  }

  const inv = res.data;
  const icon = inv.status === 'succeeded' ? '✅' : inv.status === 'awaiting_approval' ? '⏳' : '❌';
  const dedupeTag = inv.deduped ? ' (deduped)' : '';
  const durationTag = inv.durationMs != null ? ` · ${inv.durationMs}ms` : '';
  const summaryBody = inv.summary ? `\n${String(inv.summary).slice(0, 3200)}` : '';
  const replyText = `${icon} **${inv.actionSlug}@r${inv.actionRevision}** — ${inv.status}${dedupeTag}${durationTag}${summaryBody}`;

  await deps.sendMessage(replyText, sendOpts).catch(() => {});
  return {
    ok: inv.status === 'succeeded' || inv.status === 'awaiting_approval',
    invocationId: inv.invocationId,
    status: inv.status,
    deduped: inv.deduped,
  };
}
