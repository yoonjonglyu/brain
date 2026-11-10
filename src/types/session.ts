// src/types/session.ts
// Brain Agent Session, Profile, and Context Interfaces

export interface RuntimeOptions {
  maxIterations?: number;
  streamEnabled?: boolean;
  timeoutMs?: number;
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

export interface SessionContext {
  role?: string;
  template?: string;
  defaultSkill?: string;
  standardSkills?: string[];
  tools?: string[];
  skills?: string[];
  model?: string;
  activeModel?: string;
  activeTask?: boolean;
  guidance?: string;
  runtime?: RuntimeOptions;
  layer?: ContextLayer;
  [key: string]: any;
}

export interface AgentProfile {
  profileId: string;
  name: string;
  aliases?: string[];
  priority?: number;
  isDefault?: boolean;
  role?: string; // legacy alias for profileId
  instruction?: string;
  context?: string;
  constraints?: string[];
  traits?: {
    tone?: string;
    language?: string;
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
  character?: {
    greeting?: string;
    scenario?: string;
    examples?: string[];
    mood?: string;
    affinity?: number;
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
  includeLtm: boolean;
  includeCache: boolean;
  historyLimit: number;
  softBudget: number;
  reason?: string;
}

export interface ConversationHistoryItem {
  turn?: number;
  input?: string;
  output?: string;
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

