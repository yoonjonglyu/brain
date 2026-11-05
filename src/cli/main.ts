// src/main.ts
// Brain Harness CLI — 메인 루프
// runner.run()은 { output, stats } 를 반환합니다 (result 중첩 제거됨).

import readline from 'readline';
import runner from '../core/execution/runner';
import config from '../infra/config';
import FlagParser from '../core/utils/flag-parser';
import type { Session, EngineResult } from 'types';

import stateManager from '../infra/state';
import budgetManager from '../core/context/budget';
import PATHS from '../infra/paths';
import ui from './ui';
import handlers from './cli-handlers';
import HarnessGateway from '../gateway/index';

const GatewayConstructor: any = (HarnessGateway as any).default || HarnessGateway;
let _gatewayInstance: any = null;
function getGateway(): any {
  if (!_gatewayInstance) {
    _gatewayInstance = new GatewayConstructor({
      dataDir: PATHS.gateway,
      botToken: config.get('gateway.telegram.botToken'),
      chatId: config.get('gateway.telegram.chatId'),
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

    // 1. brain serve
    if (subCmd === 'serve' || subCmd === 'web') {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const serverMod = require('../server/server');
      const BrainServer = serverMod.BrainServer || serverMod.default || serverMod;
      const port = parseInt(args[1], 10) || Number(process.env.PORT) || 3000;
      const srv = new BrainServer(port);
      await srv.start();
      return;
    }

    // 2. brain gateway [start|stop|status|restart]
    if (subCmd === 'gateway') {
      require('../../scripts/run_gateway');
      return;
    }

    // 3. 슬래시 명령어에 매핑되는 원샷 CLI (model, config, status, tasks, profile 등)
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
  const assistant = require('../core/tasks/assistant');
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

    if (input.startsWith('/')) {
      await command(input, ctx);
      rl.setPrompt(ui.formatPrompt(ctx.session));
    } else {
      ui.startSpinner('Reasoning & processing...');

      // 슬라이딩 윈도우 히스토리 (프로파일/티어에 따라 최대 6턴 추출, 롤링 요약은 budgetManager가 수행)
      const WINDOW_SIZE =
        ctx.session?.profile?.profileId === 'character' || ctx.session?.profile?.role === 'character' ? 8 : 4;

      budgetManager.compactSessionHistory(ctx.session, WINDOW_SIZE);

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

      // 히스토리에 flat 구조로 저장 (중첩 없음)
      ctx.session?.history.push({ input, output: result.output });
      if (ctx.session) {
        stateManager.saveSession(ctx.session);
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

