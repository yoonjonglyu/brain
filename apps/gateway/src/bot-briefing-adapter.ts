// apps/gateway/src/bot-briefing-adapter.ts
// Gateway /bot command adapter for Openbot-style remote mobile briefing & targeted bot dispatch.
// Supports: /bot [list|briefing|send <botId> <message>] across Telegram, Slack, and Discord.

import { gatewayReplyLocale, gt } from './locale.js';
import {
  dollManager,
  stateManager,
  type DollManager,
  type GatewayPlatform,
  type SupportedLocale,
} from 'ryuis-brain/runtime';

export interface GatewayBotRunnerLike {
  run: (
    session: any,
    userInput: string,
    history?: any[],
    onProgress?: any,
    signal?: AbortSignal
  ) => Promise<{ output?: string; stats?: { tokens?: number; apiCalls?: number }; error?: any; isAborted?: boolean }>;
}

export interface GatewayBotCommandDeps {
  dollMgr?: DollManager;
  runner?: GatewayBotRunnerLike;
  resolveRole?: (senderId: string | number, platform: GatewayPlatform) => string;
  loadSession?: (sessionKey: string) => any;
  saveSession?: (session: any) => void;
}

export interface GatewayBotCommandResult {
  handled: boolean;
  output: string;
}

export function isBotSlashCommand(input: string): boolean {
  const clean = String(input || '').trim();
  return /^\/bot(?:\s|$)/i.test(clean);
}

function canSendBotTask(role: string): boolean {
  const norm = String(role || '').trim().toLowerCase();
  return norm === 'owner' || norm === 'admin' || norm === 'operator';
}

function formatBotList(mgr: DollManager, locale: SupportedLocale): string {
  const lines: string[] = [gt(locale, 'gw.bot.title')];
  const mounted = mgr.getMountedDoll();
  if (mounted) {
    const st = mgr.store.getState(mounted.id);
    lines.push(
      `• aria (${mounted.anchor.name}) — ${st?.activity || 'observing'} | tokens ${st?.dailyTokensUsed ?? 0}/${mounted.autonomy?.dailyTokenBudget ?? '∞'}`
    );
  }
  const roles = mgr.botRoles.listRoles();
  if (roles.length === 0) {
    lines.push(gt(locale, 'gw.bot.emptyRoles'));
  } else {
    let budgetByBot = new Map<string, { tokensUsed: number; dailyMaxTokens: number | null }>();
    if (mounted) {
      try {
        const snap = mgr.botBudgets.getSnapshot(mounted.id);
        for (const r of snap.roles || []) {
          budgetByBot.set(r.botId, {
            tokensUsed: Number(r.usage?.tokensUsed ?? 0),
            dailyMaxTokens: r.limit?.dailyMaxTokens ?? null,
          });
        }
      } catch {}
    }
    for (const r of roles) {
      const b = budgetByBot.get(r.botId);
      const bTxt = b ? ` | tokens ${b.tokensUsed}/${b.dailyMaxTokens ?? '∞'}` : '';
      lines.push(`• ${r.botId} (${r.publicAlias || r.botId}) [${r.status}/${r.audienceKind}]${bTxt}`);
    }
  }
  lines.push('');
  lines.push(gt(locale, 'gw.bot.usage'));
  return lines.join('\n');
}

function formatBotBriefing(mgr: DollManager, locale: SupportedLocale): string {
  const lines: string[] = [gt(locale, 'gw.bot.title')];
  const mounted = mgr.getMountedDoll();
  if (mounted) {
    const st = mgr.store.getState(mounted.id);
    lines.push(
      `• Doll: ${mounted.anchor.name} (${st?.activity || 'observing'}, mood=${st?.mood || '-'}, runs=${st?.dailyRunsUsed ?? 0}/${mounted.autonomy?.maxDailyAutonomousRuns ?? '∞'}, tokens=${st?.dailyTokensUsed ?? 0}/${mounted.autonomy?.dailyTokenBudget ?? '∞'})`
    );
    const journal = mgr.store.listJournal(mounted.id, 3);
    for (const j of journal) {
      lines.push(`  - [journal] ${String(j.summary || '').slice(0, 120)}`);
    }
  }

  const outbox = mgr.botProactive.listOutbox({ limit: 5 });
  if (outbox.length === 0) {
    lines.push(gt(locale, 'gw.bot.noProactive'));
  } else {
    for (const ob of outbox) {
      lines.push(`• [${ob.botId}/${ob.status}] ${String(ob.message || ob.operationKey || '').slice(0, 120)}`);
    }
  }
  return lines.join('\n');
}

