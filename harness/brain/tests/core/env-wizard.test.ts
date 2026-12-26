// tests/core/env-wizard.test.ts
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import { test } from 'node:test';

test('runInteractiveEnvWizard supports bilingual prompts, multi-provider loop, approval mode, gateway verify, and port config', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-env-wizard-'));
  const prevHome = process.env.BRAIN_HOME;
  const prevPort = process.env.PORT;
  const prevGem = process.env.GEMINI_API_KEY;
  const prevOai = process.env.OPENAI_API_KEY;
  const prevTg = process.env.TELEGRAM_BOT_TOKEN;
  const prevStt = process.env.BRAIN_STT_CMD;

  process.env.BRAIN_HOME = tmpHome;
  delete process.env.PORT;
  delete process.env.GEMINI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.BRAIN_STT_CMD;

  // Dynamic imports so PATHS picks up BRAIN_HOME override cleanly
  const { runInteractiveEnvWizard } = await import('../../src/cli/env-wizard.js');
  const input = new PassThrough();
  const output = new PassThrough();
  let capturedOutput = '';
  output.on('data', (chunk) => {
    capturedOutput += chunk.toString('utf8');
  });

  const answers = [
    '2', // Language: English
    '4', // Provider 1: Google Gemini
    'fake-gemini-key-for-test',
    'y', // Add another provider (fallback)
    '2', // Provider 2: OpenAI
    'fake-openai-key-for-test',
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

  const verifiedCalls: string[] = [];
  const wizardPromise = runInteractiveEnvWizard({
    input,
    output,
    verifyPlatform: async (platform) => {
      verifiedCalls.push(platform);
      return { ok: true, detail: 'Connected as @test_mock_bot' };
    },
  });

  // Wait for wizard to emit each prompt before answering so async discovery (e.g. Ollama probe) never races input.end()
  let cursor = 0;
  const feedNext = async () => {
    while (cursor < answers.length) {
      input.write(`${answers[cursor++]}\n`);
      await new Promise((r) => setTimeout(r, 80));
    }
  };
  const feeder = feedNext();

  try {
    const result = await wizardPromise;
    await feeder;
    input.end();
    assert.strictEqual(result.locale, 'en');
    assert.deepStrictEqual(result.configuredProviders, ['gemini', 'openai']);
    assert.strictEqual(result.approvalMode, 'auto');
    assert.deepStrictEqual(result.verifiedPlatforms, ['telegram']);
    assert.deepStrictEqual(verifiedCalls, ['telegram']);

    const envFile = fs.readFileSync(result.envPath, 'utf8');
    assert.match(envFile, /GEMINI_API_KEY="?fake-gemini-key-for-test"?/);
    assert.match(envFile, /OPENAI_API_KEY="?fake-openai-key-for-test"?/);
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
    if (prevTg === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevTg;
    if (prevStt === undefined) delete process.env.BRAIN_STT_CMD;
    else process.env.BRAIN_STT_CMD = prevStt;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
