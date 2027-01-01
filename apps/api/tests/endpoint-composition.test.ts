// apps/api/tests/endpoint-composition.test.ts
// Verifies composable endpoint presets, -exclusions, lazy SaaS DB non-creation,
// dynamic extra endpoints, separate port listeners ("따로 열기"), /v1/endpoints introspection,
// CLI flag parsing, and enableApi/enableCockpit toggles.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import {
  BrainApiServer,
  ENDPOINT_PRESETS,
  loadExtraEndpointModules,
  parseApiCliArgs,
  parseMountSpecs,
  resolveEndpointSelection,
} from '../src/index.js';
import { closeAllSqliteDatabases } from 'ryuis-brain/runtime';

function httpReq(
  port: number,
  reqPath: string,
  options: { method?: string; headers?: Record<string, string>; body?: any } = {}
): Promise<{ status: number; json: any; raw: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: options.method || 'GET',
        headers: {
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers || {}),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {}
          resolve({ status: res.statusCode || 0, json, raw });
        });
      }
    );
    req.on('error', reject);
    if (options.body) req.write(JSON.stringify(options.body));
    req.end();
  });
}

function createMockRes() {
  let status = 200;
  let body = '';
  const headers: Record<string, string> = {};
  const res: any = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = String(v);
    },
    writeHead(code: number, hdrs: Record<string, string> = {}) {
      status = code;
      for (const [k, v] of Object.entries(hdrs)) headers[k.toLowerCase()] = String(v);
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
    },
  };
  return {
    res,
    getStatus: () => status,
    getJson: () => JSON.parse(body || '{}'),
  };
}

function createReq(method: string, urlPath: string): any {
  const stream: any = Readable.from([]);
  stream.method = method;
  stream.url = urlPath;
  stream.headers = { host: 'localhost:3847' };
  return stream;
}

