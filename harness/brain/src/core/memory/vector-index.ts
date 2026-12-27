// src/core/memory/vector-index.ts
// Lightweight Hybrid Vector Embedding & Reciprocal Rank Fusion (RRF) Helper
// Supports Gemini / OpenAI / Ollama HTTP embeddings + pluggable custom embedder without external npm deps.

import { isTestEnvironment } from '../../infra/paths.js';
import { DEFAULT_OLLAMA_BASE_URL } from '../../infra/defaults.js';
import config from '../../infra/config/index.js';
import logger from '../../infra/log/index.js';

export type CustomEmbedder = (text: string) => Promise<Float32Array | number[] | null>;

let customEmbedderFn: CustomEmbedder | null = null;
const warnedEmbeddingSpaces = new Set<string>();

/**
 * Registers a custom vector embedder function (used for plugins or deterministic tests).
 */
export function setCustomEmbedder(fn: CustomEmbedder | null): void {
  customEmbedderFn = fn;
}

export function toFloat32Array(vec: Float32Array | number[]): Float32Array {
  if (vec instanceof Float32Array) return vec;
  return Float32Array.from(vec.map((n) => (Number.isFinite(n) ? Number(n) : 0)));
}

export function float32ToBuffer(vec: Float32Array): Buffer {
  return Buffer.from(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function bufferToFloat32(buf: Buffer): Float32Array {
  if (!buf || buf.byteLength < 4 || buf.byteLength % 4 !== 0) {
    return new Float32Array(0);
  }
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  return new Float32Array(copy.buffer);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Reciprocal Rank Fusion across heterogeneous ranked lists (1-based ranks; pass 0 for absent).
 */
export function computeRrfScore(ranks: number[], k: number = 60): number {
  let score = 0;
  for (const r of ranks) {
    if (r > 0) {
      score += 1 / (k + r);
    }
  }
  return score;
}

export type EmbeddingProvider = 'google' | 'openai' | 'ollama';
export interface EmbeddingSelection {
  provider: EmbeddingProvider;
  model: string;
  endpoint: string;
  apiKey?: string;
  space: string;
}

/** Select exactly one provider. A configured key is not permission to bypass an explicit choice. */
export function resolveEmbeddingSelection(options: {
  provider?: string;
  googleKey?: string;
  openaiKey?: string;
  googleModel?: string;
  openaiModel?: string;
  ollamaModel?: string;
  ollamaBaseUrl?: string;
}): EmbeddingSelection | null {
  const requested = String(options.provider || 'auto').trim().toLowerCase();
  const key = (value?: string) => typeof value === 'string' && value.trim() && value.trim() !== 'EMPTY' ? value.trim() : undefined;
  const googleKey = key(options.googleKey);
  const openaiKey = key(options.openaiKey);
  const provider = requested === 'auto' ? (googleKey && !openaiKey ? 'google' : openaiKey && !googleKey ? 'openai' : null)
    : requested === 'gemini' ? 'google' : requested;
  if (provider === 'google' && googleKey) {
    const model = options.googleModel || 'gemini-embedding-001';
    return { provider, model, endpoint: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:embedContent`,
      apiKey: googleKey, space: `google:${model}` };
  }
  if (provider === 'openai' && openaiKey) {
    const model = options.openaiModel || 'text-embedding-3-small';
    return { provider, model, endpoint: 'https://api.openai.com/v1/embeddings',
      apiKey: openaiKey, space: `openai:${model}` };
  }
  if (provider === 'ollama' || provider === 'local') {
    const model = options.ollamaModel || 'nomic-embed-text';
    try {
      const endpoint = new URL(String(options.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL));
      if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return null;
      if (provider === 'local' && !['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)) return null;
      const base = endpoint.toString().replace(/\/+$/, '');
      return { provider: 'ollama', model, endpoint: `${base}/api/embeddings`, space: `ollama:${base}:${model}` };
    } catch { return null; }
  }
  return null; // disabled, unconfigured, unsupported, or unknown provider
}

function configuredEmbeddingProvider(): string {
  return String(process.env.BRAIN_EMBEDDING_PROVIDER || config.get('memory.embeddingProvider') || 'auto').trim().toLowerCase();
}

function embeddingsDisabled(): boolean {
  return process.env.BRAIN_DISABLE_EMBEDDINGS === 'true' || ['off', 'disabled', 'none'].includes(configuredEmbeddingProvider());
}

function currentSelection(): EmbeddingSelection | null {
  return resolveEmbeddingSelection({
    provider: configuredEmbeddingProvider(),
    googleKey: process.env.GEMINI_API_KEY || config.get('keys.gemini') || config.get('keys.google'),
    openaiKey: process.env.OPENAI_API_KEY || config.get('keys.openai'),
    googleModel: process.env.BRAIN_GEMINI_EMBED_MODEL,
    openaiModel: process.env.BRAIN_OPENAI_EMBED_MODEL,
    ollamaModel: process.env.BRAIN_OLLAMA_EMBED_MODEL,
    ollamaBaseUrl: process.env.OLLAMA_HOST || config.get('ollama.baseURL'),
  });
}

function useCustomEmbedder(): boolean {
  return Boolean(customEmbedderFn && ['auto', 'custom'].includes(configuredEmbeddingProvider()));
}

export function isEmbeddingConfigured(): boolean {
  if (embeddingsDisabled()) return false;
  if (useCustomEmbedder()) return true;
  return !isTestEnvironment() && currentSelection() !== null;
}

/** One adapter request, with no redirect or fallback across providers. */
export async function requestEmbedding(
  selection: EmbeddingSelection,
  text: string,
  fetchFn: typeof fetch,
  timeoutMs: number = 3500,
): Promise<{ vector: Float32Array; model: string } | null> {
  const clean = text.trim();
  if (!clean) return null;
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    let body: object;
    if (selection.provider === 'google') {
      headers['x-goog-api-key'] = selection.apiKey!;
      body = { content: { parts: [{ text: clean.slice(0, 2000) }] } };
    } else if (selection.provider === 'openai') {
      headers.Authorization = `Bearer ${selection.apiKey}`;
      body = { model: selection.model, input: clean.slice(0, 4000) };
    } else {
      body = { model: selection.model, prompt: clean.slice(0, 4000) };
    }
    const response = await fetchFn(selection.endpoint, {
      method: 'POST', headers, body: JSON.stringify(body), redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      if (!warnedEmbeddingSpaces.has(selection.space)) {
        warnedEmbeddingSpaces.add(selection.space);
        logger.warn(`[VectorIndex] Embedding request failed for [${selection.space}] with HTTP ${response.status}.`);
      }
      return null;
    }
    const json: any = await response.json();
    const values = selection.provider === 'google' ? json?.embedding?.values
      : selection.provider === 'openai' ? json?.data?.[0]?.embedding : json?.embedding;
    if (!Array.isArray(values) || values.length === 0 || !values.every(Number.isFinite)) return null;
    return { vector: toFloat32Array(values), model: selection.space };
  } catch {
    return null;
  }
}

export async function embedTextAsync(
  text: string,
  options: { timeoutMs?: number } = {},
): Promise<{ vector: Float32Array; model: string } | null> {
  const clean = (text || '').trim();
  if (!clean || embeddingsDisabled()) return null;
  if (useCustomEmbedder()) {
    try {
      const out = await customEmbedderFn!(clean);
      if (out && out.length > 0) return { vector: toFloat32Array(out), model: 'custom' };
    } catch {}
    return null;
  }
  if (isTestEnvironment()) return null;
  const selection = currentSelection();
  return selection ? requestEmbedding(selection, clean, fetch, options.timeoutMs) : null;
}
