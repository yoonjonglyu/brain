// src/types/harness.ts
// Domain Library & Lesson Interfaces

export interface DomainLesson {
  id: string;
  timestamp: string;
  taskSummary: string;
  success: boolean;
  keyLearnings: string[];
  toolGuidance: string[];
  ownerScope?: string;
  shared?: boolean;
}

export interface DomainRecord {
  domain: string;
  updatedAt: string;
  lessons: DomainLesson[];
}
