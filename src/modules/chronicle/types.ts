// src/modules/chronicle/types.ts
// Contracts for Agent Autobiographical Chronicle & Self-Reflection Journal

export interface ChronicleEpisode {
  id: string;
  timestamp: string;
  event: string;              // 사건/작업/대화 내용
  outcome?: string;           // 수행 결과 / 산출물 요약
  roleUsed?: string;          // 당시 착용했던 역할 (developer, architect 등)
  significance?: 'milestone' | 'general';
  tags?: string[];
}

export interface AgentChronicleData {
  agentId: string;
  episodes: ChronicleEpisode[];
  lastReflectedAt: string;
}

export interface ReflectionInput {
  taskPrompt: string;
  output: string;
  success?: boolean;
  roleUsed?: string;
  metadata?: Record<string, any>;
}

