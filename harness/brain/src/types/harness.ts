// src/types/harness.ts
// Google Research Harness² 8 Components, Domain Library & Lesson Interfaces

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
  c1_prompt: string;
  c2_guards: string[];
  c3_memory: Record<string, any>;
  c4_skills: string[];
  c5_tool_guidance: string;
  c6_scripts: string[];
  c7_subagents: string[];
  c8_plugins: string[];
  metadata: Record<string, any>;
  toSystemPromptSection(): string;
}
