// src/commands/deck.ts
// Action Deck slash command & CLI subcommand (/deck, brain deck).

import crypto from 'node:crypto';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';
import { cliLabel } from './locale-messages.js';
import { defaultActionDeck } from '../modules/action-deck/index.js';
import { tokenizeStructuredArguments, serializeStructuredArguments } from '../kernel/command-arguments.js';
import type { DeckPrincipal, DeckRole, DeckTransport } from '../kernel/contracts/action-deck.js';

function resolveDeckPrincipalFromSession(ctx: CommandContext): DeckPrincipal {
  const sessionId = String(ctx.session?.sessionId || ctx.session?.id || '');
  const meta: any = (ctx.session?.context as any) || {};

  // Remote messenger sessions must carry explicit transport/actor metadata; never fall back to local owner.
  if (/^(telegram|slack|discord)-/i.test(sessionId)) {
    const transport = sessionId.split('-')[0].toLowerCase() as DeckTransport;
    const channelId = sessionId.slice(transport.length + 1);
    const actorId = String(meta._senderId || meta.userId || '').trim();
    const rawRole = String(meta._senderRole || 'viewer').toLowerCase();
    const role: DeckRole =
      rawRole === 'owner' ? 'admin' : rawRole === 'admin' || rawRole === 'operator' || rawRole === 'viewer'
        ? rawRole
        : 'viewer';
    return {
      actorId,
      role,
      transport,
      channelId,
      ...(meta._threadId ? { threadId: String(meta._threadId) } : {}),
    };
  }

  return {
    actorId: 'local-owner',
    ownerId: 'local-owner',
    role: 'owner',
    transport: 'cli',
  };
}

type DeckParsedFlags = Record<string, string | boolean>;
interface DeckCommandContext {
  principal: DeckPrincipal;
  positional: string[];
  flags: DeckParsedFlags;
  sub: string;
}
interface DeckCommandDefinition {
  name: string;
  aliases?: readonly string[];
  usage: string;
  description: string;
  descriptionKo: string;
  remote?: boolean;
  remoteUsage?: string;
  remoteDescription?: string;
  remoteDescriptionKo?: string;
  booleanFlags?: readonly string[];
  valueFlags?: readonly string[];
  maxPositionals?: number;
  execute?: (ctx: DeckCommandContext) => Promise<CommandExecutionResult>;
}

function result(output: string): CommandExecutionResult {
  return { output, stats: { apiCalls: 0, tokens: 0 } };
}

function parseFlagArgs(tokens: string[], definition: DeckCommandDefinition): { positional: string[]; flags: DeckParsedFlags } {
  const positional: string[] = [];
  const flags: DeckParsedFlags = Object.create(null);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token.startsWith('--')) { positional.push(token); continue; }
    const eq = token.indexOf('=');
    const key = token.slice(2, eq === -1 ? undefined : eq);
    if (Object.hasOwn(flags, key)) throw new Error(`${cliLabel('Duplicate option', '중복 옵션')} --${key}.`);
    if (definition.booleanFlags?.includes(key)) {
      const value = eq !== -1 ? token.slice(eq + 1) : ['true', 'false'].includes(tokens[i + 1]) ? tokens[++i] : 'true';
      if (value !== 'true' && value !== 'false') throw new Error(`--${key} ${cliLabel('must be true or false.', '값은 true 또는 false여야 합니다.')}`);
      flags[key] = value === 'true';
    } else if (definition.valueFlags?.includes(key)) {
      const value = eq === -1 ? tokens[++i] : token.slice(eq + 1);
      if (value == null || value === '' || value.startsWith('--')) throw new Error(`--${key} ${cliLabel('requires a value.', '값이 필요합니다.')}`);
      flags[key] = value;
    } else throw new Error(`${cliLabel('Unknown option', '알 수 없는 옵션')} --${key}.`);
  }
  if (definition.maxPositionals !== undefined && positional.length > definition.maxPositionals) throw new Error(cliLabel("Too many positional arguments.", "위치 인자가 너무 많습니다."));
  return { positional, flags };
}
async function changeActionState({ principal, positional, sub }: DeckCommandContext, state: 'enabled' | 'disabled' | 'revoked'): Promise<CommandExecutionResult> {
  if (!positional[0]) return result(deckUsage(sub));
  const res = defaultActionDeck.setActionState(principal, positional[0], state);
  return result(res.ok ? `${cliLabel('✅ Action', '✅ 액션')} '${res.data.slug}' ${cliLabel('state updated', '상태 변경')} → ${res.data.state}` : `❌ [${res.errorCode}] ${res.message}`);
}

