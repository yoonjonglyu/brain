// src/modules/dolls/index.ts
// Unified Facade & EventBus/PromptBook Adapter for the Dolls Autonomous Identity Subsystem

import { globalEventBus } from '../../kernel/event-bus.js';
import type { TurnCompletedPayload } from '../../kernel/events.js';
import {
  registerIdentityProvider,
  registerDollMountedChecker,
  registerPromptContributor,
} from '../../prompts/contributors.js';
import {
  DEFAULT_ARIA_SEED_BELIEFS,
  DollStore,
  createDefaultDollGenome,
  type CreateDefaultDollOptions,
} from './doll-store.js';
import { DollIdentityCompiler, resolveIdentityTokenBudget } from './identity-compiler.js';
import { DollStateMachine, VALID_SANCTUARY_EVENTS } from './state-machine.js';
import { DriveRegistry } from './drives/drive-registry.js';
import { curiosityDrive } from './drives/curiosity-drive.js';
import { careDrive } from './drives/care-drive.js';
import { craftDrive } from './drives/craft-drive.js';
import { orderDrive } from './drives/order-drive.js';
import { DollChannelBridge } from './channel-bridge.js';
import { DollHeartbeatEngine, isInQuietHours, type HeartbeatTickOptions } from './heartbeat-engine.js';
import { defaultDecisionEngine } from '../../models/decision/index.js';
import { DollEvolutionEngine } from './evolution-engine.js';
import { classifyTurnCompletedEvent, type TurnEventSourceClass } from './event-classifier.js';
import {
  StickerPackManager,
  defaultStickerPackManager,
} from './sticker-pack.js';
import {
  resolveDollExpression,
  type ExpressionContext,
  type ProgressSignal,
} from './expression-mapper.js';
import type {
  BeliefAtom,
  BeliefCategory,
  DollAutonomyPatch,
  DollExpressionResolution,
  DollExpressionState,
  DollIdentityGenome,
  DollIdentityProjectionContext,
  DollInnerState,
  DollIntention,
  DollMountState,
  DollInteractRequest,
  DollInteractResult,
  DollInteractionDensity,
  DollJournalEntry,
  DollIdentitySnapshot,
  DollStickerEntry,
  DollStickerManifest,
  DriveId,
  EvolutionCycleResult,
  HeartbeatResult,
  TraitVector,
} from './types.js';

export * from './types.js';
export * from './doll-store.js';
export * from './identity-compiler.js';
export * from './state-machine.js';
export * from './drives/drive-registry.js';
export * from './channel-bridge.js';
export * from './heartbeat-engine.js';
export * from './evolution-engine.js';
export * from './intention-engine.js';
export * from './sticker-pack.js';
export * from './expression-mapper.js';
export * from './interaction-policy.js';
export * from './event-classifier.js';
export * from './store-integrity.js';
export * from './bot-role-types.js';
export * from './bot-role-store.js';
export * from './bot-role-service.js';
export * from './bot-budget-ledger.js';
export * from './bot-inbound-coordinator.js';
export * from './bot-connection-registry.js';
export * from './bot-proactive-service.js';
export * from './verified-experience.js';
export * from './companion-mode.js';
import {
  buildConversationalRecallCue,
  getCompanionConfig,
  resolveEffectiveIncognito,
} from './companion-mode.js';
import { BotRoleService } from './bot-role-service.js';
import { BotBudgetLedger } from './bot-budget-ledger.js';
import { BotInboundCoordinator } from './bot-inbound-coordinator.js';
import { BotConnectionRegistry } from './bot-connection-registry.js';
import { BotProactiveService } from './bot-proactive-service.js';
import { VerifiedExperienceService } from './verified-experience.js';

export class DollManager {
  public readonly store: DollStore;
  public readonly compiler: DollIdentityCompiler;
  public readonly stateMachine: DollStateMachine;
  public readonly driveRegistry: DriveRegistry;
  public readonly channelBridge: DollChannelBridge;
  public readonly heartbeat: DollHeartbeatEngine;
  public readonly evolution: DollEvolutionEngine;
  public readonly stickers: StickerPackManager;
  public readonly botRoles: BotRoleService;
  public readonly botBudgets: BotBudgetLedger;
  public readonly botInbound: BotInboundCoordinator;
  public readonly botConnections: BotConnectionRegistry;
  public readonly botProactive: BotProactiveService;
  public readonly experience: VerifiedExperienceService;

