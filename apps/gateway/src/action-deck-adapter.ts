// apps/gateway/src/action-deck-adapter.ts
// Gateway Multi-Platform Action Deck adapter (Telegram, Slack, Discord) —
// explicit DeckPrincipal mapping, opaque callback tickets, fast ACK, async status reply,
// and strict zero-LLM direct execution.

import {
  DECK_CALLBACK_PREFIX,
  defaultActionDeck,
  resolveSenderRole,
  type ActionDeckService,
  type DeckPrincipal,
  type DeckRole,
  type GatewayPlatform,
  type IssuedDeckTicket,
  type SupportedLocale,
} from 'ryuis-brain/runtime';

export interface GatewayDeckCallbackContext {
  platform?: GatewayPlatform;
  token: string;
  callbackQueryId?: string;
  userId: string;
  userName: string;
  chatId: string | number;
  threadId?: string;
  messageId?: string;
  locale?: SupportedLocale;
}

export type TelegramDeckCallbackContext = GatewayDeckCallbackContext;

export interface GatewayDeckAdapterDeps {
  actionDeck?: ActionDeckService;
  resolveRole?: (senderId: string | number, platform: GatewayPlatform) => string;
  sendMessage: (text: string, options?: Record<string, any>) => Promise<any>;
  answerCallbackQuery?: (callbackQueryId: string, text?: string) => Promise<any>;
}

export type TelegramDeckAdapterDeps = GatewayDeckAdapterDeps;

export interface GatewayDeckCommandResult {
  handled: boolean;
  output?: string;
  sent?: boolean;
  messageId?: string | number;
  ticketCount?: number;
}

export type TelegramDeckCommandResult = GatewayDeckCommandResult;

const MAX_DECK_TILES = 20;
const TELEGRAM_CALLBACK_DATA_MAX_BYTES = 64;

export function mapGatewayRoleToDeckRole(rawRole: string): DeckRole {
  const norm = String(rawRole || '').trim().toLowerCase();
  // Never elevate a remote messenger sender to local 'owner'.
  if (norm === 'owner' || norm === 'admin') return 'admin';
  if (norm === 'operator') return 'operator';
  return 'viewer';
}

export function buildGatewayDeckPrincipal(params: {
  platform: GatewayPlatform;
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
    transport: params.platform,
    channelId: String(params.chatId ?? '').trim(),
    ...(threadStr ? { threadId: threadStr } : {}),
  };
}

