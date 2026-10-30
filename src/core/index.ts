// src/core/index.ts
// Brain Core Architecture — Subdomain Barrel Re-export

// 1. Execution Subdomain
export { default as engine, BrainEngine } from './execution/engine';
export { default as runner, BrainRunner } from './execution/runner';
export { default as harness2Loop } from './execution/harness2-loop';
export { default as HarnessSpec } from './execution/harness2-spec';
export type { HarnessSpecData } from './execution/harness2-spec';

// 2. Context Subdomain
export { default as contextManager, ContextManager } from './context/context';
export { default as contextRouter, ContextRouter } from './context/context-router';
export type { ContextPlan, RouteOptions } from './context/context-router';
export { default as budgetManager, ContextBudgetManager, DEFAULT_BUDGET_CONFIG } from './context/budget';
export type { BudgetConfig, BudgetSlotsResult, EnforceBudgetOptions, BudgetEnforceResult } from './context/budget';

// 3. Memory Subdomain
export { default as longTermMemory, LongTermMemory } from './memory/long-term-memory';
export { default as domainLibrary, DomainLibrary } from './memory/domain-library';
export { default as artifactManager, ArtifactManager } from './memory/artifact-manager';

// 4. Skills Subdomain
export { default as skillLoader, SkillLoader } from './skills/skill-loader';
export type { StandardSkill, StandardSkillMetadata } from 'types';
export { default as skillInstaller, SkillInstaller } from './skills/skill-installer';
export type { InstallResult, InstallOptions } from './skills/skill-installer';
export { default as orchestrator, ProfileOrchestrator } from './skills/orchestrator';

// 5. Tasks Subdomain
export { default as assistant, AssistantEngine } from './tasks/assistant';
export { default as projectOrchestrator, ProjectOrchestrator } from './tasks/project-orchestrator';

// 6. Sandbox Subdomain
export { default as sandboxManager, SandboxManager } from './sandbox';
export { EnvSanitizer } from './sandbox/env-sanitizer';
export { HostJailDriver } from './sandbox/drivers/host-jail-driver';
export { DockerSandboxDriver } from './sandbox/drivers/docker-driver';

// 7. Utils Subdomain
export { default as FlagParser, FlagParser as CoreFlagParser } from './utils/flag-parser';
export type { FlagSchema, ParsedFlags } from './utils/flag-parser';

import engine from './execution/engine';
export default engine;