async function run() {
  console.log('🧪 [Endpoint Composition] Testing presets, separate mounts, extra endpoints & toggles...\n');

  // 1. Preset & exclusion resolution
  assert.deepEqual(resolveEndpointSelection('local'), ENDPOINT_PRESETS.local);
  assert.ok(!resolveEndpointSelection('local').includes('saas'), 'local preset must exclude saas');
  assert.ok(resolveEndpointSelection('local').includes('deck'), 'default local API must mount Action Deck');
  assert.ok(resolveEndpointSelection('all').includes('deck'));
  assert.ok(!resolveEndpointSelection('saas').includes('deck'));
  assert.ok(!resolveEndpointSelection('local,-deck').includes('deck'));
  assert.ok(resolveEndpointSelection('all').includes('saas'), 'all preset must include saas');
  assert.ok(!resolveEndpointSelection('local,-desktop').includes('desktop'), '-desktop must exclude desktop');
  assert.ok(resolveEndpointSelection('yongyeon,saas').includes('dolls'));
  assert.ok(resolveEndpointSelection('yongyeon,saas').includes('saas'));
  assert.ok(!resolveEndpointSelection('yongyeon,saas').includes('desktop'));
  assert.ok(resolveEndpointSelection('local', { enableSaas: true }).includes('saas'));
  console.log('  ✅ 1. Presets, unions & -exclusions verified');

  // 2. Mount spec & CLI arg parsing
  const mounts = parseMountSpecs('saas:3100,openai:127.0.0.1:3101');
  assert.equal(mounts.length, 2);
  assert.deepEqual(mounts[0], { target: 'saas', port: 3100 });
  assert.deepEqual(mounts[1], { target: 'openai', host: '127.0.0.1', port: 3101 });
  assert.throws(() => parseMountSpecs('badspec'));

  const cliOpts = parseApiCliArgs([
    '--port=4050',
    '--host=127.0.0.1',
    '--endpoints=local,-rsi',
    '--saas',
    '--no-cockpit',
    '--mount=yongyeon:3201',
    '--extra-endpoint=./custom.mjs',
  ]);
  assert.equal(cliOpts.port, 4050);
  assert.equal(cliOpts.endpoints, 'local,-rsi');
  assert.equal(cliOpts.enableSaas, true);
  assert.equal(cliOpts.enableCockpit, false);
  assert.deepEqual(cliOpts.separateMounts, [{ target: 'yongyeon', port: 3201 }]);
  assert.deepEqual(cliOpts.extraEndpointPaths, ['./custom.mjs']);
  console.log('  ✅ 2. Mount specs & CLI arg parsing verified');

  // 3. Lazy SaaS DB non-creation on default `local` preset + /v1/endpoints auth enforcement
  const dataDir = process.env.BRAIN_DATA_DIR || os.tmpdir();
  const prevForce = process.env.BRAIN_FORCE_AUTH;
  const prevToken = process.env.BRAIN_SERVER_TOKEN;
  process.env.BRAIN_FORCE_AUTH = 'true';
  process.env.BRAIN_SERVER_TOKEN = 'composition-test-token-12345';

  const primary = new BrainApiServer({
    port: 0,
    host: '127.0.0.1',
    endpoints: 'local,-desktop',
    skipRuntimeInit: true,
  });

  // Dynamic inline registration & unregister check
  primary.registerEndpoint({
    name: 'custom-ping',
    description: 'Inline custom ping endpoint',
    prefixes: ['/v1/custom/ping'],
    handle: async (ctx) => {
      if (ctx.pathname === '/v1/custom/ping' && ctx.method === 'GET') {
        ctx.res.writeHead(200, { 'Content-Type': 'application/json' });
        ctx.res.end(JSON.stringify({ pong: true, source: 'inline' }));
        return true;
      }
      return false;
    },
  });

  await primary.start();
  try {
    // SaaS DBs must NOT be created when `saas` is disabled
    for (const dbName of ['tenants.db', 'agent_jobs.db', 'traces.db']) {
      assert.equal(
        fs.existsSync(path.join(dataDir, dbName)),
        false,
        `SaaS DB ${dbName} must NOT be opened on local preset`
      );
    }
    console.log('  ✅ 3. Lazy SaaS DB non-creation under local preset verified');

    // /v1/endpoints requires auth when auth is forced
    const unauthEp = await httpReq(primary.port, '/v1/endpoints');
    assert.equal(unauthEp.status, 401);

    const authHeaders = { 'x-brain-token': 'composition-test-token-12345' };
    const epRes = await httpReq(primary.port, '/v1/endpoints', { headers: authHeaders });
    assert.equal(epRes.status, 200);
    assert.ok(epRes.json.enabled.includes('sessions'));
    assert.ok(epRes.json.enabled.includes('deck'));
    assert.equal((await httpReq(primary.port, '/v1/deck/handlers')).status, 401);
    const deckHandlers = await httpReq(primary.port, '/v1/deck/handlers', { headers: authHeaders });
    assert.equal(deckHandlers.status, 200, 'default local listener must serve deck discovery');
    assert.ok(Array.isArray(deckHandlers.json.handlers));
    const deckActions = await httpReq(primary.port, '/v1/deck/actions', { headers: authHeaders });
    assert.equal(deckActions.status, 200);
    assert.ok(Array.isArray(deckActions.json.actions));

    assert.ok(!epRes.json.enabled.includes('desktop'), '-desktop must be disabled');
    assert.ok(!epRes.json.enabled.includes('saas'), 'saas must be disabled on primary');
    assert.ok(epRes.json.enabled.includes('custom-ping'));

    const pingRes = await httpReq(primary.port, '/v1/custom/ping', { headers: authHeaders });
    assert.equal(pingRes.status, 200);
    assert.equal(pingRes.json.pong, true);

    assert.equal(primary.unregisterEndpoint('custom-ping'), true);
    const pingAfter = await httpReq(primary.port, '/v1/custom/ping', { headers: authHeaders });
    assert.equal(pingAfter.status, 404);

    // Primary does NOT serve /v1/agent/status
    const saasOnPrimary = await httpReq(primary.port, '/v1/agent/status', { headers: authHeaders });
    assert.equal(saasOnPrimary.status, 404);

    // 4. Separate listener ("따로 열기") for SaaS on ephemeral port
    const saasDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-api-sep-saas-'));
    try {
      const saasChild = await primary.openSeparateEndpoint('saas', {
        port: 0,
        saas: { dataDir: saasDataDir, startWorker: false },
      });
      const saasStatus = await httpReq(saasChild.port, '/v1/agent/status', { headers: authHeaders });
      assert.equal(saasStatus.status, 200);
      assert.equal(saasStatus.json.success, true);

      const healthRes = await httpReq(primary.port, '/v1/health');
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.json.saasEnabled, false);
      assert.equal(healthRes.json.separateListeners.length, 1);
      assert.equal(healthRes.json.separateListeners[0].port, saasChild.port);
      console.log('  ✅ 4. Separate listener (openSeparateEndpoint saas:0) & /v1/health metadata verified');
    } finally {
      await primary.stopAsync();
      try {
        fs.rmSync(saasDataDir, { recursive: true, force: true });
      } catch {}
    }
  } finally {
    await primary.stopAsync().catch(() => {});
    if (prevForce === undefined) delete process.env.BRAIN_FORCE_AUTH;
    else process.env.BRAIN_FORCE_AUTH = prevForce;
    if (prevToken === undefined) delete process.env.BRAIN_SERVER_TOKEN;
    else process.env.BRAIN_SERVER_TOKEN = prevToken;
  }

  // 5. Dynamic extra endpoint module loading from disk (.mjs)
  const tmpPluginDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-api-extra-ep-'));
  const pluginFile = path.join(tmpPluginDir, 'extra.mjs');
  fs.writeFileSync(
    pluginFile,
    `export default {
      name: 'ext-hello',
      description: 'Dynamic ESM plugin endpoint',
      prefixes: ['/v1/ext/hello'],
      handle: async (ctx) => {
        if (ctx.pathname === '/v1/ext/hello' && ctx.method === 'GET') {
          ctx.res.writeHead(200, { 'Content-Type': 'application/json' });
          ctx.res.end(JSON.stringify({ ok: true, plugin: 'ext-hello' }));
          return true;
        }
        return false;
      }
    };`,
    'utf8'
  );
  try {
    const loaded = await loadExtraEndpointModules([pluginFile]);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].name, 'ext-hello');

    const srvExtra = new BrainApiServer({
      port: 0,
      endpoints: 'system',
      extraEndpointPaths: [pluginFile],
      skipRuntimeInit: true,
    });
    await srvExtra.start();
    try {
      const extRes = await httpReq(srvExtra.port, '/v1/ext/hello');
      assert.equal(extRes.status, 200);
      assert.equal(extRes.json.plugin, 'ext-hello');
    } finally {
      await srvExtra.stopAsync();
    }
    console.log('  ✅ 5. Dynamic extra endpoint module loader (.mjs) verified');
  } finally {
    fs.rmSync(tmpPluginDir, { recursive: true, force: true });
  }

  // 6. Independent enableApi & enableCockpit boundaries (migrated from gateway-web-toggles.test.ts)
  const apiOnlyServer = new BrainApiServer({
    port: 0,
    host: '127.0.0.1',
    enableApi: true,
    enableCockpit: false,
    skipRuntimeInit: true,
  });
  const rootRes = createMockRes();
  await apiOnlyServer.handleRequest(createReq('GET', '/'), rootRes.res);
  assert.equal(rootRes.getStatus(), 404);
  assert.equal(rootRes.getJson().code, 'COCKPIT_DISABLED');

  const healthRes1 = createMockRes();
  await apiOnlyServer.handleRequest(createReq('GET', '/v1/health'), healthRes1.res);
  assert.equal(healthRes1.getStatus(), 200);

  const cockpitOnlyServer = new BrainApiServer({
    port: 0,
    host: '127.0.0.1',
    enableApi: false,
    enableCockpit: true,
    skipRuntimeInit: true,
  });
  const openaiRes = createMockRes();
  await cockpitOnlyServer.handleRequest(createReq('POST', '/v1/chat/completions'), openaiRes.res);
  assert.equal(openaiRes.getStatus(), 404);
  assert.equal(openaiRes.getJson().code, 'API_DISABLED');

  const hookRes = createMockRes();
  await cockpitOnlyServer.handleRequest(createReq('POST', '/v1/hooks/test-hook'), hookRes.res);
  assert.equal(hookRes.getStatus(), 404);
  assert.equal(hookRes.getJson().code, 'API_DISABLED');

  const agentRes = createMockRes();
  await cockpitOnlyServer.handleRequest(createReq('GET', '/v1/agent/status'), agentRes.res);
  assert.equal(agentRes.getStatus(), 404);
  assert.equal(agentRes.getJson().code, 'API_DISABLED');

  const healthRes2 = createMockRes();
  await cockpitOnlyServer.handleRequest(createReq('GET', '/v1/health'), healthRes2.res);
  assert.equal(healthRes2.getStatus(), 200);
  console.log('  ✅ 6. Independent enableApi & enableCockpit boundaries verified');

  closeAllSqliteDatabases();
  console.log('\n🎉 [Endpoint Composition] All checks passed!');
}

run().catch((err) => {
  console.error('❌ endpoint-composition.test.ts failed:', err);
  closeAllSqliteDatabases();
  process.exit(1);
});
