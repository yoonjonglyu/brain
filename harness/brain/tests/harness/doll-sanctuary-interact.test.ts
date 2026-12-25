// tests/harness/doll-sanctuary-interact.test.ts
// Verifies POST /v1/dolls/interact contract, idempotency, cooldown, daily caps, journal writes,
// and conservative System 1 ping suppression in DollHeartbeatEngine.

import assert from 'assert';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import url from 'url';
import dollManager, { DollManager, SANCTUARY_DAILY_CAPS } from '../../src/modules/dolls/index.js';
import { handleDollRoutes } from '../../src/server/routes/doll-routes.js';
import { createDecisionEngine } from '../../src/models/decision/index.js';

process.env.BRAIN_TEST_RUN = '1';

function createMockReq(method: string, reqPath: string, body?: unknown): http.IncomingMessage {
  const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : Buffer.alloc(0);
  const stream = Readable.from(payload.length > 0 ? [payload] : []);
  const req = stream as unknown as http.IncomingMessage;
  req.method = method;
  req.url = reqPath;
  req.headers = {
    'content-type': 'application/json',
    'content-length': String(payload.length),
  };
  return req;
}

function createMockRes() {
  let statusCode = 0;
  let rawBody = '';
  const res = {
    writeHead(code: number) {
      statusCode = code;
      return res;
    },
    end(chunk?: string) {
      if (chunk) rawBody += String(chunk);
    },
  } as unknown as http.ServerResponse;
  return {
    res,
    get status() {
      return statusCode;
    },
    json() {
      return JSON.parse(rawBody || '{}');
    },
  };
}

