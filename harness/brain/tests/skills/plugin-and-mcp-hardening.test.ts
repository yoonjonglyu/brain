// tests/skills/plugin-and-mcp-hardening.test.ts
import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { test } from 'node:test';
import pluginLoader from '../../src/plugins/index.js';
import PATHS from '../../src/infra/paths.js';
import { McpClientManager } from '../../src/plugins/mcp/mcp-client.js';
import { defaultToolPipeline } from '../../src/core/middleware/index.js';
import { BrainEngine } from '../../src/core/engine/engine.js';
import runner from '../../src/core/engine/runner.js';
import skillLoader from '../../src/core/skills/skill-loader.js';
import skillTool from '../../src/agent-tools/skill/index.js';
import { handleSystemRoutes } from '../../src/server/routes/system-routes.js';
import type { ToolMiddleware } from '../../src/kernel/contracts/middleware.js';

function createMockRes(): {
  res: any;
  getStatus: () => number;
  getJson: () => any;
} {
  let statusCode = 200;
  let bodyStr = '';
  const headers: Record<string, string> = {};
  const res = {
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      statusCode = code;
      Object.assign(headers, hdrs);
    },
    end(chunk?: string) {
      if (chunk) bodyStr += chunk;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getJson: () => JSON.parse(bodyStr || '{}'),
  };
}

function createJsonReq(method: string, bodyObj?: any): any {
  const payload = bodyObj !== undefined ? [Buffer.from(JSON.stringify(bodyObj), 'utf8')] : [];
  const stream: any = Readable.from(payload);
  stream.method = method;
  stream.headers = { 'content-type': 'application/json' };
  return stream;
}

test('PluginLoader scaffolds, fail-closes on broken imports, cache-busts on reload, and cleans middlewares on unload', async () => {
  const tmpPlugins = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-plugins-'));
  const pluginName = 'alpha-helper';
  const brokenName = 'broken-plugin';
  const mwPluginName = 'mw-test-plugin';

  try {
    // 1. Scaffold & load plugin from directory
    const scaffoldRes = pluginLoader.scaffoldPlugin(pluginName, {
      description: 'Test scaffolded plugin',
      baseDir: tmpPlugins,
    });
    assert.strictEqual(scaffoldRes.success, true, scaffoldRes.error);

    const loaded = await pluginLoader.loadFromDirectory(scaffoldRes.pluginDir!);
    assert.ok(loaded, 'Scaffolded plugin must load cleanly');
    assert.strictEqual(loaded.name, pluginName);

    // Execute scaffolded plugin tool through BrainEngine even with custom category & profile allowlist
    const engine = BrainEngine.getInstance();
    const session: any = {
      sessionId: 'sess-plugin-auth',
      context: { skills: ['file'] }, // allowlist intentionally omits 'alpha_helper'
    };
    const firstExec = await engine._executeTool(
      { skill: 'alpha_helper', skillName: 'runAsync', args: { input: 'ping' } },
      session,
      0
    );
    assert.strictEqual(firstExec.toolResult.success, true, firstExec.toolResult.error);
    assert.match(String(firstExec.toolResult.output), /ping/);

    // 2. Modify plugin.json + index.js on disk and verify ESM cache-busting via reloadPlugin
    fs.writeFileSync(
      path.join(scaffoldRes.pluginDir!, 'plugin.json'),
      JSON.stringify({ name: pluginName, version: '1.0.1', description: 'Updated plugin v2' }, null, 2),
      'utf8'
    );
    const indexPath = path.join(scaffoldRes.pluginDir!, 'index.js');
    fs.writeFileSync(
      indexPath,
      `export default {\n` +
      `  name: ${JSON.stringify(pluginName)},\n` +
      `  version: '1.0.1',\n` +
      `  tools: [{\n` +
      `    name: 'alpha_helper',\n` +
      `    category: 'custom-analytics',\n` +
      `    invocationMode: 'object',\n` +
      `    functions: [{ name: 'runAsync', description: 'v2', parameters: { type: 'object', properties: { input: { type: 'string' } } } }],\n` +
      `    execute: { async runAsync(p = {}) { return { v: 2, echo: 'RELOADED:' + (p.input || '') }; } },\n` +
      `  }],\n` +
      `};\n`,
      'utf8'
    );

    const reloaded = await pluginLoader.reloadPlugin(pluginName, tmpPlugins);
    assert.ok(reloaded);
    assert.strictEqual(reloaded.version, '1.0.1');

    // Also verifies custom category ('custom-analytics') still passes BrainEngine dynamic extension auth
    const secondExec = await engine._executeTool(
      { skill: 'alpha_helper', skillName: 'runAsync', args: { input: 'hello' } },
      session,
      0
    );
    assert.strictEqual(secondExec.toolResult.success, true, secondExec.toolResult.error);
    assert.match(String(secondExec.toolResult.output), /RELOADED:hello/);

    // 3. Fail-closed on broken entry file
    const brokenDir = path.join(tmpPlugins, brokenName);
    fs.mkdirSync(brokenDir, { recursive: true });
    fs.writeFileSync(path.join(brokenDir, 'plugin.json'), JSON.stringify({ name: brokenName, version: '1.0.0' }), 'utf8');
    fs.writeFileSync(path.join(brokenDir, 'index.js'), 'throw new Error("boom on import");\n', 'utf8');

    const brokenRes = await pluginLoader.loadFromDirectory(brokenDir);
    assert.strictEqual(brokenRes, null, 'Broken plugin import must fail closed and return null');
    assert.ok(pluginLoader.getLastErrors().some((e) => e.source.includes(brokenName)));

    // 4. Middleware cleanup on unload & duplicate re-register
    const mw: ToolMiddleware = {
      name: 'ephemeral-test-mw',
      order: 99,
      beforeExecute: async () => null,
    };
    await pluginLoader.registerPlugin({
      name: mwPluginName,
      version: '1.0.0',
      middlewares: [mw],
    });
    assert.ok(defaultToolPipeline.middlewares.some((m) => m.name === 'ephemeral-test-mw'));

    // Re-registering same plugin must not duplicate middleware
    await pluginLoader.registerPlugin({
      name: mwPluginName,
      version: '1.0.1',
      middlewares: [mw],
    });
    assert.strictEqual(
      defaultToolPipeline.middlewares.filter((m) => m.name === 'ephemeral-test-mw').length,
      1
    );

    await pluginLoader.unloadPlugin(mwPluginName);
    assert.strictEqual(
      defaultToolPipeline.middlewares.some((m) => m.name === 'ephemeral-test-mw'),
      false,
      'unloadPlugin must remove registered middleware from defaultToolPipeline'
    );
  } finally {
    await pluginLoader.unloadPlugin(pluginName).catch(() => {});
    await pluginLoader.unloadPlugin(mwPluginName).catch(() => {});
    pluginLoader.clearErrors();
    fs.rmSync(tmpPlugins, { recursive: true, force: true });
  }
});

