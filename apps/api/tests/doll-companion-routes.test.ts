// apps/api/tests/doll-companion-routes.test.ts
// Phase 2 API tests for /v1/dolls/companion*, /v1/sessions/:id/incognito, and per-turn incognito flag.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import url from 'node:url';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { config, DEFAULT_COMPANION_CONFIG, dollManager, stateManager, updateCompanionConfig } from 'ryuis-brain/runtime';
import { handleDollRoutes } from '../src/routes/doll-routes.js';
import { handleSessionRoutes } from '../src/routes/session-routes.js';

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

async function callDoll(method: string, reqUrl: string, body?: unknown) {
  const parsed = url.parse(reqUrl, true);
  const req = createMockReq(method, reqUrl, body);
  const mock = createMockRes();
  const handled = await handleDollRoutes(req, mock.res, parsed.pathname || '/', method, parsed);
  return { handled, status: mock.getStatus(), json: mock.getJson() };
}

async function callSession(method: string, reqUrl: string, body?: unknown) {
  const parsed = url.parse(reqUrl, true);
  const req = createMockReq(method, reqUrl, body);
  const mock = createMockRes();
  const handled = await handleSessionRoutes(req, mock.res, parsed.pathname || '/', method, parsed);
  return { handled, status: mock.getStatus(), json: mock.getJson() };
}

test('GET/PUT /v1/dolls/companion, memory-drawer, live-instruction, and /v1/sessions/:id/incognito', async () => {
  const settingsPath = config.getSettingsFilePath();
  const hadSettingsFile = fs.existsSync(settingsPath);
  const prevSettingsRaw = hadSettingsFile ? fs.readFileSync(settingsPath, 'utf8') : null;
  const sessionId = `companion-api-test-${Date.now()}`;
  try {
    config.unsetRuntime('companion');
    updateCompanionConfig(DEFAULT_COMPANION_CONFIG, { persist: false });

    const get1 = await callDoll('GET', '/v1/dolls/companion');
    assert.equal(get1.handled, true);
    assert.equal(get1.status, 200);
    assert.equal(get1.json.success, true);
    assert.equal(get1.json.config.enabled, false);
    assert.equal(get1.json.config.openingStyle, 'warm');

    const putBad = await callDoll('PUT', '/v1/dolls/companion', { openingStyle: 'loud' });
    assert.equal(putBad.status, 400);
    assert.equal(putBad.json.success, false);

    const putOk = await callDoll('PUT', '/v1/dolls/companion', {
      enabled: true,
      openingStyle: 'playful',
      collapseToolLogsInUi: false,
    });
    assert.equal(putOk.status, 200);
    assert.equal(putOk.json.config.enabled, true);
    assert.equal(putOk.json.config.openingStyle, 'playful');
    assert.equal(putOk.json.config.collapseToolLogsInUi, false);

    const drawer = await callDoll('GET', '/v1/dolls/companion/memory-drawer');
    assert.equal(drawer.status, 200);
    assert.equal(drawer.json.success, true);
    assert.ok(Array.isArray(drawer.json.drawer.beliefs));
    assert.ok(Array.isArray(drawer.json.drawer.intentions));
    assert.ok(Array.isArray(drawer.json.drawer.recentJournal));
    assert.ok(Array.isArray(drawer.json.drawer.experienceCandidates));

    const liveInstr = await callDoll('GET', '/v1/dolls/companion/live-instruction?base=TestBase');
    assert.equal(liveInstr.status, 200);
    assert.equal(liveInstr.json.success, true);
    assert.ok(String(liveInstr.json.systemInstruction).includes('TestBase'));

    // Session incognito endpoint
    const badInc = await callSession('POST', `/v1/sessions/${sessionId}/incognito`, { enabled: 'yes' });
    assert.equal(badInc.status, 400);

    const incOn = await callSession('POST', `/v1/sessions/${sessionId}/incognito`, { enabled: true });
    assert.equal(incOn.status, 200);
    assert.equal(incOn.json.incognito, true);
    assert.equal(incOn.json.companionState.incognito, true);

    const getSess = await callSession('GET', `/v1/sessions/${sessionId}`);
    assert.equal(getSess.status, 200);
    assert.equal(getSess.json.incognito, true);

    const incOff = await callSession('POST', `/v1/sessions/${sessionId}/incognito`, { enabled: false });
    assert.equal(incOff.status, 200);
    assert.equal(incOff.json.incognito, false);

    // Autonomy policy API (mock dollManager methods so live user DB is never mutated)
    const origSnap = dollManager.getStatusSnapshot;
    const origUpdate = dollManager.updateAutonomyPolicy;
    const fakeGenome: any = {
      id: 'aria-api-test',
      anchor: { name: 'Aria' },
      autonomy: {
        heartbeatIntervalMinutes: 30,
        quietHoursEnabled: false,
        quietHours: { start: 23, end: 8 },
        maxDailyAutonomousRuns: 6,
        dailyTokenBudget: 120000,
        maxUnansweredPings: 2,
        timezone: null,
        allowedTools: [],
      },
    };
    (dollManager as any).getStatusSnapshot = () => ({ genome: fakeGenome, mounted: true });
    (dollManager as any).updateAutonomyPolicy = (patch: any) => {
      if (typeof patch.dailyTokenBudget === 'number' && patch.dailyTokenBudget < 0) {
        throw new Error("Autonomy 'dailyTokenBudget' must be an integer between 0 and 50000000.");
      }
      fakeGenome.autonomy = { ...fakeGenome.autonomy, ...patch };
      return fakeGenome;
    };
    try {
      const autoGet = await callDoll('GET', '/v1/dolls/autonomy');
      assert.equal(autoGet.status, 200);
      assert.equal(autoGet.json.autonomy.dailyTokenBudget, 120000);
      assert.equal(autoGet.json.autonomy.quietHoursEnabled, false);

      const autoPut = await callDoll('PUT', '/v1/dolls/autonomy', { dailyTokenBudget: 0, maxDailyAutonomousRuns: 0, quietHoursEnabled: false });
      assert.equal(autoPut.status, 200);
      assert.equal(autoPut.json.autonomy.dailyTokenBudget, 0);
      assert.equal(autoPut.json.autonomy.maxDailyAutonomousRuns, 0);

      const autoBad = await callDoll('PUT', '/v1/dolls/autonomy', { dailyTokenBudget: -10 });
      assert.equal(autoBad.status, 400);
    } finally {
      (dollManager as any).getStatusSnapshot = origSnap;
      (dollManager as any).updateAutonomyPolicy = origUpdate;
    }
  } finally {
    config.unsetRuntime('companion');
    if (hadSettingsFile && prevSettingsRaw !== null) {
      fs.writeFileSync(settingsPath, prevSettingsRaw, 'utf8');
    } else if (!hadSettingsFile && fs.existsSync(settingsPath)) {
      fs.rmSync(settingsPath, { force: true });
    }
    config.reloadSettings();
    try { stateManager.deleteSession(sessionId); } catch {}
  }
});
