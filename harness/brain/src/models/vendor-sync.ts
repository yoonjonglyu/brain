// src/models/vendor-sync.ts
// Protocol-driven Vendor Model Catalog Discovery & Non-Destructive Registry Sync

import { assertSafePublicUrl } from '../guards/ssrf-guard.js';
import { cloneDeep } from '../infra/fs-utils.js';
import { DEFAULT_OLLAMA_BASE_URL } from '../infra/defaults.js';
import {
  classifyModel,
  loadRemoteOpenCatalog,
  SYNCABLE_MODEL_KINDS,
  type ModelKind,
  type RemoteOpenCatalogIndex,
} from './taxonomy.js';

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

const DEFAULT_SYNC_NEW_LIMIT = 25;
const DEFAULT_SYNC_LIMIT_PER_KIND = 15;

function isLoopbackHost(hostname: string): boolean {
  const clean = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  return clean === 'localhost' || clean.endsWith('.localhost') || clean === '127.0.0.1' || clean === '::1';
}

export async function validateDiscoveryUrl(
  rawUrl: string,
  endpointId: string,
  endpoint: VendorEndpointConfig,
  hasCustomFetch: boolean = false
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error(`Security Violation: Invalid discovery URL '${rawUrl}'.`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Security Violation: Unsupported URL protocol '${parsed.protocol}'.`);
  }

  if (hasCustomFetch) {
    return parsed;
  }

  const isLocalEndpoint =
    Boolean(endpoint.isLocal) ||
    String(endpoint.type || '').toLowerCase() === 'ollama' ||
    endpointId.toLowerCase() === 'ollama' ||
    isLoopbackHost(parsed.hostname);

  if (isLocalEndpoint && isLoopbackHost(parsed.hostname)) {
    return assertSafePublicUrl(parsed.toString(), { allowLocalhost: true });
  }

  return assertSafePublicUrl(parsed.toString(), { allowLocalhost: false });
}

export function isChatCapableModelId(modelName: string, rawMeta?: Record<string, any>): boolean {
  const name = String(modelName || '').trim();
  if (!name) return false;
  return classifyModel({ modelName: name, rawMeta }).kind === 'chat';
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  fetchFn: typeof fetch
): Promise<{ ok: boolean; status: number; data: any; networkError?: string; timedOut?: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      ...init,
      signal: controller.signal,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err: any) {
    const msg = String(err?.message || err || 'Network error');
    const timedOut = err?.name === 'AbortError' || /abort|timeout/i.test(msg);
    return {
      ok: false,
      status: 0,
      data: null,
      networkError: msg,
      timedOut,
    };
  } finally {
    clearTimeout(timer);
  }
}

function normalizePricePer1M(rawPerToken: unknown): number | undefined {
  if (rawPerToken === undefined || rawPerToken === null || rawPerToken === '') return undefined;
  const num = Number(rawPerToken);
  if (!Number.isFinite(num) || num < 0) return undefined;
  return Math.round(num * 1_000_000 * 10000) / 10000;
}

function normalizeOllamaRoot(baseURL?: string): string {
  const raw = String(baseURL || DEFAULT_OLLAMA_BASE_URL).trim().replace(/\/+$/, '');
  return raw.replace(/\/v1$/i, '');
}

function extractOpenAiLikeDiscoveryUrl(endpoint: VendorEndpointConfig): string {
  if (endpoint.discoveryUrl) return endpoint.discoveryUrl.trim();
  const base = String(endpoint.baseURL || '').trim().replace(/\/+$/, '');
  if (base) {
    return base.endsWith('/models') ? base : `${base}/models`;
  }
  return 'https://api.openai.com/v1/models';
}

const googleAdapter: VendorDiscoveryAdapter = {
  id: 'google',
  matches: (_endpointId, endpoint) => String(endpoint.type || '').toLowerCase() === 'google',
  async discover(ctx) {
    if (!ctx.apiKey) {
      return { status: 'skipped', models: [], reason: 'API key not configured' };
    }

    const baseUrl =
      ctx.endpoint.discoveryUrl?.trim() ||
      (ctx.endpoint.baseURL
        ? `${ctx.endpoint.baseURL.replace(/\/+$/, '')}/models?pageSize=200`
        : 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200');

    await validateDiscoveryUrl(baseUrl, ctx.endpointId, ctx.endpoint, ctx.hasCustomFetch);

    const discovered: DiscoveredVendorModel[] = [];
    let pageToken: string | undefined;
    let pages = 0;

    while (pages < 5) {
      pages++;
      const parsed = new URL(baseUrl);
      if (pageToken) {
        parsed.searchParams.set('pageToken', pageToken);
      }

      const res = await fetchJsonWithTimeout(
        parsed.toString(),
        {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            'x-goog-api-key': ctx.apiKey,
          },
        },
        ctx.timeoutMs,
        ctx.fetchFn
      );

      if (res.networkError) {
        return { status: 'unreachable', models: [], reason: res.networkError };
      }
      if (!res.ok || !res.data || typeof res.data !== 'object') {
        const apiMsg = res.data?.error?.message || `HTTP ${res.status}`;
        return { status: 'error', models: [], reason: apiMsg };
      }

      const list = Array.isArray(res.data.models) ? res.data.models : [];
      for (const m of list) {
        const rawName = String(m?.name || '');
        if (!rawName) continue;
        const methods: string[] = Array.isArray(m?.supportedGenerationMethods)
          ? m.supportedGenerationMethods.map((v: any) => String(v))
          : [];
        const supportedAny =
          methods.length === 0 ||
          methods.some((mt) =>
            ['generateContent', 'embedContent', 'batchEmbedContents', 'bidiGenerateContent', 'predict', 'predictLongRunning'].includes(mt)
          );
        if (!supportedAny) continue;

        const cleanName = rawName.replace(/^models\//i, '').trim();
        const inputLimit = Number(m?.inputTokenLimit);
        const outputLimit = Number(m?.outputTokenLimit);
        const lower = cleanName.toLowerCase();
        const inferredVision =
          lower.includes('gemini') ||
          lower.includes('gemma-3') ||
          lower.includes('gemma-4') ||
          lower.includes('vision');

        discovered.push({
          modelName: cleanName,
          displayName: typeof m?.displayName === 'string' ? m.displayName : undefined,
          contextWindow: Number.isFinite(inputLimit) && inputLimit > 0 ? inputLimit : undefined,
          maxOutputTokens: Number.isFinite(outputLimit) && outputLimit > 0 ? outputLimit : undefined,
          supportsVision: inferredVision,
          ...(methods.length > 0 ? { googleMethods: methods } : {}),
          rawMeta: m,
        });
      }

      pageToken = typeof res.data.nextPageToken === 'string' && res.data.nextPageToken ? res.data.nextPageToken : undefined;
      if (!pageToken) break;
    }

    return { status: 'ok', models: discovered };
  },
};

const openrouterAdapter: VendorDiscoveryAdapter = {
  id: 'openrouter',
  matches: (endpointId, endpoint) =>
    endpointId.toLowerCase() === 'openrouter' ||
    String(endpoint.baseURL || '').toLowerCase().includes('openrouter.ai'),
  async discover(ctx) {
    const targetUrl = ctx.endpoint.discoveryUrl?.trim() || 'https://openrouter.ai/api/v1/models?output_modalities=all';
    await validateDiscoveryUrl(targetUrl, ctx.endpointId, ctx.endpoint, ctx.hasCustomFetch);

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (ctx.apiKey) {
      headers.Authorization = `Bearer ${ctx.apiKey}`;
    }

    const res = await fetchJsonWithTimeout(targetUrl, { method: 'GET', headers }, ctx.timeoutMs, ctx.fetchFn);
    if (res.networkError) {
      return { status: 'unreachable', models: [], reason: res.networkError };
    }
    if (!res.ok || !res.data || typeof res.data !== 'object') {
      const apiMsg = res.data?.error?.message || `HTTP ${res.status}`;
      return { status: 'error', models: [], reason: apiMsg };
    }

    const rawList = Array.isArray(res.data.data) ? res.data.data : [];
    const discovered: DiscoveredVendorModel[] = [];

    for (const m of rawList) {
      const modelName = String(m?.id || '').trim();
      if (!modelName) continue;

      const ctxLen = Number(m?.context_length ?? m?.top_provider?.context_length);
      const maxOut = Number(m?.top_provider?.max_completion_tokens);
      const inputPer1M = normalizePricePer1M(m?.pricing?.prompt);
      const outputPer1M = normalizePricePer1M(m?.pricing?.completion);

      const inputModalities: string[] = Array.isArray(m?.architecture?.input_modalities)
        ? m.architecture.input_modalities.map((v: any) => String(v).toLowerCase())
        : [];
      const outputModalities: string[] = Array.isArray(m?.architecture?.output_modalities)
        ? m.architecture.output_modalities.map((v: any) => String(v).toLowerCase())
        : [];
      const modalityStr = String(m?.architecture?.modality || '').toLowerCase();
      const supportsVision =
        inputModalities.includes('image') ||
        (modalityStr ? modalityStr.split('->')[0].includes('image') : undefined);

      const supportedParams: string[] = Array.isArray(m?.supported_parameters)
        ? m.supported_parameters.map((v: any) => String(v).toLowerCase())
        : [];

      const createdAt = Number(m?.created);

      discovered.push({
        modelName,
        displayName: typeof m?.name === 'string' ? m.name : undefined,
        contextWindow: Number.isFinite(ctxLen) && ctxLen > 0 ? ctxLen : undefined,
        maxOutputTokens: Number.isFinite(maxOut) && maxOut > 0 ? maxOut : undefined,
        ...(inputPer1M !== undefined && outputPer1M !== undefined
          ? { pricing: { inputPer1M, outputPer1M } }
          : {}),
        ...(inputModalities.length > 0 ? { inputModalities } : {}),
        ...(outputModalities.length > 0 ? { outputModalities } : {}),
        ...(supportsVision !== undefined ? { supportsVision } : {}),
        ...(supportedParams.length > 0
          ? {
              supportsTools: supportedParams.includes('tools'),
              supportsReasoning: supportedParams.includes('reasoning') || supportedParams.includes('include_reasoning'),
              supportsStructuredOutput: supportedParams.includes('structured_outputs') || supportedParams.includes('response_format'),
            }
          : {}),
        ...(Number.isFinite(createdAt) && createdAt > 0 ? { createdAt } : {}),
        rawMeta: m,
      });
    }

    return { status: 'ok', models: discovered };
  },
};

const anthropicAdapter: VendorDiscoveryAdapter = {
  id: 'anthropic',
  matches: (_endpointId, endpoint) => String(endpoint.type || '').toLowerCase() === 'anthropic',
  async discover(ctx) {
    if (!ctx.apiKey) {
      return { status: 'skipped', models: [], reason: 'API key not configured' };
    }

    const baseUrl =
      ctx.endpoint.discoveryUrl?.trim() ||
      (ctx.endpoint.baseURL
        ? `${ctx.endpoint.baseURL.replace(/\/+$/, '')}/models?limit=100`
        : 'https://api.anthropic.com/v1/models?limit=100');

    await validateDiscoveryUrl(baseUrl, ctx.endpointId, ctx.endpoint, ctx.hasCustomFetch);

    const res = await fetchJsonWithTimeout(
      baseUrl,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'x-api-key': ctx.apiKey,
          'anthropic-version': '2023-06-01',
        },
      },
      ctx.timeoutMs,
      ctx.fetchFn
    );

    if (res.networkError) {
      return { status: 'unreachable', models: [], reason: res.networkError };
    }
    if (!res.ok || !res.data || typeof res.data !== 'object') {
      const apiMsg = res.data?.error?.message || `HTTP ${res.status}`;
      return { status: 'error', models: [], reason: apiMsg };
    }

    const rawList = Array.isArray(res.data.data) ? res.data.data : [];
    const discovered: DiscoveredVendorModel[] = rawList
      .map((m: any): DiscoveredVendorModel | null => {
        const modelName = String(m?.id || '').trim();
        if (!modelName) return null;
        const maxInput = Number(m?.max_input_tokens ?? m?.context_window);
        const maxOut = Number(m?.max_tokens ?? m?.max_output_tokens);
        const createdMs = m?.created_at ? Date.parse(String(m.created_at)) : NaN;
        return {
          modelName,
          displayName: typeof m?.display_name === 'string' ? m.display_name : undefined,
          contextWindow: Number.isFinite(maxInput) && maxInput > 0 ? maxInput : undefined,
          maxOutputTokens: Number.isFinite(maxOut) && maxOut > 0 ? maxOut : undefined,
          ...(Number.isFinite(createdMs) && createdMs > 0 ? { createdAt: Math.floor(createdMs / 1000) } : {}),
          rawMeta: m,
        };
      })
      .filter(Boolean) as DiscoveredVendorModel[];

    return { status: 'ok', models: discovered };
  },
};

function extractOllamaShowContextLength(showData: any): number | undefined {
  if (!showData || typeof showData !== 'object') return undefined;
  const info = showData.model_info;
  if (info && typeof info === 'object') {
    for (const [k, v] of Object.entries(info)) {
      if (k.endsWith('.context_length') || k === 'context_length') {
        const num = Number(v);
        if (Number.isFinite(num) && num > 0) return num;
      }
    }
  }
  const params = typeof showData.parameters === 'string' ? showData.parameters : '';
  const match = params.match(/num_ctx\s+(\d+)/i);
  if (match) {
    const num = Number(match[1]);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return undefined;
}

const ollamaAdapter: VendorDiscoveryAdapter = {
  id: 'ollama',
  matches: (endpointId, endpoint) =>
    endpointId.toLowerCase() === 'ollama' ||
    String(endpoint.type || '').toLowerCase() === 'ollama' ||
    /:11434(\/|$)/.test(String(endpoint.baseURL || '')),
  async discover(ctx) {
    const rootUrl = normalizeOllamaRoot(ctx.endpoint.baseURL);
    const tagsUrl = ctx.endpoint.discoveryUrl?.trim() || `${rootUrl}/api/tags`;
    await validateDiscoveryUrl(tagsUrl, ctx.endpointId, { ...ctx.endpoint, isLocal: true }, ctx.hasCustomFetch);

    const res = await fetchJsonWithTimeout(
      tagsUrl,
      { method: 'GET', headers: { Accept: 'application/json' } },
      Math.min(ctx.timeoutMs, 2500),
      ctx.fetchFn
    );

    if (res.networkError) {
      return { status: 'unreachable', models: [], reason: `Ollama unreachable (${res.networkError})` };
    }
    if (!res.ok || !res.data || typeof res.data !== 'object') {
      return { status: 'error', models: [], reason: `HTTP ${res.status}` };
    }

    const rawModels = Array.isArray(res.data.models) ? res.data.models : [];
    const discovered: DiscoveredVendorModel[] = [];

    // Bounded concurrency for /api/show enrichment
    const queue = [...rawModels];
    const workers = Array.from({ length: Math.min(4, Math.max(1, queue.length)) }, async () => {
      while (queue.length > 0) {
        const m = queue.shift();
        if (!m) continue;
        const modelName = String(m?.name || m?.model || '').trim();
        if (!modelName) continue;

        let contextWindow: number | undefined;
        let supportsVision: boolean | undefined;
        let ollamaCapabilities: string[] | undefined;

        const showUrl = `${rootUrl}/api/show`;
        try {
          const showRes = await fetchJsonWithTimeout(
            showUrl,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ model: modelName }),
            },
            1500,
            ctx.fetchFn
          );
          if (showRes.ok && showRes.data) {
            contextWindow = extractOllamaShowContextLength(showRes.data);
            const caps = Array.isArray(showRes.data.capabilities)
              ? showRes.data.capabilities.map((c: any) => String(c).toLowerCase())
              : [];
            if (caps.length > 0) {
              ollamaCapabilities = caps;
              supportsVision = caps.includes('vision');
            }
          }
        } catch {
          // /api/show enrichment is best-effort
        }

        discovered.push({
          modelName,
          displayName: modelName,
          contextWindow,
          supportsVision,
          ...(ollamaCapabilities ? { ollamaCapabilities } : {}),
          ...(ollamaCapabilities ? { supportsTools: ollamaCapabilities.includes('tools'), supportsReasoning: ollamaCapabilities.includes('thinking') } : {}),
          isLocal: true,
          rawMeta: m,
        });
      }
    });

    await Promise.all(workers);
    return { status: 'ok', models: discovered };
  },
};

const openaiCompatibleAdapter: VendorDiscoveryAdapter = {
  id: 'openai-compatible',
  matches: () => true,
  async discover(ctx) {
    if (ctx.endpoint.apiKeyConfig && !ctx.apiKey) {
      return { status: 'skipped', models: [], reason: 'API key not configured' };
    }

    const targetUrl = extractOpenAiLikeDiscoveryUrl(ctx.endpoint);
    await validateDiscoveryUrl(targetUrl, ctx.endpointId, ctx.endpoint, ctx.hasCustomFetch);

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (ctx.apiKey) {
      headers.Authorization = `Bearer ${ctx.apiKey}`;
    }

    const res = await fetchJsonWithTimeout(targetUrl, { method: 'GET', headers }, ctx.timeoutMs, ctx.fetchFn);
    if (res.networkError) {
      return { status: 'unreachable', models: [], reason: res.networkError };
    }
    if (!res.ok || !res.data || typeof res.data !== 'object') {
      const apiMsg = res.data?.error?.message || res.data?.detail || `HTTP ${res.status}`;
      return { status: 'error', models: [], reason: String(apiMsg) };
    }

    const list = Array.isArray(res.data.data)
      ? res.data.data
      : Array.isArray(res.data.models)
      ? res.data.models
      : [];

    const discovered: DiscoveredVendorModel[] = [];
    for (const m of list) {
      const modelName = String(m?.id || m?.name || '').trim();
      if (!modelName) continue;

      const ctxWin = Number(m?.context_length ?? m?.context_window ?? m?.max_model_len ?? m?.input_token_limit);
      const maxOut = Number(m?.max_output_tokens ?? m?.max_completion_tokens ?? m?.output_token_limit);
      const createdAt = Number(m?.created);

      let pricing: { inputPer1M: number; outputPer1M: number } | undefined;
      if (m?.pricing && typeof m.pricing === 'object') {
        const inp = Number(m.pricing.inputPer1M);
        const outp = Number(m.pricing.outputPer1M);
        if (Number.isFinite(inp) && Number.isFinite(outp) && inp >= 0 && outp >= 0) {
          pricing = { inputPer1M: inp, outputPer1M: outp };
        }
      }

      discovered.push({
        modelName,
        ...(Number.isFinite(ctxWin) && ctxWin > 0 ? { contextWindow: ctxWin } : {}),
        ...(Number.isFinite(maxOut) && maxOut > 0 ? { maxOutputTokens: maxOut } : {}),
        ...(pricing ? { pricing } : {}),
        ...(ctx.endpoint.isLocal ? { isLocal: true } : {}),
        ...(Number.isFinite(createdAt) && createdAt > 0 ? { createdAt } : {}),
        rawMeta: m,
      });
    }

    return { status: 'ok', models: discovered };
  },
};

export class VendorDiscoveryRegistry {
  private adapters: VendorDiscoveryAdapter[] = [];

  register(adapter: VendorDiscoveryAdapter): void {
    this.adapters = this.adapters.filter((a) => a.id !== adapter.id);
    this.adapters.push(adapter);
  }

  resolve(endpointId: string, endpoint: VendorEndpointConfig): VendorDiscoveryAdapter {
    for (const adapter of this.adapters) {
      if (adapter.matches(endpointId, endpoint)) {
        return adapter;
      }
    }
    return openaiCompatibleAdapter;
  }

  listAdapters(): string[] {
    return this.adapters.map((a) => a.id);
  }
}

export const vendorDiscoveryRegistry = new VendorDiscoveryRegistry();
vendorDiscoveryRegistry.register(ollamaAdapter);
vendorDiscoveryRegistry.register(openrouterAdapter);
vendorDiscoveryRegistry.register(googleAdapter);
vendorDiscoveryRegistry.register(anthropicAdapter);
vendorDiscoveryRegistry.register(openaiCompatibleAdapter);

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

  const omittedEntries = Object.entries(report.omittedNewByEndpoint).filter(([, count]) => count > 0);
  if (omittedEntries.length > 0) {
    lines.push('');
    lines.push(
      `Note: Omitted extra new models due to limit — ${omittedEntries.map(([ep, n]) => `${ep}: ${n} more`).join(', ')} (use --limit 0 or --filter <text> to refine).`
    );
  }

  return lines.join('\n');
}
