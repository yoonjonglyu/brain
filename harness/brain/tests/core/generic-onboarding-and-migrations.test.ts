import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MODELS_REGISTRY_MIGRATIONS,
  MODELS_REGISTRY_SCHEMA_VERSION,
  SETTINGS_MIGRATIONS,
  SETTINGS_SCHEMA_VERSION,
  runSchemaMigrations,
} from '../../src/infra/config/migrations.js';
import { listModifiedBundledSkills } from '../../src/core/skills/skill-diff.js';
import modelManager from '../../src/models/index.js';
import config from '../../src/infra/config/index.js';

async function run(): Promise<void> {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-generic-mig-'));
  const origDataDir = process.env.BRAIN_DATA_DIR;
  const origKeys = {
    OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
  };

  try {
    process.env.BRAIN_DATA_DIR = tmpRoot;

    // 1. Table-driven settings.json migration
    const legacySettings = { legacyMode: true, approval: { mode: 'manual' } };
    const sMig = runSchemaMigrations(legacySettings, SETTINGS_MIGRATIONS, SETTINGS_SCHEMA_VERSION);
    assert.strictEqual(sMig.changed, true);
    assert.strictEqual(sMig.fromVersion, 0);
    assert.strictEqual(sMig.toVersion, SETTINGS_SCHEMA_VERSION);
    assert.strictEqual(sMig.doc.legacyMode, undefined);
    assert.deepStrictEqual(sMig.doc.approval, { mode: 'manual' });
    // Idempotent second run
    const sMig2 = runSchemaMigrations(sMig.doc, SETTINGS_MIGRATIONS, SETTINGS_SCHEMA_VERSION);
    assert.strictEqual(sMig2.changed, false);

    // 2. Table-driven models.json migration preserves user models and adds anthropic + providerDefaults
    const legacyModels = {
      default: 'my-custom-model',
      endpoints: { google: { type: 'google' } },
      models: { 'my-custom-model': { endpoint: 'google', modelName: 'custom-1' } },
    };
    const mMig = runSchemaMigrations(legacyModels, MODELS_REGISTRY_MIGRATIONS, MODELS_REGISTRY_SCHEMA_VERSION);
    assert.strictEqual(mMig.changed, true);
    assert.strictEqual(mMig.toVersion, MODELS_REGISTRY_SCHEMA_VERSION);
    assert.strictEqual(mMig.doc.default, 'my-custom-model', 'Must preserve user default');
    assert.ok(mMig.doc.models['my-custom-model'], 'Must preserve user custom models');
    assert.ok(mMig.doc.endpoints.anthropic, 'Must add native anthropic endpoint');
    assert.ok(mMig.doc.models['anthropic/claude-sonnet-5.5'], 'Must add anthropic model entry');
    assert.ok(mMig.doc.providerDefaults.openai, 'Must add providerDefaults.openai');
    assert.ok(mMig.doc.providerDefaults.ollama, 'Must add providerDefaults.ollama');
    const mMig2 = runSchemaMigrations(mMig.doc, MODELS_REGISTRY_MIGRATIONS, MODELS_REGISTRY_SCHEMA_VERSION);
    assert.strictEqual(mMig2.changed, false);

    // 3. Provider-agnostic auto resolution (no Google API key lock-in)
    const clearAllKeys = () => {
      for (const k of Object.keys(origKeys)) delete process.env[k];
      config.set('keys.openrouter', '');
      config.set('keys.openai', '');
      config.set('keys.anthropic', '');
      config.set('keys.gemini', '');
      config.set('nvidiaModel.apiKey', '');
    };

    clearAllKeys();
    assert.strictEqual(modelManager.resolveConfiguredProvider(), 'ollama');

    process.env.OPENAI_API_KEY = 'sk-test-openai';
    assert.strictEqual(modelManager.resolveConfiguredProvider(), 'openai');

    clearAllKeys();
    process.env.ANTHROPIC_API_KEY = 'sk-ant-test';
    assert.strictEqual(modelManager.resolveConfiguredProvider(), 'anthropic');

    clearAllKeys();
    process.env.NVIDIA_API_KEY = 'nvapi-test';
    assert.strictEqual(modelManager.resolveConfiguredProvider(), 'nvidia');

    clearAllKeys();
    process.env.GEMINI_API_KEY = 'AIza-test';
    assert.strictEqual(modelManager.resolveConfiguredProvider(), 'google');

    clearAllKeys();
    process.env.OPENROUTER_API_KEY = 'sk-or-test';
    assert.strictEqual(modelManager.resolveConfiguredProvider(), 'openrouter');

    // applyProviderDefaults('openai') cleanly switches default/stages/specialized without Google lock-in
    const applied = modelManager.applyProviderDefaults('openai');
    assert.strictEqual(applied.endpoint, 'openai');
    assert.strictEqual(applied.defaultModel, 'gpt-6.1-sol');
    assert.strictEqual(applied.stages.planner, 'gpt-6-astra');
    assert.strictEqual(applied.stages.worker, 'gpt-6.1-sol');

    // A custom endpoint with no vendor preset must not inherit Google/Ollama IDs.
    modelManager.upsertEndpoint('fixture-custom', { type: 'openai', baseURL: 'http://127.0.0.1:1/v1', apiKeyConfig: null });
    modelManager.addModel('fixture-custom-model', { endpoint: 'fixture-custom', modelName: 'fixture', contextWindow: 8192 });
    const custom = modelManager.applyProviderDefaults('fixture-custom');
    assert.equal(custom.defaultModel, 'fixture-custom-model');
    assert.ok(Object.values(custom.stages).every(id => id === 'fixture-custom-model'));
    assert.ok(Object.values(custom.specialized).every(id => id === 'fixture-custom-model'));
    modelManager.applyProviderDefaults('openai');
    modelManager.removeEndpoint('fixture-custom', { force: true });

    // 4. Bundled skill diff detection (CRLF-safe normalized SHA-256)
    const bundledSkills = path.join(tmpRoot, 'bundled-skills');
    const userSkills = path.join(tmpRoot, 'user-skills');
    for (const dir of [
      path.join(bundledSkills, 'alpha'),
      path.join(bundledSkills, 'beta'),
      path.join(userSkills, 'alpha'),
      path.join(userSkills, 'beta'),
      path.join(userSkills, 'custom'),
    ]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(path.join(bundledSkills, 'alpha', 'SKILL.md'), 'line1\nline2\n', 'utf8');
    fs.writeFileSync(path.join(userSkills, 'alpha', 'SKILL.md'), 'line1\r\nline2\r\n', 'utf8'); // CRLF identical
    fs.writeFileSync(path.join(bundledSkills, 'beta', 'SKILL.md'), 'orig\n', 'utf8');
    fs.writeFileSync(path.join(userSkills, 'beta', 'SKILL.md'), 'modified\n', 'utf8');
    fs.writeFileSync(path.join(userSkills, 'custom', 'SKILL.md'), 'mine\n', 'utf8');

    const diffs = listModifiedBundledSkills({ userSkillsDir: userSkills, bundledSkillsDir: bundledSkills });
    assert.deepStrictEqual(
      diffs.map((d) => [d.name, d.status]),
      [
        ['alpha', 'identical'],
        ['beta', 'modified'],
        ['custom', 'user-only'],
      ]
    );

    console.log('✅ generic-onboarding-and-migrations.test.ts passed (migrations, provider-auto, anthropic, skill-diff)');
  } finally {
    if (origDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = origDataDir;
    for (const [k, v] of Object.entries(origKeys)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
