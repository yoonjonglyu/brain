// src/modules/dolls/heartbeat-engine.ts
// Autonomous Life Loop: Perceive -> Score Drives -> Safe Isolated Act -> Reflect Journal -> Quiet-Hours-Safe Ping

import fs from 'node:fs';
import path from 'node:path';
import logger from '../../infra/log/index.js';
import { globalEventBus } from '../../kernel/event-bus.js';
import type { DollActivityPayload } from '../../kernel/events.js';
import stateManager from '../../infra/state/index.js';
import orchestrator from '../../core/skills/orchestrator.js';
import { resolveCronTimezone } from '../../infra/cron-utils.js';
import { getScopedLocale, resolveLocale, type SupportedLocale } from '../../infra/i18n/index.js';
import { configuredLocale } from '../../infra/i18n/session-locale.js';
import pathGuard from '../../guards/path-guard.js';
import { normalizeDollAllowedTools, type DollStore } from './doll-store.js';
import type { DollStateMachine } from './state-machine.js';
import type { DriveRegistry } from './drives/drive-registry.js';
import type { DollChannelBridge, ProactiveDispatcherFn } from './channel-bridge.js';
import { newIntention, intentionPrompt, finishIntention, type IntentionOutcome } from './intention-engine.js';
import {
  buildConversationalHeartbeatAddon,
  getCompanionConfig,
  shouldDeferProactiveByCadence,
} from './companion-mode.js';
import type { DecisionModelAdapter } from '../../models/decision/types.js';
import { getRunnerFacade } from '../../kernel/contracts/runner.js';
import type { DriveContext, HeartbeatResult, HeartbeatRunnerLike } from './types.js';

export interface HeartbeatTickOptions {
  force?: boolean;
  dryRun?: boolean;
  now?: Date;
  runner?: HeartbeatRunnerLike;
  dispatcher?: ProactiveDispatcherFn;
  fetchFn?: typeof fetch;
  leaseTtlMs?: number;
  operationKey?: string;
  decisionEngine?: DecisionModelAdapter;
  locale?: SupportedLocale;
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
  timeZone?: string | null,
  enabled: boolean = true
): boolean {
  if (enabled === false) {
    return false;
  }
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

/** Intersect policy and drive scopes; a wildcard never expands the other side. */
export function intersectDollAllowedTools(policy: unknown, drive: unknown): string[] {
  const a = normalizeDollAllowedTools(policy), b = normalizeDollAllowedTools(drive);
  const matches = (scope: string, key: string) => scope === key ||
    (!scope.includes('.') && key.startsWith(scope + '.')) ||
    (scope.endsWith('.*') && key.startsWith(scope.slice(0, -1)));
  const result = new Set<string>();
  for (const p of a) for (const d of b) {
    if (matches(p, d)) result.add(d);
    else if (matches(d, p)) result.add(p);
  }
  return [...result];
}

function verifiedArtifacts(workspaceDir: string, artifacts: string[]): string[] {
  try {
    const root = fs.realpathSync(workspaceDir);
    const accepted = new Set<string>();
    for (const entry of artifacts) {
      try {
        const target = fs.realpathSync(path.resolve(root, entry));
        const relative = path.relative(root, target);
        if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) continue;
        if (fs.statSync(target).isFile()) accepted.add(relative);
      } catch {}
    }
    return [...accepted];
  } catch { return []; }
}

