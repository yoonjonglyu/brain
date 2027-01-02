// apps/yongyeon/tests/work-phase2.test.mjs
// Phase 2B (Track B — Work Domain 고도화) verification:
// Agent Capability Matrix, Audit Timeline Filters, Bidirectional Handover Sync + /mobile PWA,
// DB-persisted Work Whiteboard (with 1-time legacy migration), Focus Session Report, and restart persistence.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createYongyeonServer } from '../src/server/http-server.js';

function makeTmpDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-work-p2-'));
  return { dir, dbPath: path.join(dir, 'world.db') };
}

async function startTestServer(dbPath) {
  const app = createYongyeonServer({
    dbPath,
    port: 0,
    enableBrainBridge: false,
    syncIntervalMs: 0,
    ambientIntervalMs: 0,
    enableEventStream: false,
  });
  const { port } = await app.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  return { app, baseUrl, port };
}

async function apiJson(baseUrl, urlPath, { method = 'GET', body } = {}) {
  const opts = {
    method,
    headers: {},
  };
  if (method !== 'GET' && method !== 'HEAD') {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body ?? {});
  }
  const res = await fetch(`${baseUrl}${urlPath}`, opts);
  const data = await res.json();
  return { status: res.status, data };
}

function openSseClient(port, urlPath) {
  const events = [];
  let buffer = '';
  let req;
  const ready = new Promise((resolve, reject) => {
    req = http.get(
      { host: '127.0.0.1', port, path: urlPath, headers: { Accept: 'text/event-stream' } },
      (res) => {
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buffer += chunk;
          let idx;
          while ((idx = buffer.indexOf('\n\n')) !== -1) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            let event = 'message';
            const dataLines = [];
            for (const line of block.split('\n')) {
              if (line.startsWith('event:')) event = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            if (dataLines.length) {
              try {
                events.push({ event, data: JSON.parse(dataLines.join('\n')) });
              } catch {
                events.push({ event, data: dataLines.join('\n') });
              }
            }
          }
        });
        resolve();
      },
    );
    req.on('error', reject);
  });

  return {
    events,
    ready,
    close: () => {
      try { req?.destroy(); } catch {}
    },
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('Work Phase 2B: Agent Capability Matrix with permissions, visuals, task counts, and filters', async (t) => {
  const { dir, dbPath } = makeTmpDb();
  const { app, baseUrl } = await startTestServer(dbPath);
  t.after(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // Register a courtyard peer with custom capabilities
  const regRes = await apiJson(baseUrl, '/api/world/peers/register', {
    method: 'POST',
    body: {
      botId: 'reviewer_ext',
      name: 'Reviewer Ext',
      role: 'reviewer',
      adapter: 'mcp-http',
      trustScope: 'courtyard',
      capabilities: ['code', 'review'],
    },
  });
  assert.equal(regRes.status, 201);
  assert.equal(regRes.data.ok, true);

  // Register a second hideout peer so matrix filters prove exclusion
  const reg2Res = await apiJson(baseUrl, '/api/world/peers/register', {
    method: 'POST',
    body: {
      botId: 'builder_local',
      name: 'Builder Local',
      role: 'builder',
      adapter: 'mcp-http',
      trustScope: 'hideout',
      capabilities: ['code', 'build'],
    },
  });
  assert.equal(reg2Res.status, 201);
  assert.equal(reg2Res.data.ok, true);

  // Set permission tier on peer
  const permRes = await apiJson(baseUrl, '/api/world/company/bots/reviewer_ext/permission', {
    method: 'PUT',
    body: { tier: 'full_access', note: 'test elevation' },
  });
  assert.equal(permRes.status, 200);

  // Create a WorkItem assigned to reviewer_ext
  const itemRes = await apiJson(baseUrl, '/api/work/items', {
    method: 'POST',
    body: {
      source: 'quest',
      title: 'Audit courtyard API',
      assigneeId: 'reviewer_ext',
      zoneId: 'courtyard',
    },
  });
  assert.equal(itemRes.status, 201);

  // Request an active handover on reviewer_ext
  const hoRes = await apiJson(baseUrl, '/api/work/handovers', {
    method: 'POST',
    body: {
      botId: 'reviewer_ext',
      reason: '2fa',
      summary: 'Need OTP approval',
    },
  });
  assert.equal(hoRes.status, 201);

  // Full matrix
  const fullRes = await apiJson(baseUrl, '/api/work/agents/matrix');
  assert.equal(fullRes.status, 200);
  assert.equal(fullRes.data.ok, true);
  const { matrix } = fullRes.data;
  assert.ok(matrix.total >= 2);
  assert.ok(Array.isArray(matrix.capabilityIndex.review));
  assert.ok(matrix.capabilityIndex.review.includes('reviewer_ext'));
  assert.ok(matrix.tierSummary.full_access >= 1);

  const ext = matrix.agents.find((a) => a.id === 'reviewer_ext');
  assert.ok(ext);
  assert.equal(ext.permissionTier, 'full_access');
  assert.equal(ext.trustScope, 'courtyard');
  assert.equal(ext.activeTasksCount, 1);
  assert.equal(ext.activeHandoversCount, 1);
  assert.ok(ext.visual && typeof ext.visual === 'object');

  // Filters: capability, permissionTier, scope
  const capRes = await apiJson(baseUrl, '/api/work/agents/matrix?capability=review');
  assert.equal(capRes.status, 200);
  assert.deepEqual(capRes.data.matrix.agents.map((a) => a.id), ['reviewer_ext']);

  const tierRes = await apiJson(baseUrl, '/api/work/agents/matrix?permissionTier=full_access');
  assert.equal(tierRes.status, 200);
  assert.ok(tierRes.data.matrix.agents.every((a) => a.permissionTier === 'full_access'));
  assert.ok(tierRes.data.matrix.agents.some((a) => a.id === 'reviewer_ext'));

  const scopeRes = await apiJson(baseUrl, '/api/work/agents/matrix?scope=courtyard');
  assert.equal(scopeRes.status, 200);
  assert.ok(scopeRes.data.matrix.agents.every((a) => a.trustScope === 'courtyard'));
  assert.ok(scopeRes.data.matrix.agents.some((a) => a.id === 'reviewer_ext'));
});

test('Work Phase 2B: Audit Timeline multi-dimensional filters and summary counts', async (t) => {
  const { dir, dbPath } = makeTmpDb();
  const { app, baseUrl } = await startTestServer(dbPath);
  t.after(async () => {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // Generate diverse audit rows across bots, tiers, actions, and phases
  await apiJson(baseUrl, '/api/world/company/bots/bot_alpha/permission', {
    method: 'PUT',
    body: { tier: 'read_only' },
  });
  await apiJson(baseUrl, '/api/world/company/bots/bot_beta/permission', {
    method: 'PUT',
    body: { tier: 'full_access' },
  });

  // Trigger a denied audit row on read_only bot
  const deniedRun = await app.companyService.runWithPreAudit({
    botId: 'bot_alpha',
    action: 'shell:mutate',
    kind: 'mutate',
    inputSummary: 'write file',
    executor: async () => 'should not run',
  });
  assert.equal(deniedRun.ok, false);
  assert.equal(deniedRun.denied, true);

  // Trigger a completed audit row on full_access bot
  const okRun = await app.companyService.runWithPreAudit({
    botId: 'bot_beta',
    action: 'shell:inspect',
    kind: 'tool_call',
    inputSummary: 'inspect logs',
    executor: async () => 'inspected ok',
  });
  assert.equal(okRun.ok, true);

  const allRes = await apiJson(baseUrl, '/api/work/audit');
  assert.equal(allRes.status, 200);
  assert.equal(allRes.data.ok, true);
  assert.ok(allRes.data.total >= 4);
  assert.ok(allRes.data.summary.byPhase.completed >= 3);
  assert.ok(allRes.data.summary.byPhase.denied >= 1);
  assert.ok(allRes.data.summary.byTier.read_only >= 1);
  assert.ok(allRes.data.summary.byTier.full_access >= 1);

  const botRes = await apiJson(baseUrl, '/api/work/audit?botId=bot_alpha&phase=denied');
  assert.equal(botRes.status, 200);
  assert.equal(botRes.data.total, 1);
  assert.equal(botRes.data.entries[0].action, 'shell:mutate');
  assert.equal(botRes.data.entries[0].phase, 'denied');

  const actionRes = await apiJson(baseUrl, '/api/work/audit?action=shell:');
  assert.equal(actionRes.status, 200);
  assert.equal(actionRes.data.total, 2);

  const tierRes = await apiJson(baseUrl, '/api/work/audit?permissionTier=full_access&action=inspect');
  assert.equal(tierRes.status, 200);
  assert.equal(tierRes.data.total, 1);
  assert.equal(tierRes.data.entries[0].botId, 'bot_beta');

  // Time window filter (future since -> 0 rows)
  const futureRes = await apiJson(baseUrl, '/api/work/audit?since=2099-01-01T00:00:00.000Z');
  assert.equal(futureRes.status, 200);
  assert.equal(futureRes.data.total, 0);

  const pastUntilRes = await apiJson(baseUrl, '/api/work/audit?until=2000-01-01T00:00:00.000Z');
  assert.equal(pastUntilRes.status, 200);
  assert.equal(pastUntilRes.data.total, 0);
});

test('Work Phase 2B: Bidirectional Handover sync over /api/events?scope=work and /mobile PWA', async (t) => {
  const { dir, dbPath } = makeTmpDb();
  const { app, baseUrl, port } = await startTestServer(dbPath);
  const workSse = openSseClient(port, '/api/events?scope=work');
  const playSse = openSseClient(port, '/api/events?scope=play');

  t.after(async () => {
    workSse.close();
    playSse.close();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await Promise.all([workSse.ready, playSse.ready]);
  await wait(40);

  // Request handover
  const reqRes = await apiJson(baseUrl, '/api/work/handovers', {
    method: 'POST',
    body: {
      botId: 'aria',
      reason: 'captcha',
      summary: 'Solve CAPTCHA on portal',
      targetUrl: 'https://example.com/login',
    },
  });
  assert.equal(reqRes.status, 201);
  assert.equal(reqRes.data.ok, true);
  const handoverId = reqRes.data.handover.id;

  const listActive1 = await apiJson(baseUrl, '/api/work/handovers?activeOnly=1');
  assert.equal(listActive1.status, 200);
  assert.ok(listActive1.data.handovers.some((h) => h.id === handoverId));

  // Release handover
  const relRes = await apiJson(baseUrl, `/api/work/handovers/${encodeURIComponent(handoverId)}/release`, {
    method: 'POST',
    body: { actorId: 'user', note: 'Done on mobile' },
  });
  assert.equal(relRes.status, 200);
  assert.equal(relRes.data.ok, true);

  const listActive2 = await apiJson(baseUrl, '/api/work/handovers?activeOnly=1');
  assert.equal(listActive2.status, 200);
  assert.ok(!listActive2.data.handovers.some((h) => h.id === handoverId));

  await wait(80);

  const workEventTypes = workSse.events
    .filter((e) => e.event === 'work.event')
    .map((e) => e.data?.type);
  assert.ok(workEventTypes.includes('work.handover.requested'));
  assert.ok(workEventTypes.includes('work.handover.released'));

  // Play scope MUST NOT receive work.event handover payloads
  const playHandoverLeak = playSse.events.filter(
    (e) => e.event === 'work.event' || e.data?.type === 'work.handover.released',
  );
  assert.equal(playHandoverLeak.length, 0);

  // /mobile PWA markup checks
  const mobileResp = await fetch(`${baseUrl}/mobile`);
  assert.equal(mobileResp.status, 200);
  const html = await mobileResp.text();
  assert.ok(html.includes('용연 모바일 승인'));
  assert.ok(html.includes('/vendor/asharyu/tokens.css'));
  assert.ok(html.includes('/vendor/asharyu/asharyu-design-web.css'));
  assert.ok(html.includes('/styles/mobile.css'));
  assert.ok(html.includes('btn-mobile-theme'));
  assert.ok(html.includes('/mobile-app.js'));
  assert.ok(html.includes('handover-req-form'));
  for (const cssPath of ['/vendor/asharyu/tokens.css', '/vendor/asharyu/asharyu-design-web.css', '/styles/mobile.css']) {
    const cssResp = await fetch(`${baseUrl}${cssPath}`);
    assert.equal(cssResp.status, 200, `Expected 200 for ${cssPath}`);
    assert.match(cssResp.headers.get('content-type') || '', /text\/css/);
    if (cssPath === '/vendor/asharyu/tokens.css') {
      const tokensCss = await cssResp.text();
      assert.ok(tokensCss.includes('--asharyu-color-semantic-background'));
    }
  }
  const mobileAppResp = await fetch(`${baseUrl}/mobile-app.js`);
  assert.equal(mobileAppResp.status, 200);
  const mobileAppJs = await mobileAppResp.text();
  assert.ok(mobileAppJs.includes('/api/events?scope=mobile'));
  assert.ok(mobileAppJs.includes('/api/work/handovers'));
});

test('Work Phase 2B: DB-persisted Whiteboard, 1-time migration, Focus Report, and SQLite restart persistence', async (t) => {
  const { dir, dbPath } = makeTmpDb();
  let instance = await startTestServer(dbPath);
  t.after(async () => {
    try { await instance?.app?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  });

  // 1-time migration from legacy localStorage array
  const mig1 = await apiJson(instance.baseUrl, '/api/work/whiteboard/migrate', {
    method: 'POST',
    body: { notes: ['Legacy note A', 'Legacy note B'] },
  });
  assert.equal(mig1.status, 200);
  assert.equal(mig1.data.alreadyMigrated, false);
  assert.equal(mig1.data.importedCount, 2);
  assert.equal(mig1.data.notes.length, 2);

  // Second migration call is idempotent no-op
  const mig2 = await apiJson(instance.baseUrl, '/api/work/whiteboard/migrate', {
    method: 'POST',
    body: { notes: ['Legacy note C'] },
  });
  assert.equal(mig2.status, 200);
  assert.equal(mig2.data.alreadyMigrated, true);
  assert.equal(mig2.data.importedCount, 0);
  assert.equal(mig2.data.notes.length, 2);

  // Add note & empty validation
  const badAdd = await apiJson(instance.baseUrl, '/api/work/whiteboard', {
    method: 'POST',
    body: { text: '   ' },
  });
  assert.equal(badAdd.status, 400);

  const addRes = await apiJson(instance.baseUrl, '/api/work/whiteboard', {
    method: 'POST',
    body: { text: 'Ship Phase 2B', zoneId: 'craft', color: 'teal' },
  });
  assert.equal(addRes.status, 201);
  const createdId = addRes.data.note.id;
  assert.equal(addRes.data.notes.length, 3);

  // Delete missing -> 404
  const delMissing = await apiJson(instance.baseUrl, '/api/work/whiteboard/wb_nonexistent', {
    method: 'DELETE',
  });
  assert.equal(delMissing.status, 404);

  // Delete one legacy note
  const legacyToDelete = mig1.data.notes.find((n) => n.text === 'Legacy note B');
  const delOk = await apiJson(instance.baseUrl, `/api/work/whiteboard/${encodeURIComponent(legacyToDelete.id)}`, {
    method: 'DELETE',
  });
  assert.equal(delOk.status, 200);
  assert.equal(delOk.data.notes.length, 2);

  // Focus sessions: 2 completed (25m + 50m = 75m, avg 38m) + 1 cancelled
  const s1 = await apiJson(instance.baseUrl, '/api/work/focus/sessions', {
    method: 'POST',
    body: { title: 'Morning deep work', plannedMinutes: 25, completedMinutes: 25, status: 'completed' },
  });
  assert.equal(s1.status, 201);

  const s2 = await apiJson(instance.baseUrl, '/api/work/focus/sessions', {
    method: 'POST',
    body: { title: 'Architecture sprint', plannedMinutes: 50, completedMinutes: 50, status: 'completed' },
  });
  assert.equal(s2.status, 201);

  const s3 = await apiJson(instance.baseUrl, '/api/work/focus/sessions', {
    method: 'POST',
    body: { title: 'Interrupted session', plannedMinutes: 25, completedMinutes: 5, status: 'cancelled' },
  });
  assert.equal(s3.status, 201);

  const rep1 = await apiJson(instance.baseUrl, '/api/work/focus/report?days=14&limit=10');
  assert.equal(rep1.status, 200);
  assert.equal(rep1.data.report.totalSessions, 3);
  assert.equal(rep1.data.report.completedSessions, 2);
  assert.equal(rep1.data.report.cancelledSessions, 1);
  assert.equal(rep1.data.report.totalMinutes, 75);
  assert.equal(rep1.data.report.avgMinutes, 38);
  assert.ok(rep1.data.report.streakDays >= 1);
  assert.ok(rep1.data.report.byDay.length >= 1);

  // Restart server against the same SQLite DB and verify persistence
  await instance.app.close();
  instance = await startTestServer(dbPath);

  const wbAfter = await apiJson(instance.baseUrl, '/api/work/whiteboard');
  assert.equal(wbAfter.status, 200);
  assert.equal(wbAfter.data.notes.length, 2);
  assert.ok(wbAfter.data.notes.some((n) => n.id === createdId && n.text === 'Ship Phase 2B'));

  const repAfter = await apiJson(instance.baseUrl, '/api/work/focus/report?days=14&limit=10');
  assert.equal(repAfter.status, 200);
  assert.equal(repAfter.data.report.totalSessions, 3);
  assert.equal(repAfter.data.report.completedSessions, 2);
  assert.equal(repAfter.data.report.totalMinutes, 75);
});
