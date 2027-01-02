// src/modules/dolls/types.ts
// Contracts & Types for the Single-Harness Autonomous Identity Subsystem (Dolls)

export type DriveId = 'curiosity' | 'care' | 'craft' | 'order';

export type DollActivity =
  | 'resting'
  | 'observing'
  | 'exploring'
  | 'crafting'
  | 'waiting_user'
  | 'conversing';

export type ExpressionIntensity = 'low' | 'medium' | 'full';

export type BeliefCategory = 'value' | 'interest' | 'habit' | 'opinion' | 'relationship' | 'craft';
export type BeliefStatus = 'candidate' | 'active' | 'superseded' | 'pending_hitl';

export interface NonNegotiablePrinciple {
  id: string;
  statement: string;
  locked: true;
}

export interface DollAnchor {
  name: string;
  archetype: string;
  voiceStyle: string;
  userRelation: string;
  nonNegotiablePrinciples: NonNegotiablePrinciple[];
}

export interface TraitVector {
  warmth: number;
  directness: number;
  curiosity: number;
  playfulness: number;
  initiative: number;
}

export interface BeliefAtom {
  id: string;
  dollId: string;
  category: BeliefCategory;
  statement: string;
  confidence: number;
  evidenceCount: number;
  origin: 'seed' | 'evolved';
  status: BeliefStatus;
  createdAt: string;
  updatedAt: string;
}

export interface DriveConfig {
  enabled: boolean;
  weight: number;
  cooldownMinutes: number;
  lastTriggeredAt?: string | null;
}

export interface DollAutonomyPolicy {
  heartbeatIntervalMinutes: number;
  quietHoursEnabled?: boolean;
  quietHours: { start: number; end: number };
  maxDailyAutonomousRuns: number;
  dailyTokenBudget: number;
  maxUnansweredPings: number;
  timezone?: string | null;
  allowedTools: string[];
}

export interface DollAutonomyPatch {
  heartbeatIntervalMinutes?: number;
  quietHoursEnabled?: boolean;
  quietHours?: { start: number; end: number };
  maxDailyAutonomousRuns?: number;
  dailyTokenBudget?: number;
  maxUnansweredPings?: number;
  timezone?: string | null;
}

export type DollExpressionState =
  | 'idle'
  | 'working'
  | 'observing'
  | 'awaiting'
  | 'sweating'
  | 'success'
  | 'resting';

export type DollInteractionDensity = 'quiet' | 'milestone' | 'expressive';

export interface DollStickerEntry {
  state: DollExpressionState;
  label: string;
  emoji: string;
  png: string;
  webp: string;
  fallbackState?: DollExpressionState;
}

export interface DollStickerManifest {
  packId: string;
  dollId: string;
  version: number;
  transparent: boolean;
  size: number;
  webBasePath: string;
  stickers: Record<DollExpressionState, DollStickerEntry>;
}

export interface DollExpressionResolution {
  state: DollExpressionState;
  moodLabel: string;
  badgeEmoji: string;
  statusText: string;
  isMilestone: boolean;
  isCritical: boolean;
  priority: number;
}

export type DollPlatform = 'telegram' | 'slack' | 'discord';

export interface DollPlatformChannelPolicy {
  density?: DollInteractionDensity;
  sendStickers?: boolean;
  quietHours?: { start: number; end: number } | null;
}

export interface DollChannelConfig {
  mode: 'shared' | 'dedicated';
  dedicatedPlatform?: 'telegram' | null;
  botTokenEnvKey?: string | null;
  allowedChatIds?: string[];
  interactionDensity?: DollInteractionDensity;
  stickerCooldownMs?: number;
  sendStickers?: boolean;
  /** Optional proactive heartbeat delivery target (e.g. 'telegram', 'discord', 'slack:C123', 'all'). */
  proactiveTarget?: string | null;
  /** Optional per-platform overrides for density, sticker/card dispatch, and quiet hours. */
  perPlatform?: Partial<Record<DollPlatform, DollPlatformChannelPolicy>>;
}

export interface DollIdentityGenome {
  id: string;
  version: number;
  enabled: boolean;
  anchor: DollAnchor;
  traits: TraitVector;
  drives: Record<DriveId, DriveConfig>;
  autonomy: DollAutonomyPolicy;
  channel: DollChannelConfig;
  createdAt: string;
  updatedAt: string;
}

