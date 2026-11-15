// src/main.ts
// Brain Harness CLI — 메인 루프
// runner.run()은 { output, stats } 를 반환합니다 (result 중첩 제거됨).

import path from 'path';
import readline from 'readline';
import runner from '../core/engine/runner';
import config from '../infra/config';
import FlagParser from '../core/utils/flag-parser';
import type { Session, EngineResult } from 'types';

import stateManager from '../infra/state';
import PATHS from '../infra/paths';
import ui from './ui';
import handlers from './cli-handlers';
import commandRegistry from '../commands';
import HarnessGateway from '../gateway/index';
import { ensureBrainHomeInitialized } from '../infra/bootstrap';
import { PACKAGE_VERSION } from '../infra/version';
import { resolveHistoryLimit } from '../core/profile/profile-utils';

const GatewayConstructor: any = (HarnessGateway as any).default || HarnessGateway;
let _gatewayInstance: any = null;
function getGateway(): any {
  if (!_gatewayInstance) {
    _gatewayInstance = new GatewayConstructor({
      dataDir: PATHS.gateway,
      telegram: {
        botToken: config.get('gateway.telegram.botToken'),
        chatId: config.get('gateway.telegram.chatId'),
        allowedChatIds: config.get('gateway.telegram.allowedChatIds'),
      },
      slack: {
        botToken: config.get('gateway.slack.botToken'),
        appToken: config.get('gateway.slack.appToken'),
        channelId: config.get('gateway.slack.channelId'),
        allowedChannelIds: config.get('gateway.slack.allowedChannelIds'),
      },
      discord: {
        botToken: config.get('gateway.discord.botToken'),
        channelId: config.get('gateway.discord.channelId'),
        allowedChannelIds: config.get('gateway.discord.allowedChannelIds'),
      },
    });
  }
  return _gatewayInstance;
}

export interface CliContext {
  currentSessionId: string;
  session: Session | null;
}

export const command = async (input: string, context: CliContext): Promise<string> => {
  const isGateCmd = input.trim().toLowerCase().startsWith('/gate');
  const updates = await handlers.handleCommand(input, {
    session: context.session,
    currentSessionId: context.currentSessionId,
    stateManager,
    ui,
    gateway: isGateCmd ? getGateway() : undefined,
  });

  if (updates.session) context.session = updates.session;
  if (updates.currentSessionId) context.currentSessionId = updates.currentSessionId;
  return updates.message || 'Command executed.';
};

