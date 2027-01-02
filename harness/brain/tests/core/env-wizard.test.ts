// tests/core/env-wizard.test.ts
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import { test } from 'node:test';

test('wizards module registry exposes init & gateway wizards and resolves aliases cleanly', async () => {
  const wizards = await import('../../src/wizards/index.js');

  const all = wizards.listWizards();
  assert.ok(all.some((w) => w.id === 'init'), 'init wizard should be registered');
  assert.ok(all.some((w) => w.id === 'gateway'), 'gateway wizard should be registered');
  assert.ok(all.some((w) => w.id === 'deck'), 'deck wizard should be registered');
  assert.strictEqual(wizards.resolveWizardId('action-deck'), 'deck');
  assert.strictEqual(wizards.resolveWizardId('onboarding'), 'init');
  assert.strictEqual(wizards.resolveWizardId('gw'), 'gateway');
  assert.strictEqual(wizards.getWizard('init')?.cliInvocation, 'brain init');
});

test('runWizard("init") supports bilingual prompts, dynamic provider selection (number + id), approval mode, gateway verify, and port config', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-env-wizard-'));
  const prevHome = process.env.BRAIN_HOME;
  const prevPort = process.env.PORT;
  const prevGem = process.env.GEMINI_API_KEY;
  const prevOai = process.env.OPENAI_API_KEY;
  const prevGroq = process.env.GROQ_API_KEY;
  const prevTg = process.env.TELEGRAM_BOT_TOKEN;
  const prevStt = process.env.BRAIN_STT_CMD;

  process.env.BRAIN_HOME = tmpHome;
  delete process.env.PORT;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.BRAIN_STT_CMD;

  // Dynamic imports so PATHS picks up BRAIN_HOME override cleanly
  const { runWizard } = await import('../../src/wizards/index.js');
  const input = new PassThrough();
  const output = new PassThrough();
  const answers = [
    '2', // Language: English
    '1', // Provider 1: Google Gemini (dynamic index 1 from ENV_DEFINITIONS)
    'fake-gemini-key-for-test',
    'y', // Add another provider (fallback)
    'openai', // Provider 2: OpenAI (by provider id)
    'fake-openai-key-for-test',
    'y', // Add a 3rd newly added built-in provider
    'groq', // Provider 3: Groq (by provider id)
    'fake-groq-key-for-test',
    'n', // Done adding providers
    '1', // Model setup: 3-stage pipeline
    '2', // Approval mode: auto
    'y', // Configure Telegram
    '123456:FAKE_TG_TOKEN',
    '999888777',
    'y', // Test Telegram connection now
    'n', // Skip Slack
    'n', // Skip Discord
    '',  // Keep BRAIN_DATA_DIR
    '',  // Keep BRAIN_WORKSPACE
    '3210', // Custom Web Cockpit port
  ];

  let capturedOutput = '';
  let cursor = 0;

  output.on('data', (chunk) => {
    const text = chunk.toString('utf8');
    capturedOutput += text;
    if (text.includes('Enable this local STT command now?') || text.includes('BRAIN_STT_CMD에 자동 연결할까요?')) {
      setImmediate(() => {
        input.write('n\n');
      });
      return;
    }
    if (cursor < answers.length && text.endsWith(': ')) {
      const next = answers[cursor++];
      setImmediate(() => {
        input.write(`${next}\n`);
      });
    }
  });

  const verifiedCalls: string[] = [];
  const wizardPromise = runWizard('init', {
    input,
    output,
    verifyPlatform: async (platform) => {
      verifiedCalls.push(platform);
      return { ok: true, detail: 'Connected as @test_mock_bot' };
    },
  });

  try {
    const result = await wizardPromise;
    input.end();
    assert.strictEqual(result.locale, 'en');
    assert.deepStrictEqual(result.configuredProviders, ['gemini', 'openai', 'groq']);
    assert.strictEqual(result.approvalMode, 'auto');
    assert.deepStrictEqual(result.verifiedPlatforms, ['telegram']);
    assert.deepStrictEqual(verifiedCalls, ['telegram']);

    const envFile = fs.readFileSync(result.envPath, 'utf8');
    assert.match(envFile, /GEMINI_API_KEY="?fake-gemini-key-for-test"?/);
    assert.match(envFile, /OPENAI_API_KEY="?fake-openai-key-for-test"?/);
    assert.match(envFile, /GROQ_API_KEY="?fake-groq-key-for-test"?/);
    assert.match(envFile, /TELEGRAM_BOT_TOKEN="?123456:FAKE_TG_TOKEN"?/);
    assert.match(envFile, /TELEGRAM_CHAT_ID="?999888777"?/);
    assert.match(envFile, /PORT="?3210"?/);
    assert.match(capturedOutput, /Connected as @test_mock_bot/);
    assert.match(capturedOutput, /Onboarding Setup Complete!/);
  } finally {
    if (prevHome === undefined) delete process.env.BRAIN_HOME;
    else process.env.BRAIN_HOME = prevHome;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
    if (prevGem === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevGem;
    if (prevOai === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = prevOai;
    if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = prevGroq;
    if (prevTg === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevTg;
    if (prevStt === undefined) delete process.env.BRAIN_STT_CMD;
    else process.env.BRAIN_STT_CMD = prevStt;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('/setup 10, /setup wizards, and /env check work cleanly', async () => {
  const { setupHandler, envHandler } = await import('../../src/wizards/index.js');
  const dummyCtx: any = { session: { context: {} }, runner: { handleSlashCommand: async () => ({ output: 'ok', stats: { apiCalls: 0, tokens: 0 } }) } };

  const wizList = await setupHandler.execute(['wizards'], dummyCtx);
  assert.ok(wizList, 'Expected /setup wizards response');
  assert.match(wizList.output, /Registered Interactive Wizards/);
  assert.match(wizList.output, /\[init\]/);
  assert.match(wizList.output, /\[gateway\]/);

  const voiceView = await setupHandler.execute(['10'], dummyCtx);
  assert.ok(voiceView, 'Expected /setup 10 response');
  assert.match(voiceView.output, /Unified Voice & Outbound Reply Settings/);

  const envCheck = await envHandler.execute(['check'], dummyCtx);
  assert.ok(envCheck, 'Expected /env check response');
  assert.match(envCheck.output, /\.env Readiness Summary/);
});
