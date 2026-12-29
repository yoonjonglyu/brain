// src/runtime.ts
// Public runtime facade for external host apps (e.g. apps/api) consuming ryuis-brain in-process.
// Bootstraps composition wiring without bundling any HTTP server code inside harness/brain.

import './composition/bootstrap.js';

import config, { ENV_DEFINITIONS } from './infra/config/index.js';
import { DEFAULT_SERVER_PORT } from './infra/defaults.js';
import PATHS, {
  isMainModule,
  isTestEnvironment,
  resolveDefaultGlobalWorkspace,
} from './infra/paths.js';
import { ensureDir } from './infra/fs-utils.js';
import { PACKAGE_VERSION } from './infra/version.js';
import logger from './infra/log/index.js';
import brainUpdater from './infra/updater.js';
import stateManager from './infra/state/index.js';
import dataManager from './infra/data-manager.js';
import auditLogger from './infra/audit-logger.js';
import agentIdentityStore from './infra/agent-identity.js';
import { buildExecutionReceipt } from './infra/execution-receipt.js';
import { apiResponseCache, buildApiCacheKey } from './infra/cache/index.js';
import {
  createBackupArchive,
  listBackupArchives,
  verifyBackupArchive,
} from './infra/backup/index.js';
import {
  applySelfSetting,
  getSelfConfigHistory,
  listSettingSchemas,
  resolveSelfConfigRiskTier,
  revertSelfSetting,
} from './infra/config/self-registry.js';
import { getScopedLocale, withLocale } from './infra/i18n/index.js';
import { configuredLocale, resolveSessionLocale } from './infra/i18n/session-locale.js';
import {
  checkpointAllSqliteDatabases,
  closeAllSqliteDatabases,
} from './infra/sqlite.js';
import proprioceptionMonitor, { hostResourceCollector } from './infra/telemetry/index.js';

import {
  ensureCompositionBootstrapped,
  getRuntimeLifecycle,
  type RuntimeLifecycleBridge,
} from './kernel/bootstrap.js';
import { globalEventBus } from './kernel/event-bus.js';
import type { DollActivityPayload } from './kernel/events.js';

import pathGuard from './guards/path-guard.js';
import approvalGrantManager from './guards/approval-grants.js';
import selfBoundaryGuard from './guards/rsi-boundary.js';
import { assertSafePublicUrl } from './guards/ssrf-guard.js';

import modelManager from './models/index.js';
import { defaultCircuitBreaker } from './models/circuit-breaker.js';
import {
  defaultDecisionEngine,
  defaultDryRunWorldModel,
} from './models/decision/index.js';
import { generateImage } from './models/image-gen.js';

import runner from './core/engine/runner.js';
import { withExplicitModelOverride } from './core/engine/adaptive-execution.js';
import promptBook from './prompts/index.js';
import contextManager from './core/context/context.js';
import costLedger from './core/budget/cost-ledger.js';
import orchestrator from './core/skills/orchestrator.js';
import skillLoader from './core/skills/skill-loader.js';
import {
  calculateRelationshipTier,
  isPersonaProfile,
  resolveHistoryLimit,
} from './core/profile/profile-utils.js';
import longTermMemory from './core/memory/long-term-memory.js';
import profileMemory from './core/memory/profile-memory.js';
import domainLib from './core/memory/domain-library.js';
import unifiedTimeline from './core/memory/unified-timeline.js';
import worktreeManager from './core/sandbox/worktree.js';
import checkpointManager from './core/checkpoints/checkpoint-manager.js';

import skillTool from './agent-tools/skill/index.js';
import { inspectSelfAsync } from './agent-tools/self/index.js';

import pluginLoader, {
  listOfficialPluginCatalog,
  installBundledPlugin,
  OFFICIAL_PLUGIN_CATALOG,
} from './plugins/index.js';
import { mcpClientManager } from './plugins/mcp/mcp-client.js';

import assistant, { projectOrchestrator } from './modules/tasks/index.js';
import proactiveSensor from './modules/tasks/proactive-sensor.js';
import councilOrchestrator from './modules/council/index.js';
import inboxIngestor from './modules/knowledge/inbox-ingestor.js';
import { agentChronicle } from './modules/chronicle/index.js';
import webhookStore, { verifyWebhookSignature } from './modules/webhooks/webhook-store.js';
import {
  desktopDriver,
  computerUseGuard,
  remoteTunnel,
} from './modules/desktop/index.js';
import { runDesktopOperation } from './modules/desktop/operation-context.js';
import rsiProposalEngine from './modules/rsi/propose-engine.js';
import rsiPromotionEngine from './modules/rsi/promoter.js';
import rsiUpdateReconciler from './modules/rsi/update-reconciler.js';
import dollManager, { VALID_SANCTUARY_EVENTS } from './modules/dolls/index.js';
import type {
  BeliefCategory,
  DollExpressionState,
  DollInteractionDensity,
  DollSanctuaryEvent,
  DriveId,
} from './modules/dolls/types.js';
import {
  extractCharaJsonFromPng,
  generateCharacterDraftAsync,
  getProfileAvatarPath,
  normalizeImportedCharacterCard,
  saveProfileAvatar,
  slugifyCharacterId,
} from './modules/character/character-forge.js';
import {
  createMinimalPngBuffer,
  embedCharaJsonIntoPng,
} from './modules/character/card-png.js';

