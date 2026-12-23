// src/core/memory/vector-index.ts
// Lightweight Hybrid Vector Embedding & Reciprocal Rank Fusion (RRF) Helper
// Supports Gemini / OpenAI / Ollama HTTP embeddings + pluggable custom embedder without external npm deps.

import { isTestEnvironment } from '../../infra/paths.js';
import { DEFAULT_OLLAMA_BASE_URL } from '../../infra/defaults.js';
import config from '../../infra/config/index.js';

export type CustomEmbedder = (text: string) => Promise<Float32Array | number[] | null>;

let customEmbedderFn: CustomEmbedder | null = null;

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

export function isEmbeddingConfigured(): boolean {
  if (customEmbedderFn) return true;
  if (isTestEnvironment() || process.env.BRAIN_DISABLE_EMBEDDINGS === 'true') {
    return false;
  }
  const geminiKey = process.env.GEMINI_API_KEY || config.get('keys.gemini') || config.get('keys.google');
  const openaiKey = process.env.OPENAI_API_KEY || config.get('keys.openai');
  const embedProvider = process.env.BRAIN_EMBEDDING_PROVIDER || config.get('memory.embeddingProvider');
  return Boolean(geminiKey || openaiKey || embedProvider === 'ollama');
}

export async function embedTextAsync(
  text: string,
  options: { timeoutMs?: number } = {}
): Promise<{ vector: Float32Array; model: string } | null> {
  const clean = (text || '').trim();
  if (!clean) return null;

  if (customEmbedderFn) {
    try {
      const out = await customEmbedderFn(clean);
      if (out && out.length > 0) {
        return { vector: toFloat32Array(out), model: 'custom' };
      }
    } catch {
      return null;
    }
  }

  if (isTestEnvironment() || process.env.BRAIN_DISABLE_EMBEDDINGS === 'true') {
    return null;
  }

  const timeoutMs = options.timeoutMs ?? 3500;
  const geminiKey = process.env.GEMINI_API_KEY || config.get('keys.gemini') || config.get('keys.google');
  if (geminiKey) {
    try {
      const model = process.env.BRAIN_GEMINI_EMBED_MODEL || 'text-embedding-004';
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:embedContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': geminiKey,
          },
          body: JSON.stringify({
            content: { parts: [{ text: clean.slice(0, 2000) }] },
          }),
          signal: AbortSignal.timeout(timeoutMs),
        }
      );
      if (resp.ok) {
        const json: any = await resp.json();
        const values = json?.embedding?.values;
        if (Array.isArray(values) && values.length > 0) {
          return { vector: toFloat32Array(values), model };
        }
      }
    } catch {}
  }

  const openaiKey = process.env.OPENAI_API_KEY || config.get('keys.openai');
  if (openaiKey) {
    try {
      const model = process.env.BRAIN_OPENAI_EMBED_MODEL || 'text-embedding-3-small';
      const resp = await fetch('https://api.openai.com/v1/embeddings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model,
          input: clean.slice(0, 4000),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (resp.ok) {
        const json: any = await resp.json();
        const vec = json?.data?.[0]?.embedding;
        if (Array.isArray(vec) && vec.length > 0) {
          return { vector: toFloat32Array(vec), model };
        }
      }
    } catch {}
  }

  const embedProvider = process.env.BRAIN_EMBEDDING_PROVIDER || config.get('memory.embeddingProvider');
  if (embedProvider === 'ollama') {
    try {
      const baseUrl = String(process.env.OLLAMA_HOST || config.get('ollama.baseURL') || DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, '');
      const model = process.env.BRAIN_OLLAMA_EMBED_MODEL || 'nomic-embed-text';
      const resp = await fetch(`${baseUrl}/api/embeddings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt: clean.slice(0, 4000) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (resp.ok) {
        const json: any = await resp.json();
        if (Array.isArray(json?.embedding) && json.embedding.length > 0) {
          return { vector: toFloat32Array(json.embedding), model };
        }
      }
    } catch {}
  }

  return null;
}
