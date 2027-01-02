// src/modules/dolls/evolution-engine.ts
// Bounded Identity Evolution Engine: Anchor HITL lock, Bounded Trait Drift (<= 0.03), Evidence-Gated Beliefs & Snapshot Rollback

import { randomUUID } from 'crypto';
import { globalEventBus } from '../../kernel/event-bus.js';
import type { DollActivityPayload } from '../../kernel/events.js';
import type { DollStore } from './doll-store.js';
import type {
  BeliefAtom,
  BeliefCategory,
  DollIdentityGenome,
  EvolutionCycleResult,
  TraitVector,
} from './types.js';

export const MAX_TRAIT_DELTA = 0.03;
export const TRAIT_MIN = 0.15;
export const TRAIT_MAX = 0.95;
export const MIN_EVIDENCE_COUNT = 3;
export const MIN_REFLECTION_HOURS = 24;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Number.isFinite(val) ? val : min));
}

export class DollEvolutionEngine {
  constructor(private store: DollStore) {}

  public recordEvidence(
    dollId: string,
    input: { category: BeliefCategory; statement: string; confidence?: number; sourceId?: string }
  ): BeliefAtom {
    const cleanStmt = String(input.statement || '').trim();
    if (!cleanStmt) {
      throw new Error('Belief evidence statement cannot be empty.');
    }

    const sourceId = input.sourceId?.trim().slice(0, 200) || randomUUID();
    return this.store.transaction(() => {
      const existingList = this.store.listBeliefs(dollId);
      const norm = cleanStmt.toLowerCase();
      const matched = existingList.find(
        (b) => b.category === input.category && b.status !== 'superseded' && b.statement.trim().toLowerCase() === norm
      );

      if (matched) {
        if (!this.store.recordEvidenceSource(dollId, matched.id, sourceId)) return matched;
        const nextCount = matched.evidenceCount + 1;
        const nextConf = Math.min(0.98, Math.max(matched.confidence, input.confidence ?? 0.65) + 0.06);
        return this.store.upsertBelief({
          ...matched,
          evidenceCount: nextCount,
          confidence: Number(nextConf.toFixed(3)),
        });
      }

      const created = this.store.upsertBelief({
        dollId,
        category: input.category,
        statement: cleanStmt,
        confidence: clamp(input.confidence ?? 0.55, 0.1, 0.95),
        evidenceCount: 1,
        origin: 'evolved',
        status: 'candidate',
      });
      this.store.recordEvidenceSource(dollId, created.id, sourceId);
      return created;
    });
  }

  public proposeAnchorPrinciple(dollId: string, statement: string): BeliefAtom {
    const clean = String(statement || '').trim();
    if (!clean) {
      throw new Error('Anchor principle statement cannot be empty.');
    }
    return this.store.upsertBelief({
      dollId,
      category: 'value',
      statement: clean,
      confidence: 0.9,
      evidenceCount: 1,
      origin: 'evolved',
      status: 'pending_hitl',
    });
  }

  public approveAnchorPrinciple(
    dollId: string,
    proposalId: string,
    approvedBy: string = 'human'
  ): { success: boolean; message: string; genome?: DollIdentityGenome } {
    const genome = this.store.getDoll(dollId);
    if (!genome) {
      return { success: false, message: `Doll '${dollId}' not found.` };
    }
    const proposal = this.store.getBelief(proposalId);
    if (!proposal || proposal.dollId !== genome.id || proposal.status !== 'pending_hitl') {
      return { success: false, message: `Pending anchor proposal '${proposalId}' not found.` };
    }

    const result = this.store.transaction(() => {
      const mountState = this.store.getMountState();
      this.store.saveSnapshot(genome.id, genome, `Before HITL anchor update (${proposal.id})`, approvedBy);

      const updated: DollIdentityGenome = {
        ...genome,
        version: genome.version + 1,
        anchor: {
          ...genome.anchor,
          nonNegotiablePrinciples: [
            ...genome.anchor.nonNegotiablePrinciples,
            { id: proposal.id, statement: proposal.statement, locked: true },
          ],
        },
      };
      this.store.saveDoll(updated);
      this.store.upsertBelief({ ...proposal, status: 'active' });
      this.store.addJournalEntry({
        dollId: genome.id,
        driveId: 'evolution',
        kind: 'evolution',
        summary: `Anchor principle approved (v${updated.version}): ${proposal.statement}`,
      });
      this.store.appendEvent({
        dollId: genome.id,
        mountEpoch: mountState.mountEpoch,
        eventType: 'anchor_approved',
        sourceClass: 'hitl',
        payload: { proposalId: proposal.id, version: updated.version },
      });
      return updated;
    });

    globalEventBus.emit<DollActivityPayload>('doll:activity', {
      dollId: genome.id,
      event: 'anchor_approved',
      version: result.version,
      summary: `Anchor principle approved: ${proposal.statement}`,
      timestamp: new Date().toISOString(),
    });

    return {
      success: true,
      message: `Approved anchor principle '${proposal.id}' into genome v${result.version}.`,
      genome: result,
    };
  }

