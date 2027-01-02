// tests/harness/dolls-r7-experience.test.ts
// Dolls R7 (D-07 / T14) regression tests:
// - Typed evidence provenance: exact sourceId replay & same-independenceKey retries do NOT inflate confidence
// - Untrusted provenance (model_inference / external_audience) cannot satisfy evidence gate
// - Conflicting independent evidence blocks promotion (EVIDENCE_CONFLICTING)
// - User-approved evolution creates snapshot & promotes active belief
// - Non-destructive user correction & approval revocation preserve full evidence history
// - Deterministic methodology gate contracts (evidence / action / completion gates)

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

function withFixture(fn: (mgr: DollManager) => void) {
  const dbPath = createTempDbPath();
  const mgr = new DollManager(dbPath);
  mgr.initDefaultDoll({ id: 'aria', name: 'Aria' });
  try {
    fn(mgr);
  } finally {
    mgr.store.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  }
}

async function runTests() {
  console.log('🧪 [Dolls R7 Suite] Verifying Verified Experience, Typed Evidence & Methodology Gates (T14)...\n');

  withFixture((mgr) => {
    const rUntrusted1 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'model_inference',
      sourceId: 'llm-guess-1',
      independenceKey: 'run-llm-1',
      scopeId: 'doll:aria:owner:private',
    });
    assert.strictEqual(rUntrusted1.ok, true);
    assert.strictEqual(rUntrusted1.trustedProvenance, false);
    assert.strictEqual(rUntrusted1.countedAsIndependent, false);
    assert.strictEqual(rUntrusted1.candidate?.independentSupportCount, 0);

    const rUntrusted2 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'external_audience',
      sourceId: 'ext-msg-1',
      independenceKey: 'ext-user-9',
      scopeId: 'doll:aria:role:community',
    });
    assert.strictEqual(rUntrusted2.countedAsIndependent, false);
    assert.strictEqual(rUntrusted2.candidate?.independentSupportCount, 0);

    const blockedUntrusted = mgr.experience.approveCandidateEvolution(rUntrusted1.candidate!.candidateId, {
      approvedBy: 'owner-1',
    });
    assert.strictEqual(blockedUntrusted.ok, false);
    assert.strictEqual(blockedUntrusted.code, 'EVIDENCE_INSUFFICIENT_OR_UNKNOWN');

    const rTrusted1 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'verified_tool_result',
      sourceId: 'run-1:receipt-1',
      independenceKey: 'session-1',
      scopeId: 'doll:aria:owner:private',
    });
    assert.strictEqual(rTrusted1.countedAsIndependent, true);
    assert.strictEqual(rTrusted1.candidate?.independentSupportCount, 1);

    const rReplay = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'verified_tool_result',
      sourceId: 'run-1:receipt-1',
      independenceKey: 'session-1',
      scopeId: 'doll:aria:owner:private',
    });
    assert.strictEqual(rReplay.deduplicated, true);
    assert.strictEqual(rReplay.candidate?.independentSupportCount, 1);

    const rSameIndep = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'verified_tool_result',
      sourceId: 'run-1:receipt-1-retry',
      independenceKey: 'session-1',
      scopeId: 'doll:aria:owner:private',
    });
    assert.strictEqual(rSameIndep.inserted, true);
    assert.strictEqual(rSameIndep.countedAsIndependent, false);
    assert.strictEqual(rSameIndep.candidate?.independentSupportCount, 1);

    const rTrusted2 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'habit',
      statement: 'Owner prefers terse bullet reports',
      sourceKind: 'owner_interaction',
      sourceId: 'owner-msg-2',
      independenceKey: 'session-2',
      scopeId: 'doll:aria:owner:private',
    });
    assert.strictEqual(rTrusted2.countedAsIndependent, true);
    assert.strictEqual(rTrusted2.candidate?.independentSupportCount, 2);
    assert.strictEqual(rTrusted2.candidate?.supportStatus, 'supported');

    const approved = mgr.experience.approveCandidateEvolution(rTrusted2.candidate!.candidateId, {
      approvedBy: 'owner-1',
      reason: 'Verified across two independent sessions',
    });
    assert.strictEqual(approved.ok, true);
    assert.strictEqual(approved.belief?.status, 'active');
    assert.ok(mgr.store.listSnapshots('aria').length >= 1);
    console.log('  ✅ 1. replay, retry & untrusted provenance blocking verified (T14)');
  });

  withFixture((mgr) => {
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

    assert.strictEqual(conflict.candidate?.supportStatus, 'conflicting');
    const gate = evaluateEvidenceGate(conflict.candidate!);
    assert.strictEqual(gate.passed, false);
    assert.strictEqual(gate.code, 'EVIDENCE_CONFLICTING');

    const res = mgr.experience.approveCandidateEvolution(e1.candidate!.candidateId, { approvedBy: 'owner-1' });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.code, 'EVIDENCE_CONFLICTING');
    console.log('  ✅ 2. conflicting independent evidence blocks promotion');
  });

  withFixture((mgr) => {
    const e1 = mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'interest',
      statement: 'Uses Node test runner with concise output',
      sourceKind: 'verified_tool_result',
      sourceId: 'vt-1',
      independenceKey: 'indep-a',
      scopeId: 'doll:aria:owner:private',
    });
    mgr.experience.recordTypedEvidence({
      dollId: 'aria',
      category: 'interest',
      statement: 'Uses Node test runner with concise output',
      sourceKind: 'owner_interaction',
      sourceId: 'vt-2',
      independenceKey: 'indep-b',
      scopeId: 'doll:aria:owner:private',
    });

    const approved = mgr.experience.approveCandidateEvolution(e1.candidate!.candidateId, { approvedBy: 'owner-1' });
    assert.strictEqual(approved.ok, true);
    const beliefId = approved.belief!.id;

    const revoked = mgr.experience.revokeCandidateApproval(e1.candidate!.candidateId, {
      revokedBy: 'owner-1',
      reason: 'Changed preference',
    });
    assert.strictEqual(revoked.ok, true);
    assert.strictEqual(revoked.candidate?.approvalStatus, 'revoked');
    assert.strictEqual(mgr.store.getBelief(beliefId)?.status, 'superseded');
    assert.strictEqual(mgr.experience.listEvidenceForCandidate(e1.candidate!.candidateId).length, 2);

    const corrected = mgr.experience.correctCandidate(e1.candidate!.candidateId, {
      correctedStatement: 'Uses Node test runner with TAP output',
      actorId: 'owner-1',
      reason: 'Prefer minimal CI output',
    });
    assert.strictEqual(corrected.ok, true);
    assert.strictEqual(corrected.previousCandidate?.supportStatus, 'corrected');
    assert.strictEqual(corrected.previousCandidate?.correctedByCandidateId, corrected.correctedCandidate?.candidateId);
    assert.strictEqual(corrected.correctedCandidate?.supportStatus, 'supported');
    assert.strictEqual(mgr.experience.listEvidenceForCandidate(e1.candidate!.candidateId).length, 2);

    const approvedCorrected = mgr.experience.approveCandidateEvolution(corrected.correctedCandidate!.candidateId, {
      approvedBy: 'owner-1',
    });
    assert.strictEqual(approvedCorrected.ok, true);
    assert.strictEqual(approvedCorrected.belief?.statement, 'Uses Node test runner with TAP output');
    console.log('  ✅ 3. non-destructive correction & approval revocation verified (T14)');
  });

  assert.strictEqual(
    evaluateActionGate({
      evidenceGatePassed: true,
      policyAllowed: true,
      requiresOwnerApproval: true,
      ownerApproved: false,
    }).passed,
    false
  );
  assert.strictEqual(
    evaluateActionGate({
      evidenceGatePassed: true,
      policyAllowed: true,
      requiresOwnerApproval: true,
      ownerApproved: true,
    }).passed,
    true
  );

  assert.strictEqual(evaluateCompletionGate({ hasVerifiedReceipt: false, outcome: 'completed' }).passed, false);
  assert.strictEqual(evaluateCompletionGate({ hasVerifiedReceipt: true, outcome: 'uncertain' }).passed, false);
  assert.strictEqual(evaluateCompletionGate({ hasVerifiedReceipt: true, outcome: 'completed' }).passed, true);
  console.log('  ✅ 4. deterministic action & completion gate contracts verified');

  console.log('\n🎉 All Dolls R7 verified experience tests passed!');
}

runTests().catch((err) => {
  console.error('❌ Dolls R7 test failed:', err);
  process.exit(1);
});
