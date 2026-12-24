import { cliLabel, cliMessage } from './locale-messages.js';
// src/commands/system.ts
// System & Configuration Slash Commands: /setup, /config, /clear, /help

import os from 'os';
import config from '../infra/config/index.js';
import PATHS, { isBrainHomeOverridden, isDataDirOverridden } from '../infra/paths.js';
import {
  applySelfSetting,
  getSelfConfigHistory,
  getSettingDescriptor,
  listSettingSchemas,
  revertSelfSetting,
} from '../infra/config/self-registry.js';
import modelManager from '../models/index.js';
import contextManager from '../core/context/context.js';
import stateManager from '../infra/state/index.js';
import { verifyGatewayConnection } from '../cli/gateway-wizard.js';
import { commandRegistry } from './registry.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';
import { PACKAGE_VERSION } from '../infra/version.js';

export const setupHandler: SlashCommandHandler = {
  name: 'setup',
  description: 'Quick setup wizard (one-click configuration for models, pipeline, API keys, and profiles)',
  category: 'system',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const step = args[0];
    const session = ctx.session;
    const runner = ctx.runner;

    if (!step) {
      return {
        output: `=== ⚙️ Brain Setup Wizard ===\n` +
          `Select an option number to configure your agent harness:\n\n` +
          `[1] 🤖 AI Model Selection & 3-Stage Pipeline\n` +
          `[2] 🔑 API Key Status & Setup\n` +
          `[3] 👤 Agent Profile Switching\n` +
          `[4] 📋 Autonomous Planning Mode (Plan Mode)\n` +
          `[5] 🎯 Task-Specialized Models (Coding/Vision/Reasoning)\n` +
          `[6] 🛠️ Advanced Developer Settings\n` +
          `[7] 📄 .env Environment Variables & Onboarding (/env)\n` +
          `[8] 🤖 24/7 Messaging Gateway Wizard (Telegram / Slack / Discord)\n` +
          `[9] 💾 Storage & Drive Paths (BRAIN_HOME / BRAIN_DATA_DIR / BRAIN_WORKSPACE)\n\n` +
          `👉 Usage: /setup <number> (e.g. /setup 1) | Interactive onboarding: brain init | Gateway wizard: brain gateway setup`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (step === '1') {
      const choice = args[1];
      const pipePresets = modelManager.getPipelinePresets ? modelManager.getPipelinePresets() : [];
      const singlePresets = modelManager.getPresets ? modelManager.getPresets() : [];

      if (!choice) {
        const pipeRows = pipePresets.map((p, idx) => `  [${idx + 1}] ${p.name.padEnd(16)}: ${p.desc}`).join('\n');
        const singleRows = singlePresets.map((p, idx) => `  [${pipePresets.length + idx + 1}] ${p.name.padEnd(26)}: ${p.desc}`).join('\n');

        return {
          output: `=== 🚀 AI Models & 3-Stage Pipeline Setup ===\n` +
            `[A] 🏗️ 3-Stage Collaborative Pipeline Presets (Plan ➡️ Work ➡️ Verify) [Recommended]\n${pipeRows}\n\n` +
            `[B] 🤖 Single AI Model Presets\n${singleRows}\n\n` +
            `[C] 🛠️ [${pipePresets.length + singlePresets.length + 1}] Manual Custom Model Registration (/model add)\n\n` +
            `👉 Apply: /setup 1 <number> (e.g. /setup 1 1 to immediately apply 3-stage balanced pipeline)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const num = parseInt(choice, 10);
      // 1..pipePresets.length : Pipeline Presets
      if (num >= 1 && num <= pipePresets.length) {
        const applied = modelManager.applyPipelinePreset(num);
        const newStages = modelManager.getStageModels();
        if (!session.context) session.context = {};
        session.context.model = newStages.worker;
        delete session.context.modelPinExplicit;
        session.context.activeModel = newStages.worker;

        return {
          output: `✅ [3-Stage Pipeline Configured] '${applied.name}' preset active!\n` +
            `• 📋 [Stage 1] Plan (Planner):    ${newStages.planner}\n` +
            `• 🔨 [Stage 2] Work (Worker):     ${newStages.worker}\n` +
            `• 🔍 [Stage 3] Verify (Verifier): ${newStages.verifier}\n\n` +
            `💡 When executing plan mode (/plan <task> or [Plan] <task>), the 3 models collaborate to generate validated results.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      // Single Presets
      const singleIdx = num - pipePresets.length;
      if (singleIdx >= 1 && singleIdx <= singlePresets.length) {
        const res = modelManager.applyPreset(singleIdx);
        if (!session.context) session.context = {};
        session.context.model = res.preset.id;
        delete session.context.modelPinExplicit;
        session.context.activeModel = res.preset.id;

        let keyNotice = '';
        if (!res.hasKey) {
          keyNotice = `\n\n⚠️ Notice: ${res.preset.apiKeyEnv} is not configured yet.\n👉 Set key: /key ${res.preset.apiKeyProvider} <YOUR_API_KEY> (or /setup 2)`;
        }

        return {
          output: `✅ [Single Model Configured] '${res.preset.name}' is now set as the active AI model!${keyNotice}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (choice === String(pipePresets.length + singlePresets.length + 1) || choice === 'custom') {
        return {
          output: `=== 🛠️ Manual Custom Model Registration ===\n` +
            `Usage: /model add <id> <endpoint> <modelName> [contextWindow]\n` +
            `Example: /model add my-model openrouter meta-llama/llama-3.3-70b-instruct 128000`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const res = modelManager.applyPreset(choice);
        if (!session.context) session.context = {};
        session.context.model = res.preset.id;
        delete session.context.modelPinExplicit;
        session.context.activeModel = res.preset.id;
        return {
          output: `✅ [Setup Complete] Model '${res.preset.name}' activated!`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Failed to apply preset: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (step === '2') {
      return runner.handleSlashCommand(session, args[1] ? `/key ${args.slice(1).join(' ')}` : '/key');
    }

    if (step === '3') {
      return runner.handleSlashCommand(session, args[1] ? `/profile ${args[1]}` : '/profile');
    }

    if (step === '4') {
      const sub = (args[1] || '').toLowerCase();
      if (sub === '1' || sub === 'on') {
        return runner.handleSlashCommand(session, '/plan on');
      }
      if (sub === '2' || sub === 'off') {
        return runner.handleSlashCommand(session, '/plan off');
      }
      const isPlan = Boolean(session.context?.activeTask);
      return {
        output: `=== 📋 Autonomous Planning Mode (Plan Mode) ===\n` +
          `Current status: ${isPlan ? '🟢 Active (ON)' : '⚪ Inactive (OFF)'}\n\n` +
          `[1] Enable Plan Mode (/setup 4 1 or /plan on)\n` +
          `    - Plan complex tasks step-by-step and execute after approval\n` +
          `[2] Disable Plan Mode (/setup 4 2 or /plan off)\n` +
          `    - Execute instructions directly and rapidly\n\n` +
          `💡 Tip: Even without enabling the flag, prefixing a prompt with '/plan <task>' or '[Plan] <task>' activates Plan Mode for that turn.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (step === '5') {
      return runner.handleSlashCommand(session, args[1] ? `/model specialize ${args.slice(1).join(' ')}` : '/model specialize');
    }

    if (step === '6') {
      return {
        output: `=== 🛠️ Advanced Developer Settings (Custom Options) ===\n` +
          `Commands for developers to customize beyond the default presets:\n\n` +
          `• Sync vendor specs:/model sync [vendor] [--dry-run] [--no-add-new] [--prune]\n` +
          `• Manage endpoints: /model endpoint [list|add <name> <type> [baseURL]|remove <name>]\n` +
          `• Register model:   /model add <id> <endpoint> <modelName> [contextWindow]\n` +
          `• Remove model:     /model remove <id>\n` +
          `• Model info:       /model info <id>\n` +
          `• Get config:       /config get <key>\n` +
          `• Set config:       /config set <key> <value>\n` +
          `• List all config:  /config list\n` +
          `• Set .env var:     /env set <KEY> <VALUE>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (step === '7' || step === 'env') {
      return runner.handleSlashCommand(session, args[1] ? `/env ${args.slice(1).join(' ')}` : '/env');
    }

    if (step === '8' || step === 'gateway' || step === 'gw') {
      const gwCfg: any = config.get('gateway') || {};
      const tgReady = Boolean(gwCfg.telegram?.botToken);
      const slackReady = Boolean(gwCfg.slack?.botToken);
      const discordReady = Boolean(gwCfg.discord?.botToken);
      const lines = [
        '=== 🤖 24/7 Messaging Gateway Setup ===',
        `• Telegram : ${tgReady ? `✅ Configured (session: telegram-${gwCfg.telegram?.chatId || '<chatId>'})` : '⚪ Not configured'}`,
        `• Slack    : ${slackReady ? `✅ Configured (${gwCfg.slack?.appToken ? 'Socket Mode' : 'REST'}, session: slack-${gwCfg.slack?.defaultChannelId || '<channelId>'})` : '⚪ Not configured'}`,
        `• Discord  : ${discordReady ? `✅ Configured (session: discord-${gwCfg.discord?.defaultChannelId || '<channelId>'})` : '⚪ Not configured'}`,
      ];

      const subArg = (args[1] || '').toLowerCase();
      if (subArg === 'test' || subArg === 'verify') {
        lines.push('', '🔎 Live connection verification results:');
        for (const p of ['telegram', 'slack', 'discord'] as const) {
          const res = await verifyGatewayConnection(p);
          lines.push(`  • ${p}: ${res.ok ? '✅' : '⚪'} ${res.detail}`);
        }
      }

      lines.push(
        '',
        '🧙 Interactive Gateway Wizard (Terminal):',
        '  • brain gateway setup                  (Unified Telegram / Slack / Discord wizard)',
        '  • brain gateway setup --platform slack (Configure a specific platform directly)',
        '  • brain gateway start                  (Start background daemon)',
        '',
        '⚡ Quick .env key configuration in current session:',
        '  • /env set TELEGRAM_BOT_TOKEN=<token> TELEGRAM_CHAT_ID=<id>',
        '  • /env set SLACK_BOT_TOKEN=xoxb-... SLACK_APP_TOKEN=xapp-... SLACK_CHANNEL_ID=C...',
        '  • /env set DISCORD_BOT_TOKEN=<token> DISCORD_CHANNEL_ID=<id>',
        '  • /setup 8 verify                      (Verify currently configured bot tokens)'
      );
      return {
        output: lines.join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (step === '9' || step === 'storage' || step === 'paths' || step === 'path') {
      const lines = [
        '=== 💾 Storage & Drive Paths ===',
        `• BRAIN_HOME      : ${PATHS.userHome} (${isBrainHomeOverridden() ? 'OS env override' : 'default ~/.brain'})`,
        `• BRAIN_DATA_DIR  : ${PATHS.data} (${isDataDirOverridden() ? 'override' : 'default <home>/data'})`,
        `• BRAIN_WORKSPACE : ${config.get('paths.workspace', PATHS.workspace)}`,
        `• Temp (TMP/TEMP) : ${os.tmpdir()}`,
        '',
        '👉 How to customize (any drive, e.g. E:\\.brain):',
        '  • Relocate data/ only     : /env set BRAIN_DATA_DIR=E:\\brain-data   (restart to apply)',
        '  • Relocate workspace only : /env set BRAIN_WORKSPACE=E:\\workspace',
        '  • Relocate entire home    : Set OS env BRAIN_HOME=E:\\.brain (or installer -BrainHome / --brain-home)',
        '  • Interactive wizard      : brain init',
      ];
      return {
        output: lines.join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return { output: `Unknown setup option: ${step}\nType /setup to view the menu.`, stats: { apiCalls: 0, tokens: 0 } };
  },
};

export const envHandler: SlashCommandHandler = {
  name: 'env',
  aliases: ['dotenv'],
  description: 'Inspect, configure, and onboard .env environment variables (/env [list|set|unset|init|path])',
  category: 'system',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'init' || sub === 'template') {
      const envPath = config.ensureEnvTemplate();
      return {
        output: `✅ [.env Template Ready]\n` +
          `• File Path: ${envPath}\n\n` +
          `👉 Quick Setup Steps:\n` +
          `  1. Run terminal interactive wizard: brain init (or brain env wizard)\n` +
          `  2. Set key directly in CLI:       /env set GEMINI_API_KEY <YOUR_API_KEY>\n` +
          `  3. Configure in Web Dashboard:     Run 'brain serve' and click [⚙️ Settings (.env)]`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'path') {
      const status = config.getEnvStatus(true);
      return {
        output: `=== 📂 .env Configuration File Path & Precedence ===\n` +
          `• Active .env Path: ${status.envPath} (${status.exists ? 'Exists' : 'Not created — run /env init to create'})\n\n` +
          `[Loading Strategy (Global Home)]\n` +
          `  • Single global home: ~/.brain/.env (or $BRAIN_HOME/.env)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'set') {
      const envKey = args[1];
      const envVal = args.slice(2).join(' ');
      if (!envKey || envVal === undefined || envVal === '') {
        return {
          output: `Usage: /env set <KEY> <VALUE>\n` +
            `Examples:\n` +
            `  • /env set GEMINI_API_KEY AIzaSy...\n` +
            `  • /env set OPENROUTER_API_KEY sk-or-...\n` +
            `  • /env set PORT 3199\n` +
            `  • /env set TELEGRAM_BOT_TOKEN 123456:ABC...`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = config.setEnvVariable(envKey, envVal);
        return {
          output: `✅ [.env Saved & Applied]\n` +
            `• Variable: ${res.key}\n` +
            `• Value:    ${res.maskedValue}\n` +
            `• File:     ${res.envPath}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Failed to set .env variable: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'unset' || sub === 'delete' || sub === 'remove' || sub === 'clear') {
      const envKey = args[1];
      if (!envKey) {
        return { output: `Usage: /env unset <KEY> (e.g., /env unset OPENAI_API_KEY)`, stats: { apiCalls: 0, tokens: 0 } };
      }
      config.unsetEnvVariable(envKey);
      return {
        output: `🗑️ Environment variable '${envKey.toUpperCase()}' removed from .env and runtime.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // Default: /env or /env list or /env status
    const status = config.getEnvStatus(true);
    const renderGroup = (cat: string, title: string) => {
      const items = status.variables.filter((v) => v.category === cat);
      if (items.length === 0) return '';
      const rows = items.map((item) => {
        const badge = item.isSet ? `✅ ${item.value}` : (item.defaultValue ? `⚪ Not set (default: ${item.defaultValue})` : '❌ Not set');
        return `  • ${item.key.padEnd(24)} : ${badge.padEnd(26)} | ${item.label}`;
      }).join('\n');
      return `[${title}]\n${rows}\n\n`;
    };

    const onboardingBanner = status.needsOnboarding
      ? `⚠️ [Onboarding Needed] No AI provider API keys are currently configured!\n` +
        `   👉 Quickest setup: '/env set GEMINI_API_KEY <key>' or run 'brain init' in your terminal\n\n`
      : `🟢 [Ready] At least one AI provider API key is active.\n\n`;

    return {
      output: `=== 📄 Brain .env Environment Variables ===\n` +
        `📂 Active .env Path: ${status.envPath}\n` +
        onboardingBanner +
        renderGroup('providers', '1. 🔑 AI Model Provider API Keys') +
        renderGroup('gateway', '2. 🤖 24/7 Autonomous Assistant & Gateway') +
        renderGroup('server', '3. 🌐 Web Server & Agent Backend') +
        renderGroup('custom', '4. 🧩 Custom Environment Variables') +
        `👉 Commands:\n` +
        `  • Set/update variable: /env set <KEY> <VALUE> (e.g., /env set GEMINI_API_KEY AIza...)\n` +
        `  • Remove variable:     /env unset <KEY>\n` +
        `  • Initialize template: /env init\n` +
        `  • Interactive wizard:  Run 'brain init' or 'brain env wizard' in your terminal`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const configHandler: SlashCommandHandler = {
  name: 'config',
  description: 'View and persist harness configuration (/config list|get|set|schema|history|revert|key)',
  category: 'system',
  async execute(args: string[], ctx?: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'list') {
      const masked = config.getAll(true);
      const keysSummary = Object.entries(masked.keys || {})
        .map(([p, k]) => `  • ${p.padEnd(12)}: ${k ? k : '(Not set)'}`)
        .join('\n');
      return {
        output: `=== Brain System & User Configuration ===\n` +
          `💡 Type '/setup' for a guided numbered setup menu.\n` +
          `• Settings Overlay: ${config.getSettingsFilePath()}\n\n` +
          `[Default Runtime Settings]\n` +
          `• Default Profile:  ${masked.default?.profile || 'developer'} (${config.getValueSource('default.profile')})\n` +
          `• Default Model:    ${masked.default?.model || modelManager.defaultModelId} (${config.getValueSource('default.model')})\n` +
          `• Default Role:     ${masked.default?.role || masked.default?.profile || 'developer'}\n` +
          `• Default Template: ${masked.default?.template || 'code-edit'} (${config.getValueSource('default.template')})\n` +
          `• Locale / LogLevel:${masked.system?.locale || 'en'} / ${masked.system?.logLevel || 'info'}\n\n` +
          `[API Key Status (.env)]\n${keysSummary}\n\n` +
          `Usage:\n` +
          `• Schema list:  /config schema [prefix]\n` +
          `• Get value:    /config get <key>\n` +
          `• Set (saved):  /config set <key> <value> [--temp] [--dry-run]\n` +
          `• History:      /config history [limit]\n` +
          `• Revert:       /config revert [changeId]\n` +
          `• Set API key:  /key <number|name> <apiKey>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'schema') {
      const prefix = args[1];
      const schemas = await listSettingSchemas(prefix);
      if (schemas.length === 0) {
        return { output: `ℹ️ No controllable settings matching '${prefix || ''}'.`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const rows = schemas.map(
        (s) => `• \`${s.key}\` = ${JSON.stringify(s.currentValue)} (${s.source}, Tier ${s.riskTier}, ${s.valueType}${s.allowedValues ? ` [${s.allowedValues.join('|')}]` : ''})\n   └ ${s.description}`
      );
      return {
        output: `=== 🎛️ Controllable Settings (${schemas.length}) ===\n${rows.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'history') {
      const limit = Number(args[1]) || 10;
      const items = getSelfConfigHistory(limit);
      if (items.length === 0) {
        return { output: 'ℹ️ No configuration changes recorded yet.', stats: { apiCalls: 0, tokens: 0 } };
      }
      const rows = items.map(
        (e) => `• [${e.changeId}]${e.reverted ? ' (reverted)' : ''} ${e.key}: ${JSON.stringify(e.oldValue)} -> ${JSON.stringify(e.newValue)} (${e.persistence}, ${e.timestamp.slice(0, 19)})`
      );
      return {
        output: `=== 🕘 Config Change History (${items.length}) ===\n${rows.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'revert') {
      const changeId = args[1]?.trim() || undefined;
      const res = await revertSelfSetting(changeId, {
        actor: 'user',
        session: ctx?.session,
        sessionId: ctx?.session?.sessionId,
      });
      return {
        output: res.success ? `↩️ ${res.message}` : `❌ ${res.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'get') {
      const key = args[1];
      if (!key) return { output: 'Usage: /config get <key>', stats: { apiCalls: 0, tokens: 0 } };
      const val = config.get(key);
      const source = config.getValueSource(key);
      return {
        output: `• [Config] ${key} = ${val !== undefined ? (typeof val === 'object' ? JSON.stringify(val) : String(val)) : '(undefined)'} (source: ${source})`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'set') {
      const key = args[1];
      const tempFlag = args.includes('--temp') || Boolean(ctx?.flags?.temp);
      const dryRun = args.includes('--dry-run') || Boolean(ctx?.flags?.dryRun);
      const filteredValArgs = args.slice(2).filter((a) => a !== '--temp' && a !== '--dry-run');
      const valRaw = filteredValArgs.join(' ');
      if (!key || filteredValArgs.length === 0) {
        return { output: 'Usage: /config set <key> <value> [--temp] [--dry-run]', stats: { apiCalls: 0, tokens: 0 } };
      }
      let parsed: any = valRaw;
      try { parsed = JSON.parse(valRaw); } catch (_) {}

      // Route known controllable keys through SelfConfigRegistry (Zod validation + audit + rollback ID + persistence).
      if (getSettingDescriptor(key)) {
        const res = await applySelfSetting({
          key,
          value: parsed,
          dryRun,
          persist: !tempFlag,
          actor: 'user',
          session: ctx?.session,
          sessionId: ctx?.session?.sessionId,
        });
        return {
          output: res.success ? `✅ ${res.message}` : `❌ ${res.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (tempFlag) {
        config.set(key, parsed);
        if (key === 'default.model') {
          try { modelManager.setDefaultModel(String(parsed)); } catch (_) {}
        }
        return {
          output: `✅ Config [${key}] applied temporarily at runtime as '${valRaw}' (--temp).`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (dryRun) {
        return {
          output: `🔍 [Dry-Run] Would persist '${key}' = ${JSON.stringify(parsed)} to ${config.getSettingsFilePath()}.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const saved = config.setPersistent(key, parsed);
      if (key === 'default.model') {
        try { modelManager.setDefaultModel(String(parsed)); } catch (_) {}
      }
      return {
        output: `✅ Config [${key}] persisted to ${saved.filePath} as '${valRaw}'.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'key') {
      const provider = args[1];
      const keyVal = args[2];
      if (!provider || !keyVal) {
        return {
          output: `Usage: /config key <provider> <apiKey>\nSupported providers: [gemini, openai, openrouter, anthropic, nvidia, telegram]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = config.setApiKey(provider, keyVal);
        return {
          output: `✅ [API Key Saved] Provider '${res.provider}' key persisted to .env (${res.envKey}) and models re-initialized.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Failed to set API key: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    return {
      output: `Unknown /config subcommand '${sub}'. Usage: /config [list|get|set|schema|history|revert|key]`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const clearHandler: SlashCommandHandler = {
  name: 'clear',
  description: 'Clear current session history and context memory',
  category: 'system',
  async execute(_args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    ctx.session.history = [];
    contextManager.reset(ctx.session);
    return {
      output: `✨ Session history and context memory cleared.`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const helpHandler: SlashCommandHandler = {
  name: 'help',
  aliases: ['?'],
  description: 'Display all available slash commands & guide (/help [command])',
  category: 'system',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const rawTarget = (args?.[0] || '').trim().replace(/^\/+/, '').toLowerCase();
    if (rawTarget) {
      const handler = commandRegistry.get(rawTarget);
      if (!handler) {
        return {
          output: cliMessage("❓ 알 수 없는 명령: /{0}\n전체 명령은 /help에서 확인하세요.")`❓ Unknown command: /${rawTarget}\nType /help to view all available commands.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (handler.name === 'doll' || handler.name === 'model' || handler.name === 'update' || handler.name === 'backup' || handler.name === 'rsi') {
        return handler.execute(['help'], ctx);
      }
      const aliasText = handler.aliases?.length ? ` (${cliLabel("aliases", "별칭")}: ${handler.aliases.map((a: string) => `/${a}`).join(', ')})` : '';
      const usageText = handler.usage ? `\n• ${cliLabel("Usage", "사용법")}: /${handler.name} ${handler.usage}` : '';
      return {
        output:
          cliMessage("=== 📘 명령: /{0}{1} ===\n")`=== 📘 Command: /${handler.name}${aliasText} ===\n` +
          cliMessage("• 분류: {0}{1}\n")`• Category: ${handler.category || 'general'}${usageText}\n` +
          cliMessage("• 설명: {0}")`• Description: ${handler.description}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return {
      output: cliMessage("=== 🧠 Brain 에이전트 CLI 명령 및 안내 (v{0}) ===\n\n")`=== 🧠 Brain Agent CLI Commands & Guide (v${PACKAGE_VERSION}) ===\n\n` +
        cliMessage("[1. ⚙️ 빠른 설정 및 모드 (권장)]\n")`[1. ⚙️ Quick Setup & Modes (Recommended)]\n` +
        cliMessage("  • /setup              - 빠른 설정 마법사: 3단계 파이프라인, 모델, 키, 게이트웨이\n")`  • /setup              - Quick setup wizard: 3-stage pipeline, models, keys, gateways\n` +
        cliMessage("  • /init               - 세션 상태 및 컨텍스트 캐시 초기화\n")`  • /init               - Re-initialize session state and context cache\n` +
        cliMessage("  • /model [list|<no>]  - 등록된 AI 모델 목록 및 활성 모델 전환 (/model 1)\n")`  • /model [list|<no>]  - List registered AI models & switch active model (/model 1)\n` +
        cliMessage("  • /pipeline [<no>] | /model pipeline [<n>] - 3단계 파이프라인(계획 → 실행 → 검증) 확인 및 프리셋 적용\n")`  • /pipeline [<no>] | /model pipeline [<n>] - Inspect 3-stage pipeline (Plan ➡️ Work ➡️ Verify) & apply presets\n` +
        cliMessage("  • /specialize [task] [id] - 특화 작업 모델 확인 또는 지정 (coding, fast, image, blender)\n")`  • /specialize [task] [id] - View or assign specialized task models (coding, fast, image, blender)\n` +
        cliMessage("  • /profile [list|show|create|forge|clone|export|delete|<id>] - 프로필 및 페르소나 관리·생성\n")`  • /profile [list|show|create|forge|clone|export|delete|<id>] - Manage or forge profiles/personas\n` +
        cliMessage("  • /cd <dir> | /pwd | /workspace - 작업 영역 확인 또는 전환\n")`  • /cd <dir> | /pwd | /workspace - Switch or inspect workspace root cleanly\n` +
        cliMessage("  • /key [provider] [k] - API 키 등록 (/key 1 <my-key>)\n")`  • /key [provider] [k] - Configure API key credentials (/key 1 <my-key>)\n` +
        cliMessage("  • /env [list|set|init]- .env 변수 확인 및 설정 (/env set <KEY> <VAL>)\n")`  • /env [list|set|init]- Inspect and configure .env variables (/env set <KEY> <VAL>)\n` +
        cliMessage("  • /plan <objective>   - 3단계 자율 파이프라인 실행 ([Plan] <task>)\n")`  • /plan <objective>   - Execute 3-stage autonomous pipeline ([Plan] <task>)\n` +
        cliMessage("  • /compact [n|prompt] - 이전 대화를 압축하여 토큰 절약 (/compact 2)\n")`  • /compact [n|prompt] - Compact prior dialogue history to conserve token budget (/compact 2)\n` +
        cliMessage("  • /status             - 활성 세션, 3단계 파이프라인, 모델, 메모리 확인\n")`  • /status             - Inspect active session, 3-stage pipeline, active model, and memory\n` +
        cliMessage("  • /clear              - 대화 기록 및 활성 컨텍스트 지우기\n")`  • /clear              - Clear conversation history and active context\n` +
        cliMessage("  • /locale [response] en|ko|auto - 세션 인터페이스 또는 응답 언어 설정\n")`  • /locale [response] en|ko|auto - Set session interface or response language\n` +
        cliMessage("  • /help [command]     - 전체 명령 안내 또는 특정 명령 상세 보기 (/help model, /help doll)\n\n")`  • /help [command]     - Display full command guide or command details (/help model, /help doll)\n\n` +
        cliMessage("[2. 🛠️ 고급 개발자 설정 (사용자 지정)]\n")`[2. 🛠️ Advanced Developer Settings (Custom)]\n` +
        cliMessage("  • /model routing [auto on|off] | /model auto [balanced|economy|flagship|local] - 동적 라우팅 역할 확인 및 자동 배정\n")`  • /model routing [auto on|off] | /model auto [balanced|economy|flagship|local] - Inspect & auto-assign dynamic routing roles\n` +
        cliMessage("  • /model health [reset [id]] - 모델 런타임 상태 및 회로 차단기 확인·초기화\n")`  • /model health [reset [id]] - Inspect or reset runtime model health & circuit breaker state\n` +
        cliMessage("  • /model sync [vendor] [--dry-run|--no-probe|--probe-limit N|--no-add-new|--prune|--limit N|--filter q] - 공급자 모델 사양 동기화\n")`  • /model sync [vendor] [--dry-run|--no-probe|--probe-limit N|--no-add-new|--prune|--limit N|--filter q] - Sync live vendor specs\n` +
        cliMessage("  • /model endpoint [list|add|remove] - 내장 및 사용자 지정 OpenAI 호환 엔드포인트 관리\n")`  • /model endpoint [list|add|remove] - Manage built-in & custom OpenAI-compatible vendor endpoints\n` +
        cliMessage("  • /model role <p|w|v> <id> - 단계별 모델 직접 설정 (plan|work|verify)\n")`  • /model role <p|w|v> <id> - Configure individual stage model manually (plan|work|verify)\n` +
        cliMessage("  • /model preset [<no>]- 권장 AI 모델 프리셋 적용\n")`  • /model preset [<no>]- Apply recommended dynamic AI model preset\n` +
        cliMessage("  • /model add|set|remove|default|info - 사용자 지정 모델 및 성능 설정 관리\n")`  • /model add|set|remove|default|info - Dynamic custom models & capability overrides\n` +
        cliMessage("  • /config [list|get|set]- 런타임 설정 확인 및 변경\n")`  • /config [list|get|set]- View and mutate runtime configuration directly\n` +
        cliMessage("  • /doctor [--fix] | /sandbox | /budget | /mcp - 진단(자동 수정), 샌드박스, USD 예산 및 MCP 도구\n")`  • /doctor [--fix] | /sandbox | /budget | /mcp - Diagnostics (+ auto-fix), sandbox, USD budget & MCP tools\n` +
        cliMessage("  • /plugin [list|create|load|reload|unload] - 런타임 플러그인 관리 및 생성\n")`  • /plugin [list|create|load|reload|unload] - Manage & scaffold runtime plugins\n` +
        cliMessage("  • /update [status|plan|check|apply|sync] - 업데이트 확인, 런타임 업그레이드(apply), ~/.brain 병합(sync)\n")`  • /update [status|plan|check|apply|sync] - Check updates, upgrade runtime (apply), or merge ~/.brain only (sync)\n` +
        cliMessage("  • /backup [create|list|verify|storage|clean] - 단일 .tar.gz 백업 (.env 제외)\n\n")`  • /backup [create|list|verify|storage|clean] - Single .tar.gz backups (.env excluded)\n\n` +
        cliMessage("[3. 세션 및 메모리 관리]\n")`[3. Session & Memory Management]\n` +
        cliMessage("  • /session [list|<id>|delete <id>] | /rewind [diff|<id>] - 세션 및 git 체크포인트\n")`  • /session [list|<id>|delete <id>] | /rewind [diff|<id>] - Sessions & git checkpoints\n` +
        cliMessage("  • /doll [help|status|on|off|traits|beliefs|drives|journal|heartbeat|evolve|history|rollback|export|channel|density] - 자율 Doll 정체성 (Aria)\n")`  • /doll [help|status|on|off|traits|beliefs|drives|journal|heartbeat|evolve|history|rollback|export|channel|density] - Autonomous Doll identity (Aria)\n` +
        cliMessage("  • /scene <text> | /persona [...]   - 캐릭터 장면 및 동반자 설정\n")`  • /scene <text> | /persona [...]   - Dynamic character scene & companion controls\n` +
        cliMessage("  • /memory [atoms|policy|timeline|probe|snapshot] - 장기 메모리, MemoryAtoms, 정책 및 백업 확인·편집\n")`  • /memory [atoms|policy|timeline|probe|snapshot] - Inspect/edit LTM, MemoryAtoms, policy & backups\n` +
        cliMessage("  • /remember <rule> | /forget <kw>  - 장기 규칙 추가·제거\n")`  • /remember <rule> | /forget <kw>  - Add or remove persistent long-term rules\n` +
        cliMessage("  • /ingest [status|scan|<file|url>] - 파일, URL 또는 .brain/inbox를 MemoryAtoms에 수집\n")`  • /ingest [status|scan|<file|url>] - Absorb files, URLs, or .brain/inbox into MemoryAtoms\n` +
        cliMessage("  • /chronicle [list|add|reflect]    - 에이전트 기록 및 성찰\n")`  • /chronicle [list|add|reflect]    - Agent autobiographical chronicle and reflections\n` +
        cliMessage("  • /skills [show|create|validate|install|uninstall|list-modified] - 스킬 탐색, 작성, 비교, 설치\n\n")`  • /skills [show|create|validate|install|uninstall|list-modified] - Explore, author, diff & install skills\n\n` +
        cliMessage("[4. 24/7 자율 비서 및 고급 제어]\n")`[4. 24/7 Autonomous Assistant & Advanced Controls]\n` +
        cliMessage("  • /tasks [all|pending|running|completed|failed|cancelled] - 백그라운드 작업 대기열 확인\n")`  • /tasks [all|pending|running|completed|failed|cancelled] - Inspect 24/7 background task queue\n` +
        cliMessage("  • /task <title> | <prompt> [--wt]  - 백그라운드 작업 제출 (격리된 worktree 선택 가능)\n")`  • /task <title> | <prompt> [--wt]  - Submit background task (optional isolated worktree)\n` +
        cliMessage("  • /worktree [list|diff|merge|prune]- 격리된 git worktree 관리 (/wt)\n")`  • /worktree [list|diff|merge|prune]- Manage isolated git worktrees (/wt)\n` +
        cliMessage("  • /council [--profiles=a,b] [--rounds=n] [--wt] <topic> - 다중 프로필 인계 또는 토론\n")`  • /council [--profiles=a,b] [--rounds=n] [--wt] <topic> - Multi-profile handoff or roundtable\n` +
        cliMessage("  • /cron [list|add|remove|pause|resume|run] - 반복 작업 예약 (--deliver telegram|slack|discord)\n")`  • /cron [list|add|remove|pause|resume|run] - Schedule recurring cronjobs (--deliver telegram|slack|discord)\n` +
        cliMessage("  • /recipe [list|run <name>]        - 내장 자동화 레시피 실행\n")`  • /recipe [list|run <name>]        - Execute built-in automation recipes\n` +
        cliMessage("  • /logs [stats|tail|errors|clean|sensor|audit] - 텔레메트리, 감사 로그, 능동 센서 확인\n")`  • /logs [stats|tail|errors|clean|sensor|audit] - Inspect telemetry, audit logs & proactive sensor\n` +
        cliMessage("  • /rsi [status|list [all]|show <no|id>|promote|reject|reconcile|help] - 자체 진단 및 번호별 제안\n")`  • /rsi [status|list [all]|show <no|id>|promote|reject|reconcile|help] - Self-diagnostics & numbered proposals\n` +
        cliMessage("  • /briefing | /goal <objective>    - 브리핑 확인 또는 5단계 프로젝트 목표 실행\n")`  • /briefing | /goal <objective>    - View briefings or kick off 5-stage project goals\n` +
        cliMessage("  • /harness2 [status|domains|guidance|reflect] - Google Research Harness² 재귀 지식\n")`  • /harness2 [status|domains|guidance|reflect] - Google Research Harness² recursive knowledge\n` +
        cliMessage("  • /gate [list [status]|status|delete] - Harness 배포 게이트 확인·삭제\n")`  • /gate [list [status]|status|delete] - Inspect or delete Harness deployment gates\n` +
        cliMessage("  • /desktop [status|snap|windows|focus|allow|stop|resume] - 원격 데스크톱 제어 및 긴급 중단\n")`  • /desktop [status|snap|windows|focus|allow|stop|resume] - Remote Desktop Cockpit & Kill-Switch\n` +
        cliMessage("  • /approve [once|session|always|mode|list|revoke|clear] | /reject | /yolo - 사용자 승인 제어\n\n")`  • /approve [once|session|always|mode|list|revoke|clear] | /reject | /yolo - Smart HITL controls\n\n` +
        cliMessage("💡 자세한 사용법은 /help <command> (예: /help model, /help doll, /help update, /help backup, /help rsi)에서 확인하세요.")`💡 Tip: Run /help <command> (e.g., /help model, /help doll, /help update, /help backup, /help rsi) for detailed usage.`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const initHandler: SlashCommandHandler = {
  name: 'init',
  description: 'Re-initialize session state and context cache (/init)',
  category: 'system',
  async execute(_args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const sid = ctx.session?.sessionId || 'default';
    const newSession = stateManager.initSession(sid);
    contextManager.reset(newSession);
    if (ctx.session) {
      Object.assign(ctx.session, newSession);
    }
    stateManager.saveSession(newSession);
    return {
      output: '✨ Application session state initialized successfully.',
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
