import { cliLabel, cliMessage } from './locale-messages.js';
// src/commands/model.ts
// Model & API Key Slash Commands: /key, /model, /preset

import config from '../infra/config/index.js';
import modelManager, {
  formatVendorSyncReport,
  formatRoutingOverview,
  formatAutoAssignResult,
  formatRoutingAdvisorResult,
  isPreviewOrExperimentalModel,
  normalizeReasoningEffort,
  SPECIALIZED_TASK_CRITERIA,
} from '../models/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';
import { formatModelHelpText, keyHandler, parseAddArgs, parseSettingValue } from './model-helpers.js';

export { keyHandler };

export const modelHandler: SlashCommandHandler = {
  renderHelp: formatModelHelpText,
  name: 'model',
  descriptionKo: "모델·파이프라인·공급자 동기화 및 엔드포인트 관리",
  menu: {"description": "List, switch and check AI models", "args": {"description": "Model name or subcommand", "required": false}},
  examples: ['sync [vendor] [flags]', 'endpoint [list|add|remove]', 'routing', 'auto [balanced|economy|flagship|local]'],
  aliases: ['preset'],
  description: 'Manage AI models, 3-stage pipelines, vendor endpoints, and live vendor catalog sync (/model help)',
  category: 'model',
  usage: '[list|help|sync|endpoint|routing|auto|add|set|remove|<number>]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawCmd = (ctx.rawInput.trim().split(/\s+/)[0] || '').toLowerCase();
    const session = ctx.session;
    const runner = ctx.runner;

    if (rawCmd === '/preset') {
      return runner.handleSlashCommand(session, `/setup 1 ${args.join(' ')}`);
    }

    const sub = (args[0] || '').toLowerCase();
    const allModelIds = modelManager.listModels().map((m: any) => m.id);
    const active = modelManager.activeModelId;
    const defaultId = modelManager.defaultModelId;

    if (sub === 'help' || sub === '?' || Boolean(ctx.flags?.help || ctx.flags?.h)) {
      return {
        output: formatModelHelpText(),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'preset') {
      return runner.handleSlashCommand(session, `/setup 1 ${args.slice(1).join(' ')}`);
    }

    if (!sub || sub === 'list') {
      const kindFilter = typeof ctx.flags?.kind === 'string' ? ctx.flags.kind.trim().toLowerCase() : '';
      const filteredIds = kindFilter
        ? allModelIds.filter((m) => String((modelManager.modelSettings as any)[m]?.kind || 'chat').toLowerCase() === kindFilter)
        : allModelIds;
      const listLines: string[] = [];
      if (!kindFilter) {
        const kindCounts = new Map<string, number>();
        for (const id of allModelIds) {
          const k = String((modelManager.modelSettings as any)[id]?.kind || 'chat');
          kindCounts.set(k, (kindCounts.get(k) || 0) + 1);
        }
        if (kindCounts.size > 1) {
          const summary = Array.from(kindCounts.entries())
            .map(([k, count]) => `${k}(${count})`)
            .join(' · ');
          listLines.push(`${cliLabel('Categories', '카테고리')}: ${summary}`);
          listLines.push('');
        }
      }
      let prevKind = '';
      filteredIds.forEach((m, idx) => {
        const isAct = m === active ? ' ⭐ [Active]' : '';
        const isDef = m === defaultId ? ' [Default]' : '';
        const meta = (modelManager.modelSettings as any)[m];
        const kind = String(meta?.kind || 'chat');
        if (!kindFilter && kind !== prevKind) {
          const kindCount = filteredIds.filter((id) => String((modelManager.modelSettings as any)[id]?.kind || 'chat') === kind).length;
          if (listLines.length > 0) listLines.push('');
          listLines.push(`── ${kind} (${kindCount}) ──`);
          prevKind = kind;
        }
        const kindTag = `/${kind}`;
        const ep = meta?.endpoint ? `[${meta.endpoint}${kindTag}]` : `[custom${kindTag}]`;
        const tierTag = meta?.tier ? ` [T${meta.tier}]` : '';
        const previewTag = isPreviewOrExperimentalModel(String(meta?.modelName || m)) ? ' [preview]' : '';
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
            : meta?.origin === 'local-engine'
            ? ' [local-engine]'
            : '';
        listLines.push(`[${idx + 1}] ${m.padEnd(28)} ${ep.padEnd(18)} (Ctx: ${meta?.contextWindow || 32768})${tierTag}${previewTag}${originTag}${rtTag}${cbTag}${statusTag}${isDef}${isAct}`);
      });
      const listText = listLines.join('\n');
      return {
        output: cliMessage("=== 🤖 AI 모델 목록{0} (번호로 빠르게 전환) ===\n{1}\n\n")`=== 🤖 AI Model List${kindFilter ? ` (kind=${kindFilter})` : ''} (Switch quickly by number) ===\n${listText || '(no matching models)'}\n\n` +
          cliMessage("태그: [custom]=사용자 추가 | [synced]=공급자 동기화 | [local-engine]=로컬/OS 엔진 | [unverified]=미검사 | [unavail]=계정/키 사용 불가 | [non-chat]=채팅 미지원 | [incompat]=검사/스키마 오류 | [OPEN]/[HALF_OPEN]=회로 차단기\n\n")`Tags: [custom]=user-added | [synced]=vendor-sync | [local-engine]=local/OS engine | [unverified]=not probed yet | [unavail]=account/key unavailable | [non-chat]=not chat-capable | [incompat]=probe/schema error | [OPEN]/[HALF_OPEN]=circuit breaker\n\n` +
          cliMessage("👉 번호로 전환: /model <number> (예: /model 2) | 종류별 필터: /model list --kind <chat|tts|stt|embedding|image-gen|realtime>\n")`👉 Switch by number: /model <number> (e.g., /model 2) | Filter by kind: /model list --kind <chat|tts|stt|embedding|image-gen|realtime>\n` +
          cliMessage("👉 라우팅 확인 및 자동 배정: /model routing | /model auto [balanced|economy|flagship|local]\n")`👉 Inspect routing & auto-assign: /model routing | /model auto [balanced|economy|flagship|local]\n` +
          cliMessage("👉 기능 슬롯 바인딩 · 타입 지정: /model feature [stt|tts|embedding|imageGen|video|realtime|decision|worldModel] [modelId|auto] | /model set-type <id> <kind>\n")`👉 Feature bindings & type override: /model feature [stt|tts|embedding|imageGen|video|realtime|decision|worldModel] [modelId|auto] | /model set-type <id> <kind>\n` +
          cliMessage("👉 런타임 상태 확인·초기화: /model health [reset [id]]\n")`👉 Inspect/reset runtime health: /model health [reset [id]]\n` +
          cliMessage("👉 공급자 카탈로그 동기화: /model sync [vendor] [--dry-run] [--no-probe] [--probe-limit N] [--no-add-new] [--prune] [--limit N] [--filter text]\n")`👉 Sync live vendor catalogs: /model sync [vendor] [--dry-run] [--no-probe] [--probe-limit N] [--no-add-new] [--prune] [--limit N] [--filter text]\n` +
          cliMessage("👉 공급자 엔드포인트 관리: /model endpoint [list|add <name> <type> [baseURL]|remove <name>]\n")`👉 Manage vendor endpoints: /model endpoint [list|add <name> <type> [baseURL]|remove <name>]\n` +
          cliMessage("👉 사용자 모델 등록: /model add <id> <endpoint> <modelName> [contextWindow] [fallback] [--tpm N --timeout MS --no-sys]\n")`👉 Register custom model: /model add <id> <endpoint> <modelName> [contextWindow] [fallback] [--tpm N --timeout MS --no-sys]\n` +
          cliMessage("👉 모델 설정·기능 변경: /model set <id> <key> <value> (keys: capabilities.tpmLimit, capabilities.timeoutMs, capabilities.supportsSystemInstruction, pricing.inputPer1M, tier, temperature)")`👉 Update model settings/capabilities: /model set <id> <key> <value> (keys: kind, modalities.input, capabilities.tpmLimit, capabilities.timeoutMs, pricing.inputPer1M, tier, temperature)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'set-type' || sub === 'set-kind') {
      const targetId = args[1];
      const nextKind = (args[2] || '').toLowerCase() as any;
      if (!targetId || !nextKind) {
        return {
          output: 'Usage: /model set-type <modelId> <chat|embedding|stt|tts|image-gen|video-gen|realtime|rerank|moderation|decision|world-model|other>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = modelManager.setModelKind(targetId, nextKind);
        return {
          output: `✅ Model [${res.id}] kind overridden to '${res.kind}' (protected by userOverrides).`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Failed to set model kind: ${err?.message || err}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'feature' || sub === 'features') {
      const slot = args[1] as any;
      const targetId = args[2];
      if (!slot) {
        const map = modelManager.getFeatureModels();
        const rows = Object.entries(map).map(([k, v]) => `  • ${k.padEnd(10)} : ${v}`);
        return {
          output: `=== 🧩 Feature Model Bindings ===\n${rows.join('\n')}\n\n👉 Set: /model feature <stt|tts|embedding|imageGen|video|realtime|decision|worldModel> <modelId|auto>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (!targetId) {
        return {
          output: 'Usage: /model feature <stt|tts|embedding|imageGen|video|realtime|decision|worldModel> <modelId|auto>',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = modelManager.setFeatureModel(slot, targetId);
        return {
          output: `✅ Feature [${res.feature}] bound to '${res.modelId}'.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Failed to bind feature model: ${err?.message || err}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'enrich') {
      const rest = args.slice(1);
      const flags = new Set(rest.filter((a) => a.startsWith('--')));
      const positional = rest.filter((a) => !a.startsWith('--'));
      const modelId = positional[0];
      const useWeb = flags.has('--web');
      const dryRun = flags.has('--dry-run');
      const forceRefresh = flags.has('--refresh');
      const missingOnly = flags.has('--missing') || !modelId;
      try {
        const res = await modelManager.enrichModelMetadata({
          ...(modelId ? { modelId } : {}),
          missingOnly,
          useWeb,
          dryRun,
          forceRefresh,
        });
        if (res.updated.length === 0) {
          return {
            output: `ℹ️ Checked ${res.checked} model(s); no missing metadata fields needed updates.${!useWeb ? ' (Tip: add --web to search official vendor docs for unlisted models)' : ''}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const lines = res.updated.map(
          (u) => `  • ${u.id}: [${u.fields.join(', ')}] (${u.source}${u.sourceUrl ? ` · ${u.sourceUrl}` : ''})`
        );
        return {
          output: `${dryRun ? '🧪 [Dry-Run] ' : '✅ '}Enriched ${res.updated.length}/${res.checked} model(s):\n${lines.join('\n')}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Metadata enrichment failed: ${err?.message || err}`, stats: { apiCalls: 0, tokens: 0 } };
      }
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
      if (action === 'preview') {
        const toggle = (args[2] || '').toLowerCase();
        if (toggle !== 'on' && toggle !== 'off' && toggle !== 'auto') {
          const cur = modelManager.routing?.allowPreview;
          const label = cur === true ? 'ON' : cur === false ? 'OFF' : 'AUTO';
          return {
            output: cliMessage("사용법: /model routing preview <auto|on|off>\n현재 preview 정책: {0}")`Usage: /model routing preview <auto|on|off>\nCurrent preview policy: ${label}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }
        const nextVal = toggle === 'on' ? true : toggle === 'off' ? false : undefined;
        modelManager.setAllowPreview(nextVal);
        return {
          output: `✅ Preview model policy is now ${toggle.toUpperCase()} (${toggle === 'auto' ? 'stable on balanced/economy, preview allowed on flagship' : toggle === 'on' ? 'all strategies allow preview/exp' : 'stable preferred across all strategies'}).`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return {
        output: formatRoutingOverview(modelManager.getRoutingSummary()),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'thinking' || sub === 'reasoning' || sub === 'effort') {
      const levelArg = args[1];
      const targetModel = args[2];
      if (!levelArg) {
        const cur = modelManager.getReasoningEffort(targetModel);
        return {
          output: cliMessage("🧠 현재 Reasoning / Thinking 레벨 ({0}): {1}\n사용법: /model thinking <auto|minimal|low|medium|high> [modelId]")`🧠 Current Reasoning / Thinking Effort (${targetModel || 'global'}): ${cur}\nUsage: /model thinking <auto|minimal|low|medium|high> [modelId]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const norm = normalizeReasoningEffort(levelArg);
      if (!norm) {
        return {
          output: cliMessage("❌ 지원하지 않는 레벨: {0}. 허용: [auto, minimal, low, medium, high]")`❌ Unsupported effort level: ${levelArg}. Allowed: [auto, minimal, low, medium, high]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      modelManager.setReasoningEffort(norm, targetModel);
      return {
        output: cliMessage("✅ Reasoning / Thinking 레벨 저장됨 ({0}): {1}")`✅ Reasoning / Thinking Effort updated (${targetModel || 'global'}): ${norm}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'advise' || sub === 'advisor' || ((sub === 'auto' || sub === 'strategy') && (ctx.flags?.ai || ctx.flags?.advisor))) {
      const flags = ctx.flags || {};
      const positionalGoal = args.slice(1).find((a) => !a.startsWith('-'));
      const scope = typeof flags.scope === 'string' ? flags.scope : undefined;
      const goal = typeof flags.goal === 'string' ? flags.goal : positionalGoal;
      const endpoint = typeof flags.endpoint === 'string' ? flags.endpoint : undefined;
      const judgeModel = typeof flags.judge === 'string' ? flags.judge : undefined;
      const useWeb = Boolean(flags.web);
      const apply = Boolean(flags.apply);
      try {
        const res = await modelManager.adviseRoutingAsync({
          scope,
          goal,
          endpoint,
          judgeModel,
          useWeb,
          apply,
        });
        if (res.applied && session?.context) {
          session.context.model = res.recommendation.defaultModel;
          delete session.context.modelPinExplicit;
          session.context.activeModel = res.recommendation.defaultModel;
        }
        return {
          output: formatRoutingAdvisorResult(res),
          stats: { apiCalls: res.fallbackUsed ? 0 : 1, tokens: 0 },
        };
      } catch (err: any) {
        return {
          output: cliMessage("❌ AI 라우팅 어드바이저 실패: {0}")`❌ AI Routing Advisor failed: ${err?.message || err}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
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
      const probeLimit = dryRun || disableProbe ? 0 : (explicitProbeLimit ?? 5);
      const autoEnrich = !(flags['no-enrich'] || flags.noEnrich);

      try {
        const report = await modelManager.syncVendorCatalog({
          ...(endpoints.length > 0 ? { endpoints } : {}),
          dryRun,
          addNew,
          prune,
          filter,
          limit,
          includeUnconfigured,
          autoEnrich,
          autoHealSlots: true,
          probe: !disableProbe && !dryRun,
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
  descriptionKo: "3단계 모델 파이프라인 관리",
  description: 'Manage 3-stage collaborative pipeline (Plan ➡️ Work ➡️ Verify) (/pipeline [1..4])',
  category: 'model',
  usage: '[number]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    return modelHandler.execute(['pipeline', ...args], ctx);
  },
};

export const specializeHandler: SlashCommandHandler = {
  name: 'specialize',
  descriptionKo: "특화 작업 모델 설정",
  description: 'Configure task-specialized models (Vision/Coding/Math) (/specialize [task] [modelId])',
  category: 'model',
  usage: '[task] [modelId]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    return modelHandler.execute(['specialize', ...args], ctx);
  },
};