  constructor(customDbPath?: string) {
    this.store = new DollStore(customDbPath);
    this.compiler = new DollIdentityCompiler();
    this.stateMachine = new DollStateMachine();
    this.driveRegistry = new DriveRegistry();
    this.driveRegistry.register(curiosityDrive);
    this.driveRegistry.register(careDrive);
    this.driveRegistry.register(craftDrive);
    this.driveRegistry.register(orderDrive);
    this.channelBridge = new DollChannelBridge(this.store);
    this.heartbeat = new DollHeartbeatEngine(
      this.store,
      this.stateMachine,
      this.driveRegistry,
      this.channelBridge
    );
    this.evolution = new DollEvolutionEngine(this.store);
    this.stickers = customDbPath ? new StickerPackManager() : defaultStickerPackManager;
    this.botRoles = new BotRoleService(this.store);
    this.botBudgets = new BotBudgetLedger(this.store);
    this.botInbound = new BotInboundCoordinator(this.store, this.botRoles, this.botBudgets);
    this.botConnections = new BotConnectionRegistry(this.botRoles, this.botInbound);
    this.botProactive = new BotProactiveService(
      this.store,
      this.botRoles,
      this.botBudgets,
      this.botConnections
    );
    this.experience = new VerifiedExperienceService(this.store);
  }

  public initDefaultDoll(opts: CreateDefaultDollOptions = {}): DollIdentityGenome {
    const existing = this.store.getDoll(opts.id);
    if (existing) {
      return this.store.mountDoll(existing.id)?.genome || existing;
    }
    const genome = createDefaultDollGenome(opts);
    const saved = this.store.saveDoll(genome);
    if (opts.enabled !== false) {
      this.store.mountDoll(saved.id);
    }
    if (this.store.listBeliefs(saved.id).length === 0) {
      for (const seed of DEFAULT_ARIA_SEED_BELIEFS) {
        this.store.upsertBelief({
          dollId: saved.id,
          category: seed.category,
          statement: seed.statement,
          confidence: seed.confidence,
          evidenceCount: 3,
          origin: 'seed',
          status: 'active',
        });
      }
    }
    return this.store.getDoll(saved.id) || saved;
  }

  public getMountedDoll(): DollIdentityGenome | null {
    return this.store.getMountedDoll();
  }

  public getStatusSnapshot(dollId?: string): {
    mounted: boolean;
    mountState: DollMountState;
    genome: DollIdentityGenome | null;
    state: DollInnerState | null;
    beliefs: BeliefAtom[];
    recentJournal: DollJournalEntry[];
    snapshots: DollIdentitySnapshot[];
    intentions: DollIntention[];
  } {
    const mountState = this.store.getMountState();
    const genome = dollId ? this.store.getDoll(dollId) : (this.store.getMountedDoll() || this.store.getDoll());
    if (!genome) {
      return { mounted: false, mountState, genome: null, state: null, beliefs: [], recentJournal: [], snapshots: [], intentions: [] };
    }
    const state = this.stateMachine.applyCircadianDecay(this.store.getState(genome.id, new Date(), genome.autonomy.timezone, true));
    return {
      mounted: Boolean(!mountState.ambiguous && mountState.mountedDollId === genome.id && genome.enabled),
      mountState,
      genome,
      state,
      beliefs: this.store.listBeliefs(genome.id),
      recentJournal: this.store.listJournal(genome.id, 10),
      snapshots: this.store.listSnapshots(genome.id, 10),
      intentions: this.store.listIntentions(genome.id),
    };
  }

  public compileActiveIdentityXml(ctx: DollIdentityProjectionContext = {}): string {
    const genome = this.store.getMountedDoll();
    if (!genome || !genome.enabled) return '';
    const state = this.stateMachine.applyCircadianDecay(this.store.getState(genome.id, new Date(), genome.autonomy.timezone, true));
    const beliefs = this.store.listBeliefs(genome.id, 'active');
    const recentJournal = this.store.listJournal(genome.id, 4);
    return this.compiler.compileXml(genome, state, beliefs, recentJournal, ctx);
  }

