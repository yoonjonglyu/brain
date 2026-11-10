// src/types/harness.ts
// Google Research Harness² 8 Components, Domain Library & Lesson Interfaces

export interface HarnessComponents {
  c1_prompt?: string;
  c2_guards?: string[];
  c3_roles?: string[];
  c4_skills?: string[];
  c5_tool_guidance?: string;
  c6_context_window?: number;
  c7_budget?: {
    maxTokens?: number;
    softBudget?: number;
    reserveTokens?: number;
  };
  c8_reflection?: {
    enabled?: boolean;
    domain?: string;
    targetSuccessRate?: number;
  };
}

export interface DomainLesson {
  id: string;
  timestamp: string;
  taskSummary: string;
  success: boolean;
  keyLearnings: string[];
  toolGuidance: string[];
}

export interface DomainRecord {
  domain: string;
  updatedAt: string;
  lessons: DomainLesson[];
}

export interface HarnessSpec {
  id: string;
  version: string;
  parentId: string | null;
  timestamp: string;
  c1_prompt: string;
  c2_guards: string[];
  c3_roles: string[];
  c4_skills: string[];
  c5_tool_guidance: string;
  c6_context_window: number;
  c7_budget: {
    maxTokens: number;
    softBudget: number;
    reserveTokens: number;
  };
  c8_reflection: {
    enabled: boolean;
    domain: string;
    targetSuccessRate: number;
  };
  metadata: Record<string, any>;
  toSystemPromptSection(): string;
}

