// src/core/index.ts
// Brain Core Architecture — Subdomain Barrel Re-export

// 1. Engine & Execution Subdomain
export { default as engine, BrainEngine } from './engine/engine.js';
export { default as runner, BrainRunner } from './engine/runner.js';
export { default as harness2Loop } from './engine/harness2-loop.js';
export { default as HarnessSpec } from './engine/harness2-spec.js';
export type { HarnessSpecData } from './engine/harness2-spec.js';

// 2. Context Subdomain
export { default as contextManager, ContextManager } from './context/context.js';
export { default as contextRouter, ContextRouter } from './context/context-router.js';
export type { ContextPlan, RouteOptions } from './context/context-router.js';
export { default as budgetManager, ContextBudgetManager, DEFAULT_BUDGET_CONFIG } from './context/budget.js';
export type { BudgetConfig, BudgetSlotsResult, EnforceBudgetOptions, BudgetEnforceResult } from './context/budget.js';

// 3. Memory Subdomain
export { default as longTermMemory, LongTermMemory } from './memory/long-term-memory.js';
export { default as domainLibrary, DomainLibrary } from './memory/domain-library.js';
export { default as artifactManager, ArtifactManager } from './memory/artifact-manager.js';

// 4. Skills Subdomain
export { default as skillLoader, SkillLoader } from './skills/skill-loader.js';
export type { StandardSkill, StandardSkillMetadata } from 'types';
export { default as skillInstaller, SkillInstaller } from './skills/skill-installer.js';
export type { InstallResult, InstallOptions } from './skills/skill-installer.js';
export { default as orchestrator, ProfileOrchestrator } from './skills/orchestrator.js';

// 5. Profile Subdomain
export * from './profile/profile-utils.js';

// 6. Sandbox Subdomain
export { default as sandboxManager, SandboxManager } from './sandbox/index.js';
export { EnvSanitizer } from './sandbox/env-sanitizer.js';
export { HostJailDriver } from './sandbox/drivers/host-jail-driver.js';
export { DockerSandboxDriver } from './sandbox/drivers/docker-driver.js';

// 7. Utils Subdomain
export { default as FlagParser, FlagParser as CoreFlagParser } from '../infra/flag-parser.js';
export type { FlagSchema, ParsedFlags } from '../infra/flag-parser.js';

import engine from './engine/engine.js';
export default engine;