  public exportMarkdown(dollId?: string): string {
    const snap = this.getStatusSnapshot(dollId);
    if (!snap.genome) return 'No Doll initialized. Run `/doll init` first.';
    return this.compiler.exportAsMarkdown(snap.genome, snap.state, snap.beliefs, snap.recentJournal);
  }

  public updateDriveConfig(
    dollId: string,
    driveId: DriveId,
    patch: { enabled?: boolean; weight?: number; cooldownMinutes?: number }
  ): DollIdentityGenome {
    const genome = this.store.getDoll(dollId);
    if (!genome) throw new Error(`Doll '${dollId}' not found.`);
    const current = genome.drives[driveId];
    if (!current) throw new Error(`Unknown drive '${driveId}'.`);
    genome.drives[driveId] = {
      ...current,
      ...(typeof patch.enabled === 'boolean' ? { enabled: patch.enabled } : {}),
      ...(typeof patch.weight === 'number' && Number.isFinite(patch.weight)
        ? { weight: Math.max(0, Math.min(1, Number(patch.weight.toFixed(2)))) }
        : {}),
      ...(typeof patch.cooldownMinutes === 'number' && Number.isFinite(patch.cooldownMinutes)
        ? { cooldownMinutes: Math.max(0, Math.floor(patch.cooldownMinutes)) }
        : {}),
    };
    return this.store.saveDoll(genome);
  }

  public updateAutonomyPolicy(patch: DollAutonomyPatch, dollId?: string): DollIdentityGenome {
    const target = dollId
      ? this.store.getDoll(dollId)
      : (this.store.getMountedDoll() || this.store.getDoll());
    if (!target) throw new Error('No Doll initialized.');
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new Error('Autonomy policy patch must be a plain object.');
    }

    const next = { ...target.autonomy };
    const assertIntRange = (name: string, val: unknown, min: number, max: number): number => {
      if (typeof val !== 'number' || !Number.isFinite(val) || !Number.isInteger(val) || val < min || val > max) {
        throw new Error(`Autonomy '${name}' must be an integer between ${min} and ${max}.`);
      }
      return val;
    };

    if (patch.heartbeatIntervalMinutes !== undefined) {
      next.heartbeatIntervalMinutes = assertIntRange('heartbeatIntervalMinutes', patch.heartbeatIntervalMinutes, 1, 1440);
    }
    if (patch.quietHoursEnabled !== undefined) {
      if (typeof patch.quietHoursEnabled !== 'boolean') {
        throw new Error("Autonomy 'quietHoursEnabled' must be a boolean.");
      }
      next.quietHoursEnabled = patch.quietHoursEnabled;
    }
    if (patch.quietHours !== undefined) {
      if (!patch.quietHours || typeof patch.quietHours !== 'object' || Array.isArray(patch.quietHours)) {
        throw new Error("Autonomy 'quietHours' must be { start, end }.");
      }
      next.quietHours = {
        start: assertIntRange('quietHours.start', patch.quietHours.start, 0, 23),
        end: assertIntRange('quietHours.end', patch.quietHours.end, 0, 23),
      };
    }
    if (patch.maxDailyAutonomousRuns !== undefined) {
      next.maxDailyAutonomousRuns = assertIntRange('maxDailyAutonomousRuns', patch.maxDailyAutonomousRuns, 0, 1000);
    }
    if (patch.dailyTokenBudget !== undefined) {
      next.dailyTokenBudget = assertIntRange('dailyTokenBudget', patch.dailyTokenBudget, 0, 50_000_000);
    }
    if (patch.maxUnansweredPings !== undefined) {
      next.maxUnansweredPings = assertIntRange('maxUnansweredPings', patch.maxUnansweredPings, 0, 20);
    }
    if (patch.timezone !== undefined) {
      if (patch.timezone === null || String(patch.timezone).trim() === '') {
        next.timezone = null;
      } else {
        const tz = String(patch.timezone).trim();
        if (tz.length > 64) throw new Error("Autonomy 'timezone' must be <= 64 characters.");
        next.timezone = tz;
      }
    }

