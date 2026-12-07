// src/modules/dolls/index.ts
// Unified Facade & EventBus/PromptBook Adapter for the Dolls Autonomous Identity Subsystem

import { globalEventBus } from '../../kernel/event-bus.js';
import type { TurnCompletedPayload } from '../../kernel/events.js';
import { registerIdentityProvider } from '../../prompts/index.js';
import {
  DEFAULT_ARIA_SEED_BELIEFS,
  DollStore,
  createDefaultDollGenome,
  type CreateDefaultDollOptions,
} from './doll-store.js';
import { DollIdentityCompiler } from './identity-compiler.js';
import { DollStateMachine } from './state-machine.js';
import { DriveRegistry } from './drives/drive-registry.js';
import { curiosityDrive } from './drives/curiosity-drive.js';
import { careDrive } from './drives/care-drive.js';
import { craftDrive } from './drives/craft-drive.js';
import { orderDrive } from './drives/order-drive.js';
import { DollChannelBridge } from './channel-bridge.js';
import { DollHeartbeatEngine, type HeartbeatTickOptions } from './heartbeat-engine.js';
import { DollEvolutionEngine } from './evolution-engine.js';
import type {
  BeliefAtom,
  BeliefCategory,
  DollIdentityGenome,
  DollIdentityProjectionContext,
  DollInnerState,
  DollJournalEntry,
  DollIdentitySnapshot,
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

export class DollManager {
  public readonly store: DollStore;
  public readonly compiler: DollIdentityCompiler;
  public readonly stateMachine: DollStateMachine;
  public readonly driveRegistry: DriveRegistry;
  public readonly channelBridge: DollChannelBridge;
  public readonly heartbeat: DollHeartbeatEngine;
  public readonly evolution: DollEvolutionEngine;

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
  }

  public initDefaultDoll(opts: CreateDefaultDollOptions = {}): DollIdentityGenome {
    const existing = this.store.getDoll(opts.id);
    if (existing) {
      return this.store.setEnabled(existing.id, true) || existing;
    }
    const genome = createDefaultDollGenome(opts);
    const saved = this.store.saveDoll(genome);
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
    return saved;
  }

  public getMountedDoll(): DollIdentityGenome | null {
    return this.store.getMountedDoll();
  }

  public getStatusSnapshot(dollId?: string): {
    mounted: boolean;
    genome: DollIdentityGenome | null;
    state: DollInnerState | null;
    beliefs: BeliefAtom[];
    recentJournal: DollJournalEntry[];
    snapshots: DollIdentitySnapshot[];
  } {
    const genome = dollId ? this.store.getDoll(dollId) : (this.store.getMountedDoll() || this.store.getDoll());
    if (!genome) {
      return { mounted: false, genome: null, state: null, beliefs: [], recentJournal: [], snapshots: [] };
    }
    const state = this.stateMachine.applyCircadianDecay(this.store.getState(genome.id));
    return {
      mounted: genome.enabled,
      genome,
      state,
      beliefs: this.store.listBeliefs(genome.id),
      recentJournal: this.store.listJournal(genome.id, 10),
      snapshots: this.store.listSnapshots(genome.id, 10),
    };
  }

  public compileActiveIdentityXml(ctx: DollIdentityProjectionContext = {}): string {
    const genome = this.store.getMountedDoll();
    if (!genome || !genome.enabled) return '';
    const state = this.stateMachine.applyCircadianDecay(this.store.getState(genome.id));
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

  public async tickHeartbeatIfDueAsync(opts: HeartbeatTickOptions = {}): Promise<HeartbeatResult> {
    return this.heartbeat.tickIfDueAsync(opts);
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
    dollId?: string
  ): BeliefAtom {
    const target = dollId ? this.store.getDoll(dollId) : (this.store.getMountedDoll() || this.store.getDoll());
    if (!target) throw new Error('No Doll initialized.');
    return this.evolution.recordEvidence(target.id, { category, statement });
  }
}

export function getDollManager(): DollManager {
  const g = globalThis as any;
  const key = Symbol.for('brain.dolls.manager');
  if (!g[key]) {
    g[key] = new DollManager();
  }
  return g[key] as DollManager;
}

export const dollManager = getDollManager();

export function registerDollListeners(): void {
  const g = globalThis as any;
  const flagKey = Symbol.for('brain.dolls.listenersRegistered');
  if (g[flagKey]) return;
  g[flagKey] = true;

  registerIdentityProvider(({ session, roleName, iteration }) => {
    const mgr = getDollManager();
    const mounted = mgr.getMountedDoll();
    if (!mounted || !mounted.enabled) return '';
    return mgr.compileActiveIdentityXml({
      profileId: session?.profile?.profileId || roleName,
      isAutonomousDoll: Boolean(session?.context?.unattendedDoll),
      iteration,
    });
  });

  globalEventBus.on<TurnCompletedPayload>('turn:completed', (payload) => {
    if (!payload || payload.interrupted) return;
    if (payload.session?.context?.unattendedDoll) return;
    const mgr = getDollManager();
    const mounted = mgr.getMountedDoll();
    if (!mounted || !mounted.enabled) return;
    try {
      const state = mgr.store.getState(mounted.id);
      const next = mgr.stateMachine.applyUserInteraction(state, Boolean(payload.isSuccess));
      mgr.store.saveState(next);
    } catch {}
  });
}

export default dollManager;
