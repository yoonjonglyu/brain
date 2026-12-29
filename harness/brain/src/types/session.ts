// src/types/session.ts
// Brain Agent Session, Profile, and Context Interfaces

export interface RuntimeOptions {
  maxIterations?: number;
  streamEnabled?: boolean;
  timeoutMs?: number;
  temperature?: number;
}

export interface ProactivePolicy {
  quietHours?: { start: number; end: number };
  minCooldownHours?: number;
  maxDailyPings?: number;
  deliverTarget?: string;
  enableVoiceSynthesis?: boolean;
  maxUnansweredPings?: number;
}

export interface MemoryPolicy {
  scopeId?: string;
  readScopes?: string[];
  writeScope?: string;
  enableConsolidation?: boolean;
  enablePresence?: boolean;
  enableProactive?: boolean;
  enableAutoRecall?: boolean;
  enableCrossChannelContinuity?: boolean;
  proactive?: ProactivePolicy;
}

export interface WorkingMemory {
  item?: string[];
  plan?: string[];
  scratchpad?: string;
  [key: string]: any;
}

export interface ContextLayer {
  working_memory?: WorkingMemory;
  [key: string]: any;
}

export interface LedgerEntity {
  key: string;
  namespace: string;
  id?: string;
  label?: string;
  status?: string;
  attributes: Record<string, string | number | boolean>;
  lastTool: string;
  updatedTurn: number;
  updatedAt: string;
}

export interface LedgerAction {
  turn: number;
  tool: string;
  ok: boolean;
  target?: string;
  summary: string;
  requestId?: string;
}

export interface SessionLedger {
  entities: Record<string, LedgerEntity>;
  recentActions: LedgerAction[];
  pinnedFacts: string[];
}

export interface SessionContext {
  /** Session UI language; unset inherits channel or configured default. */
  locale?: 'en' | 'ko';
  /** Explicit conversational response preference; never inferred from UI locale. */
  responseLocale?: 'en' | 'ko';
  role?: string;
  template?: string;
  defaultSkill?: string;
  standardSkills?: string[];
  tools?: string[];
  skills?: string[];
  model?: string;
  activeModel?: string;
  /** Explicit manual model selection; default/profile and pipeline worker assignments are not pins. */
  modelPinExplicit?: boolean;
  activeTask?: boolean;
  guidance?: string;
  runtime?: RuntimeOptions;
  layer?: ContextLayer;
  ledger?: SessionLedger;
  [key: string]: any;
}

export interface AgentProfile {
  profileId: string;
  name: string;
  version?: string;
  aliases?: string[];
  priority?: number;
  isDefault?: boolean;
  role?: string; // legacy alias for profileId
  instruction?: string;
  context?: string;
  constraints?: string[];
  traits?: {
    tone?: string;
    thinkingStyle?: string;
    [key: string]: any;
  };
  guards?: string[];
  defaultSkill?: string;
  standardSkills?: string[];
  tools?: string[];
  skills?: string[];
  defaultTemplate?: string;
  description?: string;
  category?: 'persona' | 'engineering' | 'system' | 'general' | string;
  isConversational?: boolean;
  historyLimit?: number;
  softLanding?: string;
  runtime?: RuntimeOptions;
  maxIterations?: number;
  streamEnabled?: boolean;
  memoryPolicy?: MemoryPolicy;
  character?: {
    greeting?: string;
    scenario?: string;
    examples?: string[];
    mood?: string;
    affinity?: number;
    avatar?: string;
    [key: string]: any;
  };
}

export interface ContextPlan {
  tier: number; // 0 (micro), 1 (focused), 2 (agentic)
  name: 'micro' | 'focused' | 'agentic';
  activeSkill: any | null;
  activeSkills: string[];
  inactiveSkills: string[];
  includeTemplate: boolean;
  includePullCatalog?: boolean;
  includeLtm: boolean;
  includeCache: boolean;
  historyLimit: number;
  softBudget: number;
  reason?: string;
}

export interface HistoryToolMeta {
  skill: string;
  skillName: string;
  args?: string;
  status: 'success' | 'error';
  summary: string;
  decayed?: boolean;
  offloadedRef?: string;
  hydrated?: boolean;
}

export interface HistorySummaryMeta {
  count: number;
  text: string;
}

export type TurnFeedbackPayload =
  | {
      kind: 'tool_feedback';
      toolResults: any[];
      originalGoal?: string;
      warningNote?: string;
      maxOutputChars?: number;
    }
  | { kind: 'system_feedback'; subtype: 'schema_violation'; error: unknown; brokenOutput?: string }
  | { kind: 'system_feedback'; subtype: 'no_action' | 'partial_received' }
  | { kind: 'system_feedback'; subtype: 'error_retry'; errorResponse: unknown }
  | { kind: 'system_feedback'; subtype: 'harness_interception'; breachReason: string; brokenOutput: string }
  | {
      kind: 'system_feedback';
      subtype: 'methodology_gate';
      touchedFiles: string[];
      reason: string;
      suggestedCheck?: string;
    }
  | { kind: 'step_execution'; step: { id: string | number; description: string; goal?: string } }
  | { kind: 'verification_request'; originalTask: string; workerSummary: string; totalStepsExecuted: number };

export type TurnInput = string | TurnFeedbackPayload;

export interface ConversationHistoryItem {
  turn?: number;
  kind?: 'chat' | 'tool_observation' | 'summary';
  input?: string;
  output?: string;
  toolMeta?: HistoryToolMeta;
  summaryMeta?: HistorySummaryMeta;
  timestamp?: string;
  [key: string]: any;
}

export interface Session {
  sessionId: string;
  profile?: AgentProfile;
  profileHistories?: Record<string, ConversationHistoryItem[]>;
  context: SessionContext;
  history: ConversationHistoryItem[];
  interrupted?: any;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: any;
}
