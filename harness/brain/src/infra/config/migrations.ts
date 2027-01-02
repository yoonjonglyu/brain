// src/infra/config/migrations.ts
// Table-driven schema migration engine for settings.json and models.json (idempotent, single atomic write).

export const SETTINGS_SCHEMA_VERSION = 1;
export const MODELS_REGISTRY_SCHEMA_VERSION = 2;

export interface MigrationStep {
  toVersion: number;
  description: string;
  apply: (doc: Record<string, any>) => { changed: boolean; notices?: string[] };
}

export interface MigrationRunResult {
  doc: Record<string, any>;
  fromVersion: number;
  toVersion: number;
  changed: boolean;
  appliedSteps: number[];
  notices: string[];
}

export function runSchemaMigrations(
  input: Record<string, any> | null | undefined,
  steps: MigrationStep[],
  targetVersion: number
): MigrationRunResult {
  const doc: Record<string, any> =
    input && typeof input === 'object' && !Array.isArray(input)
      ? JSON.parse(JSON.stringify(input))
      : {};

  const rawVer = Number(doc.schemaVersion);
  const fromVersion = Number.isInteger(rawVer) && rawVer >= 0 ? rawVer : 0;
  let currentVersion = fromVersion;
  let changed = false;
  const appliedSteps: number[] = [];
  const notices: string[] = [];

  const sorted = [...steps].sort((a, b) => a.toVersion - b.toVersion);
  for (const step of sorted) {
    if (step.toVersion <= currentVersion || step.toVersion > targetVersion) continue;
    const res = step.apply(doc);
    if (res.changed) changed = true;
    if (res.notices?.length) notices.push(...res.notices);
    currentVersion = step.toVersion;
    doc.schemaVersion = step.toVersion;
    appliedSteps.push(step.toVersion);
    changed = true;
  }

  if (doc.schemaVersion !== Math.max(fromVersion, targetVersion) && fromVersion < targetVersion) {
    doc.schemaVersion = targetVersion;
    changed = true;
  }

  return {
    doc,
    fromVersion,
    toVersion: Number(doc.schemaVersion) || fromVersion,
    changed,
    appliedSteps,
    notices,
  };
}

