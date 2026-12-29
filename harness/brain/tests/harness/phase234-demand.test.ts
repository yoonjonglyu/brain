// tests/harness/phase234-demand.test.ts
// Phase 2-4 Verification: Thread Session, Progress Streamer, Attachments, RBAC, AuditLogger, MCP Client, Webhooks & Recipes

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveGatewaySessionId } from '../../src/gateway/providers/types.js';
import { GatewayProgressStreamer } from '../../src/gateway/progress-updater.js';
import {
  extractAttachmentsFromMessage,
  formatAttachmentPromptContext,
} from '../../src/gateway/media-handler.js';
import {
  canApproveGate,
  canExecuteTier,
  canRunSlashCommand,
  resolveSenderRole,
} from '../../src/guards/rbac.js';
import { AuditLogger } from '../../src/infra/audit-logger.js';
import { McpClientManager } from '../../src/plugins/mcp/mcp-client.js';
import type { McpTransport } from '../../src/plugins/mcp/mcp-types.js';
import { kernelToolRegistry, default as skillsFacade } from '../../src/agent-tools/index.js';
import { WebhookStore, verifyWebhookSignature } from '../../src/modules/webhooks/webhook-store.js';
import { installRecipe, listRecipes } from '../../src/modules/recipes/index.js';
import runner from '../../src/core/engine/runner.js';

