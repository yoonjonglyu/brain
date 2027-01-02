// src/models/catalog-sync-ops.ts
// Extracted ModelManager catalog load, vendor sync, metadata enrichment, probe, and Ollama discovery operations

import path from 'path';
import logger from '../infra/log/index.js';
import config from '../infra/config/index.js';
import PATHS, { isTestEnvironment } from '../infra/paths.js';
import { readJson, writeJsonAtomic } from '../infra/fs-utils.js';
import { DEFAULT_OLLAMA_BASE_URL } from '../infra/defaults.js';
import {
  applyModelSettingsPatch,
  buildModelSettingsFromSpec,
  buildRegistryPayload,
  mergeEndpointConfig,
} from './model-registry-helpers.js';
import {
  DEFAULT_PROVIDER_DEFAULTS,
  MODELS_REGISTRY_MIGRATIONS,
  MODELS_REGISTRY_SCHEMA_VERSION,
  runSchemaMigrations,
} from '../infra/config/migrations.js';
import { DEFAULT_SAFETY_FALLBACK_CHAIN } from './defaults.js';
import type { CircuitBreaker } from './circuit-breaker.js';
import type { FeatureSlot } from './taxonomy.js';
import type { RoutingConfig } from './routing-profiles.js';
import {
  applyEnrichmentPatch,
  assessModelMetadataCompleteness,
  enrichModelMetadataFromWeb,
  fetchHuggingFaceModelMetadata,
  loadMultiOpenCatalogs,
  type ModelCompletenessReport,
} from './metadata-enricher.js';
import {
  compareCatalogModels,
  compareSyncCandidateFreshness,
  inferModelTier,
} from './model-scoring.js';
import {
  syncVendorCatalogEngine,
  type VendorEndpointConfig,
  type VendorProbeResult,
  type VendorSyncOptions,
  type VendorSyncReport,
} from './vendor-sync.js';
import modelHealthStore, {
  extractHttpStatusCode,
  isAccountUnavailableError,
  isNonChatModelError,
} from './model-health.js';

export interface RegistryLoadContext {
  registryPath: string;
  models: Map<string, any>;
  modelSettings: Record<string, any>;
  circuitBreaker: CircuitBreaker;
  setState(patch: {
    schemaVersion: number;
    endpoints: Record<string, any>;
    providerDefaults: Record<string, Record<string, string>>;
    presets: any[];
    pipelinePresets: any[];
    safetyFallbackChain: string[];
    routing: RoutingConfig;
    modelDefaults: Record<string, any>;
    defaultModelId: string;
    activeModelId: string;
    stages: Record<string, string>;
    specialized: Record<string, string>;
    features: Record<FeatureSlot, string>;
  }): void;
  instantiateProvider(settings: Record<string, any>): { providerType: any; instance: any };
  resolveConfiguredProvider(): string;
  getProviderDefaults(endpoint?: string): Record<string, string>;
  pickEndpointModel(endpoint: string, candidate?: string, fallback?: string): string;
  refreshLocalOllamaCache(): void;
}