    target.autonomy = next;
    return this.store.saveDoll(target);
  }

  public async tickHeartbeatIfDueAsync(opts: HeartbeatTickOptions = {}): Promise<HeartbeatResult> {
    const effectiveOpts =
      opts.decisionEngine !== undefined
        ? opts
        : defaultDecisionEngine.hasModelBackend()
          ? { ...opts, decisionEngine: defaultDecisionEngine }
          : opts;
    return this.heartbeat.tickIfDueAsync(effectiveOpts);
  }

  public runEvolutionCycle(
    dollId?: string,
    opts?: { force?: boolean; now?: Date; traitDeltas?: Partial<TraitVector>; reason?: string }
  ): EvolutionCycleResult {
    const target = dollId ? this.store.getDoll(dollId) : (this.store.getMountedDoll() || this.store.getDoll());
    if (!target) throw new Error('No Doll initialized.');
    return this.evolution.runEvolutionCycle(target.id, opts);
  }

  public recordBeliefEvidence(
    category: BeliefCategory,
    statement: string,
    dollId?: string,
    sourceId?: string
  ): BeliefAtom {
    const target = dollId ? this.store.getDoll(dollId) : (this.store.getMountedDoll() || this.store.getDoll());
    if (!target) throw new Error('No Doll initialized.');
    return this.evolution.recordEvidence(target.id, { category, statement, sourceId });
  }

  public recordSanctuaryInteraction(
    req: DollInteractRequest,
    opts: { dollId?: string; now?: Date; cooldownMs?: number } = {}
  ): DollInteractResult {
    const target = opts.dollId ? this.store.getDoll(opts.dollId) : (this.store.getMountedDoll() || this.store.getDoll());
    if (!target) throw new Error('No Doll initialized.');
    if (!VALID_SANCTUARY_EVENTS.has(req.event)) {
      throw new Error(`Invalid sanctuary event '${String(req.event)}'.`);
    }
    const sourceId = String(req.sourceId || '').trim().slice(0, 120);
    if (!sourceId) {
      throw new Error('sourceId is required.');
    }
    const now = opts.now instanceof Date ? opts.now : new Date();
    const cooldownMs =
      typeof opts.cooldownMs === 'number' && Number.isFinite(opts.cooldownMs) && opts.cooldownMs >= 0
        ? opts.cooldownMs
        : 10_000;
    const zeroDeltas = { energy: 0, attachment: 0, curiosity: 0 };

    return this.store.transaction(() => {
      const currentState = this.stateMachine.applyCircadianDecay(
        this.store.getState(target.id, now, target.autonomy.timezone),
        now,
        target.autonomy.timezone
      );
      if (this.store.hasSanctuaryEvent(target.id, sourceId)) {
        return {
          applied: false,
          deduplicated: true,
          skippedReason: 'duplicate_source_id',
          dollId: target.id,
          event: req.event,
          sourceId,
          deltas: zeroDeltas,
          state: currentState,
        };
      }
      if (cooldownMs > 0) {
        const lastAt = this.store.getLastSanctuaryEventAt(target.id, req.event);
        if (lastAt) {
          const elapsed = now.getTime() - Date.parse(lastAt);
          if (Number.isFinite(elapsed) && elapsed < cooldownMs) {
            return {
              applied: false,
              deduplicated: false,
              skippedReason: 'cooldown_active',
              dollId: target.id,
              event: req.event,
              sourceId,
              deltas: zeroDeltas,
              state: currentState,
            };
          }
        }
      }

      const dailyUsed = this.store.getDailySanctuaryDeltas(target.id, currentState.usageDateKey);
      const { nextState, appliedDeltas } = this.stateMachine.applySanctuaryInteraction(
        currentState,
        req.event,
        dailyUsed,
        now,
        target.autonomy.timezone
      );

      this.store.recordSanctuaryEvent({
        dollId: target.id,
        sourceId,
        event: req.event,
        usageDateKey: nextState.usageDateKey,
        energyDelta: appliedDeltas.energy,
        attachmentDelta: appliedDeltas.attachment,
        curiosityDelta: appliedDeltas.curiosity,
        createdAt: now.toISOString(),
      });
      this.store.saveState(nextState);

      let journalEntry: DollJournalEntry | undefined;
      const cleanSummary = typeof req.summary === 'string' ? req.summary.trim().slice(0, 220) : '';
      if ((req.event === 'craft_relic' || req.event === 'rollout_feedback') && cleanSummary) {
        journalEntry = this.store.addJournalEntry({
          dollId: target.id,
          driveId: req.event === 'craft_relic' ? 'craft' : 'order',
          kind: req.event === 'craft_relic' ? 'craft' : 'reflection',
          summary: cleanSummary,
          artifacts: [],
          sharedWithUser: false,
          createdAt: now.toISOString(),
        });
      }

      return {
        applied: true,
        deduplicated: false,
        dollId: target.id,
        event: req.event,
        sourceId,
        deltas: appliedDeltas,
        state: nextState,
        ...(journalEntry ? { journalEntry } : {}),
      };
    });
  }

  public resolveExpression(signal: ProgressSignal, ctx: ExpressionContext = {}): DollExpressionResolution {
    const mounted = this.store.getMountedDoll() || this.store.getDoll();
    return resolveDollExpression(signal, {
      dollName: mounted?.anchor.name,
      inQuietHours: mounted
        ? isInQuietHours(new Date(), mounted.autonomy.quietHours, mounted.autonomy.timezone)
        : false,
      ...ctx,
    });
  }

  public getStickerManifest(dollId?: string): DollStickerManifest {
    const targetId = dollId || this.store.getMountedDoll()?.id || this.store.getDoll()?.id || 'aria';
    return this.stickers.getManifest(targetId);
  }

  public resolveStickerAsset(
    state: DollExpressionState,
    format: 'webp' | 'png' = 'webp',
    dollId?: string
  ): { filePath: string; resolvedState: DollExpressionState; entry: DollStickerEntry; webUrl: string } | null {
    const targetId = dollId || this.store.getMountedDoll()?.id || this.store.getDoll()?.id || 'aria';
    const found = this.stickers.resolveStickerFile(targetId, state, format);
    if (!found) return null;
    return {
      ...found,
      webUrl: this.stickers.resolvePublicWebUrl(targetId, found.resolvedState),
    };
  }

  public setInteractionDensity(
    density: DollInteractionDensity,
    opts: { dollId?: string; sendStickers?: boolean; stickerCooldownMs?: number } = {}
  ): DollIdentityGenome {
    const target = opts.dollId ? this.store.getDoll(opts.dollId) : (this.store.getMountedDoll() || this.store.getDoll());
    if (!target) throw new Error('No Doll initialized.');
    target.channel = {
      ...target.channel,
      interactionDensity: density,
      ...(typeof opts.sendStickers === 'boolean' ? { sendStickers: opts.sendStickers } : {}),
      ...(typeof opts.stickerCooldownMs === 'number' && Number.isFinite(opts.stickerCooldownMs)
        ? { stickerCooldownMs: Math.max(0, Math.floor(opts.stickerCooldownMs)) }
        : {}),
    };
    const saved = this.store.saveDoll(target);
    globalEventBus.emit('doll:activity', {
      dollId: saved.id,
      event: 'channel_updated',
      summary: `Interaction density set to '${density}' (stickers=${saved.channel.sendStickers !== false})`,
      timestamp: new Date().toISOString(),
    });
    return saved;
  }

  public resolveChannelPolicy(
    genome: DollIdentityGenome,
    platform?: 'telegram' | 'slack' | 'discord'
  ): {
    density: DollInteractionDensity;
    sendStickers: boolean;
    quietHours: { start: number; end: number };
    stickerCooldownMs?: number;
  } {
    const override = platform ? genome.channel.perPlatform?.[platform] : undefined;
    return {
      density: override?.density || genome.channel.interactionDensity || 'expressive',
      sendStickers:
        typeof override?.sendStickers === 'boolean'
          ? override.sendStickers
          : genome.channel.sendStickers !== false,
      quietHours:
        override?.quietHours && typeof override.quietHours.start === 'number' && typeof override.quietHours.end === 'number'
          ? override.quietHours
          : genome.autonomy.quietHours,
      stickerCooldownMs: genome.channel.stickerCooldownMs,
    };
  }

  public setPlatformChannelPolicy(
    platform: 'telegram' | 'slack' | 'discord',
    policy: { density?: DollInteractionDensity; sendStickers?: boolean; quietHours?: { start: number; end: number } | null },
    dollId?: string
  ): DollIdentityGenome {
    const target = dollId ? this.store.getDoll(dollId) : (this.store.getMountedDoll() || this.store.getDoll());
    if (!target) throw new Error('No Doll initialized.');
    const existing = target.channel.perPlatform || {};
    const prevPlatform = existing[platform] || {};
    const nextPlatform = {
      ...prevPlatform,
      ...(policy.density ? { density: policy.density } : {}),
      ...(typeof policy.sendStickers === 'boolean' ? { sendStickers: policy.sendStickers } : {}),
      ...(policy.quietHours !== undefined ? { quietHours: policy.quietHours } : {}),
    };
    target.channel = {
      ...target.channel,
      perPlatform: {
        ...existing,
        [platform]: nextPlatform,
      },
    };
    const saved = this.store.saveDoll(target);
    globalEventBus.emit('doll:activity', {
      dollId: saved.id,
      event: 'channel_updated',
      summary: `Platform '${platform}' policy updated (density=${nextPlatform.density || 'inherit'})`,
      timestamp: new Date().toISOString(),
    });
    return saved;
  }

  public setProactiveTarget(targetStr: string | null, dollId?: string): DollIdentityGenome {
    const target = dollId ? this.store.getDoll(dollId) : (this.store.getMountedDoll() || this.store.getDoll());
    if (!target) throw new Error('No Doll initialized.');
    const clean = targetStr ? String(targetStr).trim() : null;
    if (clean && !/^(telegram|slack|discord|all)(:[\w.-]+)?$/i.test(clean)) {
      throw new Error(`Invalid proactive target '${clean}'. Use telegram, slack, discord, all, or <platform>:<channelId>.`);
    }
    target.channel = {
      ...target.channel,
      proactiveTarget: clean,
    };
    const saved = this.store.saveDoll(target);
    globalEventBus.emit('doll:activity', {
      dollId: saved.id,
      event: 'channel_updated',
      summary: `Proactive heartbeat target set to '${clean || 'default (telegram)'}'`,
      timestamp: new Date().toISOString(),
    });
    return saved;
  }
}

