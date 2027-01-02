import { t } from '../infra/i18n/index.js';
import { cliLabel, cliMessage } from './locale-messages.js';
// src/commands/system.ts
// System & Configuration Slash Commands: /setup, /config, /clear, /help

import config from '../infra/config/index.js';
import {
  applySelfSetting,
  getSelfConfigHistory,
  getSettingDescriptor,
  listSettingSchemas,
  revertSelfSetting,
} from '../infra/config/self-registry.js';
import modelManager from '../models/index.js';
import contextManager from '../core/context/context.js';
import stateManager from '../infra/state/index.js';
import { commandRegistry } from './registry.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';
import { PACKAGE_VERSION } from '../infra/version.js';

export { setupHandler, envHandler, voiceHandler } from '../wizards/setup-commands.js';

export const configHandler: SlashCommandHandler = {
  name: 'config',
  descriptionKo: "하네스 설정 및 변경 이력 관리",
  description: 'View and persist harness configuration (/config list|get|set|schema|history|revert|key)',
  category: 'system',
  usage: '[list|get|set|schema|history|revert|key]',
  async execute(args: string[], ctx?: CommandContext): Promise<CommandExecutionResult> {
    const sub = (args[0] || 'list').toLowerCase();

    if (sub === 'list') {
      const masked = config.getAll(true);
      const keysSummary = Object.entries(masked.keys || {})
        .map(([p, k]) => `  • ${p.padEnd(12)}: ${k ? k : t('common.notSet')}`)
        .join('\n');
      return {
        output: `${t('cmd.config.header')}\n` +
          `${t('cmd.config.setupTip')}\n` +
          `${t('cmd.config.overlay', { path: config.getSettingsFilePath() })}\n\n` +
          `${t('cmd.config.sectionDefaults')}\n` +
          `${t('cmd.config.profile', { val: masked.default?.profile || 'developer', source: config.getValueSource('default.profile') })}\n` +
          `${t('cmd.config.model', { val: masked.default?.model || modelManager.defaultModelId, source: config.getValueSource('default.model') })}\n` +
          `${t('cmd.config.role', { val: masked.default?.role || masked.default?.profile || 'developer' })}\n` +
          `${t('cmd.config.template', { val: masked.default?.template || 'code-edit', source: config.getValueSource('default.template') })}\n` +
          `${t('cmd.config.localeLog', { locale: masked.system?.locale || 'en', logLevel: masked.system?.logLevel || 'info' })}\n\n` +
          `${t('cmd.config.sectionKeys')}\n${keysSummary}\n\n` +
          `${t('cmd.config.usageHeader')}\n` +
          `${t('cmd.config.usageSchema')}\n` +
          `${t('cmd.config.usageGet')}\n` +
          `${t('cmd.config.usageSet')}\n` +
          `${t('cmd.config.usageHistory')}\n` +
          `${t('cmd.config.usageRevert')}\n` +
          t('cmd.config.usageKey'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'schema') {
      const prefix = args[1];
      const schemas = await listSettingSchemas(prefix);
      if (schemas.length === 0) {
        return { output: t('cmd.config.schemaEmpty', { prefix: prefix || '' }), stats: { apiCalls: 0, tokens: 0 } };
      }
      const rows = schemas.map(
        (s) => `• \`${s.key}\` = ${JSON.stringify(s.currentValue)} (${s.source}, Tier ${s.riskTier}, ${s.valueType}${s.allowedValues ? ` [${s.allowedValues.join('|')}]` : ''})\n   └ ${s.description}`
      );
      return {
        output: `${t('cmd.config.schemaHeader', { count: schemas.length })}\n${rows.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'history') {
      const limit = Number(args[1]) || 10;
      const items = getSelfConfigHistory(limit);
      if (items.length === 0) {
        return { output: t('cmd.config.historyEmpty'), stats: { apiCalls: 0, tokens: 0 } };
      }
      const rows = items.map(
        (e) => `• [${e.changeId}]${e.reverted ? t('cmd.config.reverted') : ''} ${e.key}: ${JSON.stringify(e.oldValue)} -> ${JSON.stringify(e.newValue)} (${e.persistence}, ${e.timestamp.slice(0, 19)})`
      );
      return {
        output: `${t('cmd.config.historyHeader', { count: items.length })}\n${rows.join('\n')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'revert') {
      const changeId = args[1]?.trim() || undefined;
      const res = await revertSelfSetting(changeId, {
        actor: 'user',
        session: ctx?.session,
        sessionId: ctx?.session?.sessionId,
      });
      return {
        output: res.success ? `↩️ ${res.message}` : `❌ ${res.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'get') {
      const key = args[1];
      if (!key) return { output: t('cmd.config.getUsage'), stats: { apiCalls: 0, tokens: 0 } };
      const val = config.get(key);
      const source = config.getValueSource(key);
      return {
        output: t('cmd.config.getResult', {
          key,
          val: val !== undefined ? (typeof val === 'object' ? JSON.stringify(val) : String(val)) : '(undefined)',
          source,
        }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'set') {
      const key = args[1];
      const tempFlag = args.includes('--temp') || Boolean(ctx?.flags?.temp);
      const dryRun = args.includes('--dry-run') || Boolean(ctx?.flags?.dryRun);
      const filteredValArgs = args.slice(2).filter((a) => a !== '--temp' && a !== '--dry-run');
      const valRaw = filteredValArgs.join(' ');
      if (!key || filteredValArgs.length === 0) {
        return { output: t('cmd.config.setUsage'), stats: { apiCalls: 0, tokens: 0 } };
      }
      let parsed: any = valRaw;
      try { parsed = JSON.parse(valRaw); } catch (_) {}

      // Route known controllable keys through SelfConfigRegistry (Zod validation + audit + rollback ID + persistence).
      if (getSettingDescriptor(key)) {
        const res = await applySelfSetting({
          key,
          value: parsed,
          dryRun,
          persist: !tempFlag,
          actor: 'user',
          session: ctx?.session,
          sessionId: ctx?.session?.sessionId,
        });
        return {
          output: res.success ? `✅ ${res.message}` : `❌ ${res.message}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (tempFlag) {
        config.set(key, parsed);
        if (key === 'default.model') {
          try { modelManager.setDefaultModel(String(parsed)); } catch (_) {}
        }
        return {
          output: cliLabel(
            `✅ Config [${key}] applied temporarily at runtime as '${valRaw}' (--temp).`,
            `✅ 설정 [${key}]을(를) 런타임 임시 값 '${valRaw}'(으)로 적용했습니다 (--temp).`
          ),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      if (dryRun) {
        return {
          output: cliLabel(
            `🔍 [Dry-Run] Would persist '${key}' = ${JSON.stringify(parsed)} to ${config.getSettingsFilePath()}.`,
            `🔍 [Dry-Run] '${key}' = ${JSON.stringify(parsed)} 값을 ${config.getSettingsFilePath()}에 저장할 예정입니다.`
          ),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const saved = config.setPersistent(key, parsed);
      if (key === 'default.model') {
        try { modelManager.setDefaultModel(String(parsed)); } catch (_) {}
      }
      return {
        output: cliLabel(
          `✅ Config [${key}] persisted to ${saved.filePath} as '${valRaw}'.`,
          `✅ 설정 [${key}]을(를) '${valRaw}' 값으로 ${saved.filePath}에 저장했습니다.`
        ),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'key') {
      const provider = args[1];
      const keyVal = args[2];
      if (!provider || !keyVal) {
        return {
          output: cliLabel(
            `Usage: /config key <provider> <apiKey>\nSupported providers: [gemini, openai, openrouter, anthropic, nvidia, telegram]`,
            `사용법: /config key <provider> <apiKey>\n지원 프로바이더: [gemini, openai, openrouter, anthropic, nvidia, telegram]`
          ),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = config.setApiKey(provider, keyVal);
        return {
          output: cliLabel(
            `✅ [API Key Saved] Provider '${res.provider}' key persisted to .env (${res.envKey}) and models re-initialized.`,
            `✅ [API 키 저장] '${res.provider}' 키를 .env(${res.envKey})에 저장하고 모델을 다시 초기화했습니다.`
          ),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ ${cliLabel('Failed to set API key:', 'API 키 설정 실패:')} ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    return {
      output: cliLabel(
        `Unknown /config subcommand '${sub}'. Usage: /config [list|get|set|schema|history|revert|key]`,
        `알 수 없는 /config 하위 명령 '${sub}'. 사용법: /config [list|get|set|schema|history|revert|key]`
      ),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const clearHandler: SlashCommandHandler = {
  name: 'clear',
  descriptionKo: "활성 세션과 컨텍스트 초기화",
  menu: {"description": "Clear active session context"},
  description: 'Clear current session history and context memory',
  category: 'system',
  async execute(_args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    ctx.session.history = [];
    contextManager.reset(ctx.session);
    return {
      output: `✨ Session history and context memory cleared.`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const helpHandler: SlashCommandHandler = {
  name: 'help',
  descriptionKo: "전체 명령 및 개별 사용법 안내",
  menu: {"description": "Show all commands", "args": {"description": "Optional command topic", "required": false}},
  aliases: ['?'],
  description: 'Display all available slash commands & guide (/help [command])',
  category: 'system',
  usage: '[command]',
  async execute(args: string[]): Promise<CommandExecutionResult> {
    const target = (args[0] || '').trim().replace(/^\/+/, '').toLowerCase();
    const output = target
      ? commandRegistry.describeCommand(target) ?? cliMessage("❓ 알 수 없는 명령: /{0}\n전체 명령은 /help에서 확인하세요.")`❓ Unknown command: /${target}\nType /help to view all available commands.`
      : cliMessage("=== 🧠 Brain 에이전트 CLI 명령 및 안내 (v{0}) ===\n\n")`=== 🧠 Brain Agent CLI Commands & Guide (v${PACKAGE_VERSION}) ===\n\n` + commandRegistry.generateHelpText();
    return { handled: true, output, stats: { apiCalls: 0, tokens: 0 } };
  },
};

export const initHandler: SlashCommandHandler = {
  name: 'init',
  descriptionKo: "세션 및 컨텍스트 초기화",
  description: 'Re-initialize session state and context cache (/init)',
  category: 'system',
  async execute(_args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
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
