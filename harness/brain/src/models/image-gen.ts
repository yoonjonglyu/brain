// src/models/image-gen.ts
// Protocol-Driven Image Generation Adapter (Google Gemini/Imagen & OpenAI-Compatible)

import fs from 'fs';
import path from 'path';
import config from '../infra/config/index.js';
import PATHS from '../infra/paths.js';
import { ensureDir } from '../infra/fs-utils.js';
import pathGuard from '../guards/path-guard.js';
import { assertSafePublicUrl } from '../guards/ssrf-guard.js';
import modelManager from './index.js';

export interface ImageGenerationRequest {
  prompt: string;
  model?: string;
  endpoint?: string;
  size?: string;
  aspectRatio?: string;
  savePath?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface ImageGenerationResult {
  success: boolean;
  provider: string;
  model: string;
  mimeType: string;
  base64: string;
  filePath?: string;
  sizeBytes: number;
  revisedPrompt?: string;
  error?: string;
}

const DEFAULT_GOOGLE_IMAGE_MODEL = 'gemini-2.5-flash-image';
const DEFAULT_OPENAI_IMAGE_MODEL = 'gpt-image-1';

function resolveEndpointKey(apiKeyConfig?: string | null, fallbackEnv?: string): string | undefined {
  if (apiKeyConfig) {
    const val = config.get(apiKeyConfig);
    if (typeof val === 'string' && val.trim() && val.trim() !== 'EMPTY') return val.trim();
    const envVal = process.env[apiKeyConfig];
    if (typeof envVal === 'string' && envVal.trim() && envVal.trim() !== 'EMPTY') return envVal.trim();
  }
  if (fallbackEnv) {
    const envVal = process.env[fallbackEnv];
    if (typeof envVal === 'string' && envVal.trim() && envVal.trim() !== 'EMPTY') return envVal.trim();
  }
  return undefined;
}

function resolveProviderSelection(req: ImageGenerationRequest): {
  endpointId: string;
  adapterType: 'google' | 'openai';
  model: string;
  baseURL?: string;
  apiKey?: string;
} {
  const endpoints = modelManager.endpoints || {};
  const settingsMap = modelManager.modelSettings || {};
  const configuredEp = String(process.env.BRAIN_IMAGE_PROVIDER || config.get('models.imageGeneration.endpoint') || '').trim();
  const configuredModel = config.get('models.imageGeneration.model') as string | undefined;

  let endpointId = req.endpoint ? String(req.endpoint).trim() : '';
  let resolvedModel = req.model ? String(req.model).trim() : '';

  if (!endpointId && resolvedModel && settingsMap[resolvedModel]?.endpoint) {
    endpointId = String(settingsMap[resolvedModel].endpoint);
  }

  if (!endpointId && configuredEp && configuredEp !== 'auto') {
    endpointId = configuredEp;
  }

  if (!endpointId) {
    if (resolvedModel && /^imagen|^gemini.*image|nano-banana/i.test(resolvedModel)) {
      endpointId = 'google';
    } else if (resolvedModel && /^gpt-image|^dall-e/i.test(resolvedModel)) {
      endpointId = 'openai';
    }
  }

  if (!endpointId) {
    // Use the selected runtime provider, not the first cloud key discovered.
    endpointId = String(settingsMap[modelManager.getActiveModelId()]?.endpoint || '');
  }

  const ep = endpoints[endpointId];
  const epType = String(ep?.type || '').toLowerCase();
  const knownNative = endpointId === 'google' && epType === 'google'
    ? 'google' : endpointId === 'openai' && epType === 'openai' ? 'openai' : null;
  // OpenAI-shaped chat endpoints do not inherently implement /images/generations.
  const adapterType = knownNative || (ep?.supportsImageGeneration === true && epType === 'openai' ? 'openai' : null);
  if (!adapterType) {
    throw new Error(`Image generation is not configured for endpoint '${endpointId || 'none'}'. Select a supported image endpoint explicitly.`);
  }
  const apiKey = resolveEndpointKey(
    ep.apiKeyConfig || (adapterType === 'google' ? 'keys.gemini' : 'keys.openai'),
    adapterType === 'google' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY'
  );

  if (!resolvedModel) {
    resolvedModel = configuredModel || '';
  }

  if (!resolvedModel && adapterType === 'google') {
    const discoveredGoogleImg = Object.values(settingsMap).find(
      (s: any) =>
        s?.endpoint === endpointId &&
        s?.vendorStatus !== 'deprecated' &&
        /image|imagen/i.test(String(s?.modelName || ''))
    );
    if (discoveredGoogleImg?.modelName) {
      resolvedModel = String(discoveredGoogleImg.modelName);
    }
  } else if (resolvedModel && settingsMap[resolvedModel]?.modelName) {
    resolvedModel = String(settingsMap[resolvedModel].modelName);
  }

  if (!resolvedModel) {
    resolvedModel = adapterType === 'google' ? DEFAULT_GOOGLE_IMAGE_MODEL : DEFAULT_OPENAI_IMAGE_MODEL;
  }

  return {
    endpointId,
    adapterType,
    model: resolvedModel.replace(/^models\//i, ''),
    baseURL: ep.baseURL ? String(ep.baseURL).replace(/\/+$/, '') : undefined,
    apiKey,
  };
}

function extensionFromMime(mimeType: string): string {
  const m = mimeType.toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  return 'png';
}

function persistGeneratedImage(base64: string, mimeType: string, savePath?: string): { filePath?: string; sizeBytes: number } {
  const cleanB64 = base64.replace(/^data:[^;]+;base64,/, '');
  const buf = Buffer.from(cleanB64, 'base64');
  const sizeBytes = buf.length;
  if (!savePath || !String(savePath).trim()) {
    return { sizeBytes };
  }

  const ext = extensionFromMime(mimeType);
  let targetPath: string;
  if (savePath.trim().toLowerCase() === 'auto') {
    const outDir = path.join(PATHS.data, 'generated-images');
    ensureDir(outDir);
    targetPath = path.join(outDir, `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`);
  } else {
    targetPath = pathGuard.assertSafeWritePath(savePath.trim());
    ensureDir(path.dirname(targetPath));
  }

  fs.writeFileSync(targetPath, buf);
  return { filePath: targetPath, sizeBytes };
}

async function fetchJson(
  targetUrl: string,
  init: RequestInit,
  timeoutMs: number,
  fetchFn: typeof fetch
): Promise<{ ok: boolean; status: number; data: any; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(targetUrl, { ...init, signal: controller.signal });
    const text = await res.text();
    let data: any = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err: any) {
    return { ok: false, status: 0, data: null, error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

export async function generateImage(req: ImageGenerationRequest): Promise<ImageGenerationResult> {
  const prompt = String(req?.prompt || '').trim();
  if (!prompt) {
    return {
      success: false,
      provider: 'none',
      model: '',
      mimeType: 'image/png',
      base64: '',
      sizeBytes: 0,
      error: 'Image generation prompt is required.',
    };
  }

  let selection: ReturnType<typeof resolveProviderSelection>;
  try {
    selection = resolveProviderSelection(req);
  } catch (err: any) {
    return { success: false, provider: 'unavailable', model: req.model || '', mimeType: 'image/png', base64: '', sizeBytes: 0, error: String(err?.message || err) };
  }
  const fetchFn = req.fetchFn || globalThis.fetch;
  const hasCustomFetch = Boolean(req.fetchFn);
  const timeoutMs = req.timeoutMs ?? 60_000;

  if (selection.adapterType === 'google') {
    if (!selection.apiKey) {
      return {
        success: false,
        provider: selection.endpointId,
        model: selection.model,
        mimeType: 'image/png',
        base64: '',
        sizeBytes: 0,
        error: `Google API key not configured for endpoint '${selection.endpointId}'.`,
      };
    }

    const baseRoot = selection.baseURL || 'https://generativelanguage.googleapis.com/v1beta';
    if (!hasCustomFetch) {
      await assertSafePublicUrl(baseRoot, { allowLocalhost: false });
    }

    const isImagen = /^imagen/i.test(selection.model);
    if (isImagen) {
      const targetUrl = `${baseRoot}/models/${encodeURIComponent(selection.model)}:predict`;
      const res = await fetchJson(
        targetUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': selection.apiKey,
          },
          body: JSON.stringify({
            instances: [{ prompt }],
            parameters: {
              sampleCount: 1,
              ...(req.aspectRatio ? { aspectRatio: req.aspectRatio } : {}),
            },
          }),
        },
        timeoutMs,
        fetchFn
      );

      if (!res.ok) {
        return {
          success: false,
          provider: selection.endpointId,
          model: selection.model,
          mimeType: 'image/png',
          base64: '',
          sizeBytes: 0,
          error: res.data?.error?.message || res.error || `Imagen API HTTP ${res.status}`,
        };
      }

      const pred = Array.isArray(res.data?.predictions) ? res.data.predictions[0] : null;
      const b64 = String(pred?.bytesBase64Encoded || '');
      const mimeType = String(pred?.mimeType || 'image/png');
      if (!b64) {
        return {
          success: false,
          provider: selection.endpointId,
          model: selection.model,
          mimeType: 'image/png',
          base64: '',
          sizeBytes: 0,
          error: 'Imagen API returned no image bytes.',
        };
      }

      const persisted = persistGeneratedImage(b64, mimeType, req.savePath);
      return {
        success: true,
        provider: selection.endpointId,
        model: selection.model,
        mimeType,
        base64: b64,
        ...(persisted.filePath ? { filePath: persisted.filePath } : {}),
        sizeBytes: persisted.sizeBytes,
      };
    }

    // Gemini native multimodal image generation (generateContent)
    const targetUrl = `${baseRoot}/models/${encodeURIComponent(selection.model)}:generateContent`;
    const res = await fetchJson(
      targetUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': selection.apiKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseModalities: ['IMAGE', 'TEXT'],
          },
        }),
      },
      timeoutMs,
      fetchFn
    );

    if (!res.ok) {
      return {
        success: false,
        provider: selection.endpointId,
        model: selection.model,
        mimeType: 'image/png',
        base64: '',
        sizeBytes: 0,
        error: res.data?.error?.message || res.error || `Gemini image API HTTP ${res.status}`,
      };
    }

    const parts: any[] = res.data?.candidates?.[0]?.content?.parts || [];
    const imgPart = parts.find((p) => (p?.inlineData || p?.inline_data)?.data);
    const textPart = parts.find((p) => typeof p?.text === 'string' && p.text.trim());
    const inline = imgPart?.inlineData || imgPart?.inline_data;

    if (!inline?.data) {
      return {
        success: false,
        provider: selection.endpointId,
        model: selection.model,
        mimeType: 'image/png',
        base64: '',
        sizeBytes: 0,
        error: textPart?.text || 'Gemini image response did not include an image part.',
      };
    }

    const b64 = String(inline.data);
    const mimeType = String(inline.mimeType || inline.mime_type || 'image/png');
    const persisted = persistGeneratedImage(b64, mimeType, req.savePath);
    return {
      success: true,
      provider: selection.endpointId,
      model: selection.model,
      mimeType,
      base64: b64,
      ...(persisted.filePath ? { filePath: persisted.filePath } : {}),
      sizeBytes: persisted.sizeBytes,
      ...(textPart?.text ? { revisedPrompt: textPart.text.trim() } : {}),
    };
  }

  // OpenAI / OpenAI-compatible (/images/generations)
  const baseRoot = selection.baseURL || 'https://api.openai.com/v1';
  if (!hasCustomFetch) {
    await assertSafePublicUrl(baseRoot, { allowLocalhost: false });
  }
  const epCfg = modelManager.endpoints?.[selection.endpointId];
  if (epCfg?.apiKeyConfig && !selection.apiKey) {
    return {
      success: false,
      provider: selection.endpointId,
      model: selection.model,
      mimeType: 'image/png',
      base64: '',
      sizeBytes: 0,
      error: `API key not configured for endpoint '${selection.endpointId}'.`,
    };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (selection.apiKey) {
    headers.Authorization = `Bearer ${selection.apiKey}`;
  }

  const res = await fetchJson(
    `${baseRoot}/images/generations`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: selection.model,
        prompt,
        n: 1,
        ...(req.size ? { size: req.size } : {}),
        response_format: 'b64_json',
      }),
    },
    timeoutMs,
    fetchFn
  );

  if (!res.ok) {
    return {
      success: false,
      provider: selection.endpointId,
      model: selection.model,
      mimeType: 'image/png',
      base64: '',
      sizeBytes: 0,
      error: res.data?.error?.message || res.error || `Image generation HTTP ${res.status}`,
    };
  }

  const item = Array.isArray(res.data?.data) ? res.data.data[0] : null;
  let b64 = item?.b64_json ? String(item.b64_json) : '';
  let mimeType = 'image/png';

  if (!b64 && typeof item?.url === 'string' && item.url.trim()) {
    if (!hasCustomFetch) {
      await assertSafePublicUrl(item.url.trim(), { allowLocalhost: false });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const dl = await fetchFn(item.url.trim(), { signal: controller.signal });
      if (dl.ok) {
        const ct = String(dl.headers.get('content-type') || 'image/png').split(';')[0].trim();
        if (ct.startsWith('image/')) mimeType = ct;
        const ab = await dl.arrayBuffer();
        b64 = Buffer.from(ab).toString('base64');
      }
    } finally {
      clearTimeout(timer);
    }
  }

  if (!b64) {
    return {
      success: false,
      provider: selection.endpointId,
      model: selection.model,
      mimeType,
      base64: '',
      sizeBytes: 0,
      error: 'Image generation response contained neither b64_json nor downloadable url.',
    };
  }

  const persisted = persistGeneratedImage(b64, mimeType, req.savePath);
  return {
    success: true,
    provider: selection.endpointId,
    model: selection.model,
    mimeType,
    base64: b64,
    ...(persisted.filePath ? { filePath: persisted.filePath } : {}),
    sizeBytes: persisted.sizeBytes,
    ...(typeof item?.revised_prompt === 'string' ? { revisedPrompt: item.revised_prompt } : {}),
  };
}
