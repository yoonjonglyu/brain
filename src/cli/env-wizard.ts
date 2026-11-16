// src/cli/env-wizard.ts
// Interactive CLI Onboarding & .env Setup Wizard (brain init / brain env wizard)

import readline from 'readline';
import config from '../infra/config/index.js';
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
  const isKo = (process.env.BRAIN_LOCALE || process.env.LANG || '').toLowerCase().startsWith('ko');

  try {
    const envPath = config.ensureEnvTemplate();
    const envStatus = config.getEnvStatus(true);

    console.log('\n========================================================');
    if (isKo) {
      console.log('🧙 Brain Agent 대화형 .env 환경설정 마법사 (Onboarding Wizard)');
      console.log(`📂 대상 .env 경로: ${envPath}`);
    } else {
      console.log('🧙 Brain Agent Interactive .env Setup Wizard (Onboarding)');
      console.log(`📂 Target .env path: ${envPath}`);
    }
    console.log('========================================================\n');

    // ── Step 1: AI 모델 프로바이더 API 키 설정 ─────────────────────────────
    if (isKo) {
      console.log('▶ [Step 1/4] 🔑 AI 모델 프로바이더 API 키 설정');
    } else {
      console.log('▶ [Step 1/4] 🔑 Configure AI Model Provider API Keys');
    }

    const providerItems = isKo
      ? [
          { no: '1', id: 'gemini', env: 'GEMINI_API_KEY', name: 'Google Gemini / Gemma 4 (추천 - 무료/고성능)' },
          { no: '2', id: 'openrouter', env: 'OPENROUTER_API_KEY', name: 'OpenRouter (Claude, DeepSeek, Llama 통합)' },
          { no: '3', id: 'openai', env: 'OPENAI_API_KEY', name: 'OpenAI (GPT-4o, o3)' },
          { no: '4', id: 'nvidia', env: 'NVIDIA_API_KEY', name: 'NVIDIA NIM (고속 오픈모델 추론)' },
          { no: '5', id: 'anthropic', env: 'ANTHROPIC_API_KEY', name: 'Anthropic Claude 공식' },
        ]
      : [
          { no: '1', id: 'gemini', env: 'GEMINI_API_KEY', name: 'Google Gemini / Gemma 4 (Recommended - High Perf)' },
          { no: '2', id: 'openrouter', env: 'OPENROUTER_API_KEY', name: 'OpenRouter (Claude, DeepSeek, Llama)' },
          { no: '3', id: 'openai', env: 'OPENAI_API_KEY', name: 'OpenAI (GPT-4o, o3)' },
          { no: '4', id: 'nvidia', env: 'NVIDIA_API_KEY', name: 'NVIDIA NIM (High-speed open models)' },
          { no: '5', id: 'anthropic', env: 'ANTHROPIC_API_KEY', name: 'Anthropic Claude Official' },
        ];

    for (const p of providerItems) {
      const found = envStatus.variables.find((v) => v.key === p.env);
      const badge = found?.isSet
        ? (isKo ? `✅ 설정됨 (${found.value})` : `✅ Configured (${found.value})`)
        : (isKo ? '❌ 미설정' : '❌ Not set');
      console.log(`  [${p.no}] ${p.name.padEnd(46)} : ${badge}`);
    }
    console.log(isKo ? '  [s] 건너뛰기 (Enter)' : '  [s] Skip (Enter)');

    const promptChoice = isKo
      ? '\n👉 설정할 프로바이더 번호 선택 (1~5, 건너뛰려면 Enter): '
      : '\n👉 Select provider number to configure (1~5, Enter to skip): ';
    const providerChoice = await askQuestion(rl, promptChoice);
    const selectedProvider = providerItems.find((p) => p.no === providerChoice || p.id === providerChoice.toLowerCase());

    if (selectedProvider) {
      const promptKey = isKo
        ? `🔑 ${selectedProvider.name} API 키(${selectedProvider.env}) 입력: `
        : `🔑 Enter ${selectedProvider.name} API Key (${selectedProvider.env}): `;
      const apiKeyInput = await askQuestion(rl, promptKey);
      if (apiKeyInput) {
        config.setApiKey(selectedProvider.id, apiKeyInput);
        console.log(
          isKo
            ? `✅ ${selectedProvider.env} 가 .env에 안전하게 저장되었습니다!\n`
            : `✅ ${selectedProvider.env} has been securely saved to .env!\n`
        );
      } else {
        console.log(isKo ? '⚪ 입력이 비어 있어 건너뛰었습니다.\n' : '⚪ Input was empty, skipped.\n');
      }
    } else {
      console.log(isKo ? '⚪ API 키 설정을 건너뛰었습니다.\n' : '⚪ Skipped API key configuration.\n');
    }

    // ── Step 2: 기본 AI 모델 / 파이프라인 프리셋 선택 ───────────────────────
    const localOllamaModels = await modelManager.discoverLocalOllamaModels().catch(() => []);
    if (localOllamaModels.length > 0) {
      console.log(
        isKo
          ? `🦙 로컬 Ollama 감지됨 (${localOllamaModels.slice(0, 4).join(', ')}) — API 키 없이도 바로 실행 가능!`
          : `🦙 Local Ollama detected (${localOllamaModels.slice(0, 4).join(', ')}) — ready for zero-key local execution!`
      );
    }
    if (isKo) {
      console.log('▶ [Step 2/4] 🤖 기본 AI 모델 및 3단계 파이프라인 선택');
    } else {
      console.log('▶ [Step 2/4] 🤖 Default AI Model & 3-Stage Pipeline Selection');
    }

    const availablePresets = modelManager.getPresets();
    const p1 = availablePresets[0] || { id: 'gemma-4-26b', name: 'Google Gemma 4 26B (Default Recommended)' };
    const p2 = availablePresets[1] || { id: 'gemma-4-31b', name: 'Google Gemma 4 31B Dense' };

    if (isKo) {
      console.log('  [1] 🏗️ 3단계 협업 파이프라인 (설계 ➡️ 실행 ➡️ 검증) [강력 추천]');
      console.log(`  [2] ⚡ ${p1.name}`);
      console.log(`  [3] 🧠 ${p2.name}`);
      console.log(`  [s] 현재 기본값 유지 (${modelManager.defaultModelId}) (Enter)`);
    } else {
      console.log('  [1] 🏗️ 3-Stage Collaborative Pipeline (Plan ➡️ Work ➡️ Verify) [Recommended]');
      console.log(`  [2] ⚡ ${p1.name}`);
      console.log(`  [3] 🧠 ${p2.name}`);
      console.log(`  [s] Keep current default (${modelManager.defaultModelId}) (Enter)`);
    }

    const modelChoicePrompt = isKo
      ? '\n👉 모델 구성 선택 (1~3, 건너뛰려면 Enter): '
      : '\n👉 Select model configuration (1~3, Enter to keep current): ';
    const modelChoice = await askQuestion(rl, modelChoicePrompt);
    if (modelChoice === '1') {
      try {
        modelManager.applyPipelinePreset(1);
        console.log(
          isKo
            ? '✅ 3단계 협업 파이프라인이 활성화되었습니다!\n'
            : '✅ 3-Stage collaborative pipeline is now active!\n'
        );
      } catch (_) {}
    } else if (modelChoice === '2') {
      try {
        modelManager.setDefaultModel(p1.id);
        modelManager.setActiveModel(p1.id);
        console.log(
          isKo
            ? `✅ 기본 모델이 ${p1.id} 로 설정되었습니다!\n`
            : `✅ Default model set to ${p1.id}!\n`
        );
      } catch (_) {}
    } else if (modelChoice === '3') {
      try {
        modelManager.setDefaultModel(p2.id);
        modelManager.setActiveModel(p2.id);
        console.log(
          isKo
            ? `✅ 기본 모델이 ${p2.id} 로 설정되었습니다!\n`
            : `✅ Default model set to ${p2.id}!\n`
        );
      } catch (_) {}
    } else {
      console.log(isKo ? '⚪ 기본 모델 구성을 유지합니다.\n' : '⚪ Kept default model configuration.\n');
    }

    // ── Step 3: 24/7 메시징 게이트웨이 연동 (Telegram / Slack / Discord, 선택) ──
    if (isKo) {
      console.log('▶ [Step 3/4] 🤖 24/7 메시징 게이트웨이 연동 (Telegram / Slack / Discord, 선택사항)');
      console.log("   (💡 나중에 'brain gateway setup'으로 언제든 설정·연결 테스트할 수 있습니다)");
    } else {
      console.log('▶ [Step 3/4] 🤖 24/7 Messaging Gateway Integration (Telegram / Slack / Discord, Optional)');
      console.log("   (💡 Tip: Run 'brain gateway setup' anytime to configure or verify Telegram/Slack/Discord)");
    }

    const tgPrompt = isKo
      ? '👉 텔레그램 봇 토큰(TELEGRAM_BOT_TOKEN)을 설정하시겠습니까? (y/N): '
      : '👉 Configure Telegram Bot Token (TELEGRAM_BOT_TOKEN)? (y/N): ';
    const tgSetup = await askQuestion(rl, tgPrompt);
    if (tgSetup.toLowerCase() === 'y' || tgSetup.toLowerCase() === 'yes') {
      const botToken = await askQuestion(
        rl,
        isKo ? '🔑 TELEGRAM_BOT_TOKEN 입력: ' : '🔑 Enter TELEGRAM_BOT_TOKEN: '
      );
      const chatId = await askQuestion(
        rl,
        isKo
          ? '💬 TELEGRAM_CHAT_ID 입력 (선택, 모르면 Enter): '
          : '💬 Enter TELEGRAM_CHAT_ID (Optional, press Enter to skip): '
      );
      const updates: Record<string, string> = {};
      if (botToken) updates.TELEGRAM_BOT_TOKEN = botToken;
      if (chatId) updates.TELEGRAM_CHAT_ID = chatId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        console.log(
          isKo
            ? '✅ 텔레그램 게이트웨이 설정이 .env에 저장되었습니다!\n'
            : '✅ Telegram gateway settings saved to .env!\n'
        );
      }
    } else {
      console.log(isKo ? '⚪ 텔레그램 설정을 건너뛰었습니다.\n' : '⚪ Skipped Telegram setup.\n');
    }

    const slackPrompt = isKo
      ? '👉 슬랙(Slack) 게이트웨이를 설정하시겠습니까? (y/N): '
      : '👉 Configure Slack Gateway (SLACK_BOT_TOKEN / SLACK_APP_TOKEN)? (y/N): ';
    const slackSetup = await askQuestion(rl, slackPrompt);
    if (slackSetup.toLowerCase() === 'y' || slackSetup.toLowerCase() === 'yes') {
      const slackBotToken = await askQuestion(
        rl,
        isKo ? '🔑 SLACK_BOT_TOKEN (xoxb-...) 입력: ' : '🔑 Enter SLACK_BOT_TOKEN (xoxb-...): '
      );
      const slackAppToken = await askQuestion(
        rl,
        isKo ? '🔌 SLACK_APP_TOKEN (Socket Mode xapp-..., 선택): ' : '🔌 Enter SLACK_APP_TOKEN (xapp-..., optional): '
      );
      const slackChannelId = await askQuestion(
        rl,
        isKo ? '💬 기본 SLACK_CHANNEL_ID (예: C0123456, 선택): ' : '💬 Enter default SLACK_CHANNEL_ID (Optional): '
      );
      const updates: Record<string, string> = {};
      if (slackBotToken) updates.SLACK_BOT_TOKEN = slackBotToken;
      if (slackAppToken) updates.SLACK_APP_TOKEN = slackAppToken;
      if (slackChannelId) updates.SLACK_CHANNEL_ID = slackChannelId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        console.log(isKo ? '✅ Slack 게이트웨이 설정이 저장되었습니다!\n' : '✅ Slack gateway settings saved!\n');
      }
    }

    const discordPrompt = isKo
      ? '👉 디스코드(Discord) 게이트웨이를 설정하시겠습니까? (y/N): '
      : '👉 Configure Discord Gateway (DISCORD_BOT_TOKEN)? (y/N): ';
    const discordSetup = await askQuestion(rl, discordPrompt);
    if (discordSetup.toLowerCase() === 'y' || discordSetup.toLowerCase() === 'yes') {
      const discordBotToken = await askQuestion(
        rl,
        isKo ? '🔑 DISCORD_BOT_TOKEN 입력: ' : '🔑 Enter DISCORD_BOT_TOKEN: '
      );
      const discordChannelId = await askQuestion(
        rl,
        isKo ? '💬 기본 DISCORD_CHANNEL_ID (선택): ' : '💬 Enter default DISCORD_CHANNEL_ID (Optional): '
      );
      const updates: Record<string, string> = {};
      if (discordBotToken) updates.DISCORD_BOT_TOKEN = discordBotToken;
      if (discordChannelId) updates.DISCORD_CHANNEL_ID = discordChannelId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        console.log(isKo ? '✅ Discord 게이트웨이 설정이 저장되었습니다!\n' : '✅ Discord gateway settings saved!\n');
      }
    }

    // ── Step 4: 웹 대시보드 포트 설정 (선택) ───────────────────────────────
    if (isKo) {
      console.log('▶ [Step 4/4] 🌐 웹 대시보드 및 REST API 포트 설정');
    } else {
      console.log('▶ [Step 4/4] 🌐 Web Dashboard & REST API Port Configuration');
    }

    const currentPort = process.env.PORT || '3199';
    const portPrompt = isKo
      ? `👉 웹 서버 포트 (현재: ${currentPort}, 기본값 유지하려면 Enter): `
      : `👉 Web server port (Current: ${currentPort}, press Enter to keep default): `;
    const portInput = await askQuestion(rl, portPrompt);
    if (portInput && /^\d+$/.test(portInput)) {
      config.setEnvVariable('PORT', portInput);
      console.log(
        isKo
          ? `✅ 웹 서버 포트가 ${portInput}번으로 저장되었습니다!\n`
          : `✅ Web server port saved as ${portInput}!\n`
      );
    } else {
      console.log(
        isKo
          ? `⚪ 웹 서버 포트를 ${currentPort}번으로 유지합니다.\n`
          : `⚪ Kept web server port as ${currentPort}.\n`
      );
    }

    const finalStatus = config.getEnvStatus(true);
    console.log('========================================================');
    if (isKo) {
      console.log('🎉 [.env 환경설정 마법사 완료]');
      console.log(`📂 저장 위치: ${finalStatus.envPath}`);
      console.log(
        `🔑 API 키 상태: ${finalStatus.hasAnyApiKey ? '🟢 정상 등록됨' : '🟠 미등록 (추후 /env set 으로 등록 가능)'}`
      );
      console.log('💡 언제든 CLI에서 "/env" 또는 웹 대시보드 [⚙️ 환경설정 (.env)]에서 변경할 수 있습니다.');
    } else {
      console.log('🎉 [.env Environment Setup Wizard Complete]');
      console.log(`📂 Saved path: ${finalStatus.envPath}`);
      console.log(
        `🔑 API Key Status: ${finalStatus.hasAnyApiKey ? '🟢 Configured' : '🟠 Unconfigured (Configure anytime via /env set)'}`
      );
      console.log('💡 You can modify these anytime via "/env" in CLI or Web Dashboard [⚙️ Settings (.env)].');
    }
    console.log('========================================================\n');
  } finally {
    if (shouldCloseRl) {
      rl.close();
    }
  }
}

export default runInteractiveEnvWizard;
