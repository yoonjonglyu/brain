// src/infra/config/migrations.ts
// Table-driven schema migration engine for settings.json and models.json (idempotent, single atomic write).

export const SETTINGS_SCHEMA_VERSION = 1;
export const MODELS_REGISTRY_SCHEMA_VERSION = 1;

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
    planner: 'gemini-3.1-pro',
    worker: 'gemini-3.8-flash',
    verifier: 'gemini-3.1-pro',
    fast: 'gemini-flash-lite',
    coding: 'gemini-3.1-pro',
    reasoning: 'gemini-3.1-pro',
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
];
