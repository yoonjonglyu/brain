import { configuredLocale, resolveSessionLocale } from '../infra/i18n/session-locale.js';
import { t, withLocale } from '../infra/i18n/index.js';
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
import { ensureBrainHomeInitialized } from '../infra/bootstrap.js';
import { PACKAGE_VERSION } from '../infra/version.js';
import { DEFAULT_MODEL_ID } from '../core/seeds/index.js';
import { resolveHistoryLimit } from '../core/profile/profile-utils.js';

export interface CliContext {
  currentSessionId: string;
  session: Session | null;
}

export const command = async (input: string, context: CliContext): Promise<string> => {
  const updates = await handlers.handleCommand(input, {
    session: context.session,
    currentSessionId: context.currentSessionId,
    stateManager,
    ui,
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
      withLocale(configuredLocale(), () => {
        console.log(`
${t('cli.help.header', { version: PACKAGE_VERSION })}

${t('cli.help.usage')}
  brain                        ${t('cli.help.usageRepl')}
  brain "<prompt>"             ${t('cli.help.usagePrompt')}
  brain -p "<prompt>"          ${t('cli.help.usageExplicit')}
  brain -C <dir>               ${t('cli.help.usageWorkspace')}

${t('cli.help.sectionMgmt')}
  brain init                   ${t('cli.help.init')}
  brain wizard [list|init|gateway] ${t('cli.help.wizard')}
  brain env [list|set|unset]   ${t('cli.help.env')}
  brain setup                  ${t('cli.help.setup')}
  brain doctor [--fix|--verify-integrity] ${t('cli.help.doctor')}
  brain update [check|apply|sync] ${t('cli.help.update')}
  brain backup [create|list|verify] ${t('cli.help.backup')}
  brain desktop [status|resources|windows|focus|stop|resume|help] ${t('cli.help.desktop')}
  brain serve [port]           ${t('cli.help.serve')}
  brain api [flags]            ${t('cli.help.api')}
  brain cockpit                ${t('cli.help.cockpit')}
  brain live                   ${t('cli.help.live')}
  brain yongyeon [cmd]         ${t('cli.help.yongyeon')}
  brain gateway <cmd>          ${t('cli.help.gateway')}

${t('cli.help.sectionSub')}
  brain model [list|add|use|sync|endpoint] ${t('cli.help.model')}
  brain profile [list|<name>]  ${t('cli.help.profile')}
  brain status                 ${t('cli.help.status')}
  brain receipt [last|session|call] ${t('cli.help.receipt')}
  brain identity [list|issue|revoke] ${t('cli.help.identity')}
  brain mcp [catalog|install|list] ${t('cli.help.mcp')}
  brain plugin [catalog|install|list] ${t('cli.help.plugin')}
  brain tasks                  ${t('cli.help.tasks')}
  brain cron [list|add|pause]  ${t('cli.help.cron')}
  brain memory [atoms|policy|timeline|ingest|chronicle|...] ${t('cli.help.memory')}
`);
      });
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
        withLocale(configuredLocale(), () => {
          console.log(`\n${t('cli.wizard.header')}`);
          for (const w of listWizards()) {
            console.log(`  • [${w.id}] ${w.title}`);
            console.log(`     ├ ${w.description}`);
            console.log(`     └ ${t('cli.wizard.run')} brain wizard ${w.id}  (${w.cliInvocation})`);
          }
          console.log('');
        });
        process.exit(0);
      }
      const resolved = resolveWizardId(target);
      if (!resolved) {
        const ids = listWizards().map((w) => w.id).join(', ');
        withLocale(configuredLocale(), () => {
          console.error(t('cli.wizard.unknown', { target, ids }));
        });
        process.exit(1);
      }
      if (resolved === 'gateway') {
        await runWizard('gateway');
      } else {
        await runWizard('init');
      }
      process.exit(0);
    }

    // 1. Companion apps delegated through the unified app-launcher registry
    if (subCmd === 'serve' || subCmd === 'web' || subCmd === 'api' || subCmd === 'cockpit' || subCmd === 'live-control' || subCmd === 'live') {
      const { launchApp, resolveSubcommandApp } = await import(pathToFileURL(path.join(PATHS.packageRoot, 'scripts', 'app-launcher.js')).href);
      const appName = resolveSubcommandApp(subCmd);
      if (appName) {
        await launchApp(appName, args, PATHS.packageRoot);
        return;
      }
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
        'init', 'env', 'dotenv', 'wizard', 'wizards',
        'serve', 'web', 'api', 'cockpit', 'live-control', 'live', 'yongyeon', 'gateway', 'setup', 'doctor', 'diagnostics', 'update', 'upgrade',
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
