// src/wizards/init-wizard.ts
// Bilingual Interactive CLI Onboarding & .env Setup Wizard (brain init / brain setup / brain env wizard)

import fs from 'fs';
import os from 'os';
import path from 'path';
import readline from 'readline';
import config from '../infra/config/index.js';
import PATHS, { isBrainHomeOverridden, isDataDirOverridden, isTestEnvironment } from '../infra/paths.js';
import modelManager, { formatRoutingAdvisorResult } from '../models/index.js';
import approvalGrants, { type ApprovalMode } from '../guards/approval-grants.js';
import { verifyGatewayConnection } from './gateway-wizard.js';
import type { GatewayPlatform } from '../kernel/contracts/gateway.js';

export interface EnvWizardOptions {
  existingRl?: readline.Interface;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  verifyPlatform?: (platform: GatewayPlatform) => Promise<{ ok: boolean; detail: string }>;
}

export type WizardLocale = 'ko' | 'en';

export interface InitWizardResult {
  locale: WizardLocale;
  configuredProviders: string[];
  approvalMode?: ApprovalMode;
  verifiedPlatforms: GatewayPlatform[];
  envPath: string;
}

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
): Promise<InitWizardResult> {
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

    // ── Step 1/5: AI Provider API Keys (dynamically derived, multi-provider loop) ──
    const aiEntries = config.getKeyRegistryEntries('ai');
    const providerItems = [
      ...aiEntries.map((entry, idx) => ({
        no: String(idx + 1),
        id: entry.id,
        aliases: entry.aliases,
        endpoint: entry.endpoint || entry.id,
        env: entry.env,
        name: entry.name,
      })),
      {
        no: String(aiEntries.length + 1),
        id: 'ollama',
        aliases: ['local'],
        endpoint: 'ollama',
        env: '',
        name: 'Ollama Local Offline (Zero API key)',
      },
    ];

    const primaryCloudIds = new Set(['gemini', 'openrouter', 'openai', 'anthropic', 'nvidia']);
    let chosenEndpoint = '';
    let addingProvider = true;
    while (addingProvider) {
      const envStatus = config.getEnvStatus(true);
      say(`\n[Step 1/5] ${t('AI 모델 프로바이더 설정 (폴백용 복수 등록·쉼표 일괄 선택 가능)', 'Configure AI Model Providers (multi-key fallback & comma batch supported)')}`);
      const renderProviderRow = (p: (typeof providerItems)[number]) => {
        if (!p.env) {
          say(`  [${p.no.padStart(2, ' ')}] ⚪ ${p.id.padEnd(11)} ${p.name.padEnd(32)} : ${t('로컬 엔드포인트', 'Local endpoint')}`);
          return;
        }
        const found = envStatus.variables.find((v) => v.key === p.env);
        const icon = found?.isSet ? '✅' : '⚪';
        const badge = found?.isSet
          ? t(`설정됨 (${found.value})`, `Configured (${found.value})`)
          : t('미설정', 'Not set');
        say(`  [${p.no.padStart(2, ' ')}] ${icon} ${p.id.padEnd(11)} ${p.name.padEnd(32)} : ${badge}`);
      };

      const primaryGroup = providerItems.filter((p) => p.env && primaryCloudIds.has(p.id));
      const extraCloudGroup = providerItems.filter((p) => p.env && !primaryCloudIds.has(p.id));
      const localGroup = providerItems.filter((p) => !p.env);

      say(`  ${t('── 주요 클라우드 ──', '── Primary Cloud ──')}`);
      for (const p of primaryGroup) renderProviderRow(p);
      if (extraCloudGroup.length > 0) {
        say(`  ${t('── 고속·오픈웨이트 클라우드 ──', '── Fast & Open-Weight Cloud ──')}`);
        for (const p of extraCloudGroup) renderProviderRow(p);
      }
      if (localGroup.length > 0) {
        say(`  ${t('── 로컬 오프라인 ──', '── Local Offline ──')}`);
        for (const p of localGroup) renderProviderRow(p);
      }
      say(`  [s] ${t('건너뛰기 / 다음 단계로 (Enter)', 'Skip / Continue (Enter)')}`);

      const maxNo = providerItems.length;
      const providerChoice = await askQuestion(
        rl,
        t(
          `\n설정할 프로바이더 번호/ID (1~${maxNo}, 예: 1 또는 groq 또는 1,groq, Enter 건너뛰기): `,
          `\nSelect provider number/ID (1~${maxNo}, e.g. 1 or groq or 1,groq, Enter to skip): `
        ),
        say
      );
      const tokens = providerChoice
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const selectedList = tokens
        .map((tok) => providerItems.find((p) => p.no === tok || p.id === tok || p.aliases.includes(tok)))
        .filter((p): p is (typeof providerItems)[number] => Boolean(p));

      if (selectedList.length === 0) {
        addingProvider = false;
        break;
      }

      for (const selected of selectedList) {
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
            if (!configuredProviders.includes(selected.id)) configuredProviders.push(selected.id);
            say(t(`  -> ${selected.env} 저장 완료.`, `  -> Saved ${selected.env} to .env.`));
          } else {
            say(t('  -> 빈 입력으로 건너뛰었습니다.', '  -> Empty input, skipped.'));
          }
        } else {
          if (!configuredProviders.includes('ollama')) configuredProviders.push('ollama');
          say(t('  -> 로컬 Ollama 엔드포인트를 선택했습니다 (키 불필요).', '  -> Selected local Ollama endpoint (no key required).'));
        }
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
    const endpointsToSync = Array.from(
      new Set([
        ...configuredProviders
          .map((pid) => {
            const found = aiEntries.find((e) => e.id === pid);
            return found?.endpoint || pid;
          })
          .filter(Boolean),
        effectiveEndpoint,
      ])
    );
    if (!isTestEnvironment() && (configuredProviders.length > 0 || effectiveEndpoint !== 'ollama' || localOllamaModels.length > 0)) {
      try {
        say(
          t(
            `\n🔄 '${endpointsToSync.join(', ')}' 최신 모델 카탈로그 동기화 및 검증 중...`,
            `\n🔄 Syncing & probing latest models for '${endpointsToSync.join(', ')}'...`
          )
        );
        const syncReport = await modelManager.syncVendorCatalog({
          endpoints: endpointsToSync,
          probe: true,
          probeLimit: Math.max(4, endpointsToSync.length * 3),
          autoEnrich: true,
          autoHealSlots: true,
          timeoutMs: 6000,
        });
        const verifiedCount = (syncReport.probed || []).filter((p) => p.status === 'verified').length;
        say(
          t(
            `  -> 동기화 완료 (+${syncReport.added.length} 신규, ${verifiedCount} 검증됨).`,
            `  -> Synced (+${syncReport.added.length} added, ${verifiedCount} verified).`
          )
        );
      } catch {
        say(t('  -> 온라인 동기화를 건너뛰고 기본/등록 카탈로그를 사용합니다.', '  -> Offline/skipped live sync; using registered/default catalog.'));
      }
    }
    const epDefaults = modelManager.getProviderDefaults(effectiveEndpoint);
    const featureBindings = typeof modelManager.getFeatureModels === 'function' ? modelManager.getFeatureModels() : {};
    const hasMultiOrHybrid = endpointsToSync.length > 1 || (localOllamaModels.length > 0 && effectiveEndpoint !== 'ollama');
    say(`\n[Step 2/5] ${t(`모델 파이프라인 & 승인 모드 (감지: ${effectiveEndpoint})`, `Model Pipeline & Approval Mode (detected: ${effectiveEndpoint})`)}`);
    say(
      `  [1] ${t('3단계 협업 파이프라인 [권장]', '3-Stage Pipeline [Recommended]')} (${epDefaults.planner} -> ${epDefaults.worker} -> ${epDefaults.verifier})`
    );
    say(`  [2] ${t('단일 기본 모델', 'Single default model')} (${epDefaults.default})`);
    say(`  [3] ${t('로컬 오프라인 Ollama 파이프라인 (키 불필요)', 'Local Offline Ollama pipeline (zero key)')}`);
    say(
      `  [4] ${t(
        `AI 라우팅 어드바이저 (${hasMultiOrHybrid ? '복수 프로바이더·로컬 통합 분석' : '실측 기반 추천'})`,
        `AI Routing Advisor (${hasMultiOrHybrid ? 'analyze all configured providers + local' : 'telemetry-backed advice'})`
      )}`
    );
    say(`  [s] ${t(`현재 설정 유지 (${modelManager.defaultModelId})`, `Keep current (${modelManager.defaultModelId})`)}`);
    if (Object.keys(featureBindings).length > 0) {
      const featSummary = Object.entries(featureBindings)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ');
      say(`  ℹ️ ${t('멀티모달 기능 슬롯', 'Multi-modal feature slots')}: ${featSummary}`);
      say(`     ${t('(변경: /model feature | 카탈로그 갱신: /model sync, /model enrich)', '(Customize: /model feature | Sync catalog: /model sync, /model enrich)')}`);
    }

    const modelChoice = await askQuestion(
      rl,
      t('\n모델 구성을 선택하세요 (1~4, Enter 유지): ', '\nSelect model setup (1~4, Enter to keep): '),
      say
    );
    if (modelChoice === '4') {
      try {
        const advisorScope = localOllamaModels.length > 0 && effectiveEndpoint !== 'ollama' ? 'hybrid' : 'multi';
        say(t(`\n🧠 AI 라우팅 어드바이저 실행 중 (scope=${advisorScope})...`, `\n🧠 Running AI Routing Advisor (scope=${advisorScope})...`));
        const preview = await modelManager.adviseRoutingAsync({ scope: advisorScope, goal: 'balanced', apply: false });
        say(formatRoutingAdvisorResult(preview));
        const confirmApply = await askQuestion(
          rl,
          t('\n이 추천 구성을 적용할까요? (Y/n): ', '\nApply this recommendation? (Y/n): '),
          say
        );
        if (isYes(confirmApply, true)) {
          await modelManager.adviseRoutingAsync({
            scope: advisorScope,
            goal: 'balanced',
            apply: true,
            judgeModel: preview.judgeModel || undefined,
            invokeJudge: async () =>
              JSON.stringify({
                defaultModel: preview.recommendation.defaultModel,
                stages: preview.recommendation.stages,
                specialized: preview.recommendation.specialized,
                rationale: preview.recommendation.rationale,
                summary: preview.recommendation.summary,
              }),
          });
          say(t('  -> AI 라우팅 어드바이저 추천 적용 완료.', '  -> Applied AI Routing Advisor recommendation.'));
        }
      } catch (err: any) {
        say(t(`  -> 어드바이저 실행 실패: ${err?.message || err}`, `  -> Advisor failed: ${err?.message || err}`));
      }
    } else if (modelChoice === '1') {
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

    const ttsProvider = String(config.get('voice.tts.provider', 'os:local'));
    const sttProvider = String(config.get('voice.stt.provider', 'auto'));
    const tgVoiceMode = String(config.get('voice.channels.telegram.outboundVoiceReply', 'disabled'));
    say(`  • Voice (Unified) : TTS=${ttsProvider} | STT=${sttProvider} | Telegram Reply=${tgVoiceMode} (${t('/setup 10에서 변경', 'configure via /setup 10')})`);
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
    say(`  Providers  : ${configuredProviders.length > 0 ? configuredProviders.join(', ') : (finalStatus.hasAnyApiKey ? t('기존 설정 유지', 'Existing keys kept') : t('미설정 (/key 또는 brain init으로 언제든 추가)', 'Not set (add anytime via /key or brain init)'))}`);
    say(`  Model      : ${modelManager.defaultModelId}`);
    say(`  Approval   : ${chosenApprovalMode || approvalGrants.getMode()}`);
    say(`  Voice      : TTS=${config.get('voice.tts.provider', 'os:local')} | STT=${config.get('voice.stt.provider', 'auto')}`);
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

export const runInitWizard = runInteractiveEnvWizard;
export default runInteractiveEnvWizard;
