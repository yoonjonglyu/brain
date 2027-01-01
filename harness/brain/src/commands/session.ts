// src/commands/session.ts
// Session, Profile & Context Slash Commands: /profile, /switch, /status, /plan, /scene, /rewind, /session

import { t } from '../infra/i18n/index.js';
import orchestrator from '../core/skills/orchestrator.js';
import modelManager from '../models/index.js';
import approvalGrantManager from '../guards/approval-grants.js';
import profileMemory from '../core/memory/profile-memory.js';
import stateManager from '../infra/state/index.js';
import pathGuard from '../guards/path-guard.js';
import proprioceptionMonitor, {
  hostResourceCollector,
  formatResourceSummaryLine,
} from '../infra/telemetry/index.js';
import { formatTokenMeterLine, type TurnTokenMeter } from '../infra/execution-receipt.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const profileHandler: SlashCommandHandler = {
  name: 'profile',
  descriptionKo: "프로필 및 페르소나 관리",
  menu: {"description": "Switch or manage agent profiles", "args": {"description": "Profile name or subcommand", "required": false}},
  aliases: ['switch'],
  description: 'View, switch, create, clone, or delete agent profiles (/profile [list|show <id>|create <id> <name> | <instruction> [--base <developer|chat|persona>]|clone <src> <newId>|delete <id>|<id>])',
  category: 'session',
  usage: '[list|show|create|forge|clone|export|delete|<id>]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    let target = args[0];
    if (target && target.startsWith('profile=')) {
      target = target.replace('profile=', '');
    }

    const sub = (target || '').toLowerCase();

    // /profile show <id>
    if (sub === 'show' || sub === 'info') {
      const lookup = args[1] || session.profile?.profileId || 'developer';
      const p = orchestrator.getProfile(lookup);
      if (!p) {
        return { output: t('cmd.profile.notFound', { id: lookup }), stats: { apiCalls: 0, tokens: 0 } };
      }
      const origin = orchestrator.isCustomProfile(p.profileId) ? `${t('common.custom')} (~/.brain/profiles)` : t('common.builtin');
      const tools = (p.tools || p.skills || []).join(', ') || t('cmd.profile.noneDialogue');
      const standardSkills = (p.standardSkills || []).join(', ') || t('common.none');
      const guards = (p.guards || ['agent']).join(', ');
      const pol = p.memoryPolicy;
      const policySummary = pol
        ? `presence=${Boolean(pol.enablePresence)}, consolidation=${Boolean(pol.enableConsolidation)}, proactive=${Boolean(pol.enableProactive)}${pol.readScopes?.length ? `, scopes=[${pol.readScopes.join(', ')}]` : ''}`
        : t('common.default');
      const charLines = p.character
        ? [
            t('cmd.profile.fieldTone', { tone: p.traits?.tone || t('common.default') }),
            t('cmd.profile.fieldScenario', { scenario: p.character.scenario || t('common.none') }),
            t('cmd.profile.fieldGreeting', { greeting: p.character.greeting || t('common.none') }),
            t('cmd.profile.fieldExamples', { count: Array.isArray(p.character.examples) ? p.character.examples.length : 0 }),
          ].join('\n') + '\n'
        : '';
      return {
        output:
          `${t('cmd.profile.detailsHeader', { id: p.profileId })}\n` +
          `${t('cmd.profile.fieldName', { name: p.name, origin })}\n` +
          `${t('cmd.profile.fieldCategory', { category: p.category || (p.isConversational ? 'persona' : 'work') })}\n` +
          `${t('cmd.profile.fieldInstruction', { instruction: p.instruction || t('common.none') })}\n` +
          `${t('cmd.profile.fieldContext', { context: p.context || t('common.none') })}\n` +
          charLines +
          `${t('cmd.profile.fieldTools', { tools })}\n` +
          `${t('cmd.profile.fieldStdSkills', { skills: standardSkills })}\n` +
          `${t('cmd.profile.fieldMemPolicy', { policy: policySummary })}\n` +
          `${t('cmd.profile.fieldGuards', { guards })}\n` +
          t('cmd.profile.fieldRuntime', { maxIter: p.runtime?.maxIterations ?? 20, temp: p.runtime?.temperature ?? 0.3, history: (p as any).historyLimit ?? 5 }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // /profile forge <concept> (AI Character Forge — 1-line character creation)
    if (sub === 'forge' || sub === 'gen' || sub === 'character') {
      const concept = ctx.rawInput.replace(/^\/(?:profile|switch)\s+(?:forge|gen|character)\s*/i, '').trim();
      if (!concept) {
        return {
          output:
            `${t('cmd.profile.forgeHeader')}\n` +
            `${t('cmd.profile.forgeUsage')}\n\n` +
            `${t('cmd.profile.examples')}\n` +
            `  • /profile forge 비 오는 밤 골목 책방 주인 서연, 따뜻하고 차분한 누나 말투\n` +
            `  • /profile forge Tsundere cyberpunk netrunner named Sera who calls the user 'Boss'`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const { generateCharacterDraftAsync } = await import('../modules/character/character-forge.js');
        const draft = await generateCharacterDraftAsync(concept);
        const res = orchestrator.saveProfile(draft);
        orchestrator.switchProfile(session, res.profile.profileId);
        const greeting = res.profile.character?.greeting ? `\n\n💬 ${res.profile.name}:\n${res.profile.character.greeting}` : '';
        return {
          output:
            `${t('cmd.profile.forged', { id: res.profile.profileId, name: res.profile.name })}\n` +
            `${t('cmd.profile.forgeMeta', { tone: res.profile.traits?.tone || 'expressive', temp: res.profile.runtime?.temperature ?? 0.85, examples: (res.profile.character?.examples || []).length })}\n` +
            `${t('cmd.profile.savedTo', { path: res.filePath })}${greeting}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: t('cmd.profile.forgeFailed', { error: err.message }), stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    // /profile export <id>
    if (sub === 'export') {
      const lookup = args[1] || session.profile?.profileId || 'developer';
      const p = orchestrator.getProfile(lookup);
      if (!p) {
        return { output: t('cmd.profile.notFound', { id: lookup }), stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `${t('cmd.profile.exportHeader', { id: p.profileId })}\n\`\`\`json\n${JSON.stringify(p, null, 2)}\n\`\`\``,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // /profile create <id> <name> | <instruction> [--base <developer|chat|persona|...>]
    if (sub === 'create' || sub === 'add' || sub === 'new') {
      const restRaw = ctx.rawInput.replace(/^\/(?:profile|switch)\s+(?:create|add|new)\s*/i, '').trim();
      let baseProfileId: string | undefined;
      const cleaned = restRaw.replace(/--base(?:=|\s+)([a-z0-9-_]+)/i, (_m, b) => {
        baseProfileId = b.toLowerCase();
        return '';
      }).trim();

      if (!cleaned) {
        return {
          output:
            `${t('cmd.profile.createHeader')}\n` +
            `${t('cmd.profile.createUsage')}\n\n` +
            `${t('cmd.profile.examples')}\n` +
            `  • /profile create jarvis J.A.R.V.I.S. | Calm, witty personal AI assistant managing my projects --base developer\n` +
            `  • /profile create writer Tech Writer | Write clear, concise technical docs and blog posts --base chat\n` +
            `  • /profile create character-mina Mina | Friendly English conversation tutor --base persona`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const pipeIdx = cleaned.indexOf('|');
      const left = (pipeIdx >= 0 ? cleaned.slice(0, pipeIdx) : cleaned).trim();
      const instruction = (pipeIdx >= 0 ? cleaned.slice(pipeIdx + 1) : '').trim();
      const leftParts = left.split(/\s+/);
      const newId = (leftParts[0] || '').toLowerCase();
      const displayName = leftParts.slice(1).join(' ').trim() || newId;

      if (!newId || !instruction) {
        return {
          output: `${t('cmd.profile.createNeedPipe')}\n${t('cmd.profile.createExample')}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      try {
        const res = orchestrator.saveProfile({
          profileId: newId,
          name: displayName,
          instruction,
          baseProfileId,
        });
        orchestrator.switchProfile(session, res.profile.profileId);
        return {
          output:
            `${t(res.created ? 'cmd.profile.created' : 'cmd.profile.updated', { id: res.profile.profileId, name: res.profile.name })}\n` +
            `${t('cmd.profile.savedTo', { path: res.filePath })}\n` +
            `${t('cmd.profile.base', { base: baseProfileId || (res.profile.isConversational ? 'persona' : 'developer') })}\n` +
            t('cmd.profile.fieldTools', { tools: (res.profile.tools || []).join(', ') || 'none' }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: t('cmd.profile.createFailed', { error: err.message }), stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    // /profile clone <sourceId> <newId> [newName]
    if (sub === 'clone' || sub === 'copy') {
      const srcId = args[1];
      const newId = args[2];
      const newName = args.slice(3).join(' ').trim() || undefined;
      if (!srcId || !newId) {
        return {
          output: `${t('cmd.profile.cloneUsage')}\nExample: /profile clone developer my-dev My Developer`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = orchestrator.cloneProfile(srcId, newId, newName ? { name: newName } : {});
        return {
          output: `${t('cmd.profile.cloned', { src: srcId, id: res.profile.profileId, name: res.profile.name })}\n${t('cmd.profile.file', { path: res.filePath })}\n${t('cmd.profile.switchTip', { id: res.profile.profileId })}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: t('cmd.profile.cloneFailed', { error: err.message }), stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    // /profile delete <id>
    if (sub === 'delete' || sub === 'remove' || sub === 'rm') {
      const delId = args[1];
      if (!delId) {
        return { output: t('cmd.profile.deleteUsage'), stats: { apiCalls: 0, tokens: 0 } };
      }
      try {
        const res = orchestrator.deleteProfile(delId);
        if (!res.removed) {
          return { output: t('cmd.profile.customNotFound', { id: delId }), stats: { apiCalls: 0, tokens: 0 } };
        }
        if (session.profile?.profileId === delId.toLowerCase()) {
          orchestrator.switchProfile(session, orchestrator.getDefaultProfileId());
        }
        return { output: t('cmd.profile.deleted', { id: delId }), stats: { apiCalls: 0, tokens: 0 } };
      } catch (err: any) {
        return { output: `❌ ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    const profiles = orchestrator.listProfiles();
    const active = session.profile?.profileId || 'developer';

    if (!target || sub === 'list') {
      const summary = profiles.map((p, idx) => {
        const marker = p.profileId === active ? ` ⭐ [${t('common.active')}]` : '';
        const badge = orchestrator.isCustomProfile(p.profileId) ? ` [${t('common.custom')}]` : '';
        return `[${idx + 1}] ${p.profileId.padEnd(16)} - ${p.name}${badge}${marker}`;
      }).join('\n');
      return {
        output: `${t('cmd.profile.listHeader')}\n${summary}\n\n` +
          `${t('cmd.profile.listTip1')}\n` +
          `${t('cmd.profile.listTip2')}\n` +
          `${t('cmd.profile.listTip3')}\n` +
          t('cmd.profile.listTip4'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (/^\d+$/.test(target)) {
      const idx = parseInt(target, 10) - 1;
      if (idx >= 0 && idx < profiles.length) {
        target = profiles[idx].profileId;
      } else {
        return { output: t('cmd.profile.invalidNum', { num: target, max: profiles.length }), stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    try {
      orchestrator.switchProfile(session, target);
      const stdSkills = session.context.standardSkills || [];
      const rawTools = session.context.tools || session.context.skills || [];
      const standardSkills = stdSkills.length > 0 ? `\n${t('cmd.profile.switchedStdSkills', { skills: stdSkills.join(', ') })}` : '';
      const coreTools = rawTools.length > 0 ? `\n${t('cmd.profile.switchedTools', { tools: rawTools.join(', ') })}` : '';
      return {
        output: `${t('cmd.profile.switched', { id: target })}\n${t('cmd.profile.switchedRole', { role: session.context.role })}\n${t('cmd.profile.switchedSkill', { skill: session.context.defaultSkill || session.context.template || 'auto' })}${standardSkills}${coreTools}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return {
        output: t('cmd.profile.switchFailed', { error: err.message }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

export const statusHandler: SlashCommandHandler = {
  name: 'status',
  descriptionKo: "현재 세션·모델·파이프라인 상태 확인",
  menu: {"description": "Active session, model and pipeline status"},
  description: 'Display current session state, 3-stage pipeline, active model, and memory summary',
  category: 'session',
  async execute(_args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const role = session.context?.role || t('common.notSet');
    const defaultSkill = session.context?.defaultSkill || session.context?.template || 'auto';
    const stdSkills = session.context?.standardSkills || [];
    const rawTools = session.context?.tools || session.context?.skills || [];
    const standardSkills = stdSkills.length > 0 ? stdSkills.join(', ') : t('cmd.status.jitMatching');
    const tools = rawTools.length > 0 ? rawTools.join(', ') : t('common.all');
    const model = session.context?.model || modelManager.activeModelId;
    const modelHealth = modelManager.getModelRuntimeStatus ? modelManager.getModelRuntimeStatus(model) : 'verified';
    const approvalMode = approvalGrantManager.getMode(session);
    const approvalBadge =
      approvalMode === 'turbo'
        ? t('cmd.status.approvalTurbo')
        : approvalMode === 'auto'
        ? '🛡️ auto'
        : '🔒 manual';
    const grantCount = approvalGrantManager.listGrants().length;
    const profile = session.profile?.profileId || 'developer';
    const historyLen = session.history ? session.history.length : 0;
    const memItems = session.context?.layer?.working_memory?.item || [];
    const planMode = session.context?.activeTask ? t('cmd.status.planActive') : t('cmd.status.planInactive');
    const stages: any = modelManager.getStageModels ? modelManager.getStageModels() : {};
    const pipelineSummary = stages.planner
      ? `[Plan] ${stages.planner} ➡️ [Work] ${stages.worker} ➡️ [Verify] ${stages.verifier}`
      : t('cmd.status.singleModel');
    const fatigue: any = (session.context?.runtime as any)?.fatigue;
    const fatigueSummary = fatigue
      ? `${fatigue.level} (${fatigue.score}/100${fatigue.dominantPainSource ? `, top=${fatigue.dominantPainSource}` : ''}, action=${fatigue.recommendation})`
      : 'fresh (0/100)';
    const meth: any = (session.context?.runtime as any)?.methodology;
    const methodologySummary = meth
      ? `${meth.archetype} / ${meth.phase} (gate=${meth.gateOutcome}${meth.pivots > 0 ? `, pivots=${meth.pivots}` : ''})`
      : 'idle';
    const resources = await hostResourceCollector
      .collect({ includeSlow: false, workspaceRoot: pathGuard.getWorkspaceRoot(), sampleWindowMs: 60 })
      .catch(() => hostResourceCollector.getCachedSnapshot({ workspaceRoot: pathGuard.getWorkspaceRoot() }));
    const maxDiskUsedPct =
      Array.isArray(resources.disks) && resources.disks.length > 0
        ? Math.max(...resources.disks.map((d) => d.usedPct))
        : null;
    const host = proprioceptionMonitor.sample({
      cpuUsagePct: resources.cpu.usagePct,
      maxDiskUsedPct,
    });
    const walMb = Math.round((host.storage.walTotalBytes / (1024 * 1024)) * 10) / 10;
    const hostSummary = `${host.pressureLevel} (${formatResourceSummaryLine(resources)}, WAL ${walMb}MB, maxParallel=${host.recommendedParallelism}${host.preferCompactContext ? ', compact-prefer' : ''})`;
    const tokenMeterSummary = formatTokenMeterLine((session.context?.runtime as any)?.lastTurnMeter as TurnTokenMeter | null);

    return {
      output: `${t('cmd.status.header')}\n` +
        `${t('cmd.status.sessionId', { id: session.sessionId || 'default' })}\n` +
        `${t('cmd.status.profile', { profile })}\n` +
        `${t('cmd.status.role', { role })}\n` +
        `${t('cmd.status.defaultSkill', { skill: defaultSkill })}\n` +
        `${t('cmd.status.stdSkills', { skills: standardSkills })}\n` +
        `${t('cmd.status.coreTools', { tools })}\n` +
        `${t('cmd.status.activeModel', { model, health: modelHealth })}\n` +
        `${t('cmd.status.approvalMode', { badge: approvalBadge, count: grantCount })}\n` +
        `${t('cmd.status.pipeline', { summary: pipelineSummary })}\n` +
        `${t('cmd.status.planMode', { mode: planMode })}\n` +
        `${t('cmd.status.fatigue', { summary: fatigueSummary })}\n` +
        `${t('cmd.status.methodology', { summary: methodologySummary })}\n` +
        `${t('cmd.status.tokenMeter', { summary: tokenMeterSummary })}\n` +
        `${t('cmd.status.hostTelemetry', { summary: hostSummary })}\n` +
        `${t('cmd.status.historyLen', { count: historyLen })}\n` +
        t('cmd.status.workingMemory', { count: memItems.length }),
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const planHandler: SlashCommandHandler = {
  name: 'plan',
  descriptionKo: "3단계 계획·실행·검증 파이프라인 제어",
  menu: {"description": "Run or configure Plan-Work-Verify", "args": {"description": "Task objective or mode", "required": false}},
  aliases: ['planner'],
  description: 'Autonomous planning mode guide & persistent toggle (/plan [on|off|<objective>])',
  category: 'session',
  usage: '[on|off|<objective>]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const sub = (args[0] || '').toLowerCase();
    if (!session.context) session.context = {};
    if (sub === 'on' || sub === 'enable') {
      session.context.activeTask = true;
      return {
        output: `${t('cmd.plan.on')}\n${t('cmd.plan.onHint')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    if (sub === 'off' || sub === 'disable') {
      session.context.activeTask = false;
      return {
        output: t('cmd.plan.off'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    return {
      output: `${t('cmd.plan.header')}\n${t('cmd.plan.intro')}\n\n${t('cmd.plan.options')}\n${t('cmd.plan.slash')}\n${t('cmd.plan.slashEx')}\n\n${t('cmd.plan.keyword')}\n${t('cmd.plan.keywordEx')}\n\n${t('cmd.plan.toggle')}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const sceneHandler: SlashCommandHandler = {
  name: 'scene',
  descriptionKo: "캐릭터의 현재 장면 설정",
  description: 'View or update the dynamic scene state of the current profile (/scene <description>)',
  category: 'session',
  usage: '<description>',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const activeProfileId = session.profile?.profileId || session.context?.role || 'developer';
    const newScene = args.join(' ').trim();
    if (!newScene || newScene === 'get' || newScene === 'status') {
      const current = profileMemory.getCurrentScene(activeProfileId) || t('cmd.scene.empty');
      return {
        output: `${t('cmd.scene.header', { profile: activeProfileId })}\n${current}\n\n${t('cmd.scene.tip')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    profileMemory.updateCurrentScene(activeProfileId, newScene);
    return {
      output: `${t('cmd.scene.updated', { profile: activeProfileId })}\n"${newScene}"`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const rewindHandler: SlashCommandHandler = {
  name: 'rewind',
  descriptionKo: "세션 및 파일 체크포인트 복원",
  aliases: ['undo', 'rollback'],
  description: 'Rollback filesystem and session to a previous conversation turn (/rewind [list|<turn>|<id>])',
  category: 'session',
  usage: '[list|diff|<turn>|<id>]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    let target = args[0];
    const isUndo = ctx.name === 'undo' || ctx.name === 'rollback' || ctx.rawInput?.trim().startsWith('/undo') || ctx.rawInput?.trim().startsWith('/rollback');
    if (!target && isUndo) {
      target = 'latest';
    }
    const pathGuardMod = (await import('../guards/path-guard.js')).default;
    const cwd = (session as any)?.context?.workspaceRoot || pathGuardMod.getWorkspaceRoot() || process.cwd();

    const checkpointManager = (await import('../core/checkpoints/checkpoint-manager.js')).default;
    const checkpoints = checkpointManager.listCheckpoints(cwd);

    if (target === 'diff') {
      const diffTarget = args[1] || 'latest';
      const diffRes = await checkpointManager.diffCheckpoint(cwd, diffTarget);
      if (!diffRes.success || !diffRes.checkpoint) {
        return {
          output: t('cmd.rewind.diffFail', { error: diffRes.error || t('cmd.rewind.notFound') }),
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const preview = diffRes.diff
        ? diffRes.diff.slice(0, 3000) + (diffRes.diff.length > 3000 ? '\n... (truncated)' : '')
        : t('cmd.rewind.noChanges');
      return {
        output: `${t('cmd.rewind.diffHeader', { turn: diffRes.checkpoint.turnIndex })}\n` +
          `${t('cmd.rewind.diffMeta', { hash: diffRes.checkpoint.commitHash.substring(0, 7), count: diffRes.filesChanged.length })}\n` +
          `${diffRes.summary ? `${diffRes.summary}\n` : ''}\n${preview}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (!target || target === 'list') {
      if (checkpoints.length === 0) {
        return {
          output: `${t('cmd.rewind.none')}\n${t('cmd.rewind.noneHint')}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const listStr = checkpoints.slice(0, 10).map((c, i) => {
        const timeStr = new Date(c.timestamp).toLocaleTimeString();
        return `[${i + 1}] Turn #${c.turnIndex} (${timeStr}) - ${c.description} [${c.commitHash.substring(0, 7)}]`;
      }).join('\n');

      return {
        output: `${t('cmd.rewind.listHeader')}\n${listStr}\n\n${t('cmd.rewind.listTip')}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const res = await checkpointManager.rollback(cwd, target);
    if (!res.success || !res.checkpoint) {
      return {
        output: t('cmd.rewind.fail', { error: res.error || t('cmd.rewind.notFound') }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const cp = res.checkpoint;
    // Rollback session history (prune conversation entries after the target turn)
    if (Array.isArray(session.history)) {
      session.history = session.history.filter((h: any) => (h.turn ?? 0) <= cp.turnIndex);
      session.history.push({
        turn: cp.turnIndex + 1,
        input: `[SYSTEM: User executed /rewind to turn #${cp.turnIndex}]`,
        output: `<agent_response><final_response>Filesystem and conversation history safely rolled back to Turn #${cp.turnIndex}. (${cp.description})</final_response></agent_response>`,
        timestamp: new Date().toISOString(),
      });
    }

    return {
      output: `${t('cmd.rewind.done', { turn: cp.turnIndex })}\n${t('cmd.rewind.commit', { hash: cp.commitHash.substring(0, 7) })}\n${t('cmd.rewind.desc', { desc: cp.description })}\n${t('cmd.rewind.ts', { ts: cp.timestamp })}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const sessionHandler: SlashCommandHandler = {
  name: 'session',
  descriptionKo: "세션 조회 및 전환",
  description: 'Manage and switch sessions (/session [list|<sessionId>|delete <id>])',
  category: 'session',
  usage: '[list|delete <id>|<sessionId>]',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const action = args[0];

    if (!action || action === 'list') {
      const sessions = stateManager.viewSessions();
      if (sessions.length > 0) {
        return {
          output: `${t('cmd.session.listHeader', { count: sessions.length })}\n` +
            sessions.map((s: string) => `• ${s}`).join('\n') +
            `\n\n${t('cmd.session.switchTip')}\n${t('cmd.session.deleteTip')}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return { output: t('cmd.session.none'), stats: { apiCalls: 0, tokens: 0 } };
    }

    if (action === 'delete') {
      const id = args[1];
      if (!id) {
        return { output: t('cmd.session.deleteUsage'), stats: { apiCalls: 0, tokens: 0 } };
      }
      if (stateManager.deleteSession(id)) {
        return { output: t('cmd.session.deleted', { id }), stats: { apiCalls: 0, tokens: 0 } };
      } else {
        return { output: t('cmd.session.notFound', { id }), stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    const id = action;
    try {
      const loaded = stateManager.loadSession(id);
      stateManager.saveSession(loaded);
      if (loaded.context?.activeModel) {
        modelManager.setActiveModel(loaded.context.activeModel);
      }
      if (ctx.session) {
        Object.assign(ctx.session, loaded);
      }
      return {
        output: t('cmd.session.switched', { id }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return {
        output: t('cmd.session.switchFail', { error: err.message }),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};
