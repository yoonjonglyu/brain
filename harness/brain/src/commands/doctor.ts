// src/commands/doctor.ts
// Hermes-style diagnostic environment health check.

import os from 'os';
import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import PATHS, { resolveDefaultGlobalWorkspace } from '../infra/paths.js';
import pathGuard from '../guards/path-guard.js';
import config from '../infra/config/index.js';
import modelManager from '../models/index.js';
import orchestrator from '../core/skills/orchestrator.js';
import skillbookManager from '../agent-tools/index.js';
import { PACKAGE_VERSION } from '../infra/version.js';
import brainUpdater from '../infra/updater.js';
import { getBuildStamp, inspectRunningGatewayStamp } from '../infra/build-stamp.js';
import { cleanStaleGatewayPid, reapScratchDirectory } from '../infra/scratch-reaper.js';
import proprioceptionMonitor, {
  hostResourceCollector,
  formatResourceSummaryLine,
} from '../infra/telemetry/index.js';
import { inspectRuntimeDependencies, formatRuntimeDependenciesLines } from '../infra/runtime-deps.js';
import {
  writeIntegrityLockfile,
  verifyHarnessIntegrity,
  formatIntegrityReport,
} from '../guards/integrity-lock.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const doctorHandler: SlashCommandHandler = {
  name: 'doctor',
  aliases: ['diagnostics'],
  description: 'Diagnose environment settings, runtime dependencies, API keys, and SQLite storage status (/doctor [--fix|--lock-integrity|--verify-integrity])',
  category: 'system',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const flags: Record<string, any> = (ctx as any)?.flags || {};
    const rawTokens = String(ctx?.rawInput || '').trim().split(/\s+/).filter(Boolean);
    const fixMode =
      Boolean(flags.fix) ||
      args.some((a) => a.toLowerCase() === '--fix' || a.toLowerCase() === 'fix') ||
      rawTokens.some((t) => t.toLowerCase() === '--fix');
    const lockIntegrity =
      Boolean(flags['lock-integrity']) ||
      args.some((a) => a.toLowerCase() === '--lock-integrity') ||
      rawTokens.some((t) => t.toLowerCase() === '--lock-integrity');
    const verifyIntegrity =
      Boolean(flags['verify-integrity']) ||
      args.some((a) => a.toLowerCase() === '--verify-integrity') ||
      rawTokens.some((t) => t.toLowerCase() === '--verify-integrity');

    if (lockIntegrity || verifyIntegrity) {
      const wsRoot = pathGuard.getWorkspaceRoot();
      const out: string[] = ['🔐 [Brain Harness Integrity]'];
      if (lockIntegrity) {
        const res = writeIntegrityLockfile({ workspaceRoot: wsRoot });
        out.push(
          `✅ Recorded ${Object.keys(res.lockfile.entries).length} SHA-256 digest(s) to ${res.lockfilePath}`
        );
      }
      if (verifyIntegrity || lockIntegrity) {
        const report = verifyHarnessIntegrity({ workspaceRoot: wsRoot });
        out.push(formatIntegrityReport(report));
      }
      return { output: out.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    const lines: string[] = [];
    lines.push(`🩺 [Brain Diagnostics & Doctor Report${fixMode ? ' — Auto-Fix Mode' : ''}]\n`);

    // 1. Runtime & OS (manifest-driven via config/runtime-deps.json)
    const buildStamp = getBuildStamp({ refresh: true });
    const depReport = inspectRuntimeDependencies({
      packageRoot: PATHS.packageRoot,
      installMode: buildStamp.installMode,
      userHome: PATHS.userHome,
    });
    const nodeDep = depReport.core.find((d) => d.id === 'node');
    const gitDep = depReport.core.find((d) => d.id === 'git');
    const isNodeOk = nodeDep?.status === 'ok';
    lines.push(`• Runtime Environment:`);
    lines.push(`  🧠 Brain Version: v${PACKAGE_VERSION} (${buildStamp.installMode}${buildStamp.commit ? ` @ ${buildStamp.commit}` : ''})`);
    const cachedUpdate = brainUpdater.getStartupNoticeSync();
    if (cachedUpdate?.updateAvailable) {
      lines.push(
        `  ⬆️ Update Available: v${cachedUpdate.currentVersion} ➔ ${
          cachedUpdate.latestVersion ? `v${cachedUpdate.latestVersion}` : cachedUpdate.remoteCommit || 'latest'
        } (Run '/update apply' or 'brain update apply')`
      );
    }
    lines.push(
      `  ${isNodeOk ? '✅' : '❌'} Node.js: ${process.version} (Required: >= v${nodeDep?.minVersion || '22.12.0'})`
    );
    if (gitDep) {
      const gitIcon = gitDep.status === 'ok' ? '✅' : gitDep.required ? '❌' : '⚪';
      const gitVer = gitDep.detectedVersion ? `v${gitDep.detectedVersion}` : 'Not installed';
      lines.push(
        `  ${gitIcon} Git: ${gitVer} (min >= v${gitDep.minVersion}, ${gitDep.required ? 'required for git mode' : 'optional in npm mode'})`
      );
    }
    lines.push(`  ℹ️ OS/Arch: ${process.platform} (${os.type()} ${os.release()}) / ${process.arch}`);

    // 1b. Optional Feature Runtimes (Python, Yongyeon VRM/TTS, Plugins)
    lines.push(`\n• Optional Feature Runtimes (config/runtime-deps.json):`);
    lines.push(...formatRuntimeDependenciesLines(depReport));

    // 2. Storage & SQLite WAL
    lines.push(`\n• Storage & Database:`);
    let sqliteStatus = '✅ SQLite (better-sqlite3) functional';
    try {
      const testDb = new Database(':memory:');
      testDb.exec('CREATE TABLE _test (id INT); INSERT INTO _test VALUES (1);');
      testDb.close();
    } catch (err: any) {
      sqliteStatus = `❌ SQLite load error: ${err.message}`;
    }
    lines.push(`  ${sqliteStatus}`);
    lines.push(`  📁 Data Root: ${PATHS.data}`);
    lines.push(`  📁 User Home: ${PATHS.userHome}`);
    lines.push(`  📁 Package Root: ${PATHS.packageRoot}`);
    lines.push(`  📂 Workspace Root: ${pathGuard.getWorkspaceRoot()}`);
    lines.push(`  🌐 Global Default Workspace: ${resolveDefaultGlobalWorkspace()}`);

    // Check userHome writable
    let isHomeWritable = false;
    try {
      if (!fs.existsSync(PATHS.userHome)) {
        fs.mkdirSync(PATHS.userHome, { recursive: true });
      }
      const testFile = path.join(PATHS.userHome, '.test_write');
      fs.writeFileSync(testFile, 'ok', 'utf8');
      fs.unlinkSync(testFile);
      isHomeWritable = true;
    } catch (_) {}
    lines.push(`  ${isHomeWritable ? '✅' : '⚠️'} Home directory writable: ${isHomeWritable ? 'OK' : 'Check permissions'}`);
    try {
      const resources = await hostResourceCollector
        .collect({ force: true, includeSlow: true, sampleWindowMs: 80 })
        .catch(() => hostResourceCollector.getCachedSnapshot());
      const maxDiskUsedPct =
        Array.isArray(resources.disks) && resources.disks.length > 0
          ? Math.max(...resources.disks.map((d) => d.usedPct))
          : null;
      const host = proprioceptionMonitor.sample({
        cpuUsagePct: resources.cpu.usagePct,
        maxDiskUsedPct,
      });
      const walMb = Math.round((host.storage.walTotalBytes / (1024 * 1024)) * 10) / 10;
      const pressureIcon = host.pressureLevel === 'nominal' ? '✅' : host.pressureLevel === 'moderate' ? 'ℹ️' : '⚠️';
      lines.push(
        `  ${pressureIcon} Host Telemetry: ${host.pressureLevel} (${formatResourceSummaryLine(resources)}, SQLite WAL ${walMb} MB across ${host.storage.walFiles} file(s), maxParallel=${host.recommendedParallelism})`
      );
      if (maxDiskUsedPct !== null && maxDiskUsedPct >= 90) {
        lines.push(`     👉 Tip: Disk usage is high (${maxDiskUsedPct}%). Free space to avoid SQLite/build failures.`);
      }
      if (walMb >= 32) {
        lines.push(`     👉 Tip: Restart active server/gateway ('brain gateway restart') to run WAL TRUNCATE checkpoint.`);
      }
    } catch (_) {}

    // 3. AI Providers & API Keys (dynamically derived from ENV_DEFINITIONS)
    lines.push(`\n• AI Providers & API Keys:`);
    const aiProviders = config.getKeyRegistryEntries('ai');
    const configuredProviders: string[] = [];
    const unsetProviders: string[] = [];
    for (const p of aiProviders) {
      const rawKey = process.env[p.env] || config.get(p.configPath);
      const keyStr = typeof rawKey === 'string' ? rawKey.trim() : '';
      if (keyStr) {
        configuredProviders.push(p.id);
        lines.push(`  ✅ ${p.name}: Configured (${keyStr.slice(0, 6)}...) [${p.env}]`);
      } else {
        unsetProviders.push(`${p.id} (${p.env})`);
      }
    }
    if (configuredProviders.length === 0) {
      lines.push(`  ⚪ No cloud API keys configured yet.`);
    }
    if (unsetProviders.length > 0) {
      lines.push(`  ⚪ Unset (${unsetProviders.length}): ${unsetProviders.join(', ')}`);
    }

    const hasAnyKey = configuredProviders.length > 0;

    // 4. Model & Pipeline
    lines.push(`\n• Models & Pipeline:`);
    const activeModel = modelManager.activeModelId;
    const stages: any = modelManager.getStageModels ? modelManager.getStageModels() : {};
    const detectedProvider = typeof modelManager.resolveConfiguredProvider === 'function'
      ? modelManager.resolveConfiguredProvider()
      : 'unknown';
    lines.push(`  🤖 Active Model: ${activeModel} (detected provider: ${detectedProvider})`);
    if (stages.planner) {
      lines.push(`  🏗️ 3-Stage Pipeline: [Plan] ${stages.planner} ➔ [Work] ${stages.worker} ➔ [Verify] ${stages.verifier}`);
    }
    if (typeof modelManager.getFallbackChainPreview === 'function') {
      const chain = modelManager.getFallbackChainPreview(activeModel).slice(0, 6);
      if (chain.length > 1) {
        lines.push(`  🛡️ Fallback Chain: ${chain.join(' ➔ ')}`);
      }
    }

    // 5. Skills & Ecosystem
    lines.push(`\n• Skills & Profiles:`);
    const profiles = orchestrator.listProfiles();
    const skills: string[] = typeof skillbookManager.listSkills === 'function'
      ? skillbookManager.listSkills().map((s: any) => s.name)
      : Object.keys(skillbookManager).filter((k) => !['run', 'register', 'unregister', 'getFunctionMetadata', 'listSkills'].includes(k));
    lines.push(`  👤 Available Profiles: ${profiles.length} ([${profiles.map(p => p.profileId).slice(0, 5).join(', ')}...])`);
    lines.push(`  🛠️ Loaded Tools: ${skills.length} ([${skills.join(', ')}])`);
    try {
      const {
        loadMethodologyRules,
        METHODOLOGY_ARCHETYPE_CATEGORY,
        METHODOLOGY_VERIFICATION_CATEGORY,
      } = await import('../core/methodology/index.js');
      const { default: intentDictionary } = await import('../core/intent/intent-dictionary.js');
      const methEnabled = config.get('harness.methodology.enabled', true) !== false;
      const methRules = loadMethodologyRules();
      const archCount = intentDictionary.getCategoryStats(METHODOLOGY_ARCHETYPE_CATEGORY).totalEntries;
      const verCount = intentDictionary.getCategoryStats(METHODOLOGY_VERIFICATION_CATEGORY).totalEntries;
      lines.push(
        `  🧭 Cognitive Methodology: ${methEnabled ? 'enabled' : 'disabled'} (rules v${methRules.version}, KV signals: archetype=${archCount}, verify=${verCount})`
      );
    } catch (_) {}
    const companionApps = ['api', 'gateway', 'cockpit', 'live-control', 'yongyeon'];
    const availableApps = companionApps.filter((appName) => {
      const wsApp = path.join(PATHS.repoRoot, 'apps', appName);
      const bundledApp = path.join(PATHS.packageRoot, 'dist', 'bundled-apps', appName);
      return fs.existsSync(wsApp) || fs.existsSync(bundledApp);
    });
    if (availableApps.length > 0) {
      lines.push(`  🧩 Companion Apps: ${availableApps.length}/${companionApps.length} ([${availableApps.join(', ')}])`);
    }

    // 6. Messaging Gateways (Telegram, Slack, Discord) & Live Stale-Build Check
    const gwStamp = inspectRunningGatewayStamp({ currentStamp: buildStamp });
    const botToken = process.env.TELEGRAM_BOT_TOKEN || config.get('gateway.telegram.botToken');
    const chatId = process.env.TELEGRAM_CHAT_ID || config.get('gateway.telegram.chatId');
    const slackBotToken = process.env.SLACK_BOT_TOKEN || config.get('gateway.slack.botToken');
    const slackChannelId = process.env.SLACK_CHANNEL_ID || config.get('gateway.slack.channelId');
    const discordBotToken = process.env.DISCORD_BOT_TOKEN || config.get('gateway.discord.botToken');
    const discordChannelId = process.env.DISCORD_CHANNEL_ID || config.get('gateway.discord.channelId');

    if ((botToken && chatId) || slackBotToken || discordBotToken || gwStamp.running) {
      lines.push(`\n• 24/7 Messaging Gateways:`);
      if (gwStamp.running) {
        if (gwStamp.stale) {
          lines.push(`  ⚠️ Running Gateway (PID ${gwStamp.pid}) is STALE: ${gwStamp.reasons.join('; ')}`);
          lines.push(`     👉 Run 'brain gateway restart' to load the latest build.`);
        } else {
          lines.push(`  ✅ Running Gateway (PID ${gwStamp.pid}) matches current build.`);
        }
      }
      if (botToken && chatId) {
        lines.push(`  ✅ Telegram active (Chat ID: ${chatId}, Session: telegram-${chatId})`);
      }
      if (slackBotToken) {
        lines.push(`  ✅ Slack active (Channel: ${slackChannelId || 'any'}, Session: slack-${slackChannelId || '<channelId>'})`);
      }
      if (discordBotToken) {
        lines.push(`  ✅ Discord active (Channel: ${discordChannelId || 'any'}, Session: discord-${discordChannelId || '<channelId>'})`);
      }
    }

    // 7. Scratch Retention & Safe Auto-Fix (--fix)
    const scratchRes = reapScratchDirectory({ dryRun: !fixMode });
    const fixedItems: string[] = [];
    if (fixMode) {
      if (cleanStaleGatewayPid()) {
        fixedItems.push('Removed stale dead gateway.pid');
      }
      if (scratchRes.removed.length > 0) {
        fixedItems.push(
          `Pruned ${scratchRes.removed.length} idle scratch item(s) (${(scratchRes.freedBytes / 1024).toFixed(1)} KB)`
        );
      }
      for (const reqDir of [path.join(PATHS.userHome, 'backups'), PATHS.scratch]) {
        try {
          if (!fs.existsSync(reqDir)) {
            fs.mkdirSync(reqDir, { recursive: true });
            fixedItems.push(`Created missing directory: ${reqDir}`);
          }
        } catch {}
      }
    }

    lines.push(`\n• Maintenance & Hygiene:`);
    if (fixMode) {
      if (fixedItems.length === 0) {
        lines.push(`  ✅ Nothing needed fixing (scratch & gateway PID clean).`);
      } else {
        for (const item of fixedItems) {
          lines.push(`  🛠️ ${item}`);
        }
      }
    } else if (scratchRes.removed.length > 0) {
      lines.push(
        `  ⚠️ ${scratchRes.removed.length} idle scratch item(s) older than 24h (${(scratchRes.freedBytes / 1024).toFixed(1)} KB) — run 'brain doctor --fix' to prune.`
      );
    } else {
      lines.push(`  ✅ Scratch directory clean (${scratchRes.scanned} item(s) checked).`);
    }

    // Recommendations
    lines.push(`\n• Diagnostic Summary:`);
    if (depReport.hasCoreFailures) {
      lines.push(`  ❌ Core runtime requirements not met. Upgrade Node.js/Git per config/runtime-deps.json.`);
    } else if (!hasAnyKey) {
      lines.push(`  ⚠️ Warning: No AI provider API keys configured.`);
      lines.push(`  👉 Resolution: Run 'brain init' or enter API keys in ~/.brain/.env`);
    } else if (gwStamp.running && gwStamp.stale) {
      lines.push(`  ⚠️ Core ready, but live gateway should be restarted ('brain gateway restart').`);
    } else {
      lines.push(`  🎉 Essential dependencies and AI providers are in good standing! Ready for execution.`);
    }

    return {
      output: lines.join('\n'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default doctorHandler;