let _dollManagerInstance: DollManager | null = null;
let _dollListenersRegistered = false;

export function getDollManager(): DollManager {
  if (!_dollManagerInstance) {
    _dollManagerInstance = new DollManager();
  }
  return _dollManagerInstance;
}

export const dollManager = getDollManager();

export interface DollIdentityTurnPin {
  mountEpoch: number;
  dollId: string | null;
  version: number;
  genome: DollIdentityGenome | null;
  state: DollInnerState | null;
  beliefs: BeliefAtom[];
  recentJournal: DollJournalEntry[];
}

export function clearSessionDollPin(session: any): void {
  if (session?.context && '_dollIdentityPin' in session.context) {
    delete session.context._dollIdentityPin;
  }
}

export function handleTurnCompletedForDoll(
  mgr: DollManager,
  payload: TurnCompletedPayload
): { applied: boolean; deduplicated?: boolean; sourceClass: TurnEventSourceClass } {
  clearSessionDollPin(payload?.session);
  const sourceClass = classifyTurnCompletedEvent(payload);
  if (resolveEffectiveIncognito(payload?.session?.context)) {
    return { applied: false, deduplicated: false, sourceClass };
  }
  if (sourceClass === 'ignored' || sourceClass === 'autonomous_doll' || sourceClass === 'non_owner') {
    return { applied: false, sourceClass };
  }
  const mounted = mgr.getMountedDoll();
  if (!mounted || !mounted.enabled) {
    return { applied: false, sourceClass };
  }
  try {
    const mountState = mgr.store.getMountState();
    const rawTurnId = (payload as any)?.turnId || payload?.session?.context?._turnEventId;
    const eventKey = typeof rawTurnId === 'string' && rawTurnId.trim() ? `turn:${rawTurnId.trim()}` : null;
    if (eventKey) {
      const ev = mgr.store.appendEvent({
        eventKey,
        dollId: mounted.id,
        mountEpoch: mountState.mountEpoch,
        eventType: payload.isSuccess ? 'turn_completed' : 'turn_failed',
        sourceClass,
        payload: { profileId: payload.profileId || null, isConversational: Boolean(payload.isConversational) },
      });
      if (!ev.inserted) {
        return { applied: false, deduplicated: true, sourceClass };
      }
    }
    if (sourceClass === 'owner_interaction') {
      const state = mgr.store.getState(mounted.id);
      const next = mgr.stateMachine.applyUserInteraction(state, Boolean(payload.isSuccess));
      mgr.store.saveState(next);
    }
    if (!payload.isConversational && !payload.isSafetyRefusal) {
      mgr.store.signal(mounted.id, payload.isSuccess ? 'task_completed' : 'task_failed');
    }
    return { applied: true, sourceClass };
  } catch {
    return { applied: false, sourceClass };
  }
}

