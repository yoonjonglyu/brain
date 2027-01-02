// src/modules/dolls/verified-experience.ts
// Dolls R7 (D-07 / T14): Verified Experience, Typed Evidence Provenance, Candidate Knowledge,
// User-Approved Evolution, Non-Destructive Correction/Revocation, and Methodology Gate Contracts.

import crypto from 'crypto';
import type Database from 'better-sqlite3';
import type { DollStore } from './doll-store.js';
import type { BeliefAtom, BeliefCategory } from './types.js';

export type EvidenceSourceKind =
  | 'owner_correction'
  | 'verified_tool_result'
  | 'owner_interaction'
  | 'external_audience'
  | 'model_inference'
  | 'system_seed';

export type EvidenceSupportStatus =
  | 'unknown'
  | 'supported'
  | 'conflicting'
  | 'corrected'
  | 'revoked';

export type CandidateApprovalStatus = 'candidate' | 'approved' | 'rejected' | 'revoked';

const TRUSTED_SOURCE_KINDS = new Set<EvidenceSourceKind>([
  'owner_correction',
  'verified_tool_result',
  'owner_interaction',
  'system_seed',
]);

export interface TypedEvidenceInput {
  dollId: string;
  candidateId?: string;
  category: BeliefCategory;
  statement: string;
  sourceKind: EvidenceSourceKind;
  sourceId: string;
  independenceKey: string;
  scopeId: string;
  verifier?: string;
  polarity?: 'supports' | 'contradicts';
  confidenceBasis?: string;
  causalLink?: string;
  observedAt?: string;
}

export interface TypedEvidenceRecord {
  evidenceId: string;
  candidateId: string;
  dollId: string;
  sourceKind: EvidenceSourceKind;
  sourceId: string;
  independenceKey: string;
  scopeId: string;
  contentHash: string;
  verifier: string;
  polarity: 'supports' | 'contradicts';
  confidenceBasis: string | null;
  causalLink: string | null;
  observedAt: string;
  createdAt: string;
}

