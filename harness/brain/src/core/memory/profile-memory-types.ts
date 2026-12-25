// src/core/memory/profile-memory-types.ts
// Pure type contracts extracted from profile-memory.ts

export type MemoryAtomKind = 'fact' | 'preference' | 'commitment' | 'episode' | 'emotion' | 'person';
export type MemoryAtomStatus = 'active' | 'resolved' | 'superseded';

export interface MemoryAtom {
  id: string;
  scopeId: string;
  kind: MemoryAtomKind;
  slotKey?: string;
  content: string;
  status: MemoryAtomStatus;
  supersededBy?: string;
  importance: number; // 1..5
  emotionTag?: string;
  dueAt?: string;
  createdAt: string;
  updatedAt: string;
  lastRecalledAt?: string;
  recallCount: number;
}

export interface UpsertAtomInput {
  scopeId: string;
  kind: MemoryAtomKind;
  slotKey?: string;
  content: string;
  importance?: number;
  emotionTag?: string;
  dueAt?: string;
  status?: MemoryAtomStatus;
}

export interface ProfileEpisode {
  timestamp: string;
  summary: string;
  outcome?: 'success' | 'failure' | 'neutral';
  meta?: Record<string, any>;
}

export interface ProfileRelationalState {
  affinity?: number;
  mood?: string;
  sharedMemories?: string[];
  [key: string]: any;
}

export interface ProfileMemoryRecord {
  profileId: string;
  currentFocus?: string;
  recentBlocker?: string;
  lastCompletedTask?: string;
  currentScene?: string;
  episodes: ProfileEpisode[];
  relational?: ProfileRelationalState;
  userFacts?: Record<string, any>;
  archivedRollups?: string[];
  updatedAt: string;
}

export interface ProfileSnapshot {
  version: string;
  profileId: string;
  exportedAt: string;
  memoryRecord: ProfileMemoryRecord;
  atoms: MemoryAtom[];
}
