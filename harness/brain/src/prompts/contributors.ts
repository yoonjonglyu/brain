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

export type SelfAwarenessProviderFn = () => string;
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

export function getSelfAwarenessAnchor(): string {
  if (!_selfAwarenessProvider) return '';
  try {
    return _selfAwarenessProvider() || '';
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
