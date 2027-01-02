// apps/yongyeon/src/contracts/api-contracts.d.ts
// Frozen UI-independent API contracts for React 19 + asharyu-design-react clients
// (Yongyeon /mobile PWA, Work Studio, Play/Live HUD overlays).

export type BridgeMode = 'brain-api' | 'local-db-mirror' | 'standalone';

export type EntityProvenance =
  | 'brain-bot-role'
  | 'brain-session'
  | 'brain-profile'
  | 'external-peer'
  | 'world-local';

export type BriefingEventSource =
  | 'brain-api'
  | 'brain-doll'
  | 'brain-proactive'
  | 'world-local';

export interface BridgeStatusSummary {
  mode: BridgeMode;
  apiUrl: string;
  hasToken: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
  dollMounted: boolean;
  botRoleCount: number;
  companionEnabled: boolean;
}

export interface MobileBudgetSummary {
  dailyTokenLimit: number | null;
  dailyTokensUsed: number;
  dailyRunLimit: number | null;
  dailyRunsUsed: number;
}

export interface MobileQueueSummary {
  queued: number;
  needsApproval: number;
  running: number;
  paused: number;
  totalActive: number;
}

export interface MobileBotConnection {
  channel: string;
  status: string;
  health: {
    connectionId: string;
    platform: string;
    status: string;
    healthy: boolean;
    consecutiveFailures: number;
    lastError: string | null;
    rateLimitUntil: string | null;
  } | null;
}

export interface MobileBotEntry {
  id: string;
  name: string;
  displayName: string;
  provenance: EntityProvenance | 'brain-doll';
  status: string;
  mood?: string | null;
  energy?: number | null;
  currentFocus?: string | null;
  audienceKind?: string;
  allowedTools?: string[];
  budget: MobileBudgetSummary | null;
  connections: MobileBotConnection[];
  queue: MobileQueueSummary;
}

export interface MobileBriefingEvent {
  id: string;
  botId: string;
  kind: 'agent_activity' | 'doll_activity' | 'proactive' | 'budget' | 'turn_completed' | 'journal' | 'task' | 'chat' | 'dispatch' | string;
  status: string;
  summary: string;
  source: BriefingEventSource | string;
  provenance: EntityProvenance | 'brain-doll' | 'brain-proactive' | string;
  createdAt: string | null;
}

export interface MobileActiveTask {
  itemId: string;
  botId: string;
  mode: 'task' | 'chat';
  runtime: 'brain-session' | 'company-queue';
  status: string;
  summary: string;
  startedAt: string;
}

export interface MobileCompanionConfig {
  enabled: boolean;
  incognitoDefault: boolean;
  recallCuesEnabled: boolean;
  conversationalHeartbeat: boolean;
  cadenceAdaptive: boolean;
  openingStyle: string;
  liveBindDoll: boolean;
  collapseToolLogsInUi: boolean;
}

export interface MobileCompanionResponse {
  ok: boolean;
  available?: boolean;
  offline?: boolean;
  companion: MobileCompanionConfig | null;
  statusCode?: number;
  error?: string;
}

export interface MobileBriefingResponse {
  ok: true;
  bridgeMode: BridgeMode;
  bridge: BridgeStatusSummary;
  bots: MobileBotEntry[];
  events: MobileBriefingEvent[];
  budgets: {
    botBudgets: {
      globalDailyLimit: number | null;
      globalDailyUsed: number;
      roles: Array<MobileBudgetSummary & { botId: string }>;
    } | null;
    aria: MobileBudgetSummary | null;
  };
  activeTasks: MobileActiveTask[];
  approvals: {
    handover: Array<Record<string, unknown>>;
    companyPending: Array<Record<string, unknown>>;
    worldGates: Array<Record<string, unknown>>;
  };
  companion: MobileCompanionConfig | null;
}