function parseAutonomousResponse(raw: unknown): {
  valid: boolean;
  summary: string;
  shareWithUser: boolean;
  shareMessage: string;
  artifacts: string[];
  outcome: IntentionOutcome;
  nextAction: string;
  invalidReason?: string;
} {
  const invalid = (reason: string) => ({
    valid: false,
    summary: 'Autonomous output did not match required JSON schema; previous checkpoint preserved.',
    shareWithUser: false,
    shareMessage: '',
    artifacts: [],
    outcome: 'blocked' as IntentionOutcome,
    nextAction: '',
    invalidReason: reason,
  });

  const text = typeof raw === 'string' ? raw.trim() : String(raw || '').trim();
  if (!text) return invalid('empty_output');

  const candidates: string[] = [text];
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(text.slice(firstBrace, lastBrace + 1));
  }

  let parsed: any = null;
  for (const candidate of candidates) {
    try {
      const obj = JSON.parse(candidate);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj;
        break;
      }
    } catch {}
  }

  if (!parsed) return invalid('invalid_json');
  if (typeof parsed.summary !== 'string' || !parsed.summary.trim()) {
    return invalid('missing_summary');
  }
  const validOutcomes = new Set<IntentionOutcome>(['continue', 'complete', 'blocked', 'no_change']);
  if (parsed.outcome !== undefined && !validOutcomes.has(parsed.outcome)) {
    return invalid('invalid_outcome');
  }

  return {
    valid: true,
    summary: parsed.summary.trim().slice(0, 1200),
    shareWithUser: parsed.shareWithUser === true,
    shareMessage: typeof parsed.shareMessage === 'string' ? parsed.shareMessage.trim().slice(0, 2000) : '',
    artifacts: Array.isArray(parsed.artifacts) ? parsed.artifacts.filter((a: unknown): a is string => typeof a === 'string').slice(0, 20) : [],
    outcome: (parsed.outcome ?? 'complete') as IntentionOutcome,
    nextAction: typeof parsed.nextAction === 'string' ? parsed.nextAction.trim().slice(0, 500) : '',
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

    const mountState = this.store.getMountState();
    if (mountState.ambiguous) {
      return { executed: false, skippedReason: 'mount_ambiguous' };
    }
    const genome = this.store.getMountedDoll();
    if (!genome || !genome.enabled) {
      return { executed: false, skippedReason: 'no_mounted_doll' };
    }

    const now = opts.now instanceof Date ? opts.now : new Date();
    const policy = genome.autonomy;
    const currentState = this.stateMachine.applyCircadianDecay(
      this.store.getState(genome.id, now, policy.timezone, Boolean(opts.dryRun)),
      now,
      policy.timezone
    );
    if (!opts.dryRun) this.store.saveState(currentState);
    const signal = this.store.getSignal(genome.id);

    if (!opts.force && currentState.lastHeartbeatAt) {
      const intervalMs = Math.max(1, Number(policy.heartbeatIntervalMinutes || 30)) * 60 * 1000;
      const elapsedMs = now.getTime() - new Date(currentState.lastHeartbeatAt).getTime();
      const eventDue = signal && signal.occurredAt > currentState.lastHeartbeatAt && elapsedMs >= 5 * 60_000;
      if (elapsedMs < intervalMs && !eventDue) {
        return { executed: false, dollId: genome.id, skippedReason: 'interval_not_due' };
      }
    }

    if (
      !opts.force &&
      !opts.dryRun &&
      isInQuietHours(now, policy.quietHours, policy.timezone, policy.quietHoursEnabled === true)
    ) {
      return { executed: false, dollId: genome.id, skippedReason: 'quiet_hours_paused' };
    }

    if (policy.maxDailyAutonomousRuns > 0 && currentState.dailyRunsUsed >= policy.maxDailyAutonomousRuns) {
      return { executed: false, dollId: genome.id, skippedReason: 'daily_run_cap_reached' };
    }
    const hasTokenCap = Number.isFinite(policy.dailyTokenBudget) && policy.dailyTokenBudget > 0;
    const minTokenReserve = !opts.runner && policy.dailyTokenBudget >= 4000 ? 1800 : 64;
    if (
      !Number.isFinite(policy.dailyTokenBudget) ||
      policy.dailyTokenBudget < 0 ||
      (hasTokenCap && policy.dailyTokenBudget - currentState.dailyTokensUsed < minTokenReserve)
    ) {
      return { executed: false, dollId: genome.id, skippedReason: 'daily_token_budget_exhausted' };
    }
    if (currentState.energy < 0.15) {
      return { executed: false, dollId: genome.id, skippedReason: 'low_energy_resting' };
    }

    const workspaceDir = this.store.resolveWorkspaceDir(genome.id, !opts.dryRun);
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

    const configs = { ...genome.drives };
    for (const id of Object.keys(configs) as Array<keyof typeof configs>) {
      const active = this.store.getOpenIntention(genome.id, id);
      if (active && active.nextEligibleAt > now.toISOString()) configs[id] = { ...configs[id], enabled: false };
    }
    let selection = this.driveRegistry.evaluateBest(driveCtx, configs);
    const recentIntentions = this.store.listIntentions(genome.id, 30);
    const suppressRepeat = (id: keyof typeof configs, focus: string) => {
      if (this.store.getOpenIntention(genome.id, id)) return false;
      const prior = recentIntentions.find(i => i.driveId === id && i.focus === focus);
      if (!prior) return false;
      if (prior.status === 'cancelled') return prior.nextEligibleAt > now.toISOString();
      if (prior.status !== 'completed') return false;
      const changed = (signal?.occurredAt || '') > prior.updatedAt || (currentState.lastInteractionAt || '') > prior.updatedAt;
      return !changed && now.getTime() - Date.parse(prior.updatedAt) < 24 * 60 * 60_000;
    };
    while (selection && !opts.force && suppressRepeat(selection.plugin.id, selection.candidate.focus)) {
      configs[selection.plugin.id] = { ...configs[selection.plugin.id], enabled: false };
      selection = this.driveRegistry.evaluateBest(driveCtx, configs);
    }
    if (!selection) {
      return { executed: false, dollId: genome.id, skippedReason: 'no_eligible_drive' };
    }

    const intention = this.store.getOpenIntention(genome.id, selection.plugin.id) ??
      newIntention(genome.id, selection.candidate, now);
    const candidate = { ...selection.candidate, focus: intention.focus };
    const companionCfg = getCompanionConfig();
    const companionAddon = buildConversationalHeartbeatAddon(genome, currentState, companionCfg, now);
    const effectiveLocale: SupportedLocale = resolveLocale({
      explicit: opts.locale ?? getScopedLocale(),
      configured: configuredLocale(),
    });
    const localeDirective =
      effectiveLocale === 'ko'
        ? '\n[Language Requirement] Write "summary", "shareMessage", and "nextAction" in natural Korean (한국어). Keep JSON keys and enum values ("continue"|"complete"|"blocked"|"no_change") in English.'
        : '\n[Language Requirement] Write "summary", "shareMessage", and "nextAction" in natural English. Keep JSON keys and enum values ("continue"|"complete"|"blocked"|"no_change") in English.';
    const prompt = selection.plugin.buildPrompt(candidate, driveCtx) + intentionPrompt(intention) +
      (signal ? '\nRecent verified harness event: ' + signal.kind + '. Consider whether it changes this goal.' : '') +
      companionAddon +
      localeDirective;
    if (opts.dryRun) {
      return {
        executed: false,
        dryRun: true,
        dollId: genome.id,
        selectedDrive: selection.plugin.id,
        urgency: selection.candidate.urgency,
        score: selection.score,
        focus: intention.focus,
        intention,
        prompt,
        workspaceDir,
      };
    }

    const lease = this.store.claimHeartbeatFenced(genome.id, now.getTime(), {
      ttlMs: opts.leaseTtlMs,
      mountEpoch: mountState.mountEpoch,
    });
    if (!lease) return { executed: false, dollId: genome.id, skippedReason: 'heartbeat_already_running' };
    let renewTimer: ReturnType<typeof setInterval> | null = null;
    if (!opts.now) {
      const renewMs = Math.max(5_000, Math.floor((opts.leaseTtlMs ?? 30 * 60_000) / 3));
      renewTimer = setInterval(() => {
        try {
          this.store.renewHeartbeatLease(genome.id, lease.leaseId, lease.generation, Date.now(), opts.leaseTtlMs);
        } catch {}
      }, renewMs);
      renewTimer.unref?.();
    }
    this._isRunning = true;
    try {
      const freshMount = this.store.getMountState();
      const fresh = this.store.getMountedDoll();
      const freshState = this.store.getState(genome.id, now, policy.timezone, true);
      if (freshMount.mountEpoch !== mountState.mountEpoch || !fresh || fresh.id !== genome.id || fresh.updatedAt !== genome.updatedAt ||
          freshState.lastHeartbeatAt !== currentState.lastHeartbeatAt ||
          freshState.dailyRunsUsed !== currentState.dailyRunsUsed || freshState.dailyTokensUsed !== currentState.dailyTokensUsed) {
        return { executed: false, dollId: genome.id, skippedReason: 'heartbeat_state_changed', leaseGeneration: lease.generation, mountEpoch: mountState.mountEpoch };
      }
      this.store.saveIntention(intention);
      if (signal) this.store.consumeSignal(genome.id, signal.occurredAt);
      const session = stateManager.loadSession(`doll-heartbeat-${genome.id}`);
      if (session.profile?.profileId !== 'chat' || !session.context?.runtime) {
        orchestrator.bindProfile(session, 'chat');
      }
      const allowedTools = intersectDollAllowedTools(policy.allowedTools, selection.plugin.allowedTools);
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
      const effectiveDollSkills = allowedSkillPrefixes;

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
        template: '',
        _pendingVisionImages: [],
        unattended: true,
        unattendedDoll: true,
        dollId: genome.id,
        workspaceRoot: workspaceDir,
        timezone: resolveCronTimezone(policy.timezone),
        locale: effectiveLocale,
        responseLocale: effectiveLocale,
        skills: effectiveDollSkills,
        tools: effectiveDollSkills,
        dollAllowedTools: allowedTools,
        dollRunTokenBudget: hasTokenCap ? Math.max(0, policy.dailyTokenBudget - currentState.dailyTokensUsed) : undefined,
        runtime: {
          ...(session.context?.runtime || {}),
          maxIterations: 4,
        },
      };
      if (session.context.layer) {
        session.context.layer = { user_answer: null, chat_summary: null, working_memory: undefined, active_plan: undefined };
      }

      const activeRunner: HeartbeatRunnerLike | null =
        opts.runner || (getRunnerFacade() as HeartbeatRunnerLike | null);
      if (!activeRunner) {
        throw new Error('RunnerFacade is not registered for doll heartbeat.');
      }

      let res: Awaited<ReturnType<HeartbeatRunnerLike['run']>>;
      try {
        res = await pathGuard.runWithWorkspaceRoot(workspaceDir, () => activeRunner.run(session, prompt, []));
      } catch (error) {
        logger.warn('[Dolls] Autonomous run failed: ' + String(error));
        res = { error, stats: { tokens: 0 } };
      }
      const runnerFailed = Boolean(res?.error || res?.interrupted || res?.isAborted || res?.isSafetyRefusal || res?.isLoopBreaker);
      const failureText = String(res?.output || res?.error?.message || '');
      const failureSummary = /503|UNAVAILABLE|high demand|overload/i.test(failureText)
        ? 'Provider temporarily unavailable; previous checkpoint preserved.'
        : /429|RESOURCE_EXHAUSTED|rate.limit|quota/i.test(failureText)
          ? 'Provider rate limited; previous checkpoint preserved.'
          : /token budget/i.test(failureText)
            ? 'Token budget prevented inference; previous checkpoint preserved.'
            : 'Autonomous run did not complete; previous checkpoint preserved.';
      const tokensUsed = Number.isFinite(res?.stats?.tokens) ? Math.max(0, Number(res.stats!.tokens)) : 0;
      const parsed = runnerFailed
        ? { valid: false, summary: failureSummary, shareWithUser: false, shareMessage: '', artifacts: [], outcome: 'blocked' as const, nextAction: intention.nextAction }
        : parseAutonomousResponse(res?.output);
      const failed = runnerFailed || !parsed.valid;
      const finishedAt = opts.now ? now : new Date();
      const checkNowMs = (opts.now ? now : new Date()).getTime();
      const isLeaseStillValid = () =>
        this.store.getMountState().mountEpoch === mountState.mountEpoch &&
        this.store.getMountedDoll()?.id === genome.id &&
        this.store.isHeartbeatLeaseCurrent(genome.id, lease.leaseId, lease.generation, mountState.mountEpoch, checkNowMs);

      if (!isLeaseStillValid()) {
        return {
          executed: false,
          dollId: genome.id,
          skippedReason: 'stale_heartbeat_lease',
          leaseGeneration: lease.generation,
          mountEpoch: mountState.mountEpoch,
        };
      }

      const latest = this.store.getDoll(genome.id);
      if (!latest) return { executed: true, failed, dollId: genome.id, tokensUsed, sharedWithUser: false };
      const livePolicy = latest.autonomy;
      const liveState = this.store.getState(genome.id, finishedAt, livePolicy.timezone);
      const quiet = isInQuietHours(
        finishedAt,
        livePolicy.quietHours,
        livePolicy.timezone,
        livePolicy.quietHoursEnabled === true
      );
      const stillMounted = this.store.getMountedDoll()?.id === genome.id;
      const cadenceCheck = shouldDeferProactiveByCadence(liveState, livePolicy, companionCfg, finishedAt);
      const canPing =
        stillMounted && latest.enabled && Boolean(this.store.getOpenIntention(genome.id, selection.plugin.id)?.id === intention.id) && !failed && !quiet &&
        !cadenceCheck.defer &&
        parsed.shareWithUser &&
        Boolean(parsed.shareMessage) &&
        liveState.unansweredPingCount < livePolicy.maxUnansweredPings;

      let dispatched = false;
      let outboxStatus: import('./types.js').ProactiveOutboxStatus | undefined;
      let shareDecisionReason = 'dispatched';
      if (!stillMounted || !latest.enabled || failed) {
        shareDecisionReason = failed ? 'run_failed' : 'doll_disabled';
      } else if (quiet) {
        shareDecisionReason = 'quiet_hours';
      } else if (!parsed.shareWithUser) {
        shareDecisionReason = 'model_share_false';
      } else if (!parsed.shareMessage) {
        shareDecisionReason = 'empty_share_message';
      } else if (liveState.unansweredPingCount >= livePolicy.maxUnansweredPings) {
        shareDecisionReason = 'unanswered_ping_cap';
      } else if (cadenceCheck.defer) {
        shareDecisionReason = cadenceCheck.reason || 'cadence_deferred';
      } else if (canPing) {
        let suppressedByGate = false;
        if (opts.decisionEngine) {
          try {
            const verdict = await opts.decisionEngine.noul(
              {
                task: 'should_ping_user',
                state: {
                  driveId: selection.plugin.id,
                  urgency: selection.candidate.urgency,
                  unansweredPingCount: liveState.unansweredPingCount,
                  quietHours: quiet,
                  summary: parsed.summary,
                },
              },
              'Should this autonomous reflection ping the user now?'
            );
            if (verdict.value === false && verdict.confidence >= 0.85) {
              suppressedByGate = true;
              shareDecisionReason = 'decision_gate_suppressed';
            }
          } catch {}
        }
        if (!suppressedByGate) {
          if (!isLeaseStillValid()) {
            return {
              executed: false,
              dollId: genome.id,
              skippedReason: 'stale_heartbeat_lease',
              leaseGeneration: lease.generation,
              mountEpoch: mountState.mountEpoch,
            };
          }
          const operationKey = opts.operationKey || `hb:${genome.id}:${mountState.mountEpoch}:${lease.generation}:${intention.id}`;
          const priorOutbox = this.store.getOutbox(operationKey);
          const hasUncertain = this.store.hasUnresolvedUncertainOutbox(genome.id, selection.plugin.id);
          if (priorOutbox?.status === 'confirmed' || priorOutbox?.status === 'uncertain' || hasUncertain) {
            outboxStatus = priorOutbox?.status || 'uncertain';
            shareDecisionReason = 'outbox_dedup_or_uncertain';
          } else {
            this.store.createOutbox({
              operationKey,
              dollId: genome.id,
              mountEpoch: mountState.mountEpoch,
              leaseGeneration: lease.generation,
              driveId: selection.plugin.id,
              channelMode: latest.channel.mode === 'dedicated' ? 'dedicated' : 'shared',
              target: this.channelBridge.resolveProactiveTarget(latest),
              message: parsed.shareMessage,
              status: 'pending',
              nowIso: finishedAt.toISOString(),
            });
            const receipt = await this.channelBridge.dispatchProactiveMessageDetailed(latest, parsed.shareMessage, {
              dispatcher: opts.dispatcher,
              fetchFn: opts.fetchFn,
            });
            outboxStatus = receipt.status;
            this.store.updateOutbox(operationKey, {
              status: receipt.status,
              providerMessageId: receipt.providerMessageId,
              errorCode: receipt.errorCode,
              errorDetail: receipt.errorDetail,
              nowIso: finishedAt.toISOString(),
            });
            dispatched = receipt.status === 'confirmed';
            if (!dispatched) {
              shareDecisionReason = receipt.status === 'uncertain' ? 'dispatch_uncertain' : 'dispatch_failed';
            }
          }
        }
      }

      const commitOutcome = this.store.transaction(() => {
        if (!isLeaseStillValid()) {
          return { stale: true as const };
        }
        if (!this.store.getDoll(genome.id)) {
          return { stale: false as const, deleted: true as const };
        }
        const journalEntry = this.store.addJournalEntry({
          dollId: genome.id,
          driveId: selection.plugin.id,
          kind: selection.candidate.journalKind,
          summary: parsed.summary,
          artifacts: verifiedArtifacts(workspaceDir, parsed.artifacts),
          sharedWithUser: dispatched,
          createdAt: now.toISOString(),
        });

        const currentGenome = this.store.touchDriveTriggered(genome.id, selection.plugin.id, finishedAt.toISOString());
        if (!currentGenome) {
          return { stale: false as const, deleted: true as const };
        }
        const finalIntention = finishIntention(this.store, intention, parsed, finishedAt);

        const updatedState = this.stateMachine.applyAutonomousRun(
          this.store.getState(genome.id, finishedAt, currentGenome.autonomy.timezone),
          selection.plugin.id,
          tokensUsed,
          dispatched,
          intention.focus,
          finishedAt,
          currentGenome.autonomy.timezone
        );
        if (failed) {
          updatedState.activity = 'resting';
          updatedState.mood = 'thoughtful';
        }
        this.store.saveState(updatedState);
        this.store.appendEvent({
          dollId: genome.id,
          mountEpoch: mountState.mountEpoch,
          eventType: failed ? 'heartbeat_failed' : 'heartbeat_completed',
          sourceClass: 'autonomous_doll',
          payload: {
            driveId: selection.plugin.id,
            intentionId: intention.id,
            leaseGeneration: lease.generation,
            tokensUsed,
            sharedWithUser: dispatched,
            ...(outboxStatus ? { outboxStatus } : {}),
            shareDecisionReason,
          },
          createdAt: finishedAt.toISOString(),
        });
        return { stale: false as const, deleted: false as const, journalEntry, finalIntention, updatedState };
      });

      if (commitOutcome.stale) {
        return {
          executed: false,
          dollId: genome.id,
          skippedReason: 'stale_heartbeat_lease',
          leaseGeneration: lease.generation,
          mountEpoch: mountState.mountEpoch,
        };
      }
      if (commitOutcome.deleted) {
        return { executed: true, failed, dollId: genome.id, tokensUsed, sharedWithUser: dispatched, outboxStatus };
      }

      const { journalEntry, finalIntention, updatedState } = commitOutcome;

      globalEventBus.emit<DollActivityPayload>('doll:activity', {
        dollId: genome.id,
        event: failed ? 'heartbeat_failed' : 'heartbeat_completed',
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
        focus: intention.focus,
        intention: finalIntention,
        failed,
        workspaceDir,
        tokensUsed,
        journalEntry,
        sharedWithUser: dispatched,
        outboxStatus,
        leaseGeneration: lease.generation,
        mountEpoch: mountState.mountEpoch,
        output: typeof res?.output === 'string' ? res.output : '',
      };
    } finally {
      if (renewTimer) clearInterval(renewTimer);
      try { this.store.releaseHeartbeat(genome.id, lease.leaseId, lease.generation); }
      finally { this._isRunning = false; }
    }
  }
}
