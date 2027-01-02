// src/models/vendor-sync-adapters.ts
// Built-in vendor discovery adapters, SSRF-safe URL validation, and adapter registry

import { assertSafePublicUrl } from '../guards/ssrf-guard.js';
import { DEFAULT_OLLAMA_BASE_URL } from '../infra/defaults.js';
import { classifyModel } from './taxonomy.js';
import { parseParameterSizeString } from './model-scoring.js';
import type {
  DiscoveryAdapterContext,
  DiscoveredVendorModel,
  VendorDiscoveryAdapter,
  VendorDiscoveryResult,
  VendorEndpointConfig,
} from './vendor-sync-types.js';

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

function extractOllamaShowMetadata(showData: any): {
  contextWindow?: number;
  ollamaNumCtx?: number;
  parameterCountB?: number;
} {
  if (!showData || typeof showData !== 'object') return {};

  let ollamaNumCtx: number | undefined;
  const params = typeof showData.parameters === 'string' ? showData.parameters : '';
  const match = params.match(/num_ctx\s+(\d+)/i);
  if (match) {
    const num = Number(match[1]);
    if (Number.isFinite(num) && num > 0) ollamaNumCtx = num;
  }

  let archContextLength: number | undefined;
  const info = showData.model_info;
  if (info && typeof info === 'object') {
    for (const [k, v] of Object.entries(info)) {
      if (k.endsWith('.context_length') || k === 'context_length') {
        const num = Number(v);
        if (Number.isFinite(num) && num > 0) {
          archContextLength = num;
          break;
        }
      }
    }
  }

  const parameterCountB =
    parseParameterSizeString(info?.['general.parameter_count']) ??
    parseParameterSizeString(showData.details?.parameter_size) ??
    undefined;

  const contextWindow = ollamaNumCtx ?? archContextLength;
  return {
    ...(contextWindow ? { contextWindow } : {}),
    ...(ollamaNumCtx ? { ollamaNumCtx } : {}),
    ...(parameterCountB ? { parameterCountB } : {}),
  };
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
        let ollamaNumCtx: number | undefined;
        let parameterCountB: number | undefined;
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
            const meta = extractOllamaShowMetadata(showRes.data);
            contextWindow = meta.contextWindow;
            ollamaNumCtx = meta.ollamaNumCtx;
            parameterCountB = meta.parameterCountB;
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
          ...(ollamaNumCtx ? { ollamaNumCtx } : {}),
          ...(parameterCountB ? { parameterCountB } : {}),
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
