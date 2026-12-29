// tests/server/gateways.test.ts
// Brain Web & CLI Gateway Integration Verification Test Suite

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import http from 'http';
import net from 'net';
import { BrainServer } from '../../src/server/server.js';
import handlers from '../../src/cli/cli-handlers.js';
import runner from '../../src/core/engine/runner.js';
import stateManager from '../../src/infra/state/index.js';
import config from '../../src/infra/config/index.js';
import fs from 'fs';
import os from 'os';
import path from 'path';
import HarnessGateway from '../../src/gateway/index.js';
import TelegramBotProvider, { formatMarkdownToTelegramHtml } from '../../src/gateway/providers/telegram.js';
import { extractPlatformAndTarget, resolveGatewaySessionId } from '../../src/gateway/providers/types.js';
import { loadGatewaySession } from '../../src/gateway.js';
import { runInteractiveGatewayWizard, verifyGatewayConnection } from '../../src/wizards/gateway-wizard.js';
import { PassThrough } from 'stream';

let serverInstance: any = null;

function fetchJson(url: string, options: any = {}): Promise<{ status?: number; data?: any; body?: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const headers = { ...(options.headers || {}) };
    if (serverInstance && serverInstance.serverToken && !headers['x-brain-token'] && !headers['authorization']) {
      headers['x-brain-token'] = serverInstance.serverToken;
    }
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
  console.log('\n🖥️ 1. Testing Command Line Gateway (/skills, /tasks, /harness2, /status)...');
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

  const harness2Res = await handlers.handleCommand('/harness2', mockContext);
  assert(harness2Res.message.includes('Harness²'), 'CLI /harness2 must output Harness² status');
  console.log('    ✅ CLI /harness2 command verified');

  const statusRes = await handlers.handleCommand('/status', mockContext);
  assert(statusRes.message.includes('Session & Agent Runtime Status'), 'CLI /status must output session status');
  console.log('    ✅ CLI /status command verified');

  const gateListRes = await handlers.handleCommand('/gate list', mockContext);
  assert(typeof gateListRes.message === 'string', 'CLI /gate list must return string message');
  const gateStatusMissingRes = await handlers.handleCommand('/gate status nonexistent-gate-999', mockContext);
  assert(gateStatusMissingRes.message.includes('not found'), 'CLI /gate status must gracefully handle missing gate');
  console.log('    ✅ CLI /gate list & /gate status verified');

  // 2. Web Gateway (BrainServer) Tests
  console.log('\n🌐 2. Testing Web Gateway Server & API Endpoints...');
  const TEST_PORT = 49210;
  const server = new BrainServer(TEST_PORT);
  serverInstance = server;
  await server.start();

  try {
    // Health check
    const health = await fetchJson(`http://localhost:${TEST_PORT}/v1/health`);
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.data.status, 'healthy');
    console.log('    ✅ GET /v1/health verified');

    // Skills API
    const skillsApi = await fetchJson(`http://localhost:${TEST_PORT}/v1/skills`);
    assert.strictEqual(skillsApi.status, 200);
    assert(Array.isArray(skillsApi.data.skills), 'Skills must be an array');
    const skillNames = skillsApi.data.skills.map((s: any) => s.name);
    assert(skillNames.includes('editor'), 'Must include editor skill');
    assert(skillNames.includes('git'), 'Must include git skill');
    assert(skillNames.includes('web'), 'Must include web skill');
    assert(skillNames.includes('system'), 'Must include system skill');
    console.log(`    ✅ GET /v1/skills verified (${skillNames.length} skills: [${skillNames.join(', ')}])`);

    // Harness2 APIs
    const h2Status = await fetchJson(`http://localhost:${TEST_PORT}/v1/harness2/status`);
    assert.strictEqual(h2Status.status, 200);
    assert(Array.isArray(h2Status.data.components), 'Components must be array');
    console.log('    ✅ GET /v1/harness2/status verified');

    const h2Domains = await fetchJson(`http://localhost:${TEST_PORT}/v1/harness2/domains`);
    assert.strictEqual(h2Domains.status, 200);
    assert(Array.isArray(h2Domains.data.domains), 'Domains must be array');
    console.log(`    ✅ GET /v1/harness2/domains verified (${h2Domains.data.domains.length} domains)`);

    // Gateway Status & Gates API
    const gwStatus = await fetchJson(`http://localhost:${TEST_PORT}/v1/gateway/status`);
    assert.strictEqual(gwStatus.status, 200);
    assert(gwStatus.data.skillsCount >= 7, 'Skills count must be at least 7');
    assert(gwStatus.data.gates && typeof gwStatus.data.gates.total === 'number', 'Gateway status must include gates count');
    const gwGates = await fetchJson(`http://localhost:${TEST_PORT}/v1/gateway/gates`);
    assert.strictEqual(gwGates.status, 200);
    assert(Array.isArray(gwGates.data.gates), 'GET /v1/gateway/gates must return gates array');
    console.log('    ✅ GET /v1/gateway/status & /v1/gateway/gates verified');

    // Tasks Management APIs (Cancel, Delete, Clear)
    const taskEnqueue = await fetchJson(`http://localhost:${TEST_PORT}/v1/assistant/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { title: 'Temporary cancel test task', prompt: 'Cancel test' },
    });
    assert.strictEqual(taskEnqueue.status, 201);
    const testTaskId = taskEnqueue.data.task.id;

    // Cancel task
    const cancelRes = await fetchJson(`http://localhost:${TEST_PORT}/v1/assistant/tasks/${testTaskId}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { reason: 'Test cancellation' },
    });
    assert.strictEqual(cancelRes.status, 200);
    assert.strictEqual(cancelRes.data.task.status, 'cancelled');
    console.log(`    ✅ POST /v1/assistant/tasks/:id/cancel verified ([${testTaskId}] -> cancelled)`);

    // Delete task
    const deleteRes = await fetchJson(`http://localhost:${TEST_PORT}/v1/assistant/tasks/${testTaskId}`, {
      method: 'DELETE',
    });
    assert.strictEqual(deleteRes.status, 200);
    assert.strictEqual(deleteRes.data.deleted.id, testTaskId);
    console.log(`    ✅ DELETE /v1/assistant/tasks/:id verified ([${testTaskId}] deleted)`);

    // Slash command interception in chat API
    const chatCmdRes = await fetchJson(`http://localhost:${TEST_PORT}/v1/sessions/test-web/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { message: '/skills' },
    });
    assert.strictEqual(chatCmdRes.status, 200);
    assert.strictEqual(chatCmdRes.data.isCommand, true);
    assert(chatCmdRes.data.output.includes('Skill'), 'Must return skills output directly without calling LLM');
    console.log('    ✅ POST /v1/sessions/:id/chat slash command interceptor verified');

    // Static HTML serving
    const htmlRes: any = await new Promise((resolve) => {
      http.get(`http://localhost:${TEST_PORT}/`, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode, text }));
      });
    });
    assert.strictEqual(htmlRes.status, 200);
    assert(htmlRes.text.includes('btn-open-skills'), 'HTML must include skills modal trigger');
    assert(htmlRes.text.includes('btn-open-tasks'), 'HTML must include tasks modal trigger');
    assert(htmlRes.text.includes('btn-open-harness2'), 'HTML must include harness2 modal trigger');
    console.log('    ✅ Static Web Dashboard index.html verified');

    // Session updatedAt & DELETE /v1/sessions/:id verification
    const tmpSessId = 'test-delete-session-gw';
    await fetchJson(`http://localhost:${TEST_PORT}/v1/sessions/${tmpSessId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { message: '/status' },
    });
    const sessListRes = await fetchJson(`http://localhost:${TEST_PORT}/v1/sessions`);
    assert.strictEqual(sessListRes.status, 200);
    const listedTmp = (sessListRes.data.sessions || []).find((s: any) => s.sessionId === tmpSessId);
    assert(listedTmp && typeof listedTmp.updatedAt === 'string' && listedTmp.updatedAt.length > 0, 'GET /v1/sessions must return non-null updatedAt');

    const delSessRes = await fetchJson(`http://localhost:${TEST_PORT}/v1/sessions/${tmpSessId}`, {
      method: 'DELETE',
    });
    assert.strictEqual(delSessRes.status, 200);
    assert.strictEqual(delSessRes.data.success, true);
    const delMissingRes = await fetchJson(`http://localhost:${TEST_PORT}/v1/sessions/${tmpSessId}`, {
      method: 'DELETE',
    });
    assert.strictEqual(delMissingRes.status, 404);
    console.log('    ✅ Session updatedAt & DELETE /v1/sessions/:id verified');

    // Telegram Safe HTML formatter & silent unauthorized chatId drop
    const formattedTg = formatMarkdownToTelegramHtml('# Header <tag>\n**Bold** & `inline`\n```ts\nconst x = 1 < 2;\n```');
    assert(formattedTg.includes('<b>Header &lt;tag&gt;</b>'), 'Telegram HTML formatter must convert heading and escape tags');
    assert(formattedTg.includes('<b>Bold</b> &amp; <code>inline</code>'), 'Telegram HTML formatter must convert bold & inline code');
    assert(formattedTg.includes('<pre><code>const x = 1 &lt; 2;</code></pre>'), 'Telegram HTML formatter must convert fenced code block');

    const origFetchTg = globalThis.fetch;
    let tgFetchCount = 0;
    (globalThis as any).fetch = async () => {
      tgFetchCount++;
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
    };
    try {
      const tgProv = new TelegramBotProvider({ botToken: 'tok-test', chatId: '111', allowedChatIds: ['111'] });
      const msgListeners: Function[] = [];
      tgProv.bot = {
        on: (ev: string, fn: Function) => {
          if (ev === 'message') msgListeners.push(fn);
        },
      };
      tgProv.webhook(async () => ({ output: 'should not run' }), async () => 'should not run');
      await msgListeners[0]({ chat: { id: 999999 }, from: { username: 'stranger' }, text: 'hello' });
      assert.strictEqual(tgFetchCount, 0, 'Unauthorized Telegram chatId must be silently dropped without calling sendMessage');
      console.log('    ✅ Telegram Safe HTML formatting & unauthorized silent drop verified');
    } finally {
      globalThis.fetch = origFetchTg;
    }
  } finally {
    server.stop();
  }

  // 3. Multi-Platform Gateways (Slack, Discord) & Per-Gateway Session Isolation
  console.log('\n🔌 3. Testing Multi-Platform Gateways (Slack & Discord) & Per-Gateway Sessions...');

  // 3a. Session isolation across telegram / slack / discord
  assert.strictEqual(resolveGatewaySessionId('telegram', 12345), 'telegram-12345');
  assert.strictEqual(resolveGatewaySessionId('slack', 'C0123ABC'), 'slack-C0123ABC');
  assert.strictEqual(resolveGatewaySessionId('discord', '9876543210'), 'discord-9876543210');

  const extractedTg = extractPlatformAndTarget({ chat: { id: 555 } });
  const extractedSlack = extractPlatformAndTarget({ platform: 'slack', targetId: 'C_ENG_1' });
  const extractedDiscord = extractPlatformAndTarget({ channel_id: 'DC_CH_99' });
  assert.deepStrictEqual(extractedTg, { platform: 'telegram', targetId: '555' });
  assert.deepStrictEqual(extractedSlack, { platform: 'slack', targetId: 'C_ENG_1' });
  assert.deepStrictEqual(extractedDiscord, { platform: 'discord', targetId: 'DC_CH_99' });

  const tgSess = loadGatewaySession({ platform: 'telegram', targetId: 'iso-1' });
  const slackSess = loadGatewaySession({ platform: 'slack', targetId: 'iso-1' });
  const discordSess = loadGatewaySession({ platform: 'discord', targetId: 'iso-1' });
  assert.notStrictEqual(tgSess.sessionId, slackSess.sessionId);
  assert.notStrictEqual(slackSess.sessionId, discordSess.sessionId);
  assert.strictEqual(tgSess.sessionId, 'telegram-iso-1');
  assert.strictEqual(slackSess.sessionId, 'slack-iso-1');
  assert.strictEqual(discordSess.sessionId, 'discord-iso-1');
  assert.deepStrictEqual((slackSess.session.context as any).gateway, { platform: 'slack', targetId: 'iso-1' });

  tgSess.session.history.push({ turn: 1, input: 'hi tg', output: 'hello tg' });
  slackSess.session.history.push({ turn: 1, input: 'hi slack', output: 'hello slack' });
  stateManager.saveSessionSync(tgSess.session);
  stateManager.saveSessionSync(slackSess.session);
  assert.strictEqual(stateManager.loadSession('telegram-iso-1').history[0].input, 'hi tg');
  assert.strictEqual(stateManager.loadSession('slack-iso-1').history[0].input, 'hi slack');
  assert.strictEqual(stateManager.loadSession('discord-iso-1').history.length, 0);
  stateManager.deleteSession('telegram-iso-1');
  stateManager.deleteSession('slack-iso-1');
  stateManager.deleteSession('discord-iso-1');
  console.log('    ✅ Per-gateway session isolation verified (telegram / slack / discord)');

  // 3b. Slack & Discord providers with mocked fetch + WebSocket
  const originalFetch = globalThis.fetch;
  const apiCalls: Array<{ url: string; method: string; body: any }> = [];
  class MockSocket {
    public sent: any[] = [];
    public listeners: Record<string, Function[]> = {};
    addEventListener(ev: string, fn: Function) {
      if (!this.listeners[ev]) this.listeners[ev] = [];
      this.listeners[ev].push(fn);
    }
    send(data: string) {
      this.sent.push(JSON.parse(data));
    }
    emit(ev: string, payload?: any) {
      for (const fn of this.listeners[ev] || []) fn(payload);
    }
    close() {}
  }

  const tempGwDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-gw-multi-'));
  let slackSocket: MockSocket | null = null;
  let discordSocket: MockSocket | null = null;

  (globalThis as any).fetch = async (url: string, init: any = {}) => {
    const parsedBody = init.body ? JSON.parse(String(init.body)) : null;
    apiCalls.push({ url, method: init.method || 'GET', body: parsedBody });
    if (url.includes('/auth.test')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, user_id: 'U_BOT', user: 'brain-slack' }) } as any;
    }
    if (url.includes('/apps.connections.open')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, url: 'wss://slack.mock/socket' }) } as any;
    }
    if (url.includes('slack.com/api/')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, ts: '1700000.1' }) } as any;
    }
    if (url.endsWith('/users/@me')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'D_BOT_1', username: 'brain-discord' }) } as any;
    }
    if (url.endsWith('/gateway/bot')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ url: 'wss://discord.mock' }) } as any;
    }
    if (url.includes('/interactions/') && url.endsWith('/callback')) {
      return { ok: true, status: 204, text: async () => '' } as any;
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ id: 'msg_1' }) } as any;
  };

  try {
    const seenMessages: Array<{ platform: string; targetId: string; text: string }> = [];
    const seenCommands: Array<{ platform: string; targetId: string; cmd: string }> = [];
    const seenHitl: Array<{ approved: boolean; id: string; platform?: string; targetId: string | number }> = [];

    const multiGw = new HarnessGateway({
      dataDir: tempGwDir,
      slack: {
        botToken: 'xoxb-test-token',
        appToken: 'xapp-test-token',
        channelId: 'C_ALLOW',
        allowedChannelIds: ['C_ALLOW'],
        createWebSocket: () => {
          slackSocket = new MockSocket();
          return slackSocket;
        },
      },
      discord: {
        botToken: 'discord-test-token',
        channelId: 'DC_ALLOW',
        allowedChannelIds: ['DC_ALLOW'],
        createWebSocket: () => {
          discordSocket = new MockSocket();
          return discordSocket;
        },
      },
    });

    assert.strictEqual(multiGw.hasSlack(), true);
    assert.strictEqual(multiGw.hasDiscord(), true);
    assert.strictEqual(multiGw.hasTelegram(), false);
    assert.deepStrictEqual(multiGw.getEnabledPlatforms(), ['slack', 'discord']);

    multiGw.setHitlHandler(async (approved, interruptId, _userName, targetId, platform) => {
      seenHitl.push({ approved, id: interruptId, platform, targetId });
      return { success: true };
    });

    await multiGw.registerAllHandlers();
    multiGw.watchMessage(
      async (text, msg) => {
        seenMessages.push({ platform: msg.platform, targetId: msg.targetId, text });
        return { output: `Echo(${msg.platform}): ${text}` };
      },
      async (cmd, msg) => {
        seenCommands.push({ platform: msg.platform, targetId: msg.targetId, cmd });
        return `CmdOk(${msg.platform}): ${cmd}`;
      }
    );

    assert(slackSocket !== null, 'Slack Socket Mode should connect');
    assert(discordSocket !== null, 'Discord Gateway WS should connect');

    // Slack: disallowed channel rejected, allowed channel routed cleanly, envelope ACK sent
    await multiGw.Providers.slack!.handleSocketFrame({
      envelope_id: 'env-1',
      type: 'events_api',
      payload: { event: { type: 'message', channel: 'C_FORBIDDEN', user: 'U1', text: 'hello' } },
    });
    assert.strictEqual((slackSocket as MockSocket).sent[0].envelope_id, 'env-1');
    assert.strictEqual(seenMessages.length, 0, 'Forbidden Slack channel must not execute agent');

    await multiGw.Providers.slack!.handleSocketFrame({
      envelope_id: 'env-2',
      type: 'events_api',
      payload: { event: { type: 'app_mention', channel: 'C_ALLOW', user: 'U1', text: '<@U_BOT> /status' } },
    });
    assert.strictEqual(seenCommands.length, 1);
    assert.deepStrictEqual(seenCommands[0], { platform: 'slack', targetId: 'C_ALLOW', cmd: '/status' });

    await multiGw.Providers.slack!.handleSocketFrame({
      envelope_id: 'env-3',
      type: 'interactive',
      payload: {
        type: 'block_actions',
        channel: { id: 'C_ALLOW' },
        user: { id: 'U1', username: 'alice' },
        message: { ts: '1700.9', text: 'Approve?' },
        actions: [{ action_id: 'hitl_approve:int-slack-1', value: 'hitl_approve:int-slack-1' }],
      },
    });
    assert.strictEqual(seenHitl.length, 1);
    assert.deepStrictEqual(seenHitl[0], { approved: true, id: 'int-slack-1', platform: 'slack', targetId: 'C_ALLOW' });

    // Discord: Hello -> Identify, MESSAGE_CREATE mention stripped, 1950 chunk split, INTERACTION_CREATE button HITL
    await multiGw.Providers.discord!.handleGatewayPayload({
      op: 10,
      d: { heartbeat_interval: 60000 },
    });
    assert.strictEqual((discordSocket as MockSocket).sent[0].op, 2, 'Discord should send IDENTIFY after HELLO');

    await multiGw.Providers.discord!.handleGatewayPayload({
      op: 0,
      t: 'MESSAGE_CREATE',
      d: { id: 'm1', channel_id: 'DC_ALLOW', content: '<@D_BOT_1> build game', author: { id: 'U2', username: 'bob' } },
    });
    assert.strictEqual(seenMessages.length, 1);
    assert.deepStrictEqual(seenMessages[0], { platform: 'discord', targetId: 'DC_ALLOW', text: 'build game' });

    await multiGw.Providers.discord!.handleGatewayPayload({
      op: 0,
      t: 'INTERACTION_CREATE',
      d: {
        id: 'ix-1',
        token: 'ix-tok',
        type: 3,
        channel_id: 'DC_ALLOW',
        message: { id: 'm2', content: 'Approve?' },
        member: { user: { id: 'U2', username: 'bob' } },
        data: { custom_id: 'hitl_reject:int-dc-2' },
      },
    });
    assert.strictEqual(seenHitl.length, 2);
    assert.deepStrictEqual(seenHitl[1], { approved: false, id: 'int-dc-2', platform: 'discord', targetId: 'DC_ALLOW' });

    // Broadcast createGate across Slack & Discord + Discord 1950-char chunking
    const beforeCalls = apiCalls.length;
    await multiGw.createGate({
      gateId: 'gate-multi-1',
      pipelineName: 'prod',
      stageName: 'deploy',
      approver: 'admin',
    });
    const gatePostUrls = apiCalls.slice(beforeCalls).map((c) => c.url);
    assert(gatePostUrls.some((u) => u.includes('chat.postMessage')), 'createGate should notify Slack');
    assert(gatePostUrls.some((u) => u.includes('/channels/DC_ALLOW/messages')), 'createGate should notify Discord');

    const beforeChunkCalls = apiCalls.length;
    await multiGw.sendToPlatform('discord', 'DC_ALLOW', 'x'.repeat(4200));
    const discordChunkCount = apiCalls.slice(beforeChunkCalls).filter((c) => c.url.includes('/channels/DC_ALLOW/messages')).length;
    assert.strictEqual(discordChunkCount, 3, 'Discord >1950 char message should split cleanly into 3 chunks');

    const multiStatus = await multiGw.getStatus();
    assert.strictEqual(multiStatus.slack, 'connected');
    assert.strictEqual(multiStatus.discord, 'connected');
    assert.strictEqual(multiStatus.telegram, 'not_configured');

    // Env definitions surface Slack & Discord in gateway category
    const envKeys = config.getEnvStatus(true).variables.map((v: any) => v.key);
    assert(envKeys.includes('SLACK_BOT_TOKEN'));
    assert(envKeys.includes('SLACK_APP_TOKEN'));
    assert(envKeys.includes('DISCORD_BOT_TOKEN'));

    await multiGw.close();
    console.log('    ✅ Slack & Discord providers, HITL callbacks, chunking, and gate broadcast verified');
  } finally {
    globalThis.fetch = originalFetch;
    try { fs.rmSync(tempGwDir, { recursive: true, force: true }); } catch (_) {}
  }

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

  // 4. IPC sendIpcCommand empty-EOF & timeout rejection safety
  {
    const ipcSock = process.platform === 'win32'
      ? `\\\\.\\pipe\\brain-ipc-test-${Date.now()}-${Math.floor(Math.random() * 10000)}`
      : path.join(os.tmpdir(), `brain-ipc-test-${Date.now()}.sock`);
    const eofSockets: net.Socket[] = [];
    const eofServer = net.createServer((sock) => {
      eofSockets.push(sock);
      sock.end();
    });
    await new Promise<void>((res) => eofServer.listen(ipcSock, res));
    const gw = new HarnessGateway({ ipcSocket: ipcSock });
    try {
      await assert.rejects(() => gw.sendIpcCommand('ping', {}, 1500), /closed without response/i);
    } finally {
      for (const s of eofSockets) s.destroy();
      await new Promise<void>((res) => eofServer.close(() => res()));
      await gw.close();
    }

    const hangSock = process.platform === 'win32'
      ? `\\\\.\\pipe\\brain-ipc-hang-${Date.now()}-${Math.floor(Math.random() * 10000)}`
      : path.join(os.tmpdir(), `brain-ipc-hang-${Date.now()}.sock`);
    const sockets: net.Socket[] = [];
    const hangServer = net.createServer((sock) => { sockets.push(sock); });
    await new Promise<void>((res) => hangServer.listen(hangSock, res));
    const gwHang = new HarnessGateway({ ipcSocket: hangSock });
    try {
      await assert.rejects(() => gwHang.sendIpcCommand('ping', {}, 150), /timed out/i);
    } finally {
      for (const s of sockets) s.destroy();
      await new Promise<void>((res) => hangServer.close(() => res()));
      await gwHang.close();
    }
    console.log('    ✅ IPC sendIpcCommand empty-EOF & timeout handling verified');
  }

  console.log('\n🎉 [Success] All Web and CLI Gateway tests passed cleanly!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