export interface MobileDispatchRequest {
  targetId?: string;
  mode: 'chat' | 'task';
  text: string;
  sessionId?: string;
  incognito?: boolean;
  runtime?: 'brain';
  kind?: string;
  priority?: number;
  context?: Record<string, unknown>;
}

export interface MobileDispatchResponse {
  ok: boolean;
  itemId: string;
  targetId: string;
  mode: 'chat' | 'task';
  runtime?: 'brain-session' | 'company-queue';
  source?: string;
  sessionId?: string;
  status?: string;
  reply?: string;
  expression?: string;
  incognito?: boolean;
  offline?: boolean;
  isAborted?: boolean;
  task?: Record<string, unknown>;
  error?: string;
}

export interface MobileCancelResponse {
  ok: boolean;
  itemId: string;
  runtime?: 'brain-session' | 'company-queue';
  status?: string;
  task?: Record<string, unknown>;
  code?: string;
  error?: string;
}

export type MobileSseEventName =
  | 'state'
  | 'briefing_event'
  | 'company'
  | 'handover'
  | 'companion'
  | 'voice_status';

export type OfficeTaskStatus =
  | 'queued'
  | 'running'
  | 'needs_input'
  | 'succeeded'
  | 'failed'
  | 'unknown';

export interface OfficeBotRoleProjection {
  id: string;
  name: string;
  status: string;
  liveStatus: 'offline' | 'paused' | 'degraded' | 'idle' | 'waiting' | 'working' | 'collaborating' | string;
  audienceKind: string;
  allowedToolsCount: number;
  zoneId: string | null;
  healthy: boolean | null;
  bindingsCount: number;
  budget: MobileBudgetSummary | null;
  provenance: 'brain-bot-role';
}

export interface OfficeProjectionResponse {
  generatedAt: string;
  bridgeMode: BridgeMode;
  lastSyncedAt: string | null;
  syncAgeSec: number | null;
  stale: boolean;
  hasLiveOverview: boolean;
  runtime: { version: string; uptimeSec: number; skillsCount: number } | null;
  tasks: Array<{ id: string; title: string; status: OfficeTaskStatus; updatedAt: string | null }>;
  crons: Array<{ id: string; title: string; cron: string; status: string; failureStreak: number; error: string | null }>;
  routineCards: Array<Record<string, unknown>>;
  sessions: Array<{ sessionId: string; channel: string; profileId: string; turnCount: number; hasInterrupt: boolean; updatedAt: string | null }>;
  decision: {
    totalDecisions: number;
    bySource: Record<string, number>;
    byGateTier: Record<string, number>;
    brierScore: number | null;
    ece: number | null;
    estimatedTokensSaved: number;
    avgLatencyMs: number | null;
  } | null;
  peers: Array<Record<string, unknown>>;
  botRoles: OfficeBotRoleProjection[];
  botBudgets: MobileBriefingResponse['budgets']['botBudgets'];
  proactiveOutbox: Array<Record<string, unknown>>;
  companion: MobileCompanionConfig | { enabled: boolean; openingStyle: string; incognitoDefault: boolean } | null;
  pendingApprovalsCount: number;
  relics: Array<{ id: string; title: string; zoneId: string; summary: string }>;
  beliefs: Array<Record<string, unknown>>;
  recentJournal: Array<Record<string, unknown>>;
  drives: Array<Record<string, unknown>>;
  dollState: Record<string, unknown> | null;
  zones: Record<string, { id: string; name: string; trustTier: string; entityCount: number; objectCount: number }>;
  company: Record<string, unknown> | null;
  agentVisuals: Record<string, unknown>;
}

export interface VoiceStatusResponse {
  ok: true;
  providerSource: 'brain-api' | 'yongyeon-local';
  localFallback?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface VoiceTtsRequest {
  text: string;
  lang?: 'en' | 'ko';
  voice?: string;
  emotion?: string;
  rate?: number;
  pitch?: number;
  preferLocal?: boolean;
}
