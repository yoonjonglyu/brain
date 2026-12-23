// src/modules/dolls/heartbeat-engine.ts
// Autonomous Life Loop: Perceive -> Score Drives -> Safe Isolated Act -> Reflect Journal -> Quiet-Hours-Safe Ping

import logger from '../../infra/log/index.js';
import { globalEventBus } from '../../kernel/event-bus.js';
import type { DollActivityPayload } from '../../kernel/events.js';
import stateManager from '../../infra/state/index.js';
import orchestrator from '../../core/skills/orchestrator.js';
import { resolveCronTimezone } from '../../infra/cron-utils.js';
import pathGuard from '../../guards/path-guard.js';
import { normalizeDollAllowedTools, type DollStore } from './doll-store.js';
import type { DollStateMachine } from './state-machine.js';
import type { DriveRegistry } from './drives/drive-registry.js';
import type { DollChannelBridge, ProactiveDispatcherFn } from './channel-bridge.js';
import type { DriveContext, HeartbeatResult, HeartbeatRunnerLike } from './types.js';

export interface HeartbeatTickOptions {
  force?: boolean;
  dryRun?: boolean;
  now?: Date;
  runner?: HeartbeatRunnerLike;
  dispatcher?: ProactiveDispatcherFn;
}

function getZonedHour(date: Date, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      hour: 'numeric',
    }).formatToParts(date);
    const hourPart = parts.find((p) => p.type === 'hour');
    const parsed = parseInt(hourPart?.value || '0', 10);
    return parsed === 24 ? 0 : parsed;
  } catch {
    return date.getHours();
  }
}

export function isInQuietHours(
  now: Date,
  quietHours: { start: number; end: number },
  timeZone?: string | null
): boolean {
  const start = Number(quietHours?.start ?? 23);
  const end = Number(quietHours?.end ?? 8);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) {
    return false;
  }
  const tz = resolveCronTimezone(timeZone);
  const hour = getZonedHour(now, tz);
  if (start > end) {
    return hour >= start || hour < end;
  }
  return hour >= start && hour < end;
}

function parseAutonomousResponse(raw: unknown): {
  summary: string;
  shareWithUser: boolean;
  shareMessage: string;
  artifacts: string[];
} {
  const text = typeof raw === 'string' ? raw.trim() : String(raw || '').trim();
  if (!text) {
    return { summary: 'Quiet autonomous reflection completed.', shareWithUser: false, shareMessage: '', artifacts: [] };
  }

  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed && typeof parsed === 'object') {
        return {
          summary: String(parsed.summary || text.slice(0, 220)).trim(),
          shareWithUser: Boolean(parsed.shareWithUser),
          shareMessage: parsed.shareMessage ? String(parsed.shareMessage).trim() : '',
          artifacts: Array.isArray(parsed.artifacts) ? parsed.artifacts.map(String) : [],
        };
      }
    } catch {}
  }

  return {
    summary: text.slice(0, 260),
    shareWithUser: false,
    shareMessage: '',
    artifacts: [],
  };
}

export class DollHeartbeatEngine {
  private _isRunning = false;

  constructor(
    private store: DollStore,
    private stateMachine: DollStateMachine,
    private driveRegistry: DriveRegistry,
    private channelBridge: DollChannelBridge
  ) {}