export async function handleGatewayBotCommand(
  platform: GatewayPlatform,
  cmdInput: string,
  msg: any,
  deps: GatewayBotCommandDeps = {}
): Promise<GatewayBotCommandResult> {
  if (!isBotSlashCommand(cmdInput)) {
    return { handled: false, output: '' };
  }
  const locale = gatewayReplyLocale(platform, msg);
  const mgr = deps.dollMgr || dollManager;
  const trimmed = String(cmdInput || '').trim();
  const rest = trimmed.replace(/^\/bot\s*/i, '').trim();
  const firstSpace = rest.search(/\s/);
  const sub = (firstSpace === -1 ? rest : rest.slice(0, firstSpace)).toLowerCase() || 'list';
  const argsStr = firstSpace === -1 ? '' : rest.slice(firstSpace + 1).trim();

  if (sub === 'list' || sub === 'status') {
    return { handled: true, output: formatBotList(mgr, locale) };
  }
  if (sub === 'briefing' || sub === 'brief') {
    return { handled: true, output: formatBotBriefing(mgr, locale) };
  }
  if (sub === 'send') {
    const senderId = msg?.from?.id ?? msg?.user ?? msg?.author?.id ?? 'unknown';
    const role = deps.resolveRole ? deps.resolveRole(senderId, platform) : 'viewer';
    if (!canSendBotTask(role)) {
      return { handled: true, output: gt(locale, 'gw.bot.denied', { role }) };
    }
    const splitIdx = argsStr.search(/\s/);
    if (splitIdx === -1) {
      return { handled: true, output: gt(locale, 'gw.bot.usage') };
    }
    const botId = argsStr.slice(0, splitIdx).trim();
    const prompt = argsStr.slice(splitIdx + 1).trim();
    if (!botId || !prompt) {
      return { handled: true, output: gt(locale, 'gw.bot.usage') };
    }

    const mounted = mgr.getMountedDoll();
    const isAria = botId.toLowerCase() === 'aria';
    const botRole = !isAria ? mgr.botRoles.getRole(botId) : null;
    if (!isAria && !botRole) {
      return { handled: true, output: gt(locale, 'gw.bot.notFound', { botId }) };
    }
    if (!deps.runner) {
      return { handled: true, output: `⚠️ Bot runner unavailable for '${botId}'.` };
    }

    const loadFn = deps.loadSession || ((k: string) => stateManager.loadSession(k));
    const saveFn = deps.saveSession || ((s: any) => stateManager.saveSession(s));
    const sessionKey = `gw-bot:${platform}:${botId}`;
    const session = loadFn(sessionKey);
    session.context = {
      ...(session.context || {}),
      botId,
      ...(botRole
        ? {
            dollId: botRole.dollId,
            audience: botRole.audienceKind,
            botRole: botRole.botId,
            dollAllowedTools: [...(botRole.allowedTools || [])],
            memoryScopeId: `bot:${botRole.botId}`,
          }
        : mounted
          ? { dollId: mounted.id }
          : {}),
    };

    const res = await deps.runner.run(
      session,
      prompt,
      Array.isArray(session.history) ? session.history : []
    );
    saveFn(session);
    return {
      handled: true,
      output: `[${botId}] ${String(res?.output || gt(locale, 'gw.exec.noResponse'))}`,
    };
  }

  return { handled: true, output: gt(locale, 'gw.bot.usage') };
}
