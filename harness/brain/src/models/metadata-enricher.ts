// src/models/metadata-enricher.ts
// Multi-catalog disk-cached model metadata enricher + opt-in official-doc web search enricher.

import path from 'path';
import PATHS, { isTestEnvironment } from '../infra/paths.js';
import { readJson, writeJsonAtomic } from '../infra/fs-utils.js';
import { assertSafePublicUrl } from '../guards/ssrf-guard.js';
import {
  DEFAULT_REMOTE_CATALOG_URL,
  inferKindFromModalities,
  parseRemoteOpenCatalogJson,
  type CatalogSeedEntry,
  type InputModality,
  type ModelKind,
  type OutputModality,
  type RemoteOpenCatalogIndex,
} from './taxonomy.js';

export const OPENROUTER_PUBLIC_CATALOG_URL = 'https://openrouter.ai/api/v1/models?output_modalities=all';
export const LITELLM_PUBLIC_CATALOG_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
export const HUGGINGFACE_MODEL_API_BASE = 'https://huggingface.co/api/models';

const DISK_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export const OFFICIAL_MODEL_DOC_DOMAINS = [
  'ai.google.dev',
  'aistudio.google.com',
  'platform.openai.com',
  'openai.com',
  'docs.anthropic.com',
  'anthropic.com',
  'openrouter.ai',
  'huggingface.co',
  'ollama.com',
  'docs.nvidia.com',
  'build.nvidia.com',
  'console.groq.com',
  'docs.together.ai',
  'api-docs.deepseek.com',
  'docs.mistral.ai',
  'docs.x.ai',
] as const;

export interface ModelCompletenessReport {
  complete: boolean;
  score: number; // 0..100
  missingFields: string[];
}

export interface WebEnrichmentPatch {
  contextWindow?: number;
  maxOutputTokens?: number;
  pricing?: { inputPer1M: number; outputPer1M: number };
  sourceUrl?: string;
  source: 'multi-catalog' | 'huggingface' | 'web-official' | 'web-search';
  verifiedAt: string;
}

export interface WebSearchResultItem {
  title?: string;
  url?: string;
  snippet?: string;
}

export interface WebEnrichDependencies {
  searchWeb?: (query: string, limit?: number) => Promise<{ results?: WebSearchResultItem[]; text?: string }>;
  fetchUrl?: (url: string, maxLength?: number) => Promise<{ content?: string; text?: string }>;
}

export function assessModelMetadataCompleteness(entry: Record<string, any> | null | undefined): ModelCompletenessReport {
  if (!entry || typeof entry !== 'object') {
    return { complete: false, score: 0, missingFields: ['contextWindow', 'maxOutputTokens', 'pricing', 'modalities'] };
  }
  const missing: string[] = [];
  const kind = String(entry.kind || 'chat');
  const isLocal = Boolean(entry.isLocal || entry.endpoint === 'ollama' || entry.runtime === 'os' || entry.runtime === 'browser');

  if (!Number(entry.contextWindow) || Number(entry.contextWindow) <= 0) {
    if (kind === 'chat' || kind === 'embedding' || kind === 'realtime') missing.push('contextWindow');
  }
  if (!Number(entry.maxOutputTokens) || Number(entry.maxOutputTokens) <= 0) {
    if (kind === 'chat' || kind === 'realtime') missing.push('maxOutputTokens');
  }
  if (!isLocal) {
    const hasPrice =
      entry.pricing &&
      (typeof entry.pricing.inputPer1M === 'number' || typeof entry.pricing.outputPer1M === 'number');
    if (!hasPrice) missing.push('pricing');
  }
  if (!entry.modalities || !Array.isArray(entry.modalities.input) || !Array.isArray(entry.modalities.output)) {
    missing.push('modalities');
  }
  if (entry.classification?.confidence === 'low') {
    missing.push('classificationConfidence');
  }

  const totalChecks = isLocal ? 4 : 5;
  const score = Math.max(0, Math.round(((totalChecks - missing.length) / totalChecks) * 100));
  return { complete: missing.length === 0, score, missingFields: missing };
}

