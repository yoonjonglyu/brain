// src/kernel/contracts/self-awareness.ts
// Pure Layer-0 contracts for Brain self-awareness snapshots, typed effect outcomes,
// and claim-vs-effect mismatch diagnostic events. Zero secrets or raw transcripts allowed.

export type SelfCapabilityAvailability = 'ready' | 'disabled' | 'unavailable' | 'unknown';
export type SelfCapabilityAuthority = 'allowed' | 'approval_required' | 'denied' | 'unknown';

export interface SelfCapabilitySnapshot {
  capabilityId: string;
  runtimeRevision: string;
  configRevision: string;
  scopeRef: string;
  observedAt: string;
  availability: SelfCapabilityAvailability;
  authority: SelfCapabilityAuthority;
  effectiveConfig?: Record<string, string | number | boolean | null>;
  evidenceRefs: string[];
  changePolicyRef?: string;
}

export type EffectOutcomeState =
  | 'not_requested'
  | 'blocked'
  | 'skipped'
  | 'pending'
  | 'accepted'
  | 'confirmed'
  | 'failed'
  | 'uncertain'
  | 'cancelled';

export interface EffectOutcome {
  operationId: string;
  turnId: string;
  idempotencyKey: string;
  capabilityId: string;
  scopeRef: string;
  runtimeRevision: string;
  state: EffectOutcomeState;
  reasonCode?: string;
  observedAt: string;
  evidenceRefs: string[];
}

export interface EffectClaimMismatchPayload {
  operationId: string;
  turnId: string;
  sessionId: string;
  capabilityId: string;
  scopeRef: string;
  effectState: EffectOutcomeState;
  reasonCode?: string;
  summary: string;
  observedAt: string;
}