export const main = async (): Promise<void> => {
  // 1. 최초 구동 시 ~/.brain 환경 및 설정 파일 자동 초기화 (Hermes Onboarding Pattern)
  ensureBrainHomeInitialized();

  // 터미널 원샷(One-shot) 서브커맨드 처리 (예: brain model list, brain config list, brain help 등)
  const args = process.argv.slice(2);

  // Hermes/Claude Code 스타일: -C / --workspace 플래그 지원 (작업 디렉터리 동적 바인딩)
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '-C' || args[i] === '--workspace' || args[i] === '-w') && args[i + 1]) {
      const targetWorkspace = args[i + 1];
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const pathGuard = require('../guards/path-guard').default || require('../guards/path-guard');
      pathGuard.setWorkspaceRoot(targetWorkspace);
      args.splice(i, 2);
      break;
    }
  }

  if (args.length > 0) {
    const subCmd = args[0].toLowerCase();

    // Version flag
    if (subCmd === '-v' || subCmd === '--version' || subCmd === 'version') {
      console.log(`🧠 Brain Agent v${PACKAGE_VERSION} (Unified Production Major)`);
      process.exit(0);
    }

    // Help flag
    if (subCmd === '-h' || subCmd === '--help' || subCmd === 'help') {
      const isKo = (process.env.BRAIN_LOCALE || process.env.LANG || '').toLowerCase().startsWith('ko');
      if (isKo) {
        console.log(`
🧠 Brain Agent CLI v${PACKAGE_VERSION} — Autonomous AI Agent Harness

Usage:
  brain                        대화형 REPL 대화 세션 시작
  brain "<prompt>"             단일 명령 자율 실행 (One-shot Execution)
  brain -p "<prompt>"          단일 프롬프트 명시적 실행
  brain -C <dir>               특정 작업 디렉터리(Workspace) 바인딩

Management & Services:
  brain init                   대화형 .env 환경변수 및 API 키 온보딩 마법사
  brain env [list|set|unset]   .env 환경변수 조회 및 즉시 설정/삭제
  brain setup                  대화형 설정 메뉴 (모델/API키/파이프라인)
  brain doctor                 시스템 및 API 키 환경 진단
  brain serve [port]           웹 대시보드 서버 실행 (기본: 3199)
  brain gateway <cmd>          메시징 게이트웨이 제어 (setup|start|stop|status|restart)

Subcommands:
  brain model [list|add|use]   모델 관리 및 전환
  brain profile [list|<name>]  에이전트 모드/프로파일 전환 (developer, architect, elena 등)
  brain status                 현재 세션 및 파이프라인 상태 확인
  brain tasks                  24/7 백그라운드 태스크 목록
  brain cron [list|add|pause]  정기 크론 작업 관리
  brain memory                 장기 기억 목록 및 관리
`);
      } else {
        console.log(`
🧠 Brain Agent CLI v${PACKAGE_VERSION} — Autonomous AI Agent Harness

Usage:
  brain                        Start interactive REPL session
  brain "<prompt>"             One-shot autonomous execution
  brain -p "<prompt>"          Explicit prompt execution
  brain -C <dir>               Bind specific workspace directory

Management & Services:
  brain init                   Interactive .env onboarding wizard
  brain env [list|set|unset]   View, set, or unset .env environment variables
  brain setup                  Interactive setup wizard (model/pipeline/keys)
  brain doctor                 System health and API key diagnostics
  brain serve [port]           Start web dashboard server (default: 3199)
  brain gateway <cmd>          Control 24/7 gateway daemon (setup|start|stop|status|restart)

Subcommands:
  brain model [list|add|use]   Model management and switching
  brain profile [list|<name>]  Switch agent profile (developer, architect, chat, etc.)
  brain status                 Display session, token, and pipeline status
  brain tasks                  24/7 background task queue
  brain cron [list|add|pause]  Scheduled cronjob management
  brain memory                 Long-term memory management
`);
      }
      process.exit(0);
    }

    // 0. brain init / brain env wizard / brain setup wizard (대화형 .env 온보딩 마법사)
    if (
      subCmd === 'init' ||
      (subCmd === 'env' && args[1]?.toLowerCase() === 'wizard') ||
      (subCmd === 'setup' && args[1]?.toLowerCase() === 'wizard')
    ) {
      const { runInteractiveEnvWizard } = require('./env-wizard');
      await runInteractiveEnvWizard();
      process.exit(0);
    }

    // 0-b. brain setup gateway (Hermes 스타일 게이트웨이 설정 마법사)
    if (subCmd === 'setup' && (args[1]?.toLowerCase() === 'gateway' || args[1]?.toLowerCase() === 'gw')) {
      const { runInteractiveGatewayWizard } = require('./gateway-wizard');
      await runInteractiveGatewayWizard();
      process.exit(0);
    }

    // 1. brain serve
    if (subCmd === 'serve' || subCmd === 'web') {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const serverMod = require('../server/server');
      const BrainServer = serverMod.BrainServer || serverMod.default || serverMod;
      const port = parseInt(args[1], 10) || Number(process.env.PORT) || config.get('server.port', 3199);
      const srv = new BrainServer(port);
      await srv.start();
      return;
    }

    // 2. brain gateway [setup|start|stop|status|restart|foreground|run]
    if (subCmd === 'gateway') {
      const gwAction = (args[1] || '').toLowerCase();
      if (gwAction === 'setup' || gwAction === 'wizard') {
        const platformIdx = args.findIndex((a) => a === '--platform' || a === '-p');
        const rawPlatform = platformIdx !== -1 ? args[platformIdx + 1] : args[2];
        const normalizedPlatform = rawPlatform?.toLowerCase();
        const initialPlatform =
          normalizedPlatform === 'telegram' || normalizedPlatform === 'slack' || normalizedPlatform === 'discord'
            ? normalizedPlatform
            : undefined;
        const { runInteractiveGatewayWizard } = require('./gateway-wizard');
        await runInteractiveGatewayWizard({ initialPlatform });
        process.exit(0);
      }
      if (gwAction === 'foreground' || gwAction === 'run' || args.includes('--foreground') || args.includes('-f')) {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const gatewayMod = require('../gateway');
        const gwMain = gatewayMod.main || gatewayMod.default?.main;
        await gwMain();
        return;
      }
      require(path.join(PATHS.packageRoot, 'scripts', 'run_gateway'));
      return;
    }

    // 3. One-shot prompt execution: brain "prompt" or brain -p "prompt"
    let promptText: string | null = null;
    if (args[0] === '-p' || args[0] === '--prompt') {
      promptText = args.slice(1).join(' ').trim();
    } else {
      const knownSubcommands = new Set([
        'init', 'env', 'dotenv',
        'serve', 'web', 'gateway', 'setup', 'doctor', 'diagnostics',
        'help', '--help', '-h', 'version', '--version', '-v',
      ]);
      for (const cmd of commandRegistry.list()) {
        knownSubcommands.add(cmd.name.toLowerCase());
        if (cmd.aliases) {
          for (const alias of cmd.aliases) {
            knownSubcommands.add(alias.toLowerCase());
          }
        }
      }
      const firstArg = args[0].toLowerCase();
      if (!knownSubcommands.has(firstArg) && !firstArg.startsWith('/') && !firstArg.startsWith('-')) {
        promptText = args.join(' ').trim();
      }
    }

    if (promptText) {
      const session = await runner.initialize();
      ui.startSpinner('Reasoning & processing...');
      const onProgress = (event: any) => {
        if (!event) return;
        if (event.type === 'thinking' && event.message) {
          ui.printThinking(event.message);
          ui.startSpinner('Executing planned actions...');
        } else if (event.type === 'tool_call') {
          ui.printToolCall(event.skill, event.skillName, event.args);
          ui.startSpinner(`Running ${event.skill}.${event.skillName}...`);
        } else if (event.type === 'tool_result') {
          ui.printToolResult(event.skill, event.skillName, event.success, event.summary);
          ui.startSpinner('Synthesizing & reasoning...');
        } else if (event.message) {
          ui.updateSpinner(event.message);
        }
      };

      try {
        const result = await runner.run(session, promptText, [], onProgress);
        ui.stopSpinner();
        ui.printExecutionResult({
          status: result.interrupted ? 'interrupted' : 'completed',
          output: result.output,
          stats: result.stats,
        });
        process.exit(0);
      } catch (err: any) {
        ui.stopSpinner();
        console.error(`❌ Execution error: ${err.message}`);
        process.exit(1);
      }
    }

    // 4. 슬래시 명령어에 매핑되는 원샷 CLI (model, config, status, tasks, profile 등)
    const session = await runner.initialize();
    const slashInput = subCmd.startsWith('/') ? args.join(' ') : `/${args.join(' ')}`;
    const result = await runner.handleSlashCommand(session, slashInput);
    if (result && result.output) {
      console.log(result.output);
      process.exit(0);
    }
  }

  // 상태를 ref 객체로 묶어 command() 핸들러가 변경할 수 있도록 합니다.
  const ctx: CliContext = {
    currentSessionId: 'default-session',
    session: null,
  };

  ctx.session = await runner.initialize();

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const assistant = require('../modules/tasks').default || require('../modules/tasks');
  assistant.startWorker(runner);

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: ui.formatPrompt(ctx.session),
  });

  const sessionInfo = {
    model: ctx.session?.context?.model || (ctx.session?.context as any)?.activeModel || 'gemma-4-26b',
    profile: ctx.session?.profile?.profileId || 'chat',
  };
  ui.printWelcome(sessionInfo, handlers.commands);

  // Check if API key is present; if not, show friendly setup tip
  const hasApiKey = config.getEnvStatus(true).hasAnyApiKey;
  if (!hasApiKey) {
    const isKo = (process.env.BRAIN_LOCALE || process.env.LANG || '').toLowerCase().startsWith('ko');
    if (isKo) {
      console.log('\x1b[33m💡 Tip: 등록된 API 키가 없습니다. "/env", "/env wizard", 또는 "brain init"을 입력하여 .env 환경을 간편하게 설정하세요.\x1b[0m\n');
    } else {
      console.log('\x1b[33m💡 Tip: No AI API keys configured. Type "/env", "/env wizard", or "brain init" to configure your .env environment.\x1b[0m\n');
    }
  }

  rl.prompt();

  rl.on('line', async (line: string) => {
    const input = line.trim();

    if (!input) {
      rl.prompt();
      return;
    }

    if (input.toLowerCase() === 'exit') {
      assistant.stopWorker();
      process.exit(0);
    }

    if (
      input.toLowerCase() === '/init' ||
      input.toLowerCase() === '/env wizard' ||
      input.toLowerCase() === '/setup wizard'
    ) {
      const { runInteractiveEnvWizard } = require('./env-wizard');
      await runInteractiveEnvWizard(rl);
      rl.setPrompt(ui.formatPrompt(ctx.session));
      rl.prompt();
      return;
    }

    if (input.startsWith('/')) {
      await command(input, ctx);
      rl.setPrompt(ui.formatPrompt(ctx.session));
    } else {
      ui.startSpinner('Reasoning & processing...');

      // 슬라이딩 윈도우 히스토리 (프로파일 설정에 따라 최대 윈도우 추출)
      const WINDOW_SIZE = resolveHistoryLimit(ctx.session?.profile);

      const prevHistory = (ctx.session?.history || [])
        .slice(-WINDOW_SIZE)
        .map((h: any, relIdx: number) => ({
          turn: Math.max(0, (ctx.session?.history?.length || 0) - WINDOW_SIZE) + relIdx + 1,
          input: h.input || '',
          output: h.output || '',
        }));

      const onProgress = (event: any) => {
        if (!event) return;
        if (event.type === 'thinking' && event.message) {
          ui.printThinking(event.message);
          ui.startSpinner('Executing planned actions...');
        } else if (event.type === 'tool_call') {
          ui.printToolCall(event.skill, event.skillName, event.args);
          ui.startSpinner(`Running ${event.skill}.${event.skillName}...`);
        } else if (event.type === 'tool_result') {
          ui.printToolResult(event.skill, event.skillName, event.success, event.summary);
          ui.startSpinner('Synthesizing & reasoning...');
        } else if (event.message) {
          ui.updateSpinner(event.message);
        }
      };

      let result: EngineResult;
      try {
        result = await runner.run(ctx.session!, input, prevHistory, onProgress);
      } finally {
        ui.stopSpinner();
      }

      ui.printExecutionResult({
        status: result.interrupted ? 'interrupted' : 'completed',
        output: result.output,
        stats: result.stats,
      });
    }

    rl.prompt();
  });
};

const defaultMain = { main, command };
(defaultMain as any).default = defaultMain;
(defaultMain as any).main = main;
(defaultMain as any).command = command;
export default defaultMain;
module.exports = defaultMain;