async function runTests() {
  console.log('🧪 [Doll Sanctuary Interact Suite] Verifying /v1/dolls/interact & Decision Gate...\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-doll-sanctuary-'));
  const prevDataDir = process.env.BRAIN_DATA_DIR;
  process.env.BRAIN_DATA_DIR = tmpDir;

  try {
    // 1. Direct DollManager checks (idempotency, cooldown, daily caps, journal, budget isolation)
    const mgr = new DollManager(path.join(tmpDir, 'sanctuary.db'));
    try {
      mgr.initDefaultDoll({ name: 'Aria' });
      const baseTime = new Date('2026-12-25T10:00:00.000Z');
      const state0 = mgr.store.getState('aria', baseTime);
      const runs0 = state0.dailyRunsUsed;
      const tokens0 = state0.dailyTokensUsed;

      // Craft relic writes journal & applies bounded deltas
      const r1 = mgr.recordSanctuaryInteraction(
        { event: 'craft_relic', sourceId: 'yy-craft-1', summary: '용연의 청옥 쪽지 제작' },
        { now: baseTime, cooldownMs: 10_000 }
      );
      assert.strictEqual(r1.applied, true);
      assert.strictEqual(r1.deduplicated, false);
      assert.ok(r1.journalEntry && r1.journalEntry.kind === 'craft');
      assert.strictEqual(r1.state.dailyRunsUsed, runs0, 'Sanctuary events must not consume autonomous runs');
      assert.strictEqual(r1.state.dailyTokensUsed, tokens0, 'Sanctuary events must not consume autonomous tokens');

      // Duplicate sourceId -> idempotent skip
      const rDup = mgr.recordSanctuaryInteraction(
        { event: 'craft_relic', sourceId: 'yy-craft-1', summary: 'duplicate' },
        { now: new Date(baseTime.getTime() + 60_000), cooldownMs: 10_000 }
      );
      assert.strictEqual(rDup.applied, false);
      assert.strictEqual(rDup.deduplicated, true);
      assert.strictEqual(rDup.skippedReason, 'duplicate_source_id');

      // Per-event cooldown enforcement
      const rCool = mgr.recordSanctuaryInteraction(
        { event: 'craft_relic', sourceId: 'yy-craft-2' },
        { now: new Date(baseTime.getTime() + 2_000), cooldownMs: 10_000 }
      );
      assert.strictEqual(rCool.applied, false);
      assert.strictEqual(rCool.skippedReason, 'cooldown_active');

      // Daily cap clamping across many events
      let totalAttach = Math.abs(r1.deltas.attachment);
      for (let i = 0; i < 10; i++) {
        const res = mgr.recordSanctuaryInteraction(
          { event: 'emote', sourceId: `yy-emote-${i}` },
          { now: new Date(baseTime.getTime() + (i + 1) * 30_000), cooldownMs: 10_000 }
        );
        totalAttach += Math.abs(res.deltas.attachment);
      }
      assert.ok(
        totalAttach <= SANCTUARY_DAILY_CAPS.attachmentAbs,
        `Attachment delta ${totalAttach} must stay <= ${SANCTUARY_DAILY_CAPS.attachmentAbs}`
      );
      console.log('  ✅ 1. Idempotency, cooldown, journal write & daily caps verified');

      // 2. Conservative System 1 ping suppression in DollHeartbeatEngine
      const suppressEngine = createDecisionEngine({
        smallLlm: { completeJson: async () => JSON.stringify({ value: false, confidence: 0.92 }) },
      });
      let dispatchedCount = 0;
      const hbSuppressed = await mgr.heartbeat.tickIfDueAsync({
        force: true,
        now: new Date('2026-12-25T05:00:00.000Z'), // 14:00 KST (outside quiet hours)
        decisionEngine: suppressEngine,
        runner: {
          run: async () => ({
            output: JSON.stringify({
              summary: 'Checked sanctuary notes quietly.',
              shareWithUser: true,
              shareMessage: 'Want to hear a small update?',
              outcome: 'complete',
            }),
            stats: { tokens: 120 },
          }),
        },
        dispatcher: async () => {
          dispatchedCount++;
          return true;
        },
      });
      assert.strictEqual(hbSuppressed.executed, true);
      assert.strictEqual(hbSuppressed.sharedWithUser, false);
      assert.strictEqual(dispatchedCount, 0, 'High-confidence System 1 false must suppress noisy ping');
      console.log('  ✅ 2. Heartbeat conservative System 1 ping suppression verified');
    } finally {
      mgr.store.close();
    }

    // 3. HTTP route POST /v1/dolls/interact validation & redaction
    dollManager.store.close();
    dollManager.initDefaultDoll({ name: 'Aria' });
    const badEvent = createMockRes();
    await handleDollRoutes(
      createMockReq('POST', '/v1/dolls/interact', { event: 'delete_everything', sourceId: 's1' }),
      badEvent.res,
      '/v1/dolls/interact',
      'POST',
      url.parse('/v1/dolls/interact', true)
    );
    assert.strictEqual(badEvent.status, 400);

    const missingSrc = createMockRes();
    await handleDollRoutes(
      createMockReq('POST', '/v1/dolls/interact', { event: 'rest', sourceId: '' }),
      missingSrc.res,
      '/v1/dolls/interact',
      'POST',
      url.parse('/v1/dolls/interact', true)
    );
    assert.strictEqual(missingSrc.status, 400);

    const okRoute = createMockRes();
    await handleDollRoutes(
      createMockReq('POST', '/v1/dolls/interact', {
        event: 'rollout_feedback',
        sourceId: 'yy-rollout-trace-1',
        summary: 'Completed with sk-secretvalue12345 redacted',
      }),
      okRoute.res,
      '/v1/dolls/interact',
      'POST',
      url.parse('/v1/dolls/interact', true)
    );
    assert.strictEqual(okRoute.status, 200);
    const body = okRoute.json();
    assert.strictEqual(body.success, true);
    assert.strictEqual(body.applied, true);
    assert.ok(body.journalEntry?.summary?.includes('[REDACTED]'), 'Secrets in summary must be redacted');
    assert.ok(!body.journalEntry?.summary?.includes('sk-secretvalue12345'));
    console.log('  ✅ 3. POST /v1/dolls/interact route validation & secret redaction verified\n');
    console.log('🎉 [Doll Sanctuary Interact Suite] All checks passed!');
  } finally {
    dollManager.store.close();
    if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = prevDataDir;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
