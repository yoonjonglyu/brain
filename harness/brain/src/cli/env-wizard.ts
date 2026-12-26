// src/cli/env-wizard.ts
// Bilingual Interactive CLI Onboarding & .env Setup Wizard (brain init / brain setup / brain env wizard)

import fs from 'fs';
import os from 'os';
import path from 'path';
import readline from 'readline';
import config from '../infra/config/index.js';
import PATHS, { isBrainHomeOverridden, isDataDirOverridden } from '../infra/paths.js';
import modelManager from '../models/index.js';
import approvalGrants, { type ApprovalMode } from '../guards/approval-grants.js';
import { verifyGatewayConnection } from './gateway-wizard.js';
import type { GatewayPlatform } from '../gateway/providers/types.js';

export interface EnvWizardOptions {
  existingRl?: readline.Interface;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  verifyPlatform?: (platform: GatewayPlatform) => Promise<{ ok: boolean; detail: string }>;
}

type WizardLocale = 'ko' | 'en';

function detectDefaultLocale(): WizardLocale {
  const configured = String(config.get('system.locale', '') || process.env.BRAIN_LOCALE || '').trim().toLowerCase();
  if (configured.startsWith('ko')) return 'ko';
  if (configured.startsWith('en')) return 'en';
  try {
    const sysLocale = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase();
    if (sysLocale.startsWith('ko')) return 'ko';
  } catch {}
  return 'en';
}

function isYes(answer: string, defaultYes: boolean = false): boolean {
  const norm = answer.trim().toLowerCase();
  if (!norm) return defaultYes;
  return norm === 'y' || norm === 'yes';
}

function askQuestion(rl: readline.Interface, prompt: string, writeOut: (text: string) => void): Promise<string> {
  return new Promise((resolve) => {
    rl.question(prompt, (answer) => {
      resolve((answer || '').trim());
    });
    void writeOut;
  });
}

function detectLocalSttScript(): string | null {
  const candidate = path.join(PATHS.userHome, 'tools', 'stt', 'stt_cli.py');
  const venvPy =
    process.platform === 'win32'
      ? path.join(PATHS.userHome, 'tools', 'stt', '.venv', 'Scripts', 'python.exe')
      : path.join(PATHS.userHome, 'tools', 'stt', '.venv', 'bin', 'python');
  if (fs.existsSync(candidate) && fs.existsSync(venvPy)) {
    return `${venvPy} ${candidate}`;
  }
  return null;
}

