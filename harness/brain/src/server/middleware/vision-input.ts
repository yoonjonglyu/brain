// src/server/middleware/vision-input.ts
// Shared Inbound Image Normalization & OpenAI Multimodal Message Extractor (with SSRF Guard)

import { assertSafePublicUrl } from '../../guards/ssrf-guard.js';

export interface NormalizedVisionImage {
  mimeType: string;
  base64: string;
  label?: string;
}

export interface NormalizeInboundImagesOptions {
  maxImages?: number;
  maxBytesPerImage?: number;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_MAX_IMAGES = 4;
const DEFAULT_MAX_BYTES_PER_IMAGE = 6 * 1024 * 1024;

function parseDataUri(raw: string): { mimeType: string; base64: string } | null {
  const match = String(raw || '').trim().match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is);
  if (!match) return null;
  return {
    mimeType: match[1].toLowerCase(),
    base64: match[2].replace(/\s+/g, ''),
  };
}

function normalizeMime(rawMime?: string): string {
  const clean = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (clean.startsWith('image/')) return clean;
  return 'image/png';
}

export async function normalizeInboundImages(
  rawImages: any,
  opts: NormalizeInboundImagesOptions = {}
): Promise<NormalizedVisionImage[]> {
  if (!Array.isArray(rawImages) || rawImages.length === 0) {
    return [];
  }

  const maxImages = Math.max(1, Math.min(10, opts.maxImages ?? DEFAULT_MAX_IMAGES));
  const maxBytes = Math.max(1, opts.maxBytesPerImage ?? DEFAULT_MAX_BYTES_PER_IMAGE);
  const fetchFn = opts.fetchFn || globalThis.fetch;
  const hasCustomFetch = Boolean(opts.fetchFn);
  const timeoutMs = opts.timeoutMs ?? 8000;

  const out: NormalizedVisionImage[] = [];

  for (const item of rawImages.slice(0, maxImages)) {
    if (!item) continue;

    // Accept string (data URI or URL or raw base64)
    let rawUrl: string | undefined;
    let rawB64: string | undefined;
    let rawMime: string | undefined;
    let label: string | undefined;

    if (typeof item === 'string') {
      if (item.startsWith('data:') || /^https?:\/\//i.test(item)) {
        rawUrl = item;
      } else {
        rawB64 = item;
      }
    } else if (typeof item === 'object') {
      label = typeof item.label === 'string' ? item.label : typeof item.filename === 'string' ? item.filename : undefined;
      rawMime = typeof item.mimeType === 'string' ? item.mimeType : typeof item.mime_type === 'string' ? item.mime_type : undefined;
      if (typeof item.base64 === 'string' && item.base64.trim()) {
        if (item.base64.trim().startsWith('data:')) {
          rawUrl = item.base64.trim();
        } else {
          rawB64 = item.base64.trim();
        }
      } else if (typeof item.url === 'string' && item.url.trim()) {
        rawUrl = item.url.trim();
      } else if (item.type === 'image_url' && item.image_url?.url) {
        rawUrl = String(item.image_url.url).trim();
      }
    }

    if (rawUrl) {
      const parsedData = parseDataUri(rawUrl);
      if (parsedData) {
        const byteLen = Buffer.from(parsedData.base64, 'base64').length;
        if (byteLen > maxBytes) {
          throw new Error(`Inbound image exceeds max allowed size (${maxBytes} bytes).`);
        }
        out.push({
          mimeType: parsedData.mimeType,
          base64: parsedData.base64,
          ...(label ? { label } : {}),
        });
        continue;
      }

      if (/^https?:\/\//i.test(rawUrl)) {
        if (!hasCustomFetch) {
          await assertSafePublicUrl(rawUrl, { allowLocalhost: false });
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetchFn(rawUrl, { method: 'GET', signal: controller.signal });
          if (!res.ok) {
            throw new Error(`Failed to fetch inbound image URL (HTTP ${res.status}).`);
          }
          const ct = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
          if (ct && !ct.startsWith('image/')) {
            throw new Error(`URL content-type '${ct}' is not an image.`);
          }
          const ab = await res.arrayBuffer();
          if (ab.byteLength > maxBytes) {
            throw new Error(`Downloaded image exceeds max allowed size (${maxBytes} bytes).`);
          }
          out.push({
            mimeType: ct || normalizeMime(rawMime),
            base64: Buffer.from(ab).toString('base64'),
            ...(label ? { label } : {}),
          });
        } finally {
          clearTimeout(timer);
        }
        continue;
      }
    }

    if (rawB64) {
      const clean = rawB64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
      const byteLen = Buffer.from(clean, 'base64').length;
      if (byteLen > maxBytes) {
        throw new Error(`Inbound image exceeds max allowed size (${maxBytes} bytes).`);
      }
      if (clean.length > 0) {
        out.push({
          mimeType: normalizeMime(rawMime),
          base64: clean,
          ...(label ? { label } : {}),
        });
      }
    }
  }

  return out;
}

export function extractOpenAiChatMessages(messages: any[]): {
  systemPrompt: string;
  promptText: string;
  rawImages: any[];
  hasExplicitSystem: boolean;
} {
  if (!Array.isArray(messages) || messages.length === 0) {
    return { systemPrompt: '', promptText: '', rawImages: [], hasExplicitSystem: false };
  }

  const systemParts: string[] = [];
  const rawImages: any[] = [];
  const nonSystemTurns: Array<{ role: string; text: string }> = [];

  for (const msg of messages) {
    if (!msg || typeof msg !== 'object') continue;
    const role = String(msg.role || 'user').toLowerCase();
    const textChunks: string[] = [];

    if (typeof msg.content === 'string') {
      if (msg.content.trim()) textChunks.push(msg.content);
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (!part || typeof part !== 'object') continue;
        if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
          textChunks.push(part.text);
        } else if (part.type === 'input_text' && typeof part.text === 'string' && part.text.trim()) {
          textChunks.push(part.text);
        } else if (part.type === 'image_url' && part.image_url?.url) {
          rawImages.push(part);
        } else if (part.type === 'input_image' && (part.image_url || part.url)) {
          rawImages.push({ type: 'image_url', image_url: { url: part.image_url || part.url } });
        }
      }
    }

    const joined = textChunks.join('\n').trim();
    if (role === 'system' || role === 'developer') {
      if (joined) systemParts.push(joined);
    } else if (joined || Array.isArray(msg.content)) {
      nonSystemTurns.push({ role, text: joined });
    }
  }

  let promptText = '';
  if (nonSystemTurns.length === 1) {
    promptText = nonSystemTurns[0].text;
  } else if (nonSystemTurns.length > 1) {
    const lastIdx = nonSystemTurns.length - 1;
    const prior = nonSystemTurns
      .slice(0, lastIdx)
      .filter((t) => t.text)
      .map((t) => `[${t.role.toUpperCase()}]: ${t.text}`);
    const latest = nonSystemTurns[lastIdx].text;
    promptText = prior.length > 0 ? `${prior.join('\n\n')}\n\n[USER]: ${latest}` : latest;
  }

  return {
    systemPrompt: systemParts.join('\n\n'),
    promptText: promptText || (rawImages.length > 0 ? 'Analyze the attached image(s).' : ''),
    rawImages,
    hasExplicitSystem: systemParts.length > 0,
  };
}
