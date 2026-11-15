// src/commands/system.ts
// System & Configuration Slash Commands: /setup, /config, /clear, /help

import config from '../infra/config';
import modelManager from '../models';
import contextManager from '../core/context/context';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types';

export const setupHandler: SlashCommandHandler = {
  name: 'setup',
  description: '간편 설정 마법사 (모델, 파이프라인, API 키, 프로파일 원클릭 설정)',
  category: 'system',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const step = args[0];
    const session = ctx.session;
    const runner = ctx.runner;

    if (!step) {
      return {
        output: `=== ⚙️ Brain 간편 설정 마법사 • Setup Wizard ===\n` +
          `Select an option number to configure your agent harness:\n\n` +
          `[1] 🤖 AI 모델 선택 및 3단계 파이프라인 등록 • AI Model Selection & 3-Stage Pipeline\n` +
          `[2] 🔑 API 키 현황 및 간편 등록 • API Key Status & Setup\n` +
          `[3] 👤 에이전트 작업 모드/프로파일 변경 • Agent Profile Switching\n` +
          `[4] 📋 자율 기획(Plan) 모드 설정 • Autonomous Planning Mode\n` +
          `[5] 🎯 작업 특화 모델 설정 • Task-Specialized Models (Coding/Vision/Reasoning)\n` +
          `[6] 🛠️ 고급 개발자 설정 • Advanced Developer Settings\n` +
          `[7] 📄 .env 환경변수 통합 관리 및 온보딩 (/env) • Environment Variables & Onboarding\n` +
          `[8] 🤖 24/7 메시징 게이트웨이 연동 (Telegram / Slack / Discord) • Messaging Gateway Wizard\n\n` +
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
          output: `=== 🚀 AI Models & 3-Stage Pipeline Setup (작업 모델 및 3단계 파이프라인 설정) ===\n` +
            `[A] 🏗️ 3단계 협업 파이프라인 프리셋 (설계 ➡️ 실행 ➡️ 검증) • 3-Stage Collaborative Pipeline [Recommended]\n${pipeRows}\n\n` +
            `[B] 🤖 단일 AI 모델 프리셋 • Single AI Model Presets\n${singleRows}\n\n` +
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
        session.context.activeModel = newStages.worker;

        return {
          output: `✅ [3단계 작업 파이프라인 설정 완료 / 3-Stage Pipeline Configured] '${applied.name}' preset active!\n` +
            `• 📋 [Stage 1] Plan (Planner / 작업설계):   ${newStages.planner}\n` +
            `• 🔨 [Stage 2] Work (Worker / 작업수행):    ${newStages.worker}\n` +
            `• 🔍 [Stage 3] Verify (Verifier / 결과검증): ${newStages.verifier}\n\n` +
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
        session.context.activeModel = res.preset.id;

        let keyNotice = '';
        if (!res.hasKey) {
          keyNotice = `\n\n⚠️ 주의: ${res.preset.apiKeyEnv} 키가 아직 등록되지 않았습니다.\n👉 키 등록: /key ${res.preset.apiKeyProvider} <내API키> (또는 /setup 2)`;
        }

        return {
          output: `✅ [단일 모델 설정 완료] '${res.preset.name}'이(가) 활성 AI 모델로 설정되었습니다!${keyNotice}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (choice === String(pipePresets.length + singlePresets.length + 1) || choice === 'custom') {
        return {
          output: `=== 🛠️ 커스텀 모델 수동 등록 안내 ===\n` +
            `사용법: /model add <id> <endpoint> <modelName> [contextWindow]\n` +
            `예시: /model add my-model openrouter meta-llama/llama-3.3-70b-instruct 128000`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const res = modelManager.applyPreset(choice);
        if (!session.context) session.context = {};
        session.context.model = res.preset.id;
        session.context.activeModel = res.preset.id;
        return {
          output: `✅ [설정 완료] '${res.preset.name}' 모델이 활성화되었습니다!`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ 프리셋 적용 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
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
        output: `=== 📋 자율 기획(Plan) 모드 설정 ===\n` +
          `현재 상태: ${isPlan ? '🟢 활성 (ON)' : '⚪ 비활성 (OFF)'}\n\n` +
          `[1] Plan 모드 켜기 (/setup 4 1 또는 /plan on)\n` +
          `    - 복잡한 작업을 단계별 계획으로 먼저 세우고 승인 후 실행\n` +
          `[2] Plan 모드 끄기 (/setup 4 2 또는 /plan off)\n` +
          `    - 지시 즉시 신속하게 직접 실행\n\n` +
          `💡 팁: 플래그를 켜지 않아도, 언제든 '/plan <작업>' 또는 '[플랜] <작업>' 키워드를 앞에 붙이면 1회성으로 즉시 플랜 모드가 가동됩니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (step === '5') {
      return runner.handleSlashCommand(session, args[1] ? `/model specialize ${args.slice(1).join(' ')}` : '/model specialize');
    }

    if (step === '6') {
      return {
        output: `=== 🛠️ 고급 개발자 설정 (커스텀 옵션) ===\n` +
          `기본 선택지 외에 개발자가 직접 자유롭게 커스텀할 수 있는 명령어입니다:\n\n` +
          `• 모델 수동 등록: /model add <id> <endpoint> <modelName> [contextWindow]\n` +
          `• 모델 삭제:     /model remove <id>\n` +
          `• 모델 상세 정보: /model info <id>\n` +
          `• 환경설정 조회: /config get <key>\n` +
          `• 환경설정 변경: /config set <key> <value>\n` +
          `• 전체 설정 확인: /config list\n` +
          `• .env 변수 설정: /env set <KEY> <VALUE>`,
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
        '=== 🤖 24/7 메시징 게이트웨이 설정 • Gateway Setup ===',
        `• Telegram : ${tgReady ? `✅ 설정됨 (세션: telegram-${gwCfg.telegram?.chatId || '<chatId>'})` : '⚪ 미설정'}`,
        `• Slack    : ${slackReady ? `✅ 설정됨 (${gwCfg.slack?.appToken ? 'Socket Mode' : 'REST'}, 세션: slack-${gwCfg.slack?.defaultChannelId || '<channelId>'})` : '⚪ 미설정'}`,
        `• Discord  : ${discordReady ? `✅ 설정됨 (세션: discord-${gwCfg.discord?.defaultChannelId || '<channelId>'})` : '⚪ 미설정'}`,
      ];

      const subArg = (args[1] || '').toLowerCase();
      if (subArg === 'test' || subArg === 'verify') {
        const { verifyGatewayConnection } = require('../cli/gateway-wizard');
        lines.push('', '🔎 live 연결 검증 결과:');
        for (const p of ['telegram', 'slack', 'discord'] as const) {
          const res = await verifyGatewayConnection(p);
          lines.push(`  • ${p}: ${res.ok ? '✅' : '⚪'} ${res.detail}`);
        }
      }

      lines.push(
        '',
        '🧙 대화형 게이트웨이 마법사 (터미널):',
        '  • brain gateway setup                 (Telegram / Slack / Discord 통합 마법사)',
        '  • brain gateway setup --platform slack (특정 플랫폼 바로 설정)',
        '  • brain gateway start                  (백그라운드 데몬 시작)',
        '',
        '⚡ 현재 세션에서 빠른 .env 키 설정:',
        '  • /env set TELEGRAM_BOT_TOKEN=<token> TELEGRAM_CHAT_ID=<id>',
        '  • /env set SLACK_BOT_TOKEN=xoxb-... SLACK_APP_TOKEN=xapp-... SLACK_CHANNEL_ID=C...',
        '  • /env set DISCORD_BOT_TOKEN=<token> DISCORD_CHANNEL_ID=<id>',
        '  • /setup 8 verify                      (현재 설정된 봇 토큰 즉시 검증)'
      );
      return {
        output: lines.join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    return { output: `알 수 없는 설정 번호입니다: ${step}\n/setup 을 입력하여 메뉴를 확인하세요.`, stats: { apiCalls: 0, tokens: 0 } };
  },
};

export const envHandler: SlashCommandHandler = {
  name: 'env',
  aliases: ['dotenv'],
  description: '.env 환경변수 통합 현황 조회, 직접 설정 및 온보딩 (/env [list|set|unset|init|path])',
  category: 'system',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'init' || sub === 'template') {
      const envPath = config.ensureEnvTemplate();
      return {
        output: `✅ [.env 템플릿 준비 완료]\n` +
          `• 파일 경로: ${envPath}\n\n` +
          `👉 빠른 설정 절차:\n` +
          `  1. 터미널 대화형 마법사 실행: brain init (또는 brain env wizard)\n` +
          `  2. CLI에서 즉시 키 등록:     /env set GEMINI_API_KEY <내_API_키>\n` +
          `  3. 웹 대시보드에서 설정:     brain serve 실행 후 상단 [⚙️ 환경설정 (.env)] 클릭`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'path') {
      const status = config.getEnvStatus(true);
      return {
        output: `=== 📂 .env 환경설정 파일 경로 및 우선순위 ===\n` +
          `• 현재 활성 .env 경로: ${status.envPath} (${status.exists ? '존재함' : '미생성 - /env init 으로 생성 가능'})\n\n` +
          `[로딩 우선순위 (Hierarchical Override)]\n` +
          `  1순위: 현재 작업 디렉터리 (<workspace>/.env)\n` +
          `  2순위: 사용자 글로벌 홈 (~/.brain/.env)\n` +
          `  3순위: 패키지 루트 기본 (.env)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'set') {
      const envKey = args[1];
      const envVal = args.slice(2).join(' ');
      if (!envKey || envVal === undefined || envVal === '') {
        return {
          output: `사용법: /env set <KEY> <VALUE>\n` +
            `예시:\n` +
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
          output: `✅ [.env 저장 및 즉시 반영 완료]\n` +
            `• 변수명: ${res.key}\n` +
            `• 설정값: ${res.maskedValue}\n` +
            `• 저장소: ${res.envPath}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ .env 설정 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    if (sub === 'unset' || sub === 'delete' || sub === 'remove' || sub === 'clear') {
      const envKey = args[1];
      if (!envKey) {
        return { output: `사용법: /env unset <KEY> (예: /env unset OPENAI_API_KEY)`, stats: { apiCalls: 0, tokens: 0 } };
      }
      config.unsetEnvVariable(envKey);
      return {
        output: `🗑️ 환경변수 '${envKey.toUpperCase()}'가 .env 및 런타임에서 제거되었습니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // Default: /env or /env list or /env status
    const status = config.getEnvStatus(true);
    const renderGroup = (cat: string, title: string) => {
      const items = status.variables.filter((v) => v.category === cat);
      if (items.length === 0) return '';
      const rows = items.map((item) => {
        const badge = item.isSet ? `✅ ${item.value}` : (item.defaultValue ? `⚪ 미설정 (기본: ${item.defaultValue})` : '❌ 미설정');
        return `  • ${item.key.padEnd(24)} : ${badge.padEnd(26)} | ${item.label}`;
      }).join('\n');
      return `[${title}]\n${rows}\n\n`;
    };

    const onboardingBanner = status.needsOnboarding
      ? `⚠️ [온보딩 필요] 현재 등록된 AI 프로바이더 API 키가 없습니다!\n` +
        `   👉 가장 빠른 설정: '/env set GEMINI_API_KEY <키>' 또는 터미널에서 'brain init' 실행\n\n`
      : `🟢 [정상] 최소 1개 이상의 AI 프로바이더 API 키가 활성화되어 있습니다.\n\n`;

    return {
      output: `=== 📄 Brain .env 환경변수 통합 현황 ===\n` +
        `📂 활성 .env 경로: ${status.envPath}\n` +
        onboardingBanner +
        renderGroup('providers', '1. 🔑 AI 모델 프로바이더 API 키') +
        renderGroup('gateway', '2. 🤖 24/7 자율 비서 & 게이트웨이') +
        renderGroup('server', '3. 🌐 웹 서버 & 에이전트 백엔드') +
        renderGroup('custom', '4. 🧩 사용자 정의 환경변수') +
        `👉 명령어 안내:\n` +
        `  • 변수 설정/변경: /env set <KEY> <VALUE> (예: /env set GEMINI_API_KEY AIza...)\n` +
        `  • 변수 삭제:     /env unset <KEY>\n` +
        `  • 템플릿 초기화: /env init\n` +
        `  • 대화형 마법사: 터미널에서 'brain init' 또는 'brain env wizard' 실행`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const configHandler: SlashCommandHandler = {
  name: 'config',
  description: '런타임 및 시스템 환경설정 조회 및 변경 (/config list|get|set|key)',
  category: 'system',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'list') {
      const masked = config.getAll(true);
      const keysSummary = Object.entries(masked.keys || {})
        .map(([p, k]) => `  • ${p.padEnd(12)}: ${k ? k : '(미설정)'}`)
        .join('\n');
      return {
        output: `=== Brain 시스템 및 사용자 환경 설정 ===\n` +
          `💡 간편한 번호 선택 설정을 원하시면 '/setup' 을 입력하세요.\n\n` +
          `[기본 실행 설정]\n` +
          `• Default Profile: ${masked.default?.profile || 'developer'}\n` +
          `• Default Model:   ${masked.default?.model || modelManager.defaultModelId}\n` +
          `• Default Role:    ${masked.default?.role || masked.default?.profile || 'developer'}\n` +
          `• Default Template:${masked.default?.template || 'code-edit'}\n\n` +
          `[API 키 설정 현황 (.env)]\n${keysSummary}\n\n` +
          `사용법:\n• 간편 설정 마법사: /setup\n• API 키 등록: /key <번호|이름> <apiKey>\n• 값 조회: /config get <key>\n• 값 변경: /config set <key> <value>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'get') {
      const key = args[1];
      if (!key) return { output: '사용법: /config get <key>', stats: { apiCalls: 0, tokens: 0 } };
      const val = config.get(key);
      return {
        output: `• [Config] ${key} = ${val !== undefined ? (typeof val === 'object' ? JSON.stringify(val) : String(val)) : '(undefined)'}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'set') {
      const key = args[1];
      const val = args.slice(2).join(' ');
      if (!key || val === undefined) return { output: '사용법: /config set <key> <value>', stats: { apiCalls: 0, tokens: 0 } };
      let parsed = val;
      try { parsed = JSON.parse(val); } catch (_) {}
      config.set(key, parsed);
      if (key === 'default.model') {
        try { modelManager.setDefaultModel(String(parsed)); } catch (_) {}
      }
      return {
        output: `✅ 설정 [${key}]가 '${val}'(으)로 런타임 적용되었습니다.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'key') {
      const provider = args[1];
      const keyVal = args[2];
      if (!provider || !keyVal) {
        return {
          output: `사용법: /config key <provider> <apiKey>\n지원 프로바이더: [gemini, openai, openrouter, anthropic, nvidia, telegram]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = config.setApiKey(provider, keyVal);
        return {
          output: `✅ [API Key 저장 완료] 프로바이더 '${res.provider}' 키가 .env(${res.envKey})에 영구 저장되고 모델이 재초기화되었습니다.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ API 키 설정 실패: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }
  },
};

export const clearHandler: SlashCommandHandler = {
  name: 'clear',
  description: '현재 세션 히스토리와 컨텍스트 메모리 초기화',
  category: 'system',
  async execute(_args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    ctx.session.history = [];
    contextManager.reset(ctx.session);
    return {
      output: `✨ 세션 히스토리와 컨텍스트 메모리가 초기화되었습니다.`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const helpHandler: SlashCommandHandler = {
  name: 'help',
  aliases: ['?'],
  description: 'Display all available slash commands & guide (전체 명령어 안내)',
  category: 'system',
  async execute(): Promise<CommandExecutionResult> {
    return {
      output: `=== 🧠 Brain Agent CLI 명령어 안내 • Commands & Guide (v2.0.0) ===\n\n` +
        `[1. ⚙️ 간편 설정 및 모드 (추천)] • Quick Setup & Modes (Recommended)\n` +
        `  • /setup              - Quick setup wizard: 3-stage pipeline, models, keys (간편 설정 마법사)\n` +
        `  • /model [list|<no>]  - List registered AI models & switch active model (/model 1)\n` +
        `  • /model pipeline [<n>] - Inspect 3-stage pipeline (Plan ➡️ Work ➡️ Verify) & apply presets\n` +
        `  • /profile [list|<no>]- Switch agent role mode (developer, chat, game-developer, reviewer)\n` +
        `  • /key [provider] [k] - Configure API key credentials (/key 1 <my-key>)\n` +
        `  • /env [list|set|init]- Inspect and configure .env variables (/env set <KEY> <VAL>)\n` +
        `  • /plan <objective>   - Execute 3-stage autonomous pipeline ([Plan] <task>)\n` +
        `  • /compact [n|prompt] - Compact prior dialogue history to conserve token budget (/compact 2)\n` +
        `  • /status             - Inspect active session, 3-stage pipeline, active model, and memory\n` +
        `  • /clear              - Clear conversation history and active context\n` +
        `  • /help               - Display full command guide\n\n` +
        `[2. 🛠️ 고급 개발자 설정 (커스텀)] • Advanced Developer Settings (Custom)\n` +
        `  • /model role <p|w|v> <id> - Configure individual stage model manually (plan|work|verify)\n` +
        `  • /model preset [<no>]- Apply recommended AI model preset\n` +
        `  • /model add <id> ... - Register custom endpoint or model dynamically\n` +
        `  • /model remove <id>  - Remove registered model\n` +
        `  • /model default <id> - Set persistent default model\n` +
        `  • /model info <id>    - Inspect model specifications and pricing\n` +
        `  • /config [list|get|set]- View and mutate runtime configuration directly\n\n` +
        `[3. 세션 & 기억 시스템] • Session & Memory Management\n` +
        `  • /session [list|<id>|delete <id>] - View, switch, and delete sessions\n` +
        `  • /memory             - Inspect persistent long-term memories (.brain/memories.md)\n` +
        `  • /remember <content> - Add persistent knowledge and rules across sessions\n` +
        `  • /forget <keyword>   - Delete matching long-term memories\n` +
        `  • /chronicle [reflect]- View agent episodic chronicle and internal reflection\n` +
        `  • /skills [install|uninstall] - Explore skill catalog & download remote skills\n\n` +
        `[4. 24/7 자율 비서 & 고급 제어] • 24/7 Autonomous Assistant & Advanced Controls\n` +
        `  • /tasks              - Inspect 24/7 background task queue\n` +
        `  • /task <title> | <prompt> - Submit background assistant task (/task cancel <id>)\n` +
        `  • /cron [list|add|remove|run] - Schedule recurring cronjobs (e.g. /cron add "0 8 * * *" "Briefing" --deliver telegram)\n` +
        `  • /logs [stats|tail|errors|clean|sensor] - Inspect data usage, logs & proactive diagnostics\n` +
        `  • /briefing           - View recently completed assistant briefings\n` +
        `  • /goal <objective>   - Autonomous 5-stage project decomposition & kickoff\n` +
        `  • /harness2 [status|domains|guidance|reflect] - Google Research Harness² recursive knowledge\n` +
        `  • /approve [feedback] - Approve Tier 4 high-risk operation (HITL)\n` +
        `  • /reject [reason]    - Reject Tier 4 high-risk operation (HITL)`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const initHandler: SlashCommandHandler = {
  name: 'init',
  description: '세션 상태 및 컨텍스트 캐시 재초기화 (/init)',
  category: 'system',
  async execute(_args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const stateManager = require('../infra/state').default || require('../infra/state');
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


