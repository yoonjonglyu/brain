import { resolveSessionLocale } from '../infra/i18n/session-locale.js';
// src/main.ts
// Brain Harness CLI — Main Loop
// runner.run() returns { output, stats } (result nesting removed).

import path from 'path';
import { pathToFileURL } from 'url';
import readline from 'readline';
import runner from '../core/engine/runner.js';
import '../composition/bootstrap.js';
import config from '../infra/config/index.js';
import FlagParser from '../infra/flag-parser.js';
import type { Session, EngineResult } from 'types';

import stateManager from '../infra/state/index.js';
import { closeAllSqliteDatabases } from '../infra/sqlite.js';
import PATHS from '../infra/paths.js';
import { DEFAULT_SERVER_PORT } from '../infra/defaults.js';
import ui from './ui.js';
import handlers from './cli-handlers.js';
import commandRegistry from '../commands/index.js';
import HarnessGateway from '../gateway/index.js';
import { ensureBrainHomeInitialized } from '../infra/bootstrap.js';
import { PACKAGE_VERSION } from '../infra/version.js';
import { DEFAULT_MODEL_ID } from '../core/seeds/index.js';
import { resolveHistoryLimit } from '../core/profile/profile-utils.js';

let _gatewayInstance: HarnessGateway | null = null;
function getGateway(): HarnessGateway {
  if (!_gatewayInstance) {
    _gatewayInstance = new HarnessGateway({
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
  // 1. Auto-initialize ~/.brain environment and config files on first run (Hermes Onboarding Pattern)
  ensureBrainHomeInitialized();

  // Handle terminal one-shot subcommands (e.g., brain model list, brain config list, brain help)
  const args = process.argv.slice(2);

  // Hermes/Claude Code style: Support -C / --workspace flag (dynamic workspace root binding)
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '-C' || args[i] === '--workspace' || args[i] === '-w') && args[i + 1]) {
      const targetWorkspace = args[i + 1];
      const { default: pathGuard } = await import('../guards/path-guard.js');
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
  brain update [check|apply|sync] Check for updates, self-update & sync ~/.brain
  brain desktop [status|resources|windows|focus|stop|resume|help] Remote desktop cockpit, host resources & Computer Use
  brain serve [port]           Start web dashboard server (default: 3199)
  brain gateway <cmd>          Control 24/7 gateway daemon (setup|plan|start|stop|restart|status|startup|shutdown)

Subcommands:
  brain model [list|add|use|sync|endpoint] Model management, switching, and vendor sync
  brain profile [list|<name>]  Switch agent profile (developer, architect, chat, etc.)
  brain status                 Display session, token, and pipeline status
  brain tasks                  24/7 background task queue
  brain cron [list|add|pause]  Scheduled cronjob management
  brain memory                 Long-term memory management
`);
      process.exit(0);
    }

    // 0. brain init / brain env wizard / brain setup / brain setup wizard (Interactive onboarding wizard)
    if (
      subCmd === 'init' ||
      (subCmd === 'env' && args[1]?.toLowerCase() === 'wizard') ||
      (subCmd === 'setup' && (args.length === 1 || args[1]?.toLowerCase() === 'wizard'))
    ) {
      const { runWizard } = await import('../wizards/index.js');
      await runWizard('init');
      process.exit(0);
    }

    // 0-b. brain setup gateway (Hermes-style gateway setup wizard)
    if (subCmd === 'setup' && (args[1]?.toLowerCase() === 'gateway' || args[1]?.toLowerCase() === 'gw')) {
      const { runWizard } = await import('../wizards/index.js');
      await runWizard('gateway');
      process.exit(0);
    }

    // 0-c. brain wizard [list|init|gateway] (Unified wizard registry CLI)
    if (subCmd === 'wizard' || subCmd === 'wizards') {
      const { listWizards, resolveWizardId, runWizard } = await import('../wizards/index.js');
      const target = (args[1] || 'list').toLowerCase();
      if (target === 'list' || target === '--help' || target === '-h') {
        console.log('\n=== 🧙 Brain Interactive Wizards ===');
        for (const w of listWizards()) {
          console.log(`  • [${w.id}] ${w.title}`);
          console.log(`     ├ ${w.description}`);
          console.log(`     └ Run: brain wizard ${w.id}  (or: ${w.cliInvocation})`);
        }
        console.log('');
        process.exit(0);
      }
      const resolved = resolveWizardId(target);
      if (!resolved) {
        const ids = listWizards().map((w) => w.id).join(', ');
        console.error(`❌ Unknown wizard '${target}'. Available: ${ids}`);
        process.exit(1);
      }
      if (resolved === 'gateway') {
        await runWizard('gateway');
      } else {
        await runWizard('init');
      }
      process.exit(0);
    }

    // 1. brain serve
    if (subCmd === 'serve' || subCmd === 'web') {
      const serverMod = await import('../server/server.js');
      const BrainServer: any = serverMod.BrainServer || serverMod.default;
      const port = parseInt(args[1], 10) || Number(process.env.PORT) || config.get('server.port', DEFAULT_SERVER_PORT);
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
        const { runWizard } = await import('../wizards/index.js');
        await runWizard('gateway', { initialPlatform });
        process.exit(0);
      }
      if (gwAction === 'foreground' || gwAction === 'run' || args.includes('--foreground') || args.includes('-f')) {
        const gatewayMod: any = await import('../gateway.js');
        const gwMain = gatewayMod.main || gatewayMod.default?.main;
        await gwMain();
        return;
      }
      await import(pathToFileURL(path.join(PATHS.packageRoot, 'scripts', 'run_gateway.js')).href);
      return;
    }

    // 2-b. brain backup | brain data | brain uninstall (CLI-only restore/reset/uninstall)
    if (subCmd === 'backup' || subCmd === 'backups') {
      const { runBackupCli } = await import('./data-cli.js');
      await runBackupCli(args.slice(1));
      process.exit(0);
    }
    if (subCmd === 'data') {
      const { runDataCli } = await import('./data-cli.js');
      await runDataCli(args.slice(1));
      process.exit(0);
    }
    if (subCmd === 'uninstall') {
      const { runUninstallCli } = await import('./data-cli.js');
      await runUninstallCli(args.slice(1));
      process.exit(0);
    }

    // 3. One-shot prompt execution: brain "prompt" or brain -p "prompt"
    let promptText: string | null = null;
    if (args[0] === '-p' || args[0] === '--prompt') {
      promptText = args.slice(1).join(' ').trim();
    } else {
      const knownSubcommands = new Set([
        'init', 'env', 'dotenv',
        'serve', 'web', 'gateway', 'setup', 'doctor', 'diagnostics', 'update', 'upgrade',
        'backup', 'backups', 'data', 'uninstall',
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
      ui.presentationLocale = resolveSessionLocale(session);
      ui.startSpinner(ui.presentationLocale === 'ko' ? '추론 및 처리 중...' : 'Reasoning & processing...');
      const onProgress = (event: any) => {
        if (!event) return;
        if (event.type === 'thinking' && event.message) {
          ui.printThinking(event.message);
          ui.startSpinner(ui.presentationLocale === 'ko' ? '계획된 작업 실행 중...' : 'Executing planned actions...');
        } else if (event.type === 'tool_call') {
          ui.printToolCall(event.skill, event.skillName, event.args);
          ui.startSpinner(`Running ${event.skill}.${event.skillName}...`);
        } else if (event.type === 'tool_result') {
          ui.printToolResult(event.skill, event.skillName, event.success, event.summary);
          ui.startSpinner(ui.presentationLocale === 'ko' ? '결과 종합 및 추론 중...' : 'Synthesizing & reasoning...');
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
        stateManager.flushAndClose();
        closeAllSqliteDatabases();
        process.exit(0);
      } catch (err: any) {
        ui.stopSpinner();
        console.error(`❌ Execution error: ${err.message}`);
        stateManager.flushAndClose();
        closeAllSqliteDatabases();
        process.exit(1);
      }
    }

    // 4. One-shot CLI mapped to slash commands (model, config, status, tasks, profile, etc.)
    const session = await runner.initialize();
    const quotedArgs = args.map((a) => (/\s/.test(a) && !/^["'].*["']$/.test(a) ? JSON.stringify(a) : a));
    const slashInput = subCmd.startsWith('/') ? quotedArgs.join(' ') : `/${quotedArgs.join(' ')}`;
    const result = await runner.handleSlashCommand(session, slashInput);
    if (result && result.output) {
      console.log(result.output);
      stateManager.flushAndClose();
      closeAllSqliteDatabases();
      process.exit(0);
    }
  }

  // Wrap state in a ref object so the command() handler can mutate it.
  const ctx: CliContext = {
    currentSessionId: 'default-session',
    session: null,
  };

  ctx.session = await runner.initialize();

  const { default: assistant } = await import('../modules/tasks/index.js');
  assistant.startWorker(runner);

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: ui.formatPrompt(ctx.session),
  });

  const sessionInfo = {
    model: ctx.session?.context?.model || (ctx.session?.context as any)?.activeModel || config.get('default.model', DEFAULT_MODEL_ID),
    profile: ctx.session?.profile?.profileId || config.get('default.profile', 'chat'),
  };
  ui.presentationLocale = resolveSessionLocale(ctx.session);
  ui.printWelcome(sessionInfo, handlers.commands);

  try {
    const { default: brainUpdater } = await import('../infra/updater.js');
    const updateNotice = brainUpdater.getStartupNoticeSync();
    if (updateNotice?.updateAvailable) {
      const targetLabel = updateNotice.latestVersion
        ? `v${updateNotice.latestVersion}`
        : updateNotice.remoteCommit || 'latest';
      console.log(
        `\x1b[36m⬆️  Update available: v${updateNotice.currentVersion} ➔ ${targetLabel} (${updateNotice.installMode}) — Run '/update apply' or 'brain update apply'\x1b[0m`
      );
    }
    brainUpdater.triggerBackgroundCheck();
  } catch (_) {}

  // Check if API key is present; if not, show friendly setup tip
  const hasApiKey = config.getEnvStatus(true).hasAnyApiKey;
  if (!hasApiKey) {
    console.log('\x1b[33m💡 Tip: No AI API keys configured. Type "/env", "/env wizard", or "brain init" to configure your .env environment.\x1b[0m\n');
  }

  rl.prompt();

  rl.on('line', async (line: string) => {
    const input = line.trim();
    ui.presentationLocale = resolveSessionLocale(ctx.session);

    if (!input) {
      rl.prompt();
      return;
    }

    if (input.toLowerCase() === 'exit') {
      assistant.stopWorker();
      stateManager.flushAndClose();
      closeAllSqliteDatabases();
      process.exit(0);
    }

    if (
      input.toLowerCase() === '/init' ||
      input.toLowerCase() === '/env wizard' ||
      input.toLowerCase() === '/setup wizard'
    ) {
      const { runWizard } = await import('../wizards/index.js');
      await runWizard('init', rl);
      rl.setPrompt(ui.formatPrompt(ctx.session));
      rl.prompt();
      return;
    }

    if (input.startsWith('/')) {
      await command(input, ctx);
      rl.setPrompt(ui.formatPrompt(ctx.session));
    } else {
      ui.startSpinner(ui.presentationLocale === 'ko' ? '추론 및 처리 중...' : 'Reasoning & processing...');

      // Sliding window history (extract max window according to profile settings)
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
          ui.startSpinner(ui.presentationLocale === 'ko' ? '계획된 작업 실행 중...' : 'Executing planned actions...');
        } else if (event.type === 'tool_call') {
          ui.printToolCall(event.skill, event.skillName, event.args);
          ui.startSpinner(`Running ${event.skill}.${event.skillName}...`);
        } else if (event.type === 'tool_result') {
          ui.printToolResult(event.skill, event.skillName, event.success, event.summary);
          ui.startSpinner(ui.presentationLocale === 'ko' ? '결과 종합 및 추론 중...' : 'Synthesizing & reasoning...');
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
(defaultMain as any).main = main;
(defaultMain as any).command = command;
export default defaultMain;
