// src/models/taxonomy.ts
// Unified Multi-Modal Model Taxonomy & 4-Tier Classification Engine
// Tier 0: User overrides -> Tier 1: Vendor native API -> Tier 2a: Remote Open Catalog (models.dev) -> Tier 2b: Built-in Seed -> Tier 3: Heuristic rules

import { assertSafePublicUrl } from '../guards/ssrf-guard.js';

export type ModelKind =
  | 'chat'
  | 'embedding'
  | 'stt'
  | 'tts'
  | 'image-gen'
  | 'video-gen'
  | 'realtime'
  | 'rerank'
  | 'moderation'
  | 'decision'
  | 'world-model'
  | 'other';

export type InputModality = 'text' | 'image' | 'audio' | 'video' | 'pdf';
export type OutputModality = 'text' | 'image' | 'audio' | 'video' | 'embedding' | 'decision';
export type ModelRuntime = 'cloud' | 'local-http' | 'local-cli' | 'os' | 'browser';
export type ClassificationSource = 'user' | 'vendor-api' | 'remote-catalog' | 'seed-catalog' | 'heuristic';
export type FeatureSlot = 'stt' | 'tts' | 'embedding' | 'imageGen' | 'video' | 'realtime' | 'decision' | 'worldModel';

export interface ModelModalities {
  input: InputModality[];
  output: OutputModality[];
}

export interface ModelClassification {
  kind: ModelKind;
  runtime: ModelRuntime;
  modalities: ModelModalities;
  supportsVision: boolean;
  supportsTools?: boolean;
  supportsReasoning?: boolean;
  supportsStructuredOutput?: boolean;
  source: ClassificationSource;
  confidence: 'high' | 'medium' | 'low';
}

export interface CatalogSeedEntry {
  kind: ModelKind;
  modalities: ModelModalities;
  supportsTools?: boolean;
  supportsReasoning?: boolean;
  supportsStructuredOutput?: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
  pricing?: { inputPer1M: number; outputPer1M: number };
}

export const ALL_MODEL_KINDS: readonly ModelKind[] = [
  'chat',
  'embedding',
  'stt',
  'tts',
  'image-gen',
  'video-gen',
  'realtime',
  'rerank',
  'moderation',
  'decision',
  'world-model',
  'other',
] as const;

export const SYNCABLE_MODEL_KINDS: ReadonlySet<ModelKind> = new Set<ModelKind>([
  'chat',
  'embedding',
  'stt',
  'tts',
  'image-gen',
  'video-gen',
  'realtime',
  'rerank',
  'moderation',
  'decision',
  'world-model',
]);

export const DEFAULT_REMOTE_CATALOG_URL = 'https://models.dev/api.json';

// ── Tier 2b: Built-in Offline Seed Catalog (prefix/exact patterns, zero network) ──
interface BuiltinSeedRule {
  pattern: RegExp;
  entry: CatalogSeedEntry;
}

