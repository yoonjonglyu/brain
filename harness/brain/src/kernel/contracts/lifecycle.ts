// src/kernel/contracts/lifecycle.ts
// Pure Layer-0 Contracts for Self-Contained Module Lifecycles, Prompt Contributors, Turn Hooks & Self-Config

import type { Session } from 'types';

export interface Disposable {
  dispose(): void | Promise<void>;
}

export interface LifecycleService {
  readonly name: string;
  initialize?(): void | Promise<void>;
  dispose?(): void | Promise<void>;
  health?(): { status: 'ok' | 'degraded' | 'stopped'; detail?: string };
}

export interface PromptContributionContext {
  session?: Session;
  roleName: string;
  iteration: number;
  tier: number;
  isPersona: boolean;
  isConversational: boolean;
  capacityClass?: 'compact' | 'standard' | 'flagship';
  userInput: string;
}

export interface PromptSectionContribution {
  readonly id: string;
  readonly target: 'system' | 'user';
  readonly priority?: number;
  render(ctx: PromptContributionContext): string | null | undefined;
}

export interface TurnHookContext {
  session: Session;
  sessionId: string;
  userInput: string;
  history: any[];
  metadata?: Record<string, any>;
}

export interface TurnHook {
  readonly name: string;
  readonly order?: number;
  beforeTurn?(ctx: TurnHookContext): void | Promise<void>;
  afterTurn?(ctx: TurnHookContext, result: any): void | Promise<void>;
  onError?(ctx: TurnHookContext, error: unknown): void | Promise<void>;
}

export interface SelfConfigContributor {
  readonly namespace: string;
  getSchemas(): any[];
  getValue?(key: string): Promise<any>;
  applyValue?(key: string, value: any, opts?: Record<string, any>): Promise<any>;
}
