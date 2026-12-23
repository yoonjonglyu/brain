// src/modules/chronicle/types.ts
// Contracts for Agent Autobiographical Chronicle & Self-Reflection Journal

export interface ChronicleEpisode {
  id: string;
  timestamp: string;
  event: string;              // Event, task, or conversation content
  outcome?: string;           // Execution result / output summary
  roleUsed?: string;          // Active role worn at the time (developer, architect, etc.)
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
