// src/models/vendor-sync-types.ts
// Shared types & constants for protocol-driven Vendor Model Catalog Discovery & Registry Sync

import type { ModelKind, RemoteOpenCatalogIndex } from './taxonomy.js';

export type VendorStatus = 'available' | 'deprecated' | 'unverified';
export type ModelOrigin = 'builtin' | 'vendor-sync' | 'custom' | 'local-engine';

export interface VendorEndpointConfig {
  type: string;
  description?: string;
  baseURL?: string;
  apiKeyConfig?: string | null;
  discoveryUrl?: string;
  syncEnabled?: boolean;
  syncLimit?: number;
  syncFilter?: string;
  isLocal?: boolean;
}

export interface DiscoveredVendorModel {
  modelName: string;
  displayName?: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  pricing?: {
    inputPer1M: number;
    outputPer1M: number;
  };
  supportsVision?: boolean;
  supportsTools?: boolean;
  supportsReasoning?: boolean;
  supportsStructuredOutput?: boolean;
  inputModalities?: string[];
  outputModalities?: string[];
  ollamaCapabilities?: string[];
  googleMethods?: string[];
  parameterCountB?: number;
  ollamaNumCtx?: number;
  isLocal?: boolean;
  createdAt?: number;
  rawMeta?: Record<string, any>;
}

export interface VendorDiscoveryResult {
  endpointId: string;
  adapterId: string;
  status: 'ok' | 'skipped' | 'unreachable' | 'error';
  models: DiscoveredVendorModel[];
  reason?: string;
  durationMs: number;
}

export interface VendorProbeResult {
  id: string;
  endpoint: string;
  status: 'verified' | 'account_unavailable' | 'non_chat' | 'unverified';
  durationMs: number;
  reason?: string;
}

export interface VendorSyncOptions {
  endpoints?: string[];
  dryRun?: boolean;
  addNew?: boolean;
  prune?: boolean;
  filter?: string;
  limit?: number;
  limitPerKind?: number;
  kinds?: ModelKind[];
  useRemoteCatalog?: boolean;
  remoteCatalogUrl?: string;
  remoteCatalog?: RemoteOpenCatalogIndex;
  autoEnrich?: boolean;
  autoHealSlots?: boolean;
  includeUnconfigured?: boolean;
  timeoutMs?: number;
  probe?: boolean;
  probeLimit?: number;
  probeTimeoutMs?: number;
  fetchFn?: typeof fetch;
}

export interface VendorSyncReport {
  dryRun: boolean;
  syncedAt: string;
  endpoints: VendorDiscoveryResult[];
  added: Array<{ id: string; endpoint: string; modelName: string; kind: ModelKind; contextWindow?: number }>;
  addedByKind: Record<string, number>;
  updated: Array<{ id: string; endpoint: string; changes: string[] }>;
  deprecated: Array<{ id: string; endpoint: string; modelName: string }>;
  restored: Array<{ id: string; endpoint: string; modelName: string }>;
  pruned: Array<{ id: string; endpoint: string; modelName: string }>;
  protectedFromPrune: Array<{ id: string; reason: string }>;
  probed?: VendorProbeResult[];
  enriched?: Array<{ id: string; fields: string[]; source: string }>;
  healedSlots?: Array<{ slot: string; from: string; to: string }>;
  omittedNewByEndpoint: Record<string, number>;
  changed: boolean;
}

export interface DiscoveryAdapterContext {
  endpointId: string;
  endpoint: VendorEndpointConfig;
  apiKey?: string;
  timeoutMs: number;
  fetchFn: typeof fetch;
  hasCustomFetch: boolean;
}

export interface VendorDiscoveryAdapter {
  id: string;
  matches: (endpointId: string, endpoint: VendorEndpointConfig) => boolean;
  discover: (ctx: DiscoveryAdapterContext) => Promise<Omit<VendorDiscoveryResult, 'endpointId' | 'adapterId' | 'durationMs'>>;
}

export interface RegistrySyncState {
  defaultModelId: string;
  stages: Record<string, string>;
  specialized: Record<string, string>;
  features?: Record<string, string>;
  endpoints: Record<string, VendorEndpointConfig>;
  modelSettings: Record<string, Record<string, any>>;
}

export const DEFAULT_SYNC_NEW_LIMIT = 25;
export const DEFAULT_SYNC_LIMIT_PER_KIND = 15;