  public runEvolutionCycle(
    dollId: string,
    opts: {
      force?: boolean;
      now?: Date;
      traitDeltas?: Partial<TraitVector>;
      reason?: string;
      allowAmbiguous?: boolean;
    } = {}
  ): EvolutionCycleResult {
    const genome = this.store.getDoll(dollId);
    if (!genome) {
      throw new Error(`Doll '${dollId}' not found.`);
    }

    const mountState = this.store.getMountState();
    if (mountState.ambiguous && !opts.allowAmbiguous) {
      return {
        evolved: false,
        skippedReason: 'mount_ambiguous',
        dollId: genome.id,
        fromVersion: genome.version,
        toVersion: genome.version,
        appliedTraitDeltas: {},
        promotedBeliefs: [],
      };
    }

    const now = opts.now instanceof Date ? opts.now : new Date();
    const state = this.store.getState(genome.id, now);

    if (!opts.force && state.lastEvolutionAt) {
      const elapsedHours = (now.getTime() - new Date(state.lastEvolutionAt).getTime()) / (1000 * 60 * 60);
      if (elapsedHours < MIN_REFLECTION_HOURS) {
        return {
          evolved: false,
          skippedReason: 'reflection_window_not_elapsed',
          dollId: genome.id,
          fromVersion: genome.version,
          toVersion: genome.version,
          appliedTraitDeltas: {},
          promotedBeliefs: [],
        };
      }
    }

    const requested = opts.traitDeltas || {};
    const appliedTraitDeltas: Partial<TraitVector> = {};
    const nextTraits: TraitVector = { ...genome.traits };
    let traitsMutated = false;

    for (const key of ['warmth', 'directness', 'curiosity', 'playfulness', 'initiative'] as const) {
      const rawDelta = requested[key];
      if (typeof rawDelta !== 'number' || !Number.isFinite(rawDelta) || rawDelta === 0) continue;
      const boundedDelta = clamp(rawDelta, -MAX_TRAIT_DELTA, MAX_TRAIT_DELTA);
      const prevVal = genome.traits[key];
      const nextVal = Number(clamp(prevVal + boundedDelta, TRAIT_MIN, TRAIT_MAX).toFixed(4));
      const actualDelta = Number((nextVal - prevVal).toFixed(4));
      if (actualDelta !== 0) {
        nextTraits[key] = nextVal;
        appliedTraitDeltas[key] = actualDelta;
        traitsMutated = true;
      }
    }

    // Never promote 'pending_hitl' automatically; only 'candidate' beliefs with >= MIN_EVIDENCE_COUNT
    const candidates = this.store
      .listBeliefs(genome.id, 'candidate')
      .filter((b) => b.evidenceCount >= MIN_EVIDENCE_COUNT);

    if (!traitsMutated && candidates.length === 0) {
      return {
        evolved: false,
        skippedReason: 'no_qualified_drift_or_beliefs',
        dollId: genome.id,
        fromVersion: genome.version,
        toVersion: genome.version,
        appliedTraitDeltas: {},
        promotedBeliefs: [],
      };
    }

    const txResult = this.store.transaction(() => {
      const snap = this.store.saveSnapshot(
        genome.id,
        genome,
        opts.reason || 'Pre-evolution automatic snapshot',
        'evolution-engine'
      );

      const promotedBeliefs: BeliefAtom[] = [];
      for (const c of candidates) {
        promotedBeliefs.push(this.store.upsertBelief({ ...c, status: 'active' }));
      }

      const nextGenome: DollIdentityGenome = {
        ...genome,
        version: genome.version + 1,
        traits: nextTraits,
      };
      this.store.saveDoll(nextGenome);
      this.store.saveState({ ...state, lastEvolutionAt: now.toISOString() });
      this.store.addJournalEntry({
        dollId: genome.id,
        driveId: 'evolution',
        kind: 'evolution',
        summary: `Evolved genome v${genome.version} -> v${nextGenome.version} (${promotedBeliefs.length} belief(s) promoted).`,
        createdAt: now.toISOString(),
      });
      this.store.appendEvent({
        dollId: genome.id,
        mountEpoch: mountState.mountEpoch,
        eventType: 'evolved',
        sourceClass: 'evolution',
        payload: { fromVersion: genome.version, toVersion: nextGenome.version, promotedCount: promotedBeliefs.length },
        createdAt: now.toISOString(),
      });
      return { snap, promotedBeliefs, nextGenome };
    });

    globalEventBus.emit<DollActivityPayload>('doll:activity', {
      dollId: genome.id,
      event: 'evolved',
      version: txResult.nextGenome.version,
      summary: `Evolved genome v${genome.version} -> v${txResult.nextGenome.version}`,
      timestamp: now.toISOString(),
    });

    return {
      evolved: true,
      dollId: genome.id,
      fromVersion: genome.version,
      toVersion: txResult.nextGenome.version,
      appliedTraitDeltas,
      promotedBeliefs: txResult.promotedBeliefs,
      snapshotId: txResult.snap.id,
    };
  }