export const DEFAULT_PROVIDER_DEFAULTS: Record<string, Record<string, string>> = {
  openrouter: {
    default: 'openrouter/claude-sonnet-5.5',
    planner: 'openrouter/claude-opus-5.5',
    worker: 'openrouter/claude-sonnet-5.5',
    verifier: 'openrouter/claude-sonnet-5.5',
    fast: 'openrouter/claude-haiku-5.5',
    coding: 'openrouter/claude-sonnet-5.5',
    reasoning: 'openrouter/deepseek-v4-pro',
    image: 'openrouter/claude-sonnet-5.5',
    blender: 'openrouter/claude-sonnet-5.5',
  },
  openai: {
    default: 'gpt-6.1-sol',
    planner: 'gpt-6-astra',
    worker: 'gpt-6.1-sol',
    verifier: 'gpt-6-astra',
    fast: 'gpt-6-luna',
    coding: 'gpt-6-astra',
    reasoning: 'gpt-6-astra',
    image: 'gpt-6.1-sol',
    blender: 'gpt-6.1-sol',
  },
  anthropic: {
    default: 'anthropic/claude-sonnet-5.5',
    planner: 'anthropic/claude-sonnet-5.5',
    worker: 'anthropic/claude-sonnet-5.5',
    verifier: 'anthropic/claude-sonnet-5.5',
    fast: 'anthropic/claude-sonnet-5.5',
    coding: 'anthropic/claude-sonnet-5.5',
    reasoning: 'anthropic/claude-sonnet-5.5',
    image: 'anthropic/claude-sonnet-5.5',
    blender: 'anthropic/claude-sonnet-5.5',
  },
  google: {
    default: 'gemini-3.8-flash',
    planner: 'gemini-pro-latest',
    worker: 'gemini-3.8-flash',
    verifier: 'gemini-pro-latest',
    fast: 'gemini-flash-lite',
    coding: 'gemini-pro-latest',
    reasoning: 'gemini-pro-latest',
    image: 'gemini-3.8-flash',
    blender: 'gemini-3.8-flash',
  },
  nvidia: {
    default: 'nvidia/deepseek-v4.1',
    planner: 'nvidia/deepseek-v4.1',
    worker: 'nvidia/deepseek-v4.1',
    verifier: 'nvidia/llama-3.3-70b',
    fast: 'nvidia/deepseek-v4.1',
    coding: 'nvidia/deepseek-v4.1',
    reasoning: 'nvidia/deepseek-v4.1',
    image: 'nvidia/llama-3.3-70b',
    blender: 'nvidia/deepseek-v4.1',
  },
  ollama: {
    default: 'ollama/gemma4',
    planner: 'ollama/gemma4',
    worker: 'ollama/gemma4',
    verifier: 'ollama/gemma4',
    fast: 'ollama/gemma4',
    coding: 'ollama/qwen3-coder',
    reasoning: 'ollama/deepseek-v4',
    image: 'ollama/gemma4',
    blender: 'ollama/qwen3-coder',
  },
  groq: {
    default: 'groq/llama-3.3-70b',
    planner: 'groq/llama-3.3-70b',
    worker: 'groq/llama-3.3-70b',
    verifier: 'groq/llama-3.3-70b',
    fast: 'groq/llama-3.1-8b',
    coding: 'groq/llama-3.3-70b',
    reasoning: 'groq/llama-3.3-70b',
    image: 'groq/llama-3.3-70b',
    blender: 'groq/llama-3.3-70b',
  },
  deepseek: {
    default: 'deepseek/deepseek-chat',
    planner: 'deepseek/deepseek-reasoner',
    worker: 'deepseek/deepseek-chat',
    verifier: 'deepseek/deepseek-reasoner',
    fast: 'deepseek/deepseek-chat',
    coding: 'deepseek/deepseek-chat',
    reasoning: 'deepseek/deepseek-reasoner',
    image: 'deepseek/deepseek-chat',
    blender: 'deepseek/deepseek-chat',
  },
  xai: {
    default: 'xai/grok-4',
    planner: 'xai/grok-4',
    worker: 'xai/grok-4',
    verifier: 'xai/grok-4',
    fast: 'xai/grok-3-mini',
    coding: 'xai/grok-4',
    reasoning: 'xai/grok-4',
    image: 'xai/grok-4',
    blender: 'xai/grok-4',
  },
  mistral: {
    default: 'mistral/mistral-large-latest',
    planner: 'mistral/mistral-large-latest',
    worker: 'mistral/mistral-large-latest',
    verifier: 'mistral/mistral-large-latest',
    fast: 'mistral/mistral-small-latest',
    coding: 'mistral/codestral-latest',
    reasoning: 'mistral/mistral-large-latest',
    image: 'mistral/mistral-large-latest',
    blender: 'mistral/codestral-latest',
  },
  together: {
    default: 'together/llama-3.3-70b',
    planner: 'together/deepseek-r1',
    worker: 'together/llama-3.3-70b',
    verifier: 'together/deepseek-r1',
    fast: 'together/llama-3.3-70b',
    coding: 'together/llama-3.3-70b',
    reasoning: 'together/deepseek-r1',
    image: 'together/llama-3.3-70b',
    blender: 'together/llama-3.3-70b',
  },
  fireworks: {
    default: 'fireworks/deepseek-v3',
    planner: 'fireworks/deepseek-v3',
    worker: 'fireworks/deepseek-v3',
    verifier: 'fireworks/deepseek-v3',
    fast: 'fireworks/llama-3.3-70b',
    coding: 'fireworks/deepseek-v3',
    reasoning: 'fireworks/deepseek-v3',
    image: 'fireworks/deepseek-v3',
    blender: 'fireworks/deepseek-v3',
  },
  cerebras: {
    default: 'cerebras/llama-3.3-70b',
    planner: 'cerebras/llama-3.3-70b',
    worker: 'cerebras/llama-3.3-70b',
    verifier: 'cerebras/llama-3.3-70b',
    fast: 'cerebras/llama-3.1-8b',
    coding: 'cerebras/llama-3.3-70b',
    reasoning: 'cerebras/llama-3.3-70b',
    image: 'cerebras/llama-3.3-70b',
    blender: 'cerebras/llama-3.3-70b',
  },
  perplexity: {
    default: 'perplexity/sonar-pro',
    planner: 'perplexity/sonar-reasoning-pro',
    worker: 'perplexity/sonar-pro',
    verifier: 'perplexity/sonar-pro',
    fast: 'perplexity/sonar',
    coding: 'perplexity/sonar-pro',
    reasoning: 'perplexity/sonar-reasoning-pro',
    image: 'perplexity/sonar-pro',
    blender: 'perplexity/sonar-pro',
  },
};