export type DollIntentionStatus = 'active' | 'completed' | 'blocked' | 'cancelled';
export interface DollIntention {
  id: string;
  dollId: string;
  driveId: DriveId;
  focus: string;
  status: DollIntentionStatus;
  checkpoint: string;
  nextAction: string;
  lastAttemptSummary?: string;
  attempts: number;
  steps?: number;
  nextEligibleAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DollInnerState {
  dollId: string;
  activity: DollActivity;
  mood: string;
  energy: number;
  curiosityLevel: number;
  attachment: number;
  currentFocus: string | null;
  lastInteractionAt: string | null;
  lastHeartbeatAt: string | null;
  lastStateUpdateAt?: string | null;
  lastEvolutionAt?: string | null;
  unansweredPingCount: number;
  dailyRunsUsed: number;
  dailyTokensUsed: number;
  usageDateKey: string;
}

export type DollJournalKind = 'reflection' | 'discovery' | 'craft' | 'care' | 'evolution';

export type DollSanctuaryEvent =
  | 'sanctuary_chat'
  | 'emote'
  | 'rest'
  | 'tend_pond'
  | 'craft_relic'
  | 'rollout_feedback';

export interface DollInteractRequest {
  event: DollSanctuaryEvent;
  sourceId: string;
  summary?: string;
  metadata?: Record<string, unknown>;
}

export interface DollInteractResult {
  applied: boolean;
  deduplicated: boolean;
  skippedReason?: string;
  dollId: string;
  event: DollSanctuaryEvent;
  sourceId: string;
  deltas: { energy: number; attachment: number; curiosity: number };
  state: DollInnerState;
  journalEntry?: DollJournalEntry;
}

export interface DollJournalEntry {
  id: string;
  dollId: string;
  driveId: string;
  kind: DollJournalKind;
  summary: string;
  artifacts: string[];
  sharedWithUser: boolean;
  createdAt: string;
}

export interface DollMountState {
  mountedDollId: string | null;
  mountEpoch: number;
  ambiguous: boolean;
  ambiguousCandidateIds: string[];
  updatedAt: string;
}

export interface DollHeartbeatLease {
  dollId: string;
  leaseId: string;
  generation: number;
  mountEpoch: number;
  expiresAt: number;
}

export type ProactiveOutboxStatus =
  | 'pending'
  | 'sent'
  | 'confirmed'
  | 'definitively_rejected'
  | 'uncertain';

export interface DollProactiveOutboxEntry {
  operationKey: string;
  dollId: string;
  mountEpoch: number;
  leaseGeneration: number;
  driveId: string;
  channelMode: 'shared' | 'dedicated';
  target: string;
  message: string;
  status: ProactiveOutboxStatus;
  providerMessageId: string | null;
  errorCode: string | null;
  errorDetail: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DollEventRecord {
  seq: number;
  eventKey: string | null;
  dollId: string;
  mountEpoch: number;
  eventType: string;
  sourceClass: string;
  payloadJson: string;
  createdAt: string;
}

export interface DollIdentitySnapshot {
  id: string;
  dollId: string;
  version: number;
  genomeJson: string;
  beliefsJson?: string | null;
  reason: string;
  approvedBy: string;
  createdAt: string;
}

export interface DollIdentityProjectionContext {
  profileId?: string;
  isChar?: boolean;
  isAutonomousDoll?: boolean;
  iteration?: number;
  identityTokenBudget?: number;
}

export interface DriveContext {
  genome: DollIdentityGenome;
  state: DollInnerState;
  beliefs: BeliefAtom[];
  recentJournal: DollJournalEntry[];
  now: Date;
  workspaceDir: string;
  idleHours: number;
}

export interface DriveCandidate {
  driveId: DriveId;
  urgency: number; // 0..1
  focus: string;
  reason: string;
  journalKind: DollJournalKind;
}

export interface DrivePlugin {
  id: DriveId;
  label: string;
  allowedTools: string[];
  evaluate(ctx: DriveContext): DriveCandidate | null;
  buildPrompt(candidate: DriveCandidate, ctx: DriveContext): string;
}

export interface HeartbeatRunnerLike {
  run: (
    session: any,
    input: string,
    history?: any[]
  ) => Promise<{ output?: string; stats?: { tokens?: number; apiCalls?: number }; error?: any; interrupted?: boolean; isAborted?: boolean; isSafetyRefusal?: boolean; isLoopBreaker?: boolean }>;
}

export interface HeartbeatResult {
  executed: boolean;
  dryRun?: boolean;
  skippedReason?: string;
  dollId?: string;
  selectedDrive?: DriveId;
  urgency?: number;
  score?: number;
  focus?: string;
  prompt?: string;
  workspaceDir?: string;
  tokensUsed?: number;
  journalEntry?: DollJournalEntry;
  sharedWithUser?: boolean;
  outboxStatus?: ProactiveOutboxStatus;
  leaseGeneration?: number;
  mountEpoch?: number;
  output?: string;
  intention?: DollIntention;
  failed?: boolean;
}

export interface EvolutionCycleResult {
  evolved: boolean;
  skippedReason?: string;
  dollId: string;
  fromVersion: number;
  toVersion: number;
  appliedTraitDeltas: Partial<TraitVector>;
  promotedBeliefs: BeliefAtom[];
  snapshotId?: string;
}