const BUILTIN_SEED_RULES: BuiltinSeedRule[] = [
  // OpenAI Speech / Audio / Embedding / Image / Realtime
  { pattern: /^(?:openai\/)?(?:whisper-1|gpt-4o(?:-[a-z0-9-]+)?-transcribe)$/i, entry: { kind: 'stt', modalities: { input: ['audio'], output: ['text'] } } },
  { pattern: /^(?:openai\/)?(?:tts-1(?:-hd)?|gpt-4o(?:-[a-z0-9-]+)?-tts)$/i, entry: { kind: 'tts', modalities: { input: ['text'], output: ['audio'] } } },
  { pattern: /^(?:openai\/)?text-embedding-(?:3-small|3-large|ada-002)$/i, entry: { kind: 'embedding', modalities: { input: ['text'], output: ['embedding'] } } },
  { pattern: /^(?:openai\/)?(?:gpt-image-1(?:\.\d+)?|dall-e-[23])$/i, entry: { kind: 'image-gen', modalities: { input: ['text', 'image'], output: ['image'] } } },
  { pattern: /^(?:openai\/)?gpt-(?:4o|5|6)[a-z0-9.-]*-realtime/i, entry: { kind: 'realtime', modalities: { input: ['text', 'audio'], output: ['text', 'audio'] }, supportsTools: true } },
  { pattern: /^(?:openai\/)?(?:omni-moderation|text-moderation)/i, entry: { kind: 'moderation', modalities: { input: ['text', 'image'], output: ['text'] } } },
  { pattern: /^(?:openai\/)?(?:o1|o3|o4)(?:$|[-.])/i, entry: { kind: 'chat', modalities: { input: ['text', 'image'], output: ['text'] }, supportsTools: true, supportsReasoning: true, supportsStructuredOutput: true } },
  { pattern: /^(?:openai\/)?gpt-(?:4o|4\.1|5|6)/i, entry: { kind: 'chat', modalities: { input: ['text', 'image'], output: ['text'] }, supportsTools: true, supportsStructuredOutput: true } },

  // Google Gemini / Gemma / Imagen / Veo / Specialized non-chat exclusions
  { pattern: /^(?:google\/)?lyria-/i, entry: { kind: 'other', modalities: { input: ['text'], output: ['audio'] } } },
  { pattern: /^(?:google\/)?(?:deep-research-|antigravity-preview-)/i, entry: { kind: 'other', modalities: { input: ['text'], output: ['text'] } } },
  { pattern: /^(?:google\/)?gemini-[a-z0-9.-]*(?:computer-use|robotics|customtools)/i, entry: { kind: 'other', modalities: { input: ['text', 'image'], output: ['text'] } } },
  { pattern: /^(?:google\/)?gemini-[a-z0-9.-]*-tts(?:-preview)?$/i, entry: { kind: 'tts', modalities: { input: ['text'], output: ['audio'] } } },
  { pattern: /^(?:google\/)?gemini-[a-z0-9.-]*-transcribe/i, entry: { kind: 'stt', modalities: { input: ['audio'], output: ['text'] } } },
  { pattern: /^(?:google\/)?(?:gemini-[a-z0-9.-]*-image|gemini-nano-banana|imagen-)/i, entry: { kind: 'image-gen', modalities: { input: ['text', 'image'], output: ['image', 'text'] } } },
  { pattern: /^(?:google\/)?(?:veo-|gemini-omni-)/i, entry: { kind: 'video-gen', modalities: { input: ['text', 'image'], output: ['video', 'audio'] } } },
  { pattern: /^(?:google\/)?genie-/i, entry: { kind: 'world-model', modalities: { input: ['text', 'image', 'video'], output: ['video'] } } },
  { pattern: /^(?:google\/)?gemini-[a-z0-9.-]*live/i, entry: { kind: 'realtime', modalities: { input: ['text', 'audio', 'video', 'image'], output: ['text', 'audio'] }, supportsTools: true } },
  { pattern: /^(?:google\/)?(?:text-embedding-004|gemini-embedding|embedding-001)/i, entry: { kind: 'embedding', modalities: { input: ['text'], output: ['embedding'] } } },
  { pattern: /^(?:google\/)?gemini-(?:2|3|4|flash|pro|helium)/i, entry: { kind: 'chat', modalities: { input: ['text', 'image', 'audio', 'video', 'pdf'], output: ['text'] }, supportsTools: true, supportsStructuredOutput: true } },
  { pattern: /^(?:google\/)?gemma-[34]/i, entry: { kind: 'chat', modalities: { input: ['text', 'image'], output: ['text'] }, supportsTools: true } },

  // Anthropic Claude
  { pattern: /^(?:anthropic\/)?claude-(?:3|4|5|sonnet|opus|haiku)/i, entry: { kind: 'chat', modalities: { input: ['text', 'image', 'pdf'], output: ['text'] }, supportsTools: true, supportsReasoning: true, supportsStructuredOutput: true } },

  // Common Open-Weight / Ollama / NVIDIA NIM Families
  { pattern: /(?:nomic-embed|mxbai-embed|snowflake-arctic-embed|all-minilm|bge-(?:large|base|small|m3)|nv-embed)/i, entry: { kind: 'embedding', modalities: { input: ['text'], output: ['embedding'] } } },
  { pattern: /(?:nemoguard|llamaguard|llama-guard|shieldgemma)/i, entry: { kind: 'moderation', modalities: { input: ['text'], output: ['text'] } } },
  { pattern: /(?:starcoder)/i, entry: { kind: 'other', modalities: { input: ['text'], output: ['text'] } } },
  { pattern: /(?:deepseek-r1|deepseek-v4-pro|qwq)/i, entry: { kind: 'chat', modalities: { input: ['text'], output: ['text'] }, supportsTools: true, supportsReasoning: true } },
  { pattern: /(?:deepseek-v[34]|deepseek-coder|qwen[0-9.]*-coder|codestral)/i, entry: { kind: 'chat', modalities: { input: ['text'], output: ['text'] }, supportsTools: true } },
  { pattern: /^(?!.*(?:nemoguard|guard|safety|shield)).*(?:llama-?3\.[13]|llama-?3\.2-[13]b|mistral-7b|phi-3-mini)/i, entry: { kind: 'chat', modalities: { input: ['text'], output: ['text'] }, supportsTools: true } },

  // Decision & World Models (System 1 Decision / World Simulation)
  { pattern: /^(?:jev|heuristic-decision|google\/decision|google\/division)/i, entry: { kind: 'decision', modalities: { input: ['text'], output: ['decision', 'text'] }, supportsStructuredOutput: true } },
  { pattern: /^(?:dry-run-harness|symbolic-yongyeon|(?:nvidia\/)?cosmos-|(?:meta\/)?[vi]-?jepa)/i, entry: { kind: 'world-model', modalities: { input: ['text', 'image', 'video'], output: ['video', 'text'] } } },

  // Local / OS / Browser Built-in Engines
  { pattern: /^(?:browser:local|os:local|windows-sapi|macos-say|linux-espeak|edge-tts)$/i, entry: { kind: 'tts', modalities: { input: ['text'], output: ['audio'] } } },
  { pattern: /^(?:local-stt|windows-sapi-stt|custom-stt)$/i, entry: { kind: 'stt', modalities: { input: ['audio'], output: ['text'] } } },
];