/**
 * Parses OpenRouter public /api/v1/models?output_modalities=all JSON into CatalogSeedEntry index.
 */
export function parseOpenRouterPublicCatalog(data: unknown): RemoteOpenCatalogIndex {
  const index: RemoteOpenCatalogIndex = new Map();
  const rows = Array.isArray((data as any)?.data) ? (data as any).data : [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id || '').trim().toLowerCase();
    if (!id) continue;

    const rawIn = Array.isArray(raw.architecture?.input_modalities) ? raw.architecture.input_modalities : ['text'];
    const rawOut = Array.isArray(raw.architecture?.output_modalities) ? raw.architecture.output_modalities : ['text'];
    const input: InputModality[] = rawIn
      .map((m: any) => String(m).toLowerCase())
      .filter((m: string): m is InputModality => ['text', 'image', 'audio', 'video', 'pdf'].includes(m));
    const output: OutputModality[] = rawOut
      .map((m: any) => {
        const s = String(m).toLowerCase();
        if (s === 'embeddings') return 'embedding';
        if (s === 'decisions') return 'decision';
        if (s === 'speech') return 'audio';
        return s;
      })
      .filter((m: string): m is OutputModality =>
        ['text', 'image', 'audio', 'video', 'embedding', 'decision'].includes(m)
      );
    const safeIn: InputModality[] = input.length > 0 ? input : ['text'];
    const safeOut: OutputModality[] = output.length > 0 ? output : ['text'];
    const kind = inferKindFromModalities(safeIn, safeOut, id);

    const ctx = Number(raw.context_length);
    const maxOut = Number(raw.top_provider?.max_completion_tokens);
    const pIn = Number(raw.pricing?.prompt);
    const pOut = Number(raw.pricing?.completion);
    const params = Array.isArray(raw.supported_parameters)
      ? raw.supported_parameters.map((p: any) => String(p).toLowerCase())
      : [];

    const entry: CatalogSeedEntry = {
      kind,
      modalities: { input: safeIn, output: safeOut },
      ...(params.includes('tools') ? { supportsTools: true } : {}),
      ...(params.includes('reasoning') || params.includes('include_reasoning') ? { supportsReasoning: true } : {}),
      ...(params.includes('structured_outputs') || params.includes('response_format')
        ? { supportsStructuredOutput: true }
        : {}),
      ...(Number.isFinite(ctx) && ctx > 0 ? { contextWindow: ctx } : {}),
      ...(Number.isFinite(maxOut) && maxOut > 0 ? { maxOutputTokens: maxOut } : {}),
      ...(Number.isFinite(pIn) && Number.isFinite(pOut) && pIn >= 0 && pOut >= 0
        ? { pricing: { inputPer1M: Number((pIn * 1_000_000).toFixed(4)), outputPer1M: Number((pOut * 1_000_000).toFixed(4)) } }
        : {}),
    };

    index.set(`openrouter/${id}`, entry);
    index.set(id, entry);
    const bare = id.includes('/') ? id.slice(id.indexOf('/') + 1) : id;
    if (bare && !index.has(bare)) index.set(bare, entry);
  }
  return index;
}

/**
 * Parses LiteLLM model_prices_and_context_window.json into CatalogSeedEntry index.
 */
