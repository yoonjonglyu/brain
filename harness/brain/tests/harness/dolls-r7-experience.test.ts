// tests/harness/dolls-r7-experience.test.ts
// Dolls R7 (D-07 / T14) regression tests:
// - Typed evidence provenance: exact sourceId replay & same-independenceKey retries do NOT inflate confidence
// - Untrusted provenance (model_inference / external_audience) cannot satisfy evidence gate
// - Conflicting independent evidence blocks promotion (EVIDENCE_CONFLICTING)
// - User-approved evolution creates snapshot & promotes active belief
// - Non-destructive user correction & approval revocation preserve full evidence history
// - Deterministic methodology gate contracts (evidence / action / completion gates)

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DollManager,
  evaluateActionGate,
  evaluateCompletionGate,
  evaluateEvidenceGate,
} from '../../src/modules/dolls/index.js';

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-r7-'));
  return path.join(dir, 'dolls.db');
}

describe('Dolls R7 — Verified Experience, Typed Evidence & Methodology Gates (T14)', () => {
  let dbPath: string;
  let mgr: DollManager;

  beforeEach(() => {
    dbPath = createTempDbPath();
    mgr = new DollManager(dbPath);
    mgr.initDefaultDoll({ id: 'aria', name: 'Aria' });
  });

  afterEach(() => {
    try {
      fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
    } catch {}
  });

  it('prevents source replay, same-independenceKey retries, and untrusted provenance from inflating confidence (T14)', () => {
    // 1. Untrusted model_inference & external_audience do NOT count toward independent trusted support
    const rUntrusted1 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'model_inference',
      sourceId: 'llm-guess-1',
      independenceKey: 'run-llm-1',
      scopeId: 'doll:aria:owner:private',
    });
    expect(rUntrusted1.ok).toBe(true);
    expect(rUntrusted1.trustedProvenance).toBe(false);
    expect(rUntrusted1.countedAsIndependent).toBe(false);
    expect(rUntrusted1.candidate?.independentSupportCount).toBe(0);

    const rUntrusted2 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'external_audience',
      sourceId: 'ext-msg-1',
      independenceKey: 'ext-user-9',
      scopeId: 'doll:aria:role:community',
    });
    expect(rUntrusted2.countedAsIndependent).toBe(false);
    expect(rUntrusted2.candidate?.independentSupportCount).toBe(0);

    // Promotion blocked while support is unknown/untrusted
    const blockedUntrusted = mgr.experience.approveCandidateEvolution(rUntrusted1.candidate!.candidateId, {
      approvedBy: 'owner-1',
    });
    expect(blockedUntrusted.ok).toBe(false);
    expect(blockedUntrusted.code).toBe('EVIDENCE_INSUFFICIENT_OR_UNKNOWN');

    // 2. Trusted verified_tool_result #1 increments independentSupportCount to 1
    const rTrusted1 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'verified_tool_result',
      sourceId: 'run-1:receipt-1',
      independenceKey: 'session-1',
      scopeId: 'doll:aria:owner:private',
    });
    expect(rTrusted1.countedAsIndependent).toBe(true);
    expect(rTrusted1.candidate?.independentSupportCount).toBe(1);

    // Exact sourceId replay -> deduplicated, count stays 1
    const rReplay = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'verified_tool_result',
      sourceId: 'run-1:receipt-1',
      independenceKey: 'session-1',
      scopeId: 'doll:aria:owner:private',
    });
    expect(rReplay.deduplicated).toBe(true);
    expect(rReplay.candidate?.independentSupportCount).toBe(1);

    // Different sourceId but SAME independenceKey (retry of same session) -> NOT counted as independent
    const rSameIndep = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'verified_tool_result',
      sourceId: 'run-1:receipt-1-retry',
      independenceKey: 'session-1',
      scopeId: 'doll:aria:owner:private',
    });
    expect(rSameIndep.inserted).toBe(true);
    expect(rSameIndep.countedAsIndependent).toBe(false);
    expect(rSameIndep.candidate?.independentSupportCount).toBe(1);

    // 3. Second INDEPENDENT trusted source -> reaches 'supported' and passes approval
    const rTrusted2 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'owner_interaction',
      sourceId: 'owner-msg-2',
      independenceKey: 'session-2',
      scopeId: 'doll:aria:owner:private',
    });
    expect(rTrusted2.countedAsIndependent).toBe(true);
    expect(rTrusted2.candidate?.independentSupportCount).toBe(2);
    expect(rTrusted2.candidate?.supportStatus).toBe('supported');

    const approved = mgr.experience.approveCandidateEvolution(rTrusted2.candidate!.candidateId, {
      approvedBy: 'owner-1',
      reason: 'Verified across two independent sessions',
    });
    expect(approved.ok).toBe(true);
    expect(approved.belief?.status).toBe('active');
    expect(mgr.store.listSnapshots('aria').length).toBeGreaterThanOrEqual(1);
  });

  it('blocks promotion when independent conflicting evidence is recorded', () => {
    const e1 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'opinion',
      statement: 'Prefer YAML over JSON for configs',
      sourceKind: 'owner_interaction',
      sourceId: 'ev-y-1',
      independenceKey: 'day-1',
      scopeId: 'doll:aria:owner:private',
    });
    mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'opinion',
      statement: 'Prefer YAML over JSON for configs',
      sourceKind: 'owner_interaction',
      sourceId: 'ev-y-2',
      independenceKey: 'day-2',
      scopeId: 'doll:aria:owner:private',
    });
    const conflict = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'opinion',
      statement: 'Prefer YAML over JSON for configs',
      sourceKind: 'verified_tool_result',
      sourceId: 'ev-conflict-1',
      independenceKey: 'day-3',
      scopeId: 'doll:aria:owner:private',
      polarity: 'contradicts',
    });

    expect(conflict.candidate?.supportStatus).toBe('conflicting');
    const gate = evaluateEvidenceGate(conflict.candidate!);
    expect(gate.passed).toBe(false);
    expect(gate.code).toBe('EVIDENCE_CONFLICTING');

    const res = mgr.experience.approveCandidateEvolution(e1.candidate!.candidateId, { approvedBy: 'owner-1' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('EVIDENCE_CONFLICTING');
  });

  it('supports non-destructive user correction and approval revocation while preserving history (T14)', () => {
    const e1 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'interest',
      statement: 'Uses Vitest with verbose reporter',
      sourceKind: 'verified_tool_result',
      sourceId: 'vt-1',
      independenceKey: 'indep-a',
      scopeId: 'doll:aria:owner:private',
    });
    mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'interest',
      statement: 'Uses Vitest with verbose reporter',
      sourceKind: 'owner_interaction',
      sourceId: 'vt-2',
      independenceKey: 'indep-b',
      scopeId: 'doll:aria:owner:private',
    });

    const approved = mgr.experience.approveCandidateEvolution(e1.candidate!.candidateId, { approvedBy: 'owner-1' });
    expect(approved.ok).toBe(true);
    const beliefId = approved.belief!.id;

    // Revoke approval -> supersedes belief, preserves all evidence rows
    const revoked = mgr.experience.revokeCandidateApproval(e1.candidate!.candidateId, {
      revokedBy: 'owner-1',
      reason: 'Changed preference',
    });
    expect(revoked.ok).toBe(true);
    expect(revoked.candidate?.approvalStatus).toBe('revoked');
    expect(mgr.store.getBelief(beliefId)?.status).toBe('superseded');
    expect(mgr.experience.listEvidenceForCandidate(e1.candidate!.candidateId).length).toBe(2);

    // User correction creates a new owner_correction candidate linked to prior candidate without deleting history
    const corrected = mgr.experience.correctCandidate(e1.candidate!.candidateId, {
      correctedStatement: 'Uses Vitest with compact dot reporter',
      actorId: 'owner-1',
      reason: 'Prefer minimal CI output',
    });
    expect(corrected.ok).toBe(true);
    expect(corrected.previousCandidate?.supportStatus).toBe('corrected');
    expect(corrected.previousCandidate?.correctedByCandidateId).toBe(corrected.correctedCandidate?.candidateId);
    expect(corrected.correctedCandidate?.supportStatus).toBe('supported');
    expect(mgr.experience.listEvidenceForCandidate(e1.candidate!.candidateId).length).toBe(2);

    // Owner-corrected candidate can be approved immediately
    const approvedCorrected = mgr.experience.approveCandidateEvolution(corrected.correctedCandidate!.candidateId, {
      approvedBy: 'owner-1',
    });
    expect(approvedCorrected.ok).toBe(true);
    expect(approvedCorrected.belief?.statement).toBe('Uses Vitest with compact dot reporter');
  });

  it('enforces deterministic action and completion gate contracts', () => {
    expect(
      evaluateActionGate({
        evidenceGatePassed: true,
        policyAllowed: true,
        requiresOwnerApproval: true,
        ownerApproved: false,
      }).passed
    ).toBe(false);
    expect(
      evaluateActionGate({
        evidenceGatePassed: true,
        policyAllowed: true,
        requiresOwnerApproval: true,
        ownerApproved: true,
      }).passed
    ).toBe(true);

    expect(evaluateCompletionGate({ hasVerifiedReceipt: false, outcome: 'completed' }).passed).toBe(false);
    expect(evaluateCompletionGate({ hasVerifiedReceipt: true, outcome: 'uncertain' }).passed).toBe(false);
    expect(evaluateCompletionGate({ hasVerifiedReceipt: true, outcome: 'completed' }).passed).toBe(true);
  });
});
