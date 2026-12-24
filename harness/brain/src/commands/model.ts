import { cliLabel, cliMessage } from './locale-messages.js';
// src/commands/model.ts
// Model & API Key Slash Commands: /key, /model, /preset

import config from '../infra/config/index.js';
import modelManager, {
  formatVendorSyncReport,
  formatRoutingOverview,
  formatAutoAssignResult,
  SPECIALIZED_TASK_CRITERIA,
} from '../models/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

function parseSettingValue(raw: string): any {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === 'unset') return undefined;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function parseAddArgs(restArgs: string[], flags: Record<string, any> = {}) {
  const positionals: string[] = [];
  const capabilities: Record<string, any> = {};
  const pricing: Record<string, any> = {};
  const spec: Record<string, any> = {};

  if (flags['no-sys'] || flags.noSys) capabilities.supportsSystemInstruction = false;
  if (flags.sys) capabilities.supportsSystemInstruction = true;
  if (flags.local) spec.isLocal = true;
  if (flags.compact) capabilities.capacityClass = 'compact';
  if (flags.tier !== undefined && Number.isFinite(Number(flags.tier))) spec.tier = Number(flags.tier);
  if (flags.tpm !== undefined && Number.isFinite(Number(flags.tpm))) capabilities.tpmLimit = Number(flags.tpm);
  if (flags.timeout !== undefined && Number.isFinite(Number(flags.timeout))) capabilities.timeoutMs = Number(flags.timeout);
  if (flags.retries !== undefined && Number.isFinite(Number(flags.retries))) capabilities.maxRetries = Number(flags.retries);
  if (typeof flags.class === 'string' && flags.class.trim()) capabilities.capacityClass = flags.class.trim();
  if (flags['input-cost'] !== undefined && Number.isFinite(Number(flags['input-cost']))) pricing.inputPer1M = Number(flags['input-cost']);
  if (flags['output-cost'] !== undefined && Number.isFinite(Number(flags['output-cost']))) pricing.outputPer1M = Number(flags['output-cost']);

  for (let i = 0; i < restArgs.length; i++) {
    const token = restArgs[i];
    if (token === '--no-sys') {
      capabilities.supportsSystemInstruction = false;
    } else if (token === '--sys') {
      capabilities.supportsSystemInstruction = true;
    } else if (token === '--local') {
      spec.isLocal = true;
    } else if (token === '--compact') {
      capabilities.capacityClass = 'compact';
    } else if (token.startsWith('--') && i + 1 < restArgs.length) {
      const next = restArgs[++i];
      if (token === '--tier') spec.tier = Number(next);
      else if (token === '--tpm') capabilities.tpmLimit = Number(next);
      else if (token === '--timeout') capabilities.timeoutMs = Number(next);
      else if (token === '--retries') capabilities.maxRetries = Number(next);
      else if (token === '--class') capabilities.capacityClass = next;
      else if (token === '--input-cost') pricing.inputPer1M = Number(next);
      else if (token === '--output-cost') pricing.outputPer1M = Number(next);
    } else {
      positionals.push(token);
    }
  }

  return { positionals, spec, capabilities, pricing };
}

export const keyHandler: SlashCommandHandler = {
  name: 'key',
  description: 'View API key status and register keys (/key [provider|no] [apiKey])',
  category: 'model',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const provider = args[0];
    const keyVal = args[1];

    const providers = [
      { no: 1, id: 'gemini', name: 'Google Gemini', env: 'GEMINI_API_KEY' },
      { no: 2, id: 'openai', name: 'OpenAI', env: 'OPENAI_API_KEY' },
      { no: 3, id: 'openrouter', name: 'OpenRouter', env: 'OPENROUTER_API_KEY' },
      { no: 4, id: 'anthropic', name: 'Anthropic', env: 'ANTHROPIC_API_KEY' },
      { no: 5, id: 'nvidia', name: 'NVIDIA NIM', env: 'NVIDIA_API_KEY' },
      { no: 6, id: 'telegram', name: 'Telegram Bot', env: 'TELEGRAM_BOT_TOKEN' },
      { no: 7, id: 'slack', name: 'Slack Bot', env: 'SLACK_BOT_TOKEN' },
      { no: 8, id: 'discord', name: 'Discord Bot', env: 'DISCORD_BOT_TOKEN' },
    ];

    if (!provider) {
      const rows = providers.map((p) => {
        const val = process.env[p.env];
        const status = val ? cliMessage("✅ 등록됨 ({0}...{1})")`✅ Configured (${val.slice(0, 4)}...${val.slice(-3)})` : cliLabel('❌ Not set', "❌ 미등록");
        return `[${p.no}] ${p.name.padEnd(14)} (${p.env.padEnd(20)}): ${status}`;
      }).join('\n');

      return {
        output: cliMessage("=== 🔑 API 키 상태 및 설정 ===\n{0}\n\n")`=== 🔑 API Key Status & Setup ===\n${rows}\n\n` +
          cliMessage("👉 등록: /key <number|provider> <API_KEY>\n")`👉 Registration: /key <number|provider> <API_KEY>\n` +
          cliMessage("예시: /key 1 AIzaSy... (Gemini 등록)\n")`Example: /key 1 AIzaSy... (Register Gemini)\n` +
          cliMessage("예시: /key 3 sk-or-... (OpenRouter 등록)")`Example: /key 3 sk-or-... (Register OpenRouter)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (!keyVal) {
      return {
        output: cliMessage("사용법: /key <number|provider> <API_KEY>\n예시: /key 1 AIzaSy...\n상태 조회: /key")`Usage: /key <number|provider> <API_KEY>\nExample: /key 1 AIzaSy...\nStatus: /key`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    try {
      const res = config.setApiKey(provider, keyVal);
      return {
        output: cliMessage("✅ [API 키 저장됨] Key for provider '{0}' saved to .env ({1})!")`✅ [API Key Saved] Key for provider '${res.provider}' saved to .env (${res.envKey})!`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return { output: cliMessage("❌ API 키 등록 실패: {0}")`❌ Failed to set API key: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
    }
  },
};