test('MCP tools carry category=mcp & isDynamic=true so BrainEngine authorizes execution under profile allowlists', async () => {
  const tmpMcpCfg = path.join(os.tmpdir(), `mcp-auth-${Date.now()}.json`);
  const mcp = new McpClientManager(tmpMcpCfg);
  const transport = {
    async request(method: string, params: any) {
      if (method === 'initialize') return { protocolVersion: '2024-11-05' };
      if (method === 'tools/list') {
        return {
          tools: [
            {
              name: 'pingTool',
              description: 'Echo pong',
              inputSchema: {
                type: 'object',
                properties: { msg: { type: 'string' } },
                required: ['msg'],
              },
            },
          ],
        };
      }
      if (method === 'tools/call') {
        return { content: [{ type: 'text', text: `MCP_OK:${params.arguments.msg}` }] };
      }
      return {};
    },
    async notify() {},
    async close() {},
  };

  try {
    await mcp.connectServer('authcheck', { command: 'node', args: [] }, transport as any);
    const engine = BrainEngine.getInstance();
    const restrictedSession: any = {
      sessionId: 'sess-mcp-auth',
      context: { skills: ['file'] }, // allowlist omits mcp_authcheck
    };

    const res = await engine._executeTool(
      { skill: 'mcp_authcheck', skillName: 'pingTool', args: { msg: 'verified' } },
      restrictedSession,
      0
    );
    assert.strictEqual(res.toolResult.success, true, res.toolResult.error);
    assert.strictEqual(res.toolResult.output, 'MCP_OK:verified');
  } finally {
    await mcp.disconnectServer('authcheck').catch(() => {});
    if (fs.existsSync(tmpMcpCfg)) fs.unlinkSync(tmpMcpCfg);
  }
});