async function run() {
  console.log('🧪 [Phase 2-4 Test Suite] Gateway UX, RBAC, Audit, MCP Client, Webhooks & Recipes');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-phase234-'));
  const savedRbacEnv = {
    GATEWAY_ADMIN_USERS: process.env.GATEWAY_ADMIN_USERS,
    GATEWAY_OPERATOR_USERS: process.env.GATEWAY_OPERATOR_USERS,
    GATEWAY_VIEWER_USERS: process.env.GATEWAY_VIEWER_USERS,
    GATEWAY_DEFAULT_ROLE: process.env.GATEWAY_DEFAULT_ROLE,
  };

  try {
    // 1. Thread-scoped session ID & Progress Streamer & Attachments
    assert.strictEqual(resolveGatewaySessionId('slack', 'C01', '1700.123', 'channel'), 'slack-C01');
    assert.strictEqual(resolveGatewaySessionId('slack', 'C01', '1700.123', 'thread'), 'slack-C01-1700.123');

    const edited: Array<{ id: string | number; text: string }> = [];
    const streamer = new GatewayProgressStreamer({
      minIntervalMs: 200,
      sendMessage: async () => 'msg-1',
      updateMessage: async (id, text) => {
        edited.push({ id, text });
      },
    });
    await streamer.start();
    await streamer.pushStep('Searching files');
    await streamer.flush();
    await streamer.finish('✅ Done.');
    assert(edited.some((e) => e.text.includes('Searching files')));
    assert(edited.some((e) => e.text === '✅ Done.'));

    const slackAtts = extractAttachmentsFromMessage('slack', {
      files: [{ id: 'F1', name: 'error.log', mimetype: 'text/plain', size: 120, url_private_download: 'https://slack/f1' }],
    });
    assert.strictEqual(slackAtts.length, 1);
    assert(formatAttachmentPromptContext(slackAtts).includes('error.log'));
    console.log('  ✅ 1. Thread session isolation, Live Progress Streamer & Attachment extraction verified');

    // 2. RBAC & AuditLogger
    delete process.env.GATEWAY_ADMIN_USERS;
    delete process.env.GATEWAY_OPERATOR_USERS;
    delete process.env.GATEWAY_VIEWER_USERS;
    delete process.env.GATEWAY_DEFAULT_ROLE;
    assert.strictEqual(resolveSenderRole('U_SOLO', 'slack'), 'admin', 'Unconfigured RBAC defaults to admin');

    process.env.GATEWAY_ADMIN_USERS = 'U_ADMIN';
    process.env.GATEWAY_OPERATOR_USERS = 'U_OP';
    process.env.GATEWAY_DEFAULT_ROLE = 'viewer';

    assert.strictEqual(resolveSenderRole('U_ADMIN', 'slack'), 'admin');
    assert.strictEqual(resolveSenderRole('U_OP', 'slack'), 'operator');
    assert.strictEqual(resolveSenderRole('U_GUEST', 'slack'), 'viewer');

    assert.strictEqual(canApproveGate('admin'), true);
    assert.strictEqual(canApproveGate('operator'), false);
    assert.strictEqual(canExecuteTier('operator', 3), true);
    assert.strictEqual(canExecuteTier('viewer', 2), false);
    assert.strictEqual(canRunSlashCommand('operator', '/env set X=1'), false);
    assert.strictEqual(canRunSlashCommand('viewer', '/status'), true);

    const audit = new AuditLogger(path.join(tmpRoot, 'audit.db'));
    audit.log({
      platform: 'slack',
      userId: 'U_ADMIN',
      userName: 'alice',
      role: 'admin',
      sessionId: 'slack-C01',
      actionType: 'hitl',
      actionName: 'int-1',
      decision: 'approved',
    });
    const logs = audit.queryRecent(5);
    assert.strictEqual(logs.length, 1);
    assert.strictEqual(logs[0].decision, 'approved');
    audit.close();
    console.log('  ✅ 2. Sender RBAC & SQLite WAL AuditLogger verified');

    // 3. MCP Client Bridge
    const mcpMgr = new McpClientManager(path.join(tmpRoot, 'mcp.json'));
    const mockTransport: McpTransport = {
      async request(method, params) {
        if (method === 'initialize') return { protocolVersion: '2024-11-05' };
        if (method === 'tools/list') {
          return {
            tools: [
              {
                name: 'ping',
                description: 'Ping remote MCP tool',
                inputSchema: {
                  type: 'object',
                  properties: { msg: { type: 'string', description: 'Message' } },
                  required: ['msg'],
                },
              },
            ],
          };
        }
        if (method === 'tools/call') {
          return { content: [{ type: 'text', text: `pong:${params?.arguments?.msg}` }] };
        }
        return null;
      },
      async notify() {},
      async close() {},
    };

    const tools = await mcpMgr.connectServer('demo', { command: 'mock' }, mockTransport);
    assert.strictEqual(tools.length, 1);
    assert(kernelToolRegistry.get('mcp_demo'), 'MCP server should register in kernelToolRegistry');
    const callRes = await skillsFacade.mcp_demo.execute.ping({ msg: 'hello' });
    assert.strictEqual(callRes, 'pong:hello');
    await mcpMgr.closeAll();
    console.log('  ✅ 3. Native MCP Client Bridge & kernelToolRegistry registration verified');

    // 4. WebhookStore, HMAC Verification & One-Click Recipes
    const whStore = new WebhookStore(path.join(tmpRoot, 'webhooks.db'));
    const hook = whStore.registerWebhook({
      id: 'ci-alert',
      name: 'CI Failure Alert',
      secret: 'top-secret-123',
      targetPlatform: 'slack',
      targetChannelId: 'C_DEVOPS',
      promptTemplate: 'Analyze CI payload: {{payload}}',
    });
    const bodyStr = JSON.stringify({ status: 'failed', repo: 'brain' });
    const sig = 'sha256=' + crypto.createHmac('sha256', hook.secret).update(bodyStr).digest('hex');

    assert.strictEqual(verifyWebhookSignature(hook.secret, bodyStr, { 'x-hub-signature-256': sig }), true);
    assert.strictEqual(verifyWebhookSignature(hook.secret, bodyStr, { 'x-brain-webhook-secret': 'top-secret-123' }), true);
    assert.strictEqual(verifyWebhookSignature(hook.secret, bodyStr, { 'x-brain-webhook-secret': 'wrong' }), false);
    assert.strictEqual(whStore.deleteWebhook('ci-alert'), true);
    whStore.close();

    assert(listRecipes().length >= 4);
    const session = await runner.initialize();
    const recipeListRes = await runner.handleSlashCommand(session, '/recipe list');
    assert(recipeListRes && recipeListRes.output.includes('github-pr-review'));
    const installed = installRecipe('github-pr-review', { platform: 'slack', channelId: 'C999' });
    assert.strictEqual(installed.ok, true);
    assert(installed.detail.includes('/v1/hooks/github-pr-review'));
    console.log('  ✅ 4. Inbound Webhook HMAC verification & One-Click Recipes verified');

    console.log('\n🎉 [Success] Phase 2-4 verification passed cleanly!');
  } finally {
    for (const [k, v] of Object.entries(savedRbacEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }
}

run().catch((err) => {
  console.error('❌ Phase 2-4 test failed:', err);
  process.exit(1);
});
