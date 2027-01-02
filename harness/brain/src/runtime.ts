// src/runtime.ts
// Public runtime facade for external host apps (e.g. apps/api) consuming ryuis-brain in-process.
// Bootstraps composition wiring without bundling any HTTP server code inside harness/brain.

import './composition/bootstrap.js';

import config, { ENV_DEFINITIONS } from './infra/config/index.js';
import { DEFAULT_IPC_PIPE_NAME, DEFAULT_SERVER_PORT } from './infra/defaults.js';
import { ensureBrainHomeInitialized } from './infra/bootstrap.js';
import { getBuildStamp } from './infra/build-stamp.js';
import { stopLocalVoice, runLocalVoice } from './infra/local-voice.js';
import { getKillSwitchTrigger } from './infra/abort-context.js';
import {
  inferVideoMimeType,
  isVideoAttachment,
  inferAudioMimeType,
  isAudioAttachment,
  setMediaSttRunnerForTest,
  setAudioFetchForTest,
  detectConfiguredCloudSttProvider,
  transcribeAudioFilePathAsync,
  analyzeVideoFilePathAsync,
  type MediaSttCommandRunner,
  type AudioTranscriptionResult,
  type AudioTranscriptionOptions,
  type VideoAnalysisResult,
} from './infra/media-transcriber.js';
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
import toolExecutionJournal from './infra/tool-execution-journal.js';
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
import {
  getScopedLocale,
  normalizeLocale,
  resolveLocale,
  withLocale,
  type SupportedLocale,
} from './infra/i18n/index.js';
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
import type { AgentActivityPayload, DollActivityPayload, EffectClaimMismatchPayload } from './kernel/events.js';
import {
  VOICE_REQUEST_REGEX,
  isVoiceReplyRequested,
  detectVoiceDeliveryClaim,
  projectVoiceCapability,
  projectDeckCapability,
  projectSelfCapabilities,
} from './core/self-awareness/index.js';
import { normalizeAllowedIds, type GatewayPlatform, type GatewaySessionScope } from './kernel/contracts/gateway.js';

import pathGuard from './guards/path-guard.js';
import approvalGrantManager from './guards/approval-grants.js';
import selfBoundaryGuard from './guards/rsi-boundary.js';
import { assertSafePublicUrl } from './guards/ssrf-guard.js';
import {
  canApproveGate,
  canRunSlashCommand,
  resolveSenderRole,
} from './guards/rbac.js';

import modelManager from './models/index.js';
import { CircuitBreaker, defaultCircuitBreaker } from './models/circuit-breaker.js';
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
import agentLoop from './core/engine/agent-loop.js';
import planCoordinator from './core/engine/plan-coordinator.js';
import { setTurnRole } from './core/session/turn-scope.js';

import commandRegistry from './commands/index.js';
import { dollHandler } from './commands/doll.js';
import { deckHandler, resolveDeckSubcommand, renderDeckHelp } from './commands/deck.js';
import { DECK_CALLBACK_PREFIX } from './kernel/contracts/action-deck.js';
import { ActionDeckStore, computeCanonicalSha256, computeTokenSha256 } from './infra/action-deck/index.js';
import {
  ActionDeckService,
  DeckUncertainOutcomeError,
  createBuiltinControlHandlers,
  createExplicitLlmDeckHandlers,
  defaultActionDeck,
  registerBuiltinDeckHandlers,
  registerExplicitLlmDeckHandlers,
} from './modules/action-deck/index.js';
import { isLaunchAppTargetAllowed } from './modules/action-deck/builtin-handlers.js';
import { findAppsAsync } from './agent-tools/system/process-app-ops.js';

import skillTool from './agent-tools/skill/index.js';
import { inspectSelfAsync } from './agent-tools/self/index.js';
import {
  abortActiveSession,
  analyzeVideoFileAsync,
  ensureEdgeTtsInstalledAsync,
  getVoiceStatusAsync,
  probeEdgeTtsAsync,
  registerSessionAbortController,
  synthesizeAudioFileAsync,
  transcribeAudioFileAsync,
  triggerKillSwitchAsync,
  unregisterSessionAbortController,
} from './agent-tools/voice/index.js';

import pluginLoader, {
  listOfficialPluginCatalog,
  installBundledPlugin,
  OFFICIAL_PLUGIN_CATALOG,
} from './plugins/index.js';
import { mcpClientManager } from './plugins/mcp/mcp-client.js';