  public rollback(
    dollId: string,
    targetVersion: number
  ): { success: boolean; message: string; genome?: DollIdentityGenome } {
    const current = this.store.getDoll(dollId);
    if (!current) {
      return { success: false, message: `Doll '${dollId}' not found.` };
    }
    const snap = this.store.getSnapshotByVersion(current.id, targetVersion);
    if (!snap) {
      return { success: false, message: `Snapshot v${targetVersion} for Doll '${current.id}' not found.` };
    }

    const parsedSnap = JSON.parse(snap.genomeJson) as DollIdentityGenome;
    const restored = this.store.transaction(() => {
      const mountState = this.store.getMountState();
      this.store.saveSnapshot(current.id, current, `Safety backup before rollback to v${targetVersion}`, 'human');

      // D-03: Restore identity anchor/traits/drives while preserving live channel, enabled & autonomy policies.
      const nextGenome: DollIdentityGenome = {
        ...parsedSnap,
        id: current.id,
        enabled: current.enabled,
        channel: current.channel,
        autonomy: current.autonomy,
        createdAt: current.createdAt,
        version: current.version + 1,
        updatedAt: new Date().toISOString(),
      };
      this.store.saveDoll(nextGenome);

      if (typeof snap.beliefsJson === 'string' && snap.beliefsJson.trim()) {
        try {
          const snapBeliefs = JSON.parse(snap.beliefsJson) as BeliefAtom[];
          if (Array.isArray(snapBeliefs)) {
            this.store.replaceBeliefsForDoll(current.id, snapBeliefs);
          }
        } catch (err) {
          throw new Error(`Corrupt snapshot beliefs_json for v${targetVersion}: ${String(err)}`);
        }
      }

      this.store.addJournalEntry({
        dollId: current.id,
        driveId: 'evolution',
        kind: 'evolution',
        summary: `Rolled back identity to snapshot v${targetVersion} (recorded as genome v${nextGenome.version}).`,
      });
      this.store.appendEvent({
        dollId: current.id,
        mountEpoch: mountState.mountEpoch,
        eventType: 'rolled_back',
        sourceClass: 'hitl',
        payload: { targetVersion, newVersion: nextGenome.version },
      });
      return nextGenome;
    });

    globalEventBus.emit<DollActivityPayload>('doll:activity', {
      dollId: current.id,
      event: 'rolled_back',
      version: restored.version,
      summary: `Rolled back to snapshot v${targetVersion}`,
      timestamp: new Date().toISOString(),
    });

    return {
      success: true,
      message: `Rolled back '${current.id}' to snapshot v${targetVersion} (now v${restored.version}).`,
      genome: restored,
    };
  }
}
