// tests/skills/mcp-ecosystem.test.ts
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { test } from 'node:test';
import {
  McpClientManager,
  resolveEnvTemplates,
  filterMcpTools,
  resolveMcpInitTimeoutMs,
} from '../../src/plugins/mcp/mcp-client.js';
import {
  OFFICIAL_MCP_CATALOG,
  findMcpPreset,
  buildServerConfigFromPreset,
} from '../../src/plugins/mcp/catalog.js';
import {
  HttpMcpTransport,
  StdioMcpTransport,
  resolveCachedNpxBin,
  resolveWindowsSpawnCommand,
} from '../../src/plugins/mcp/mcp-transport.js';
import { runWithActiveAbortSignal } from '../../src/agent-tools/voice/index.js';
import skillRegistry from '../../src/agent-tools/index.js';
import { mcpHandler } from '../../src/commands/mcp.js';
import type { McpTransport } from '../../src/plugins/mcp/mcp-types.js';

test('MCP catalog resolves presets, builds configs with ${ENV_VAR} placeholders, and flags missing env vars', () => {
  assert.ok(OFFICIAL_MCP_CATALOG.length >= 10, 'Catalog should include curated official/popular presets');
  assert.ok(findMcpPreset('github'));
  assert.ok(findMcpPreset('context7'));
  assert.ok(findMcpPreset('playwright'));

  const ghMissing = buildServerConfigFromPreset('github', [], {}, {});
  assert.ok(ghMissing);
  assert.deepStrictEqual(ghMissing.missingEnv, ['GITHUB_PERSONAL_ACCESS_TOKEN']);
  assert.strictEqual(ghMissing.config.env?.GITHUB_PERSONAL_ACCESS_TOKEN, '${GITHUB_PERSONAL_ACCESS_TOKEN}');

  const ghPresent = buildServerConfigFromPreset(
    'github',
    [],
    {},
    { GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_secret_123' }
  );
  assert.ok(ghPresent);
  assert.deepStrictEqual(ghPresent.missingEnv, []);
  // Still stored as template reference, never plaintext
  assert.strictEqual(ghPresent.config.env?.GITHUB_PERSONAL_ACCESS_TOKEN, '${GITHUB_PERSONAL_ACCESS_TOKEN}');

  const fsCustom = buildServerConfigFromPreset('filesystem', ['/workspace/a', '/workspace/b'], {}, {});
  assert.ok(fsCustom);
  assert.deepStrictEqual(fsCustom.config.args, [
    '-y',
    '@modelcontextprotocol/server-filesystem',
    '/workspace/a',
    '/workspace/b',
  ]);
});

test('resolveEnvTemplates and filterMcpTools handle interpolation and glob allow/deny filters', () => {
  const resolved = resolveEnvTemplates(
    {
      TOKEN: '${MY_SECRET}',
      FALLBACK: '${UNSET_VAR:-default-val}',
      MIXED: 'Bearer ${MY_SECRET}',
    },
    { MY_SECRET: 'xyz987' }
  );
  assert.strictEqual(resolved.TOKEN, 'xyz987');
  assert.strictEqual(resolved.FALLBACK, 'default-val');
  assert.strictEqual(resolved.MIXED, 'Bearer xyz987');

  const tools = [
    { name: 'read_file' },
    { name: 'write_file' },
    { name: 'delete_file' },
    { name: 'list_dir' },
  ];
  assert.deepStrictEqual(
    filterMcpTools(tools, ['read_*', 'list_*']).map((t) => t.name),
    ['read_file', 'list_dir']
  );
  assert.deepStrictEqual(
    filterMcpTools(tools, undefined, ['delete_*', 'write_*']).map((t) => t.name),
    ['read_file', 'list_dir']
  );
});

test('McpClientManager bridges Resources & Prompts, propagates AbortSignal, handles live tool refresh, and pings', async () => {
  const tmpCfg = path.join(os.tmpdir(), `mcp-eco-${Date.now()}.json`);
  const manager = new McpClientManager(tmpCfg);

  let currentTools = [
    { name: 'search_docs', description: 'Search docs', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } },
    { name: 'drop_table', description: 'Dangerous tool', inputSchema: { type: 'object', properties: {} } },
  ];
  const notifications: { callback?: (method: string, params: any) => void } = {};
  let capturedSignal: AbortSignal | undefined;

  const mockTransport: McpTransport = {
    async request(method, params, options) {
      if (method === 'initialize') {
        return {
          protocolVersion: '2024-11-05',
          capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} },
        };
      }
      if (method === 'tools/list') {
        return { tools: currentTools };
      }
      if (method === 'resources/list') {
        return { resources: [{ uri: 'memo://welcome', name: 'Welcome', mimeType: 'text/plain' }] };
      }
      if (method === 'resources/read') {
        return { contents: [{ uri: params?.uri, text: 'Hello from MCP resource!' }] };
      }
      if (method === 'prompts/list') {
        return { prompts: [{ name: 'summarize', description: 'Summarize input' }] };
      }
      if (method === 'prompts/get') {
        return { messages: [{ role: 'user', content: { type: 'text', text: `Prompt:${params?.name}` } }] };
      }
      if (method === 'ping') {
        return {};
      }
      if (method === 'tools/call') {
        capturedSignal = options?.signal;
        if (options?.signal?.aborted) {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          throw e;
        }
        return { content: [{ type: 'text', text: `FOUND:${params?.arguments?.q}` }] };
      }
      return {};
    },
    async notify() {},
    async close() {},
    isAlive() {
      return true;
    },
    getRecentStderr() {
      return ['[server] ready'];
    },
    onNotification(handler) {
      notifications.callback = handler;
    },
  };

  try {
    const tools = await manager.connectServer(
      'docsrv',
      { command: 'node', args: [], denyTools: ['drop_*'] },
      mockTransport
    );
    assert.deepStrictEqual(
      tools.map((t) => t.name),
      ['search_docs'],
      'denyTools must filter out drop_table'
    );

    // Execute regular MCP tool with AbortSignal propagated via AsyncLocalStorage
    const ac = new AbortController();
    const out = await runWithActiveAbortSignal(ac.signal, () =>
      skillRegistry.run('mcp_docsrv', 'search_docs', { q: 'mcp' })
    );
    assert.strictEqual(out, 'FOUND:mcp');
    assert.strictEqual(capturedSignal, ac.signal);

    // Aborted signal must fail immediately inside tools/call
    ac.abort(new Error('kill-switch'));
    await assert.rejects(
      () => runWithActiveAbortSignal(ac.signal, () => skillRegistry.run('mcp_docsrv', 'search_docs', { q: 'late' })),
      /Aborted/
    );

    // Resources & Prompts bridge tools
    const resList = await skillRegistry.run('mcp_docsrv', 'mcp_list_resources', {});
    assert.strictEqual(resList.length, 1);
    const resContent = await skillRegistry.run('mcp_docsrv', 'mcp_read_resource', { uri: 'memo://welcome' });
    assert.strictEqual(resContent, 'Hello from MCP resource!');

    const promptList = await skillRegistry.run('mcp_docsrv', 'mcp_list_prompts', {});
    assert.strictEqual(promptList.length, 1);
    const promptRendered = await skillRegistry.run('mcp_docsrv', 'mcp_get_prompt', { name: 'summarize' });
    assert.match(JSON.stringify(promptRendered), /Prompt:summarize/);

    // Health ping & details
    const health = await manager.pingServer('docsrv');
    assert.strictEqual(health.ok, true);
    assert.strictEqual(health.toolCount, 1);
    assert.strictEqual(health.resourceCount, 1);
    assert.strictEqual(health.promptCount, 1);

    // Live notifications/tools/list_changed refresh
    currentTools = [
      ...currentTools,
      { name: 'get_page', description: 'Get page', inputSchema: { type: 'object', properties: {} } },
    ];
    assert.ok(notifications.callback);
    notifications.callback('notifications/tools/list_changed', {});
    await new Promise((r) => setTimeout(r, 20));
    assert.deepStrictEqual(
      manager.getServerTools('docsrv').map((t) => t.name),
      ['search_docs', 'get_page']
    );
  } finally {
    await manager.closeAll();
    fs.rmSync(tmpCfg, { force: true });
  }
});

