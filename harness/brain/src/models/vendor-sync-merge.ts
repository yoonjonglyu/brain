// src/models/vendor-sync-merge.ts
// Non-destructive vendor discovery merge, model ID generation, and prune protection

import { cloneDeep } from '../infra/fs-utils.js';
import {
  classifyModel,
  SYNCABLE_MODEL_KINDS,
  type ModelKind,
} from './taxonomy.js';
import {
  DEFAULT_SYNC_LIMIT_PER_KIND,
  DEFAULT_SYNC_NEW_LIMIT,
  type DiscoveredVendorModel,
  type ModelOrigin,
  type RegistrySyncState,
  type VendorDiscoveryResult,
  type VendorEndpointConfig,
  type VendorStatus,
  type VendorSyncOptions,
  type VendorSyncReport,
} from './vendor-sync-types.js';

function normalizeVendorModelName(name: string, endpointId: string, endpoint?: VendorEndpointConfig): string {
  let clean = String(name || '').trim().toLowerCase();
  if (!clean) return '';
  if (String(endpoint?.type || '').toLowerCase() === 'google') {
    clean = clean.replace(/^models\//i, '');
  }
  if (endpointId.toLowerCase() === 'ollama' || String(endpoint?.type || '').toLowerCase() === 'ollama') {
    if (clean.endsWith(':latest')) {
      clean = clean.slice(0, -':latest'.length);
    }
  }
  return clean;
}

export function buildRegistryModelId(
  endpointId: string,
  modelName: string,
  existingIds: Set<string>,
  endpoint?: VendorEndpointConfig
): string {
  let clean = String(modelName || '').trim().toLowerCase();
  if (String(endpoint?.type || '').toLowerCase() === 'google') {
    clean = clean.replace(/^models\//i, '');
  }
  if (endpointId.toLowerCase() === 'ollama' || String(endpoint?.type || '').toLowerCase() === 'ollama') {
    if (clean.endsWith(':latest')) {
      clean = clean.slice(0, -':latest'.length);
    }
  }
  clean = clean.replace(/[/:]+/g, '-').replace(/--+/g, '-').replace(/^-|-$/g, '');
  if (!clean) clean = 'model';

  const epLower = endpointId.toLowerCase();
  const unprefixedPreferred = epLower === 'google' || epLower === 'openai' || epLower === 'anthropic';
  const baseCandidate = unprefixedPreferred ? clean : `${epLower}-${clean}`;

  let candidate = baseCandidate;
  if (existingIds.has(candidate)) {
    const prefixed = candidate.startsWith(`${epLower}-`) ? candidate : `${epLower}-${clean}`;
    candidate = prefixed;
    let suffix = 2;
    while (existingIds.has(candidate)) {
      candidate = `${prefixed}-${suffix++}`;
    }
  }
  return candidate;
}

function getProtectedModelReasons(state: RegistrySyncState): Map<string, string> {
  const reasons = new Map<string, string>();
  if (state.defaultModelId) {
    reasons.set(state.defaultModelId, 'default model');
  }
  for (const [stage, id] of Object.entries(state.stages || {})) {
    if (id && !reasons.has(id)) {
      reasons.set(id, `stage:${stage}`);
    }
  }
  for (const [task, id] of Object.entries(state.specialized || {})) {
    if (id && !reasons.has(id)) {
      reasons.set(id, `specialized:${task}`);
    }
  }
  for (const [feature, id] of Object.entries(state.features || {})) {
    if (id && id !== 'auto' && !reasons.has(id)) {
      reasons.set(id, `feature:${feature}`);
    }
  }
  return reasons;
}

export function mergeVendorDiscoveryIntoRegistry(
  state: RegistrySyncState,
  discoveryResults: VendorDiscoveryResult[],
  options: VendorSyncOptions = {},
  syncedAt: string = new Date().toISOString()
): { nextState: RegistrySyncState; report: VendorSyncReport } {
  const working: RegistrySyncState = cloneDeep(state);
  const protectedReasons = getProtectedModelReasons(working);
  const existingIds = new Set(Object.keys(working.modelSettings));
  const allowedKinds = options.kinds && options.kinds.length > 0 ? new Set<ModelKind>(options.kinds) : SYNCABLE_MODEL_KINDS;

  const report: VendorSyncReport = {
    dryRun: Boolean(options.dryRun),
    syncedAt,
    endpoints: discoveryResults,
    added: [],
    addedByKind: {},
    updated: [],
    deprecated: [],
    restored: [],
    pruned: [],
    protectedFromPrune: [],
    omittedNewByEndpoint: {},
    changed: false,
  };

  for (const result of discoveryResults) {
    if (result.status !== 'ok' || !Array.isArray(result.models) || result.models.length === 0) {
      continue;
    }

    const endpointId = result.endpointId;
    const endpoint = working.endpoints[endpointId] || { type: 'openai' };

    // Build lookup of discovered models by exact lower & normalized names
    const discoveredByNorm = new Map<string, DiscoveredVendorModel>();
    for (const dm of result.models) {
      const exactKey = dm.modelName.trim().toLowerCase();
      const normKey = normalizeVendorModelName(dm.modelName, endpointId, endpoint);
      if (exactKey && !discoveredByNorm.has(exactKey)) discoveredByNorm.set(exactKey, dm);
      if (normKey && !discoveredByNorm.has(normKey)) discoveredByNorm.set(normKey, dm);
    }

    const matchedDiscoveredNames = new Set<string>();

    // 1. Update matched registered models & deprecate/prune missing models on this endpoint
    for (const [modelId, settings] of Object.entries(working.modelSettings)) {
      if (!settings || settings.endpoint !== endpointId) continue;
      if (settings.origin === 'local-engine') continue;

      const regModelName = String(settings.modelName || modelId);
      const exactKey = regModelName.trim().toLowerCase();
      const normKey = normalizeVendorModelName(regModelName, endpointId, endpoint);
      const matched = discoveredByNorm.get(exactKey) || discoveredByNorm.get(normKey);

      if (matched) {
        matchedDiscoveredNames.add(matched.modelName.trim().toLowerCase());
        matchedDiscoveredNames.add(normalizeVendorModelName(matched.modelName, endpointId, endpoint));

        const changes: string[] = [];
        const isCustom = settings.origin === 'custom';
        const overrides = new Set<string>(Array.isArray(settings.userOverrides) ? settings.userOverrides : []);

        const classified = classifyModel({
          modelName: matched.modelName,
          endpointId,
          rawMeta: matched.rawMeta,
          existingSettings: settings,
          remoteCatalog: options.remoteCatalog,
          adapterCapabilities: {
            inputModalities: matched.inputModalities,
            outputModalities: matched.outputModalities,
            ollamaCapabilities: matched.ollamaCapabilities,
            googleMethods: matched.googleMethods,
            supportsTools: matched.supportsTools,
            supportsReasoning: matched.supportsReasoning,
            supportsStructuredOutput: matched.supportsStructuredOutput,
            supportsVision: matched.supportsVision,
          },
        });

        if (settings.vendorStatus === 'deprecated') {
          report.restored.push({ id: modelId, endpoint: endpointId, modelName: regModelName });
          changes.push('vendorStatus: deprecated -> available');
        } else if (settings.vendorStatus !== 'available') {
          changes.push(`vendorStatus: ${settings.vendorStatus || 'unset'} -> available`);
        }
        settings.vendorStatus = 'available';
        settings.lastSyncedAt = syncedAt;
        if (settings.deprecatedAt !== undefined) {
          delete settings.deprecatedAt;
        }

        // Kind / Runtime / Modalities (strictly respecting userOverrides)
        if (!overrides.has('kind') && settings.kind !== classified.kind) {
          if (!isCustom || !settings.kind) {
            changes.push(`kind: ${settings.kind ?? 'unset'} -> ${classified.kind}`);
            settings.kind = classified.kind;
            settings.classification = { source: classified.source, confidence: classified.confidence };
          }
        }
        if (!overrides.has('runtime') && settings.runtime !== classified.runtime) {
          if (!isCustom || !settings.runtime) {
            settings.runtime = classified.runtime;
          }
        }
        if (!overrides.has('modalities') && !overrides.has('modalities.input') && !overrides.has('modalities.output')) {
          const curModKey = JSON.stringify(settings.modalities || null);
          const nextModKey = JSON.stringify(classified.modalities);
          if ((!isCustom || !settings.modalities) && curModKey !== nextModKey) {
            settings.modalities = classified.modalities;
            changes.push(`modalities: ${classified.modalities.input.join(',')}->${classified.modalities.output.join(',')}`);
          }
        }

        // Context window
        if (
          matched.contextWindow &&
          matched.contextWindow > 0 &&
          !overrides.has('contextWindow') &&
          settings.contextWindow !== matched.contextWindow
        ) {
          if (!isCustom || !settings.contextWindow) {
            changes.push(`contextWindow: ${settings.contextWindow ?? 'unset'} -> ${matched.contextWindow}`);
            settings.contextWindow = matched.contextWindow;
          }
        }

        // Max output tokens
        if (
          matched.maxOutputTokens &&
          matched.maxOutputTokens > 0 &&
          !overrides.has('maxOutputTokens') &&
          settings.maxOutputTokens !== matched.maxOutputTokens
        ) {
          if (!isCustom || !settings.maxOutputTokens) {
            changes.push(`maxOutputTokens: ${settings.maxOutputTokens ?? 'unset'} -> ${matched.maxOutputTokens}`);
            settings.maxOutputTokens = matched.maxOutputTokens;
          }
        }

        // Pricing
        if (
          matched.pricing &&
          !overrides.has('pricing') &&
          !overrides.has('pricing.inputPer1M') &&
          !overrides.has('pricing.outputPer1M')
        ) {
          const curIn = settings.pricing?.inputPer1M;
          const curOut = settings.pricing?.outputPer1M;
          if (!isCustom || !settings.pricing) {
            if (curIn !== matched.pricing.inputPer1M || curOut !== matched.pricing.outputPer1M) {
              changes.push(
                `pricing: ${curIn ?? '?'}/${curOut ?? '?'} -> ${matched.pricing.inputPer1M}/${matched.pricing.outputPer1M}`
              );
              settings.pricing = { ...matched.pricing };
            }
          }
        }

        // Vision capability
        const nextVision = typeof matched.supportsVision === 'boolean' ? matched.supportsVision : classified.supportsVision;
        if (
          typeof nextVision === 'boolean' &&
          !overrides.has('capabilities') &&
          !overrides.has('capabilities.supportsVision')
        ) {
          const curVision = settings.capabilities?.supportsVision;
          if (!isCustom || curVision === undefined) {
            if (curVision !== nextVision) {
              if (!settings.capabilities || typeof settings.capabilities !== 'object') {
                settings.capabilities = {};
              }
              changes.push(`capabilities.supportsVision: ${curVision ?? 'unset'} -> ${nextVision}`);
              settings.capabilities.supportsVision = nextVision;
            }
          }
        }

        // Tools / Reasoning capabilities
        if (
          typeof classified.supportsTools === 'boolean' &&
          !overrides.has('capabilities') &&
          !overrides.has('capabilities.supportsTools')
        ) {
          if (!settings.capabilities || typeof settings.capabilities !== 'object') settings.capabilities = {};
          if (settings.capabilities.supportsTools !== classified.supportsTools) {
            settings.capabilities.supportsTools = classified.supportsTools;
          }
        }
        if (
          typeof classified.supportsReasoning === 'boolean' &&
          !overrides.has('capabilities') &&
          !overrides.has('capabilities.supportsReasoning')
        ) {
          if (!settings.capabilities || typeof settings.capabilities !== 'object') settings.capabilities = {};
          if (settings.capabilities.supportsReasoning !== classified.supportsReasoning) {
            settings.capabilities.supportsReasoning = classified.supportsReasoning;
          }
        }

        if (changes.length > 0) {
          report.updated.push({ id: modelId, endpoint: endpointId, changes });
          report.changed = true;
        }
      } else {
        // Model belongs to this endpoint, endpoint succeeded with non-empty catalog, but model is missing
        const wasDeprecated = settings.vendorStatus === 'deprecated';
        settings.vendorStatus = 'deprecated';
        settings.lastSyncedAt = syncedAt;
        if (!settings.deprecatedAt) {
          settings.deprecatedAt = syncedAt;
        }
        if (!wasDeprecated) {
          report.deprecated.push({ id: modelId, endpoint: endpointId, modelName: regModelName });
          report.changed = true;
        }

        if (options.prune) {
          const protectedByCustom = settings.origin === 'custom';
          const refReason = protectedReasons.get(modelId);
          if (protectedByCustom) {
            report.protectedFromPrune.push({ id: modelId, reason: 'custom origin' });
          } else if (refReason) {
            report.protectedFromPrune.push({ id: modelId, reason: refReason });
          } else {
            delete working.modelSettings[modelId];
            existingIds.delete(modelId);
            report.pruned.push({ id: modelId, endpoint: endpointId, modelName: regModelName });
            report.changed = true;
          }
        }
      }
    }

    // 2. Auto-add newly discovered models across all syncable kinds (default: true)
    const shouldAddNew = options.addNew !== false;
    if (shouldAddNew) {
      const filterText = String(options.filter ?? endpoint.syncFilter ?? '').trim().toLowerCase();
      const rawLimit = options.limit ?? endpoint.syncLimit;
      const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit) ? rawLimit : DEFAULT_SYNC_NEW_LIMIT;
      const limitPerKind =
        typeof options.limitPerKind === 'number' && Number.isFinite(options.limitPerKind)
          ? options.limitPerKind
          : DEFAULT_SYNC_LIMIT_PER_KIND;

      const classifiedCandidates = result.models
        .filter((dm) => {
          const exactKey = dm.modelName.trim().toLowerCase();
          const normKey = normalizeVendorModelName(dm.modelName, endpointId, endpoint);
          if (matchedDiscoveredNames.has(exactKey) || matchedDiscoveredNames.has(normKey)) {
            return false;
          }
          if (filterText && !dm.modelName.toLowerCase().includes(filterText) && !String(dm.displayName || '').toLowerCase().includes(filterText)) {
            return false;
          }
          return true;
        })
        .map((dm) => ({
          dm,
          classified: classifyModel({
            modelName: dm.modelName,
            endpointId,
            rawMeta: dm.rawMeta,
            remoteCatalog: options.remoteCatalog,
            adapterCapabilities: {
              inputModalities: dm.inputModalities,
              outputModalities: dm.outputModalities,
              ollamaCapabilities: dm.ollamaCapabilities,
              googleMethods: dm.googleMethods,
              supportsTools: dm.supportsTools,
              supportsReasoning: dm.supportsReasoning,
              supportsStructuredOutput: dm.supportsStructuredOutput,
              supportsVision: dm.supportsVision,
            },
          }),
        }))
        .filter(({ classified }) => allowedKinds.has(classified.kind));

      classifiedCandidates.sort((a, b) => {
        const ca = a.dm.createdAt || 0;
        const cb = b.dm.createdAt || 0;
        if (cb !== ca) return cb - ca;
        const cwa = a.dm.contextWindow || 0;
        const cwb = b.dm.contextWindow || 0;
        if (cwb !== cwa) return cwb - cwa;
        return a.dm.modelName.localeCompare(b.dm.modelName);
      });

      // Enforce per-kind quota so a large burst of one kind never starves other kinds
      const keptByKind = new Map<ModelKind, number>();
      let selected: typeof classifiedCandidates = [];
      for (const item of classifiedCandidates) {
        const k = item.classified.kind;
        const count = keptByKind.get(k) || 0;
        if (limitPerKind > 0 && count >= limitPerKind) continue;
        keptByKind.set(k, count + 1);
        selected.push(item);
      }

      if (limit > 0 && selected.length > limit) {
        report.omittedNewByEndpoint[endpointId] = classifiedCandidates.length - limit;
        selected = selected.slice(0, limit);
      } else if (classifiedCandidates.length > selected.length) {
        report.omittedNewByEndpoint[endpointId] = classifiedCandidates.length - selected.length;
      }

      for (const { dm, classified } of selected) {
        const newId = buildRegistryModelId(endpointId, dm.modelName, existingIds, endpoint);
        existingIds.add(newId);

        const caps: Record<string, any> = {
          supportsVision: classified.supportsVision,
          ...(typeof classified.supportsTools === 'boolean' ? { supportsTools: classified.supportsTools } : {}),
          ...(typeof classified.supportsReasoning === 'boolean' ? { supportsReasoning: classified.supportsReasoning } : {}),
          ...(typeof classified.supportsStructuredOutput === 'boolean'
            ? { supportsStructuredOutput: classified.supportsStructuredOutput }
            : {}),
        };

        const newEntry: Record<string, any> = {
          endpoint: endpointId,
          modelName: dm.modelName,
          origin: 'vendor-sync' as ModelOrigin,
          vendorStatus: 'available' as VendorStatus,
          lastSyncedAt: syncedAt,
          kind: classified.kind,
          runtime: classified.runtime,
          modalities: classified.modalities,
          classification: {
            source: classified.source,
            confidence: classified.confidence,
          },
          tier: 2,
          temperature: 0.7,
          contextWindow: dm.contextWindow && dm.contextWindow > 0 ? dm.contextWindow : 128000,
          ...(classified.kind === 'chat' ? { fallback: working.defaultModelId } : {}),
          ...(dm.maxOutputTokens && dm.maxOutputTokens > 0 ? { maxOutputTokens: dm.maxOutputTokens } : {}),
          ...(dm.isLocal ? { isLocal: true } : {}),
          ...(dm.pricing ? { pricing: { ...dm.pricing } } : {}),
          capabilities: caps,
        };

        working.modelSettings[newId] = newEntry;
        report.added.push({
          id: newId,
          endpoint: endpointId,
          modelName: dm.modelName,
          kind: classified.kind,
          contextWindow: newEntry.contextWindow,
        });
        report.addedByKind[classified.kind] = (report.addedByKind[classified.kind] || 0) + 1;
        report.changed = true;
      }
    }
  }

  return { nextState: working, report };
}
