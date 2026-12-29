// tests/gateway/gateway-web-toggles.test.ts
import '../../src/composition/bootstrap.js';
import assert from 'assert';
import { Readable } from 'stream';
import { test } from 'node:test';
import { resolveGatewayWebOptions } from '../../src/gateway.js';
import { BrainServer } from '../../src/server/server.js';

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
    getBody: () => body,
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

test('resolveGatewayWebOptions defaults to messenger-bots-only (both API and Cockpit disabled)', () => {
  const defaults = resolveGatewayWebOptions({}, () => undefined);
  assert.strictEqual(defaults.enableApi, false);
  assert.strictEqual(defaults.enableCockpit, false);

  const apiOnly = resolveGatewayWebOptions({ BRAIN_GATEWAY_API: 'true' }, () => undefined);
  assert.strictEqual(apiOnly.enableApi, true);
  assert.strictEqual(apiOnly.enableCockpit, false);

  const cockpitOnly = resolveGatewayWebOptions({}, (k) => (k === 'gateway.web.enableCockpit' ? true : undefined));
  assert.strictEqual(cockpitOnly.enableApi, false);
  assert.strictEqual(cockpitOnly.enableCockpit, true);

  const bothWithPort = resolveGatewayWebOptions(
    { BRAIN_GATEWAY_API: '1', BRAIN_GATEWAY_COCKPIT: 'true', BRAIN_GATEWAY_PORT: '4123' },
    () => undefined
  );
  assert.strictEqual(bothWithPort.enableApi, true);
  assert.strictEqual(bothWithPort.enableCockpit, true);
  assert.strictEqual(bothWithPort.port, 4123);
});

test('BrainServer enforces independent enableApi and enableCockpit boundaries', async () => {
  // 1. API-only mode (enableApi=true, enableCockpit=false)
  const apiOnlyServer = new BrainServer(0, '127.0.0.1', {
    enableApi: true,
    enableCockpit: false,
    skipRuntimeInit: true,
  });
  const rootRes = createMockRes();
  await apiOnlyServer.handleRequest(createReq('GET', '/'), rootRes.res);
  assert.strictEqual(rootRes.getStatus(), 404);
  assert.strictEqual(rootRes.getJson().code, 'COCKPIT_DISABLED');

  const healthRes1 = createMockRes();
  await apiOnlyServer.handleRequest(createReq('GET', '/v1/health'), healthRes1.res);
  assert.strictEqual(healthRes1.getStatus(), 200);

  // 2. Cockpit-only mode (enableApi=false, enableCockpit=true)
  const cockpitOnlyServer = new BrainServer(0, '127.0.0.1', {
    enableApi: false,
    enableCockpit: true,
    skipRuntimeInit: true,
  });
  const openaiRes = createMockRes();
  await cockpitOnlyServer.handleRequest(createReq('POST', '/v1/chat/completions'), openaiRes.res);
  assert.strictEqual(openaiRes.getStatus(), 404);
  assert.strictEqual(openaiRes.getJson().code, 'API_DISABLED');

  const hookRes = createMockRes();
  await cockpitOnlyServer.handleRequest(createReq('POST', '/v1/hooks/test-hook'), hookRes.res);
  assert.strictEqual(hookRes.getStatus(), 404);
  assert.strictEqual(hookRes.getJson().code, 'API_DISABLED');

  const healthRes2 = createMockRes();
  await cockpitOnlyServer.handleRequest(createReq('GET', '/v1/health'), healthRes2.res);
  assert.strictEqual(healthRes2.getStatus(), 200);
});