export function buildTelegramDeckPrincipal(params: {
  userId: string | number;
  chatId: string | number;
  threadId?: string | number | null;
  role: string;
}): DeckPrincipal {
  return buildGatewayDeckPrincipal({ ...params, platform: 'telegram' });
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

function buildPlatformSendOptions(
  platform: GatewayPlatform,
  chatId: string | number,
  threadId?: string
): Record<string, any> {
  if (platform === 'slack') {
    return {
      channel: String(chatId),
      ...(threadId && threadId.trim() ? { thread_ts: threadId.trim() } : {}),
    };
  }
  if (platform === 'discord') {
    return {
      channel_id: String(chatId),
    };
  }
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

export function buildSlackDeckBlocks(
  panelText: string,
  tickets: readonly IssuedDeckTicket[]
): Array<Record<string, any>> {
  const blocks: Array<Record<string, any>> = [
    {
      type: 'section',
      text: { type: 'mrkdwn', text: panelText },
    },
  ];
  for (let i = 0; i < tickets.length; i += 5) {
    const slice = tickets.slice(i, i + 5);
    blocks.push({
      type: 'actions',
      elements: slice.map((ticket, idx) => {
        const cbData = ticket.callbackData.startsWith(DECK_CALLBACK_PREFIX)
          ? ticket.callbackData
          : `${DECK_CALLBACK_PREFIX}${ticket.token}`;
        return {
          type: 'button',
          text: { type: 'plain_text', text: String(ticket.label || ticket.actionSlug).slice(0, 72) },
          action_id: `deck_btn_${i + idx}`,
          value: cbData,
        };
      }),
    });
  }
  return blocks;
}

export function buildDiscordDeckComponents(
  tickets: readonly IssuedDeckTicket[]
): Array<{ type: 1; components: Array<{ type: 2; style: 1; label: string; custom_id: string }> }> {
  const rows: Array<{ type: 1; components: Array<{ type: 2; style: 1; label: string; custom_id: string }> }> = [];
  // Discord allows up to 5 ActionRows x 5 buttons = 25 buttons max
  const capped = tickets.slice(0, 25);
  for (let i = 0; i < capped.length; i += 5) {
    const slice = capped.slice(i, i + 5);
    rows.push({
      type: 1,
      components: slice.map((ticket) => {
        const cbData = ticket.callbackData.startsWith(DECK_CALLBACK_PREFIX)
          ? ticket.callbackData
          : `${DECK_CALLBACK_PREFIX}${ticket.token}`;
        return {
          type: 2,
          style: 1,
          label: String(ticket.label || ticket.actionSlug).slice(0, 72),
          custom_id: cbData.slice(0, 100),
        };
      }),
    });
  }
  return rows;
}

function formatDeckErrorForPlatform(errorCode: string, message: string, principal: DeckPrincipal): string {
  if (errorCode === 'ACTOR_UNBOUND') {
    const threadFlag = principal.threadId ? ` --thread ${principal.threadId}` : '';
    return [
      `🔒 [ACTOR_UNBOUND] ${principal.transport} actor \`${principal.actorId}\` is not bound for Action Deck in channel \`${principal.channelId}\`.`,
      'Bind locally on the host via:',
      `\`brain deck bind ${principal.transport} ${principal.actorId} --channel ${principal.channelId}${threadFlag} --role operator\``,
    ].join('\n');
  }
  return `❌ [${errorCode}] ${message}`;
}

export async function handleGatewayDeckCommand(
  platform: GatewayPlatform,
  cmdInput: string,
  msg: any,
  deps: GatewayDeckAdapterDeps
): Promise<GatewayDeckCommandResult> {
  const deck = deps.actionDeck || defaultActionDeck;
  const resolveRole = deps.resolveRole || resolveSenderRole;

  const senderId = msg?.from?.id ?? msg?.author?.id ?? msg?.user ?? msg?.userId ?? '';
  const chatId = msg?.chat?.id ?? msg?.channel ?? msg?.channel_id ?? msg?.targetId ?? '';
  const rawThread =
    msg?.message_thread_id ?? msg?.thread_ts ?? msg?.threadId ?? undefined;
  const threadId =
    rawThread !== undefined && rawThread !== null && String(rawThread).trim() !== ''
      ? String(rawThread).trim()
      : undefined;

  const rawRole = resolveRole(senderId, platform);
  const principal = buildGatewayDeckPrincipal({
    platform,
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
        `=== 🎛️ ${platform.toUpperCase()} Action Deck (Zero-LLM) ===`,
        '• /deck               Open interactive Action Deck buttons',
        '• /deck list          List enabled actions for this channel',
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
      return { handled: false, output: formatDeckErrorForPlatform(res.errorCode, res.message, principal) };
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
      return { handled: false, output: formatDeckErrorForPlatform(res.errorCode, res.message, principal) };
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
      return { handled: false, output: formatDeckErrorForPlatform(res.errorCode, res.message, principal) };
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
        output: formatDeckErrorForPlatform(listRes.errorCode, listRes.message, principal),
      };
    }

    const enabled = listRes.data.filter((a) => a.state === 'enabled').slice(0, MAX_DECK_TILES);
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

    const panelText = [
      '🎛️ **Action Deck** (Zero-LLM Direct Execution)',
      `Select an action below (${issuedTickets.length} tile${issuedTickets.length > 1 ? 's' : ''}). Buttons expire in 15m.`,
    ].join('\n');

    const baseSendOpts = buildPlatformSendOptions(platform, chatId, threadId);
    const sendOpts: Record<string, any> =
      platform === 'slack'
        ? { ...baseSendOpts, blocks: buildSlackDeckBlocks(panelText, issuedTickets) }
        : platform === 'discord'
          ? { ...baseSendOpts, components: buildDiscordDeckComponents(issuedTickets) }
          : { ...baseSendOpts, reply_markup: buildTelegramDeckInlineKeyboard(issuedTickets, 2) };

    const sent = await deps.sendMessage(panelText, sendOpts);
    const sentMessageId = sent?.result?.message_id ?? sent?.message_id ?? sent?.ts ?? sent?.id;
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

export async function handleTelegramDeckCommand(
  cmdInput: string,
  msg: any,
  deps: TelegramDeckAdapterDeps
): Promise<TelegramDeckCommandResult> {
  return handleGatewayDeckCommand('telegram', cmdInput, msg, deps);
}

export async function handleGatewayDeckCallback(
  ctx: GatewayDeckCallbackContext,
  deps: GatewayDeckAdapterDeps
): Promise<{
  ok: boolean;
  errorCode?: string;
  invocationId?: string;
  status?: string;
  deduped?: boolean;
}> {
  const platform: GatewayPlatform = ctx.platform || 'telegram';
  const deck = deps.actionDeck || defaultActionDeck;
  const resolveRole = deps.resolveRole || resolveSenderRole;

  const rawRole = resolveRole(ctx.userId, platform);
  const principal = buildGatewayDeckPrincipal({
    platform,
    userId: ctx.userId,
    chatId: ctx.chatId,
    threadId: ctx.threadId,
    role: rawRole,
  });

  // Fast ACK immediately on Telegram so the button spinner clears before execution completes.
  if (ctx.callbackQueryId && typeof deps.answerCallbackQuery === 'function') {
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

  const sendOpts = buildPlatformSendOptions(platform, ctx.chatId, ctx.threadId);

  if (!res.ok) {
    const errText = formatDeckErrorForPlatform(res.errorCode, res.message, principal);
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
  return handleGatewayDeckCallback({ ...ctx, platform: 'telegram' }, deps);
}