export function parseLiteLlmCatalogJson(data: unknown): RemoteOpenCatalogIndex {
  const index: RemoteOpenCatalogIndex = new Map();
  if (!data || typeof data !== 'object') return index;

  const modeToKind = (mode: string, id: string): ModelKind => {
    const m = mode.toLowerCase();
    if (m === 'embedding') return 'embedding';
    if (m === 'image_generation') return 'image-gen';
    if (m === 'audio_transcription') return 'stt';
    if (m === 'audio_speech') return 'tts';
    if (m === 'rerank') return 'rerank';
    if (m === 'moderation') return 'moderation';
    if (m === 'realtime') return 'realtime';
    if (m === 'video_generation') return 'video-gen';
    if (m === 'chat' || m === 'completion' || m === 'responses') return 'chat';
    return inferKindFromModalities(['text'], ['text'], id);
  };

  for (const [rawKey, raw] of Object.entries(data as Record<string, any>)) {
    if (!raw || typeof raw !== 'object' || rawKey === 'sample_spec') continue;
    const key = rawKey.trim().toLowerCase();
    if (!key) continue;

    const kind = modeToKind(String(raw.mode || ''), key);
    const input: InputModality[] = ['text'];
    if (raw.supports_vision) input.push('image');
    if (raw.supports_audio_input || kind === 'stt') input.push('audio');
    if (raw.supports_pdf_input) input.push('pdf');

    const output: OutputModality[] =
      kind === 'embedding' ? ['embedding']
        : kind === 'image-gen' ? ['image']
        : kind === 'tts' ? ['audio']
        : kind === 'video-gen' ? ['video']
        : raw.supports_audio_output ? ['text', 'audio']
        : ['text'];

    const ctx = Number(raw.max_input_tokens ?? raw.max_tokens);
    const maxOut = Number(raw.max_output_tokens);
    const inTok = Number(raw.input_cost_per_token);
    const outTok = Number(raw.output_cost_per_token);

    const entry: CatalogSeedEntry = {
      kind,
      modalities: { input: Array.from(new Set(input)), output },
      ...(typeof raw.supports_function_calling === 'boolean' ? { supportsTools: raw.supports_function_calling } : {}),
      ...(typeof raw.supports_reasoning === 'boolean' ? { supportsReasoning: raw.supports_reasoning } : {}),
      ...(typeof raw.supports_response_schema === 'boolean'
        ? { supportsStructuredOutput: raw.supports_response_schema }
        : {}),
      ...(Number.isFinite(ctx) && ctx > 0 ? { contextWindow: Math.floor(ctx) } : {}),
      ...(Number.isFinite(maxOut) && maxOut > 0 ? { maxOutputTokens: Math.floor(maxOut) } : {}),
      ...(Number.isFinite(inTok) && Number.isFinite(outTok) && inTok >= 0 && outTok >= 0
        ? {
            pricing: {
              inputPer1M: Number((inTok * 1_000_000).toFixed(4)),
              outputPer1M: Number((outTok * 1_000_000).toFixed(4)),
            },
          }
        : {}),
    };

    index.set(key, entry);
    const bare = key.includes('/') ? key.slice(key.indexOf('/') + 1) : key;
    if (bare && !index.has(bare)) index.set(bare, entry);
  }
  return index;
}

/**
 * Queries Hugging Face public JSON API for an open-weight repo ("org/model").
 */
export async function fetchHuggingFaceModelMetadata(
  repoId: string,
  options: { fetchFn?: typeof fetch; timeoutMs?: number } = {}
): Promise<CatalogSeedEntry | null> {
  const clean = String(repoId || '').trim().replace(/^hf:\/\//i, '');
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(clean)) return null;

  const url = `${HUGGINGFACE_MODEL_API_BASE}/${clean}`;
  try {
    if (!options.fetchFn) {
      await assertSafePublicUrl(url, { allowLocalhost: false });
    }
    const fetchFn = options.fetchFn || globalThis.fetch;
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    const tag = String(data?.pipeline_tag || '').toLowerCase();
    const tags: string[] = Array.isArray(data?.tags) ? data.tags.map((t: any) => String(t).toLowerCase()) : [];

    let kind: ModelKind = 'chat';
    let input: InputModality[] = ['text'];
    let output: OutputModality[] = ['text'];

    if (tag === 'feature-extraction' || tag === 'sentence-similarity') {
      kind = 'embedding';
      output = ['embedding'];
    } else if (tag === 'automatic-speech-recognition') {
      kind = 'stt';
      input = ['audio'];
    } else if (tag === 'text-to-speech' || tag === 'text-to-audio') {
      kind = 'tts';
      output = ['audio'];
    } else if (tag === 'text-to-image' || tag === 'image-to-image') {
      kind = 'image-gen';
      output = ['image'];
    } else if (tag === 'text-to-video' || tag === 'image-to-video') {
      kind = 'video-gen';
      output = ['video'];
    } else if (tag === 'image-text-to-text' || tags.includes('vision')) {
      kind = 'chat';
      input = ['text', 'image'];
    }

    const ctx = Number(data?.config?.max_position_embeddings ?? data?.config?.text_config?.max_position_embeddings);
    return {
      kind,
      modalities: { input, output },
      ...(Number.isFinite(ctx) && ctx > 0 ? { contextWindow: Math.floor(ctx) } : {}),
    };
  } catch {
    return null;
  }
}