export function loadModelRegistryIntoState(ctx: RegistryLoadContext): void {
  try {
    const rawRegistry = readJson<any>(ctx.registryPath) || {};
    const mig = runSchemaMigrations(rawRegistry, MODELS_REGISTRY_MIGRATIONS, MODELS_REGISTRY_SCHEMA_VERSION);
    const registry = mig.doc;
    const schemaVersion = mig.toVersion;
    if (
      mig.changed &&
      !isTestEnvironment() &&
      path.resolve(ctx.registryPath) !== path.resolve(path.join(PATHS.packageRoot, 'config', 'models.json'))
    ) {
      try {
        writeJsonAtomic(ctx.registryPath, registry);
      } catch {}
    }

    const endpoints = registry.endpoints || {};
    const providerDefaults =
      registry.providerDefaults && typeof registry.providerDefaults === 'object'
        ? registry.providerDefaults
        : JSON.parse(JSON.stringify(DEFAULT_PROVIDER_DEFAULTS));
    const presets = Array.isArray(registry.presets) && registry.presets.length > 0 ? registry.presets : [];
    const pipelinePresets = Array.isArray(registry.pipelinePresets) && registry.pipelinePresets.length > 0 ? registry.pipelinePresets : [];
    const safetyFallbackChain = Array.isArray(registry.safetyFallbackChain) && registry.safetyFallbackChain.length > 0 ? registry.safetyFallbackChain : [...DEFAULT_SAFETY_FALLBACK_CHAIN];
    const routing: RoutingConfig =
      registry.routing && typeof registry.routing === 'object'
        ? {
            strategy: registry.routing.strategy || 'balanced',
            autoSpecialized: registry.routing.autoSpecialized !== false,
            ...(typeof registry.routing.allowPreview === 'boolean'
              ? { allowPreview: registry.routing.allowPreview }
              : {}),
            ...(registry.routing.advisorMeta && typeof registry.routing.advisorMeta === 'object'
              ? { advisorMeta: registry.routing.advisorMeta }
              : {}),
          }
        : { strategy: 'balanced', autoSpecialized: true };
    const cfgDefaults = config.get('models.defaults', {});
    const modelDefaults = {
      ...(cfgDefaults && typeof cfgDefaults === 'object' ? cfgDefaults : {}),
      ...(registry.defaults && typeof registry.defaults === 'object' ? registry.defaults : {}),
    };

    // Apply endpoints/defaults before instantiating providers so endpoint lookups see the new config
    ctx.setState({
      schemaVersion,
      endpoints,
      providerDefaults,
      presets,
      pipelinePresets,
      safetyFallbackChain,
      routing,
      modelDefaults,
      defaultModelId: '',
      activeModelId: '',
      stages: {},
      specialized: {},
      features: {
        stt: 'auto',
        tts: 'auto',
        embedding: 'auto',
        imageGen: 'auto',
        video: 'auto',
        realtime: 'auto',
        decision: 'auto',
        worldModel: 'auto',
      },
    });

    (Object.entries(registry.models || {}) as [string, any][]).forEach(([id, settings]: [string, any]) => {
      try {
        const { providerType, instance: providerInstance } = ctx.instantiateProvider(settings);

        if (providerInstance) {
          ctx.models.set(id, providerInstance);
          ctx.modelSettings[id] = settings;
          const healthRec = modelHealthStore.getRecord(id);
          if (healthRec?.breaker) {
            ctx.circuitBreaker.loadSnapshot(id, healthRec.breaker);
          }
        } else {
          logger.warn(`[ModelManager] Provider implementation not found for type [${providerType}] (model: ${id})`);
        }
      } catch (err: any) {
        logger.warn(`[ModelManager] Failed to load provider for ${id}: ${err.message}`);
      }
    });

    const rawDefault = registry.default;
    const autoProvider = (rawDefault && rawDefault !== 'auto' && ctx.modelSettings[rawDefault]?.endpoint) || ctx.resolveConfiguredProvider();
    const autoDefaults = ctx.getProviderDefaults(autoProvider);
    const defaultModelId =
      !rawDefault || rawDefault === 'auto'
        ? ctx.pickEndpointModel(autoProvider, autoDefaults.default)
        : rawDefault;

    const rawStages = registry.stages && typeof registry.stages === 'object' ? registry.stages : {};
    const stages = {
      planner: !rawStages.planner || rawStages.planner === 'auto'
        ? ctx.pickEndpointModel(autoProvider, autoDefaults.planner, defaultModelId)
        : rawStages.planner,
      worker: !rawStages.worker || rawStages.worker === 'auto'
        ? ctx.pickEndpointModel(autoProvider, autoDefaults.worker, defaultModelId)
        : rawStages.worker,
      verifier: !rawStages.verifier || rawStages.verifier === 'auto'
        ? ctx.pickEndpointModel(autoProvider, autoDefaults.verifier, defaultModelId)
        : rawStages.verifier,
    };

    const rawSpec = registry.specialized && typeof registry.specialized === 'object' ? registry.specialized : {};
    const specialized = {
      image: !rawSpec.image || rawSpec.image === 'auto'
        ? ctx.pickEndpointModel(autoProvider, autoDefaults.image, defaultModelId)
        : rawSpec.image,
      coding: !rawSpec.coding || rawSpec.coding === 'auto'
        ? ctx.pickEndpointModel(autoProvider, autoDefaults.coding, defaultModelId)
        : rawSpec.coding,
      reasoning: !rawSpec.reasoning || rawSpec.reasoning === 'auto'
        ? ctx.pickEndpointModel(autoProvider, autoDefaults.reasoning, defaultModelId)
        : rawSpec.reasoning,
      fast: !rawSpec.fast || rawSpec.fast === 'auto'
        ? ctx.pickEndpointModel(autoProvider, autoDefaults.fast, defaultModelId)
        : rawSpec.fast,
      blender: !rawSpec.blender || rawSpec.blender === 'auto'
        ? ctx.pickEndpointModel(autoProvider, autoDefaults.blender, defaultModelId)
        : rawSpec.blender,
    };

    const rawFeatures = registry.features && typeof registry.features === 'object' ? registry.features : {};
    const features: Record<FeatureSlot, string> = {
      stt: typeof rawFeatures.stt === 'string' && rawFeatures.stt.trim() ? rawFeatures.stt.trim() : 'auto',
      tts: typeof rawFeatures.tts === 'string' && rawFeatures.tts.trim() ? rawFeatures.tts.trim() : 'auto',
      embedding: typeof rawFeatures.embedding === 'string' && rawFeatures.embedding.trim() ? rawFeatures.embedding.trim() : 'auto',
      imageGen: typeof rawFeatures.imageGen === 'string' && rawFeatures.imageGen.trim() ? rawFeatures.imageGen.trim() : 'auto',
      video: typeof rawFeatures.video === 'string' && rawFeatures.video.trim() ? rawFeatures.video.trim() : 'auto',
      realtime: typeof rawFeatures.realtime === 'string' && rawFeatures.realtime.trim() ? rawFeatures.realtime.trim() : 'auto',
      decision: typeof rawFeatures.decision === 'string' && rawFeatures.decision.trim() ? rawFeatures.decision.trim() : 'auto',
      worldModel: typeof rawFeatures.worldModel === 'string' && rawFeatures.worldModel.trim() ? rawFeatures.worldModel.trim() : 'auto',
    };

    ctx.setState({
      schemaVersion,
      endpoints,
      providerDefaults,
      presets,
      pipelinePresets,
      safetyFallbackChain,
      routing,
      modelDefaults,
      defaultModelId,
      activeModelId: defaultModelId,
      stages,
      specialized,
      features,
    });
    if (!isTestEnvironment()) {
      ctx.refreshLocalOllamaCache();
    }
  } catch (err: any) {
    logger.error(`[ModelManager] Registry load error: ${err.message}`);
  }
}

