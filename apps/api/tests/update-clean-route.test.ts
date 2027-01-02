// apps/api/tests/update-clean-route.test.ts
// Route tests for POST /v1/system/update/clean confirmation gate and dry-run preview.

import assert from 'node:assert/strict';
import url from 'node:url';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { handleSystemRoutes } from '../src/routes/system-routes.js';

function createMockReq(method: string, reqUrl: string, body?: unknown): any {
  const payload = body !== undefined ? JSON.stringify(body) : '';
  const stream = Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []);
  (stream as any).method = method;
  (stream as any).url = reqUrl;
  (stream as any).headers = { 'content-type': 'application/json' };
  return stream;
}

function createMockRes() {
  let statusCode = 200;
  let body = '';
  const headers: Record<string, string> = {};
  const res: any = {
    writableEnded: false,
    destroyed: false,
    writeHead(code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      if (hdrs) Object.assign(headers, hdrs);
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    once() {},
    removeListener() {},
    end(chunk?: string | Buffer) {
      if (chunk) body += chunk.toString();
      this.writableEnded = true;
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getJson: () => (body ? JSON.parse(body) : null),
  };
}

async function callSystem(method: string, reqUrl: string, body?: unknown) {
  const parsed = url.parse(reqUrl, true);
  const req = createMockReq(method, reqUrl, body);
  const mock = createMockRes();
  const handled = await handleSystemRoutes(req, mock.res, parsed.pathname || '/', method, parsed);
  return { handled, status: mock.getStatus(), json: mock.getJson() };
}

test('POST /v1/system/update/clean requires explicit confirm: true', async () => {
  const r = await callSystem('POST', '/v1/system/update/clean', {});
  assert.equal(r.handled, true);
  assert.equal(r.status, 400);
  assert.equal(r.json.success, false);
  assert.equal(r.json.clean, true);
  assert.equal(r.json.confirmationRequired, true);
  assert.equal(r.json.code, 'CONFIRMATION_REQUIRED');
  assert.ok(typeof r.json.targetCodePath === 'string' && r.json.targetCodePath.length > 0);
  assert.ok(r.json.preservedPaths?.userHome);
  assert.ok(r.json.preservedPaths?.dataDir);
});

test('POST /v1/system/update/clean supports dryRun preview without deleting code', async () => {
  const r = await callSystem('POST', '/v1/system/update/clean', { dryRun: true });
  assert.equal(r.handled, true);
  assert.equal(r.status, 200);
  assert.equal(r.json.success, true);
  assert.equal(r.json.clean, true);
  assert.equal(r.json.dryRun, true);
  assert.ok(Array.isArray(r.json.steps) && r.json.steps.length > 0);
  assert.ok(r.json.preservedPaths?.userHome);
  assert.ok(r.json.preservedPaths?.dataDir);
});