function getDiskCachePath(): string {
  return path.join(PATHS.data, 'cache', 'model-catalogs.json');
}

function mergeCatalogIndexes(indexes: RemoteOpenCatalogIndex[]): RemoteOpenCatalogIndex {
  const merged: RemoteOpenCatalogIndex = new Map();
  for (const idx of indexes) {
    for (const [k, v] of idx.entries()) {
      const prev = merged.get(k);
      if (!prev) {
        merged.set(k, v);
      } else {
        merged.set(k, {
          ...v,
          ...prev,
          pricing: prev.pricing || v.pricing,
          contextWindow: prev.contextWindow || v.contextWindow,
          maxOutputTokens: prev.maxOutputTokens || v.maxOutputTokens,
        });
      }
    }
  }
  return merged;
}

/**
 * Loads and merges multiple unauthenticated public JSON catalogs (models.dev -> OpenRouter -> LiteLLM)
 * with persistent disk caching (~/.brain/data/cache/model-catalogs.json, 6h TTL).
 */
export async function loadMultiOpenCatalogs(options: {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  forceRefresh?: boolean;
  includeLiteLlm?: boolean;
  cacheFilePath?: string;
} = {}): Promise<RemoteOpenCatalogIndex> {
  const cachePath = options.cacheFilePath || getDiskCachePath();
  const canUseDisk = Boolean(options.cacheFilePath) || !isTestEnvironment();

  if (!options.forceRefresh && canUseDisk) {
    try {
      const cached = readJson<any>(cachePath, null);
      if (cached && typeof cached === 'object' && cached.entries && Date.now() - Number(cached.fetchedAt || 0) < DISK_CACHE_TTL_MS) {
        return new Map(Object.entries(cached.entries));
      }
    } catch {}
  }

  const fetchJsonSafe = async (url: string): Promise<unknown | null> => {
    try {
      if (!options.fetchFn) {
        await assertSafePublicUrl(url, { allowLocalhost: false });
      }
      const fetchFn = options.fetchFn || globalThis.fetch;
      const res = await fetchFn(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(options.timeoutMs ?? 6000),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  };

  const modelsDevUrl = String(process.env.BRAIN_MODEL_CATALOG_URL || DEFAULT_REMOTE_CATALOG_URL).trim();
  const [modelsDevRaw, openRouterRaw, liteLlmRaw] = await Promise.all([
    fetchJsonSafe(modelsDevUrl),
    fetchJsonSafe(OPENROUTER_PUBLIC_CATALOG_URL),
    options.includeLiteLlm !== false ? fetchJsonSafe(LITELLM_PUBLIC_CATALOG_URL) : Promise.resolve(null),
  ]);

  const merged = mergeCatalogIndexes([
    modelsDevRaw ? parseRemoteOpenCatalogJson(modelsDevRaw) : new Map(),
    openRouterRaw ? parseOpenRouterPublicCatalog(openRouterRaw) : new Map(),
    liteLlmRaw ? parseLiteLlmCatalogJson(liteLlmRaw) : new Map(),
  ]);

  if (merged.size > 0 && canUseDisk) {
    try {
      writeJsonAtomic(cachePath, {
        fetchedAt: Date.now(),
        count: merged.size,
        entries: Object.fromEntries(merged.entries()),
      });
    } catch {}
  }

  return merged;
}

/**
 * Deterministically extracts context window, max output tokens, and $/1M pricing
 * from official documentation text (no LLM hallucination).
 */
export function extractSpecsFromDocText(text: string): {
  contextWindow?: number;
  maxOutputTokens?: number;
  pricing?: { inputPer1M: number; outputPer1M: number };
} {
  const clean = String(text || '').replace(/\s+/g, ' ');
  const out: {
    contextWindow?: number;
    maxOutputTokens?: number;
    pricing?: { inputPer1M: number; outputPer1M: number };
  } = {};

  const parseTokenCount = (numStr: string, unit?: string): number | undefined => {
    const base = Number(numStr.replace(/,/g, ''));
    if (!Number.isFinite(base) || base <= 0) return undefined;
    const u = String(unit || '').toLowerCase();
    if (u === 'm' || u === 'million') return Math.round(base * 1_000_000);
    if (u === 'k') return Math.round(base * 1_000);
    return Math.round(base);
  };

  const ctxPreMatch = clean.match(
    /(\d[\d,]*(?:\.\d+)?)\s*(m|million|k)?(?:\s*[- ]?tokens?)?\s+context\s*(?:window|length)\b/i
  );
  const ctxMatch = clean.match(
    /(?:context\s*(?:window|length)|input\s*token\s*limit)[^0-9]{0,25}(\d[\d,]*(?:\.\d+)?)\s*(m|million|k)?\s*(?:tokens?)?/i
  );
  const resolvedCtxMatch = ctxPreMatch || ctxMatch;
  if (resolvedCtxMatch) {
    const val = parseTokenCount(resolvedCtxMatch[1], resolvedCtxMatch[2]);
    if (val && val >= 1024 && val <= 100_000_000) out.contextWindow = val;
  }

  const maxOutMatch = clean.match(
    /(?:max(?:imum)?\s*output(?:\s*tokens?)?|output\s*token\s*limit)[^0-9]{0,25}(\d[\d,]*(?:\.\d+)?)\s*(m|million|k)?\s*(?:tokens?)?/i
  );
  if (maxOutMatch) {
    const val = parseTokenCount(maxOutMatch[1], maxOutMatch[2]);
    if (val && val >= 256 && val <= 10_000_000) out.maxOutputTokens = val;
  }

  const inPriceMatch = clean.match(/\$(\d+(?:\.\d+)?)\s*(?:\/|per)\s*(?:1m|1\s*million|m)\s*(?:input\s*)?tokens?/i);
  const outPriceMatch = clean.match(/\$(\d+(?:\.\d+)?)\s*(?:\/|per)\s*(?:1m|1\s*million|m)\s*output\s*tokens?/i);
  if (inPriceMatch && outPriceMatch) {
    const inp = Number(inPriceMatch[1]);
    const outp = Number(outPriceMatch[1]);
    if (Number.isFinite(inp) && Number.isFinite(outp) && inp >= 0 && outp >= 0 && inp <= 500 && outp <= 1000) {
      out.pricing = { inputPer1M: inp, outputPer1M: outp };
    }
  }

  return out;
}

function isOfficialDocUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return OFFICIAL_MODEL_DOC_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

/**
 * Explicit opt-in web search metadata enrichment for Day-0 / unlisted models.
 * Prioritizes official vendor documentation domains and records sourceUrl provenance.
 */
export async function enrichModelMetadataFromWeb(
  modelName: string,
  endpointId?: string,
  deps: WebEnrichDependencies = {}
): Promise<WebEnrichmentPatch | null> {
  let searchWeb = deps.searchWeb;
  let fetchUrl = deps.fetchUrl;

  if (!searchWeb || !fetchUrl) {
    const webMod = await import('../agent-tools/web/index.js');
    searchWeb = searchWeb || (async (q, limit) => (await webMod.searchWebAsync(q, limit)) as any);
    fetchUrl = fetchUrl || (async (u, maxLen) => (await webMod.fetchUrlContentAsync(u, maxLen)) as any);
  }

  const query = `${endpointId && endpointId !== 'openrouter' ? `${endpointId} ` : ''}"${modelName}" context window pricing tokens`;
  const searchRes = await searchWeb(query, 5);
  const results = Array.isArray(searchRes?.results) ? searchRes.results : [];
  if (results.length === 0) return null;

  // Prioritize official vendor documentation URLs first
  const sorted = [...results].sort((a, b) => {
    const aOff = a.url && isOfficialDocUrl(a.url) ? 1 : 0;
    const bOff = b.url && isOfficialDocUrl(b.url) ? 1 : 0;
    return bOff - aOff;
  });

  for (const item of sorted.slice(0, 2)) {
    const url = String(item.url || '').trim();
    if (!url) continue;
    const isOfficial = isOfficialDocUrl(url);
    const snippetSpecs = extractSpecsFromDocText(item.snippet || '');
    let pageSpecs = snippetSpecs;

    if (!snippetSpecs.contextWindow || !snippetSpecs.pricing) {
      try {
        const fetched = await fetchUrl(url, 8000);
        const bodySpecs = extractSpecsFromDocText(fetched?.content || fetched?.text || '');
        pageSpecs = {
          contextWindow: bodySpecs.contextWindow ?? snippetSpecs.contextWindow,
          maxOutputTokens: bodySpecs.maxOutputTokens ?? snippetSpecs.maxOutputTokens,
          pricing: bodySpecs.pricing ?? snippetSpecs.pricing,
        };
      } catch {}
    }

    if (pageSpecs.contextWindow || pageSpecs.maxOutputTokens || pageSpecs.pricing) {
      return {
        ...pageSpecs,
        sourceUrl: url,
        source: isOfficial ? 'web-official' : 'web-search',
        verifiedAt: new Date().toISOString(),
      };
    }
  }

  return null;
}

/**
 * Applies an enrichment patch non-destructively, strictly preserving all userOverrides fields.
 */
export function applyEnrichmentPatch(
  existing: Record<string, any>,
  patch: Partial<CatalogSeedEntry> & { sourceUrl?: string; source?: string; verifiedAt?: string }
): { next: Record<string, any>; updatedFields: string[] } {
  const overrides = new Set<string>(Array.isArray(existing.userOverrides) ? existing.userOverrides : []);
  const next: Record<string, any> = { ...existing };
  const updatedFields: string[] = [];

  if (patch.contextWindow && !overrides.has('contextWindow') && (!next.contextWindow || next.contextWindow !== patch.contextWindow)) {
    next.contextWindow = patch.contextWindow;
    updatedFields.push('contextWindow');
  }
  if (patch.maxOutputTokens && !overrides.has('maxOutputTokens') && (!next.maxOutputTokens || next.maxOutputTokens !== patch.maxOutputTokens)) {
    next.maxOutputTokens = patch.maxOutputTokens;
    updatedFields.push('maxOutputTokens');
  }
  if (patch.pricing && !overrides.has('pricing')) {
    const cur = next.pricing;
    if (!cur || cur.inputPer1M !== patch.pricing.inputPer1M || cur.outputPer1M !== patch.pricing.outputPer1M) {
      next.pricing = { ...patch.pricing };
      updatedFields.push('pricing');
    }
  }
  if (patch.kind && !overrides.has('kind') && (!next.kind || next.classification?.confidence === 'low')) {
    next.kind = patch.kind;
    updatedFields.push('kind');
  }
  if (patch.modalities && !overrides.has('modalities') && !next.modalities) {
    next.modalities = {
      input: [...patch.modalities.input],
      output: [...patch.modalities.output],
    };
    updatedFields.push('modalities');
  }
  if (updatedFields.length > 0 && (patch.source || patch.sourceUrl)) {
    next.metadataEnrichment = {
      source: patch.source || 'multi-catalog',
      ...(patch.sourceUrl ? { sourceUrl: patch.sourceUrl } : {}),
      verifiedAt: patch.verifiedAt || new Date().toISOString(),
    };
  }

  return { next, updatedFields };
}