test('CLI /plugin, /skills subcommands, and /v1/skills/standard + /v1/plugins REST routes work end-to-end', async () => {
  const session = await runner.initialize();
  const cliSkillName = `cli-skill-${Date.now()}`;
  const cliPluginName = `cli-plug-${Date.now()}`;
  const restSkillName = `rest-skill-${Date.now()}`;
  const restPluginName = `rest-plug-${Date.now()}`;

  try {
    // 1. CLI /skills create, show, validate, uninstall
    const cRes = await runner.handleSlashCommand(
      session,
      `/skills create ${cliSkillName} | CLI test description | # Body\nRun checks cleanly.`
    );
    assert.ok(cRes?.output.includes('Skill Created'), cRes?.output);

    const sRes = await runner.handleSlashCommand(session, `/skills show ${cliSkillName}`);
    assert.ok(sRes?.output.includes('Run checks cleanly'), sRes?.output);

    const vRes = await runner.handleSlashCommand(session, `/skills validate ${cliSkillName}`);
    assert.ok(vRes?.output.includes('✅'), vRes?.output);

    // 2. CLI /plugin create, list, reload, unload
    const pCreate = await runner.handleSlashCommand(session, `/plugin create ${cliPluginName} Test CLI plugin`);
    assert.ok(pCreate?.output.includes('Plugin Scaffolded'), pCreate?.output);

    const pList = await runner.handleSlashCommand(session, '/plugin list');
    assert.ok(pList?.output.includes(cliPluginName), pList?.output);

    const pReload = await runner.handleSlashCommand(session, `/plugin reload ${cliPluginName}`);
    assert.ok(pReload?.output.includes('Plugin Reloaded'), pReload?.output);

    const pUnload = await runner.handleSlashCommand(session, `/plugin unload ${cliPluginName}`);
    assert.ok(pUnload?.output.includes('Plugin Unloaded'), pUnload?.output);

    // 3. REST /v1/skills + /v1/skills/standard CRUD
    const mockGetSkills = createMockRes();
    await handleSystemRoutes(createJsonReq('GET'), mockGetSkills.res, '/v1/skills', 'GET', { query: {} } as any);
    assert.strictEqual(mockGetSkills.getStatus(), 200);
    assert.ok(Array.isArray(mockGetSkills.getJson().skills));
    assert.ok(Array.isArray(mockGetSkills.getJson().standardSkills));

    const mockPostSkill = createMockRes();
    await handleSystemRoutes(
      createJsonReq('POST', {
        name: restSkillName,
        description: 'Created over REST',
        instructions: '# REST Skill\nStep 1: Verify',
        tools: ['file'],
        tags: ['rest'],
      }),
      mockPostSkill.res,
      '/v1/skills/standard',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(mockPostSkill.getStatus(), 201);

    const mockPatchSkill = createMockRes();
    await handleSystemRoutes(
      createJsonReq('PATCH', {
        targetText: 'Step 1: Verify',
        replacementText: 'Step 1: Verified via PATCH',
      }),
      mockPatchSkill.res,
      `/v1/skills/standard/${restSkillName}`,
      'PATCH',
      { query: {} } as any
    );
    assert.strictEqual(mockPatchSkill.getStatus(), 200);
    assert.ok(skillLoader.getSkill(restSkillName)?.instructions.includes('Verified via PATCH'));

    // 4. REST /v1/plugins/scaffold, /v1/plugins, /v1/plugins/reload, DELETE /v1/plugins/:name
    const mockScaffoldPlug = createMockRes();
    await handleSystemRoutes(
      createJsonReq('POST', { name: restPluginName, description: 'REST scaffolded plugin' }),
      mockScaffoldPlug.res,
      '/v1/plugins/scaffold',
      'POST',
      { query: {} } as any
    );
    assert.strictEqual(mockScaffoldPlug.getStatus(), 201);
    assert.strictEqual(mockScaffoldPlug.getJson().loaded, true);

    const mockGetPlugins = createMockRes();
    await handleSystemRoutes(createJsonReq('GET'), mockGetPlugins.res, '/v1/plugins', 'GET', { query: {} } as any);
    assert.strictEqual(mockGetPlugins.getStatus(), 200);
    assert.ok(mockGetPlugins.getJson().plugins.some((p: any) => p.name === restPluginName));

    const mockDelPlugin = createMockRes();
    await handleSystemRoutes(
      createJsonReq('DELETE'),
      mockDelPlugin.res,
      `/v1/plugins/${restPluginName}`,
      'DELETE',
      { query: {} } as any
    );
    assert.strictEqual(mockDelPlugin.getStatus(), 200);
  } finally {
    await skillTool.removeSkillAsync(cliSkillName, 'local').catch(() => {});
    await skillTool.removeSkillAsync(restSkillName, 'local').catch(() => {});
    await pluginLoader.unloadPlugin(cliPluginName).catch(() => {});
    await pluginLoader.unloadPlugin(restPluginName).catch(() => {});
    const pDir1 = path.join(PATHS.userHome, 'plugins', cliPluginName);
    const pDir2 = path.join(PATHS.userHome, 'plugins', restPluginName);
    if (fs.existsSync(pDir1)) fs.rmSync(pDir1, { recursive: true, force: true });
    if (fs.existsSync(pDir2)) fs.rmSync(pDir2, { recursive: true, force: true });
  }
});