import assistant, { formatHitlRequestMessage, projectOrchestrator } from './modules/tasks/index.js';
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
import dollManager, {
  DEFAULT_COMPANION_CONFIG,
  DEFAULT_EXPRESSION_STATES,
  DEFAULT_LIVE_COMPANION_INSTRUCTION,
  DollManager,
  StickerPackManager,
  VALID_SANCTUARY_EVENTS,
  beginTurnOnTracker,
  buildConversationalHeartbeatAddon,
  buildConversationalRecallCue,
  buildLiveCompanionInstruction,
  buildMemoryDrawerSnapshot,
  createTurnStickerTracker,
  getCompanionConfig,
  isInQuietHours,
  recordStickerDispatched,
  resolveDollExpression,
  resolveEffectiveIncognito,
  shouldDeferProactiveByCadence,
  shouldDispatchSticker,
  updateCompanionConfig,
  type CompanionConfig,
  type CompanionMemoryDrawer,
  type CompanionOpeningStyle,
  type CompanionRecallCue,
  type ProgressSignal,
  type TurnStickerTracker,
} from './modules/dolls/index.js';
import { emitAgentActivityFromSignal } from './modules/dolls/activity-emitter.js';
import type {
  BeliefCategory,
  DollAutonomyPatch,
  DollExpressionResolution,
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
  DEFAULT_IPC_PIPE_NAME,
  ensureBrainHomeInitialized,
  getBuildStamp,
  stopLocalVoice,
  runLocalVoice,
  getKillSwitchTrigger,
  inferVideoMimeType,
  isVideoAttachment,
  inferAudioMimeType,
  isAudioAttachment,
  setMediaSttRunnerForTest,
  setAudioFetchForTest,
  detectConfiguredCloudSttProvider,
  transcribeAudioFilePathAsync,
  analyzeVideoFilePathAsync,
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
  toolExecutionJournal,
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
  normalizeLocale,
  resolveLocale,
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
  normalizeAllowedIds,
  // Guards
  pathGuard,
  approvalGrantManager,
  selfBoundaryGuard,
  assertSafePublicUrl,
  canApproveGate,
  canRunSlashCommand,
  resolveSenderRole,
  // Models
  modelManager,
  CircuitBreaker,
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
  agentLoop,
  planCoordinator,
  setTurnRole,
  // Commands
  commandRegistry,
  dollHandler,
  deckHandler,
  resolveDeckSubcommand,
  renderDeckHelp,
  // Action Deck
  DECK_CALLBACK_PREFIX,
  ActionDeckStore,
  computeCanonicalSha256,
  computeTokenSha256,
  ActionDeckService,
  DeckUncertainOutcomeError,
  createBuiltinControlHandlers,
  createExplicitLlmDeckHandlers,
  defaultActionDeck,
  registerBuiltinDeckHandlers,
  registerExplicitLlmDeckHandlers,
  isLaunchAppTargetAllowed,
  findAppsAsync,
  // Agent Tools
  skillTool,
  inspectSelfAsync,
  VOICE_REQUEST_REGEX,
  isVoiceReplyRequested,
  detectVoiceDeliveryClaim,
  projectVoiceCapability,
  projectDeckCapability,
  projectSelfCapabilities,
  abortActiveSession,
  analyzeVideoFileAsync,
  getVoiceStatusAsync,
  registerSessionAbortController,
  ensureEdgeTtsInstalledAsync,
  probeEdgeTtsAsync,
  synthesizeAudioFileAsync,
  transcribeAudioFileAsync,
  triggerKillSwitchAsync,
  unregisterSessionAbortController,
  // Plugins
  pluginLoader,
  listOfficialPluginCatalog,
  installBundledPlugin,
  OFFICIAL_PLUGIN_CATALOG,
  mcpClientManager,
  // Modules
  assistant,
  formatHitlRequestMessage,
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
  DEFAULT_COMPANION_CONFIG,
  DEFAULT_EXPRESSION_STATES,
  DEFAULT_LIVE_COMPANION_INSTRUCTION,
  DollManager,
  StickerPackManager,
  VALID_SANCTUARY_EVENTS,
  emitAgentActivityFromSignal,
  beginTurnOnTracker,
  buildConversationalHeartbeatAddon,
  buildConversationalRecallCue,
  buildLiveCompanionInstruction,
  buildMemoryDrawerSnapshot,
  createTurnStickerTracker,
  getCompanionConfig,
  isInQuietHours,
  recordStickerDispatched,
  resolveDollExpression,
  resolveEffectiveIncognito,
  shouldDeferProactiveByCadence,
  shouldDispatchSticker,
  updateCompanionConfig,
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
  AgentActivityPayload,
  CompanionConfig,
  CompanionMemoryDrawer,
  CompanionOpeningStyle,
  CompanionRecallCue,
  DollActivityPayload,
  EffectClaimMismatchPayload,
  GatewayPlatform,
  GatewaySessionScope,
  BeliefCategory,
  DollAutonomyPatch,
  DollExpressionResolution,
  DollExpressionState,
  DollInteractionDensity,
  DollSanctuaryEvent,
  DriveId,
  ProgressSignal,
  TurnStickerTracker,
  SupportedLocale,
  MediaSttCommandRunner,
  AudioTranscriptionResult,
  AudioTranscriptionOptions,
  VideoAnalysisResult,
};