const BARE_DOMAIN_RE = /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:[/?#].*)?$/;

function buildAutoDeckSlug(kind: 'app' | 'url', rawTarget: string, existingSlugs: Set<string>): string {
  let rawStem = rawTarget;
  if (kind === 'url') {
    try {
      rawStem = new URL(rawTarget).hostname.replace(/^www\./i, '');
    } catch {}
  }
  const kebab = rawStem
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const fallbackHash = crypto.createHash('sha256').update(`${kind}:${rawTarget}`).digest('hex').slice(0, 6);
  const base = `${kind}-${kebab || fallbackHash}`;
  if (!existingSlugs.has(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${base}-${n}`;
    if (!existingSlugs.has(candidate)) return candidate;
  }
  return `${base}-${fallbackHash}`;
}

function defaultDeckShortcutLabel(kind: 'app' | 'url', rawTarget: string): string {
  if (kind === 'url') {
    try {
      return new URL(rawTarget).hostname.replace(/^www\./i, '') || rawTarget;
    } catch {
      return rawTarget;
    }
  }
  return rawTarget;
}

const definitions: readonly DeckCommandDefinition[] = [
  { name: 'help', aliases: ['-h', '--help', '?'], usage: '', description: 'Show available Action Deck commands', descriptionKo: "사용 가능한 액션덱 명령 안내", remote: true,
    async execute() { return result(renderDeckHelp('local')); } },
  { name: 'setup', aliases: ['wizard'], maxPositionals: 0, usage: '', description: 'Open the local Action Deck setup wizard', descriptionKo: '로컬 액션덱 초기 설정 위자드',
    async execute() { return result(cliLabel('Run brain deck setup in a local terminal.', '로컬 터미널에서 brain deck setup을 실행하세요.')); } },
  { name: 'panel', aliases: ['open', 'buttons'], usage: '', description: 'Open interactive action buttons', descriptionKo: "인터랙티브 액션 버튼 열기", remote: true },
  { name: "list", maxPositionals: 0, usage: "[--all]", description: "List registered actions", descriptionKo: "등록된 액션 조회", remote: true, remoteUsage: "", remoteDescription: "List enabled actions available to this actor", remoteDescriptionKo: "현재 사용자에게 허용된 활성 액션 조회", booleanFlags: ["all"], valueFlags: [],
    async execute({ principal, positional, flags, sub }) {
      const res = defaultActionDeck.listActions(principal, { includeRevoked: Boolean(flags.all) });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (res.data.length === 0) {
        return {
          output: cliLabel('No Action Deck actions registered yet.\nRun brain deck setup in the local terminal, or brain deck handlers and brain deck register <slug> <handlerId> --enable.', '등록된 액션이 없습니다.\n로컬 터미널에서 brain deck setup을 실행하거나 brain deck handlers와 brain deck register <slug> <handlerId> --enable을 사용하세요.'),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const lines = [cliLabel("=== 🎛️ Action Deck ===", "=== 🎛️ 액션덱 ===")];
      for (const a of res.data) {
        const badge = a.state === 'enabled' ? '✅' : a.state === 'draft' ? '📝' : a.state === 'disabled' ? '⏸️' : '🚫';
        lines.push(`${badge} ${a.slug} (${a.id} · rev ${a.revision} · ${a.state}) [${a.executionKind}] → ${a.handlerId}`);
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    },
  },
  { name: "handlers", maxPositionals: 0, usage: "", description: "List installed typed handlers", descriptionKo: "설치된 타입 기반 핸들러 목록", booleanFlags: [], valueFlags: [],
    async execute({ principal, positional, flags, sub }) {
      const handlers = defaultActionDeck.listHandlers();
      if (handlers.length === 0) {
        return { output: cliLabel("No Action Deck handlers registered.", "등록된 액션덱 핸들러가 없습니다."), stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = [cliLabel("=== 🔌 Installed Action Deck Handlers ===", "=== 🔌 설치된 액션덱 핸들러 ===")];
      for (const h of handlers) {
        lines.push(`• ${h.id} (v${h.version}, ${h.category}, tier=${h.riskTier}) — ${cliLabel(h.description, h.descriptionKo ?? h.description)}`);
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    },
  },
  { name: "show", maxPositionals: 1, usage: "<id|slug>", description: "Inspect an action definition and revision", descriptionKo: "액션 정의 및 리비전 확인", booleanFlags: [], valueFlags: [],
    async execute({ principal, positional, flags, sub }) {
      const target = positional[0];
      if (!target) {
        return { output: deckUsage(sub), stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = defaultActionDeck.getAction(principal, target);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const a = res.data;
      return {
        output: [
          `=== 🎛️ ${cliLabel('Action', '액션')}: ${a.display.label} (${a.slug}) ===`,
          `• ${cliLabel('ID / Revision', 'ID / 리비전')}  : ${a.id} (rev ${a.revision}, uiRev ${a.presentationRevision})`,
          `• ${cliLabel('State / Kind', '상태 / 종류')}   : ${a.state} / ${a.executionKind}`,
          `• ${cliLabel('Handler', '핸들러')}        : ${a.handlerId} (v${a.handlerVersion})`,
          `• ${cliLabel('Policy / Mode', '정책 / 모드')}  : ${a.accessPolicyId} / ${a.approvalMode}`,
          `• ${cliLabel('Timeout', '제한 시간')}        : ${a.timeoutMs}ms`,
          `• ${cliLabel('Definition Hash', '정의 해시')}: ${a.definitionHash.slice(0, 16)}...`,
          `• ${cliLabel('Input', '입력')}          : ${JSON.stringify(a.input)}`,
        ].join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
  { name: "register", maxPositionals: 2, usage: "<slug> <handlerId> [--label <text>] [--description <text>] [--input <JSON>] [--approval policy|always_confirm] [--resource <key>] [--enable]", description: "Register a typed action (draft unless enabled)", descriptionKo: "타입 기반 액션 등록 (기본 초안)", booleanFlags: ["enable"], valueFlags: ["label", "description", "input", "approval", "resource"],
    async execute({ principal, positional, flags, sub }) {
      const [slug, handlerId] = positional;
      if (!slug || !handlerId) {
        return {
          output: deckUsage(sub),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      let parsedInput: Record<string, unknown> | undefined;
      if (typeof flags.input === 'string') {
        try {
          parsedInput = JSON.parse(flags.input);
        } catch {
          return { output: cliLabel("❌ [INVALID_INPUT] --input must be valid JSON.", "❌ [INVALID_INPUT] --input은 올바른 JSON이어야 합니다."), stats: { apiCalls: 0, tokens: 0 } };
        }
      }
      if (flags.approval !== undefined && flags.approval !== 'policy' && flags.approval !== 'always_confirm') {
        return result(cliLabel("❌ [INVALID_INPUT] --approval must be policy or always_confirm.", "❌ [INVALID_INPUT] --approval은 policy 또는 always_confirm이어야 합니다."));
      }
      const approvalMode =
        typeof flags.approval === 'string' && flags.approval.toLowerCase() === 'always_confirm'
          ? ('always_confirm' as const)
          : ('policy' as const);
      const resourceKeys =
        typeof flags.resource === 'string' && flags.resource.trim()
          ? flags.resource.split(',').map((s) => s.trim()).filter(Boolean)
          : undefined;
      const res = defaultActionDeck.registerAction(principal, {
        slug,
        handlerId,
        display: {
          label: typeof flags.label === 'string' ? flags.label : slug,
          ...(typeof flags.description === 'string' ? { description: flags.description } : {}),
        },
        input: parsedInput,
        approvalMode,
        ...(resourceKeys ? { resourceKeys } : {}),
        enableImmediately: Boolean(flags.enable),
      });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const a = res.data;
      return {
        output: `${cliLabel('✅ Registered action', '✅ 액션 등록')} '${a.slug}' (${a.id}, rev ${a.revision}, state=${a.state}) → ${a.handlerId}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
  {
    name: "add",
    aliases: ['shortcut', 'macro'],
    maxPositionals: 2,
    usage: "<app|url> <target|url> [--label <text>] [--slug <id>] [--approval policy|always_confirm] [--draft]",
    description: "Quickly register an app or website macro without writing JSON",
    descriptionKo: "JSON 없이 앱 실행 또는 웹사이트 바로가기를 간편하게 등록",
    booleanFlags: ['draft'],
    valueFlags: ['label', 'slug', 'approval'],
    async execute({ principal, positional, flags, sub }) {
      const kindRaw = String(positional[0] || '').trim().toLowerCase();
      const targetRaw = String(positional[1] || '').trim();
      if ((kindRaw !== 'app' && kindRaw !== 'url') || !targetRaw) {
        return result(
          `${deckUsage(sub)}\n` +
          cliLabel(
            'Examples:\n  • brain deck add app chrome\n  • brain deck add url https://chatgpt.com --label "ChatGPT"',
            '예시:\n  • brain deck add app chrome\n  • brain deck add url https://chatgpt.com --label "ChatGPT"'
          )
        );
      }
      const kind = kindRaw as 'app' | 'url';
      const normalizedTarget =
        kind === 'url' && !targetRaw.includes('://') && BARE_DOMAIN_RE.test(targetRaw)
          ? `https://${targetRaw}`
          : targetRaw;

      if (flags.approval !== undefined && flags.approval !== 'policy' && flags.approval !== 'always_confirm') {
        return result(cliLabel("❌ [INVALID_INPUT] --approval must be policy or always_confirm.", "❌ [INVALID_INPUT] --approval은 policy 또는 always_confirm이어야 합니다."));
      }
      const approvalMode = flags.approval === 'always_confirm' ? ('always_confirm' as const) : ('policy' as const);

      const existing = defaultActionDeck.listActions(principal, { includeRevoked: true });
      const existingSlugs = new Set<string>(existing.ok ? existing.data.map((a) => a.slug) : []);
      const slug = typeof flags.slug === 'string' && flags.slug.trim()
        ? flags.slug.trim()
        : buildAutoDeckSlug(kind, normalizedTarget, existingSlugs);
      const label = typeof flags.label === 'string' && flags.label.trim()
        ? flags.label.trim()
        : defaultDeckShortcutLabel(kind, normalizedTarget);

      const handlerId = kind === 'app' ? 'builtin.control.launch-app' : 'builtin.control.open-url';
      const input = kind === 'app' ? { target: normalizedTarget } : { url: normalizedTarget };
      const res = defaultActionDeck.registerAction(principal, {
        slug,
        handlerId,
        display: { label },
        input,
        approvalMode,
        enableImmediately: !Boolean(flags.draft),
      });
      if (!res.ok) {
        return result(`❌ [${res.errorCode}] ${res.message}`);
      }
      const a = res.data;
      return result(
        `${cliLabel('✅ Added shortcut', '✅ 바로가기 등록')} '${a.display.label}' (${a.slug}, rev ${a.revision}, state=${a.state})\n` +
        `• ${cliLabel('Run', '실행')}: brain deck run ${a.slug}\n` +
        `• ${cliLabel('Edit / Remove', '수정 / 해제')}: brain deck update ${a.slug} --label "..." · brain deck unregister ${a.slug}`
      );
    },
  },
  {
    name: "update",
    aliases: ['edit'],
    maxPositionals: 1,
    usage: "<id|slug> [--rev N] [--label <text>] [--description <text>] [--handler <handlerId>] [--input <JSON>] [--approval policy|always_confirm] [--resource <key>] [--enable]",
    description: "Update an existing action's label, handler, input, or approval policy",
    descriptionKo: "기존 액션의 이름, 핸들러, 입력 또는 승인 정책 수정",
    booleanFlags: ["enable"],
    valueFlags: ["rev", "label", "description", "handler", "input", "approval", "resource"],
    async execute({ principal, positional, flags, sub }) {
      const target = positional[0];
      if (!target) return result(deckUsage(sub));

      const existing = defaultActionDeck.getAction(principal, target);
      if (!existing.ok) {
        return result(`❌ [${existing.errorCode}] ${existing.message}`);
      }

      if (flags.rev !== undefined && (typeof flags.rev !== 'string' || !/^\d+$/.test(flags.rev) || !Number.isSafeInteger(Number(flags.rev)) || Number(flags.rev) < 1)) {
        return result(cliLabel("❌ [INVALID_INPUT] --rev must be a positive safe integer.", "❌ [INVALID_INPUT] --rev는 양의 안전한 정수여야 합니다."));
      }
      const expectedRevision = typeof flags.rev === 'string' ? Number(flags.rev) : existing.data.revision;

      let hasEdit = false;
      const patch: Record<string, any> = {};

      if (typeof flags.label === 'string' || typeof flags.description === 'string') {
        patch.display = {
          ...existing.data.display,
          ...(typeof flags.label === 'string' ? { label: flags.label } : {}),
          ...(typeof flags.description === 'string' ? { description: flags.description } : {}),
        };
        hasEdit = true;
      }
      if (typeof flags.handler === 'string') {
        patch.handlerId = flags.handler;
        hasEdit = true;
      }
      if (typeof flags.input === 'string') {
        try {
          const parsed = JSON.parse(flags.input);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return result(cliLabel("❌ [INVALID_INPUT] --input must be a JSON object.", "❌ [INVALID_INPUT] --input은 JSON 객체여야 합니다."));
          }
          patch.input = parsed;
          hasEdit = true;
        } catch {
          return result(cliLabel("❌ [INVALID_INPUT] --input must be valid JSON.", "❌ [INVALID_INPUT] --input은 올바른 JSON이어야 합니다."));
        }
      }
      if (flags.approval !== undefined) {
        if (flags.approval !== 'policy' && flags.approval !== 'always_confirm') {
          return result(cliLabel("❌ [INVALID_INPUT] --approval must be policy or always_confirm.", "❌ [INVALID_INPUT] --approval은 policy 또는 always_confirm이어야 합니다."));
        }
        patch.approvalMode = flags.approval;
        hasEdit = true;
      }
      if (typeof flags.resource === 'string') {
        patch.resourceKeys = flags.resource.split(',').map((s) => s.trim()).filter(Boolean);
        hasEdit = true;
      }

      if (!hasEdit) {
        return result(deckUsage(sub));
      }

      const res = defaultActionDeck.updateAction(principal, target, expectedRevision, patch);
      if (!res.ok) {
        return result(`❌ [${res.errorCode}] ${res.message}`);
      }
      let finalAction = res.data;
      if (flags.enable && finalAction.state === 'draft') {
        const enabledRes = defaultActionDeck.setActionState(principal, target, 'enabled');
        if (!enabledRes.ok) {
          return result(`❌ [${enabledRes.errorCode}] ${enabledRes.message}`);
        }
        finalAction = enabledRes.data;
      }
      const reenableHint = finalAction.state === 'draft'
        ? cliLabel(` · run \`brain deck enable ${finalAction.slug}\` to re-enable`, ` · 다시 활성화: brain deck enable ${finalAction.slug}`)
        : '';
      return result(`${cliLabel('✅ Updated action', '✅ 액션 수정')} '${finalAction.slug}' (rev ${finalAction.revision}, state=${finalAction.state}) → ${finalAction.handlerId}${reenableHint}`);
    },
  },
  { name: 'assist', usage: '<prompt> [--target <id|slug>] [--kind direct|model|agent]', description: 'Preview a draft proposal (may use configured model; no registration)', descriptionKo: "실행하지 않고 제안 미리보기 (설정된 모델 사용 가능)", valueFlags: ['target', 'kind'],
    async execute({ principal, positional, flags, sub }) {
      const prompt = positional.join(' ').trim();
      if (!prompt) return result(deckUsage(sub));
      const kind = flags.kind;
      if (kind !== undefined && kind !== 'direct' && kind !== 'model' && kind !== 'agent') return result(cliLabel("❌ [INVALID_INPUT] Invalid execution kind.", "❌ [INVALID_INPUT] 실행 종류가 잘못되었습니다."));
      const preview = await defaultActionDeck.assistActionDraft(principal, {
        prompt, ...(typeof flags.target === 'string' ? { targetActionId: flags.target } : {}),
        ...(kind ? { preferredExecutionKind: kind } : {}),
      });
      return result(preview.ok ? JSON.stringify(preview.data, null, 2) : `❌ [${preview.errorCode}] ${preview.message}`);
    },
  },
  { name: "enable", maxPositionals: 1, usage: "<id|slug>", description: "Enable a draft/disabled action", descriptionKo: "초안/비활성 액션 활성화", booleanFlags: [], valueFlags: [],
    execute: ctx => changeActionState(ctx, 'enabled'),
  },
  { name: "disable", maxPositionals: 1, usage: "<id|slug>", description: "Temporarily disable an action", descriptionKo: "액션 일시 비활성화", booleanFlags: [], valueFlags: [],
    execute: ctx => changeActionState(ctx, 'disabled'),
  },
  { name: "unregister", maxPositionals: 1, aliases: ['revoke'], usage: "<id|slug>", description: "Permanently revoke an action", descriptionKo: "액션 영구 폐기", booleanFlags: [], valueFlags: [],
    execute: ctx => changeActionState(ctx, 'revoked'),
  },
  { name: "run", maxPositionals: 1, usage: "<id|slug> [--rev N] [--key <idempotencyKey>] [--input <JSON>]", description: "Invoke a registered action", descriptionKo: "등록된 액션 실행", booleanFlags: [], valueFlags: ["rev", "key", "input"],
    async execute({ principal, positional, flags, sub }) {
      const target = positional[0];
      if (!target) {
        return { output: deckUsage(sub), stats: { apiCalls: 0, tokens: 0 } };
      }
      let parsedInput: Record<string, unknown> | undefined;
      if (typeof flags.input === 'string') {
        try {
          parsedInput = JSON.parse(flags.input);
        } catch {
          return { output: cliLabel("❌ [INVALID_INPUT] --input must be valid JSON.", "❌ [INVALID_INPUT] --input은 올바른 JSON이어야 합니다."), stats: { apiCalls: 0, tokens: 0 } };
        }
      }
      if (flags.rev !== undefined && (typeof flags.rev !== 'string' || !/^\d+$/.test(flags.rev) || !Number.isSafeInteger(Number(flags.rev)) || Number(flags.rev) < 1)) {
        return result(cliLabel("❌ [INVALID_INPUT] --rev must be a positive safe integer.", "❌ [INVALID_INPUT] --rev는 양의 안전한 정수여야 합니다."));
      }
      const rev = typeof flags.rev === 'string' && /^\d+$/.test(flags.rev) ? Number(flags.rev) : undefined;
      const key = typeof flags.key === 'string' ? flags.key : undefined;

      const res = await defaultActionDeck.invoke(principal, {
        actionId: target,
        revision: rev,
        clientIdempotencyKey: key,
        input: parsedInput,
      });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const inv = res.data;
      const icon = inv.status === 'succeeded' ? '✅' : inv.status === 'awaiting_approval' ? '⏳' : '❌';
      const dedupeTag = inv.deduped ? cliLabel(' (deduped)', ' (중복 실행 방지)') : '';
      return {
        output: `${icon} [${inv.actionSlug}@r${inv.actionRevision}] ${inv.status}${dedupeTag} (${inv.invocationId}${inv.durationMs != null ? `, ${inv.durationMs}ms` : ''})\n${inv.summary || ''}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
  { name: "approve", maxPositionals: 1, usage: "<invocationId>", description: "Approve and execute a pending invocation", descriptionKo: "대기 중인 실행 승인 및 처리", booleanFlags: [], valueFlags: [],
    async execute({ principal, positional, flags, sub }) {
      const invocationId = positional[0];
      if (!invocationId) {
        return { output: deckUsage(sub), stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = await defaultActionDeck.approveInvocation(principal, invocationId);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const inv = res.data;
      return {
        output: `${cliLabel('✅ Approved & settled', '✅ 승인 및 처리')} [${inv.actionSlug}@r${inv.actionRevision}] → ${inv.status} (${inv.invocationId})\n${inv.summary || ''}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
  { name: "reject", maxPositionals: 1, usage: "<invocationId> [--reason <text>]", description: "Reject a pending invocation", descriptionKo: "대기 중인 실행 거절", booleanFlags: [], valueFlags: ["reason"],
    async execute({ principal, positional, flags, sub }) {
      const invocationId = positional[0];
      if (!invocationId) {
        return { output: deckUsage(sub), stats: { apiCalls: 0, tokens: 0 } };
      }
      const reason = typeof flags.reason === 'string' ? flags.reason : undefined;
      const res = defaultActionDeck.rejectInvocation(principal, invocationId, reason);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `${cliLabel('🚫 Rejected invocation', '🚫 실행 거절')} ${res.data.invocationId} (${res.data.actionSlug}): ${res.data.summary || ''}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
  { name: "cancel", maxPositionals: 1, usage: "<invocationId> [--reason <text>]", description: "Cancel a pending or running invocation", descriptionKo: "대기 중 또는 실행 중 작업 취소", booleanFlags: [], valueFlags: ["reason"],
    async execute({ principal, positional, flags, sub }) {
      const invocationId = positional[0];
      if (!invocationId) {
        return { output: deckUsage(sub), stats: { apiCalls: 0, tokens: 0 } };
      }
      const reason = typeof flags.reason === 'string' ? flags.reason : undefined;
      const res = defaultActionDeck.cancelInvocation(principal, invocationId, reason);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `🛑 ${cliLabel('Invocation', '실행')} ${res.data.invocationId} → ${res.data.status}: ${res.data.summary || ''}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
  { name: "reconcile", maxPositionals: 2, usage: "<invocationId> <succeeded|failed|cancelled> [--note <text>]", description: "Reconcile an uncertain invocation", descriptionKo: "결과 미확정 실행 조정", booleanFlags: [], valueFlags: ["note"],
    async execute({ principal, positional, flags, sub }) {
      const [invocationId, rawStatus] = positional;
      if (!invocationId || (rawStatus !== 'succeeded' && rawStatus !== 'failed' && rawStatus !== 'cancelled')) {
        return {
          output: deckUsage(sub),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const note = typeof flags.note === 'string' ? flags.note : undefined;
      const res = defaultActionDeck.reconcileInvocation(principal, invocationId, rawStatus, note);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `${cliLabel('✅ Reconciled uncertain invocation', '✅ 미확정 실행 조정')} ${res.data.invocationId} → ${res.data.status}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
  { name: "bind", maxPositionals: 2, usage: "<transport> <actorId> [--role viewer|operator|admin] [--channel <id>] [--thread <id>] [--action <id>]", description: "Bind a remote actor", descriptionKo: "원격 사용자 바인딩 등록", booleanFlags: [], valueFlags: ["role", "channel", "thread", "action"],
    async execute({ principal, positional, flags, sub }) {
      const [rawTransport, actorId] = positional;
      const validTransports = new Set<DeckTransport>(['telegram', 'slack', 'discord', 'cockpit', 'yongyeon']);
      if (!rawTransport || !actorId || !validTransports.has(rawTransport as DeckTransport)) {
        return {
          output: deckUsage(sub),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rawRole = typeof flags.role === 'string' ? flags.role.toLowerCase() : 'operator';
      if (!['viewer','operator','admin'].includes(rawRole)) return result(cliLabel("❌ [INVALID_INPUT] Invalid actor role.", "❌ [INVALID_INPUT] 사용자 역할이 잘못되었습니다."));
      const allowedRole: DeckRole =
        rawRole === 'viewer' || rawRole === 'operator' || rawRole === 'admin' ? rawRole : 'operator';
      const res = defaultActionDeck.bindActor(principal, {
        actorId,
        transport: rawTransport as DeckTransport,
        allowedRole,
        ...(typeof flags.channel === 'string' ? { channelId: flags.channel } : {}),
        ...(typeof flags.thread === 'string' ? { threadId: flags.thread } : {}),
        ...(typeof flags.action === 'string' ? { actionId: flags.action } : {}),
      });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const b = res.data;
      return {
        output: `${cliLabel('✅ Bound', '✅ 바인딩 등록')} ${b.transport}:${b.actorId} (id=${b.id}, role=${b.allowedRole}${b.channelId ? `, channel=${b.channelId}` : ''}${b.threadId ? `, thread=${b.threadId}` : ''})`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
  { name: "bindings", maxPositionals: 0, usage: "[--all]", description: "List actor bindings", descriptionKo: "원격 바인딩 목록", booleanFlags: ["all"], valueFlags: [],
    async execute({ principal, positional, flags, sub }) {
      const res = defaultActionDeck.listBindings(principal, { includeDisabled: Boolean(flags.all) });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (res.data.length === 0) {
        return { output: cliLabel("No Action Deck remote bindings registered.", "등록된 원격 액션덱 바인딩이 없습니다."), stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = [cliLabel("=== 🔐 Action Deck Bindings ===", "=== 🔐 액션덱 바인딩 ===")];
      for (const b of res.data) {
        lines.push(
          `• ${b.enabled ? '✅' : '🚫'} ${b.id} | ${b.transport}:${b.actorId} | role=${b.allowedRole}${b.channelId ? ` | ch=${b.channelId}` : ''}${b.threadId ? ` | thread=${b.threadId}` : ''}`
        );
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    },
  },
  { name: "unbind", maxPositionals: 1, usage: "<bindingId>", description: "Revoke an actor binding and its tickets", descriptionKo: "바인딩 및 티켓 폐기", booleanFlags: [], valueFlags: [],
    async execute({ principal, positional, flags, sub }) {
      const bindingId = positional[0];
      if (!bindingId) {
        return { output: deckUsage(sub), stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = defaultActionDeck.revokeBinding(principal, bindingId);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: res.data.revoked ? `${cliLabel('✅ Revoked binding', '✅ 바인딩 폐기')} '${bindingId}' · ${cliLabel('tickets invalidated', '티켓 무효화')}` : `ℹ️ ${cliLabel('Binding', '바인딩')} '${bindingId}' ${cliLabel('was not active or not found.', '활성 상태가 아니거나 찾을 수 없습니다.')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
  { name: "history", maxPositionals: 1, usage: "[limit]", description: "Show recent invocation history", descriptionKo: "최근 실행 원장 조회", remote: true, booleanFlags: [], valueFlags: [],
    async execute({ principal, positional, flags, sub }) {
      const limit = positional[0] && /^\d+$/.test(positional[0]) ? Number(positional[0]) : 15;
      const res = defaultActionDeck.listInvocations(principal, { limit });
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (res.data.length === 0) {
        return { output: cliLabel("No Action Deck invocations recorded yet.", "아직 기록된 액션덱 실행이 없습니다."), stats: { apiCalls: 0, tokens: 0 } };
      }
      const lines = [cliLabel("=== 📜 Action Deck Invocation History ===", "=== 📜 액션덱 실행 기록 ===")];
      for (const inv of res.data) {
        lines.push(
          `• ${inv.invocationId} | ${inv.actionSlug}@r${inv.actionRevision} | ${inv.status}${inv.errorCode ? ` (${inv.errorCode})` : ''} | ${inv.durationMs ?? '-'}ms | ${inv.createdAt}`
        );
      }
      return { output: lines.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    },
  },
  { name: "status", maxPositionals: 1, usage: "<invocationId>", description: "Inspect an invocation", descriptionKo: "특정 실행 상태 조회", remote: true, booleanFlags: [], valueFlags: [],
    async execute({ principal, positional, flags, sub }) {
      const invocationId = positional[0];
      if (!invocationId) {
        return { output: deckUsage(sub), stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = defaultActionDeck.getInvocation(principal, invocationId);
      if (!res.ok) {
        return { output: `❌ [${res.errorCode}] ${res.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const inv = res.data;
      return {
        output: [
          `=== 📋 ${cliLabel('Invocation', '실행')} ${inv.invocationId} ===`,
          `• ${cliLabel('Action', '액션')}   : ${inv.actionSlug} (${inv.actionId} @ rev ${inv.actionRevision})`,
          `• ${cliLabel('Status', '상태')}   : ${inv.status}${inv.errorCode ? ` [${inv.errorCode}]` : ''}`,
          `• ${cliLabel('Actor', '사용자')}    : ${inv.actorId} (${inv.transport})`,
          `• ${cliLabel('Duration', '소요 시간')} : ${inv.durationMs ?? '-'}ms`,
          `• ${cliLabel('Summary', '요약')}  : ${inv.summary || '-'}`,
        ].join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    },
  },
 ];
const byName = new Map<string, DeckCommandDefinition>();
for (const definition of definitions) {
  for (const name of [definition.name, ...(definition.aliases || [])]) {
    if (byName.has(name)) throw new Error(`Duplicate deck subcommand: ${name}`);
    byName.set(name, definition);
  }
}

export function resolveDeckSubcommand(name: string, surface: 'local' | 'remote') {
  const definition = byName.get(name.toLowerCase());
  if (!definition) return undefined;
  return { name: definition.name, allowed: surface === 'local' ? Boolean(definition.execute) : definition.remote === true };
}

function deckUsage(name: string): string {
  const definition = byName.get(name);
  return `${cliLabel('Usage', '사용법')}: /deck ${name}${definition?.usage ? ' ' + definition.usage : ''}`;
}

export function renderDeckHelp(surface: 'local' | 'remote' = 'local'): string {
  return [
    cliLabel('=== 🎛️ Brain Action Deck (Direct Execution / explicit model actions) ===', '=== 🎛️ Brain 액션덱 (직접 실행 / 명시적 모델 액션) ==='),
    ...definitions.filter(d => surface === 'local' ? Boolean(d.execute) : d.remote === true).map(d => {
      const usage = surface === 'remote' ? d.remoteUsage ?? d.usage : d.usage;
      const description = surface === 'remote' ? cliLabel(d.remoteDescription ?? d.description, d.remoteDescriptionKo ?? d.descriptionKo) : cliLabel(d.description, d.descriptionKo);
      return `• /deck ${d.name}${usage ? ' ' + usage : ''}${d.aliases?.length ? ' (' + d.aliases.join(', ') + ')' : ''} — ${description}`;
    }),
    ...(surface === 'remote' ? [cliLabel('Action registration & actor bindings are managed locally via brain deck. Run brain deck setup to get started.', '액션 등록과 사용자 바인딩은 로컬 brain deck에서 관리합니다. 초기 설정은 brain deck setup을 실행하세요.')] : []),
  ].join('\n');
}

export const deckHandler: SlashCommandHandler = {
  name: 'deck',
  description: 'Manage and run typed registered Action Deck actions; direct actions require no LLM.',
  descriptionKo: '등록된 액션을 관리하고 직접 실행 (명시적인 모델 액션은 별도)',
  menu: { description: 'Open Action Deck buttons', args: { description: 'Panel, list, history or status' } },
  category: 'system',
  usage: '[subcommand]',
  renderHelp: () => renderDeckHelp('local'),
  parseArguments: raw => ({ args: tokenizeStructuredArguments(raw), flags: {} }),
  serializeArguments: serializeStructuredArguments,
  async execute(args, ctx) {
    const principal = resolveDeckPrincipalFromSession(ctx);
    const rawSub = (args[0] || 'list').toLowerCase();
    const definition = byName.get(rawSub);
    if (!definition?.execute) return result(`${cliLabel('Unknown /deck subcommand', '알 수 없는 /deck 하위 명령')} '${rawSub}'.\n\n${renderDeckHelp('local')}`);
    if (principal.transport !== 'cli' && definition.name === 'help') return result(renderDeckHelp('remote'));
    if (principal.transport !== 'cli' && !definition.remote) return result(cliLabel("❌ [PERMISSION_DENIED] Action Deck lifecycle is local only.", "❌ [PERMISSION_DENIED] 액션덱 관리 작업은 로컬에서만 허용됩니다."));
    let parsed: ReturnType<typeof parseFlagArgs>;
    try { parsed = parseFlagArgs(args.slice(1), definition); }
    catch (error) { return result(`❌ [INVALID_INPUT] ${error instanceof Error ? error.message : String(error)}\n${deckUsage(definition.name)}`); }
    return definition.execute({ principal, ...parsed, sub: definition.name });
  },
};

export default deckHandler;
