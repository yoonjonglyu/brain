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
        const status = val ? `✅ Configured (${val.slice(0, 4)}...${val.slice(-3)})` : '❌ Not set';
        return `[${p.no}] ${p.name.padEnd(14)} (${p.env.padEnd(20)}): ${status}`;
      }).join('\n');

      return {
        output: `=== 🔑 API Key Status & Setup ===\n${rows}\n\n` +
          `👉 Registration: /key <number|provider> <API_KEY>\n` +
          `Example: /key 1 AIzaSy... (Register Gemini)\n` +
          `Example: /key 3 sk-or-... (Register OpenRouter)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (!keyVal) {
      return {
        output: `Usage: /key <number|provider> <API_KEY>\nExample: /key 1 AIzaSy...\nStatus: /key`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    try {
      const res = config.setApiKey(provider, keyVal);
      return {
        output: `✅ [API Key Saved] Key for provider '${res.provider}' saved to .env (${res.envKey})!`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return { output: `❌ Failed to set API key: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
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
        output: `=== 🤖 /model Command & Vendor Sync Guide ===\n\n` +
          `1) List & Switch:\n` +
          `• /model [list]                        - List registered models with origin & vendor status\n` +
          `• /model <no|id> | /model use <id>     - Switch active model immediately\n` +
          `• /model default <id>                  - Set permanent default model\n` +
          `• /model info [id]                     - Inspect model specs, vendorStatus & userOverrides\n\n` +
          `2) Dynamic Routing & Auto-Assignment (Zero Hardcoded Presets):\n` +
          `• /model routing                       - Inspect active strategy, 3-stage pipeline, specialized slots & triggers\n` +
          `• /model routing auto <on|off>         - Toggle heuristic auto-routing for specialized tasks\n` +
          `• /model auto [balanced|economy|flagship|local] [--dry-run] - Auto-assign roles from live available models\n\n` +
          `3) Runtime Health & Live Vendor Catalog Sync (Preserves Custom Models & Overrides):\n` +
          `• /model health [reset [id]]           - Inspect or reset runtime model health & circuit breaker state\n` +
          `• /model sync [vendor] [flags]         - Fetch live specs & availability from vendor APIs\n` +
          `    --dry-run                          - Preview changes without saving\n` +
          `    --probe                            - Probe newly discovered/unverified models before promoting\n` +
          `    --no-probe                         - Skip automatic probe checks\n` +
          `    --probe-limit <N>                  - Max models to auto-probe (default: 3)\n` +
          `    --no-add-new                       - Update existing models only (skip adding new ones)\n` +
          `    --prune                            - Remove deprecated non-custom/unreferenced models\n` +
          `    --limit <N>                        - Max new models per vendor (default: 25, 0 = unlimited)\n` +
          `    --filter <text>                    - Filter new vendor models by substring\n` +
          `    --all                              - Also probe endpoints without configured API keys\n\n` +
          `4) Vendor Endpoints:\n` +
          `• /model endpoint list                 - Show configured endpoints & key/sync status\n` +
          `• /model endpoint add <name> <type> [baseURL] [--api-key-config <k>] [--discovery-url <u>] [--limit N] [--filter q] [--local] [--no-sync]\n` +
          `• /model endpoint remove <name> [--force]\n\n` +
          `5) Custom Models & Manual Pipeline Overrides:\n` +
          `• /model add <id> <ep> <modelName> [ctx] [fb] [--tier N --tpm N --no-sys --local]\n` +
          `• /model set <id> <key> <value>        - Override specs/capabilities (protected from sync)\n` +
          `    Common keys: capabilities.tpmLimit, capabilities.supportsSystemInstruction, capabilities.timeoutMs, capabilities.capacityClass, pricing.inputPer1M, tier, temperature, contextWindow\n` +
          `• /model remove <id>                   - Delete registered model\n` +
          `• /model pipeline [<n>]                - 3-stage Plan→Work→Verify pipeline only\n` +
          `• /model role <plan|work|verify> <id> | /model specialize <task> <id>\n` +
          `• /model preset [<n>]                  - Same quick preset menu as /setup 1\n\n` +
          `💡 Distinction: /model auto assigns default+stages+specialized from live models; /model pipeline updates only the 3-stage pipeline; /model preset & /setup 1 open the same preset menu.\n` +
          `💡 Tip: Equivalent CLI usage -> brain model routing | brain model auto balanced | brain model sync --dry-run`,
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
        output: `=== 🤖 AI Model List (Switch quickly by number) ===\n${listText}\n\n` +
          `Tags: [custom]=user-added | [synced]=vendor-sync | [unverified]=not probed yet | [unavail]=account/key unavailable | [non-chat]=not chat-capable | [incompat]=probe/schema error | [OPEN]/[HALF_OPEN]=circuit breaker\n\n` +
          `👉 Switch by number: /model <number> (e.g., /model 2)\n` +
          `👉 Inspect routing & auto-assign: /model routing | /model auto [balanced|economy|flagship|local]\n` +
          `👉 Inspect/reset runtime health: /model health [reset [id]]\n` +
          `👉 Sync live vendor catalogs: /model sync [vendor] [--dry-run] [--no-probe] [--probe-limit N] [--no-add-new] [--prune] [--limit N] [--filter text]\n` +
          `👉 Manage vendor endpoints: /model endpoint [list|add <name> <type> [baseURL]|remove <name>]\n` +
          `👉 Register custom model: /model add <id> <endpoint> <modelName> [contextWindow] [fallback] [--tpm N --timeout MS --no-sys]\n` +
          `👉 Update model settings/capabilities: /model set <id> <key> <value> (keys: capabilities.tpmLimit, capabilities.timeoutMs, capabilities.supportsSystemInstruction, pricing.inputPer1M, tier, temperature)`,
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
        output: `=== 🩺 Model Runtime Health (${interesting.length} flagged / ${rows.length} total) ===\n${body}\n\n👉 Reset: /model health reset [modelId]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'routing' || sub === 'route' || sub === 'routes') {
      const action = (args[1] || '').toLowerCase();
      if (action === 'auto') {
        const toggle = (args[2] || '').toLowerCase();
        if (toggle !== 'on' && toggle !== 'off') {
          return {
            output: `Usage: /model routing auto <on|off>\nCurrent auto-specialized routing: ${modelManager.isAutoSpecializedEnabled() ? 'ON' : 'OFF'}`,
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
          output: `❌ Auto routing failed: ${err?.message || err}`,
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
          output: `❌ Vendor sync failed: ${err?.message || err}`,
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
          return { output: 'No model endpoints configured.', stats: { apiCalls: 0, tokens: 0 } };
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
          output: `=== 🌐 Model Vendor Endpoints ===\n${rows}\n\n` +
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
            output: `Usage: /model endpoint add <name> <type> [baseURL] [--api-key-config <key>] [--discovery-url <url>] [--limit N] [--filter <text>] [--local] [--no-sync] [--description <text>]`,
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
          return { output: `❌ Failed to save endpoint: ${err?.message || err}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      if (action === 'remove' || action === 'rm' || action === 'delete' || action === 'del') {
        const name = args[2];
        if (!name) {
          return { output: 'Usage: /model endpoint remove <name> [--force]', stats: { apiCalls: 0, tokens: 0 } };
        }
        try {
          const force = Boolean(flags.force || flags.f);
          const res = modelManager.removeEndpoint(name, { force });
          return {
            output: `🗑️ Endpoint [${res.removed}] removed${res.removedModels.length > 0 ? ` along with ${res.removedModels.length} model(s)` : ''}.`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        } catch (err: any) {
          return { output: `❌ Failed to remove endpoint: ${err?.message || err}`, stats: { apiCalls: 0, tokens: 0 } };
        }
      }

      return {
        output: `Unknown endpoint action '${action}'. Use: /model endpoint [list|add|remove]`,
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
        return { output: `✅ Active model switched to [${idx + 1}] '${target}'.`, stats: { apiCalls: 0, tokens: 0 } };
      } else {
        return { output: `❌ Invalid model number: ${sub} (choose 1..${allModelIds.length})`, stats: { apiCalls: 0, tokens: 0 } };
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
        return { output: `❌ Pipeline configuration failed: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'role') {
      const roleTarget = args[1];
      const targetModel = args[2];
      if (!roleTarget || !targetModel) {
        return {
          output: `Usage: /model role <plan|work|verify> <modelId>\nExample: /model role plan gemini-2.5-pro\nCurrent Pipeline: /model pipeline`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const res = modelManager.setStageModel(roleTarget, targetModel);
        return {
          output: `✅ [Role Model Updated] Role '${res.stage}' assigned model '${res.modelId}'.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Role model assignment failed: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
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
          output: `=== 🎯 Specialized Task Models ===\n` +
            `Auto Heuristic Detection: ${autoEnabled ? 'ON (/model routing auto off to use explicit [tag] & image attachments only)' : 'OFF (explicit [tag] & image attachments only)'}\n\n` +
            `${rows}\n\n` +
            `👉 Configure manually: /model specialize <task> <modelId>\n` +
            `👉 Auto-assign all roles by capability: /model auto [balanced|economy|flagship|local]\n` +
            `Example: /model specialize image gemini-2.5-flash\n` +
            `Example: /model specialize coding claude-3-7-sonnet`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (!targetModel) {
        return {
          output: `Usage: /model specialize <image|coding|reasoning|fast|blender> <modelId>\nCheck current specialized models: /model specialize`,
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
        return { output: `❌ Failed to set specialized model: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'use') {
      const target = args[1];
      if (!target) return { output: 'Usage: /model use <modelId>', stats: { apiCalls: 0, tokens: 0 } };
      if (!allModelIds.includes(target)) {
        return { output: `❌ Unregistered model: ${target}\nAvailable models: [${allModelIds.join(', ')}]`, stats: { apiCalls: 0, tokens: 0 } };
      }
      modelManager.setActiveModel(target);
      if (!session.context) session.context = {};
      session.context.model = target;
      session.context.activeModel = target;
      session.context.modelPinExplicit = true;
      return { output: `✅ Active model switched to '${target}'.`, stats: { apiCalls: 0, tokens: 0 } };
    }

    if (sub === 'default') {
      const target = args[1];
      if (!target) return { output: `Current default model: [${defaultId}]\nUsage: /model default <modelId>`, stats: { apiCalls: 0, tokens: 0 } };
      try {
        modelManager.setDefaultModel(target);
        return { output: `✅ System default model permanently set to '${target}'.`, stats: { apiCalls: 0, tokens: 0 } };
      } catch (err: any) {
        return { output: `❌ Failed to set default model: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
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
        return { output: `❌ Failed to register model: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'set') {
      const target = args[1];
      const key = args[2];
      const rawVal = args.slice(3).join(' ');
      if (!target || !key || !rawVal) {
        return {
          output: `Usage: /model set <modelId> <key> <value>\n` +
            `Example: /model set gemma-4-26b capabilities.tpmLimit 20000\n` +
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
        return { output: `❌ Failed to update model settings: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'remove' || sub === 'rm' || sub === 'delete' || sub === 'del') {
      const target = args[1];
      if (!target) return { output: 'Usage: /model remove <modelId>', stats: { apiCalls: 0, tokens: 0 } };
      try {
        modelManager.removeModel(target);
        return { output: `🗑️ Model [${target}] permanently removed from the registry.`, stats: { apiCalls: 0, tokens: 0 } };
      } catch (err: any) {
        return { output: `❌ Failed to remove model: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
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
        output: `✅ Active model switched to '${target}'.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } else {
      return {
        output: `❌ Unregistered model: ${target}\nAvailable models: [${allModelIds.join(', ')}]`,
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