export interface VendorSyncContext {
  defaultModelId: string;
  getActiveModelId(): string;
  setActiveModelId(id: string): void;
  stages: Record<string, string>;
  specialized: Record<string, string>;
  endpoints: Record<string, any>;
  models: Map<string, any>;
  modelSettings: Record<string, any>;
  circuitBreaker: CircuitBreaker;
  resolveEndpointApiKey(ep?: VendorEndpointConfig): string | undefined;
  instantiateProvider(settings: Record<string, any>): { instance: any };
  probeModel(modelId: string, opts?: { timeoutMs?: number }): Promise<VendorProbeResult>;
  healUnavailableSlots?(): Array<{ slot: string; from: string; to: string }>;
  setVerifiedLocalModels(names: string[] | null): void;
  saveRegistry(): boolean;
}

function selectSmartProbeTargets(
  modelSettings: Record<string, any>,
  addedIds: string[],
  syncedEndpointIds: Set<string>,
  probeAllEndpoints: boolean,
  probeLimit: number
): string[] {
  if (probeLimit <= 0) return [];
  const addedSet = new Set(addedIds);
  const byEndpoint = new Map<string, Array<{ id: string; modelName: string; createdAt?: number; contextWindow?: number }>>();

  for (const [id, settings] of Object.entries(modelSettings)) {
    if (!settings || settings.vendorStatus === 'deprecated' || settings.vendorStatus === 'removed') continue;
    if (String(settings.kind || 'chat') !== 'chat') continue;
    const ep = String(settings.endpoint || '');
    if (!ep) continue;
    const eligibleEp =
      addedSet.has(id) ||
      (syncedEndpointIds.size > 0 ? syncedEndpointIds.has(ep) : probeAllEndpoints);
    if (!eligibleEp) continue;
    if (modelHealthStore.getRuntimeStatus(id, settings.origin) !== 'unverified') continue;
    const bucket = byEndpoint.get(ep) || [];
    bucket.push({
      id,
      modelName: String(settings.modelName || id),
      createdAt: settings.createdAt,
      contextWindow: settings.contextWindow,
    });
    byEndpoint.set(ep, bucket);
  }

  for (const bucket of byEndpoint.values()) {
    bucket.sort(compareSyncCandidateFreshness);
  }

  // Round-robin across synced endpoints so one vendor never starves others
  const epKeys = Array.from(byEndpoint.keys());
  const selected: string[] = [];
  let round = 0;
  while (selected.length < probeLimit) {
    let pickedAny = false;
    for (const ep of epKeys) {
      const bucket = byEndpoint.get(ep)!;
      if (round < bucket.length) {
        selected.push(bucket[round].id);
        pickedAny = true;
        if (selected.length >= probeLimit) break;
      }
    }
    if (!pickedAny) break;
    round++;
  }
  return selected;
}

