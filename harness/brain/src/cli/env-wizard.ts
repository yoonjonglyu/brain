// src/cli/env-wizard.ts
// Interactive CLI Onboarding & .env Setup Wizard (brain init / brain env wizard)

import fs from 'fs';
import os from 'os';
import path from 'path';
import readline from 'readline';
import config from '../infra/config/index.js';
import PATHS, { isBrainHomeOverridden, isDataDirOverridden } from '../infra/paths.js';
import modelManager from '../models/index.js';

function askQuestion(rl: readline.Interface, prompt: string): Promise<string> {
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      resolve((answer || '').trim());
    });
  });
}

export async function runInteractiveEnvWizard(existingRl?: readline.Interface): Promise<void> {
  const rl =
    existingRl ||
    readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

  const shouldCloseRl = !existingRl;

  try {
    const envPath = config.ensureEnvTemplate();
    const envStatus = config.getEnvStatus(true);

    console.log('\n========================================================');
    console.log('🧙 Brain Agent Interactive .env Setup Wizard (Onboarding)');
    console.log(`📂 Target .env path: ${envPath}`);
    console.log('========================================================\n');

    // ── Step 1: Configure AI Model Provider API Keys ───────────────────────
    console.log('▶ [Step 1/5] 🔑 Configure AI Model Provider API Keys');

    const providerItems = [
      { no: '1', id: 'openrouter', endpoint: 'openrouter', env: 'OPENROUTER_API_KEY', name: 'OpenRouter (Claude, DeepSeek, GPT, Llama)' },
      { no: '2', id: 'openai', endpoint: 'openai', env: 'OPENAI_API_KEY', name: 'OpenAI Official API (GPT series)' },
      { no: '3', id: 'anthropic', endpoint: 'anthropic', env: 'ANTHROPIC_API_KEY', name: 'Anthropic Claude Official API' },
      { no: '4', id: 'gemini', endpoint: 'google', env: 'GEMINI_API_KEY', name: 'Google Gemini / Gemma 4 (Google AI Studio)' },
      { no: '5', id: 'nvidia', endpoint: 'nvidia', env: 'NVIDIA_API_KEY', name: 'NVIDIA NIM (High-speed open models)' },
      { no: '6', id: 'ollama', endpoint: 'ollama', env: '', name: 'Ollama Local Offline (Zero API key)' },
    ];

    for (const p of providerItems) {
      if (!p.env) {
        console.log(`  [${p.no}] ${p.name.padEnd(46)} : 🦙 Local endpoint`);
        continue;
      }
      const found = envStatus.variables.find((v) => v.key === p.env);
      const badge = found?.isSet ? `✅ Configured (${found.value})` : '❌ Not set';
      console.log(`  [${p.no}] ${p.name.padEnd(46)} : ${badge}`);
    }
    console.log('  [s] Skip (Enter)');

    const providerChoice = await askQuestion(
      rl,
      '\n👉 Select provider number to configure (1~6, Enter to skip): '
    );
    const selectedProvider = providerItems.find((p) => p.no === providerChoice || p.id === providerChoice.toLowerCase());
    let chosenEndpoint = '';

    if (selectedProvider) {
      chosenEndpoint = selectedProvider.endpoint;
      if (selectedProvider.env) {
        const apiKeyInput = await askQuestion(
          rl,
          `🔑 Enter ${selectedProvider.name} API Key (${selectedProvider.env}): `
        );
        if (apiKeyInput) {
          config.setApiKey(selectedProvider.id, apiKeyInput);
          modelManager.reloadProviders();
          console.log(`✅ ${selectedProvider.env} has been securely saved to .env!\n`);
        } else {
          console.log('⚪ Input was empty, skipped.\n');
        }
      } else {
        console.log('🦙 Selected local Ollama endpoint (no API key required).\n');
      }
    } else {
      console.log('⚪ Skipped API key configuration.\n');
    }

    // ── Step 2: Default AI Model & 3-Stage Pipeline Selection (Provider-Agnostic) ──
    const localOllamaModels = await modelManager.discoverLocalOllamaModels().catch(() => []);
    if (localOllamaModels.length > 0) {
      console.log(
        `🦙 Local Ollama detected (${localOllamaModels.slice(0, 4).join(', ')}) — ready for zero-key local execution!`
      );
    }
    const effectiveEndpoint = chosenEndpoint || modelManager.resolveConfiguredProvider();
    const epDefaults = modelManager.getProviderDefaults(effectiveEndpoint);
    console.log(`▶ [Step 2/5] 🤖 Default AI Model & 3-Stage Pipeline Selection (detected: ${effectiveEndpoint})`);

    console.log(
      `  [1] 🏗️ Auto-matched 3-Stage Pipeline for '${effectiveEndpoint}' (${epDefaults.planner} → ${epDefaults.worker} → ${epDefaults.verifier}) [Recommended]`
    );
    console.log(`  [2] ⚡ Single default model for '${effectiveEndpoint}' (${epDefaults.default})`);
    console.log(`  [3] 🦙 Local Offline Ollama pipeline (ollama/gemma4, zero key)`);
    console.log(`  [s] Keep current default (${modelManager.defaultModelId}) (Enter)`);

    const modelChoice = await askQuestion(
      rl,
      '\n👉 Select model configuration (1~3, Enter to keep current): '
    );
    if (modelChoice === '1') {
      try {
        const applied = modelManager.applyProviderDefaults(effectiveEndpoint);
        console.log(`✅ 3-Stage pipeline matched to '${applied.endpoint}': ${applied.stages.planner} → ${applied.stages.worker} → ${applied.stages.verifier}\n`);
      } catch (_) {}
    } else if (modelChoice === '2') {
      try {
        modelManager.setDefaultModel(epDefaults.default);
        modelManager.setActiveModel(epDefaults.default);
        console.log(`✅ Default model set to ${epDefaults.default}!\n`);
      } catch (_) {}
    } else if (modelChoice === '3') {
      try {
        modelManager.applyProviderDefaults('ollama');
        console.log('✅ Local Ollama pipeline activated (no API key required)!\n');
      } catch (_) {}
    } else {
      console.log('⚪ Kept default model configuration.\n');
    }

    // ── Step 3: 24/7 Messaging Gateway Integration (Telegram / Slack / Discord, Optional) ──
    console.log('▶ [Step 3/5] 🤖 24/7 Messaging Gateway Integration (Telegram / Slack / Discord, Optional)');
    console.log("   (💡 Tip: Run 'brain gateway setup' anytime to configure or verify Telegram/Slack/Discord)");

    const tgSetup = await askQuestion(
      rl,
      '👉 Configure Telegram Bot Token (TELEGRAM_BOT_TOKEN)? (y/N): '
    );
    if (tgSetup.toLowerCase() === 'y' || tgSetup.toLowerCase() === 'yes') {
      const botToken = await askQuestion(rl, '🔑 Enter TELEGRAM_BOT_TOKEN: ');
      const chatId = await askQuestion(
        rl,
        '💬 Enter TELEGRAM_CHAT_ID (Optional, press Enter to skip): '
      );
      const updates: Record<string, string> = {};
      if (botToken) updates.TELEGRAM_BOT_TOKEN = botToken;
      if (chatId) updates.TELEGRAM_CHAT_ID = chatId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        console.log('✅ Telegram gateway settings saved to .env!\n');
      }
    } else {
      console.log('⚪ Skipped Telegram setup.\n');
    }

    const slackSetup = await askQuestion(
      rl,
      '👉 Configure Slack Gateway (SLACK_BOT_TOKEN / SLACK_APP_TOKEN)? (y/N): '
    );
    if (slackSetup.toLowerCase() === 'y' || slackSetup.toLowerCase() === 'yes') {
      const slackBotToken = await askQuestion(rl, '🔑 Enter SLACK_BOT_TOKEN (xoxb-...): ');
      const slackAppToken = await askQuestion(rl, '🔌 Enter SLACK_APP_TOKEN (xapp-..., optional): ');
      const slackChannelId = await askQuestion(rl, '💬 Enter default SLACK_CHANNEL_ID (Optional): ');
      const updates: Record<string, string> = {};
      if (slackBotToken) updates.SLACK_BOT_TOKEN = slackBotToken;
      if (slackAppToken) updates.SLACK_APP_TOKEN = slackAppToken;
      if (slackChannelId) updates.SLACK_CHANNEL_ID = slackChannelId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        console.log('✅ Slack gateway settings saved!\n');
      }
    }

    const discordSetup = await askQuestion(
      rl,
      '👉 Configure Discord Gateway (DISCORD_BOT_TOKEN)? (y/N): '
    );
    if (discordSetup.toLowerCase() === 'y' || discordSetup.toLowerCase() === 'yes') {
      const discordBotToken = await askQuestion(rl, '🔑 Enter DISCORD_BOT_TOKEN: ');
      const discordChannelId = await askQuestion(rl, '💬 Enter default DISCORD_CHANNEL_ID (Optional): ');
      const updates: Record<string, string> = {};
      if (discordBotToken) updates.DISCORD_BOT_TOKEN = discordBotToken;
      if (discordChannelId) updates.DISCORD_CHANNEL_ID = discordChannelId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        console.log('✅ Discord gateway settings saved!\n');
      }
    }

    // ── Step 4: Storage & Drive Paths (Optional) ───────────────────────────
    console.log('▶ [Step 4/5] 💾 Storage & Drive Paths (Optional)');
    console.log(`  • BRAIN_HOME      : ${PATHS.userHome}${isBrainHomeOverridden() ? ' (env override)' : ' (default)'}`);
    console.log(`  • BRAIN_DATA_DIR  : ${PATHS.data}${isDataDirOverridden() ? ' (override)' : ' (default)'}`);
    console.log(`  • BRAIN_WORKSPACE : ${process.env.BRAIN_WORKSPACE || PATHS.workspace}`);
    console.log(`  • Temp (TMP/TEMP) : ${os.tmpdir()}`);
    console.log('  💡 Tip: To relocate the entire home directory (BRAIN_HOME), set the OS env var or re-run the installer with --brain-home / -BrainHome.\n');

    const dataDirInput = await askQuestion(
      rl,
      `👉 Custom BRAIN_DATA_DIR path (SQLite/sessions/logs, Enter to keep current): `
    );
    if (dataDirInput) {
      const resolvedData = path.resolve(dataDirInput);
      fs.mkdirSync(resolvedData, { recursive: true });
      config.setEnvVariable('BRAIN_DATA_DIR', resolvedData);
      console.log(`✅ BRAIN_DATA_DIR saved as ${resolvedData} (restart Brain/gateway to apply).\n`);
    } else {
      console.log('⚪ Kept current BRAIN_DATA_DIR.\n');
    }

    const wsInput = await askQuestion(
      rl,
      `👉 Custom BRAIN_WORKSPACE path (default workspace for Gateway/Server, Enter to keep current): `
    );
    if (wsInput) {
      const resolvedWs = path.resolve(wsInput);
      fs.mkdirSync(resolvedWs, { recursive: true });
      config.setEnvVariable('BRAIN_WORKSPACE', resolvedWs);
      console.log(`✅ BRAIN_WORKSPACE saved as ${resolvedWs}!\n`);
    } else {
      console.log('⚪ Kept current BRAIN_WORKSPACE.\n');
    }

    // ── Step 5: Web Dashboard & REST API Port Configuration (Optional) ─────
    console.log('▶ [Step 5/5] 🌐 Web Dashboard & REST API Port Configuration');

    const currentPort = process.env.PORT || '3199';
    const portInput = await askQuestion(
      rl,
      `👉 Web server port (Current: ${currentPort}, press Enter to keep default): `
    );
    if (portInput && /^\d+$/.test(portInput)) {
      config.setEnvVariable('PORT', portInput);
      console.log(`✅ Web server port saved as ${portInput}!\n`);
    } else {
      console.log(`⚪ Kept web server port as ${currentPort}.\n`);
    }

    const finalStatus = config.getEnvStatus(true);
    console.log('========================================================');
    console.log('🎉 [.env Environment Setup Wizard Complete]');
    console.log(`📂 Saved path: ${finalStatus.envPath}`);
    console.log(
      `🔑 API Key Status: ${finalStatus.hasAnyApiKey ? '🟢 Configured' : '🟠 Unconfigured (Configure anytime via /env set)'}`
    );
    console.log('💡 You can modify these anytime via "/env" in CLI or Web Dashboard [⚙️ Settings (.env)].');
    console.log('========================================================\n');
  } finally {
    if (shouldCloseRl) {
      rl.close();
    }
  }
}

export default runInteractiveEnvWizard;
