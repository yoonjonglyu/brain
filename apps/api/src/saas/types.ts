// apps/agent-backend/src/types.ts
// Production AI Agent Backend Server Types & Interfaces

export type TenantTier = 'free' | 'pro' | 'enterprise';

export interface TenantRateLimits {
  requestsPerMinute: number;
  maxConcurrentJobs: number;
}

export interface TenantQuotas {
  monthlyTokens: number;
  usedTokens: number;
  maxDailyRequests?: number;
}

export interface Tenant {
  tenantId: string;
  name: string;
  tier: TenantTier;
  rateLimits: TenantRateLimits;
  quotas: TenantQuotas;
  metadata?: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export interface ApiKeyRecord {
  keyId: string;
  tenantId: string;
  hashedKey: string;
  prefix: string; // e.g. "bk_live_abc..."
  label: string;
  scopes: string[]; // e.g. ["chat", "jobs:write", "admin"]
  expiresAt: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface TenantContext {
  tenant: Tenant;
  apiKey?: ApiKeyRecord;
  isDevBypass: boolean;
  isAdmin?: boolean;
}

export type JobStatus =
  | 'queued'
  | 'running'
  | 'streaming'
  | 'awaiting_approval'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'uncertain';

export interface JobProgress {
  iteration: number;
  phase: string;
  thought?: string;
  toolCall?: {
    tool: string;
    args: Record<string, any>;
  };
  toolResult?: {
    tool: string;
    summary?: string;
    success?: boolean;
  };
  lastUpdate: string;
}

export interface JobResult {
  output: string;
  attachments?: any[];
  stats?: {
    iterations: number;
    apiCalls: number;
    tokens: number;
    durationMs: number;
  };
  error?: string;
}

export interface JobInterrupt {
  interruptId: string;
  payload: any;
  output?: string;
  requiresConfirmation: boolean;
  timestamp: string;
}

export interface AgentJob {
  id: string;
  tenantId: string;
  sessionId: string;
  profileId: string;
  prompt: string;
  status: JobStatus;
  progress: JobProgress;
  result: JobResult | null;
  interrupt: JobInterrupt | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  revision?: number;
  metadata?: Record<string, any>;
}

export interface JobEvent {
  jobId: string;
  type:
    | 'job:queued'
    | 'job:started'
    | 'job:thought'
    | 'job:tool_call'
    | 'job:tool_result'
    | 'job:approval_required'
    | 'job:resumed'
    | 'job:completed'
    | 'job:failed'
    | 'job:cancelled';
  payload: any;
  timestamp: string;
}

export type SpanType = 'llm' | 'tool' | 'sandbox' | 'context' | 'agent_turn';

export interface Span {
  spanId: string;
  parentSpanId?: string;
  name: string;
  type: SpanType;
  startTime: number;
  endTime?: number;
  durationMs?: number;
  attributes: Record<string, any>;
  status: 'ok' | 'error';
  errorMessage?: string;
}

export interface Trace {
  traceId: string;
  tenantId: string;
  sessionId: string;
  jobId?: string;
  rootSpanName: string;
  startTime: number;
  endTime?: number;
  durationMs?: number;
  spans: Span[];
  totalTokens: number;
  estimatedCostUsd: number;
  status: 'running' | 'completed' | 'error';
}

export interface WsClientMessage {
  action: 'chat' | 'subscribe' | 'approve' | 'reject' | 'cancel' | 'ping';
  jobId?: string;
  sessionId?: string;
  profileId?: string;
  prompt?: string;
  interruptId?: string;
  reason?: string;
  token?: string;
}

export interface WsServerMessage {
  event:
    | 'job:queued'
    | 'job:started'
    | 'job:thought'
    | 'job:tool_call'
    | 'job:tool_result'
    | 'job:approval_required'
    | 'job:resumed'
    | 'job:completed'
    | 'job:failed'
    | 'job:cancelled'
    | 'error'
    | 'pong';
  jobId?: string;
  data?: any;
  timestamp: string;
}