  public async tickIfDueAsync(opts: HeartbeatTickOptions = {}): Promise<HeartbeatResult> {
    if (this._isRunning && !opts.dryRun) {
      return { executed: false, skippedReason: 'heartbeat_already_running' };
    }

    const genome = this.store.getMountedDoll();
    if (!genome || !genome.enabled) {
      return { executed: false, skippedReason: 'no_mounted_doll' };
    }

    const now = opts.now instanceof Date ? opts.now : new Date();
    const policy = genome.autonomy;
    const currentState = this.stateMachine.applyCircadianDecay(
      this.store.getState(genome.id, now, policy.timezone),
      now,
      policy.timezone
    );
    this.store.saveState(currentState);

    if (!opts.force && currentState.lastHeartbeatAt) {
      const intervalMs = Math.max(1, Number(policy.heartbeatIntervalMinutes || 30)) * 60 * 1000;
      const elapsedMs = now.getTime() - new Date(currentState.lastHeartbeatAt).getTime();
      if (elapsedMs < intervalMs) {
        return { executed: false, dollId: genome.id, skippedReason: 'interval_not_due' };
      }
    }

    if (currentState.dailyRunsUsed >= policy.maxDailyAutonomousRuns) {
      return { executed: false, dollId: genome.id, skippedReason: 'daily_run_cap_reached' };
    }
    if (currentState.dailyTokensUsed >= policy.dailyTokenBudget) {
      return { executed: false, dollId: genome.id, skippedReason: 'daily_token_budget_exhausted' };
    }
    if (currentState.energy < 0.15) {
      return { executed: false, dollId: genome.id, skippedReason: 'low_energy_resting' };
    }

    const workspaceDir = this.store.resolveWorkspaceDir(genome.id);
    const beliefs = this.store.listBeliefs(genome.id, 'active');
    const recentJournal = this.store.listJournal(genome.id, 6);
    const idleHours = currentState.lastInteractionAt
      ? Math.max(0, (now.getTime() - new Date(currentState.lastInteractionAt).getTime()) / (1000 * 60 * 60))
      : 6;

    const driveCtx: DriveContext = {
      genome,
      state: currentState,
      beliefs,
      recentJournal,
      now,
      workspaceDir,
      idleHours,
    };

    const selection = this.driveRegistry.evaluateBest(driveCtx, genome.drives);
    if (!selection) {
      return { executed: false, dollId: genome.id, skippedReason: 'no_eligible_drive' };
    }

    const prompt = selection.plugin.buildPrompt(selection.candidate, driveCtx);
    if (opts.dryRun) {
      return {
        executed: false,
        dryRun: true,
        dollId: genome.id,
        selectedDrive: selection.plugin.id,
        urgency: selection.candidate.urgency,
        score: selection.score,
        focus: selection.candidate.focus,
        prompt,
        workspaceDir,
      };
    }

    this._isRunning = true;
    try {
      const session = stateManager.loadSession(`doll-heartbeat-${genome.id}`);
      if (session.profile?.profileId !== 'chat' || !session.context?.runtime) {
        orchestrator.bindProfile(session, 'chat');
      }
      const allowedTools = normalizeDollAllowedTools(
        selection.plugin.allowedTools && selection.plugin.allowedTools.length > 0
          ? selection.plugin.allowedTools
          : policy.allowedTools
      );
      const allowedSkillPrefixes = Array.from(
        new Set(
          allowedTools
            .map((entry) => {
              const dot = entry.indexOf('.');
              return dot > 0 ? entry.slice(0, dot).trim() : entry.trim();
            })
            .filter(Boolean)
        )
      );
      const baseProfileSkills = Array.isArray(session.context?.skills)
        ? session.context.skills
        : Array.isArray(session.profile?.skills)
          ? session.profile.skills
          : [];
      const effectiveDollSkills = Array.from(new Set([...baseProfileSkills, ...allowedSkillPrefixes]));

      session.history = [];
      if (session.profile) {
        session.profile = {
          ...session.profile,
          tools: [...effectiveDollSkills],
          skills: [...effectiveDollSkills],
        };
      }
      session.context = {
        ...(session.context || {}),
        role: 'chat',
        currentRole: 'chat',
        unattended: true,
        unattendedDoll: true,
        workspaceRoot: workspaceDir,
        timezone: resolveCronTimezone(policy.timezone),
        skills: effectiveDollSkills,
        tools: effectiveDollSkills,
        dollAllowedTools: allowedTools,
        runtime: {
          ...(session.context?.runtime || {}),
          maxIterations: 4,
        },
      };
      if (session.context.layer) {
        session.context.layer = { user_answer: null, chat_summary: null, working_memory: undefined, active_plan: undefined };
      }

      const activeRunner: HeartbeatRunnerLike =
        opts.runner || ((await import('../../core/engine/runner.js')).default as HeartbeatRunnerLike);

      const res = await pathGuard.runWithWorkspaceRoot(workspaceDir, () =>
        activeRunner.run(session, prompt, [])
      );

      const parsed = parseAutonomousResponse(res?.output);
      const tokensUsed = Math.max(0, Number(res?.stats?.tokens || 0));
      const quiet = isInQuietHours(now, policy.quietHours, policy.timezone);
      const canPing =
        !quiet &&
        parsed.shareWithUser &&
        Boolean(parsed.shareMessage) &&
        currentState.unansweredPingCount < policy.maxUnansweredPings;

      let dispatched = false;
      let shareDecisionReason = 'dispatched';
      if (quiet) {
        shareDecisionReason = 'quiet_hours';
      } else if (!parsed.shareWithUser) {
        shareDecisionReason = 'model_share_false';
      } else if (!parsed.shareMessage) {
        shareDecisionReason = 'empty_share_message';
      } else if (currentState.unansweredPingCount >= policy.maxUnansweredPings) {
        shareDecisionReason = 'unanswered_ping_cap';
      } else if (canPing) {
        dispatched = await this.channelBridge.dispatchProactiveMessage(genome, parsed.shareMessage, {
          dispatcher: opts.dispatcher,
        });
        if (!dispatched) {
          shareDecisionReason = 'dispatch_failed';
        }
      }

      const journalEntry = this.store.addJournalEntry({
        dollId: genome.id,
        driveId: selection.plugin.id,
        kind: selection.candidate.journalKind,
        summary: parsed.summary,
        artifacts: parsed.artifacts,
        sharedWithUser: dispatched,
        createdAt: now.toISOString(),
      });

      genome.drives[selection.plugin.id] = {
        ...genome.drives[selection.plugin.id],
        lastTriggeredAt: now.toISOString(),
      };
      this.store.saveDoll(genome);

      const updatedState = this.stateMachine.applyAutonomousRun(
        currentState,
        selection.plugin.id,
        tokensUsed,
        dispatched,
        selection.candidate.focus,
        now,
        policy.timezone
      );
      this.store.saveState(updatedState);

      globalEventBus.emit<DollActivityPayload>('doll:activity', {
        dollId: genome.id,
        event: 'heartbeat_completed',
        activity: updatedState.activity,
        mood: updatedState.mood,
        driveId: selection.plugin.id,
        version: genome.version,
        summary: parsed.summary,
        timestamp: now.toISOString(),
      });

      logger.info(
        `[Dolls] Heartbeat completed for [${genome.id}] drive=${selection.plugin.id}, tokens=${tokensUsed}, shared=${dispatched}, reason=${shareDecisionReason}`
      );

      return {
        executed: true,
        dollId: genome.id,
        selectedDrive: selection.plugin.id,
        urgency: selection.candidate.urgency,
        score: selection.score,
        focus: selection.candidate.focus,
        workspaceDir,
        tokensUsed,
        journalEntry,
        sharedWithUser: dispatched,
        output: typeof res?.output === 'string' ? res.output : '',
      };
    } finally {
      this._isRunning = false;
    }
  }
}
