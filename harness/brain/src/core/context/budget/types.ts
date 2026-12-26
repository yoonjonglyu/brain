// src/core/context/budget/types.ts
// Shared types breaking budget.ts <-> budget/compactor.ts cycle

import type { ConversationHistoryItem } from 'types';
import type { BudgetConfigConstants } from '../../seeds/index.js';

export type BudgetConfig = BudgetConfigConstants;

export interface EnforceBudgetOptions {
  history?: ConversationHistoryItem[];
  contextLayer?: any;
  cacheXml?: string;
  iteration?: number;
  softBudget?: number;
  noDecay?: boolean;
  flags?: Record<string, any>;
  [key: string]: any;
}