export const SETTINGS_MIGRATIONS: MigrationStep[] = [
  {
    toVersion: 1,
    description: 'Add schemaVersion stamp and normalize legacy top-level keys',
    apply(doc) {
      let changed = false;
      const notices: string[] = [];
      // Remove deprecated empty keys if present
      for (const deprecated of ['legacyMode', 'deprecatedAutoApprove']) {
        if (Object.prototype.hasOwnProperty.call(doc, deprecated)) {
          delete doc[deprecated];
          notices.push(`Removed deprecated setting '${deprecated}'`);
          changed = true;
        }
      }
      return { changed, notices };
    },
  },
];

export const MODELS_REGISTRY_MIGRATIONS: MigrationStep[] = [
  {
    toVersion: 1,
    description: 'Add schemaVersion, native Anthropic endpoint/model, and provider-agnostic providerDefaults map',
    apply(doc) {
      let changed = false;
      const notices: string[] = [];

      if (!doc.endpoints || typeof doc.endpoints !== 'object') {
        doc.endpoints = {};
        changed = true;
      }
      if (!doc.endpoints.anthropic) {
        doc.endpoints.anthropic = {
          type: 'anthropic',
          description: 'Anthropic Official Messages API',
          baseURL: 'https://api.anthropic.com',
          apiKeyConfig: 'keys.anthropic',
        };
        notices.push("Added native 'anthropic' endpoint");
        changed = true;
      }

      if (!doc.models || typeof doc.models !== 'object') {
        doc.models = {};
        changed = true;
      }
      if (!doc.models['anthropic/claude-sonnet-5.5']) {
        doc.models['anthropic/claude-sonnet-5.5'] = {
          endpoint: 'anthropic',
          modelName: 'claude-sonnet-4-5',
          tier: 1,
          temperature: 0.3,
          contextWindow: 200000,
          fallback: 'openrouter/claude-sonnet-5.5',
          pricing: { inputPer1M: 3, outputPer1M: 15 },
        };
        notices.push("Added 'anthropic/claude-sonnet-5.5' model entry");
        changed = true;
      }

      if (!doc.providerDefaults || typeof doc.providerDefaults !== 'object') {
        doc.providerDefaults = JSON.parse(JSON.stringify(DEFAULT_PROVIDER_DEFAULTS));
        notices.push('Added provider-agnostic providerDefaults map');
        changed = true;
      } else {
        for (const [ep, defaults] of Object.entries(DEFAULT_PROVIDER_DEFAULTS)) {
          if (!doc.providerDefaults[ep]) {
            doc.providerDefaults[ep] = { ...defaults };
            changed = true;
          }
        }
      }

      return { changed, notices };
    },
  },
  {
    toVersion: 2,
    description: 'Add multi-modal model taxonomy (kind, runtime, modalities, classification) and explicit features binding map',
    apply(doc) {
      let changed = false;
      const notices: string[] = [];

      if (!doc.features || typeof doc.features !== 'object') {
        doc.features = {
          stt: 'auto',
          tts: 'auto',
          embedding: 'auto',
          imageGen: 'auto',
          video: 'auto',
          realtime: 'auto',
          decision: 'auto',
          worldModel: 'auto',
        };
        notices.push('Added explicit features binding map (stt, tts, embedding, imageGen, video, realtime, decision, worldModel)');
        changed = true;
      }

      if (doc.specialized && typeof doc.specialized === 'object' && !doc.specialized.vision && doc.specialized.image) {
        doc.specialized.vision = doc.specialized.image;
        changed = true;
      }

      if (doc.models && typeof doc.models === 'object') {
        let classifiedCount = 0;
        const inferRuntime = (ep?: string, spec?: Record<string, any>): string => {
          const explicit = spec?.runtime;
          if (typeof explicit === 'string' && explicit) return explicit;
          const lower = String(ep || spec?.endpoint || '').toLowerCase();
          if (lower === 'ollama' || spec?.isLocal === true) return 'local-http';
          if (lower === 'browser') return 'browser';
          if (lower === 'os') return 'os';
          if (lower === 'local-cli') return 'local-cli';
          return 'cloud';
        };
        const classifyForMigration = (modelName: string, ep?: string, spec?: Record<string, any>) => {
          const n = modelName.toLowerCase();
          const runtime = inferRuntime(ep, spec);
          if (/(?:text-embedding|gemini-embedding|embedding-001|nomic-embed|mxbai-embed|snowflake-arctic-embed|all-minilm|bge-(?:large|base|small|m3)|nv-embed)/i.test(n)) {
            return { kind: 'embedding', runtime, modalities: { input: ['text'], output: ['embedding'] }, source: 'heuristic', confidence: 'medium' };
          }
          if (/(?:whisper|transcribe|asr\b|\bstt\b)/i.test(n)) {
            return { kind: 'stt', runtime, modalities: { input: ['audio'], output: ['text'] }, source: 'heuristic', confidence: 'medium' };
          }
          if (/(?:-tts\b|\btts-1|text-to-speech|edge-tts|kokoro|piper)/i.test(n)) {
            return { kind: 'tts', runtime, modalities: { input: ['text'], output: ['audio'] }, source: 'heuristic', confidence: 'medium' };
          }
          if (/(?:dall-e|gpt-image|imagen-|nano-banana|flux|sdxl|stable-diffusion)/i.test(n)) {
            return { kind: 'image-gen', runtime, modalities: { input: ['text', 'image'], output: ['image'] }, source: 'heuristic', confidence: 'medium' };
          }
          if (/(?:veo-|sora|kling)/i.test(n)) {
            return { kind: 'video-gen', runtime, modalities: { input: ['text', 'image'], output: ['video'] }, source: 'heuristic', confidence: 'medium' };
          }
          if (/(?:realtime|native-audio|-live\b)/i.test(n)) {
            return { kind: 'realtime', runtime, modalities: { input: ['text', 'audio'], output: ['text', 'audio'] }, source: 'heuristic', confidence: 'medium' };
          }
          if (/(?:rerank|nemoretriever)/i.test(n)) {
            return { kind: 'rerank', runtime, modalities: { input: ['text'], output: ['text'] }, source: 'heuristic', confidence: 'medium' };
          }
          if (/(?:moderation|nemoguard|llamaguard|llama-guard|shieldgemma)/i.test(n)) {
            return { kind: 'moderation', runtime, modalities: { input: ['text'], output: ['text'] }, source: 'heuristic', confidence: 'medium' };
          }
          if (/(?:^(?:jev|heuristic-decision)|decision|division)/i.test(n)) {
            return { kind: 'decision', runtime, modalities: { input: ['text'], output: ['decision', 'text'] }, source: 'heuristic', confidence: 'medium' };
          }
          if (/(?:genie-|cosmos-|v-?jepa|i-?jepa|dry-run-harness|symbolic-yongyeon)/i.test(n)) {
            return { kind: 'world-model', runtime, modalities: { input: ['text', 'image', 'video'], output: ['video', 'text'] }, source: 'heuristic', confidence: 'medium' };
          }
          return { kind: 'chat', runtime, modalities: { input: ['text'], output: ['text'] }, source: 'heuristic', confidence: 'low' };
        };
        for (const [id, spec] of Object.entries(doc.models as Record<string, any>)) {
          if (!spec || typeof spec !== 'object') continue;
          const cls = classifyForMigration(String(spec.modelName || id), spec.endpoint, spec);
          if (!spec.kind) {
            spec.kind = cls.kind;
            changed = true;
            classifiedCount++;
          }
          if (!spec.runtime) {
            spec.runtime = cls.runtime;
            changed = true;
          }
          if (!spec.modalities) {
            spec.modalities = cls.modalities;
            changed = true;
          }
          if (!spec.classification) {
            spec.classification = { source: cls.source, confidence: cls.confidence };
            changed = true;
          }
        }
        if (classifiedCount > 0) {
          notices.push(`Classified ${classifiedCount} existing models with kind/runtime/modalities`);
        }
      }

      return { changed, notices };
    },
  },
];
