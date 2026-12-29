// tests/server/gateways.test.ts
// Brain Web & CLI Gateway Integration Verification Test Suite

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import http from 'http';
import net from 'net';
import handlers from '../../src/cli/cli-handlers.js';
import runner from '../../src/core/engine/runner.js';
import stateManager from '../../src/infra/state/index.js';
import config from '../../src/infra/config/index.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { runInteractiveGatewayWizard, verifyGatewayConnection } from '../../src/wizards/gateway-wizard.js';
import { PassThrough } from 'stream';


function fetchJson(url: string, options: any = {}): Promise<{ status?: number; data?: any; body?: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const headers = { ...(options.headers || {}) };
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.pathname + parsed.search,
        method: options.method || 'GET',
        headers,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, data: JSON.parse(body) });
          } catch (e) {
            resolve({ status: res.statusCode, body });
          }
        });
      }
    );
    req.on('error', reject);
    if (options.body) {
      req.write(typeof options.body === 'string' ? options.body : JSON.stringify(options.body));
    }
    req.end();
  });
}

async function run() {
  console.log('🧪 [Test Suite] Starting Web & CLI Gateway Verification...');

  // 1. CLI Gateway Tests
  console.log('\n🖥️ 1. Testing Command Line Gateway (/skills, /tasks, /memory domains, /status)...');
  const session = await runner.initialize();
  const mockContext: any = {
    session,
    currentSessionId: 'test-cli-session',
    stateManager,
    ui: {
      printMessage: () => {},
    },
  };

  const skillsRes = await handlers.handleCommand('/skills', mockContext);
  assert(skillsRes.message.includes('Skill'), 'CLI /skills must output skills catalog');
  console.log('    ✅ CLI /skills command verified');

  const tasksRes = await handlers.handleCommand('/tasks', mockContext);
  assert(tasksRes.message.includes('24/7 Assistant Task Queue'), 'CLI /tasks must output assistant status');
  console.log('    ✅ CLI /tasks command verified');

  const addRes = await handlers.handleCommand('/task CLI temporary task | cancel delete test', mockContext);
  assert(addRes.message.includes('[Assistant Task Queued]'), 'CLI /task enqueue verified');
  const matchId = addRes.message.match(/ID:\s*(task-[^\s\n]+)/);
  if (matchId) {
    const cliTaskId = matchId[1];
    const cancelRes = await handlers.handleCommand(`/task cancel ${cliTaskId}`, mockContext);
    assert(cancelRes.message.includes('[Task Cancelled]'), 'CLI /task cancel must succeed');
    console.log('    ✅ CLI /task cancel verified');
    const delRes = await handlers.handleCommand(`/task delete ${cliTaskId}`, mockContext);
    assert(delRes.message.includes('[Task Deleted]'), 'CLI /task delete must succeed');
    console.log('    ✅ CLI /task delete verified');
  }

  const domainsRes = await handlers.handleCommand('/memory domains', mockContext);
  assert(domainsRes.message.includes('Domain Knowledge Library'), 'CLI /memory domains must output Domain Knowledge Library');
  console.log('    ✅ CLI /memory domains command verified');

  const statusRes = await handlers.handleCommand('/status', mockContext);
  assert(statusRes.message.includes('Session & Agent Runtime Status'), 'CLI /status must output session status');
  console.log('    ✅ CLI /status command verified');


  console.log('\n[Test] 4. Hermes-Style Gateway Setup Wizard & /setup 8');
  const tempWizardEnv = path.join(os.tmpdir(), `brain-wizard-env-${Date.now()}.env`);
  const origEnsure = config.ensureEnvTemplate.bind(config);
  const origGetStatus = config.getEnvStatus.bind(config);
  const origSetBatch = config.setEnvVariablesBatch.bind(config);
  const origUnset = config.unsetEnvVariable.bind(config);
  const origGet = config.get.bind(config);
  const origFetchForWizard = globalThis.fetch;

  const memEnv = new Map<string, string>();
  const savedEnvVars: Record<string, string | undefined> = {
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID,
    TELEGRAM_ALLOWED_CHATS: process.env.TELEGRAM_ALLOWED_CHATS,
    SLACK_BOT_TOKEN: process.env.SLACK_BOT_TOKEN,
    SLACK_APP_TOKEN: process.env.SLACK_APP_TOKEN,
    SLACK_CHANNEL_ID: process.env.SLACK_CHANNEL_ID,
    SLACK_ALLOWED_CHANNELS: process.env.SLACK_ALLOWED_CHANNELS,
    DISCORD_BOT_TOKEN: process.env.DISCORD_BOT_TOKEN,
    DISCORD_CHANNEL_ID: process.env.DISCORD_CHANNEL_ID,
    DISCORD_ALLOWED_CHANNELS: process.env.DISCORD_ALLOWED_CHANNELS,
  };

  try {
    fs.writeFileSync(tempWizardEnv, '', 'utf8');
    (config as any).ensureEnvTemplate = () => tempWizardEnv;
    (config as any).getEnvStatus = () => ({
      envPath: tempWizardEnv,
      variables: Array.from(memEnv.entries()).map(([key, value]) => ({ key, value, isSet: Boolean(value) })),
    });
    (config as any).setEnvVariablesBatch = (updates: Record<string, string>) => {
      for (const [k, v] of Object.entries(updates)) {
        memEnv.set(k, v);
        process.env[k] = v;
      }
    };
    (config as any).unsetEnvVariable = (key: string) => {
      memEnv.delete(key);
      delete process.env[key];
    };
    (config as any).get = (keyPath: string) => {
      if (keyPath === 'gateway') {
        return {
          telegram: { botToken: memEnv.get('TELEGRAM_BOT_TOKEN') || '', chatId: memEnv.get('TELEGRAM_CHAT_ID') || '' },
          slack: {
            botToken: memEnv.get('SLACK_BOT_TOKEN') || '',
            appToken: memEnv.get('SLACK_APP_TOKEN') || '',
            defaultChannelId: memEnv.get('SLACK_CHANNEL_ID') || '',
          },
          discord: {
            botToken: memEnv.get('DISCORD_BOT_TOKEN') || '',
            defaultChannelId: memEnv.get('DISCORD_CHANNEL_ID') || '',
          },
        };
      }
      return origGet(keyPath);
    };

    // Scripted Hermes menu run:
    // 2 (Slack) -> xoxb-wiz-bot -> xapp-wiz-app -> C_WIZ -> C_WIZ -> y (verify)
    // -> 1 (Telegram) -> tg-wiz-tok -> 998877 -> '' -> n (skip verify)
    // -> 4 (Verify all)
    // -> 5 (Reset) -> telegram
    // -> 0 (Exit)
    const wizardInput = new PassThrough();
    const wizardOutput = new PassThrough();
    const verifiedOrder: string[] = [];

    const wizardPromise = runInteractiveGatewayWizard({
      input: wizardInput,
      output: wizardOutput,
      verifyPlatform: async (p) => {
        verifiedOrder.push(p);
        return { ok: true, detail: `mocked-${p}-ok` };
      },
    });

    const scriptedLines = [
      '2',
      'xoxb-wiz-bot',
      'xapp-wiz-app',
      'C_WIZ',
      'C_WIZ',
      'y',
      '1',
      'tg-wiz-tok',
      '998877',
      '',
      'n',
      '4',
      '5',
      'telegram',
      '0',
    ];
    for (const line of scriptedLines) {
      wizardInput.write(`${line}\n`);
      await new Promise((r) => setTimeout(r, 15));
    }

    const wizardRes = await wizardPromise;
    assert.strictEqual(wizardRes.envPath, tempWizardEnv);
    assert(wizardRes.updatedPlatforms.includes('slack'));
    assert(wizardRes.updatedPlatforms.includes('telegram'));
    assert.strictEqual(memEnv.get('SLACK_BOT_TOKEN'), 'xoxb-wiz-bot');
    assert.strictEqual(memEnv.get('SLACK_APP_TOKEN'), 'xapp-wiz-app');
    assert.strictEqual(memEnv.get('SLACK_CHANNEL_ID'), 'C_WIZ');
    assert.strictEqual(memEnv.get('TELEGRAM_BOT_TOKEN'), undefined, 'Reset option should clear Telegram vars');
    assert(verifiedOrder.includes('slack') && verifiedOrder.includes('discord'));

    // verifyGatewayConnection REST check (Discord & Slack)
    memEnv.set('DISCORD_BOT_TOKEN', 'dc-wiz-tok');
    globalThis.fetch = (async (url: string) => {
      if (url.includes('slack.com/api/auth.test')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, team: 'WizTeam', user: 'brain_slack' }) } as any;
      }
      if (url.includes('discord.com/api/v10/users/@me')) {
        return { ok: true, status: 200, json: async () => ({ id: '999', username: 'brain_dc' }) } as any;
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) } as any;
    }) as any;

    const slackCheck = await verifyGatewayConnection('slack');
    const discordCheck = await verifyGatewayConnection('discord');
    assert(slackCheck.ok && slackCheck.detail.includes('WizTeam'));
    assert(discordCheck.ok && discordCheck.detail.includes('brain_dc'));

    // /setup 8 status & verify command output
    const setupRes = await runner.handleSlashCommand(session, '/setup 8 verify');
    assert(setupRes && setupRes.output.includes('Slack') && setupRes.output.includes('brain gateway setup'));
    assert(setupRes && setupRes.output.includes('WizTeam') && setupRes.output.includes('brain_dc'));

    console.log('    ✅ Hermes-style Gateway Setup Wizard, live verification, reset, and /setup 8 verified');
  } finally {
    (config as any).ensureEnvTemplate = origEnsure;
    (config as any).getEnvStatus = origGetStatus;
    (config as any).setEnvVariablesBatch = origSetBatch;
    (config as any).unsetEnvVariable = origUnset;
    (config as any).get = origGet;
    globalThis.fetch = origFetchForWizard;
    for (const [k, v] of Object.entries(savedEnvVars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try { fs.rmSync(tempWizardEnv, { force: true }); } catch (_) {}
  }

  console.log('\n🎉 [Success] All pure CLI & Gateway Wizard tests passed cleanly!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