test('HttpMcpTransport preserves Mcp-Session-Id header and honors caller AbortSignal', async () => {
  const originalFetch = globalThis.fetch;
  const seenSessionHeaders: Array<string | null> = [];
  let deleteCalled = false;

  globalThis.fetch = (async (_url: any, init: any) => {
    const hdrs = init?.headers || {};
    seenSessionHeaders.push(hdrs['mcp-session-id'] || null);
    if (init?.method === 'DELETE') {
      deleteCalled = true;
      return new Response(null, { status: 204 });
    }
    const body = JSON.parse(String(init?.body || '{}'));
    return new Response(
      JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { ok: true, method: body.method } }),
      {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'mcp-session-id': 'sess-abc-123',
        },
      }
    );
  }) as any;

  try {
    const transport = new HttpMcpTransport('http://127.0.0.1:38080/mcp');
    const first = await transport.request('initialize', {});
    assert.strictEqual(first.ok, true);
    assert.strictEqual(transport.getSessionId(), 'sess-abc-123');

    await transport.request('tools/list', {});
    assert.strictEqual(seenSessionHeaders[0], null);
    assert.strictEqual(seenSessionHeaders[1], 'sess-abc-123');

    const preAborted = new AbortController();
    preAborted.abort();
    await assert.rejects(
      () => transport.request('tools/call', {}, { signal: preAborted.signal }),
      (err: any) => err?.name === 'AbortError'
    );

    await transport.close();
    assert.strictEqual(deleteCalled, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('/mcp catalog slash command renders curated presets cleanly', async () => {
  const res = await mcpHandler.execute(['catalog'], {} as any);
  assert.ok(res);
  assert.match(res.output, /Official & Popular MCP Server Catalog/);
  assert.match(res.output, /context7/);
  assert.match(res.output, /playwright/);
  assert.match(res.output, /github/);
});


test('Streamable HTTP consumes only the correlated SSE response without waiting for stream close', async () => {
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  let cancelled = false;
  let notified = false;
  globalThis.fetch = (async (_url: any, init: any) => {
    const { id } = JSON.parse(String(init.body));
    const chunks = [
      'data: ' + JSON.stringify({ id: id + 1, result: 'unrelated' }) + '\n\n',
      'data: ' + JSON.stringify({ method: 'notifications/tools/list_changed', params: {} }) + '\n\n',
      'data: ' + JSON.stringify({ id, result: { ok: true } }) + '\n\n',
    ];
    return new Response(new ReadableStream({
      start(controller) { for (const chunk of chunks) controller.enqueue(encoder.encode(chunk)); },
      cancel() { cancelled = true; },
    }), { headers: { 'content-type': 'text/event-stream' } });
  }) as any;
  try {
    const transport = new HttpMcpTransport('http://127.0.0.1:38080/mcp');
    transport.onNotification(() => { notified = true; });
    assert.deepStrictEqual(await transport.request('tools/list'), { ok: true });
    assert.ok(notified);
    assert.ok(cancelled);
    globalThis.fetch = (async () => new Response('data: {"id":99,"result":"unrelated"}\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    })) as any;
    await assert.rejects(() => transport.request('tools/list'), /without matching request id/);
    globalThis.fetch = (async () => new Response('{"id":99,"result":"unrelated"}')) as any;
    await assert.rejects(() => transport.request('tools/list'), /does not match request/);
  } finally { globalThis.fetch = originalFetch; }
});

test('resolveWindowsSpawnCommand wraps cmd shims on win32 and StdioMcpTransport handles closed stdin safely', async () => {
  const winNpx = resolveWindowsSpawnCommand('npx', ['-y', '@modelcontextprotocol/server-github'], 'win32');
  assert.match(winNpx.command, /cmd(?:\.exe)?$/i);
  assert.deepStrictEqual(winNpx.args.slice(0, 3), ['/d', '/c', 'npx']);
  assert.strictEqual(winNpx.args[3], '-y');

  const linuxNpx = resolveWindowsSpawnCommand('npx', ['-y', 'pkg'], 'linux');
  assert.deepStrictEqual(linuxNpx, { command: 'npx', args: ['-y', 'pkg'] });

  const winNode = resolveWindowsSpawnCommand('node', ['server.js'], 'win32');
  assert.deepStrictEqual(winNode, { command: 'node', args: ['server.js'] });

  const stdio = new StdioMcpTransport('node', ['-e', 'process.exit(0)'], {}, 2000);
  (stdio as any).proc = {
    killed: false,
    exitCode: null,
    kill: () => {},
    stdin: {
      destroyed: true,
      writable: false,
      write: () => { throw new Error('EPIPE'); },
    },
  };
  await assert.rejects(() => stdio.request('tools/list'), /not writable|EPIPE/i);
  await stdio.notify('notifications/initialized', {});
  await stdio.close();
});

test('MCP initialize handshake uses generous cold-start timeout defaults and respects initTimeoutMs override', async () => {
  assert.strictEqual(resolveMcpInitTimeoutMs({ command: 'npx', args: ['-y', 'pkg'] }), 60000);
  assert.strictEqual(resolveMcpInitTimeoutMs({ transport: 'http', url: 'https://example.test/mcp' }), 30000);
  assert.strictEqual(resolveMcpInitTimeoutMs({ url: 'https://example.test/mcp' }), 30000);
  assert.strictEqual(resolveMcpInitTimeoutMs({ command: 'npx', timeoutMs: 12000 }), 12000);
  assert.strictEqual(resolveMcpInitTimeoutMs({ command: 'npx', timeoutMs: 12000, initTimeoutMs: 45000 }), 45000);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-mcp-init-timeout-'));
  const manager = new McpClientManager(path.join(tmpDir, 'mcp.json'));
  const seenInitTimeouts: Array<number | undefined> = [];
  const fakeTransport: McpTransport = {
    async request(method, _params, options) {
      if (method === 'initialize') {
        seenInitTimeouts.push(options?.timeoutMs);
        return { protocolVersion: '2024-11-05', capabilities: { tools: {} } };
      }
      if (method === 'tools/list') return { tools: [] };
      return {};
    },
    async notify() {},
    async close() {},
  };

  try {
    await manager.connectServer('stdio-default', { command: 'npx', args: ['-y', 'pkg'] }, fakeTransport);
    await manager.connectServer(
      'stdio-override',
      { command: 'npx', args: ['-y', 'pkg'], timeoutMs: 10000, initTimeoutMs: 75000 },
      fakeTransport
    );
    assert.deepStrictEqual(seenInitTimeouts, [60000, 75000]);
  } finally {
    await manager.closeAll();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveCachedNpxBin prioritizes local mcp-bins, handles @latest, and rejects semver pins or traversal bins', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-mcp-bins-'));
  try {
    const nmDir = path.join(tmpDir, 'mcp-bins', 'node_modules');
    const cacheDir = path.join(tmpDir, 'npm-cache');

    const writePkg = (baseDir: string, pkgName: string, binField: string) => {
      const pkgDir = path.join(baseDir, ...pkgName.split('/'));
      fs.mkdirSync(path.join(pkgDir, 'dist'), { recursive: true });
      fs.writeFileSync(path.join(pkgDir, 'dist', 'index.js'), '// stub', 'utf8');
      fs.writeFileSync(path.join(pkgDir, 'package.json'), JSON.stringify({ name: pkgName, bin: binField }), 'utf8');
      return path.join(pkgDir, binField.replace(/^\.\//, ''));
    };

    const localFsBin = writePkg(nmDir, '@modelcontextprotocol/server-filesystem', './dist/index.js');
    writePkg(path.join(cacheDir, '_npx', 'hash1', 'node_modules'), '@modelcontextprotocol/server-filesystem', './dist/index.js');
    const cachedPlaywrightBin = writePkg(path.join(cacheDir, '_npx', 'hash2', 'node_modules'), '@playwright/mcp', './dist/index.js');
    writePkg(nmDir, '@evil/escape', '../../escape.js');

    const hitLocal = resolveCachedNpxBin('npx', ['-y', '@modelcontextprotocol/server-filesystem', '/ws'], {
      nodeModuleDirs: [nmDir],
      cacheDirs: [cacheDir],
      execPath: '/node',
    });
    assert.deepStrictEqual(hitLocal, { command: '/node', args: [localFsBin, '/ws'] });

    const hitLatest = resolveCachedNpxBin('npx', ['-y', '@playwright/mcp@latest'], {
      nodeModuleDirs: [nmDir],
      cacheDirs: [cacheDir],
      execPath: '/node',
    });
    assert.deepStrictEqual(hitLatest, { command: '/node', args: [cachedPlaywrightBin] });

    const pinned = resolveCachedNpxBin('npx', ['-y', '@modelcontextprotocol/server-filesystem@0.5.0'], {
      nodeModuleDirs: [nmDir],
      cacheDirs: [cacheDir],
      execPath: '/node',
    });
    assert.strictEqual(pinned, null);

    const traversal = resolveCachedNpxBin('npx', ['-y', '@evil/escape'], {
      nodeModuleDirs: [nmDir],
      cacheDirs: [cacheDir],
      execPath: '/node',
    });
    assert.strictEqual(traversal, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
