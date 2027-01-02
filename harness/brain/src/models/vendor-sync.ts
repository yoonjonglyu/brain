// src/models/vendor-sync.ts
// Protocol-driven Vendor Model Catalog Discovery & Non-Destructive Registry Sync

import { loadRemoteOpenCatalog } from './taxonomy.js';
import {
  type RegistrySyncState,
  type VendorDiscoveryResult,
  type VendorEndpointConfig,
  type VendorSyncOptions,
  type VendorSyncReport,
} from './vendor-sync-types.js';
import {
  vendorDiscoveryRegistry,
  type VendorDiscoveryRegistry,
} from './vendor-sync-adapters.js';
import { mergeVendorDiscoveryIntoRegistry } from './vendor-sync-merge.js';

export * from './vendor-sync-types.js';
export * from './vendor-sync-adapters.js';
export * from './vendor-sync-merge.js';

export async function syncVendorCatalogEngine(
  state: RegistrySyncState,
  resolveApiKey: (endpoint: VendorEndpointConfig) => string | undefined,
  options: VendorSyncOptions = {},
  registry: VendorDiscoveryRegistry = vendorDiscoveryRegistry
): Promise<{ nextState: RegistrySyncState; report: VendorSyncReport }> {
  const fetchFn = options.fetchFn || globalThis.fetch;
  const hasCustomFetch = Boolean(options.fetchFn);
  const timeoutMs = options.timeoutMs ?? 8000;
  const targetEndpointIds =
    options.endpoints && options.endpoints.length > 0
      ? options.endpoints.map((e) => e.trim()).filter(Boolean)
      : Object.keys(state.endpoints || {});

  const explicitTarget = Boolean(options.endpoints && options.endpoints.length > 0);
  const results: VendorDiscoveryResult[] = [];

  for (const endpointId of targetEndpointIds) {
    const start = Date.now();
    const ep = state.endpoints?.[endpointId];
    if (!ep) {
      results.push({
        endpointId,
        adapterId: 'none',
        status: 'error',
        models: [],
        reason: `Endpoint '${endpointId}' is not registered`,
        durationMs: Date.now() - start,
      });
      continue;
    }

    if (ep.syncEnabled === false && !explicitTarget) {
      results.push({
        endpointId,
        adapterId: 'disabled',
        status: 'skipped',
        models: [],
        reason: 'syncEnabled is false',
        durationMs: Date.now() - start,
      });
      continue;
    }

    const apiKey = resolveApiKey(ep);
    const isUnconfiguredKeyedEndpoint = Boolean(ep.apiKeyConfig) && !apiKey;
    if (isUnconfiguredKeyedEndpoint && !explicitTarget && !options.includeUnconfigured) {
      results.push({
        endpointId,
        adapterId: registry.resolve(endpointId, ep).id,
        status: 'skipped',
        models: [],
        reason: `API key not configured (${ep.apiKeyConfig})`,
        durationMs: Date.now() - start,
      });
      continue;
    }

    const adapter = registry.resolve(endpointId, ep);
    try {
      const outcome = await adapter.discover({
        endpointId,
        endpoint: ep,
        apiKey,
        timeoutMs,
        fetchFn,
        hasCustomFetch,
      });
      results.push({
        endpointId,
        adapterId: adapter.id,
        ...outcome,
        durationMs: Date.now() - start,
      });
    } catch (err: any) {
      results.push({
        endpointId,
        adapterId: adapter.id,
        status: 'error',
        models: [],
        reason: err?.message || String(err),
        durationMs: Date.now() - start,
      });
    }
  }

  const shouldUseRemoteCatalog =
    options.remoteCatalog !== undefined
      ? false
      : options.useRemoteCatalog ?? (process.env.BRAIN_MODEL_CATALOG_REMOTE !== 'false' && !hasCustomFetch);

  const remoteCatalog =
    options.remoteCatalog ??
    (shouldUseRemoteCatalog
      ? await loadRemoteOpenCatalog({
          url: options.remoteCatalogUrl,
          timeoutMs: Math.min(timeoutMs, 5000),
          fetchFn: options.fetchFn,
        })
      : undefined);

  const syncedAt = new Date().toISOString();
  const merged = mergeVendorDiscoveryIntoRegistry(
    state,
    results,
    { ...options, ...(remoteCatalog ? { remoteCatalog } : {}) },
    syncedAt
  );
  return {
    nextState: options.dryRun ? state : merged.nextState,
    report: merged.report,
  };
}

function formatBoundedList(items: string[], maxItems: number = 15): string[] {
  if (items.length <= maxItems) return items;
  return [...items.slice(0, maxItems), `  ... and ${items.length - maxItems} more`];
}