export const modelHandler: SlashCommandHandler = {
  name: 'model',
  aliases: ['preset'],
  description: 'Manage AI models, 3-stage pipelines, vendor endpoints, and live vendor catalog sync (/model help)',
  category: 'model',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = (ctx.rawInput.trim().split(/\s+/)[0] || '').toLowerCase();
    const session = ctx.session;
    const runner = ctx.runner;

    if (rawCmd === '/preset') {
      return runner.handleSlashCommand(session, `/setup 1 ${args.join(' ')}`);
    }

    const sub = (args[0] || '').toLowerCase();
    const allModelIds = Array.from(modelManager.models.keys());
    const active = modelManager.activeModelId;
    const defaultId = modelManager.defaultModelId;

    if (sub === 'help' || sub === '?' || Boolean(ctx.flags?.help || ctx.flags?.h)) {
      return {
        output: cliMessage("=== 🤖 /model 명령 및 공급자 동기화 안내 ===\n\n")`=== 🤖 /model Command & Vendor Sync Guide ===\n\n` +
          cliMessage("1) 목록 및 전환:\n")`1) List & Switch:\n` +
          cliMessage("• /model [list]                        - 등록 모델 및 출처·공급자 상태 확인\n")`• /model [list]                        - List registered models with origin & vendor status\n` +
          cliMessage("• /model <no|id> | /model use <id>     - 활성 모델 즉시 전환\n")`• /model <no|id> | /model use <id>     - Switch active model immediately\n` +
          cliMessage("• /model default <id>                  - 영구 기본 모델 지정\n")`• /model default <id>                  - Set permanent default model\n` +
          cliMessage("• /model info [id]                     - 모델 사양, vendorStatus 및 userOverrides 확인\n\n")`• /model info [id]                     - Inspect model specs, vendorStatus & userOverrides\n\n` +
          cliMessage("2) 동적 라우팅 및 자동 배정 (고정 프리셋 없음):\n")`2) Dynamic Routing & Auto-Assignment (Zero Hardcoded Presets):\n` +
          cliMessage("• /model routing                       - 활성 전략, 3단계 파이프라인, 특화 슬롯 및 트리거 확인\n")`• /model routing                       - Inspect active strategy, 3-stage pipeline, specialized slots & triggers\n` +
          cliMessage("• /model routing auto <on|off>         - 특화 작업 자동 라우팅 전환\n")`• /model routing auto <on|off>         - Toggle heuristic auto-routing for specialized tasks\n` +
          cliMessage("• /model auto [balanced|economy|flagship|local] [--dry-run] - 현재 사용 가능한 모델에서 역할 자동 배정\n\n")`• /model auto [balanced|economy|flagship|local] [--dry-run] - Auto-assign roles from live available models\n\n` +
          cliMessage("3) 런타임 상태 및 공급자 카탈로그 동기화 (사용자 모델·설정 유지):\n")`3) Runtime Health & Live Vendor Catalog Sync (Preserves Custom Models & Overrides):\n` +
          cliMessage("• /model health [reset [id]]           - 모델 런타임 상태 및 회로 차단기 확인·초기화\n")`• /model health [reset [id]]           - Inspect or reset runtime model health & circuit breaker state\n` +
          cliMessage("• /model sync [vendor] [flags]         - 공급자 API에서 실제 사양과 사용 가능 상태 가져오기\n")`• /model sync [vendor] [flags]         - Fetch live specs & availability from vendor APIs\n` +
          cliMessage("    --dry-run                          - 저장 없이 변경 사항 미리 보기\n")`    --dry-run                          - Preview changes without saving\n` +
          cliMessage("    --probe                            - 새 모델 또는 미검증 모델을 활성화하기 전에 검사\n")`    --probe                            - Probe newly discovered/unverified models before promoting\n` +
          cliMessage("    --no-probe                         - 자동 검사 생략\n")`    --no-probe                         - Skip automatic probe checks\n` +
          cliMessage("    --probe-limit <N>                  - 자동 검사할 최대 모델 수 (기본값: 3)\n")`    --probe-limit <N>                  - Max models to auto-probe (default: 3)\n` +
          cliMessage("    --no-add-new                       - 기존 모델만 갱신 (신규 추가 생략)\n")`    --no-add-new                       - Update existing models only (skip adding new ones)\n` +
          cliMessage("    --prune                            - 사용자 모델이 아니고 참조되지 않는 폐기 모델 제거\n")`    --prune                            - Remove deprecated non-custom/unreferenced models\n` +
          cliMessage("    --limit <N>                        - 공급자별 최대 신규 모델 수 (기본값: 25, 0 = 무제한)\n")`    --limit <N>                        - Max new models per vendor (default: 25, 0 = unlimited)\n` +
          cliMessage("    --filter <text>                    - 문자열로 신규 공급자 모델 필터링\n")`    --filter <text>                    - Filter new vendor models by substring\n` +
          cliMessage("    --all                              - API 키가 등록되지 않은 엔드포인트도 검사\n\n")`    --all                              - Also probe endpoints without configured API keys\n\n` +
          cliMessage("4) 공급자 엔드포인트:\n")`4) Vendor Endpoints:\n` +
          cliMessage("• /model endpoint list                 - 등록된 엔드포인트 및 키·동기화 상태 조회\n")`• /model endpoint list                 - Show configured endpoints & key/sync status\n` +
          `• /model endpoint add <name> <type> [baseURL] [--api-key-config <k>] [--discovery-url <u>] [--limit N] [--filter q] [--local] [--no-sync]\n` +
          `• /model endpoint remove <name> [--force]\n\n` +
          cliMessage("5) 사용자 지정 모델 및 수동 파이프라인 설정:\n")`5) Custom Models & Manual Pipeline Overrides:\n` +
          `• /model add <id> <ep> <modelName> [ctx] [fb] [--tier N --tpm N --no-sys --local]\n` +
          cliMessage("• /model set <id> <key> <value>        - 사양 및 기능 재정의 (동기화 시 유지)\n")`• /model set <id> <key> <value>        - Override specs/capabilities (protected from sync)\n` +
          cliMessage("    주요 키: capabilities.tpmLimit, capabilities.supportsSystemInstruction, capabilities.timeoutMs, capabilities.capacityClass, pricing.inputPer1M, tier, temperature, contextWindow\n")`    Common keys: capabilities.tpmLimit, capabilities.supportsSystemInstruction, capabilities.timeoutMs, capabilities.capacityClass, pricing.inputPer1M, tier, temperature, contextWindow\n` +
          cliMessage("• /model remove <id>                   - 등록된 모델 제거\n")`• /model remove <id>                   - Delete registered model\n` +
          cliMessage("• /model pipeline [<n>]                - 3단계 계획→실행→검증 파이프라인만 변경\n")`• /model pipeline [<n>]                - 3-stage Plan→Work→Verify pipeline only\n` +
          `• /model role <plan|work|verify> <id> | /model specialize <task> <id>\n` +
          cliMessage("• /model preset [<n>]                  - /setup 1과 동일한 프리셋 메뉴\n\n")`• /model preset [<n>]                  - Same quick preset menu as /setup 1\n\n` +
          cliMessage("💡 차이점: /model auto는 현재 모델로 기본·단계·특화 역할을 배정합니다. /model pipeline은 3단계 파이프라인만 변경하며 /model preset과 /setup 1은 같은 메뉴를 엽니다.\n")`💡 Distinction: /model auto assigns default+stages+specialized from live models; /model pipeline updates only the 3-stage pipeline; /model preset & /setup 1 open the same preset menu.\n` +
          cliMessage("💡 팁: 동일한 CLI 사용법 → brain model routing | brain model auto balanced | brain model sync --dry-run")`💡 Tip: Equivalent CLI usage -> brain model routing | brain model auto balanced | brain model sync --dry-run`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'preset') {
      return runner.handleSlashCommand(session, `/setup 1 ${args.slice(1).join(' ')}`);
    }

    if (!sub || sub === 'list') {
      const listText = allModelIds.map((m, idx) => {
        const isAct = m === active ? ' ⭐ [Active]' : '';
        const isDef = m === defaultId ? ' [Default]' : '';
        const meta = (modelManager.modelSettings as any)[m];
        const ep = meta?.endpoint ? `[${meta.endpoint}]` : '[custom]';
        const statusTag = meta?.vendorStatus === 'deprecated' ? ' ⚠️ [Deprecated]' : '';
        const rt = modelManager.getModelRuntimeStatus(m);
        const cbState = modelManager.circuitBreaker.getState(m);
        const rtTag =
          rt === 'unverified'
            ? ' [unverified]'
            : rt === 'account_unavailable'
            ? ' 🚫 [unavail]'
            : rt === 'non_chat'
            ? ' 🚫 [non-chat]'
            : rt === 'incompatible'
            ? ' ⚠️ [incompat]'
            : '';
        const cbTag = cbState !== 'CLOSED' ? ` [${cbState}]` : '';
        const originTag =
          meta?.origin === 'custom'
            ? ' [custom]'
            : meta?.origin === 'vendor-sync'
            ? ' [synced]'
            : '';
        return `[${idx + 1}] ${m.padEnd(28)} ${ep.padEnd(12)} (Ctx: ${meta?.contextWindow || 32768})${originTag}${rtTag}${cbTag}${statusTag}${isDef}${isAct}`;
      }).join('\n');
      return {
        output: cliMessage("=== 🤖 AI 모델 목록 (번호로 빠르게 전환) ===\n{0}\n\n")`=== 🤖 AI Model List (Switch quickly by number) ===\n${listText}\n\n` +
          cliMessage("태그: [custom]=사용자 추가 | [synced]=공급자 동기화 | [unverified]=미검사 | [unavail]=계정/키 사용 불가 | [non-chat]=채팅 미지원 | [incompat]=검사/스키마 오류 | [OPEN]/[HALF_OPEN]=회로 차단기\n\n")`Tags: [custom]=user-added | [synced]=vendor-sync | [unverified]=not probed yet | [unavail]=account/key unavailable | [non-chat]=not chat-capable | [incompat]=probe/schema error | [OPEN]/[HALF_OPEN]=circuit breaker\n\n` +
          cliMessage("👉 번호로 전환: /model <number> (예: /model 2)\n")`👉 Switch by number: /model <number> (e.g., /model 2)\n` +
          cliMessage("👉 라우팅 확인 및 자동 배정: /model routing | /model auto [balanced|economy|flagship|local]\n")`👉 Inspect routing & auto-assign: /model routing | /model auto [balanced|economy|flagship|local]\n` +
          cliMessage("👉 런타임 상태 확인·초기화: /model health [reset [id]]\n")`👉 Inspect/reset runtime health: /model health [reset [id]]\n` +
          cliMessage("👉 공급자 카탈로그 동기화: /model sync [vendor] [--dry-run] [--no-probe] [--probe-limit N] [--no-add-new] [--prune] [--limit N] [--filter text]\n")`👉 Sync live vendor catalogs: /model sync [vendor] [--dry-run] [--no-probe] [--probe-limit N] [--no-add-new] [--prune] [--limit N] [--filter text]\n` +
          cliMessage("👉 공급자 엔드포인트 관리: /model endpoint [list|add <name> <type> [baseURL]|remove <name>]\n")`👉 Manage vendor endpoints: /model endpoint [list|add <name> <type> [baseURL]|remove <name>]\n` +
          cliMessage("👉 사용자 모델 등록: /model add <id> <endpoint> <modelName> [contextWindow] [fallback] [--tpm N --timeout MS --no-sys]\n")`👉 Register custom model: /model add <id> <endpoint> <modelName> [contextWindow] [fallback] [--tpm N --timeout MS --no-sys]\n` +
          cliMessage("👉 모델 설정·기능 변경: /model set <id> <key> <value> (keys: capabilities.tpmLimit, capabilities.timeoutMs, capabilities.supportsSystemInstruction, pricing.inputPer1M, tier, temperature)")`👉 Update model settings/capabilities: /model set <id> <key> <value> (keys: capabilities.tpmLimit, capabilities.timeoutMs, capabilities.supportsSystemInstruction, pricing.inputPer1M, tier, temperature)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'health') {
      const action = (args[1] || 'list').toLowerCase();
      if (action === 'reset' || action === 'clear') {
        const targetId = args[2];
        const count = modelManager.resetModelHealth(targetId);
        return {
          output: targetId
            ? `✅ Reset runtime health for '${targetId}' (${count} record cleared).`
            : `✅ Reset runtime health for all models (${count} records cleared).`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const rows = modelManager.getHealthSummary();
      const interesting = rows.filter(
        (r) => r.runtimeStatus !== 'verified' || r.circuitState !== 'CLOSED' || r.schemaBreachStreak > 0
      );
      const body = (interesting.length > 0 ? interesting : rows.slice(0, 15))
        .map(
          (r) =>
            `• ${r.id.padEnd(32)} status=${r.runtimeStatus.padEnd(19)} cb=${r.circuitState.padEnd(11)} pen=${String(r.penalty).padEnd(5)} xmlErr=${r.schemaBreachStreak}${r.lastErrorSummary ? ` | ${r.lastErrorSummary.slice(0, 60)}` : ''}`
        )
        .join('\n');
      return {
        output: cliMessage("=== 🩺 모델 런타임 상태 ({0} 문제 / {1} 전체) ===\n{2}\n\n👉 초기화: /model health reset [modelId]")`=== 🩺 Model Runtime Health (${interesting.length} flagged / ${rows.length} total) ===\n${body}\n\n👉 Reset: /model health reset [modelId]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'routing' || sub === 'route' || sub === 'routes') {
      const action = (args[1] || '').toLowerCase();
      if (action === 'auto') {
        const toggle = (args[2] || '').toLowerCase();
        if (toggle !== 'on' && toggle !== 'off') {
          return {
            output: cliMessage("사용법: /model routing auto <on|off>\nCurrent auto-specialized routing: {0}")`Usage: /model routing auto <on|off>\nCurrent auto-specialized routing: ${modelManager.isAutoSpecializedEnabled() ? 'ON' : 'OFF'}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const cfg = modelManager.setAutoSpecialized(toggle === 'on');
        return {
          output: `✅ Auto specialized task routing is now ${cfg.autoSpecialized ? 'ON (tags + intent/keyword cues)' : 'OFF (explicit [tag] & image attachment only)'}.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output: formatRoutingOverview(modelManager.getRoutingSummary()),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'auto' || sub === 'strategy') {
      const strategyArg = args.slice(1).find((a) => !a.startsWith('-')) || 'balanced';
      const flags = ctx.flags || {};
      const dryRun = Boolean(flags['dry-run'] || flags.dryRun);
      try {
        const res = modelManager.applyRoutingStrategy(strategyArg, {
          dryRun,
          updateDefault: true,
          updateSpecialized: true,
        });
        if (!dryRun && session?.context) {
          session.context.model = res.next.defaultModel;
        delete session.context.modelPinExplicit;
          session.context.activeModel = res.next.defaultModel;
        }
        return {
          output: formatAutoAssignResult(res),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: cliMessage("❌ 자동 라우팅 실패: {0}")`❌ Auto routing failed: ${err?.message || err}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'sync') {
      const flags = ctx.flags || {};
      const endpointPos = args.slice(1).filter((a) => !a.startsWith('-'));
      const endpointFlag = typeof flags.endpoint === 'string' && flags.endpoint.trim()
        ? [flags.endpoint.trim()]
        : [];
      const endpoints = Array.from(new Set([...endpointPos, ...endpointFlag]));

      const dryRun = Boolean(flags['dry-run'] || flags.dryRun);
      const prune = Boolean(flags.prune);
      const addNew = flags['no-add-new'] || flags.noAddNew || flags.addNew === false ? false : true;
      const includeUnconfigured = Boolean(flags.all || flags['include-unconfigured'] || flags.includeUnconfigured);
      const filter = typeof flags.filter === 'string' && flags.filter.trim() ? flags.filter.trim() : undefined;
      const limit = flags.limit !== undefined && Number.isFinite(Number(flags.limit)) ? Number(flags.limit) : undefined;
      const disableProbe = Boolean(flags['no-probe'] || flags.noProbe || flags.probe === false);
      const explicitProbeLimit =
        flags['probe-limit'] !== undefined && Number.isFinite(Number(flags['probe-limit']))
          ? Number(flags['probe-limit'])
          : flags.probeLimit !== undefined && Number.isFinite(Number(flags.probeLimit))
          ? Number(flags.probeLimit)
          : undefined;
      const probeLimit = dryRun || disableProbe ? 0 : (explicitProbeLimit ?? 3);

      try {
        const report = await modelManager.syncVendorCatalog({
          ...(endpoints.length > 0 ? { endpoints } : {}),
          dryRun,
          addNew,
          prune,
          filter,
          limit,
          includeUnconfigured,
          probe: Boolean(flags.probe) && !disableProbe && !dryRun,
          probeLimit,
        });
        return {
          output: formatVendorSyncReport(report),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: cliMessage("❌ 공급자 동기화 실패: {0}")`❌ Vendor sync failed: ${err?.message || err}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
    }

    if (sub === 'endpoint' || sub === 'endpoints' || sub === 'vendor' || sub === 'vendors') {
      const action = (args[1] || 'list').toLowerCase();
      const flags = ctx.flags || {};

      if (action === 'list') {
        const endpoints = modelManager.listEndpoints();
        if (endpoints.length === 0) {
          return { output: cliLabel('No model endpoints configured.', "등록된 모델 엔드포인트가 없습니다."), stats: { apiCalls: 0, tokens: 0 } };
        }
        const rows = endpoints.map((ep) => {
          const keyBadge = ep.apiKeyConfig
            ? (ep.apiKeyConfigured ? '🔑 OK' : `❌ Missing (${ep.apiKeyConfig})`)
            : '🔓 No key required';
          const syncBadge = ep.syncEnabled === false ? 'sync:off' : 'sync:on';
          const modelStats = `${ep.availableCount} active${ep.deprecatedCount > 0 ? `, ${ep.deprecatedCount} deprecated` : ''}`;
          return `• ${ep.id.padEnd(14)} [${ep.type}] ${ep.baseURL || '(default SDK)'} | ${keyBadge} | ${syncBadge} | ${modelStats}`;
        }).join('\n');

        return {
          output: cliMessage("=== 🌐 모델 공급자 엔드포인트 ===\n{0}\n\n")`=== 🌐 Model Vendor Endpoints ===\n${rows}\n\n` +
            `👉 Add/update endpoint: /model endpoint add <name> <type> [baseURL] [--api-key-config <key>] [--discovery-url <url>] [--limit N] [--filter <text>] [--local] [--no-sync]\n` +
            `👉 Remove endpoint: /model endpoint remove <name> [--force]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (action === 'add' || action === 'upsert' || action === 'set') {
        const name = args[2];
        const type = args[3];
        const baseURL = args[4];
        if (!name || !type) {
          return {
            output: cliMessage("사용법: /model endpoint add <name> <type> [baseURL] [--api-key-config <key>] [--discovery-url <url>] [--limit N] [--filter <text>] [--local] [--no-sync] [--description <text>]")`Usage: /model endpoint add <name> <type> [baseURL] [--api-key-config <key>] [--discovery-url <url>] [--limit N] [--filter <text>] [--local] [--no-sync] [--description <text>]`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        try {
          const epConfig: Record<string, any> = {
            type,
            ...(baseURL ? { baseURL } : {}),
            ...(typeof flags['api-key-config'] === 'string' ? { apiKeyConfig: flags['api-key-config'] } : {}),
            ...(typeof flags.apiKeyConfig === 'string' ? { apiKeyConfig: flags.apiKeyConfig } : {}),
            ...(typeof flags['discovery-url'] === 'string' ? { discoveryUrl: flags['discovery-url'] } : {}),
            ...(typeof flags.discoveryUrl === 'string' ? { discoveryUrl: flags.discoveryUrl } : {}),
            ...(flags.local ? { isLocal: true } : {}),
            ...(flags['no-sync'] || flags.noSync ? { syncEnabled: false } : {}),
            ...(flags.limit !== undefined && Number.isFinite(Number(flags.limit)) ? { syncLimit: Number(flags.limit) } : {}),
            ...(typeof flags.filter === 'string' && flags.filter.trim() ? { syncFilter: flags.filter.trim() } : {}),
            ...(typeof flags.description === 'string' && flags.description.trim() ? { description: flags.description.trim() } : {}),
          };
          const saved = modelManager.upsertEndpoint(name, epConfig);
          return {
            output: `✅ Endpoint [${name}] saved (${saved.type}${saved.baseURL ? ` -> ${saved.baseURL}` : ''}). Run \`/model sync ${name}\` to fetch models.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: cliMessage("❌ 엔드포인트 저장 실패: {0}")`❌ Failed to save endpoint: ${err?.message || err}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (action === 'remove' || action === 'rm' || action === 'delete' || action === 'del') {
        const name = args[2];
        if (!name) {
          return { output: cliLabel('Usage: /model endpoint remove <name> [--force]', "사용법: /model endpoint remove <name> [--force]"), stats: { apiCalls: 0, tokens: 0 } };
        }
        try {
          const force = Boolean(flags.force || flags.f);
          const res = modelManager.removeEndpoint(name, { force });
          return {
            output: `🗑️ Endpoint [${res.removed}] removed${res.removedModels.length > 0 ? ` along with ${res.removedModels.length} model(s)` : ''}.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: cliMessage("❌ 엔드포인트 제거 실패: {0}")`❌ Failed to remove endpoint: ${err?.message || err}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      return {
        output: cliMessage("알 수 없는 엔드포인트 작업 '{0}'. 사용법: /model endpoint [list|add|remove]")`Unknown endpoint action '${action}'. Use: /model endpoint [list|add|remove]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // Switch model by number (e.g., /model 1, /model 2)
    if (/^\d+$/.test(sub)) {
      const idx = parseInt(sub, 10) - 1;
      if (idx >= 0 && idx < allModelIds.length) {
        const target = allModelIds[idx];
        modelManager.setActiveModel(target);
        if (!session.context) session.context = {};
        session.context.model = target;
        session.context.activeModel = target;
        session.context.modelPinExplicit = true;
        return { output: cliMessage("✅ 활성 모델 전환: [{0}] '{1}'.")`✅ Active model switched to [${idx + 1}] '${target}'.`, stats: { apiCalls: 0, tokens: 0 } };
      } else {
        return { output: cliMessage("❌ 잘못된 모델 번호: {0} (선택 범위 1..{1})")`❌ Invalid model number: ${sub} (choose 1..${allModelIds.length})`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'pipeline' || sub === 'stages') {
      const pipelineArg = args[1];
      const stages = modelManager.getStageModels ? modelManager.getStageModels() : { planner: defaultId, worker: active, verifier: defaultId };

      if (!pipelineArg) {
        const presets = modelManager.getPipelinePresets ? modelManager.getPipelinePresets() : [];
        const presetRows = presets.map((p: any, idx: number) => `  [${idx + 1}] ${p.name.padEnd(28)}: ${p.desc}`).join('\n');

        return {
          output: `=== 🏗️ 3-Stage Model Pipeline (Plan ➡️ Work ➡️ Verify) ===\n` +
            `Current Stage Configuration (strategy: ${modelManager.routing?.strategy || 'balanced'}):\n` +
            `• 📋 [Stage 1] Plan (Planner):    ${stages.planner} (Requirements analysis, milestone planning)\n` +
            `• 🔨 [Stage 2] Work (Worker):     ${stages.worker}  (Tool calls, file edits, code implementation)\n` +
            `• 🔍 [Stage 3] Verify (Verifier): ${stages.verifier} (Quality assurance & regression tests)\n\n` +
            `👉 Apply Dynamic Strategy / Pipeline Preset: /model pipeline <1..${presets.length}|balanced|economy|flagship|local>\n${presetRows}\n\n` +
            `👉 Auto-assign default + stages + specialized together: /model auto [balanced|economy|flagship|local]\n` +
            `👉 Configure Individual Roles:\n` +
            `• /model role plan <modelId>\n` +
            `• /model role work <modelId>\n` +
            `• /model role verify <modelId>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const applied = modelManager.applyPipelinePreset(pipelineArg);
        const newStages = modelManager.getStageModels();
        if (!session.context) session.context = {};
        session.context.model = newStages.worker;
        delete session.context.modelPinExplicit;
        session.context.activeModel = newStages.worker;

        return {
          output: `✅ [3-Stage Pipeline Active] '${applied.name}' preset active!\n` +
            `• 📋 Planner  : ${newStages.planner}\n` +
            `• 🔨 Worker   : ${newStages.worker}\n` +
            `• 🔍 Verifier : ${newStages.verifier}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: cliMessage("❌ 파이프라인 설정 실패: {0}")`❌ Pipeline configuration failed: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'role') {
      const roleTarget = args[1];
      const targetModel = args[2];
      if (!roleTarget || !targetModel) {
        return {
          output: cliMessage("사용법: /model role <plan|work|verify> <modelId>\n예시: /model role plan gemini-2.5-pro\nCurrent Pipeline: /model pipeline")`Usage: /model role <plan|work|verify> <modelId>\nExample: /model role plan gemini-2.5-pro\nCurrent Pipeline: /model pipeline`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const res = modelManager.setStageModel(roleTarget, targetModel);
        return {
          output: cliMessage("✅ [역할 모델 변경됨] Role '{0}' assigned model '{1}'.")`✅ [Role Model Updated] Role '${res.stage}' assigned model '${res.modelId}'.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: cliMessage("❌ 역할 모델 배정 실패: {0}")`❌ Role model assignment failed: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'specialize' || sub === 'specialized' || sub === 'task') {
      const category = args[1];
      const targetModel = args[2];
      const spec: any = modelManager.getSpecializedModels ? modelManager.getSpecializedModels() : {};

      if (!category) {
        const autoEnabled = modelManager.isAutoSpecializedEnabled();
        const rows = SPECIALIZED_TASK_CRITERIA.map((c) => {
          const cur = spec[c.slot] || '(Default Model)';
          return `• ${c.label.padEnd(15)} (${c.slot.padEnd(9)}): ${String(cur).padEnd(24)} | ${c.autoRuleSummary}`;
        }).join('\n');
        return {
          output: cliMessage("=== 🎯 특화 작업 모델 ===\n")`=== 🎯 Specialized Task Models ===\n` +
            `Auto Heuristic Detection: ${autoEnabled ? 'ON (/model routing auto off to use explicit [tag] & image attachments only)' : 'OFF (explicit [tag] & image attachments only)'}\n\n` +
            `${rows}\n\n` +
            `👉 Configure manually: /model specialize <task> <modelId>\n` +
            `👉 Auto-assign all roles by capability: /model auto [balanced|economy|flagship|local]\n` +
            cliMessage("예시: /model specialize image gemini-2.5-flash\n")`Example: /model specialize image gemini-2.5-flash\n` +
            cliMessage("예시: /model specialize coding claude-3-7-sonnet")`Example: /model specialize coding claude-3-7-sonnet`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (!targetModel) {
        return {
          output: cliMessage("사용법: /model specialize <image|coding|reasoning|fast|blender> <modelId>\n현재 특화 모델 확인: /model specialize")`Usage: /model specialize <image|coding|reasoning|fast|blender> <modelId>\nCheck current specialized models: /model specialize`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const res = modelManager.setSpecializedModel(category, targetModel);
        return {
          output: `✅ [Specialized Model Set] Model '${res.modelId}' assigned to '${res.category}' tasks!`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: cliMessage("❌ 특화 모델 설정 실패: {0}")`❌ Failed to set specialized model: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'use') {
      const target = args[1];
      if (!target) return { output: cliLabel('Usage: /model use <modelId>', "사용법: /model use <modelId>"), stats: { apiCalls: 0, tokens: 0 } };
      if (!allModelIds.includes(target)) {
        return { output: cliMessage("❌ 등록되지 않은 모델: {0}\n사용 가능한 모델: [{1}]")`❌ Unregistered model: ${target}\nAvailable models: [${allModelIds.join(', ')}]`, stats: { apiCalls: 0, tokens: 0 } };
      }
      modelManager.setActiveModel(target);
      if (!session.context) session.context = {};
      session.context.model = target;
      session.context.activeModel = target;
      session.context.modelPinExplicit = true;
      return { output: cliMessage("✅ 활성 모델 전환: '{0}'.")`✅ Active model switched to '${target}'.`, stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'default') {
      const target = args[1];
      if (!target) return { output: cliMessage("현재 기본 모델: [{0}]\n사용법: /model default <modelId>")`Current default model: [${defaultId}]\nUsage: /model default <modelId>`, stats: { apiCalls: 0, tokens: 0 } };
      try {
        modelManager.setDefaultModel(target);
        return { output: cliMessage("✅ 시스템 기본 모델 지정: '{0}'.")`✅ System default model permanently set to '${target}'.`, stats: { apiCalls: 0, tokens: 0 } };
      } catch (err: any) {
        return { output: cliMessage("❌ 기본 모델 설정 실패: {0}")`❌ Failed to set default model: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'add') {
      const { positionals, spec, capabilities, pricing } = parseAddArgs(args.slice(1), ctx.flags);
      const [id, endpoint, modelName, ctxWin, fallback] = positionals;
      if (!id || !endpoint || !modelName) {
        return {
          output: `Usage: /model add <id> <endpoint> <modelName> [contextWindow] [fallback] [--tier N --class compact|standard|flagship --tpm N --timeout MS --retries N --no-sys --local --input-cost N --output-cost N]\nAvailable endpoints: [${Object.keys(modelManager.endpoints || {}).join(', ')}]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const added = modelManager.addModel(id, {
          endpoint,
          modelName,
          contextWindow: ctxWin ? parseInt(ctxWin, 10) : 128000,
          fallback: fallback || undefined,
          ...spec,
          ...(Object.keys(capabilities).length > 0 ? { capabilities } : {}),
          ...(Object.keys(pricing).length > 0 ? { pricing } : {}),
        });
        const caps = modelManager.getModelCapabilities(id);
        return {
          output: `✅ Model [${id}] registered and persisted.\n` +
            `• Endpoint: ${added.endpoint}\n` +
            `• ModelName: ${added.modelName}\n` +
            `• ContextWindow: ${added.contextWindow}\n` +
            `• Fallback: ${added.fallback}\n` +
            `• Capabilities: class=${caps.capacityClass}, tpm=${caps.tpmLimit ?? 'unlimited'}, timeout=${caps.timeoutMs}ms, sysInstr=${caps.supportsSystemInstruction}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: cliMessage("❌ 모델 등록 실패: {0}")`❌ Failed to register model: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'set') {
      const target = args[1];
      const key = args[2];
      const rawVal = args.slice(3).join(' ');
      if (!target || !key || !rawVal) {
        return {
          output: cliMessage("사용법: /model set <modelId> <key> <value>\n")`Usage: /model set <modelId> <key> <value>\n` +
            cliMessage("예시: /model set gemma-4-26b capabilities.tpmLimit 20000\n")`Example: /model set gemma-4-26b capabilities.tpmLimit 20000\n` +
            `         /model set custom-1 capabilities.supportsSystemInstruction false\n` +
            `         /model set custom-1 pricing.inputPer1M 0.15\n` +
            `         /model set custom-1 tier 1`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const parsedValue = parseSettingValue(rawVal);
        const res = modelManager.updateModelSettings(target, key, parsedValue);
        const caps = res.capabilities;
        return {
          output: `✅ Model [${res.id}] settings updated: ${key} = ${parsedValue === undefined ? '(unset)' : JSON.stringify(parsedValue)}\n` +
            `• Resolved Capabilities: class=${caps.capacityClass}, compactPrompt=${caps.compactPromptMode}, sysInstr=${caps.supportsSystemInstruction}, tpm=${caps.tpmLimit ?? 'unlimited'}, timeout=${caps.timeoutMs}ms, retries=${caps.maxRetries}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: cliMessage("❌ 모델 설정 변경 실패: {0}")`❌ Failed to update model settings: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'remove' || sub === 'rm' || sub === 'delete' || sub === 'del') {
      const target = args[1];
      if (!target) return { output: cliLabel('Usage: /model remove <modelId>', "사용법: /model remove <modelId>"), stats: { apiCalls: 0, tokens: 0 } };
      try {
        modelManager.removeModel(target);
        return { output: cliMessage("🗑️ Model [{0}] 레지스트리에서 영구 제거되었습니다.")`🗑️ Model [${target}] permanently removed from the registry.`, stats: { apiCalls: 0, tokens: 0 } };
      } catch (err: any) {
        return { output: cliMessage("❌ 모델 제거 실패: {0}")`❌ Failed to remove model: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'info') {
      const target = args[1] || active;
      const info = modelManager.getModelInfo(target);
      if (!info) return { output: `❌ Model [${target}] not found.`, stats: { apiCalls: 0, tokens: 0 } };
      const caps = modelManager.getModelCapabilities(target);
      const metaLines: string[] = [
        `=== Model Info: [${target}] ===`,
        `• Endpoint: ${info.endpoint || 'N/A'}`,
        `• ModelName: ${info.modelName || target}`,
        `• Origin: ${info.origin || 'builtin'}`,
        `• VendorStatus: ${info.vendorStatus || 'unverified'}${info.deprecatedAt ? ` (since ${info.deprecatedAt})` : ''}`,
        ...(info.lastSyncedAt ? [`• LastSyncedAt: ${info.lastSyncedAt}`] : []),
        ...(Array.isArray(info.userOverrides) && info.userOverrides.length > 0
          ? [`• UserOverrides: ${info.userOverrides.join(', ')}`]
          : []),
        `• Tier: ${info.tier ?? 2}`,
        `• Temperature: ${info.temperature ?? 0.7}`,
        `• ContextWindow: ${info.contextWindow || 32768}`,
        `• Fallback: ${info.fallback || 'none'}`,
        `• Capabilities: class=${caps.capacityClass}, compactPrompt=${caps.compactPromptMode}, sysInstr=${caps.supportsSystemInstruction}, tpm=${caps.tpmLimit ?? 'unlimited'}, timeout=${caps.timeoutMs}ms, retries=${caps.maxRetries}, historyFloor=${caps.historyBudgetFloor}`,
        ...(info.pricing ? [`• Pricing: Input $${info.pricing.inputPer1M}/1M, Output $${info.pricing.outputPer1M}/1M`] : []),
      ];
      return {
        output: metaLines.join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // Quick switch: /model <id>
    const target = args[0];
    if (allModelIds.includes(target)) {
      modelManager.setActiveModel(target);
      if (!session.context) session.context = {};
      session.context.model = target;
      session.context.activeModel = target;
      session.context.modelPinExplicit = true;
      return {
        output: cliMessage("✅ 활성 모델 전환: '{0}'.")`✅ Active model switched to '${target}'.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } else {
      return {
        output: cliMessage("❌ 등록되지 않은 모델: {0}\n사용 가능한 모델: [{1}]")`❌ Unregistered model: ${target}\nAvailable models: [${allModelIds.join(', ')}]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

export const pipelineHandler: SlashCommandHandler = {
  name: 'pipeline',
  description: 'Manage 3-stage collaborative pipeline (Plan ➡️ Work ➡️ Verify) (/pipeline [1..4])',
  category: 'model',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    return modelHandler.execute(['pipeline', ...args], ctx);
  },
};

export const specializeHandler: SlashCommandHandler = {
  name: 'specialize',
  description: 'Configure task-specialized models (Vision/Coding/Math) (/specialize [task] [modelId])',
  category: 'model',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    return modelHandler.execute(['specialize', ...args], ctx);
  },
};
