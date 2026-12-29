// src/commands/session.ts
// Session, Profile & Context Slash Commands: /profile, /switch, /status, /plan, /scene, /rewind, /session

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
  aliases: ['switch'],
  description: 'View, switch, create, clone, or delete agent profiles (/profile [list|show <id>|create <id> <name> | <instruction> [--base <developer|chat|persona>]|clone <src> <newId>|delete <id>|<id>])',
  category: 'session',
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
        return { output: `❌ Profile '${lookup}' not found.`, stats: { apiCalls: 0, tokens: 0 } };
      }
      const origin = orchestrator.isCustomProfile(p.profileId) ? 'Custom (~/.brain/profiles)' : 'Built-in';
      const tools = (p.tools || p.skills || []).join(', ') || '(none — pure dialogue)';
      const standardSkills = (p.standardSkills || []).join(', ') || '(none)';
      const guards = (p.guards || ['agent']).join(', ');
      const pol = p.memoryPolicy;
      const policySummary = pol
        ? `presence=${Boolean(pol.enablePresence)}, consolidation=${Boolean(pol.enableConsolidation)}, proactive=${Boolean(pol.enableProactive)}${pol.readScopes?.length ? `, scopes=[${pol.readScopes.join(', ')}]` : ''}`
        : 'default';
      const charLines = p.character
        ? [
            `• Tone: ${p.traits?.tone || '(default)'}`,
            `• Scenario: ${p.character.scenario || '(none)'}`,
            `• Greeting: ${p.character.greeting || '(none)'}`,
            `• Dialogue Examples: ${Array.isArray(p.character.examples) ? p.character.examples.length : 0} sample(s)`,
          ].join('\n') + '\n'
        : '';
      return {
        output:
          `=== 👤 Profile Details: ${p.profileId} ===\n` +
          `• Name: ${p.name} [${origin}]\n` +
          `• Category: ${p.category || (p.isConversational ? 'persona' : 'work')}\n` +
          `• Instruction: ${p.instruction || '(none)'}\n` +
          `• Context: ${p.context || '(none)'}\n` +
          charLines +
          `• Tools: [${tools}]\n` +
          `• Standard Skills: [${standardSkills}]\n` +
          `• Memory Policy: ${policySummary}\n` +
          `• Guards: [${guards}]\n` +
          `• Max Iterations: ${p.runtime?.maxIterations ?? 20} | Temperature: ${p.runtime?.temperature ?? 0.3} | History Limit: ${(p as any).historyLimit ?? 5}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // /profile forge <concept> (AI Character Forge — 1-line character creation)
    if (sub === 'forge' || sub === 'gen' || sub === 'character') {
      const concept = ctx.rawInput.replace(/^\/(?:profile|switch)\s+(?:forge|gen|character)\s*/i, '').trim();
      if (!concept) {
        return {
          output:
            `=== 🎭 AI Character Forge ===\n` +
            `Usage: /profile forge <1-line character concept>\n\n` +
            `Examples:\n` +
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
            `🎭 [Character Forged & Activated] '${res.profile.profileId}' (${res.profile.name})\n` +
            `• Tone: ${res.profile.traits?.tone || 'expressive'} | Temp: ${res.profile.runtime?.temperature ?? 0.85} | Examples: ${(res.profile.character?.examples || []).length}\n` +
            `• Saved to: ${res.filePath}${greeting}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Character forge failed: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    // /profile export <id>
    if (sub === 'export') {
      const lookup = args[1] || session.profile?.profileId || 'developer';
      const p = orchestrator.getProfile(lookup);
      if (!p) {
        return { output: `❌ Profile '${lookup}' not found.`, stats: { apiCalls: 0, tokens: 0 } };
      }
      return {
        output: `=== 📤 Profile JSON Export: ${p.profileId} ===\n\`\`\`json\n${JSON.stringify(p, null, 2)}\n\`\`\``,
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
            `=== ➕ Create Custom Profile ===\n` +
            `Usage: /profile create <id> <Name> | <System Instruction> [--base <developer|chat|persona|game-developer>]\n\n` +
            `Examples:\n` +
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
          output: `❌ Please provide both ID and instruction separated by '|'.\nExample: /profile create jarvis J.A.R.V.I.S. | Calm personal AI assistant --base developer`,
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
            `✅ [Profile ${res.created ? 'Created' : 'Updated'} & Activated] '${res.profile.profileId}' (${res.profile.name})\n` +
            `• Saved to: ${res.filePath}\n` +
            `• Base: ${baseProfileId || (res.profile.isConversational ? 'persona' : 'developer')}\n` +
            `• Tools: [${(res.profile.tools || []).join(', ') || 'none'}]`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Failed to create profile: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    // /profile clone <sourceId> <newId> [newName]
    if (sub === 'clone' || sub === 'copy') {
      const srcId = args[1];
      const newId = args[2];
      const newName = args.slice(3).join(' ').trim() || undefined;
      if (!srcId || !newId) {
        return {
          output: 'Usage: /profile clone <sourceId> <newId> [Display Name]\nExample: /profile clone developer my-dev My Developer',
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      try {
        const res = orchestrator.cloneProfile(srcId, newId, newName ? { name: newName } : {});
        return {
          output: `✅ Cloned profile '${srcId}' -> '${res.profile.profileId}' (${res.profile.name})\n• File: ${res.filePath}\n👉 Switch: /profile ${res.profile.profileId}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      } catch (err: any) {
        return { output: `❌ Clone failed: ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    // /profile delete <id>
    if (sub === 'delete' || sub === 'remove' || sub === 'rm') {
      const delId = args[1];
      if (!delId) {
        return { output: 'Usage: /profile delete <customProfileId>', stats: { apiCalls: 0, tokens: 0 } };
      }
      try {
        const res = orchestrator.deleteProfile(delId);
        if (!res.removed) {
          return { output: `❌ Custom profile '${delId}' not found.`, stats: { apiCalls: 0, tokens: 0 } };
        }
        if (session.profile?.profileId === delId.toLowerCase()) {
          orchestrator.switchProfile(session, orchestrator.getDefaultProfileId());
        }
        return { output: `🗑️ Deleted custom profile '${delId}'.`, stats: { apiCalls: 0, tokens: 0 } };
      } catch (err: any) {
        return { output: `❌ ${err.message}`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    const profiles = orchestrator.listProfiles();
    const active = session.profile?.profileId || 'developer';

    if (!target || sub === 'list') {
      const summary = profiles.map((p, idx) => {
        const marker = p.profileId === active ? ' ⭐ [Active]' : '';
        const badge = orchestrator.isCustomProfile(p.profileId) ? ' [Custom]' : '';
        return `[${idx + 1}] ${p.profileId.padEnd(16)} - ${p.name}${badge}${marker}`;
      }).join('\n');
      return {
        output: `=== 👤 Agent Profile Selection ===\n${summary}\n\n` +
          `👉 Switch: /profile <number|id>  |  Inspect: /profile show <id>  |  Export: /profile export <id>\n` +
          `👉 Character Forge (AI): /profile forge <1-line character concept>\n` +
          `👉 Create: /profile create <id> <Name> | <Instruction> [--base developer|chat|persona]\n` +
          `👉 Clone / Delete: /profile clone <src> <newId>  |  /profile delete <id>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (/^\d+$/.test(target)) {
      const idx = parseInt(target, 10) - 1;
      if (idx >= 0 && idx < profiles.length) {
        target = profiles[idx].profileId;
      } else {
        return { output: `❌ Invalid profile number: ${target} (choose 1..${profiles.length})`, stats: { apiCalls: 0, tokens: 0 } };
      }
    }

    try {
      orchestrator.switchProfile(session, target);
      const stdSkills = session.context.standardSkills || [];
      const rawTools = session.context.tools || session.context.skills || [];
      const standardSkills = stdSkills.length > 0 ? `\n- Standard Skills: [${stdSkills.join(', ')}]` : '';
      const coreTools = rawTools.length > 0 ? `\n- Core Tools: [${rawTools.join(', ')}]` : '';
      return {
        output: `🔄 Agent profile switched to '${target}'.\n- Role: ${session.context.role}\n- Default Skill: ${session.context.defaultSkill || session.context.template || 'auto'}${standardSkills}${coreTools}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return {
        output: `❌ Failed to switch profile: ${err.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};

export const statusHandler: SlashCommandHandler = {
  name: 'status',
  description: 'Display current session state, 3-stage pipeline, active model, and memory summary',
  category: 'session',
  async execute(_args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const role = session.context?.role || 'Not set';
    const defaultSkill = session.context?.defaultSkill || session.context?.template || 'auto';
    const stdSkills = session.context?.standardSkills || [];
    const rawTools = session.context?.tools || session.context?.skills || [];
    const standardSkills = stdSkills.length > 0 ? stdSkills.join(', ') : 'Ecosystem-wide JIT matching';
    const tools = rawTools.length > 0 ? rawTools.join(', ') : 'All';
    const model = session.context?.model || modelManager.activeModelId;
    const modelHealth = modelManager.getModelRuntimeStatus ? modelManager.getModelRuntimeStatus(model) : 'verified';
    const approvalMode = approvalGrantManager.getMode(session);
    const approvalBadge =
      approvalMode === 'turbo'
        ? '⚡ turbo (critical delete/download still confirmed)'
        : approvalMode === 'auto'
        ? '🛡️ auto'
        : '🔒 manual';
    const grantCount = approvalGrantManager.listGrants().length;
    const profile = session.profile?.profileId || 'developer';
    const historyLen = session.history ? session.history.length : 0;
    const memItems = session.context?.layer?.working_memory?.item || [];
    const planMode = session.context?.activeTask ? '🟢 Active (Plan Mode)' : '⚪ Inactive';
    const stages: any = modelManager.getStageModels ? modelManager.getStageModels() : {};
    const pipelineSummary = stages.planner
      ? `[Plan] ${stages.planner} ➡️ [Work] ${stages.worker} ➡️ [Verify] ${stages.verifier}`
      : 'Single Model';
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
      output: `=== 📊 Session & Agent Runtime Status ===\n` +
        `• Session ID: ${session.sessionId || 'default'}\n` +
        `• Profile: ${profile}\n` +
        `• Role: ${role}\n` +
        `• Default Skill: ${defaultSkill}\n` +
        `• Standard Skills: [${standardSkills}]\n` +
        `• Core Tools: [${tools}]\n` +
        `• Active Model: ${model} (${modelHealth})\n` +
        `• Approval Mode: ${approvalBadge} (${grantCount} saved grants)\n` +
        `• 3-Stage Pipeline: ${pipelineSummary}\n` +
        `• Plan Mode: ${planMode}\n` +
        `• Session Fatigue: ${fatigueSummary}\n` +
        `• Methodology: ${methodologySummary}\n` +
        `• Token Meter: ${tokenMeterSummary}\n` +
        `• Host Telemetry: ${hostSummary}\n` +
        `• History Length: ${historyLen} turns\n` +
        `• Working Memory Items: ${memItems.length} items recorded`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const planHandler: SlashCommandHandler = {
  name: 'plan',
  aliases: ['planner'],
  description: 'Autonomous planning mode guide & persistent toggle (/plan [on|off|<objective>])',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const sub = (args[0] || '').toLowerCase();
    if (!session.context) session.context = {};
    if (sub === 'on' || sub === 'enable') {
      session.context.activeTask = true;
      return {
        output: `📋 [Plan Mode ON] Multi-stage autonomous planning flag is now ON.\n(💡 Single-turn planning can also be invoked on demand with '/plan <task>' or '[Plan] <task>' without setting flags.)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    if (sub === 'off' || sub === 'disable') {
      session.context.activeTask = false;
      return {
        output: `📋 [Plan Mode OFF] Multi-stage autonomous planning flag is now OFF.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    return {
      output: `=== 📋 Autonomous Planning Guide (Plan Mode) ===\n` +
        `Initiate multi-stage autonomous planning and execution using keywords or slash commands.\n\n` +
        `[Usage Options]\n` +
        `• Slash Command: /plan <task description>\n` +
        `  Example: /plan Build high-performance caching layer and unit tests\n\n` +
        `• Natural Keyword: [Plan] <task> or plan: <task>\n` +
        `  Example: [Plan] Implement user auth API and write unit tests\n\n` +
        `• Persistent Flag Toggle: /plan on | /plan off`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const sceneHandler: SlashCommandHandler = {
  name: 'scene',
  description: 'View or update the dynamic scene state of the current profile (/scene <description>)',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    const activeProfileId = session.profile?.profileId || session.context?.role || 'developer';
    const newScene = args.join(' ').trim();
    if (!newScene || newScene === 'get' || newScene === 'status') {
      const current = profileMemory.getCurrentScene(activeProfileId) || '(No dynamic scene set — using default profile scenario)';
      return {
        output: `🎬 [Current Scene State (${activeProfileId})]\n${current}\n\n👉 Update scene: /scene <new situation description>`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
    profileMemory.updateCurrentScene(activeProfileId, newScene);
    return {
      output: `🎬 Scene state for [${activeProfileId}] updated:\n"${newScene}"`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const rewindHandler: SlashCommandHandler = {
  name: 'rewind',
  aliases: ['undo', 'rollback'],
  description: 'Rollback filesystem and session to a previous conversation turn (/rewind [list|<turn>|<id>])',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const session = ctx.session;
    let target = args[0];
    const isUndo = ctx.name === 'undo' || ctx.name === 'rollback' || ctx.rawInput?.trim().startsWith('/undo') || ctx.rawInput?.trim().startsWith('/rollback');
    if (!target && isUndo) {
      target = 'latest';
    }
    const cwd = process.cwd();

    const checkpointManager = (await import('../core/checkpoints/checkpoint-manager.js')).default;
    const checkpoints = checkpointManager.listCheckpoints(cwd);

    if (target === 'diff') {
      const diffTarget = args[1] || 'latest';
      const diffRes = await checkpointManager.diffCheckpoint(cwd, diffTarget);
      if (!diffRes.success || !diffRes.checkpoint) {
        return {
          output: `❌ Failed to retrieve checkpoint diff: ${diffRes.error || 'Checkpoint not found.'}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const preview = diffRes.diff
        ? diffRes.diff.slice(0, 3000) + (diffRes.diff.length > 3000 ? '\n... (truncated)' : '')
        : '(No changes)';
      return {
        output: `=== 🔍 Checkpoint Diff (Turn #${diffRes.checkpoint.turnIndex}) ===\n` +
          `• Commit: ${diffRes.checkpoint.commitHash.substring(0, 7)} | Files: ${diffRes.filesChanged.length}\n` +
          `${diffRes.summary ? `${diffRes.summary}\n` : ''}\n${preview}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (!target || target === 'list') {
      if (checkpoints.length === 0) {
        return {
          output: `ℹ️ No checkpoint snapshots found in the current workspace.\n(Checkpoints are automatically created when modifying files or applying code patches.)`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }

      const listStr = checkpoints.slice(0, 10).map((c, i) => {
        const timeStr = new Date(c.timestamp).toLocaleTimeString();
        return `[${i + 1}] Turn #${c.turnIndex} (${timeStr}) - ${c.description} [${c.commitHash.substring(0, 7)}]`;
      }).join('\n');

      return {
        output: `=== ⏪ Shadow Git Checkpoint Snapshots ===\n${listStr}\n\n` +
          `👉 Rollback to a specific point: /rewind <turn_number|id> (e.g., /rewind 1 or /rollback)`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    const res = await checkpointManager.rollback(cwd, target);
    if (!res.success || !res.checkpoint) {
      return {
        output: `❌ Rollback failed: ${res.error || 'Specified checkpoint not found.'}`,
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
      output: `✅ [Rewind Complete] Filesystem and session restored to Turn #${cp.turnIndex}.\n• Commit: ${cp.commitHash.substring(0, 7)}\n• Description: ${cp.description}\n• Timestamp: ${cp.timestamp}`,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export const sessionHandler: SlashCommandHandler = {
  name: 'session',
  description: 'Manage and switch sessions (/session [list|<sessionId>|delete <id>])',
  category: 'session',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const action = args[0];

    if (!action || action === 'list') {
      const sessions = stateManager.viewSessions();
      if (sessions.length > 0) {
        return {
          output: `=== 📁 Available Sessions (${sessions.length}) ===\n` +
            sessions.map((s: string) => `• ${s}`).join('\n') +
            `\n\n👉 Switch session: /session <id>\n👉 Delete session: /session delete <id>`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      return { output: 'No sessions found.', stats: { apiCalls: 0, tokens: 0 } };
    }

    if (action === 'delete') {
      const id = args[1];
      if (!id) {
        return { output: 'Usage: /session delete <id>', stats: { apiCalls: 0, tokens: 0 } };
      }
      if (stateManager.deleteSession(id)) {
        return { output: `✨ Session deleted: ${id}`, stats: { apiCalls: 0, tokens: 0 } };
      } else {
        return { output: `❌ Session not found: ${id}`, stats: { apiCalls: 0, tokens: 0 } };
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
        output: `🔄 Switched to session '${id}'.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    } catch (err: any) {
      return {
        output: `❌ Failed to switch session: ${err.message}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }
  },
};
