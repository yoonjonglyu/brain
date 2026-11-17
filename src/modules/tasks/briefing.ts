// src/modules/tasks/briefing.ts
// Assistant Task Briefing & Periodic Digest Manager

import { randomUUID as uuidv4 } from 'crypto';
import type { TaskStore } from './task-store.js';
import type { BriefingItem, TaskStatus } from './types.js';

export interface CreateBriefingOptions {
  taskId: string;
  title: string;
  status: TaskStatus;
  summary: string;
  tokens?: number;
}

export class BriefingManager {
  /**
   * Record periodic assistant briefing
   */
  public static recordBriefing(
    store: TaskStore,
    { taskId, title, status, summary, tokens = 0 }: CreateBriefingOptions
  ): BriefingItem {
    const briefing: BriefingItem = {
      id: `brf-${Date.now()}-${uuidv4().slice(0, 6)}`,
      taskId,
      title,
      status,
      summary,
      tokens,
      timestamp: new Date().toISOString(),
    };
    store.saveBriefing(briefing);
    return briefing;
  }

  /**
   * Retrieve recent briefings
   */
  public static getBriefings(store: TaskStore, limit: number = 10): BriefingItem[] {
    return store.getBriefings(limit);
  }
}