export async function runInteractiveEnvWizard(
  existingRlOrOptions?: readline.Interface | EnvWizardOptions
): Promise<{
  locale: WizardLocale;
  configuredProviders: string[];
  approvalMode?: ApprovalMode;
  verifiedPlatforms: GatewayPlatform[];
  envPath: string;
}> {
  const isOpts =
    existingRlOrOptions &&
    typeof existingRlOrOptions === 'object' &&
    !('question' in existingRlOrOptions);
  const opts: EnvWizardOptions = isOpts
    ? (existingRlOrOptions as EnvWizardOptions)
    : { existingRl: existingRlOrOptions as readline.Interface | undefined };

  const outStream = opts.output || process.stdout;
  const say = (line: string = '') => {
    outStream.write(`${line}\n`);
  };

  const rl =
    opts.existingRl ||
    readline.createInterface({
      input: opts.input || process.stdin,
      output: outStream,
    });

  const shouldCloseRl = !opts.existingRl;
  const verifyFn = opts.verifyPlatform || verifyGatewayConnection;
  const configuredProviders: string[] = [];
  const verifiedPlatforms: GatewayPlatform[] = [];
  let chosenApprovalMode: ApprovalMode | undefined;

  try {
    const envPath = config.ensureEnvTemplate();
    let locale = detectDefaultLocale();

    say('');
    say('========================================================');
    say('Brain Agent — Interactive Onboarding Wizard');
    say(`Target .env: ${envPath}`);
    say('========================================================');

    const langAns = await askQuestion(
      rl,
      `\n[Language] [1] 한국어  [2] English (Enter = ${locale === 'ko' ? '한국어' : 'English'}): `,
      say
    );
    if (langAns === '1' || langAns.toLowerCase() === 'ko') locale = 'ko';
    else if (langAns === '2' || langAns.toLowerCase() === 'en') locale = 'en';
    config.setPersistent('system.locale', locale);

    const t = (ko: string, en: string) => (locale === 'ko' ? ko : en);
    const bin = process.platform === 'win32' ? 'brain.cmd' : 'brain';

    // ── Step 1/5: AI Provider API Keys (multi-provider loop) ────────────────
    const providerItems = [
      { no: '1', id: 'openrouter', endpoint: 'openrouter', env: 'OPENROUTER_API_KEY', name: 'OpenRouter (Claude, DeepSeek, GPT, Llama)' },
      { no: '2', id: 'openai', endpoint: 'openai', env: 'OPENAI_API_KEY', name: 'OpenAI Official API (GPT)' },
      { no: '3', id: 'anthropic', endpoint: 'anthropic', env: 'ANTHROPIC_API_KEY', name: 'Anthropic Claude Official API' },
      { no: '4', id: 'gemini', endpoint: 'google', env: 'GEMINI_API_KEY', name: 'Google Gemini / Gemma 4 (AI Studio)' },
      { no: '5', id: 'nvidia', endpoint: 'nvidia', env: 'NVIDIA_API_KEY', name: 'NVIDIA NIM (Fast open models)' },
      { no: '6', id: 'ollama', endpoint: 'ollama', env: '', name: 'Ollama Local Offline (Zero API key)' },
    ];

    let chosenEndpoint = '';
    let addingProvider = true;
    while (addingProvider) {
      const envStatus = config.getEnvStatus(true);
      say(`\n[Step 1/5] ${t('AI 모델 프로바이더 설정 (폴백용 복수 등록 가능)', 'Configure AI Model Providers (multi-key fallback supported)')}`);
      for (const p of providerItems) {
        if (!p.env) {
          say(`  [${p.no}] ${p.name.padEnd(43)} : ${t('로컬 엔드포인트', 'Local endpoint')}`);
          continue;
        }
        const found = envStatus.variables.find((v) => v.key === p.env);
        const badge = found?.isSet
          ? t(`설정됨 (${found.value})`, `Configured (${found.value})`)
          : t('미설정', 'Not set');
        say(`  [${p.no}] ${p.name.padEnd(43)} : ${badge}`);
      }
      say(`  [s] ${t('건너뛰기 / 다음 단계로 (Enter)', 'Skip / Continue (Enter)')}`);

      const providerChoice = await askQuestion(
        rl,
        t('\n설정할 프로바이더 번호 (1~6, Enter 건너뛰기): ', '\nSelect provider (1~6, Enter to skip): '),
        say
      );
      const selected = providerItems.find(
        (p) => p.no === providerChoice || p.id === providerChoice.toLowerCase()
      );
      if (!selected) {
        addingProvider = false;
        break;
      }

      if (!chosenEndpoint) chosenEndpoint = selected.endpoint;
      if (selected.env) {
        const apiKeyInput = await askQuestion(
          rl,
          t(`${selected.env} API 키 입력 (Enter 건너뛰기): `, `Enter ${selected.env} API Key (Enter to skip): `),
          say
        );
        if (apiKeyInput) {
          config.setApiKey(selected.id, apiKeyInput);
          modelManager.reloadProviders();
          configuredProviders.push(selected.id);
          say(t(`  -> ${selected.env} 저장 완료.`, `  -> Saved ${selected.env} to .env.`));
        } else {
          say(t('  -> 빈 입력으로 건너뛰었습니다.', '  -> Empty input, skipped.'));
        }
      } else {
        configuredProviders.push('ollama');
        say(t('  -> 로컬 Ollama 엔드포인트를 선택했습니다 (키 불필요).', '  -> Selected local Ollama endpoint (no key required).'));
      }

      const more = await askQuestion(
        rl,
        t('폴백용 프로바이더를 하나 더 추가할까요? (y/N): ', 'Add another provider as fallback? (y/N): '),
        say
      );
      addingProvider = isYes(more, false);
    }

    // ── Step 2/5: Default Model, 3-Stage Pipeline & Approval Mode ───────────
    const localOllamaModels = await modelManager.discoverLocalOllamaModels().catch(() => []);
    if (localOllamaModels.length > 0) {
      say(
        t(
          `\n로컬 Ollama 감지됨: ${localOllamaModels.slice(0, 4).join(', ')}`,
          `\nLocal Ollama detected: ${localOllamaModels.slice(0, 4).join(', ')}`
        )
      );
    }
    const effectiveEndpoint = chosenEndpoint || modelManager.resolveConfiguredProvider();
    const epDefaults = modelManager.getProviderDefaults(effectiveEndpoint);
    say(`\n[Step 2/5] ${t(`모델 파이프라인 & 승인 모드 (감지: ${effectiveEndpoint})`, `Model Pipeline & Approval Mode (detected: ${effectiveEndpoint})`)}`);
    say(
      `  [1] ${t('3단계 협업 파이프라인 [권장]', '3-Stage Pipeline [Recommended]')} (${epDefaults.planner} -> ${epDefaults.worker} -> ${epDefaults.verifier})`
    );
    say(`  [2] ${t('단일 기본 모델', 'Single default model')} (${epDefaults.default})`);
    say(`  [3] ${t('로컬 오프라인 Ollama 파이프라인 (키 불필요)', 'Local Offline Ollama pipeline (zero key)')}`);
    say(`  [s] ${t(`현재 설정 유지 (${modelManager.defaultModelId})`, `Keep current (${modelManager.defaultModelId})`)}`);

    const modelChoice = await askQuestion(
      rl,
      t('\n모델 구성을 선택하세요 (1~3, Enter 유지): ', '\nSelect model setup (1~3, Enter to keep): '),
      say
    );
    if (modelChoice === '1') {
      try {
        const applied = modelManager.applyProviderDefaults(effectiveEndpoint);
        say(
          t(
            `  -> 3단계 파이프라인 적용 (${applied.endpoint}): ${applied.stages.planner} -> ${applied.stages.worker} -> ${applied.stages.verifier}`,
            `  -> 3-stage pipeline matched to '${applied.endpoint}': ${applied.stages.planner} -> ${applied.stages.worker} -> ${applied.stages.verifier}`
          )
        );
      } catch {}
    } else if (modelChoice === '2') {
      try {
        modelManager.setDefaultModel(epDefaults.default);
        modelManager.setActiveModel(epDefaults.default);
        say(t(`  -> 기본 모델: ${epDefaults.default}`, `  -> Default model set to ${epDefaults.default}`));
      } catch {}
    } else if (modelChoice === '3') {
      try {
        modelManager.applyProviderDefaults('ollama');
        say(t('  -> 로컬 Ollama 파이프라인 활성화 완료.', '  -> Local Ollama pipeline activated.'));
      } catch {}
    }

    const currentMode = approvalGrants.getMode();
    say(`\n${t('승인 모드 (HITL 안전 수준):', 'Approval Mode (HITL safety level):')}`);
    say(`  [1] manual — ${t('모든 위험 도구 실행 전 승인 요청 (가장 안전)', 'Ask before risky tool calls (safest)')}`);
    say(`  [2] auto   — ${t('일반 작업 자동, 파일 삭제/다운로드/고위험만 승인 [권장]', 'Balanced; confirm deletes, downloads & high-risk [Recommended]')}`);
    say(`  [3] turbo  — ${t('빠른 실행 (치명적 삭제/다운로드는 여전히 확인)', 'Fast execution (critical delete/download still confirmed)')}`);
    const modeAns = await askQuestion(
      rl,
      t(`승인 모드 선택 (1~3, Enter 유지: ${currentMode}): `, `Select approval mode (1~3, Enter keeps ${currentMode}): `),
      say
    );
    if (modeAns === '1') chosenApprovalMode = 'manual';
    else if (modeAns === '2') chosenApprovalMode = 'auto';
    else if (modeAns === '3') chosenApprovalMode = 'turbo';
    if (chosenApprovalMode) {
      approvalGrants.setMode(chosenApprovalMode, undefined, true);
      say(t(`  -> 승인 모드 저장: ${chosenApprovalMode}`, `  -> Approval mode saved: ${chosenApprovalMode}`));
    }

    // ── Step 3/5: 24/7 Messaging Gateways + Live Verify ─────────────────────
    say(`\n[Step 3/5] ${t('24/7 메신저 게이트웨이 연동 (선택)', '24/7 Messaging Gateways (Optional)')}`);
    say(t(`  (언제든 '${bin} gateway setup'으로 변경 및 재검증할 수 있습니다)`, `  (Run '${bin} gateway setup' anytime to configure or verify)`));

    const tgSetup = await askQuestion(
      rl,
      t('Telegram 봇을 설정할까요? (y/N): ', 'Configure Telegram Bot (TELEGRAM_BOT_TOKEN)? (y/N): '),
      say
    );
    if (isYes(tgSetup)) {
      const botToken = await askQuestion(rl, '  TELEGRAM_BOT_TOKEN: ', say);
      const chatId = await askQuestion(rl, t('  TELEGRAM_CHAT_ID (선택, Enter 건너뛰기): ', '  TELEGRAM_CHAT_ID (Optional): '), say);
      const updates: Record<string, string> = {};
      if (botToken) updates.TELEGRAM_BOT_TOKEN = botToken;
      if (chatId) updates.TELEGRAM_CHAT_ID = chatId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        say(t('  -> Telegram 설정 저장 완료.', '  -> Saved Telegram settings.'));
        const testNow = await askQuestion(rl, t('  지금 연결을 테스트할까요? (Y/n): ', '  Test connection now? (Y/n): '), say);
        if (isYes(testNow, true)) {
          const check = await verifyFn('telegram');
          say(check.ok ? `  [OK] ${check.detail}` : `  [FAIL] ${check.detail}`);
          if (check.ok) verifiedPlatforms.push('telegram');
        }
      }
    }

    const slackSetup = await askQuestion(
      rl,
      t('Slack 게이트웨이를 설정할까요? (y/N): ', 'Configure Slack Gateway (SLACK_BOT_TOKEN)? (y/N): '),
      say
    );
    if (isYes(slackSetup)) {
      const slackBotToken = await askQuestion(rl, '  SLACK_BOT_TOKEN (xoxb-...): ', say);
      const slackAppToken = await askQuestion(rl, '  SLACK_APP_TOKEN (xapp-..., optional): ', say);
      const slackChannelId = await askQuestion(rl, '  SLACK_CHANNEL_ID (optional): ', say);
      const updates: Record<string, string> = {};
      if (slackBotToken) updates.SLACK_BOT_TOKEN = slackBotToken;
      if (slackAppToken) updates.SLACK_APP_TOKEN = slackAppToken;
      if (slackChannelId) updates.SLACK_CHANNEL_ID = slackChannelId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        say(t('  -> Slack 설정 저장 완료.', '  -> Saved Slack settings.'));
        const testNow = await askQuestion(rl, t('  지금 연결을 테스트할까요? (Y/n): ', '  Test connection now? (Y/n): '), say);
        if (isYes(testNow, true)) {
          const check = await verifyFn('slack');
          say(check.ok ? `  [OK] ${check.detail}` : `  [FAIL] ${check.detail}`);
          if (check.ok) verifiedPlatforms.push('slack');
        }
      }
    }

    const discordSetup = await askQuestion(
      rl,
      t('Discord 게이트웨이를 설정할까요? (y/N): ', 'Configure Discord Gateway (DISCORD_BOT_TOKEN)? (y/N): '),
      say
    );
    if (isYes(discordSetup)) {
      const discordBotToken = await askQuestion(rl, '  DISCORD_BOT_TOKEN: ', say);
      const discordChannelId = await askQuestion(rl, '  DISCORD_CHANNEL_ID (optional): ', say);
      const updates: Record<string, string> = {};
      if (discordBotToken) updates.DISCORD_BOT_TOKEN = discordBotToken;
      if (discordChannelId) updates.DISCORD_CHANNEL_ID = discordChannelId;
      if (Object.keys(updates).length > 0) {
        config.setEnvVariablesBatch(updates);
        say(t('  -> Discord 설정 저장 완료.', '  -> Saved Discord settings.'));
        const testNow = await askQuestion(rl, t('  지금 연결을 테스트할까요? (Y/n): ', '  Test connection now? (Y/n): '), say);
        if (isYes(testNow, true)) {
          const check = await verifyFn('discord');
          say(check.ok ? `  [OK] ${check.detail}` : `  [FAIL] ${check.detail}`);
          if (check.ok) verifiedPlatforms.push('discord');
        }
      }
    }

    // ── Step 4/5: Local Open-Source Voice STT & Storage Paths ───────────────
    say(`\n[Step 4/5] ${t('로컬 음성 STT & 저장 경로 설정 (선택)', 'Local Voice STT & Storage Paths (Optional)')}`);
    const existingStt = (process.env.BRAIN_STT_CMD || '').trim();
    const detectedStt = detectLocalSttScript();
    if (existingStt) {
      say(`  • BRAIN_STT_CMD   : ${t('설정됨', 'Configured')} (${existingStt})`);
    } else if (detectedStt) {
      say(`  • ${t('로컬 sherpa-onnx STT 감지됨', 'Local sherpa-onnx STT detected')}: ${detectedStt}`);
      const enableStt = await askQuestion(
        rl,
        t('  BRAIN_STT_CMD에 자동 연결할까요? (Y/n): ', '  Enable this local STT command now? (Y/n): '),
        say
      );
      if (isYes(enableStt, true)) {
        config.setEnvVariable('BRAIN_STT_CMD', detectedStt);
        say(t('  -> 로컬 음성 STT 연결 완료.', '  -> Local STT command enabled.'));
      }
    } else {
      say(
        `  • BRAIN_STT_CMD   : ${t(
          '미설정 (미설정 시 Gemini/OpenAI 오디오 폴백 사용. docs/GETTING_STARTED.ko.md 참고)',
          'Not set (falls back to Gemini/OpenAI audio API. See docs/GETTING_STARTED.md)'
        )}`
      );
    }

    say(`  • BRAIN_HOME      : ${PATHS.userHome}${isBrainHomeOverridden() ? ' (env override)' : ' (default)'}`);
    say(`  • BRAIN_DATA_DIR  : ${PATHS.data}${isDataDirOverridden() ? ' (override)' : ' (default)'}`);
    say(`  • BRAIN_WORKSPACE : ${process.env.BRAIN_WORKSPACE || PATHS.workspace}`);
    say(`  • Temp (TMP/TEMP) : ${os.tmpdir()}`);

    const dataDirInput = await askQuestion(
      rl,
      t('사용자 지정 BRAIN_DATA_DIR (Enter 유지): ', 'Custom BRAIN_DATA_DIR (Enter to keep): '),
      say
    );
    if (dataDirInput) {
      const resolvedData = path.resolve(dataDirInput);
      fs.mkdirSync(resolvedData, { recursive: true });
      config.setEnvVariable('BRAIN_DATA_DIR', resolvedData);
      say(t(`  -> BRAIN_DATA_DIR 저장: ${resolvedData}`, `  -> Saved BRAIN_DATA_DIR: ${resolvedData}`));
    }

    const wsInput = await askQuestion(
      rl,
      t('사용자 지정 BRAIN_WORKSPACE (Enter 유지): ', 'Custom BRAIN_WORKSPACE (Enter to keep): '),
      say
    );
    if (wsInput) {
      const resolvedWs = path.resolve(wsInput);
      fs.mkdirSync(resolvedWs, { recursive: true });
      config.setEnvVariable('BRAIN_WORKSPACE', resolvedWs);
      say(t(`  -> BRAIN_WORKSPACE 저장: ${resolvedWs}`, `  -> Saved BRAIN_WORKSPACE: ${resolvedWs}`));
    }

    // ── Step 5/5: Web Cockpit Port & Next-Steps Cheat Sheet ─────────────────
    const currentPort = process.env.PORT || '3199';
    say(`\n[Step 5/5] ${t('웹 콕핏(Web Cockpit) 포트 설정', 'Web Cockpit Port Configuration')}`);
    const portInput = await askQuestion(
      rl,
      t(`웹 서버 포트 (현재: ${currentPort}, Enter 유지): `, `Web server port (current: ${currentPort}, Enter to keep): `),
      say
    );
    const finalPort = portInput && /^\d+$/.test(portInput) ? portInput : currentPort;
    if (portInput && /^\d+$/.test(portInput)) {
      config.setEnvVariable('PORT', finalPort);
      say(t(`  -> 웹 서버 포트 저장: ${finalPort}`, `  -> Saved web server port: ${finalPort}`));
    }

    const finalStatus = config.getEnvStatus(true);
    say('\n========================================================');
    say(t('초기 설정 마법사 완료!', 'Onboarding Setup Complete!'));
    say(`  .env       : ${finalStatus.envPath}`);
    say(`  API Keys   : ${finalStatus.hasAnyApiKey ? t('설정됨', 'Configured') : t('미설정 (/key 또는 brain init으로 언제든 추가)', 'Not set (add anytime via /key or brain init)')}`);
    say(`  Approval   : ${chosenApprovalMode || approvalGrants.getMode()}`);
    say(`  Web Port   : ${finalPort}`);
    say(t('\n다음 명령으로 바로 시작하세요:', '\nRecommended next steps:'));
    say(`  • ${bin} doctor              — ${t('환경·API·게이트웨이 진단', 'Verify environment, API & gateway')}`);
    say(`  • ${bin}                     — ${t('터미널 대화형 REPL 시작', 'Start interactive terminal REPL')}`);
    say(`  • ${bin} serve ${finalPort}          — ${t('웹 콕핏 실행', 'Open Web Cockpit')}`);
    say(`  • ${bin} yongyeon            — ${t('용연 3D 성소 실행 (포트 3299)', 'Launch Yongyeon 3D Sanctuary (port 3299)')}`);
    if (process.platform === 'win32') {
      say(`  • ${bin} gateway startup     — ${t('창 없는 Windows 자동 시작 게이트웨이 등록', 'Register windowless Windows logon gateway')}`);
    } else {
      say(`  • ${bin} gateway start       — ${t('24/7 백그라운드 게이트웨이 실행', 'Start 24/7 background gateway')}`);
    }
    say('========================================================\n');

    return {
      locale,
      configuredProviders,
      approvalMode: chosenApprovalMode,
      verifiedPlatforms,
      envPath: finalStatus.envPath,
    };
  } finally {
    if (shouldCloseRl) {
      rl.close();
    }
  }
}

export default runInteractiveEnvWizard;
