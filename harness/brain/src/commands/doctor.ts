// src/commands/doctor.ts
// Hermes-style diagnostic environment health check.

import { t } from '../infra/i18n/index.js';
import crypto from 'crypto';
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
  descriptionKo: "실행 환경·의존성 및 저장소 진단",
  menu: {"description": "Run runtime diagnostics", "args": {"description": "Optional flags", "required": false}},
  aliases: ['diagnostics'],
  description: 'Diagnose environment settings, runtime dependencies, API keys, and SQLite storage status (/doctor [--fix|--lock-integrity|--verify-integrity])',
  category: 'system',
  usage: '[--fix|--lock-integrity|--verify-integrity]',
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
      const out: string[] = [t('cmd.doctor.integrityHeader')];
      if (lockIntegrity) {
        const res = writeIntegrityLockfile({ workspaceRoot: wsRoot });
        out.push(t('cmd.doctor.integrityRecorded', { count: Object.keys(res.lockfile.entries).length, path: res.lockfilePath }));
      }
      if (verifyIntegrity || lockIntegrity) {
        const report = verifyHarnessIntegrity({ workspaceRoot: wsRoot });
        out.push(formatIntegrityReport(report));
      }
      return { output: out.join('\n'), stats: { apiCalls: 0, tokens: 0 } };
    }

    const lines: string[] = [];
    lines.push(`${t('cmd.doctor.header', { suffix: fixMode ? t('cmd.doctor.autoFixSuffix') : '' })}\n`);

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
    lines.push(t('cmd.doctor.sectionRuntime'));
    lines.push(t('cmd.doctor.version', { version: PACKAGE_VERSION, mode: `${buildStamp.installMode}${buildStamp.commit ? ` @ ${buildStamp.commit}` : ''}` }));
    const cachedUpdate = brainUpdater.getStartupNoticeSync();
    if (cachedUpdate?.updateAvailable) {
      lines.push(
        t('cmd.doctor.updateAvail', {
          current: cachedUpdate.currentVersion,
          latest: cachedUpdate.latestVersion ? `v${cachedUpdate.latestVersion}` : cachedUpdate.remoteCommit || 'latest',
        })
      );
    }
    lines.push(t('cmd.doctor.node', { icon: isNodeOk ? '✅' : '❌', version: process.version, min: nodeDep?.minVersion || '22.12.0' }));
    if (gitDep) {
      const gitIcon = gitDep.status === 'ok' ? '✅' : gitDep.required ? '❌' : '⚪';
      const gitVer = gitDep.detectedVersion ? `v${gitDep.detectedVersion}` : t('cmd.doctor.gitNotInstalled');
      lines.push(t('cmd.doctor.git', { icon: gitIcon, version: gitVer, min: gitDep.minVersion, req: gitDep.required ? t('cmd.doctor.gitReq') : t('cmd.doctor.gitOpt') }));
    }
    lines.push(t('cmd.doctor.osArch', { platform: process.platform, type: os.type(), release: os.release(), arch: process.arch }));

    // 1b. Optional Feature Runtimes (Python, Yongyeon VRM/TTS, Plugins)
    lines.push(`\n${t('cmd.doctor.sectionOptional')}`);
    lines.push(...formatRuntimeDependenciesLines(depReport));

    // 2. Storage & SQLite WAL
    lines.push(`\n${t('cmd.doctor.sectionStorage')}`);
    let sqliteStatus = t('cmd.doctor.sqliteOk');
    try {
      const testDb = new Database(':memory:');
      testDb.exec('CREATE TABLE _test (id INT); INSERT INTO _test VALUES (1);');
      testDb.close();
    } catch (err: any) {
      sqliteStatus = t('cmd.doctor.sqliteErr', { error: err.message });
    }
    lines.push(`  ${sqliteStatus}`);
    lines.push(t('cmd.doctor.dataRoot', { path: PATHS.data }));
    lines.push(t('cmd.doctor.userHome', { path: PATHS.userHome }));
    lines.push(t('cmd.doctor.packageRoot', { path: PATHS.packageRoot }));
    lines.push(t('cmd.doctor.wsRoot', { path: pathGuard.getWorkspaceRoot() }));
    lines.push(t('cmd.doctor.globalWs', { path: resolveDefaultGlobalWorkspace() }));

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
    lines.push(t('cmd.doctor.homeWritable', { icon: isHomeWritable ? '✅' : '⚠️', status: isHomeWritable ? 'OK' : t('cmd.doctor.checkPerms') }));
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
        t('cmd.doctor.hostTelemetry', {
          icon: pressureIcon,
          level: host.pressureLevel,
          summary: formatResourceSummaryLine(resources),
          walMb,
          walFiles: host.storage.walFiles,
          parallel: host.recommendedParallelism,
        })
      );
      if (maxDiskUsedPct !== null && maxDiskUsedPct >= 90) {
        lines.push(t('cmd.doctor.diskTip', { pct: maxDiskUsedPct }));
      }
      if (walMb >= 32) {
        lines.push(t('cmd.doctor.walTip'));
      }
    } catch (_) {}

    // Yongyeon Ed25519 Passport Key isolation & AES-256-GCM at-rest encryption check
    const passportKeyFixed: string[] = [];
    const yongyeonDbPath = path.join(PATHS.data, 'yongyeon', 'yongyeon.db');
    if (fs.existsSync(yongyeonDbPath)) {
      const passportKeyPath = path.join(path.dirname(yongyeonDbPath), 'passport.key');
      const sealPassportKeyEnvelope = (pem: string, keyPath: string): string => {
        const envSecret = String(process.env.YONGYEON_KEY_SECRET || process.env.BRAIN_MASTER_KEY || '').trim();
        const mode = envSecret ? 'env-master' : 'host-machine';
        const secret = envSecret || `${os.hostname()}\0${os.userInfo().username}\0${path.resolve(keyPath)}\0yongyeon-passport-v1`;
        const salt = crypto.randomBytes(16);
        const iv = crypto.randomBytes(12);
        const key = crypto.scryptSync(secret, salt, 32);
        const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
        const ct = Buffer.concat([cipher.update(pem, 'utf8'), cipher.final()]);
        const tag = cipher.getAuthTag();
        return `${JSON.stringify({
          v: 1,
          alg: 'aes-256-gcm',
          kdf: 'scrypt',
          mode,
          salt: salt.toString('base64'),
          iv: iv.toString('base64'),
          tag: tag.toString('base64'),
          ciphertext: ct.toString('base64'),
        })}\n`;
      };

      let legacyPrivPem: string | null = null;
      try {
        const yyDb = new Database(yongyeonDbPath, { readonly: true });
        try {
          const table = yyDb.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='world_meta'").get() as { name?: string } | undefined;
          if (table?.name) {
            const row = yyDb.prepare("SELECT value FROM world_meta WHERE key = 'passport_privkey_pem'").get() as { value?: string } | undefined;
            if (typeof row?.value === 'string' && row.value.trim().length > 0) {
              legacyPrivPem = row.value;
            }
          }
        } finally {
          yyDb.close();
        }
      } catch (_) {}

      let keyFileRaw: string | null = null;
      if (fs.existsSync(passportKeyPath)) {
        try { keyFileRaw = fs.readFileSync(passportKeyPath, 'utf8'); } catch (_) {}
      }
      const isPlaintextKeyFile = Boolean(keyFileRaw && keyFileRaw.includes('BEGIN PRIVATE KEY'));

      if (!legacyPrivPem && !isPlaintextKeyFile) {
        if (fs.existsSync(passportKeyPath)) {
          lines.push(t('cmd.doctor.passportKeyOk'));
        }
      } else if (fixMode) {
        try {
          if (!fs.existsSync(passportKeyPath) || isPlaintextKeyFile) {
            const pemToSeal = isPlaintextKeyFile ? keyFileRaw! : legacyPrivPem!;
            const dir = path.dirname(passportKeyPath);
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
            const tmpPath = `${passportKeyPath}.${process.pid}.${Date.now()}.tmp`;
            fs.writeFileSync(tmpPath, sealPassportKeyEnvelope(pemToSeal, passportKeyPath), { encoding: 'utf8', mode: 0o600 });
            fs.renameSync(tmpPath, passportKeyPath);
            try { fs.chmodSync(passportKeyPath, 0o600); } catch {}
          }
          if (legacyPrivPem) {
            const yyWriteDb = new Database(yongyeonDbPath);
            try {
              yyWriteDb.prepare("DELETE FROM world_meta WHERE key = 'passport_privkey_pem'").run();
            } finally {
              yyWriteDb.close();
            }
          }
          passportKeyFixed.push(t('cmd.doctor.fixPassportKey'));
          lines.push(t('cmd.doctor.passportKeyOk'));
        } catch (_) {
          lines.push(t('cmd.doctor.passportKeyWarn'));
        }
      } else {
        lines.push(t('cmd.doctor.passportKeyWarn'));
      }
    }

    // 3. AI Providers & API Keys (dynamically derived from ENV_DEFINITIONS)
    lines.push(`\n${t('cmd.doctor.sectionProviders')}`);
    const aiProviders = config.getKeyRegistryEntries('ai');
    const configuredProviders: string[] = [];
    const unsetProviders: string[] = [];
    for (const p of aiProviders) {
      const rawKey = process.env[p.env] || config.get(p.configPath);
      const keyStr = typeof rawKey === 'string' ? rawKey.trim() : '';
      if (keyStr) {
        configuredProviders.push(p.id);
        lines.push(t('cmd.doctor.providerConfigured', { name: p.name, prefix: keyStr.slice(0, 6), env: p.env }));
      } else {
        unsetProviders.push(`${p.id} (${p.env})`);
      }
    }
    if (configuredProviders.length === 0) {
      lines.push(t('cmd.doctor.noKeys'));
    }
    if (unsetProviders.length > 0) {
      lines.push(t('cmd.doctor.unsetKeys', { count: unsetProviders.length, list: unsetProviders.join(', ') }));
    }

    const hasAnyKey = configuredProviders.length > 0;

    // 4. Model & Pipeline
    lines.push(`\n${t('cmd.doctor.sectionModels')}`);
    const activeModel = modelManager.activeModelId;
    const stages: any = modelManager.getStageModels ? modelManager.getStageModels() : {};
    const detectedProvider = typeof modelManager.resolveConfiguredProvider === 'function'
      ? modelManager.resolveConfiguredProvider()
      : 'unknown';
    lines.push(t('cmd.doctor.activeModel', { model: activeModel, provider: detectedProvider }));
    if (stages.planner) {
      lines.push(t('cmd.doctor.pipeline', { planner: stages.planner, worker: stages.worker, verifier: stages.verifier }));
    }
    if (typeof modelManager.getFallbackChainPreview === 'function') {
      const chain = modelManager.getFallbackChainPreview(activeModel).slice(0, 6);
      if (chain.length > 1) {
        lines.push(t('cmd.doctor.fallbackChain', { chain: chain.join(' ➔ ') }));
      }
    }

    // 5. Skills & Ecosystem
    lines.push(`\n${t('cmd.doctor.sectionSkills')}`);
    const profiles = orchestrator.listProfiles();
    const skills: string[] = typeof skillbookManager.listSkills === 'function'
      ? skillbookManager.listSkills().map((s: any) => s.name)
      : Object.keys(skillbookManager).filter((k) => !['run', 'register', 'unregister', 'getFunctionMetadata', 'listSkills'].includes(k));
    lines.push(t('cmd.doctor.profiles', { count: profiles.length, sample: profiles.map((p) => p.profileId).slice(0, 5).join(', ') }));
    lines.push(t('cmd.doctor.tools', { count: skills.length, list: skills.join(', ') }));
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
        t('cmd.doctor.methodology', {
          state: methEnabled ? t('common.enabled') : t('common.disabled'),
          version: methRules.version,
          arch: archCount,
          ver: verCount,
        })
      );
    } catch (_) {}
    const companionApps = ['api', 'gateway', 'cockpit', 'live-control', 'yongyeon'];
    const availableApps = companionApps.filter((appName) => {
      const wsApp = path.join(PATHS.repoRoot, 'apps', appName);
      const bundledApp = path.join(PATHS.packageRoot, 'dist', 'bundled-apps', appName);
      return fs.existsSync(wsApp) || fs.existsSync(bundledApp);
    });
    if (availableApps.length > 0) {
      lines.push(t('cmd.doctor.apps', { count: availableApps.length, total: companionApps.length, list: availableApps.join(', ') }));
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
      lines.push(`\n${t('cmd.doctor.sectionGateways')}`);
      if (gwStamp.running) {
        if (gwStamp.stale) {
          lines.push(t('cmd.doctor.gwStale', { pid: gwStamp.pid, reasons: gwStamp.reasons.join('; ') }));
          lines.push(t('cmd.doctor.gwRestartTip'));
        } else {
          lines.push(t('cmd.doctor.gwCurrent', { pid: gwStamp.pid }));
        }
      }
      if (botToken && chatId) {
        lines.push(t('cmd.doctor.tgActive', { chatId }));
      }
      if (slackBotToken) {
        lines.push(t('cmd.doctor.slackActive', { channel: slackChannelId || 'any', session: slackChannelId || '<channelId>' }));
      }
      if (discordBotToken) {
        lines.push(t('cmd.doctor.discordActive', { channel: discordChannelId || 'any', session: discordChannelId || '<channelId>' }));
      }
    }

    // 7. Scratch Retention & Safe Auto-Fix (--fix)
    const scratchRes = reapScratchDirectory({ dryRun: !fixMode });
    const fixedItems: string[] = [...passportKeyFixed];
    if (fixMode) {
      if (cleanStaleGatewayPid()) {
        fixedItems.push(t('cmd.doctor.fixPid'));
      }
      if (scratchRes.removed.length > 0) {
        fixedItems.push(t('cmd.doctor.fixScratch', { count: scratchRes.removed.length, kb: (scratchRes.freedBytes / 1024).toFixed(1) }));
      }
      for (const reqDir of [path.join(PATHS.userHome, 'backups'), PATHS.scratch]) {
        try {
          if (!fs.existsSync(reqDir)) {
            fs.mkdirSync(reqDir, { recursive: true });
            fixedItems.push(t('cmd.doctor.fixDir', { dir: reqDir }));
          }
        } catch {}
      }
    }

    lines.push(`\n${t('cmd.doctor.sectionHygiene')}`);
    if (fixMode) {
      if (fixedItems.length === 0) {
        lines.push(t('cmd.doctor.fixNothing'));
      } else {
        for (const item of fixedItems) {
          lines.push(`  🛠️ ${item}`);
        }
      }
    } else if (scratchRes.removed.length > 0) {
      lines.push(t('cmd.doctor.scratchWarn', { count: scratchRes.removed.length, kb: (scratchRes.freedBytes / 1024).toFixed(1) }));
    } else {
      lines.push(t('cmd.doctor.scratchClean', { count: scratchRes.scanned }));
    }

    // Recommendations
    lines.push(`\n${t('cmd.doctor.sectionSummary')}`);
    if (depReport.hasCoreFailures) {
      lines.push(t('cmd.doctor.sumCoreFail'));
    } else if (!hasAnyKey) {
      lines.push(t('cmd.doctor.sumNoKeys'));
      lines.push(t('cmd.doctor.sumNoKeysTip'));
    } else if (gwStamp.running && gwStamp.stale) {
      lines.push(t('cmd.doctor.sumGwStale'));
    } else {
      lines.push(t('cmd.doctor.sumOk'));
    }

    return {
      output: lines.join('\n'),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default doctorHandler;
