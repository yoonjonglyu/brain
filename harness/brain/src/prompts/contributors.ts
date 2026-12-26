// src/prompts/contributors.ts
// Module-scoped Prompt Contributor Registry (replaces globalThis[Symbol.for(...)] backchannels
// and upward imports from src/prompts/ to src/modules/*).

import type {
  PromptContributionContext,
  PromptSectionContribution,
} from '../kernel/contracts/lifecycle.js';

export type IdentityProviderFn = (ctx: {
  session?: any;
  roleName: string;
  iteration: number;
  capacityClass?: 'compact' | 'standard' | 'flagship';
}) => string;

export interface ChronicleSnapshot {
  entries: number;
  lastEvent?: string;
}

export type SelfAwarenessProviderFn = () => ChronicleSnapshot | string;
export type DollMountedCheckerFn = () => boolean;

let _identityProvider: IdentityProviderFn | null = null;
let _selfAwarenessProvider: SelfAwarenessProviderFn | null = null;
let _dollMountedChecker: DollMountedCheckerFn | null = null;
const _contributors = new Map<string, PromptSectionContribution>();

export function registerIdentityProvider(fn: IdentityProviderFn | null): void {
  _identityProvider = fn;
}

export function getIdentityProvider(): IdentityProviderFn | null {
  return _identityProvider;
}

export function registerSelfAwarenessProvider(fn: SelfAwarenessProviderFn | null): void {
  _selfAwarenessProvider = fn;
}

export function getChronicleSnapshot(): ChronicleSnapshot {
  if (!_selfAwarenessProvider) return { entries: 0 };
  try {
    const val = _selfAwarenessProvider();
    if (val && typeof val === 'object' && typeof val.entries === 'number') {
      return val;
    }
    if (typeof val === 'string') {
      const m = val.match(/entries="(\d+)"/);
      const last = val.match(/last_event="([^"]*)"/);
      return { entries: m ? Number(m[1]) : 0, ...(last?.[1] ? { lastEvent: last[1] } : {}) };
    }
    return { entries: 0 };
  } catch {
    return { entries: 0 };
  }
}

export function getSelfAwarenessAnchor(): string {
  if (!_selfAwarenessProvider) return '';
  try {
    const val = _selfAwarenessProvider();
    return typeof val === 'string' ? val : '';
  } catch {
    return '';
  }
}

export function registerDollMountedChecker(fn: DollMountedCheckerFn | null): void {
  _dollMountedChecker = fn;
}

export function isDollMounted(): boolean {
  if (!_dollMountedChecker) return false;
  try {
    return Boolean(_dollMountedChecker());
  } catch {
    return false;
  }
}

export function registerPromptContributor(contributor: PromptSectionContribution): void {
  if (!contributor || !contributor.id) return;
  _contributors.set(contributor.id, contributor);
}

export function unregisterPromptContributor(id: string): boolean {
  return _contributors.delete(id);
}

export function listPromptContributors(target?: 'system' | 'user'): PromptSectionContribution[] {
  const list = Array.from(_contributors.values());
  const filtered = target ? list.filter((c) => c.target === target) : list;
  return filtered.sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100));
}

export function renderPromptContributions(
  target: 'system' | 'user',
  ctx: PromptContributionContext
): string[] {
  const rendered: string[] = [];
  for (const c of listPromptContributors(target)) {
    try {
      const out = c.render(ctx);
      if (typeof out === 'string' && out.trim()) {
        rendered.push(out);
      }
    } catch {
      // Isolate individual contributor failures so prompt assembly remains resilient.
    }
  }
  return rendered;
}

export function clearPromptContributors(): void {
  _contributors.clear();
}