export function lookupBuiltinSeed(modelName: string): CatalogSeedEntry | null {
  const clean = String(modelName || '').trim().replace(/^models\//i, '').replace(/:latest$/i, '');
  if (!clean) return null;
  for (const rule of BUILTIN_SEED_RULES) {
    if (rule.pattern.test(clean)) {
      return {
        ...rule.entry,
        modalities: {
          input: [...rule.entry.modalities.input],
          output: [...rule.entry.modalities.output],
        },
      };
    }
  }
  return null;
}

// ── Tier 2a: Remote Open Catalog (models.dev/api.json) with TTL cache & graceful offline fallback ──
export type RemoteOpenCatalogIndex = Map<string, CatalogSeedEntry>;

interface RemoteCatalogCacheEntry {
  url: string;
  fetchedAt: number;
  index: RemoteOpenCatalogIndex;
}

const REMOTE_CATALOG_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let cachedRemoteCatalog: RemoteCatalogCacheEntry | null = null;

function normalizeInputModalities(raw: unknown): InputModality[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<InputModality>(['text', 'image', 'audio', 'video', 'pdf']);
  const out = new Set<InputModality>();
  for (const v of raw) {
    const s = String(v || '').toLowerCase().trim();
    if (allowed.has(s as InputModality)) out.add(s as InputModality);
    else if (s === 'file' || s === 'document') out.add('pdf');
  }
  return Array.from(out);
}

function normalizeOutputModalities(raw: unknown): OutputModality[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<OutputModality>();
  for (const v of raw) {
    const s = String(v || '').toLowerCase().trim();
    if (s === 'text' || s === 'transcription') out.add('text');
    else if (s === 'image') out.add('image');
    else if (s === 'audio' || s === 'speech') out.add('audio');
    else if (s === 'video') out.add('video');
    else if (s === 'embedding' || s === 'embeddings' || s === 'vector') out.add('embedding');
    else if (s === 'decision' || s === 'decisions') out.add('decision');
  }
  return Array.from(out);
}

export function inferKindFromModalities(input: InputModality[], output: OutputModality[], modelNameHint = ''): ModelKind {
  const lower = modelNameHint.toLowerCase();
  if (output.includes('decision')) return 'decision';
  if (output.includes('embedding')) return 'embedding';
  if (/(?:world-?model|genie|cosmos|v-?jepa|i-?jepa)/i.test(lower)) return 'world-model';
  if (output.includes('video')) return 'video-gen';
  if (output.includes('image') && !output.includes('text')) return 'image-gen';
  if (output.includes('image') && /(?:image|nano-banana|dall-e|imagen|flux)/i.test(lower)) return 'image-gen';
  if (output.includes('audio') && !output.includes('text')) return 'tts';
  if (output.includes('audio') && /(?:realtime|live)/i.test(lower)) return 'realtime';
  if (output.includes('audio') && /(?:tts|speech)/i.test(lower)) return 'tts';
  if (input.length === 1 && input[0] === 'audio' && output.includes('text')) return 'stt';
  return 'chat';
}

export function parseRemoteOpenCatalogJson(data: unknown): RemoteOpenCatalogIndex {
  const index: RemoteOpenCatalogIndex = new Map();
  if (!data || typeof data !== 'object') return index;

  for (const [providerKey, providerObj] of Object.entries(data as Record<string, any>)) {
    const modelsObj = providerObj?.models;
    if (!modelsObj || typeof modelsObj !== 'object') continue;
    const pKey = providerKey.toLowerCase();

    for (const [modelKey, raw] of Object.entries(modelsObj as Record<string, any>)) {
      if (!raw || typeof raw !== 'object') continue;
      const mId = String(raw.id || modelKey || '').trim().toLowerCase();
      if (!mId) continue;

      const input = normalizeInputModalities(raw.modalities?.input);
      const output = normalizeOutputModalities(raw.modalities?.output);
      const safeInput: InputModality[] = input.length > 0 ? input : ['text'];
      const safeOutput: OutputModality[] = output.length > 0 ? output : ['text'];
      const kind = inferKindFromModalities(safeInput, safeOutput, mId);

      const ctx = Number(raw.limit?.context);
      const maxOut = Number(raw.limit?.output);
      const inCost = Number(raw.cost?.input);
      const outCost = Number(raw.cost?.output);

      const entry: CatalogSeedEntry = {
        kind,
        modalities: { input: safeInput, output: safeOutput },
        ...(typeof raw.tool_call === 'boolean' ? { supportsTools: raw.tool_call } : {}),
        ...(typeof raw.reasoning === 'boolean' ? { supportsReasoning: raw.reasoning } : {}),
        ...(typeof raw.structured_output === 'boolean' ? { supportsStructuredOutput: raw.structured_output } : {}),
        ...(Number.isFinite(ctx) && ctx > 0 ? { contextWindow: ctx } : {}),
        ...(Number.isFinite(maxOut) && maxOut > 0 ? { maxOutputTokens: maxOut } : {}),
        ...(Number.isFinite(inCost) && Number.isFinite(outCost) && inCost >= 0 && outCost >= 0
          ? { pricing: { inputPer1M: inCost, outputPer1M: outCost } }
          : {}),
      };

      index.set(`${pKey}/${mId}`, entry);
      if (!index.has(mId)) {
        index.set(mId, entry);
      }
    }
  }
  return index;
}

export async function loadRemoteOpenCatalog(options: {
  url?: string;
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  forceRefresh?: boolean;
} = {}): Promise<RemoteOpenCatalogIndex> {
  const url = String(options.url || process.env.BRAIN_MODEL_CATALOG_URL || DEFAULT_REMOTE_CATALOG_URL).trim();
  const now = Date.now();
  if (
    !options.forceRefresh &&
    cachedRemoteCatalog &&
    cachedRemoteCatalog.url === url &&
    now - cachedRemoteCatalog.fetchedAt < REMOTE_CATALOG_TTL_MS
  ) {
    return cachedRemoteCatalog.index;
  }

  try {
    if (!options.fetchFn) {
      await assertSafePublicUrl(url, { allowLocalhost: false });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
    try {
      const fetchFn = options.fetchFn || globalThis.fetch;
      const res = await fetchFn(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) return cachedRemoteCatalog?.index || new Map();
      const json = await res.json();
      const index = parseRemoteOpenCatalogJson(json);
      if (index.size > 0) {
        cachedRemoteCatalog = { url, fetchedAt: now, index };
      }
      return index;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return cachedRemoteCatalog?.index || new Map();
  }
}

export function clearRemoteOpenCatalogCache(): void {
  cachedRemoteCatalog = null;
}

function lookupRemoteCatalog(
  index: RemoteOpenCatalogIndex | undefined,
  endpointId: string,
  modelName: string
): CatalogSeedEntry | null {
  if (!index || index.size === 0) return null;
  const clean = String(modelName || '').trim().toLowerCase().replace(/^models\//i, '').replace(/:latest$/i, '');
  const ep = String(endpointId || '').trim().toLowerCase();
  const stripped = clean.includes('/') ? clean.slice(clean.indexOf('/') + 1) : clean;
  return index.get(`${ep}/${clean}`) || index.get(`${ep}/${stripped}`) || index.get(clean) || index.get(stripped) || null;
}

// ── Tier 3: Deterministic Pattern Rules (replaces destructive NON_CHAT_MODEL_RE) ──
const HEURISTIC_KIND_RULES: Array<{ kind: ModelKind; pattern: RegExp; modalities: ModelModalities }> = [
  { kind: 'embedding', pattern: /(?:^|[-_/.:])(?:embed[a-z0-9]*|text-embedding|bge-(?:large|base|small|m3)|nv-embed|nomic-embed|mxbai-embed|snowflake-arctic-embed)(?:$|[-_/.:\d])/i, modalities: { input: ['text'], output: ['embedding'] } },
  { kind: 'rerank', pattern: /(?:^|[-_/.:])(?:rerank[a-z0-9]*|nemoretriever|retriever)(?:$|[-_/.:\d])/i, modalities: { input: ['text'], output: ['text'] } },
  { kind: 'stt', pattern: /(?:^|[-_/.:])(?:whisper|transcribe[a-z0-9-]*|asr|stt)(?:$|[-_/.:\d])/i, modalities: { input: ['audio'], output: ['text'] } },
  { kind: 'tts', pattern: /(?:^|[-_/.:])(?:tts|text-to-speech|speech|kokoro|piper|bark|orpheus)(?:$|[-_/.:\d])/i, modalities: { input: ['text'], output: ['audio'] } },
  { kind: 'realtime', pattern: /(?:^|[-_/.:])(?:realtime|live-(?:audio|api|preview|native)|native-audio|audio-preview)(?:$|[-_/.:\d])/i, modalities: { input: ['text', 'audio'], output: ['text', 'audio'] } },
  { kind: 'image-gen', pattern: /(?:^|[-_/.:])(?:dall-e|gpt-image|image-gen|imagen|nano-banana|sdxl|stable-diffusion|flux|midjourney|seedream)(?:$|[-_/.:\d])/i, modalities: { input: ['text', 'image'], output: ['image'] } },
  { kind: 'world-model', pattern: /(?:^|[-_/.:])(?:world-?model|genie|cosmos(?:-[a-z0-9]+)?|v-?jepa|i-?jepa|dry-run-harness|symbolic-yongyeon)(?:$|[-_/.:\d])/i, modalities: { input: ['text', 'image', 'video'], output: ['video', 'text'] } },
  { kind: 'video-gen', pattern: /(?:^|[-_/.:])(?:veo|sora|synthetic-video|wan-video|kling)(?:$|[-_/.:\d])/i, modalities: { input: ['text', 'image'], output: ['video'] } },
  { kind: 'decision', pattern: /(?:^|[-_/.:])(?:decision[a-z0-9-]*|division[a-z0-9-]*|jev|router|reward|judge)(?:$|[-_/.:\d])/i, modalities: { input: ['text'], output: ['decision', 'text'] } },
  { kind: 'moderation', pattern: /(?:^|[-_/.:])(?:moderation|guard|nemoguard|shield|safety|detector|pii|classifier|classify)(?:$|[-_/.:\d])/i, modalities: { input: ['text'], output: ['text'] } },
  { kind: 'other', pattern: /(?:^|[-_/.:])(?:babbage|davinci|curie|ada|nvclip|clip|ocr|deplot|kosmos|paligemma|grounding|robotics|gliner|calibration|segment[a-z0-9]*|lyria|deep-research|computer-use|antigravity-preview|customtools)(?:$|[-_/.:\d])/i, modalities: { input: ['text'], output: ['text'] } },
];

const TEXT_ONLY_CHAT_RE =
  /\b(deepseek-r1|deepseek-v3|deepseek-v4|deepseek-coder|qwen.*coder|codestral|starcoder|llama-?3\.[13]|llama-?3\.2-[13]b|mistral-7b|phi-3-mini)\b/i;

export function inferRuntimeFromEndpoint(endpointId?: string, spec?: Record<string, any>): ModelRuntime {
  const explicit = spec?.runtime;
  if (explicit === 'cloud' || explicit === 'local-http' || explicit === 'local-cli' || explicit === 'os' || explicit === 'browser') {
    return explicit;
  }
  const ep = String(endpointId || spec?.endpoint || '').toLowerCase();
  if (ep === 'browser' || String(spec?.modelName || '').startsWith('browser:')) return 'browser';
  if (ep === 'os' || String(spec?.modelName || '').startsWith('os:')) return 'os';
  if (ep === 'local-cli') return 'local-cli';
  if (ep === 'ollama' || spec?.isLocal === true) return 'local-http';
  return 'cloud';
}

export interface ClassifyModelInput {
  modelName: string;
  endpointId?: string;
  rawMeta?: Record<string, any>;
  existingSettings?: Record<string, any>;
  remoteCatalog?: RemoteOpenCatalogIndex;
  adapterCapabilities?: {
    inputModalities?: string[];
    outputModalities?: string[];
    ollamaCapabilities?: string[];
    googleMethods?: string[];
    supportsTools?: boolean;
    supportsReasoning?: boolean;
    supportsStructuredOutput?: boolean;
    supportsVision?: boolean;
  };
}

/**
 * Classify a model across all 4 tiers:
 * Tier 0 (User Override) -> Tier 1 (Vendor API) -> Tier 2a (Remote Open Catalog) -> Tier 2b (Built-in Seed) -> Tier 3 (Heuristic)
 */
export function classifyModel(input: ClassifyModelInput): ModelClassification {
  const modelName = String(input.modelName || '').trim();
  const endpointId = String(input.endpointId || input.existingSettings?.endpoint || '').trim();
  const runtime = inferRuntimeFromEndpoint(endpointId, input.existingSettings);
  const overrides = new Set<string>(
    Array.isArray(input.existingSettings?.userOverrides) ? input.existingSettings.userOverrides : []
  );

  // Tier 0: Explicit user override on kind/modalities
  if (overrides.has('kind') && ALL_MODEL_KINDS.includes(input.existingSettings?.kind)) {
    const existingIn = normalizeInputModalities(input.existingSettings?.modalities?.input);
    const existingOut = normalizeOutputModalities(input.existingSettings?.modalities?.output);
    const modalities: ModelModalities = {
      input: existingIn.length > 0 ? existingIn : ['text'],
      output: existingOut.length > 0 ? existingOut : ['text'],
    };
    return {
      kind: input.existingSettings!.kind as ModelKind,
      runtime,
      modalities,
      supportsVision: modalities.input.includes('image'),
      supportsTools: input.existingSettings?.capabilities?.supportsTools,
      supportsReasoning: input.existingSettings?.capabilities?.supportsReasoning,
      supportsStructuredOutput: input.existingSettings?.capabilities?.supportsStructuredOutput,
      source: 'user',
      confidence: 'high',
    };
  }

  // Tier 1: Vendor Native API Metadata
  const raw = input.rawMeta || {};
  const ac = input.adapterCapabilities || {};

  // 1a. OpenRouter / OpenAPI explicit modalities
  const rawIn = ac.inputModalities ?? raw?.architecture?.input_modalities;
  const rawOut = ac.outputModalities ?? raw?.architecture?.output_modalities;
  if (Array.isArray(rawOut) && rawOut.length > 0) {
    const outStrings = rawOut.map((v: any) => String(v || '').toLowerCase());
    const normIn = normalizeInputModalities(rawIn);
    const normOut = normalizeOutputModalities(rawOut);
    let kind: ModelKind;
    if (outStrings.includes('embeddings') || outStrings.includes('embedding')) kind = 'embedding';
    else if (outStrings.includes('rerank')) kind = 'rerank';
    else if (outStrings.includes('transcription')) kind = 'stt';
    else if (outStrings.includes('speech')) kind = 'tts';
    else if (outStrings.includes('video')) kind = 'video-gen';
    else if (outStrings.includes('image') && !outStrings.includes('text')) kind = 'image-gen';
    else if (outStrings.includes('decisions')) kind = 'decision';
    else kind = inferKindFromModalities(normIn.length > 0 ? normIn : ['text'], normOut.length > 0 ? normOut : ['text'], modelName);

    const modalities: ModelModalities = {
      input: normIn.length > 0 ? normIn : (kind === 'stt' ? ['audio'] : ['text']),
      output: normOut.length > 0 ? normOut : (kind === 'embedding' ? ['embedding'] : ['text']),
    };
    return {
      kind,
      runtime,
      modalities,
      supportsVision: modalities.input.includes('image'),
      ...(typeof ac.supportsTools === 'boolean' ? { supportsTools: ac.supportsTools } : {}),
      ...(typeof ac.supportsReasoning === 'boolean' ? { supportsReasoning: ac.supportsReasoning } : {}),
      ...(typeof ac.supportsStructuredOutput === 'boolean' ? { supportsStructuredOutput: ac.supportsStructuredOutput } : {}),
      source: 'vendor-api',
      confidence: 'high',
    };
  }

  // 1b. Google Gemini supportedGenerationMethods
  const googleMethods: string[] | undefined = Array.isArray(ac.googleMethods)
    ? ac.googleMethods
    : Array.isArray(raw?.supportedGenerationMethods)
      ? raw.supportedGenerationMethods
      : undefined;
  if (googleMethods && googleMethods.length > 0) {
    const methods = new Set(googleMethods.map((m) => String(m)));
    const lower = modelName.toLowerCase();
    let kind: ModelKind = 'chat';
    let modalities: ModelModalities = { input: ['text', 'image', 'audio', 'video', 'pdf'], output: ['text'] };

    if (/(?:^|\/)(?:lyria-|deep-research-|antigravity-preview-)|(?:computer-use|robotics|customtools)/i.test(lower)) {
      kind = 'other';
      modalities = lower.includes('lyria-')
        ? { input: ['text'], output: ['audio'] }
        : { input: ['text', 'image'], output: ['text'] };
      return {
        kind,
        runtime,
        modalities,
        supportsVision: modalities.input.includes('image'),
        supportsTools: false,
        source: 'vendor-api',
        confidence: 'high',
      };
    } else if ((methods.has('embedContent') || methods.has('batchEmbedContents')) && !methods.has('generateContent')) {
      kind = 'embedding';
      modalities = { input: ['text'], output: ['embedding'] };
    } else if (methods.has('bidiGenerateContent') && /(?:live|realtime|native-audio)/i.test(lower)) {
      kind = 'realtime';
      modalities = { input: ['text', 'audio', 'video', 'image'], output: ['text', 'audio'] };
    } else if ((methods.has('predict') || methods.has('predictLongRunning')) && !methods.has('generateContent')) {
      if (/(?:veo|video)/i.test(lower)) {
        kind = 'video-gen';
        modalities = { input: ['text', 'image'], output: ['video'] };
      } else {
        kind = 'image-gen';
        modalities = { input: ['text', 'image'], output: ['image'] };
      }
    } else if (/(?:-tts\b|-tts-preview)/i.test(lower)) {
      kind = 'tts';
      modalities = { input: ['text'], output: ['audio'] };
    } else if (/(?:-transcribe)/i.test(lower)) {
      kind = 'stt';
      modalities = { input: ['audio'], output: ['text'] };
    } else if (/(?:-image\b|-image-preview|nano-banana|imagen)/i.test(lower)) {
      kind = 'image-gen';
      modalities = { input: ['text', 'image'], output: ['image', 'text'] };
    } else if (/(?:veo-|genie-|omni-)/i.test(lower)) {
      kind = 'video-gen';
      modalities = { input: ['text', 'image'], output: ['video', 'audio'] };
    } else if (/gemma-[34]/i.test(lower)) {
      kind = 'chat';
      modalities = { input: ['text', 'image'], output: ['text'] };
    } else if (/gemma/i.test(lower)) {
      kind = 'chat';
      modalities = { input: ['text'], output: ['text'] };
    }

    return {
      kind,
      runtime,
      modalities,
      supportsVision: modalities.input.includes('image'),
      supportsTools: kind === 'chat' || kind === 'realtime',
      source: 'vendor-api',
      confidence: 'high',
    };
  }

  // 1c. Ollama /api/show capabilities array
  const ollamaCaps = ac.ollamaCapabilities;
  if (Array.isArray(ollamaCaps) && ollamaCaps.length > 0) {
    const capSet = new Set(ollamaCaps.map((c) => String(c).toLowerCase()));
    if (capSet.has('embedding') && !capSet.has('completion')) {
      return {
        kind: 'embedding',
        runtime: 'local-http',
        modalities: { input: ['text'], output: ['embedding'] },
        supportsVision: false,
        source: 'vendor-api',
        confidence: 'high',
      };
    }
    const hasVision = capSet.has('vision');
    return {
      kind: 'chat',
      runtime: 'local-http',
      modalities: { input: hasVision ? ['text', 'image'] : ['text'], output: ['text'] },
      supportsVision: hasVision,
      supportsTools: capSet.has('tools'),
      supportsReasoning: capSet.has('thinking'),
      source: 'vendor-api',
      confidence: 'high',
    };
  }

  // Tier 2a: Remote Open Catalog (models.dev)
  const remoteHit = lookupRemoteCatalog(input.remoteCatalog, endpointId, modelName);
  if (remoteHit) {
    return {
      kind: remoteHit.kind,
      runtime,
      modalities: {
        input: [...remoteHit.modalities.input],
        output: [...remoteHit.modalities.output],
      },
      supportsVision: remoteHit.modalities.input.includes('image'),
      ...(typeof remoteHit.supportsTools === 'boolean' ? { supportsTools: remoteHit.supportsTools } : {}),
      ...(typeof remoteHit.supportsReasoning === 'boolean' ? { supportsReasoning: remoteHit.supportsReasoning } : {}),
      ...(typeof remoteHit.supportsStructuredOutput === 'boolean' ? { supportsStructuredOutput: remoteHit.supportsStructuredOutput } : {}),
      source: 'remote-catalog',
      confidence: 'high',
    };
  }

  // Tier 2b: Built-in Seed Catalog
  const seedHit = lookupBuiltinSeed(modelName);
  if (seedHit) {
    return {
      kind: seedHit.kind,
      runtime,
      modalities: {
        input: [...seedHit.modalities.input],
        output: [...seedHit.modalities.output],
      },
      supportsVision: seedHit.modalities.input.includes('image'),
      ...(typeof seedHit.supportsTools === 'boolean' ? { supportsTools: seedHit.supportsTools } : {}),
      ...(typeof seedHit.supportsReasoning === 'boolean' ? { supportsReasoning: seedHit.supportsReasoning } : {}),
      ...(typeof seedHit.supportsStructuredOutput === 'boolean' ? { supportsStructuredOutput: seedHit.supportsStructuredOutput } : {}),
      source: 'seed-catalog',
      confidence: 'medium',
    };
  }

  // Tier 3: Deterministic Pattern Heuristics
  if (String(raw?.type || '').toLowerCase() === 'embedding') {
    return {
      kind: 'embedding',
      runtime,
      modalities: { input: ['text'], output: ['embedding'] },
      supportsVision: false,
      source: 'heuristic',
      confidence: 'medium',
    };
  }

  for (const rule of HEURISTIC_KIND_RULES) {
    if (rule.pattern.test(modelName)) {
      return {
        kind: rule.kind,
        runtime,
        modalities: {
          input: [...rule.modalities.input],
          output: [...rule.modalities.output],
        },
        supportsVision: rule.modalities.input.includes('image'),
        source: 'heuristic',
        confidence: 'low',
      };
    }
  }

  const inferredVision = typeof ac.supportsVision === 'boolean' ? ac.supportsVision : !TEXT_ONLY_CHAT_RE.test(modelName);
  return {
    kind: 'chat',
    runtime,
    modalities: {
      input: inferredVision ? ['text', 'image'] : ['text'],
      output: ['text'],
    },
    supportsVision: inferredVision,
    source: 'heuristic',
    confidence: 'low',
  };
}

export function isChatModel(entry?: Record<string, any> | null): boolean {
  if (!entry || typeof entry !== 'object') return false;
  if (entry.kind) return entry.kind === 'chat';
  return classifyModel({ modelName: String(entry.modelName || entry.id || ''), endpointId: entry.endpoint, existingSettings: entry }).kind === 'chat';
}

export function isModelCompatibleWithFeature(entry: Record<string, any> | null | undefined, feature: FeatureSlot): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const cls = entry.kind && entry.modalities
    ? { kind: entry.kind as ModelKind, modalities: entry.modalities as ModelModalities }
    : classifyModel({ modelName: String(entry.modelName || entry.id || ''), endpointId: entry.endpoint, existingSettings: entry });

  switch (feature) {
    case 'stt':
      return cls.kind === 'stt' || cls.modalities.input.includes('audio');
    case 'tts':
      return cls.kind === 'tts' || cls.modalities.output.includes('audio');
    case 'embedding':
      return cls.kind === 'embedding' || cls.modalities.output.includes('embedding');
    case 'imageGen':
      return cls.kind === 'image-gen' || cls.modalities.output.includes('image');
    case 'video':
      return cls.kind === 'video-gen' || cls.modalities.input.includes('video') || cls.modalities.output.includes('video');
    case 'realtime':
      return cls.kind === 'realtime';
    case 'decision':
      return cls.kind === 'decision' || cls.kind === 'chat' || cls.modalities.output.includes('decision');
    case 'worldModel':
      return cls.kind === 'world-model' || cls.kind === 'video-gen';
    default:
      return false;
  }
}
