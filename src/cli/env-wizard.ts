// src/cli/env-wizard.ts
// Interactive CLI Onboarding & .env Setup Wizard (brain init / brain env wizard)

import readline from 'readline';
import config from '../infra/config';
import modelManager from '../models';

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
    console.log('🧙 Brain Agent 대화형 .env 환경설정 마법사 (Onboarding Wizard)');
    console.log(`📂 대상 .env 경로: ${envPath}`);
    console.log('========================================================\n');

    // ── Step 1: AI 모델 프로바이더 API 키 설정 ─────────────────────────────
    console.log('▶ [Step 1/4] 🔑 AI 모델 프로바이더 API 키 설정');
    const providerItems = [
      { no: '1', id: 'gemini', env: 'GEMINI_API_KEY', name: 'Google Gemini / Gemma 4 (추천 - 무료/고성능)' },
      { no: '2', id: 'openrouter', env: 'OPENROUTER_API_KEY', name: 'OpenRouter (Claude, DeepSeek, Llama 통합)' },
      { no: '3', id: 'openai', env: 'OPENAI_API_KEY', name: 'OpenAI (GPT-4o, o3)' },
      { no: '4', id: 'nvidia', env: 'NVIDIA_API_KEY', name: 'NVIDIA NIM (고속 오픈모델 추론)' },
      { no: '5', id: 'anthropic', env: 'ANTHROPIC_API_KEY', name: 'Anthropic Claude 공식' },
    ];

    for (const p of providerItems) {
      const found = envStatus.variables.find((v) => v.key === p.env);
      const badge = found?.isSet ? `✅ 설정됨 (${found.value})` : '❌ 미설정';
      console.log(`  [${p.no}] ${p.name.padEnd(44)} : ${badge}`);
    }
    console.log('  [s] 건너뛰기 (Enter)');

    const providerChoice = await askQuestion(rl, '\n👉 설정할 프로바이더 번호 선택 (1~5, 건너뛰려면 Enter): ');
    const selectedProvider = providerItems.find((p) => p.no === providerChoice || p.id === providerChoice.toLowerCase());

    if (selectedProvider) {
      const apiKeyInput = await askQuestion(rl, `🔑 ${selectedProvider.name} API 키(${selectedProvider.env}) 입력: `);
      if (apiKeyInput) {
        config.setApiKey(selectedProvider.id, apiKeyInput);
        console.log(`✅ ${selectedProvider.env} 가 .env에 안전하게 저장되었습니다!\n`);
      } else {
        console.log('⚪ 입력이 비어 있어 건너뛰었습니다.\n');
      }
    } else {
      console.log('⚪ API 키 설정을 건너뛰었습니다.\n');
    }

    // ── Step 2: 기본 AI 모델 / 파이프라인 프리셋 선택 ───────────────────────
    console.log('▶ [Step 2/4] 🤖 기본 AI 모델 및 3단계 파이프라인 선택');
    const availablePresets = modelManager.getPresets();
    const p1 = availablePresets[0] || { id: 'gemma-4-26b', name: 'Google Gemma 4 26B (기본 추천)' };
    const p2 = availablePresets[1] || { id: 'gemma-4-31b', name: 'Google Gemma 4 31B Dense' };

    console.log('  [1] 🏗️ 3단계 협업 파이프라인 (설계 ➡️ 실행 ➡️ 검증) [강력 추천]');
    console.log(`  [2] ⚡ ${p1.name}`);
    console.log(`  [3] 🧠 ${p2.name}`);
    console.log(`  [s] 현재 기본값 유지 (${modelManager.defaultModelId}) (Enter)`);

    const modelChoice = await askQuestion(rl, '\n👉 모델 구성 선택 (1~3, 건너뛰려면 Enter): ');
    if (modelChoice === '1') {
      try {
        modelManager.applyPipelinePreset(1);
        console.log('✅ 3단계 협업 파이프라인이 활성화되었습니다!\n');
      } catch (_) {}
    } else if (modelChoice === '2') {
      try {
        modelManager.setDefaultModel(p1.id);
        modelManager.setActiveModel(p1.id);
        console.log(`✅ 기본 모델이 ${p1.id} 로 설정되었습니다!\n`);
      } catch (_) {}
    } else if (modelChoice === '3') {
      try {
        modelManager.setDefaultModel(p2.id);
        modelManager.setActiveModel(p2.id);
        console.log(`✅ 기본 모델이 ${p2.id} 로 설정되었습니다!\n`);
      } catch (_) {}
    } else {
      console.log('⚪ 기본 모델 구성을 유지합니다.\n');
    }

    // ── Step 3: 24/7 텔레그램 자율 비서 설정 (선택) ─────────────────────────
    console.log('▶ [Step 3/4] 🤖 24/7 텔레그램 자율 비서 연동 (선택사항)');
    const tgSetup = await askQuestion(rl, '👉 텔레그램 봇 토큰(TELEGRAM_BOT_TOKEN)을 설정하시겠습니까? (y/N): ');
    if (tgSetup.toLowerCase() === 'y' || tgSetup.toLowerCase() === 'yes') {
      const botToken = await askQuestion(rl, '🔑 TELEGRAM_BOT_TOKEN 입력: ');
      const chatId = await askQuestion(rl, '💬 TELEGRAM_CHAT_ID 입력 (선택, 모르면 Enter): ');
      const updates: Record<string, string> = {};
      if (botToken) updates.TELEGRAM_BOT_TOKEN = botToken;
      if (chatId) updates.TELEGRAM_CHAT_ID = chatId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        console.log('✅ 텔레그램 게이트웨이 설정이 .env에 저장되었습니다!\n');
      }
    } else {
      console.log('⚪ 텔레그램 설정을 건너뛰었습니다.\n');
    }

    // ── Step 4: 웹 대시보드 포트 설정 (선택) ───────────────────────────────
    console.log('▶ [Step 4/4] 🌐 웹 대시보드 및 REST API 포트 설정');
    const currentPort = process.env.PORT || '3199';
    const portInput = await askQuestion(rl, `👉 웹 서버 포트 (현재: ${currentPort}, 기본값 유지하려면 Enter): `);
    if (portInput && /^\d+$/.test(portInput)) {
      config.setEnvVariable('PORT', portInput);
      console.log(`✅ 웹 서버 포트가 ${portInput}번으로 저장되었습니다!\n`);
    } else {
      console.log(`⚪ 웹 서버 포트를 ${currentPort}번으로 유지합니다.\n`);
    }

    const finalStatus = config.getEnvStatus(true);
    console.log('========================================================');
    console.log('🎉 [.env 환경설정 마법사 완료]');
    console.log(`📂 저장 위치: ${finalStatus.envPath}`);
    console.log(`🔑 API 키 상태: ${finalStatus.hasAnyApiKey ? '🟢 정상 등록됨' : '🟠 미등록 (추후 /env set 으로 등록 가능)'}`);
    console.log('💡 언제든 CLI에서 "/env" 또는 웹 대시보드 [⚙️ 환경설정 (.env)]에서 변경할 수 있습니다.');
    console.log('========================================================\n');
  } finally {
    if (shouldCloseRl) {
      rl.close();
    }
  }
}

export default runInteractiveEnvWizard;

