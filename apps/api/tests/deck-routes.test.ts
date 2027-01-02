// apps/api/tests/deck-routes.test.ts
// Phase 4 Local API tests for /v1/deck/* endpoints (CRUD, invoke, approve/reject, bindings, HTTP status mapping).

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import url from 'url';
import { Readable } from 'stream';
import { test } from 'node:test';
import {
  ActionDeckService,
  ActionDeckStore,
  type DeckHandlerAdapter,
} from 'ryuis-brain/runtime';
import { handleDeckRoutes } from '../src/routes/deck-routes.js';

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
    writeHead(code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      if (hdrs) Object.assign(headers, hdrs);
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    end(chunk?: string | Buffer) {
      if (chunk) body += chunk.toString();
    },
  };
  return {
    res,
    getStatus: () => statusCode,
    getJson: () => (body ? JSON.parse(body) : null),
  };
}

async function callDeckApi(
  deck: ActionDeckService,
  method: string,
  reqUrl: string,
  body?: unknown
): Promise<{ handled: boolean; status: number; json: any }> {
  const parsed = url.parse(reqUrl, true);
  const req = createMockReq(method, reqUrl, body);
  const mock = createMockRes();
  const handled = await handleDeckRoutes(req, mock.res, parsed.pathname || '/', method, parsed, {
    actionDeck: deck,
  });
  return { handled, status: mock.getStatus(), json: mock.getJson() };
}