export function registerDollListeners(): void {
  if (_dollListenersRegistered) return;
  _dollListenersRegistered = true;

  registerDollMountedChecker(() => {
    const mgr = getDollManager();
    return Boolean(mgr.getMountedDoll());
  });

  registerIdentityProvider(({ session, roleName, iteration, capacityClass }) => {
    const mgr = getDollManager();
    const projCtx: DollIdentityProjectionContext = {
      profileId: session?.profile?.profileId || roleName,
      isAutonomousDoll: Boolean(session?.context?.unattendedDoll),
      iteration,
      identityTokenBudget: resolveIdentityTokenBudget(capacityClass, session?.context?.identityTokenBudget),
    };

    if (!session?.context) {
      return mgr.compileActiveIdentityXml(projCtx);
    }

    // D-01 / T02: Refresh pin at turn start (iteration 0 or missing pin); freeze during mid-turn iterations.
    let pin: DollIdentityTurnPin | undefined = session.context._dollIdentityPin;
    if (!pin || iteration === 0) {
      const mountState = mgr.store.getMountState();
      const mounted = mgr.getMountedDoll();
      pin = mounted && mounted.enabled
        ? {
            mountEpoch: mountState.mountEpoch,
            dollId: mounted.id,
            version: mounted.version,
            genome: structuredClone(mounted),
            state: structuredClone(
              mgr.stateMachine.applyCircadianDecay(mgr.store.getState(mounted.id, new Date(), mounted.autonomy.timezone, true))
            ),
            beliefs: structuredClone(mgr.store.listBeliefs(mounted.id, 'active')),
            recentJournal: structuredClone(mgr.store.listJournal(mounted.id, 4)),
          }
        : {
            mountEpoch: mountState.mountEpoch,
            dollId: null,
            version: 0,
            genome: null,
            state: null,
            beliefs: [],
            recentJournal: [],
          };
      session.context._dollIdentityPin = pin;
    }

    if (!pin.genome || !pin.genome.enabled) return '';
    return mgr.compiler.compileXml(pin.genome, pin.state, pin.beliefs, pin.recentJournal, projCtx);
  });

  globalEventBus.on<TurnCompletedPayload>('turn:completed', (payload) => {
    handleTurnCompletedForDoll(getDollManager(), payload);
  });

  registerPromptContributor({
    id: 'doll-companion-recall',
    target: 'user',
    priority: 45,
    render: (ctx) => {
      const cfg = getCompanionConfig();
      if (!cfg.enabled || !cfg.recallCuesEnabled) return '';
      if (resolveEffectiveIncognito(ctx.session?.context)) return '';
      if (ctx.session?.context?.unattendedDoll === true) return '';
      if (String(ctx.session?.sessionId || '').startsWith('saas_')) return '';
      if ((ctx.iteration ?? 0) > 0) return '';
      const mgr = getDollManager();
      const mounted = mgr.getMountedDoll();
      if (!mounted || !mounted.enabled) return '';
      return buildConversationalRecallCue(mgr.store, mounted.id)?.xml || '';
    },
  });
}

import { registerSelfIntrospectionHooks } from '../../kernel/introspection-hooks.js';
registerSelfIntrospectionHooks({ getDollManager: () => getDollManager() });
registerDollListeners();

export default dollManager;