export async function runVendorCatalogSync(
  ctx: VendorSyncContext,
  options: VendorSyncOptions = {}
): Promise<VendorSyncReport> {
  const { nextState, report } = await syncVendorCatalogEngine(
    {
      defaultModelId: ctx.defaultModelId,
      stages: ctx.stages,
      specialized: ctx.specialized,
      endpoints: ctx.endpoints || {},
      modelSettings: ctx.modelSettings,
    },
    (ep) => ctx.resolveEndpointApiKey(ep),
    options
  );

  if (!options.dryRun) {
    const nextSettings = nextState.modelSettings;
    const syncedOkEndpoints = new Set(
      report.endpoints.filter((e) => e.status === 'ok').map((e) => e.endpointId)
    );

    for (const pruned of report.pruned) {
      ctx.models.delete(pruned.id);
      delete ctx.modelSettings[pruned.id];
      modelHealthStore.resetModel(pruned.id);
      ctx.circuitBreaker.reset(pruned.id);
      if (ctx.getActiveModelId() === pruned.id) {
        ctx.setActiveModelId(ctx.defaultModelId);
      }
    }

    for (const [id, settings] of Object.entries(nextSettings)) {
      ctx.modelSettings[id] = settings;
      if (!ctx.models.has(id) || report.updated.some((u) => u.id === id) || report.added.some((a) => a.id === id)) {
        try {
          const { instance } = ctx.instantiateProvider(settings);
          if (instance) {
            ctx.models.set(id, instance);
          }
        } catch (err: any) {
          logger.warn(`[ModelManager] Provider instantiation failed during sync for '${id}': ${err?.message || err}`);
        }
      }
    }

    for (const added of report.added) {
      if (!modelHealthStore.getRecord(added.id)?.runtimeStatus) {
        modelHealthStore.markStatus(added.id, 'unverified', undefined, false);
      }
    }

    // Auto-enrich missing pricing/context/maxOutputTokens via disk-cached multi open catalogs (0 LLM tokens)
    const shouldAutoEnrich =
      options.autoEnrich !== false &&
      !options.fetchFn &&
      process.env.BRAIN_MODEL_CATALOG_REMOTE !== 'false' &&
      !isTestEnvironment() &&
      syncedOkEndpoints.size > 0;
    if (shouldAutoEnrich) {
      try {
        const multiCatalog = await loadMultiOpenCatalogs({ timeoutMs: Math.min(options.timeoutMs ?? 6000, 5000) });
        if (multiCatalog.size > 0) {
          const enriched: Array<{ id: string; fields: string[]; source: string }> = [];
          for (const [id, existing] of Object.entries(ctx.modelSettings)) {
            if (!existing || !syncedOkEndpoints.has(String(existing.endpoint || ''))) continue;
            if (existing.vendorStatus === 'deprecated') continue;
            if (assessModelMetadataCompleteness(existing).complete) continue;
            const modelName = String(existing.modelName || id);
            const ep = String(existing.endpoint || '').toLowerCase();
            const cleanName = modelName.toLowerCase().replace(/^models\//i, '').replace(/:latest$/i, '');
            const bare = cleanName.includes('/') ? cleanName.slice(cleanName.indexOf('/') + 1) : cleanName;
            const patch =
              multiCatalog.get(`${ep}/${cleanName}`) ||
              multiCatalog.get(`${ep}/${bare}`) ||
              multiCatalog.get(cleanName) ||
              multiCatalog.get(bare);
            if (!patch) continue;
            const applied = applyEnrichmentPatch(existing, { ...patch, source: 'multi-catalog' });
            if (applied.updatedFields.length > 0) {
              const overrides = new Set<string>(Array.isArray(applied.next.userOverrides) ? applied.next.userOverrides : []);
              if (applied.next.origin === 'vendor-sync' && !overrides.has('tier')) {
                const nextTier = inferModelTier({
                  modelName,
                  pricing: applied.next.pricing,
                  supportsReasoning: applied.next.capabilities?.supportsReasoning ?? patch.supportsReasoning,
                  contextWindow: applied.next.contextWindow,
                  maxOutputTokens: applied.next.maxOutputTokens,
                });
                if (applied.next.tier !== nextTier) {
                  applied.next.tier = nextTier;
                  applied.updatedFields.push('tier');
                }
              }
              ctx.modelSettings[id] = applied.next;
              enriched.push({ id, fields: applied.updatedFields, source: 'multi-catalog' });
              report.changed = true;
            }
          }
          if (enriched.length > 0) {
            report.enriched = enriched;
          }
        }
      } catch (err: any) {
        logger.debug(`[ModelManager] Auto-enrich skipped: ${err?.message || err}`);
      }
    }

    const probeLimit =
      options.probe === false
        ? 0
        : typeof options.probeLimit === 'number' && Number.isFinite(options.probeLimit)
        ? Math.max(0, Math.floor(options.probeLimit))
        : options.probe === true
        ? 5
        : 0;
    if (probeLimit > 0) {
      const toProbeIds = selectSmartProbeTargets(
        ctx.modelSettings,
        report.added.map((m) => m.id),
        syncedOkEndpoints,
        options.probe === true,
        probeLimit
      );

      if (toProbeIds.length > 0) {
        const probeResults: VendorProbeResult[] = [];
        const probeTimeoutMs = options.probeTimeoutMs ?? 12000;
        for (const modelId of toProbeIds) {
          probeResults.push(await ctx.probeModel(modelId, { timeoutMs: probeTimeoutMs }));
        }
        report.probed = probeResults;
      }
    }

    if (options.autoHealSlots !== false && typeof ctx.healUnavailableSlots === 'function') {
      const healed = ctx.healUnavailableSlots();
      if (healed.length > 0) {
        report.healedSlots = healed;
        report.changed = true;
      }
    }

    const ollamaResult = report.endpoints.find((e) => e.endpointId === 'ollama' && e.status === 'ok');
    if (ollamaResult) {
      ctx.setVerifiedLocalModels(ollamaResult.models.map((m) => m.modelName));
    }

    if (report.changed || report.endpoints.some((e) => e.status === 'ok')) {
      ctx.saveRegistry();
    }
  }

  return report;
}

const DEFAULT_CATALOG_FRESH_MAX_AGE_MS = 24 * 60 * 60 * 1000;
let inFlightFreshnessRefresh: Promise<{ skipped: boolean; reason?: string; report?: VendorSyncReport }> | null = null;

export async function ensureCatalogFreshIfStale(
  ctx: {
    modelSettings: Record<string, any>;
    endpoints: Record<string, any>;
    resolveEndpointApiKey(ep?: VendorEndpointConfig): string | undefined;
    syncVendorCatalog(options?: VendorSyncOptions): Promise<VendorSyncReport>;
  },
  options: { maxAgeMs?: number; probeLimit?: number; timeoutMs?: number } = {}
): Promise<{ skipped: boolean; reason?: string; report?: VendorSyncReport }> {
  if (isTestEnvironment()) {
    return { skipped: true, reason: 'test-env' };
  }
  if (inFlightFreshnessRefresh) {
    return inFlightFreshnessRefresh;
  }

  const maxAgeMs = options.maxAgeMs ?? DEFAULT_CATALOG_FRESH_MAX_AGE_MS;
  const configuredEndpoints = new Set(
    Object.entries(ctx.endpoints || {})
      .filter(([id, ep]) => {
        if (!ep || ep.syncEnabled === false) return false;
        if (ep.isLocal || id.toLowerCase() === 'ollama') return true;
        if (!ep.apiKeyConfig) return true;
        return Boolean(ctx.resolveEndpointApiKey(ep));
      })
      .map(([id]) => id)
  );
  if (configuredEndpoints.size === 0) {
    return { skipped: true, reason: 'no-configured-endpoints' };
  }

  let newestSyncMs = 0;
  for (const spec of Object.values(ctx.modelSettings || {})) {
    if (!spec || !configuredEndpoints.has(String(spec.endpoint || ''))) continue;
    const ts = spec.lastSyncedAt ? Date.parse(String(spec.lastSyncedAt)) : 0;
    if (Number.isFinite(ts) && ts > newestSyncMs) newestSyncMs = ts;
  }

  if (newestSyncMs > 0 && Date.now() - newestSyncMs < maxAgeMs) {
    return { skipped: true, reason: 'fresh' };
  }

  inFlightFreshnessRefresh = (async () => {
    try {
      const report = await ctx.syncVendorCatalog({
        probe: true,
        probeLimit: options.probeLimit ?? 3,
        autoEnrich: true,
        autoHealSlots: true,
        timeoutMs: options.timeoutMs ?? 8000,
      });
      return { skipped: false, report };
    } catch (err: any) {
      logger.debug(`[ModelManager] Background catalog refresh failed: ${err?.message || err}`);
      return { skipped: true, reason: String(err?.message || err) };
    } finally {
      inFlightFreshnessRefresh = null;
    }
  })();

  return inFlightFreshnessRefresh;
}

export function getIncompleteModelsList(
  modelSettings: Record<string, any>
): Array<{ id: string; endpoint: string; kind: string; completeness: ModelCompletenessReport }> {
  return Object.entries(modelSettings)
    .map(([id, spec]) => ({
      id,
      endpoint: String(spec?.endpoint || 'unknown'),
      kind: String(spec?.kind || 'chat'),
      completeness: assessModelMetadataCompleteness(spec),
    }))
    .filter((row) => !row.completeness.complete);
}

export interface MetadataEnrichmentContext {
  modelSettings: Record<string, any>;
  normalizeModelId(id: string): string;
  saveRegistry(): boolean;
}

export interface MetadataEnrichmentOptions {
  modelId?: string;
  missingOnly?: boolean;
  useWeb?: boolean;
  dryRun?: boolean;
  forceRefresh?: boolean;
  fetchFn?: typeof fetch;
}

export async function runModelMetadataEnrichment(
  ctx: MetadataEnrichmentContext,
  options: MetadataEnrichmentOptions = {}
): Promise<{
  checked: number;
  updated: Array<{ id: string; fields: string[]; source: string; sourceUrl?: string }>;
  dryRun: boolean;
}> {
  const targetIds = options.modelId
    ? [ctx.normalizeModelId(options.modelId)].filter((id) => Boolean(ctx.modelSettings[id]))
    : Object.keys(ctx.modelSettings).filter((id) => {
        if (!options.missingOnly) return true;
        return !assessModelMetadataCompleteness(ctx.modelSettings[id]).complete;
      });

  const catalog = await loadMultiOpenCatalogs({
    fetchFn: options.fetchFn,
    forceRefresh: Boolean(options.forceRefresh),
  });

  const updated: Array<{ id: string; fields: string[]; source: string; sourceUrl?: string }> = [];
  let changed = false;

  for (const id of targetIds) {
    const existing = ctx.modelSettings[id];
    if (!existing) continue;
    const modelName = String(existing.modelName || id);
    const ep = String(existing.endpoint || '').toLowerCase();
    const cleanName = modelName.toLowerCase().replace(/^models\//i, '').replace(/:latest$/i, '');
    const bare = cleanName.includes('/') ? cleanName.slice(cleanName.indexOf('/') + 1) : cleanName;

    let patch: any =
      catalog.get(`${ep}/${cleanName}`) ||
      catalog.get(`${ep}/${bare}`) ||
      catalog.get(cleanName) ||
      catalog.get(bare) ||
      null;
    let source = 'multi-catalog';
    let sourceUrl: string | undefined;

    if (!patch && /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(modelName)) {
      patch = await fetchHuggingFaceModelMetadata(modelName, { fetchFn: options.fetchFn });
      if (patch) {
        source = 'huggingface';
        sourceUrl = `https://huggingface.co/${modelName}`;
      }
    }

    if (options.useWeb) {
      const afterCatalog = patch ? applyEnrichmentPatch(existing, { ...patch, source, sourceUrl }).next : existing;
      const comp = assessModelMetadataCompleteness(afterCatalog);
      if (!comp.complete) {
        const webPatch = await enrichModelMetadataFromWeb(modelName, ep);
        if (webPatch) {
          patch = { ...(patch || {}), ...webPatch };
          source = webPatch.source;
          sourceUrl = webPatch.sourceUrl;
        }
      }
    }

    if (!patch) continue;
    const applied = applyEnrichmentPatch(existing, { ...patch, source, sourceUrl });
    if (applied.updatedFields.length > 0) {
      updated.push({ id, fields: applied.updatedFields, source, ...(sourceUrl ? { sourceUrl } : {}) });
      if (!options.dryRun) {
        ctx.modelSettings[id] = applied.next;
        changed = true;
      }
    }
  }

  if (changed && !options.dryRun) {
    ctx.saveRegistry();
  }
  return { checked: targetIds.length, updated, dryRun: Boolean(options.dryRun) };
}

export interface ModelProbeContext {
  models: Map<string, any>;
  modelSettings: Record<string, any>;
  circuitBreaker: CircuitBreaker;
  normalizeModelId(id: string): string;
  recordSuccess(modelId: string, durationMs: number): void;
}

export async function runModelProbe(
  ctx: ModelProbeContext,
  modelId: string,
  opts: { timeoutMs?: number } = {}
): Promise<VendorProbeResult> {
  const id = ctx.normalizeModelId(modelId);
  const settings = ctx.modelSettings[id];
  const endpoint = String(settings?.endpoint || 'unknown');
  const provider = ctx.models.get(id);
  if (!provider) {
    modelHealthStore.markStatus(id, 'non_chat', 'Provider not instantiated', true);
    return { id, endpoint, status: 'non_chat', durationMs: 0, reason: 'Provider not instantiated' };
  }

  const timeoutMs = opts.timeoutMs ?? 12000;
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await provider.generate('Reply with OK only.', {
      system: '',
      config: { maxOutputTokens: 256, maxTokens: 256, temperature: 0 },
      signal: controller.signal,
      timeoutMs,
    });
    const text = typeof res === 'string' ? res : String(res?.text || '');
    const durationMs = Date.now() - start;
    if (!text.trim()) {
      // Thinking/reasoning models may consume probe tokens before emitting text; keep unverified instead of falsely marking non_chat.
      modelHealthStore.markStatus(id, 'unverified', 'Empty probe response', false);
      return { id, endpoint, status: 'unverified', durationMs, reason: 'Empty probe response' };
    }
    ctx.recordSuccess(id, durationMs);
    modelHealthStore.markStatus(id, 'verified', undefined, true);
    return { id, endpoint, status: 'verified', durationMs };
  } catch (err: any) {
    const durationMs = Date.now() - start;
    const msg = String(err?.message || err || 'probe error').slice(0, 140);
    const status = extractHttpStatusCode(err);
    if (isAccountUnavailableError(err) || status === 404 || status === 410) {
      modelHealthStore.markStatus(id, 'account_unavailable', msg, true);
      ctx.circuitBreaker.recordPermanentFailure(id, msg, undefined, status);
      return { id, endpoint, status: 'account_unavailable', durationMs, reason: msg };
    }
    if (isNonChatModelError(err) || status === 400) {
      modelHealthStore.markStatus(id, 'non_chat', msg, true);
      ctx.circuitBreaker.recordPermanentFailure(id, msg, undefined, status);
      return { id, endpoint, status: 'non_chat', durationMs, reason: msg };
    }
    modelHealthStore.markStatus(id, 'unverified', msg, false);
    return { id, endpoint, status: 'unverified', durationMs, reason: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverLocalOllamaModelNames(
  baseUrl: string = DEFAULT_OLLAMA_BASE_URL
): Promise<string[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const cleanUrl = baseUrl.replace(/\/+$/, '');
    const res = await fetch(`${cleanUrl}/api/tags`, { signal: controller.signal });
    if (!res.ok) return [];
    const data: any = await res.json();
    const models = Array.isArray(data?.models) ? data.models : [];
    return models.map((m: any) => String(m?.name || m?.model || '')).filter(Boolean);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export interface RegistryCrudContext {
  models: Map<string, any>;
  modelSettings: Record<string, any>;
  endpoints: Record<string, any>;
  getRegistryPath(): string;
  setRegistryPath(p: string): void;
  getDefaultModelId(): string;
  getActiveModelId(): string;
  setActiveModelId(id: string): void;
  modelDefaults: Record<string, any>;
  providerDefaults: Record<string, Record<string, string>>;
  stages: Record<string, string>;
  specialized: Record<string, string>;
  features: Record<FeatureSlot, string>;
  safetyFallbackChain: string[];
  routing: RoutingConfig;
  presets: any[];
  pipelinePresets: any[];
  instantiateProvider(settings: Record<string, any>): { providerType: any; instance: any };
  normalizeModelId(id: string): string;
  getModelCapabilities(id: string): any;
  saveRegistry(): boolean;
}

export function reloadAllProviders(ctx: Pick<RegistryCrudContext, 'models' | 'modelSettings' | 'instantiateProvider'>): number {
  let reloaded = 0;
  for (const [id, settings] of Object.entries(ctx.modelSettings)) {
    if (!settings || (!settings.endpoint && !settings.provider)) continue;
    try {
      const { instance } = ctx.instantiateProvider(settings);
      if (instance) {
        ctx.models.set(id, instance);
        reloaded++;
      }
    } catch (err: any) {
      logger.warn(`[ModelManager] Provider reload failed for ${id}: ${err?.message || err}`);
    }
  }
  return reloaded;
}

export function persistModelRegistry(ctx: RegistryCrudContext): boolean {
  try {
    const sortedModelSettings: Record<string, any> = {};
    const sortedEntries = Object.entries(ctx.modelSettings).sort(([idA, specA], [idB, specB]) =>
      compareCatalogModels(
        {
          id: idA,
          modelName: specA?.modelName,
          kind: specA?.kind,
          vendorStatus: specA?.vendorStatus,
          runtimeStatus: modelHealthStore.getRuntimeStatus(idA, specA?.origin),
          tier: specA?.tier,
          createdAt: specA?.createdAt,
          contextWindow: specA?.contextWindow,
        },
        {
          id: idB,
          modelName: specB?.modelName,
          kind: specB?.kind,
          vendorStatus: specB?.vendorStatus,
          runtimeStatus: modelHealthStore.getRuntimeStatus(idB, specB?.origin),
          tier: specB?.tier,
          createdAt: specB?.createdAt,
          contextWindow: specB?.contextWindow,
        }
      )
    );
    for (const [id, spec] of sortedEntries) {
      sortedModelSettings[id] = spec;
    }
    const payload = buildRegistryPayload({
      defaultModelId: ctx.getDefaultModelId(),
      modelDefaults: ctx.modelDefaults,
      providerDefaults: ctx.providerDefaults,
      stages: ctx.stages,
      specialized: ctx.specialized,
      features: ctx.features,
      endpoints: ctx.endpoints,
      safetyFallbackChain: ctx.safetyFallbackChain,
      routing: ctx.routing,
      presets: ctx.presets,
      pipelinePresets: ctx.pipelinePresets,
      modelSettings: sortedModelSettings,
    });
    let targetPath = ctx.getRegistryPath();
    if (isTestEnvironment()) {
      targetPath = path.join(PATHS.data, 'models.json');
    } else {
      targetPath = path.join(PATHS.userHome, 'config', 'models.json');
      ctx.setRegistryPath(targetPath);
    }
    writeJsonAtomic(targetPath, payload);
    return true;
  } catch (err: any) {
    logger.error(`[ModelManager] Failed to persist registry: ${err.message}`);
    throw err;
  }
}

export function addModelEntry(ctx: RegistryCrudContext, id: string, spec: any = {}) {
  if (!id || typeof id !== 'string') throw new Error('Model ID is required.');
  const endpoint = spec.endpoint || 'google';
  if (!ctx.endpoints[endpoint]) {
    throw new Error(`Endpoint '${endpoint}' not found. Available endpoints: [${Object.keys(ctx.endpoints).join(', ')}]`);
  }
  const settings = buildModelSettingsFromSpec(id, endpoint, spec, ctx.getDefaultModelId());
  const { providerType, instance } = ctx.instantiateProvider(settings);
  if (!instance) throw new Error(`Provider implementation '${providerType}' not found.`);
  ctx.models.set(id, instance);
  ctx.modelSettings[id] = settings;
  ctx.saveRegistry();
  return settings;
}

export function updateModelEntrySettings(
  ctx: RegistryCrudContext,
  id: string,
  patchOrKey: Record<string, any> | string,
  value?: any
) {
  const targetId = ctx.modelSettings[id] ? id : ctx.normalizeModelId(id);
  const current = ctx.modelSettings[targetId];
  if (!current) throw new Error(`Model '${id}' not found in registry.`);
  const updated = applyModelSettingsPatch(current, patchOrKey, value);
  if (updated.endpoint || updated.provider) {
    const { providerType, instance } = ctx.instantiateProvider(updated);
    if (!instance) throw new Error(`Provider implementation '${providerType}' not found.`);
    ctx.models.set(targetId, instance);
  }
  ctx.modelSettings[targetId] = updated;
  if (updated.endpoint || updated.provider) ctx.saveRegistry();
  return { id: targetId, settings: updated, capabilities: ctx.getModelCapabilities(targetId) };
}

export function removeModelEntry(ctx: RegistryCrudContext, id: string): boolean {
  if (!ctx.modelSettings[id]) throw new Error(`Model '${id}' not found in registry.`);
  if (ctx.getDefaultModelId() === id) {
    throw new Error(`Cannot delete the default model '${id}'. Change default model first.`);
  }
  ctx.models.delete(id);
  delete ctx.modelSettings[id];
  if (ctx.getActiveModelId() === id) ctx.setActiveModelId(ctx.getDefaultModelId());
  ctx.saveRegistry();
  return true;
}

export function upsertEndpointEntry(
  ctx: { endpoints: Record<string, any>; setEndpoints(e: Record<string, any>): void; saveRegistry(): boolean },
  name: string,
  epConfig: Partial<VendorEndpointConfig> = {}
) {
  if (!name || typeof name !== 'string') throw new Error('Endpoint name is required.');
  const cleanName = name.trim();
  const endpoints = ctx.endpoints || {};
  if (!ctx.endpoints) ctx.setEndpoints(endpoints);
  endpoints[cleanName] = mergeEndpointConfig(cleanName, endpoints[cleanName] || {}, epConfig);
  ctx.saveRegistry();
  return endpoints[cleanName];
}

export function removeEndpointEntry(
  ctx: RegistryCrudContext,
  name: string,
  opts: { force?: boolean } = {}
) {
  const cleanName = String(name || '').trim();
  if (!cleanName || !ctx.endpoints?.[cleanName]) throw new Error(`Endpoint '${name}' not found.`);
  const referencing = Object.entries(ctx.modelSettings)
    .filter(([, s]) => s?.endpoint === cleanName)
    .map(([id]) => id);
  if (referencing.length > 0 && !opts.force) {
    throw new Error(
      `Endpoint '${cleanName}' is referenced by ${referencing.length} model(s): [${referencing.slice(0, 8).join(', ')}]. Pass force=true (--force) to remove both endpoint and dependent models.`
    );
  }
  if (referencing.includes(ctx.getDefaultModelId())) {
    throw new Error(
      `Cannot remove endpoint '${cleanName}': default model '${ctx.getDefaultModelId()}' uses it. Change default model first.`
    );
  }
  for (const modelId of referencing) {
    ctx.models.delete(modelId);
    delete ctx.modelSettings[modelId];
    if (ctx.getActiveModelId() === modelId) ctx.setActiveModelId(ctx.getDefaultModelId());
  }
  delete ctx.endpoints[cleanName];
  ctx.saveRegistry();
  return { removed: cleanName, removedModels: referencing };
}