test('/v1/deck/* supports full CRUD, zero-LLM invoke, 202 approval flow, bindings, and strict error codes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-deck-api-'));
  const store = new ActionDeckStore(path.join(tmpDir, 'action_deck.db'));
  const deck = new ActionDeckService(store);
  let runs = 0;

  const sampleHandler: DeckHandlerAdapter = {
    descriptor: {
      id: 'builtin.read.api-test',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'API test handler',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      runs += 1;
      return { summary: `api-ok-${runs}`, data: { runs } };
    },
  };
  deck.registerHandler(sampleHandler);

  try {
    // 1. GET /v1/deck/handlers
    const hRes = await callDeckApi(deck, 'GET', '/v1/deck/handlers');
    assert.strictEqual(hRes.handled, true);
    assert.strictEqual(hRes.status, 200);
    assert.strictEqual(hRes.json.handlers.length, 1);

    // 1b. GET /v1/deck/apps filters out blocked shells/scripts fail-closed
    const mockAppsRes = await new Promise<{ status: number; json: any }>((resolve, reject) => {
      const req: any = { method: 'GET', url: '/v1/deck/apps?q=ch&limit=10', headers: {}, on: (e: string, fn: any) => { if (e === 'end') fn(); } };
      let body = '';
      const res: any = {
        statusCode: 200,
        headers: {} as Record<string, string>,
        writeHead(s: number, h?: Record<string, string>) { this.statusCode = s; if (h) Object.assign(this.headers, h); },
        setHeader(k: string, v: string) { this.headers[k] = v; },
        end(chunk?: string) { if (chunk) body += chunk; resolve({ status: this.statusCode, json: JSON.parse(body || '{}') }); },
      };
      const parsed = new URL(req.url, 'http://127.0.0.1');
      handleDeckRoutes(req, res, parsed.pathname, req.method, { pathname: parsed.pathname, query: Object.fromEntries(parsed.searchParams) } as any, {
        actionDeck: deck,
        findApps: async () => ({
          apps: [
            { name: 'Google Chrome', executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', source: 'registry' },
            { name: 'PowerShell', executablePath: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', source: 'system' },
            { name: 'Helper Script', executablePath: 'C:\\Tools\\run.bat', source: 'shortcut' },
          ],
        }),
      }).catch(reject);
    });
    assert.strictEqual(mockAppsRes.status, 200);
    assert.strictEqual(mockAppsRes.json.apps.length, 1);
    assert.strictEqual(mockAppsRes.json.apps[0].name, 'Google Chrome');

    // 2. POST /v1/deck/actions (422 on invalid input, 201 on valid)
    const badReg = await callDeckApi(deck, 'POST', '/v1/deck/actions', { slug: '' });
    assert.strictEqual(badReg.status, 422);
    assert.strictEqual(badReg.json.errorCode, 'INVALID_INPUT');

    const reg = await callDeckApi(deck, 'POST', '/v1/deck/actions', {
      slug: 'api-check',
      handlerId: 'builtin.read.api-test',
      display: { label: 'API Check' },
      approvalMode: 'always_confirm',
      enableImmediately: true,
    });
    assert.strictEqual(reg.status, 201);
    assert.strictEqual(reg.json.action.slug, 'api-check');
    const actionId = reg.json.action.id;

    // 3. POST /v1/deck/actions/:id/invocations -> 202 awaiting_approval
    const inv = await callDeckApi(deck, 'POST', `/v1/deck/actions/${actionId}/invocations`, {
      revision: 1,
      clientIdempotencyKey: 'key-api-1',
    });
    assert.strictEqual(inv.status, 202);
    assert.strictEqual(inv.json.invocation.status, 'awaiting_approval');
    assert.strictEqual(runs, 0);

    // 4. POST /v1/deck/invocations/:id/approve -> 200 succeeded
    const invId = inv.json.invocation.invocationId;
    const approved = await callDeckApi(deck, 'POST', `/v1/deck/invocations/${invId}/approve`, {});
    assert.strictEqual(approved.status, 200);
    assert.strictEqual(approved.json.invocation.status, 'succeeded');
    assert.strictEqual(runs, 1);

    // 5. Duplicate approve -> 409 INVALID_STATE_TRANSITION
    const dup = await callDeckApi(deck, 'POST', `/v1/deck/invocations/${invId}/approve`, {});
    assert.strictEqual(dup.status, 409);
    assert.strictEqual(dup.json.errorCode, 'INVALID_STATE_TRANSITION');

    // 6. Bindings CRUD
    const bind = await callDeckApi(deck, 'POST', '/v1/deck/bindings', {
      transport: 'slack',
      actorId: 'U12345',
      channelId: 'C999',
      allowedRole: 'operator',
    });
    assert.strictEqual(bind.status, 201);
    const bindingId = bind.json.binding.id;

    const listB = await callDeckApi(deck, 'GET', '/v1/deck/bindings');
    assert.strictEqual(listB.status, 200);
    assert.strictEqual(listB.json.bindings.length, 1);

    const delB = await callDeckApi(deck, 'DELETE', `/v1/deck/bindings/${bindingId}`);
    assert.strictEqual(delB.status, 200);
    assert.strictEqual(delB.json.revoked, true);

    // 7. DELETE /v1/deck/actions/:id revokes permanently -> subsequent invoke returns 409 ACTION_REVOKED
    const revoked = await callDeckApi(deck, 'DELETE', `/v1/deck/actions/${actionId}`);
    assert.strictEqual(revoked.status, 200);
    assert.strictEqual(revoked.json.action.state, 'revoked');

    const invAfterRevoke = await callDeckApi(deck, 'POST', `/v1/deck/actions/${actionId}/invocations`, {});
    assert.strictEqual(invAfterRevoke.status, 409);
    assert.strictEqual(invAfterRevoke.json.errorCode, 'ACTION_REVOKED');
  } finally {
    deck.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('/v1/deck/profiles CRUD, revision conflict, duplicate cell guard, Draft Assist & /v1/deck/events SSE stream', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-deck-api-sse-'));
  const store = new ActionDeckStore(path.join(tmpDir, 'action_deck.db'));
  const deck = new ActionDeckService(store);

  deck.registerHandler({
    descriptor: {
      id: 'builtin.read.system-status',
      version: '1.0.0',
      category: 'builtin.read',
      executionKind: 'direct',
      description: 'Read system status',
      riskTier: 1,
      defaultTimeoutMs: 5000,
    },
    async execute() {
      return { summary: 'healthy' };
    },
  });

  try {
    // 1. Register an action
    const reg = await callDeckApi(deck, 'POST', '/v1/deck/actions', {
      slug: 'sys-status',
      handlerId: 'builtin.read.system-status',
      display: { label: 'System Status' },
      enableImmediately: true,
    });
    assert.strictEqual(reg.status, 201);
    const actionId = reg.json.action.id;

    // 2. Duplicate tile cell coordinates -> 422 INVALID_INPUT
    const dupCell = await callDeckApi(deck, 'PUT', '/v1/deck/profiles/work-main', {
      label: 'Work Main',
      tiles: [
        { actionId, row: 0, col: 0 },
        { actionId, row: 0, col: 0 },
      ],
    });
    assert.strictEqual(dupCell.status, 422);
    assert.strictEqual(dupCell.json.errorCode, 'INVALID_INPUT');

    // 3. Create profile -> rev 1
    const created = await callDeckApi(deck, 'PUT', '/v1/deck/profiles/work-main', {
      label: 'Work Main',
      tiles: [{ actionId, row: 0, col: 0 }],
    });
    assert.strictEqual(created.status, 200);
    assert.strictEqual(created.json.profile.revision, 1);
    assert.strictEqual(created.json.profile.tiles.length, 1);

    // 4. Stale expectedRevision -> 409 REVISION_CONFLICT
    const stale = await callDeckApi(deck, 'PUT', '/v1/deck/profiles/work-main', {
      label: 'Work Main v2',
      expectedRevision: 99,
      tiles: [{ actionId, row: 0, col: 1 }],
    });
    assert.strictEqual(stale.status, 409);
    assert.strictEqual(stale.json.errorCode, 'REVISION_CONFLICT');

    // 5. Valid revision update -> rev 2
    const updated = await callDeckApi(deck, 'PUT', '/v1/deck/profiles/work-main', {
      label: 'Work Main v2',
      expectedRevision: 1,
      tiles: [{ actionId, row: 0, col: 1 }],
    });
    assert.strictEqual(updated.status, 200);
    assert.strictEqual(updated.json.profile.revision, 2);

    const listP = await callDeckApi(deck, 'GET', '/v1/deck/profiles');
    assert.strictEqual(listP.status, 200);
    assert.strictEqual(listP.json.profiles.length, 1);

    // 6. Read-only Draft Assist -> 200 with diff, 0 DB mutations
    const assist = await callDeckApi(deck, 'POST', '/v1/deck/action-drafts/assist', {
      prompt: 'Check system status',
    });
    assert.strictEqual(assist.status, 200);
    assert.strictEqual(assist.json.readOnly, true);
    assert.strictEqual(assist.json.draft.handlerId, 'builtin.read.system-status');

    // 7. GET /v1/deck/events SSE streams initial snapshot + live invocation_updated event
    const sseChunks: string[] = [];
    const closeListeners: Array<() => void> = [];
    const sseReq: any = {
      method: 'GET',
      url: '/v1/deck/events',
      headers: {},
      on(ev: string, fn: () => void) {
        if (ev === 'close') closeListeners.push(fn);
      },
    };
    let sseStatus = 0;
    const sseHeaders: Record<string, string> = {};
    const sseRes: any = {
      writableEnded: false,
      destroyed: false,
      writeHead(code: number, hdrs: Record<string, string>) {
        sseStatus = code;
        Object.assign(sseHeaders, hdrs);
      },
      write(chunk: string) {
        sseChunks.push(chunk);
        return true;
      },
      on() {},
    };
    const sseParsed = url.parse('/v1/deck/events', true);
    const sseHandled = await handleDeckRoutes(sseReq, sseRes, '/v1/deck/events', 'GET', sseParsed, {
      actionDeck: deck,
    });
    assert.strictEqual(sseHandled, true);
    assert.strictEqual(sseStatus, 200);
    assert.ok(String(sseHeaders['Content-Type']).includes('text/event-stream'));
    assert.ok(sseChunks.some((c) => c.includes('event: snapshot')));

    // Trigger an invocation -> should push invocation_updated to SSE stream
    const inv = await callDeckApi(deck, 'POST', `/v1/deck/actions/${actionId}/invocations`, {});
    assert.strictEqual(inv.status, 200);
    assert.ok(sseChunks.some((c) => c.includes('event: invocation_updated')));

    // Cleanup SSE subscription
    for (const fn of closeListeners) fn();

    // 8. Sequence CRUD + Run via /v1/deck/sequences
    const seqPut = await callDeckApi(deck, 'PUT', '/v1/deck/sequences/daily-ops', {
      label: 'Daily Ops',
      steps: [{ actionId, label: 'Health' }],
    });
    assert.strictEqual(seqPut.status, 200);
    assert.strictEqual(seqPut.json.sequence.revision, 1);

    const seqList = await callDeckApi(deck, 'GET', '/v1/deck/sequences');
    assert.strictEqual(seqList.status, 200);
    assert.strictEqual(seqList.json.sequences.length, 1);

    const seqRun = await callDeckApi(deck, 'POST', '/v1/deck/sequences/daily-ops/runs', {
      clientIdempotencyKey: 'api-seq-1',
    });
    assert.strictEqual(seqRun.status, 200);
    assert.strictEqual(seqRun.json.run.status, 'succeeded');
    assert.strictEqual(seqRun.json.run.steps.length, 1);

    const seqDel = await callDeckApi(deck, 'DELETE', '/v1/deck/sequences/daily-ops');
    assert.strictEqual(seqDel.status, 200);
    assert.strictEqual(seqDel.json.deleted, true);

    // 9. Delete profile
    const delP = await callDeckApi(deck, 'DELETE', '/v1/deck/profiles/work-main');
    assert.strictEqual(delP.status, 200);
    assert.strictEqual(delP.json.deleted, true);
  } finally {
    deck.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
