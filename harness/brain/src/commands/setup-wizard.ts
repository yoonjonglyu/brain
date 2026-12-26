// src/commands/setup-wizard.ts
// Setup Wizard & Environment Variable Slash Commands: /setup, /env

import os from 'os';
import config from '../infra/config/index.js';
import PATHS, { isBrainHomeOverridden, isDataDirOverridden } from '../infra/paths.js';
import modelManager from '../models/index.js';
import { verifyGatewayConnection } from '../cli/gateway-wizard.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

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