export interface ExperienceCandidate {
  candidateId: string;
  dollId: string;
  category: BeliefCategory;
  statement: string;
  scopeId: string;
  supportStatus: EvidenceSupportStatus;
  independentSupportCount: number;
  independentConflictCount: number;
  confidence: number;
  approvalStatus: CandidateApprovalStatus;
  promotedBeliefId: string | null;
  correctedByCandidateId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecordTypedEvidenceResult {
  ok: boolean;
  inserted: boolean;
  deduplicated: boolean;
  countedAsIndependent: boolean;
  trustedProvenance: boolean;
  candidate: ExperienceCandidate | null;
  evidence: TypedEvidenceRecord | null;
  code?: string;
  error?: string;
}

export interface EvidenceGateResult {
  passed: boolean;
  supportStatus: EvidenceSupportStatus;
  code: string;
  reason: string;
}

export interface ActionGateInput {
  evidenceGatePassed: boolean;
  policyAllowed: boolean;
  requiresOwnerApproval: boolean;
  ownerApproved: boolean;
}

export interface ActionGateResult {
  passed: boolean;
  code: string;
  reason: string;
}

export interface CompletionGateInput {
  hasVerifiedReceipt: boolean;
  outcome: 'completed' | 'failed' | 'blocked' | 'uncertain';
}

export interface CompletionGateResult {
  passed: boolean;
  code: string;
  reason: string;
}

export interface CandidateApprovalResult {
  ok: boolean;
  code?: string;
  error?: string;
  candidate?: ExperienceCandidate | null;
  belief?: BeliefAtom | null;
}

export interface CandidateCorrectionResult {
  ok: boolean;
  code?: string;
  error?: string;
  previousCandidate?: ExperienceCandidate | null;
  correctedCandidate?: ExperienceCandidate | null;
}

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function ensureVerifiedExperienceTables(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS doll_experience_candidates (
      candidate_id TEXT PRIMARY KEY,
      doll_id TEXT NOT NULL,
      category TEXT NOT NULL,
      statement TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      support_status TEXT NOT NULL DEFAULT 'unknown',
      independent_support_count INTEGER NOT NULL DEFAULT 0,
      independent_conflict_count INTEGER NOT NULL DEFAULT 0,
      confidence REAL NOT NULL DEFAULT 0.5,
      approval_status TEXT NOT NULL DEFAULT 'candidate',
      promoted_belief_id TEXT,
      corrected_by_candidate_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_exp_candidates_doll
      ON doll_experience_candidates(doll_id, approval_status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS doll_typed_evidence (
      evidence_id TEXT PRIMARY KEY,
      candidate_id TEXT NOT NULL,
      doll_id TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      source_id TEXT NOT NULL,
      independence_key TEXT NOT NULL,
      scope_id TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      verifier TEXT NOT NULL,
      polarity TEXT NOT NULL DEFAULT 'supports',
      confidence_basis TEXT,
      causal_link TEXT,
      observed_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (doll_id, candidate_id, source_id)
    );
    CREATE INDEX IF NOT EXISTS idx_doll_typed_evidence_cand
      ON doll_typed_evidence(candidate_id, polarity, created_at ASC);

    CREATE TABLE IF NOT EXISTS doll_candidate_approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id TEXT NOT NULL,
      doll_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      reason TEXT,
      belief_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_doll_cand_approvals_cand
      ON doll_candidate_approvals(candidate_id, id DESC);
  `);
}

function mapCandidateRow(row: any): ExperienceCandidate {
  return {
    candidateId: String(row.candidate_id),
    dollId: String(row.doll_id),
    category: row.category as BeliefCategory,
    statement: String(row.statement),
    scopeId: String(row.scope_id),
    supportStatus: row.support_status as EvidenceSupportStatus,
    independentSupportCount: Number(row.independent_support_count || 0),
    independentConflictCount: Number(row.independent_conflict_count || 0),
    confidence: Number(row.confidence || 0.5),
    approvalStatus: row.approval_status as CandidateApprovalStatus,
    promotedBeliefId: row.promoted_belief_id ? String(row.promoted_belief_id) : null,
    correctedByCandidateId: row.corrected_by_candidate_id ? String(row.corrected_by_candidate_id) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapEvidenceRow(row: any): TypedEvidenceRecord {
  return {
    evidenceId: String(row.evidence_id),
    candidateId: String(row.candidate_id),
    dollId: String(row.doll_id),
    sourceKind: row.source_kind as EvidenceSourceKind,
    sourceId: String(row.source_id),
    independenceKey: String(row.independence_key),
    scopeId: String(row.scope_id),
    contentHash: String(row.content_hash),
    verifier: String(row.verifier),
    polarity: row.polarity === 'contradicts' ? 'contradicts' : 'supports',
    confidenceBasis: row.confidence_basis ? String(row.confidence_basis) : null,
    causalLink: row.causal_link ? String(row.causal_link) : null,
    observedAt: String(row.observed_at),
    createdAt: String(row.created_at),
  };
}

/**
 * Pure deterministic Evidence Gate (methodology draft contract):
 * Rejects unknown, conflicting, corrected, revoked, or under-supported candidates.
 */
export function evaluateEvidenceGate(
  candidate: ExperienceCandidate,
  opts: { minIndependentSupport?: number; hasOwnerCorrection?: boolean } = {}
): EvidenceGateResult {
  if (candidate.supportStatus === 'corrected' || candidate.supportStatus === 'revoked') {
    return {
      passed: false,
      supportStatus: candidate.supportStatus,
      code: 'EVIDENCE_CORRECTED_OR_REVOKED',
      reason: `Candidate is '${candidate.supportStatus}' and cannot be promoted.`,
    };
  }
  if (candidate.supportStatus === 'conflicting' || candidate.independentConflictCount > 0) {
    return {
      passed: false,
      supportStatus: 'conflicting',
      code: 'EVIDENCE_CONFLICTING',
      reason: `Candidate has ${candidate.independentConflictCount} conflicting independent evidence source(s).`,
    };
  }
  const required = opts.hasOwnerCorrection ? 1 : Math.max(1, Number(opts.minIndependentSupport ?? 2));
  if (candidate.supportStatus !== 'supported' || candidate.independentSupportCount < required) {
    return {
      passed: false,
      supportStatus: candidate.supportStatus,
      code: 'EVIDENCE_INSUFFICIENT_OR_UNKNOWN',
      reason: `Requires >= ${required} independent trusted evidence source(s); found ${candidate.independentSupportCount}.`,
    };
  }
  return {
    passed: true,
    supportStatus: 'supported',
    code: 'EVIDENCE_GATE_PASSED',
    reason: 'Independent trusted evidence threshold satisfied with zero unresolved conflicts.',
  };
}

/** Pure deterministic Action Gate (methodology draft contract). */
export function evaluateActionGate(input: ActionGateInput): ActionGateResult {
  if (!input.policyAllowed) {
    return { passed: false, code: 'ACTION_POLICY_DENIED', reason: 'Action is denied by effective policy.' };
  }
  if (!input.evidenceGatePassed) {
    return { passed: false, code: 'ACTION_EVIDENCE_GATE_FAILED', reason: 'Evidence gate did not pass.' };
  }
  if (input.requiresOwnerApproval && !input.ownerApproved) {
    return { passed: false, code: 'ACTION_APPROVAL_REQUIRED', reason: 'Explicit owner approval is required.' };
  }
  return { passed: true, code: 'ACTION_GATE_PASSED', reason: 'Policy, evidence, and approval gates satisfied.' };
}

/** Pure deterministic Completion Gate (methodology draft contract). */
export function evaluateCompletionGate(input: CompletionGateInput): CompletionGateResult {
  if (!input.hasVerifiedReceipt) {
    return { passed: false, code: 'COMPLETION_RECEIPT_MISSING', reason: 'Verified receipt is required for completion.' };
  }
  if (input.outcome !== 'completed') {
    return {
      passed: false,
      code: `COMPLETION_OUTCOME_${input.outcome.toUpperCase()}`,
      reason: `Outcome is '${input.outcome}', not 'completed'.`,
    };
  }
  return { passed: true, code: 'COMPLETION_GATE_PASSED', reason: 'Verified receipt confirms completed outcome.' };
}

export class VerifiedExperienceService {
  private readonly dollStore: DollStore;
  private initialized = false;

  constructor(dollStore: DollStore) {
    this.dollStore = dollStore;
  }

  private ensureDb(): Database.Database {
    const db = this.dollStore.getSharedDb();
    if (!this.initialized) {
      ensureVerifiedExperienceTables(db);
      this.initialized = true;
    }
    return db;
  }

  public getCandidate(candidateId: string): ExperienceCandidate | null {
    const db = this.ensureDb();
    const row = db
      .prepare('SELECT * FROM doll_experience_candidates WHERE candidate_id = ? LIMIT 1')
      .get(String(candidateId || '').trim());
    return row ? mapCandidateRow(row) : null;
  }

  public listCandidates(filter?: { dollId?: string; approvalStatus?: CandidateApprovalStatus }): ExperienceCandidate[] {
    const db = this.ensureDb();
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (filter?.dollId) {
      clauses.push('doll_id = ?');
      params.push(filter.dollId);
    }
    if (filter?.approvalStatus) {
      clauses.push('approval_status = ?');
      params.push(filter.approvalStatus);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM doll_experience_candidates ${where} ORDER BY updated_at DESC`)
      .all(...params);
    return rows.map(mapCandidateRow);
  }

  public listEvidenceForCandidate(candidateId: string): TypedEvidenceRecord[] {
    const db = this.ensureDb();
    const rows = db
      .prepare('SELECT * FROM doll_typed_evidence WHERE candidate_id = ? ORDER BY created_at ASC')
      .all(String(candidateId || '').trim());
    return rows.map(mapEvidenceRow);
  }

  private recomputeCandidateStatus(db: Database.Database, candidateId: string, nowIso: string): ExperienceCandidate {
    const cand = this.getCandidate(candidateId)!;
    const allEv = this.listEvidenceForCandidate(candidateId);

    const trustedSupportKeys = new Set<string>();
    const trustedConflictKeys = new Set<string>();
    let hasOwnerCorrection = false;

    for (const ev of allEv) {
      if (!TRUSTED_SOURCE_KINDS.has(ev.sourceKind)) continue;
      if (ev.sourceKind === 'owner_correction' && ev.polarity === 'supports') {
        hasOwnerCorrection = true;
      }
      if (ev.polarity === 'contradicts') {
        trustedConflictKeys.add(ev.independenceKey);
      } else {
        trustedSupportKeys.add(ev.independenceKey);
      }
    }

    const supportCount = trustedSupportKeys.size;
    const conflictCount = trustedConflictKeys.size;

    let supportStatus: EvidenceSupportStatus = cand.supportStatus;
    if (cand.supportStatus !== 'corrected' && cand.supportStatus !== 'revoked') {
      if (conflictCount > 0) {
        supportStatus = 'conflicting';
      } else if (hasOwnerCorrection || supportCount >= 2) {
        supportStatus = 'supported';
      } else {
        supportStatus = 'unknown';
      }
    }

    const confidence =
      supportStatus === 'conflicting'
        ? Math.max(0.2, Number((0.5 - conflictCount * 0.15).toFixed(3)))
        : hasOwnerCorrection
          ? 0.95
          : supportCount === 0
            ? 0.35
            : Math.min(0.95, Number((0.5 + supportCount * 0.15).toFixed(3)));

    db.prepare(`
      UPDATE doll_experience_candidates
      SET support_status = ?,
          independent_support_count = ?,
          independent_conflict_count = ?,
          confidence = ?,
          updated_at = ?
      WHERE candidate_id = ?
    `).run(supportStatus, supportCount, conflictCount, confidence, nowIso, candidateId);

    return this.getCandidate(candidateId)!;
  }

  public recordTypedEvidence(input: TypedEvidenceInput): RecordTypedEvidenceResult {
    const cleanDoll = String(input.dollId || '').trim();
    const cleanStmt = String(input.statement || '').trim();
    const cleanSourceId = String(input.sourceId || '').trim();
    const cleanIndepKey = String(input.independenceKey || '').trim();
    const cleanScope = String(input.scopeId || '').trim();

    if (!cleanDoll || !cleanStmt || !cleanSourceId || !cleanIndepKey || !cleanScope) {
      return {
        ok: false,
        inserted: false,
        deduplicated: false,
        countedAsIndependent: false,
        trustedProvenance: false,
        candidate: null,
        evidence: null,
        code: 'INVALID_INPUT',
        error: 'dollId, statement, sourceId, independenceKey, and scopeId are required.',
      };
    }

    if (!this.dollStore.getDoll(cleanDoll)) {
      return {
        ok: false,
        inserted: false,
        deduplicated: false,
        countedAsIndependent: false,
        trustedProvenance: false,
        candidate: null,
        evidence: null,
        code: 'DOLL_NOT_FOUND',
        error: `Doll '${cleanDoll}' not found.`,
      };
    }

    const db = this.ensureDb();
    const polarity: 'supports' | 'contradicts' = input.polarity === 'contradicts' ? 'contradicts' : 'supports';
    const trustedProvenance = TRUSTED_SOURCE_KINDS.has(input.sourceKind);
    const nowIso = new Date().toISOString();
    const observedAt = input.observedAt || nowIso;
    const verifier = String(input.verifier || (trustedProvenance ? input.sourceKind : 'unverified')).trim();

    const runTx = db.transaction((): RecordTypedEvidenceResult => {
      let candidateId = input.candidateId ? String(input.candidateId).trim() : '';
      let candidate = candidateId ? this.getCandidate(candidateId) : null;

      if (!candidate) {
        const norm = cleanStmt.toLowerCase();
        const existingRows = db
          .prepare(
            "SELECT * FROM doll_experience_candidates WHERE doll_id = ? AND category = ? AND support_status NOT IN ('corrected', 'revoked')"
          )
          .all(cleanDoll, input.category) as any[];
        const matched = existingRows.find((r) => String(r.statement).trim().toLowerCase() === norm);
        if (matched) {
          candidate = mapCandidateRow(matched);
          candidateId = candidate.candidateId;
        } else {
          candidateId = candidateId || `cand_${crypto.randomBytes(8).toString('hex')}`;
          db.prepare(`
            INSERT INTO doll_experience_candidates (
              candidate_id, doll_id, category, statement, scope_id,
              support_status, independent_support_count, independent_conflict_count,
              confidence, approval_status, promoted_belief_id, corrected_by_candidate_id,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'unknown', 0, 0, 0.35, 'candidate', NULL, NULL, ?, ?)
          `).run(candidateId, cleanDoll, input.category, cleanStmt, cleanScope, nowIso, nowIso);
          candidate = this.getCandidate(candidateId)!;
        }
      }

      // 1. Exact sourceId replay dedup (T14)
      const existingEv = db
        .prepare('SELECT * FROM doll_typed_evidence WHERE doll_id = ? AND candidate_id = ? AND source_id = ? LIMIT 1')
        .get(cleanDoll, candidateId, cleanSourceId);
      if (existingEv) {
        return {
          ok: true,
          inserted: false,
          deduplicated: true,
          countedAsIndependent: false,
          trustedProvenance,
          candidate,
          evidence: mapEvidenceRow(existingEv),
        };
      }

      // 2. Check whether this independenceKey already exists for the same polarity on this candidate
      const existingIndep = db
        .prepare(
          'SELECT 1 FROM doll_typed_evidence WHERE candidate_id = ? AND polarity = ? AND independence_key = ? LIMIT 1'
        )
        .get(candidateId, polarity, cleanIndepKey);
      const countedAsIndependent = trustedProvenance && !existingIndep;

      const evidenceId = `ev_${crypto.randomBytes(8).toString('hex')}`;
      const contentHash = sha256Hex(`${cleanDoll}|${input.category}|${cleanStmt}|${input.sourceKind}|${polarity}`);

      db.prepare(`
        INSERT INTO doll_typed_evidence (
          evidence_id, candidate_id, doll_id, source_kind, source_id, independence_key,
          scope_id, content_hash, verifier, polarity, confidence_basis, causal_link,
          observed_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        evidenceId,
        candidateId,
        cleanDoll,
        input.sourceKind,
        cleanSourceId,
        cleanIndepKey,
        cleanScope,
        contentHash,
        verifier,
        polarity,
        input.confidenceBasis ?? null,
        input.causalLink ?? null,
        observedAt,
        nowIso
      );

      const updatedCand = this.recomputeCandidateStatus(db, candidateId, nowIso);
      const insertedEv = mapEvidenceRow(
        db.prepare('SELECT * FROM doll_typed_evidence WHERE evidence_id = ? LIMIT 1').get(evidenceId)
      );

      return {
        ok: true,
        inserted: true,
        deduplicated: false,
        countedAsIndependent,
        trustedProvenance,
        candidate: updatedCand,
        evidence: insertedEv,
      };
    });

    return runTx.immediate();
  }

  public approveCandidateEvolution(
    candidateId: string,
    opts: { approvedBy: string; reason?: string; minIndependentSupport?: number }
  ): CandidateApprovalResult {
    const db = this.ensureDb();
    const cand = this.getCandidate(candidateId);
    if (!cand) {
      return { ok: false, code: 'CANDIDATE_NOT_FOUND', error: `Candidate '${candidateId}' not found.` };
    }
    const genome = this.dollStore.getDoll(cand.dollId);
    if (!genome) {
      return { ok: false, code: 'DOLL_NOT_FOUND', error: `Doll '${cand.dollId}' not found.` };
    }

    const evidenceList = this.listEvidenceForCandidate(cand.candidateId);
    const hasOwnerCorrection = evidenceList.some((e) => e.sourceKind === 'owner_correction' && e.polarity === 'supports');
    const evGate = evaluateEvidenceGate(cand, {
      minIndependentSupport: opts.minIndependentSupport,
      hasOwnerCorrection,
    });
    const actGate = evaluateActionGate({
      evidenceGatePassed: evGate.passed,
      policyAllowed: true,
      requiresOwnerApproval: true,
      ownerApproved: Boolean(opts.approvedBy && opts.approvedBy.trim()),
    });
    if (!actGate.passed) {
      return {
        ok: false,
        code: !evGate.passed ? evGate.code : actGate.code,
        error: !evGate.passed ? evGate.reason : actGate.reason,
        candidate: cand,
      };
    }

    const nowIso = new Date().toISOString();
    const res = this.dollStore.transaction(() => {
      const mount = this.dollStore.getMountState();
      this.dollStore.saveSnapshot(
        genome.id,
        genome,
        opts.reason || `Pre-promotion snapshot for candidate ${cand.candidateId}`,
        opts.approvedBy
      );

      const belief = this.dollStore.upsertBelief({
        dollId: genome.id,
        category: cand.category,
        statement: cand.statement,
        confidence: cand.confidence,
        evidenceCount: Math.max(1, cand.independentSupportCount),
        origin: 'evolved',
        status: 'active',
      });

      db.prepare(`
        UPDATE doll_experience_candidates
        SET approval_status = 'approved',
            promoted_belief_id = ?,
            updated_at = ?
        WHERE candidate_id = ?
      `).run(belief.id, nowIso, cand.candidateId);

      db.prepare(`
        INSERT INTO doll_candidate_approvals (candidate_id, doll_id, action, actor_id, reason, belief_id, created_at)
        VALUES (?, ?, 'approved', ?, ?, ?, ?)
      `).run(cand.candidateId, genome.id, opts.approvedBy, opts.reason ?? null, belief.id, nowIso);

      this.dollStore.appendEvent({
        dollId: genome.id,
        mountEpoch: mount.mountEpoch,
        eventType: 'experience_candidate_approved',
        sourceClass: 'hitl',
        payload: { candidateId: cand.candidateId, beliefId: belief.id, approvedBy: opts.approvedBy },
      });

      return { belief, candidate: this.getCandidate(cand.candidateId)! };
    });

    return { ok: true, candidate: res.candidate, belief: res.belief };
  }

  /**
   * Non-destructive user correction (T14):
   * Preserves all historical evidence rows, marks the prior candidate 'corrected',
   * and creates a new owner_correction candidate linked to it.
   */
  public correctCandidate(
    candidateId: string,
    opts: { correctedStatement: string; actorId: string; reason?: string }
  ): CandidateCorrectionResult {
    const cleanStmt = String(opts.correctedStatement || '').trim();
    if (!cleanStmt || !opts.actorId?.trim()) {
      return { ok: false, code: 'INVALID_INPUT', error: 'correctedStatement and actorId are required.' };
    }
    const db = this.ensureDb();
    const prev = this.getCandidate(candidateId);
    if (!prev) {
      return { ok: false, code: 'CANDIDATE_NOT_FOUND', error: `Candidate '${candidateId}' not found.` };
    }

    const nowIso = new Date().toISOString();
    const newCandId = `cand_${crypto.randomBytes(8).toString('hex')}`;

    const recorded = this.recordTypedEvidence({
      dollId: prev.dollId,
      candidateId: newCandId,
      category: prev.category,
      statement: cleanStmt,
      sourceKind: 'owner_correction',
      sourceId: `correction:${prev.candidateId}:${Date.now()}`,
      independenceKey: `owner-correction:${newCandId}`,
      scopeId: prev.scopeId,
      verifier: opts.actorId,
      polarity: 'supports',
      confidenceBasis: opts.reason || 'Direct owner correction',
      causalLink: `corrects:${prev.candidateId}`,
    });

    db.prepare(`
      UPDATE doll_experience_candidates
      SET support_status = 'corrected',
          approval_status = 'rejected',
          corrected_by_candidate_id = ?,
          updated_at = ?
      WHERE candidate_id = ?
    `).run(newCandId, nowIso, prev.candidateId);

    // If the old candidate was already promoted, supersede its active belief without deleting it
    if (prev.promotedBeliefId) {
      const oldBelief = this.dollStore.getBelief(prev.promotedBeliefId);
      if (oldBelief && oldBelief.status === 'active') {
        this.dollStore.upsertBelief({ ...oldBelief, status: 'superseded' });
      }
    }

    db.prepare(`
      INSERT INTO doll_candidate_approvals (candidate_id, doll_id, action, actor_id, reason, belief_id, created_at)
      VALUES (?, ?, 'corrected', ?, ?, ?, ?)
    `).run(prev.candidateId, prev.dollId, opts.actorId, opts.reason ?? null, prev.promotedBeliefId ?? null, nowIso);

    return {
      ok: true,
      previousCandidate: this.getCandidate(prev.candidateId),
      correctedCandidate: recorded.candidate,
    };
  }

  /**
   * Non-destructive approval revocation (T14):
   * Supersedes the promoted active belief while keeping full candidate & evidence provenance intact.
   */
  public revokeCandidateApproval(
    candidateId: string,
    opts: { revokedBy: string; reason?: string }
  ): CandidateApprovalResult {
    if (!opts.revokedBy?.trim()) {
      return { ok: false, code: 'INVALID_INPUT', error: 'revokedBy is required.' };
    }
    const db = this.ensureDb();
    const cand = this.getCandidate(candidateId);
    if (!cand) {
      return { ok: false, code: 'CANDIDATE_NOT_FOUND', error: `Candidate '${candidateId}' not found.` };
    }

    const nowIso = new Date().toISOString();
    let updatedBelief: BeliefAtom | null = null;

    this.dollStore.transaction(() => {
      if (cand.promotedBeliefId) {
        const belief = this.dollStore.getBelief(cand.promotedBeliefId);
        if (belief) {
          updatedBelief = this.dollStore.upsertBelief({ ...belief, status: 'superseded' });
        }
      }

      db.prepare(`
        UPDATE doll_experience_candidates
        SET support_status = 'revoked',
            approval_status = 'revoked',
            updated_at = ?
        WHERE candidate_id = ?
      `).run(nowIso, cand.candidateId);

      db.prepare(`
        INSERT INTO doll_candidate_approvals (candidate_id, doll_id, action, actor_id, reason, belief_id, created_at)
        VALUES (?, ?, 'revoked', ?, ?, ?, ?)
      `).run(cand.candidateId, cand.dollId, opts.revokedBy, opts.reason ?? null, cand.promotedBeliefId ?? null, nowIso);

      const mount = this.dollStore.getMountState();
      this.dollStore.appendEvent({
        dollId: cand.dollId,
        mountEpoch: mount.mountEpoch,
        eventType: 'experience_candidate_revoked',
        sourceClass: 'hitl',
        payload: { candidateId: cand.candidateId, beliefId: cand.promotedBeliefId, revokedBy: opts.revokedBy },
      });
    });

    return {
      ok: true,
      candidate: this.getCandidate(cand.candidateId),
      belief: updatedBelief,
    };
  }
}
