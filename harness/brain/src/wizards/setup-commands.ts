// src/wizards/setup-commands.ts
// Setup Wizard & Environment Variable Slash Commands: /setup, /env

import os from 'os';
import config from '../infra/config/index.js';
import PATHS, { isBrainHomeOverridden, isDataDirOverridden } from '../infra/paths.js';
import modelManager from '../models/index.js';
import { verifyGatewayConnection } from './gateway-wizard.js';
import { listWizards } from './registry.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from '../kernel/contracts/command.js';

export const setupHandler: SlashCommandHandler = {
  name: 'setup',
  descriptionKo: "모델·키·게이트웨이 빠른 설정",
  description: 'Quick setup wizard (one-click configuration for models, pipeline, API keys, and profiles)',
  category: 'system',
  usage: '[choice]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const step = args[0];
    const session = ctx.session;
    const runner = ctx.runner;

    if (step === 'deck' || step === '11') {
      return { output: 'Local Action Deck setup: brain deck setup', stats: { apiCalls: 0, tokens: 0 } };
    }

    if (!step) {
      return {
        output: `=== ⚙️ Brain Setup Wizard ===\n` +
          `Select an option number to configure your agent harness:\n\n` +
          `[1]  🤖 AI Model Selection & 3-Stage Pipeline\n` +
          `[2]  🔑 API Key Status & Setup (14 Built-in Providers)\n` +
          `[3]  👤 Agent Profile Switching\n` +
          `[4]  📋 Autonomous Planning Mode (Plan Mode)\n` +
          `[5]  🎯 Task-Specialized Models & Multi-Modal Feature Slots\n` +
          `[6]  🛠️ Advanced Developer & Model Catalog Settings\n` +
          `[7]  📄 .env Environment Variables & Onboarding (/env)\n` +
          `[8]  🤖 24/7 Messaging Gateway Wizard (Telegram / Slack / Discord)\n` +
          `[9]  💾 Storage & Drive Paths (BRAIN_HOME / BRAIN_DATA_DIR / BRAIN_WORKSPACE)\n` +
          `[10] 🎙️ Unified Voice & Outbound Reply Settings (STT / TTS / Channel Policy)\n` +
          `[11] 🎛️ Action Deck Setup (local terminal: brain deck setup)\n\n` +
          `👉 Usage: /setup <number> (e.g. /setup 1, /setup 10) | Wizards list: /setup wizards | Terminal: brain wizard`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (step === 'wizards' || step === 'list') {
      const rows = listWizards()
        .map(
          (w) =>
            `• [${w.id}] ${w.title}\n` +
            `   ├ ${w.description}\n` +
            `   └ CLI: ${w.cliInvocation}${w.slashInvocation ? ` | Slash: ${w.slashInvocation}` : ''}`
        )
        .join('\n');
      return {
        output: `=== 🧙 Registered Interactive Wizards ===\n${rows}`,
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
      if ((args[1] || '').toLowerCase() === 'feature' || (args[1] || '').toLowerCase() === 'features') {
        return runner.handleSlashCommand(session, args.length > 2 ? `/model feature ${args.slice(2).join(' ')}` : '/model feature');
      }
      return runner.handleSlashCommand(session, args[1] ? `/model specialize ${args.slice(1).join(' ')}` : '/model specialize');
    }

    if (step === '6') {
      return {
        output: `=== 🛠️ Advanced Developer & Model Catalog Settings ===\n` +
          `Commands for developers to customize beyond the default presets:\n\n` +
          `• Sync vendor specs: /model sync [vendor] [--dry-run] [--no-add-new] [--prune]\n` +
          `• Enrich metadata:   /model enrich [id|--missing] [--web] [--dry-run]\n` +
          `• Filter by kind:    /model list --kind <chat|stt|tts|embedding|decision|world-model>\n` +
          `• Feature slots:     /model feature [stt|tts|embedding|imageGen|video|realtime|decision|worldModel] [id|auto]\n` +
          `• Override type:     /model set-type <id> <kind>\n` +
          `• Manage endpoints:  /model endpoint [list|add <name> <type> [baseURL]|remove <name>]\n` +
          `• Register/Remove:   /model add <id> <ep> <modelName> | /model remove <id> | /model info <id>\n` +
          `• Sync ~/.brain:     /update sync\n` +
          `• Config / .env:     /config [list|get|set|schema] | /env set KEY=VALUE`,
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

    if (step === '10' || step === 'voice' || step === 'tts' || step === 'stt') {
      const sub = (args[1] || '').toLowerCase();
      const val = (args[2] || '').trim();
      const extra = (args[3] || '').trim().toLowerCase();
      if (sub === 'set' && val) {
        const key = val.startsWith('voice.') ? val : `voice.${val}`;
        const restVal = args.slice(3).join(' ').trim();
        return runner.handleSlashCommand(session, restVal ? `/config set ${key} ${restVal}` : `/config get ${key}`);
      }
      if (sub === 'tts' && val) {
        const allowedTts = new Set(['os:local', 'browser:local', 'edge-tts', 'custom', 'custom-url', 'gemini', 'openai', 'disabled']);
        if (!allowedTts.has(val)) {
          return { output: `❌ Invalid TTS provider '${val}'. Allowed: ${Array.from(allowedTts).join(' | ')}`, stats: { apiCalls: 0, tokens: 0 } };
        }
        config.setPersistent('voice.tts.provider', val);
        return { output: `✅ Unified TTS provider saved: voice.tts.provider = '${val}'`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if (sub === 'stt' && val) {
        const allowedStt = new Set(['auto', 'local-cmd', 'groq', 'openai', 'gemini', 'disabled']);
        if (!allowedStt.has(val)) {
          return { output: `❌ Invalid STT provider '${val}'. Allowed: ${Array.from(allowedStt).join(' | ')}`, stats: { apiCalls: 0, tokens: 0 } };
        }
        config.setPersistent('voice.stt.provider', val);
        return { output: `✅ Unified STT provider saved: voice.stt.provider = '${val}'`, stats: { apiCalls: 0, tokens: 0 } };
      }
      if ((sub === 'telegram' || sub === 'slack' || sub === 'discord') && val) {
        if (val.toLowerCase() === 'stt' && extra) {
          if (!['on', 'off', 'true', 'false'].includes(extra)) {
            return { output: `❌ Invalid inbound STT flag '${extra}'. Allowed: on | off | true | false`, stats: { apiCalls: 0, tokens: 0 } };
          }
          const enabled = extra === 'on' || extra === 'true';
          config.setPersistent(`voice.channels.${sub}.inboundStt`, enabled);
          return { output: `✅ Inbound STT policy saved: voice.channels.${sub}.inboundStt = ${enabled}`, stats: { apiCalls: 0, tokens: 0 } };
        }
        if (val !== 'disabled' && val !== 'on-request' && val !== 'mirror-voice') {
          return { output: `❌ Invalid voice reply mode '${val}'. Allowed: disabled | on-request | mirror-voice (or '${sub} stt on|off')`, stats: { apiCalls: 0, tokens: 0 } };
        }
        config.setPersistent(`voice.channels.${sub}.outboundVoiceReply`, val);
        return { output: `✅ Outbound voice reply policy saved: voice.channels.${sub}.outboundVoiceReply = '${val}'`, stats: { apiCalls: 0, tokens: 0 } };
      }

      const ttsProv = config.get('voice.tts.provider', 'os:local');
      const ttsVoice = config.get('voice.tts.voice', 'auto');
      const sttProv = config.get('voice.stt.provider', 'auto');
      const tgMode = config.get('voice.channels.telegram.outboundVoiceReply', 'disabled');
      const tgStt = config.get('voice.channels.telegram.inboundStt', true) !== false;
      const slMode = config.get('voice.channels.slack.outboundVoiceReply', 'disabled');
      const slStt = config.get('voice.channels.slack.inboundStt', true) !== false;
      const dcMode = config.get('voice.channels.discord.outboundVoiceReply', 'disabled');
      const dcStt = config.get('voice.channels.discord.inboundStt', true) !== false;
      const silentCloud = config.get('voice.safety.allowSilentCloudFallback', false);
      return {
        output: `=== 🎙️ Unified Voice & Outbound Reply Settings ===\n` +
          `• TTS Provider       : ${ttsProv} (voice: ${ttsVoice})\n` +
          `• STT Provider       : ${sttProv}\n` +
          `• Telegram           : reply=${tgMode}, inboundStt=${tgStt ? 'ON' : 'OFF'}\n` +
          `• Slack              : reply=${slMode}, inboundStt=${slStt ? 'ON' : 'OFF'}\n` +
          `• Discord            : reply=${dcMode}, inboundStt=${dcStt ? 'ON' : 'OFF'}\n` +
          `• Silent Cloud FB    : ${silentCloud ? 'ON' : 'OFF (Protected)'}\n\n` +
          `👉 Quick update (also available via /voice ... or /config set voice.*):\n` +
          `  • /voice tts <os:local|browser:local|edge-tts|openai|gemini|custom|disabled>\n` +
          `  • /voice stt <auto|local-cmd|groq|openai|gemini|disabled>\n` +
          `  • /voice <telegram|slack|discord> <disabled|on-request|mirror-voice>\n` +
          `  • /voice <telegram|slack|discord> stt <on|off>\n` +
          `  • /voice set <key> <value>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return { output: `Unknown setup option: ${step}\nType /setup to view the menu.`, stats: { apiCalls: 0, tokens: 0 } };
  },
};

export const voiceHandler: SlashCommandHandler = {
  name: 'voice',
  descriptionKo: "음성 설정 및 상태 확인",
  description: 'Inspect and configure voice TTS/STT and per-channel policies (/voice [tts|stt|telegram|slack|discord|set])',
  category: 'system',
  usage: '[tts|stt|telegram|slack|discord|set]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    return setupHandler.execute(['10', ...args], ctx);
  },
};

export const envHandler: SlashCommandHandler = {
  name: 'env',
  descriptionKo: "환경 변수 확인 및 설정",
  aliases: ['dotenv'],
  description: 'Inspect, configure, and onboard .env environment variables (/env [list|set|unset|init|path])',
  category: 'system',
  usage: '[list|set|unset|init|path]',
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

    if (sub === 'check' || sub === 'status') {
      const status = config.getEnvStatus(true);
      const aiSet = status.variables.filter((v) => v.category === 'providers' && v.secret && v.isSet);
      const gwSet = status.variables.filter((v) => v.category === 'gateway' && v.secret && v.isSet);
      return {
        output: `=== 🔍 .env Readiness Summary ===\n` +
          `• File Path       : ${status.envPath} (${status.exists ? 'Exists' : 'Not created'})\n` +
          `• AI Providers    : ${aiSet.length > 0 ? aiSet.map((v) => `${v.key} (${v.value})`).join(', ') : 'None configured'}\n` +
          `• Gateways        : ${gwSet.length > 0 ? gwSet.map((v) => v.key).join(', ') : 'None configured'}\n` +
          `• Onboarding Need : ${status.needsOnboarding ? 'Yes (run brain init or /key)' : 'No (Ready)'}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'set') {
      const rest = args.slice(1);
      if (rest.length === 0) {
        return {
          output: `Usage: /env set <KEY> <VALUE>  OR  /env set KEY1=VAL1 KEY2=VAL2\n` +
            `Examples:\n` +
            `  • /env set GEMINI_API_KEY AIzaSy...\n` +
            `  • /env set GROQ_API_KEY=gsk_... DEEPSEEK_API_KEY=sk-...\n` +
            `  • /env set PORT 3199\n` +
            `  • /env set TELEGRAM_BOT_TOKEN=123456:ABC... TELEGRAM_CHAT_ID=999888777`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        if (rest[0].includes('=')) {
          const batch: Record<string, string> = {};
          for (const token of rest) {
            const eqIdx = token.indexOf('=');
            if (eqIdx <= 0) continue;
            const k = token.slice(0, eqIdx).trim();
            const v = token.slice(eqIdx + 1).trim();
            if (k && v !== '') batch[k] = v;
          }
          if (Object.keys(batch).length === 0) {
            return { output: `Usage: /env set KEY1=VAL1 [KEY2=VAL2 ...]`, stats: { apiCalls: 0, tokens: 0 } };
          }
          const res = config.setEnvVariablesBatch(batch);
          return {
            output: `✅ [.env Batch Saved & Applied]\n` +
              `• Variables: ${res.updatedKeys.join(', ')}\n` +
              `• File:      ${res.envPath}`,
            stats: { apiCalls: 0, tokens: 0 },
          };
        }

        const envKey = rest[0];
        const envVal = rest.slice(1).join(' ');
        if (!envKey || envVal === '') {
          return { output: `Usage: /env set <KEY> <VALUE>  OR  /env set KEY=VALUE`, stats: { apiCalls: 0, tokens: 0 } };
        }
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
        renderGroup('voice', '3. 🎙️ Voice, STT & TTS Configuration') +
        renderGroup('server', '4. 🌐 Web Server & Agent Backend') +
        renderGroup('custom', '5. 🧩 Custom Environment Variables') +
        `👉 Commands:\n` +
        `  • Set/update variable: /env set <KEY> <VALUE> (e.g., /env set GEMINI_API_KEY AIza...)\n` +
        `  • Remove variable:     /env unset <KEY>\n` +
        `  • Initialize template: /env init\n` +
        `  • Interactive wizard:  Run 'brain init' or 'brain env wizard' in your terminal`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};