export function formatVendorSyncReport(report: VendorSyncReport): string {
  const modeLabel = report.dryRun ? ' [DRY RUN — no changes saved]' : '';
  const lines: string[] = [`=== 🔄 Vendor Model Catalog Sync${modeLabel} ===`, `Synced At: ${report.syncedAt}`, ''];

  lines.push('Endpoints:');
  for (const ep of report.endpoints) {
    const icon =
      ep.status === 'ok'
        ? '✅'
        : ep.status === 'skipped'
        ? '⏭️'
        : ep.status === 'unreachable'
        ? '⚠️'
        : '❌';
    const detail =
      ep.status === 'ok'
        ? `${ep.models.length} models (${ep.durationMs}ms)`
        : `${ep.status}${ep.reason ? `: ${ep.reason}` : ''}`;
    lines.push(`• ${icon} ${ep.endpointId} [${ep.adapterId}] — ${detail}`);
  }

  lines.push('');
  const kindBreakdown = Object.entries(report.addedByKind || {})
    .map(([k, n]) => `${k}:${n}`)
    .join(', ');
  lines.push(
    `Summary: +${report.added.length} added${kindBreakdown ? ` (${kindBreakdown})` : ''}, ${report.updated.length} updated, ${report.restored.length} restored, ${report.deprecated.length} deprecated, ${report.pruned.length} pruned`
  );

  if (report.added.length > 0) {
    lines.push('');
    lines.push('Added Models:');
    lines.push(
      ...formatBoundedList(
        report.added.map((m) => `  + ${m.id} [${m.endpoint}/${m.kind}] -> ${m.modelName} (Ctx: ${m.contextWindow || 'default'})`)
      )
    );
  }

  if (report.updated.length > 0) {
    lines.push('');
    lines.push('Updated Models:');
    lines.push(
      ...formatBoundedList(
        report.updated.map((m) => `  ~ ${m.id} [${m.endpoint}]: ${m.changes.join(', ')}`)
      )
    );
  }

  if (report.deprecated.length > 0) {
    lines.push('');
    lines.push('Deprecated (soft-disabled from fallback routing):');
    lines.push(
      ...formatBoundedList(
        report.deprecated.map((m) => `  ! ${m.id} [${m.endpoint}] (${m.modelName})`)
      )
    );
  }

  if (report.pruned.length > 0) {
    lines.push('');
    lines.push('Pruned Models:');
    lines.push(
      ...formatBoundedList(report.pruned.map((m) => `  - ${m.id} [${m.endpoint}] (${m.modelName})`))
    );
  }

  if (report.protectedFromPrune.length > 0) {
    lines.push('');
    lines.push('Protected from Prune:');
    lines.push(
      ...formatBoundedList(report.protectedFromPrune.map((p) => `  🛡️ ${p.id} (${p.reason})`))
    );
  }

  if (report.probed && report.probed.length > 0) {
    lines.push('');
    lines.push('Auto-Probed Models:');
    lines.push(
      ...formatBoundedList(
        report.probed.map((p) => {
          const icon =
            p.status === 'verified'
              ? '✅'
              : p.status === 'account_unavailable' || p.status === 'non_chat'
              ? '🚫'
              : '⚠️';
          return `  ${icon} ${p.id} [${p.endpoint}] -> ${p.status} (${p.durationMs}ms${p.reason ? `: ${p.reason}` : ''})`;
        })
      )
    );
  }

  if (report.enriched && report.enriched.length > 0) {
    lines.push('');
    lines.push('Auto-Enriched Metadata:');
    lines.push(
      ...formatBoundedList(
        report.enriched.map((e) => `  ✨ ${e.id}: [${e.fields.join(', ')}] (${e.source})`)
      )
    );
  }

  if (report.healedSlots && report.healedSlots.length > 0) {
    lines.push('');
    lines.push('Auto-Healed Unavailable Slots:');
    lines.push(
      ...formatBoundedList(
        report.healedSlots.map((h) => `  🩹 ${h.slot}: ${h.from} -> ${h.to}`)
      )
    );
  }

  const omittedEntries = Object.entries(report.omittedNewByEndpoint).filter(([, count]) => count > 0);
  if (omittedEntries.length > 0) {
    lines.push('');
    lines.push(
      `Note: Omitted extra new models due to limit — ${omittedEntries.map(([ep, n]) => `${ep}: ${n} more`).join(', ')} (use --limit 0 or --filter <text> to refine).`
    );
  }

  return lines.join('\n');
}