export { canonicalJson } from './infra/canonical-json.js';
export type * from './kernel/contracts/action-deck.js';
export type * from './kernel/contracts/self-awareness.js';
export type {
  RegisterDeckActionInput,
  DeckOperationResult,
  BuiltinDeckRuntimeHooks,
  ExplicitLlmDeckHooks,
} from './modules/action-deck/index.js';
export {
  BotRoleStore,
  BotRoleService,
  BotBudgetLedger,
  BotInboundCoordinator,
  BotConnectionRegistry,
  BotProactiveService,
  VerifiedExperienceService,
  evaluateEvidenceGate,
  evaluateActionGate,
  evaluateCompletionGate,
  isBotRolesFeatureEnabled,
  isBotInboundFeatureEnabled,
  isBotMultiRoleFeatureEnabled,
  isBotProactiveFeatureEnabled,
  computeCanonicalRoleSessionKey,
  computeEffectiveRolePolicy,
  canRoleAccessMemoryScope,
  DOLL_ROLE_CALLBACK_PREFIX,
} from './modules/dolls/index.js';
export type {
  BotAudienceKind,
  BotRole,
  BotRoleStatus,
  BotRoleProjection,
  CanonicalRoleSessionKey,
  CanonicalRoleSessionTuple,
  ChannelBinding,
  ChannelBindingPlatform,
  ChannelBindingStatus,
  CreateBotRoleInput,
  CreateChannelBindingInput,
  EffectiveRolePolicy,
  IncomingRoleEnvelope,
  RoleOperationResult,
  ShadowRouteComparison,
  UpdateBotRoleInput,
  RoleBudgetLimit,
  GlobalBudgetLimit,
  BudgetReservation,
  BudgetReserveInput,
  BudgetReserveResult,
  BudgetSettleInput,
  BudgetSettleResult,
  BudgetUsageSummary,
  DollBudgetSnapshot,
  BotInboundTurnContext,
  BotInboundTurnRunner,
  BotInboundTurnResult,
  IssueApprovalCallbackInput,
  IssuedApprovalCallback,
  VerifiedApprovalCallback,
  VerifyApprovalCallbackResult,
  ConnectionHealthStatus,
  ConnectionHealthSnapshot,
  BotConnectionProvider,
  RegisterConnectionResult,
  RegistryDispatchOptions,
  RegistryDispatchResult,
  BotProactiveOutboxStatus,
  BotProactivePolicy,
  UpdateBotProactivePolicyInput,
  BotProactiveOutboxEntry,
  BotProactiveAuditRecord,
  DispatchProactiveIntentionInput,
  DispatchProactiveResult,
  RoleHandoffRequest,
  RoleHandoffValidationResult,
  EvidenceSourceKind,
  EvidenceSupportStatus,
  CandidateApprovalStatus,
  TypedEvidenceInput,
  TypedEvidenceRecord,
  ExperienceCandidate,
  RecordTypedEvidenceResult,
  EvidenceGateResult,
  ActionGateInput,
  ActionGateResult,
  CompletionGateInput,
  CompletionGateResult,
  CandidateApprovalResult,
  CandidateCorrectionResult,
} from './modules/dolls/index.js';