export interface BrainApiRuntime {
  config: typeof config;
  runner: typeof runner;
  assistant: typeof assistant;
  stateManager: typeof stateManager;
  logger: typeof logger;
  desktopDriver: typeof desktopDriver;
  pluginLoader: typeof pluginLoader;
  mcpClientManager: typeof mcpClientManager;
  PATHS: typeof PATHS;
  pathGuard: typeof pathGuard;
  ensureCompositionBootstrapped: typeof ensureCompositionBootstrapped;
  getRuntimeLifecycle: typeof getRuntimeLifecycle;
  checkpointAllSqliteDatabases: typeof checkpointAllSqliteDatabases;
  closeAllSqliteDatabases: typeof closeAllSqliteDatabases;
  isTestEnvironment: typeof isTestEnvironment;
  resolveDefaultGlobalWorkspace: typeof resolveDefaultGlobalWorkspace;
}

export function getBrainRuntime(): BrainApiRuntime {
  return {
    config,
    runner,
    assistant,
    stateManager,
    logger,
    desktopDriver,
    pluginLoader,
    mcpClientManager,
    PATHS,
    pathGuard,
    ensureCompositionBootstrapped,
    getRuntimeLifecycle,
    checkpointAllSqliteDatabases,
    closeAllSqliteDatabases,
    isTestEnvironment,
    resolveDefaultGlobalWorkspace,
  };
}

export {
  // Infra
  config,
  ENV_DEFINITIONS,
  DEFAULT_SERVER_PORT,
  PATHS,
  isMainModule,
  isTestEnvironment,
  resolveDefaultGlobalWorkspace,
  ensureDir,
  PACKAGE_VERSION,
  logger,
  brainUpdater,
  stateManager,
  dataManager,
  auditLogger,
  agentIdentityStore,
  buildExecutionReceipt,
  apiResponseCache,
  buildApiCacheKey,
  createBackupArchive,
  listBackupArchives,
  verifyBackupArchive,
  applySelfSetting,
  getSelfConfigHistory,
  listSettingSchemas,
  resolveSelfConfigRiskTier,
  revertSelfSetting,
  getScopedLocale,
  withLocale,
  configuredLocale,
  resolveSessionLocale,
  checkpointAllSqliteDatabases,
  closeAllSqliteDatabases,
  proprioceptionMonitor,
  hostResourceCollector,
  // Kernel
  ensureCompositionBootstrapped,
  getRuntimeLifecycle,
  globalEventBus,
  // Guards
  pathGuard,
  approvalGrantManager,
  selfBoundaryGuard,
  assertSafePublicUrl,
  // Models
  modelManager,
  defaultCircuitBreaker,
  defaultDecisionEngine,
  defaultDryRunWorldModel,
  generateImage,
  // Core
  runner,
  withExplicitModelOverride,
  promptBook,
  contextManager,
  costLedger,
  orchestrator,
  skillLoader,
  calculateRelationshipTier,
  isPersonaProfile,
  resolveHistoryLimit,
  longTermMemory,
  profileMemory,
  domainLib,
  unifiedTimeline,
  worktreeManager,
  checkpointManager,
  // Agent Tools
  skillTool,
  inspectSelfAsync,
  // Plugins
  pluginLoader,
  listOfficialPluginCatalog,
  installBundledPlugin,
  OFFICIAL_PLUGIN_CATALOG,
  mcpClientManager,
  // Modules
  assistant,
  projectOrchestrator,
  proactiveSensor,
  councilOrchestrator,
  inboxIngestor,
  agentChronicle,
  webhookStore,
  verifyWebhookSignature,
  desktopDriver,
  computerUseGuard,
  remoteTunnel,
  runDesktopOperation,
  rsiProposalEngine,
  rsiPromotionEngine,
  rsiUpdateReconciler,
  dollManager,
  VALID_SANCTUARY_EVENTS,
  extractCharaJsonFromPng,
  generateCharacterDraftAsync,
  getProfileAvatarPath,
  normalizeImportedCharacterCard,
  saveProfileAvatar,
  slugifyCharacterId,
  createMinimalPngBuffer,
  embedCharaJsonIntoPng,
};

export type {
  RuntimeLifecycleBridge,
  DollActivityPayload,
  BeliefCategory,
  DollExpressionState,
  DollInteractionDensity,
  DollSanctuaryEvent,
  DriveId,
};
