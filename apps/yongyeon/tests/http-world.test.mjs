// apps/yongyeon/tests/http-world.test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createInitialWorldState } from '../src/kernel/seed.js';
import { transition } from '../src/kernel/rules.js';
import { createYongyeonServer } from '../src/server/http-server.js';

test('HTTP server supports play-test flow: state, act, simulate, chat, and Aria sticker asset', async () => {
  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /용연/);

    const stRes = await fetch(`${baseUrl}/api/world/state`);
    assert.equal(stRes.status, 200);
    const stJson = await stRes.json();
    assert.equal(stJson.world.zones.length, 6);

    const actRes = await fetch(`${baseUrl}/api/world/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'interact', actorId: 'aria', objectId: 'pond_lotus', verb: 'tend', autoMove: true }),
    });
    assert.equal(actRes.status, 200);

    const simRes = await fetch(`${baseUrl}/api/world/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ goal: '플레이 테스트 롤아웃' }),
    });
    assert.equal(simRes.status, 200);
    const simJson = await simRes.json();
    assert.equal(simJson.ok, true);
    assert.ok(simJson.simulation.evaluations.length === 3);

    const chatRes = await fetch(`${baseUrl}/api/world/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '유물 하나 만들어줘!' }),
    });
    assert.equal(chatRes.status, 200);
    const chatJson = await chatRes.json();
    assert.equal(chatJson.ok, true);
    assert.ok(chatJson.world.objects.some((o) => o.kind === 'relic' && o.id.startsWith('relic_')));

    const stickerRes = await fetch(`${baseUrl}/api/assets/aria/idle.png`);
    assert.equal(stickerRes.status, 200);
    assert.equal(stickerRes.headers.get('content-type'), 'image/png');
  } finally {
    await srv.close();
  }
});

test('v0.2 API serves brief, routines, approval gates, rollout routine, and 3D/2D stage assets', async () => {
  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Brief endpoint (zero secret leakage)
    const briefRes = await fetch(`${baseUrl}/api/world/brief`);
    assert.equal(briefRes.status, 200);
    const briefText = await briefRes.text();
    const briefJson = JSON.parse(briefText);
    assert.equal(briefJson.ok, true);
    assert.ok(typeof briefJson.brief.greeting === 'string' && briefJson.brief.greeting.length > 0);
    assert.ok(briefJson.brief.alreadyKnowsSetup);
    assert.doesNotMatch(briefText, /AIzaSy|sk-[A-Za-z0-9]{16,}|\.env\b/i);

    // Routines list
    const listRes = await fetch(`${baseUrl}/api/world/routines`);
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.ok, true);
    assert.equal(listJson.routines.length, 5);

    // Unknown routine returns 404
    const missingRes = await fetch(`${baseUrl}/api/world/routines/nonexistent/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    assert.equal(missingRes.status, 404);

    // visitor_tea routine -> Amber needs_input approval gate -> approve signs guestbook & flips to ready
    const tea1Res = await fetch(`${baseUrl}/api/world/routines/visitor_tea/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    assert.equal(tea1Res.status, 200);
    const tea1Json = await tea1Res.json();
    assert.equal(tea1Json.ok, true);
    assert.equal(tea1Json.gate.status, 'needs_input');
    const gate1Id = tea1Json.gate.id;
    const visitor1Id = tea1Json.gate.payload.visitorId;
    assert.ok(tea1Json.world.entities.some((e) => e.id === visitor1Id && e.zoneId === 'courtyard'));

    const approveRes = await fetch(`${baseUrl}/api/world/approvals/${encodeURIComponent(gate1Id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'approve' }),
    });
    assert.equal(approveRes.status, 200);
    const approveJson = await approveRes.json();
    assert.equal(approveJson.ok, true);
    assert.equal(approveJson.gate.status, 'ready');
    const guestbook = approveJson.world.objects.find((o) => o.id === 'courtyard_guestbook');
    assert.ok((guestbook?.state?.entries?.length || 0) >= 1);

    // Second visitor_tea run -> reject despawns visitor
    await fetch(`${baseUrl}/api/world/act`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'tick' }),
    });
    const tea2Res = await fetch(`${baseUrl}/api/world/routines/visitor_tea/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    const tea2Json = await tea2Res.json();
    assert.equal(tea2Json.ok, true);
    const gate2Id = tea2Json.gate.id;
    const visitor2Id = tea2Json.gate.payload.visitorId;

    const rejectRes = await fetch(`${baseUrl}/api/world/approvals/${encodeURIComponent(gate2Id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'reject' }),
    });
    assert.equal(rejectRes.status, 200);
    const rejectJson = await rejectRes.json();
    assert.equal(rejectJson.ok, true);
    assert.equal(rejectJson.gate.status, 'rejected');
    assert.ok(!rejectJson.world.entities.some((e) => e.id === visitor2Id));

    // sanctuary_care routine -> runs rollout, commits best plan, records prediction error trace
    const careRes = await fetch(`${baseUrl}/api/world/routines/sanctuary_care/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    assert.equal(careRes.status, 200);
    const careJson = await careRes.json();
    assert.equal(careJson.ok, true);
    assert.ok(careJson.simulation.evaluations.length >= 1);
    assert.ok(careJson.world.rolloutTraces.some((t) => t.id === careJson.simulation.traceId && t.predictionError !== null));
    assert.ok(careJson.world.feedCards.some((c) => c.kind === 'rollout'));

    // Static serving of 3D and 2D stage modules + first-person walk hooks
    const indexHtml = await (await fetch(`${baseUrl}/`)).text();
    assert.match(indexHtml, /data-cam="walk"/);
    assert.match(indexHtml, /1인칭 산책/);
    assert.match(indexHtml, /id="walk-location"/);

    for (const asset of ['/stage-3d.js', '/canvas-stage.js']) {
      const res = await fetch(`${baseUrl}${asset}`);
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') || '', /text\/javascript/);
      const body = await res.text();
      assert.ok(body.length > 200, `${asset} should not be empty`);
      if (asset === '/stage-3d.js') {
        assert.match(body, /createStage3D/);
        assert.match(body, /getWalkState/);
      }
    }
  } finally {
    await srv.close();
  }
});

test('v0.3 deep Brain DOLL mirror normalizes energy/schema, deduplicates feed cards, and exposes emote/doll/heartbeat & VRChat hooks', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { normalizeDollEnergy, readLocalBrainMirror, normalizeDollSnapshot } = await import('../src/bridge/brain-bridge.js');

  // Energy normalization (0..1 float -> 0..100, integer stays 0..100)
  assert.equal(normalizeDollEnergy(0.95), 95);
  assert.equal(normalizeDollEnergy(80), 80);
  assert.equal(normalizeDollEnergy(120), 100);

  // Build synthetic dolls.db matching real Brain v2 schema (intention_json, 0..1 energy)
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-doll-mirror-'));
  const dollsDir = path.join(tmpDir, 'dolls');
  fs.mkdirSync(dollsDir, { recursive: true });
  const dollsDb = new DatabaseSync(path.join(dollsDir, 'dolls.db'));
  try {
    dollsDb.exec(`
      CREATE TABLE dolls (id TEXT, version INTEGER, enabled INTEGER, genome_json TEXT, updated_at TEXT);
      CREATE TABLE doll_state (doll_id TEXT, activity TEXT, mood TEXT, energy REAL, curiosity_level REAL, attachment REAL, current_focus TEXT, last_interaction_at TEXT, last_heartbeat_at TEXT, unanswered_ping_count INTEGER, daily_runs_used INTEGER, daily_tokens_used INTEGER);
      CREATE TABLE doll_beliefs (id TEXT, doll_id TEXT, category TEXT, statement TEXT, confidence REAL, evidence_count INTEGER, origin TEXT, status TEXT);
      CREATE TABLE doll_intentions (id TEXT, doll_id TEXT, drive_id TEXT, intention_json TEXT, status TEXT, updated_at TEXT);
      CREATE TABLE doll_journal (id TEXT, doll_id TEXT, drive_id TEXT, kind TEXT, summary TEXT, shared_with_user INTEGER, created_at TEXT);
    `);
    dollsDb.prepare('INSERT INTO dolls VALUES (?, ?, ?, ?, ?)').run(
      'aria',
      2,
      1,
      JSON.stringify({
        id: 'aria',
        version: 2,
        anchor: { name: 'Aria', archetype: 'Azure Dragon Guardian', userRelation: 'companion' },
        traits: { warmth: 0.74, curiosity: 0.86 },
        drives: { curiosity: { enabled: true, weight: 0.85 }, care: { enabled: true, weight: 0.8 } },
        autonomy: { maxDailyAutonomousRuns: 6, dailyTokenBudget: 25000, heartbeatIntervalMinutes: 30 },
      }),
      '2026-12-25T00:00:00.000Z'
    );
    dollsDb.prepare('INSERT INTO doll_state VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      'aria',
      'conversing',
      'thoughtful',
      0.95,
      1.0,
      100,
      'Structural clarity',
      '2026-12-25T01:00:00.000Z',
      '2026-12-25T00:30:00.000Z',
      0,
      3,
      12500
    );
    dollsDb.prepare('INSERT INTO doll_beliefs VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      'b1', 'aria', 'value', 'Clear direction outlasts rushed answers.', 0.9, 3, 'seed', 'active'
    );
    dollsDb.prepare('INSERT INTO doll_intentions VALUES (?, ?, ?, ?, ?, ?)').run(
      'i1',
      'aria',
      'order',
      JSON.stringify({ focus: 'Organize sanctuary notes', checkpoint: 'step 2 complete', attempts: 1 }),
      'active',
      '2026-12-25T01:00:00.000Z'
    );
    dollsDb.prepare('INSERT INTO doll_journal VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      'j1', 'aria', 'craft', 'craft', 'Composed a reflective synthesis note.', 0, '2026-12-25T00:45:00.000Z'
    );
  } finally {
    dollsDb.close();
  }

  const mirror = readLocalBrainMirror(tmpDir);
  assert.equal(mirror.foundAny, true);
  const profile = normalizeDollSnapshot(mirror.dollStatus);
  assert.equal(profile.state.energy, 95);
  assert.equal(profile.beliefs.length, 1);
  assert.equal(profile.intentions[0].focus, 'Organize sanctuary notes');
  assert.equal(profile.recentJournal[0].summary, 'Composed a reflective synthesis note.');

  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: true,
    syncIntervalMs: 0,
    bridgeOptions: { apiUrl: 'http://127.0.0.1:1', dataDir: tmpDir, token: '' },
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Sync twice and verify intention & journal cards are deduplicated
    await fetch(`${baseUrl}/api/world/sync`, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    const dollRes = await fetch(`${baseUrl}/api/world/doll`);
    assert.equal(dollRes.status, 200);
    const dollJson = await dollRes.json();
    assert.equal(dollJson.ok, true);
    assert.equal(dollJson.doll.state.energy, 95);
    assert.equal(dollJson.doll.beliefs.length, 1);

    const stRes = await fetch(`${baseUrl}/api/world/state`);
    const stJson = await stRes.json();
    const intentCards = stJson.world.feedCards.filter((c) => c.meta?.sourceId === 'doll_intention:i1');
    const journalCards = stJson.world.feedCards.filter((c) => c.meta?.sourceId === 'doll_journal:j1');
    assert.equal(intentCards.length, 1);
    assert.equal(journalCards.length, 1);
    assert.equal(intentCards[0].status, 'working');

    // Emote endpoint updates Aria mood/lastEmote
    const emoteRes = await fetch(`${baseUrl}/api/world/emote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emote: 'wave', text: '반가워요!' }),
    });
    assert.equal(emoteRes.status, 200);
    const emoteJson = await emoteRes.json();
    assert.equal(emoteJson.ok, true);
    const ariaEnt = emoteJson.world.entities.find((e) => e.id === 'aria');
    assert.equal(ariaEnt.state.lastEmote, 'wave');
    assert.ok(ariaEnt.state.lastEmoteAt);

    // Heartbeat gracefully falls back to sanctuary care when Brain HTTP API is offline
    const hbRes = await fetch(`${baseUrl}/api/world/doll/heartbeat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(hbRes.status, 200);
    const hbJson = await hbRes.json();
    assert.equal(hbJson.ok, true);
    assert.equal(hbJson.source, 'sanctuary-fallback');

    // Check VRChat × Duet & Mobile responsive/touch hooks
    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.match(html, /viewport-fit=cover/);
    for (const id of ['emote-bar', 'stage-chat-form', 'proximity-prompt', 'doll-soul-card', 'doll-memory-card', 'mobile-walk-pad']) {
      assert.match(html, new RegExp(`id="${id}"`), `Missing UI element #${id}`);
    }
    const stage3d = await (await fetch(`${baseUrl}/stage-3d.js`)).text();
    assert.match(stage3d, /walkToZone/);
    assert.match(stage3d, /walkToAria/);
    assert.match(stage3d, /setVirtualMove/);
    const agentsLayerRes = await fetch(`${baseUrl}/stage3d/agents-layer.js`);
    assert.equal(agentsLayerRes.status, 200);
    assert.match(await agentsLayerRes.text(), /\.\.\/aria-avatar\.js/);
    const avatarRes = await fetch(`${baseUrl}/aria-avatar.js`);
    assert.equal(avatarRes.status, 200);
    assert.match(avatarRes.headers.get('content-type') || '', /text\/javascript/);
    assert.match(await avatarRes.text(), /export function createAriaAvatar/);
    const styleCss = await (await fetch(`${baseUrl}/style.css`)).text();
    for (const vendorSheet of ['tokens.css', 'asharyu-design-web.css']) {
      assert.match(styleCss, new RegExp(`./vendor/asharyu/${vendorSheet.replace('.', '\\.')}`));
      const vendorRes = await fetch(`${baseUrl}/vendor/asharyu/${vendorSheet}`);
      assert.equal(vendorRes.status, 200);
      assert.match(vendorRes.headers.get('content-type') || '', /text\/css/);
    }
    for (const sheet of ['tokens.css', 'layout.css', 'popovers.css', 'hud.css', 'hud-collab-mods.css']) {
      assert.match(styleCss, new RegExp(`./styles/${sheet.replace('.', '\\.')}`));
      const sheetRes = await fetch(`${baseUrl}/styles/${sheet}`);
      assert.equal(sheetRes.status, 200);
      assert.match(sheetRes.headers.get('content-type') || '', /text\/css/);
    }
    assert.match(html, /brain_theme/);
    const liveHtml = await (await fetch(`${baseUrl}/live`)).text();
    assert.match(liveHtml, /data-theme="dark"/);
    assert.match(liveHtml, /\/vendor\/asharyu\/tokens\.css/);
    assert.match(liveHtml, /\/vendor\/asharyu\/asharyu-design-web\.css/);
    const liveCssRes = await fetch(`${baseUrl}/live.css`);
    assert.equal(liveCssRes.status, 200);
    assert.match(liveCssRes.headers.get('content-type') || '', /text\/css/);
    assert.match(await liveCssRes.text(), /--asharyu-/);
    const layoutCss = await (await fetch(`${baseUrl}/styles/layout.css`)).text();
    assert.match(layoutCss, /touch-action:\s*none/);
    const popoversCss = await (await fetch(`${baseUrl}/styles/popovers.css`)).text();
    assert.match(popoversCss, /backdrop-filter:\s*none/);
    const appRes = await fetch(`${baseUrl}/app.js`);
    assert.equal(appRes.status, 200);
    const stageCtrlRes = await fetch(`${baseUrl}/ui/stage-controller.js`);
    assert.equal(stageCtrlRes.status, 200);
    assert.match(await stageCtrlRes.text(), /replaceWorldCanvas/);
  } finally {
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Yongyeon accepts only loopback HTTP origins and explicit mutation content types', async () => {
  assert.throws(() => createYongyeonServer({ dbPath: ':memory:', host: '0.0.0.0' }), /loopback/);
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  const url = `http://127.0.0.1:${port}`;
  const before = structuredClone(srv.kernel.getState());
  try {
    const http = await import('node:http');
    const status = await new Promise((resolve, reject) => {
      const r = http.get(url + '/api/health', { headers: { Host: `untrusted.example:${port}` } }, (res) => {
        res.resume(); resolve(res.statusCode);
      });
      r.on('error', reject);
    });
    assert.equal(status, 403);
    assert.equal((await fetch(url + '/api/world/state', { headers: { Origin: 'https://untrusted.example' } })).status, 403);
    const body = JSON.stringify({ type: 'tick' });
    assert.equal((await fetch(url + '/api/world/act', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body })).status, 415);
    assert.equal((await fetch(url + '/api/world/act', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://untrusted.example' }, body })).status, 403);
    assert.deepEqual(srv.kernel.getState(), before);
    assert.equal((await fetch(url + '/api/world/doll/heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"dryRun":true}' })).status, 200);
    assert.deepEqual(srv.kernel.getState(), before, 'Dry run must not mutate local fallback');
    assert.equal((await fetch(url + '/api/world/act', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url }, body })).status, 200);
  } finally { await srv.close(); }
});

test('BrainBridgeClient.reportSanctuaryInteraction posts to /v1/dolls/interact with cooldown and skips when standalone', async () => {
  const http = await import('node:http');
  const { BrainBridgeClient, inferSanctuaryAction } = await import('../src/bridge/brain-bridge.js');

  const inferred = inferSanctuaryAction('연못 물빛 좀 돌봐줘', '비취 연꽃을 가꿀게요!');
  assert.equal(inferred.expression, 'observing');
  assert.equal(inferred.suggestedAction?.verb, 'tend');

  const standalone = new BrainBridgeClient({ enableApi: false, enableLocalMirror: false });
  const skipStandalone = await standalone.reportSanctuaryInteraction({ event: 'emote', sourceId: 's0' });
  assert.equal(skipStandalone.ok, false);
  assert.equal(skipStandalone.skippedReason, 'bridge_not_live');

  const received = [];
  const mockServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      if (req.url === '/v1/dolls/interact' && req.method === 'POST') {
        received.push(JSON.parse(raw));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, applied: true }));
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      }
    });
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const addr = mockServer.address();
  try {
    const client = new BrainBridgeClient({
      apiUrl: `http://127.0.0.1:${addr.port}`,
      token: '',
      enableApi: true,
      enableLocalMirror: false,
      interactCooldownMs: 60_000,
    });
    client.mode = 'brain-api';

    const first = await client.reportSanctuaryInteraction({
      event: 'craft_relic',
      sourceId: 'yy-craft-99',
      summary: '청옥 인장 제작',
    });
    assert.equal(first.ok, true);
    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'craft_relic');
    assert.equal(received[0].sourceId, 'yy-craft-99');

    const second = await client.reportSanctuaryInteraction({
      event: 'craft_relic',
      sourceId: 'yy-craft-100',
    });
    assert.equal(second.ok, false);
    assert.equal(second.skippedReason, 'cooldown');
    assert.equal(received.length, 1);
  } finally {
    await new Promise((resolve) => mockServer.close(resolve));
  }
});

test('POST /api/world/chat strips <aria_act> tags, returns choreography, and serves /soundscape.js', async () => {
  const http = await import('node:http');
  const mockBrain = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      if (req.url?.includes('/chat')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            reply: '공방으로 가서 반갑게 인사할게요! <aria_act zone="craft" emote="wave" motion="emote_greeting_bow" expr="success" />',
          })
        );
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ assistant: { crons: [], tasks: [] } }));
      }
    });
  });
  await new Promise((r) => mockBrain.listen(0, '127.0.0.1', r));
  const bPort = mockBrain.address().port;

  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: true,
    syncIntervalMs: 0,
    bridgeOptions: { apiUrl: `http://127.0.0.1:${bPort}`, token: '', enableLocalMirror: false },
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const soundRes = await fetch(`${baseUrl}/soundscape.js`);
    assert.equal(soundRes.status, 200);
    assert.match(soundRes.headers.get('content-type') || '', /text\/javascript/);
    assert.match(await soundRes.text(), /createSanctuarySoundscape/);

    const chatRes = await (await fetch(`${baseUrl}/api/world/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: '공방 가서 인사해줘' }),
    })).json();
    assert.equal(chatRes.ok, true);
    assert.equal(chatRes.reply.includes('<aria_act'), false);
    assert.equal(chatRes.choreography?.hasTag, true);
    assert.equal(chatRes.choreography?.motionClip, 'emote_greeting_bow');
    assert.equal(chatRes.world.entities.find((e) => e.id === 'aria').zoneId, 'craft');
  } finally {
    await srv.close();
    await new Promise((r) => mockBrain.close(r));
  }
});

test('Hideout HTTP routes seed crew, run huddle/collab/chat, and return provenance summary', async () => {
  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
    syncIntervalMs: 0,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const seedRes = await (await fetch(`${baseUrl}/api/world/hideout/seed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })).json();
    assert.equal(seedRes.ok, true);
    assert.equal(seedRes.bots.length, 3);

    const huddleRes = await (await fetch(`${baseUrl}/api/world/hideout/huddle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zoneId: 'pond', topic: '스탠드업 테스트' }),
    })).json();
    assert.equal(huddleRes.ok, true);

    const collabRes = await (await fetch(`${baseUrl}/api/world/hideout/collab`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })).json();
    assert.equal(collabRes.ok, true);
    assert.ok(collabRes.collab?.summary);

    const chatRes = await (await fetch(`${baseUrl}/api/world/hideout/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'bot_architect', message: '설계 도와줘' }),
    })).json();
    assert.equal(chatRes.ok, true);
    assert.match(chatRes.reply, /노아/);

    const status = await (await fetch(`${baseUrl}/api/world/hideout`)).json();
    assert.equal(status.ok, true);
    assert.equal(status.bots.length, 3);
    assert.ok(status.collabLog.length >= 3);
    assert.equal(status.provenanceSummary.worldLocal, 3);
  } finally {
    await srv.close();
  }
});

test('Brain live SSE handles underscore event names, caches snapshot overview, and caches /motions/', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // Motions cache header
    const mRes = await fetch(`${baseUrl}/motions/manifest.json`);
    assert.equal(mRes.status, 200);
    assert.equal(mRes.headers.get('cache-control'), 'public, max-age=3600');

    // Underscore SSE event names
    srv._handleLiveBrainEvent('snapshot', { timestamp: '2026-12-26T00:00:00Z', decision: { totalDecisions: 7 } });
    assert.equal(srv.bridge.getLastOverview()?.decision?.totalDecisions, 7);

    srv._handleLiveBrainEvent('agent_activity', { state: 'working' });
    assert.equal(srv.kernel.getState().entities.find((e) => e.id === 'aria')?.zoneId, 'craft');

    srv._handleLiveBrainEvent('turn_completed', { isSuccess: true });
    assert.equal(srv.kernel.getState().entities.find((e) => e.id === 'aria')?.state?.lastEmote, 'sparkle');
  } finally {
    await srv.close();
  }
});

test('Hideout Phase 2 office projection, GET /api/world/office, and POST /api/world/dry-run work honestly', async () => {
  const { buildOfficeProjection, normalizeOfficeTaskStatus } = await import('../src/embodiment/office-projection.js');
  assert.equal(normalizeOfficeTaskStatus('completed'), 'succeeded');
  assert.equal(normalizeOfficeTaskStatus('in_progress'), 'running');
  assert.equal(normalizeOfficeTaskStatus('awaiting'), 'needs_input');
  assert.equal(normalizeOfficeTaskStatus('mystery'), 'unknown');

  const proj = buildOfficeProjection({
    worldState: createInitialWorldState(),
    overview: {
      assistant: {
        tasks: [{ id: 't1', title: '빌드', status: 'in_progress' }],
        crons: [{ id: 'c1', title: '일일 점검', cron: '0 9 * * *', status: 'active' }],
      },
      decision: { totalDecisions: 12, estimatedTokensSaved: 4200, brierScore: 0.08, ece: 0.04 },
    },
    bridgeStatus: { mode: 'brain-api', lastSyncedAt: new Date(Date.now() - 60_000).toISOString() },
    peers: [{ botId: 'p1', name: 'Dot', adapter: 'mcp', trustScope: 'courtyard', online: true }],
  });
  assert.equal(proj.stale, true, 'Sync older than 45s must be flagged stale');
  assert.equal(proj.tasks[0].status, 'running');
  assert.equal(proj.decision.totalDecisions, 12);
  assert.equal(proj.peers[0].name, 'Dot');

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const officeRes = await fetch(`${baseUrl}/api/world/office`);
    assert.equal(officeRes.status, 200);
    const officeBody = await officeRes.json();
    assert.equal(officeBody.ok, true);
    assert.equal(officeBody.office.stale, true);
    assert.equal(officeBody.office.tasks.length, 0, 'Standalone must not fabricate tasks');
    assert.ok(officeBody.office.zones.pond && officeBody.office.zones.courtyard);

    const badDry = await fetch(`${baseUrl}/api/world/dry-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actions: 'invalid' }),
    });
    assert.equal(badDry.status, 400);

    const dryRes = await fetch(`${baseUrl}/api/world/dry-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actions: [
          { kind: 'shell', command: 'git status' },
          { kind: 'shell', command: 'rm -rf /' },
          { kind: 'file_write', path: '.env' },
        ],
      }),
    });
    assert.equal(dryRes.status, 200);
    const dryBody = await dryRes.json();
    assert.equal(dryBody.ok, true);
    assert.equal(dryBody.source, 'local-fallback');
    assert.equal(dryBody.valid, false);
    assert.ok(dryBody.violations.includes('hardline_blocked'));
  } finally {
    await srv.close();
  }
});

test('VRChat polish tea_round kernel action & POST /api/world/hideout/tea-round boost energy and log collab', async () => {
  const s0 = createInitialWorldState();
  s0.entities.find((e) => e.id === 'aria').state.energy = 60;
  const r1 = transition(s0, { type: 'tea_round', actorId: 'user', zoneId: 'pond', topic: '저녁 차담회' });
  assert.equal(r1.ok, true);
  assert.equal(r1.nextState.entities.find((e) => e.id === 'aria').state.energy, 68);
  assert.equal(r1.nextState.entities.find((e) => e.id === 'aria').state.lastEmote, 'tea');
  assert.equal(r1.nextState.objects.find((o) => o.id === 'courtyard_tea_table').state.teaServings >= 1, true);
  assert.equal(r1.nextState.collabLog[0].worldLocal, true);

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fetch(`${baseUrl}/api/world/hideout/seed`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const teaRes = await fetch(`${baseUrl}/api/world/hideout/tea-round`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zoneId: 'pond', topic: '봄차 한 잔' }),
    });
    assert.equal(teaRes.status, 200);
    const teaBody = await teaRes.json();
    assert.equal(teaBody.ok, true);
    const bots = teaBody.world.entities.filter((e) => e.kind === 'agent_bot');
    assert.ok(bots.length >= 1);
    assert.ok(bots.every((b) => b.zoneId === 'pond' && b.state.lastEmote === 'tea'));
  } finally {
    await srv.close();
  }
});

test('Cycle 1 Hideout Quest Board supports create, claim, update, complete reward relic, and peer scope checks', async () => {
  const s0 = createInitialWorldState();
  const c = transition(s0, { type: 'create_quest', actorId: 'user', questId: 'q1', title: '청옥 등불 보수', zoneId: 'craft', rewardRelic: '수호 등불 조각' });
  assert.equal(c.ok, true);
  assert.equal(c.nextState.quests[0].status, 'open');

  const cl = transition(c.nextState, { type: 'claim_quest', actorId: 'user', questId: 'q1', assigneeId: 'aria' });
  assert.equal(cl.ok, true);
  assert.equal(cl.nextState.quests[0].status, 'in_progress');
  assert.equal(cl.nextState.entities.find((e) => e.id === 'aria').zoneId, 'craft');

  const up = transition(cl.nextState, { type: 'update_quest', actorId: 'aria', questId: 'q1', progress: 60 });
  assert.equal(up.ok, true);
  assert.equal(up.nextState.quests[0].progress, 60);

  const dn = transition(up.nextState, { type: 'complete_quest', actorId: 'aria', questId: 'q1' });
  assert.equal(dn.ok, true);
  assert.equal(dn.nextState.quests[0].status, 'done');
  assert.equal(dn.nextState.quests[0].progress, 100);
  assert.ok(dn.nextState.objects.some((o) => o.kind === 'relic' && o.title === '수호 등불 조각'));
  assert.equal(dn.nextState.collabLog[0].kind, 'result_reported');

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const qCreate = await (await fetch(`${baseUrl}/api/world/quests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'API 퀘스트', zoneId: 'observatory', rewardRelic: '별빛 인장' }),
    })).json();
    assert.equal(qCreate.ok, true);
    const qid = qCreate.quest.id;

    // Courtyard peer must be denied quest board access (403)
    const regGuest = await (await fetch(`${baseUrl}/api/world/peers/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'guest_q', name: 'Guest', trustScope: 'courtyard' }),
    })).json();
    const denied = await fetch(`${baseUrl}/api/world/peers/guest_q/quests`, {
      headers: { Authorization: `Bearer ${regGuest.token}` },
    });
    assert.equal(denied.status, 403);

    const comp = await (await fetch(`${baseUrl}/api/world/quests/${encodeURIComponent(qid)}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorId: 'aria' }),
    })).json();
    assert.equal(comp.ok, true);
    assert.equal(comp.quests[0].status, 'done');
  } finally {
    await srv.close();
  }
});

test('Cycle 4 Jade Orb Hunt mini-game (5/5 reward) & atmosphere weather/lighting controls work deterministically', async () => {
  const s0 = createInitialWorldState();
  s0.entities.find((e) => e.id === 'aria').state.energy = 70;
  const st = transition(s0, { type: 'start_orb_hunt', actorId: 'user' });
  assert.equal(st.ok, true);
  assert.equal(st.nextState.miniGame.total, 5);

  let cur = st.nextState;
  for (let i = 1; i <= 5; i++) {
    const col = transition(cur, { type: 'collect_orb', actorId: 'user', orbId: `orb_${i}` });
    assert.equal(col.ok, true);
    cur = col.nextState;
  }
  assert.equal(cur.miniGame.active, false);
  assert.equal(cur.miniGame.score, 5);
  assert.equal(cur.entities.find((e) => e.id === 'aria').state.energy, 80);
  assert.ok(cur.objects.some((o) => o.kind === 'relic' && o.title === '여의주 빛의 결정'));

  const wx = transition(cur, { type: 'set_atmosphere', actorId: 'user', weather: 'starlight', lightingOverride: 'night' });
  assert.equal(wx.ok, true);
  assert.equal(wx.nextState.atmosphere.weather, 'starlight');
  assert.equal(wx.nextState.atmosphere.lighting, 'night');

  // Verify lightingOverride holds across subsequent tick
  const afterTick = transition(wx.nextState, { type: 'tick', nowIso: '2026-12-26T03:00:00.000Z' });
  assert.equal(afterTick.nextState.atmosphere.lighting, 'night');

  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const startRes = await (await fetch(`${baseUrl}/api/world/minigame/orb-hunt/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
    assert.equal(startRes.ok, true);
    const colRes = await (await fetch(`${baseUrl}/api/world/minigame/orb-hunt/collect`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ orbId: 'orb_1' }) })).json();
    assert.equal(colRes.ok, true);
    assert.equal(colRes.miniGame.score, 1);

    const atmRes = await (await fetch(`${baseUrl}/api/world/atmosphere`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ weather: 'rain', lightingOverride: 'dusk' }) })).json();
    assert.equal(atmRes.ok, true);
    assert.equal(atmRes.atmosphere.weather, 'rain');
    assert.equal(atmRes.atmosphere.lighting, 'dusk');
  } finally {
    await srv.close();
  }
});

test('Cycle 5 time-machine replay, rollout analytics, and sanitized portable backup exclude all secrets/keys', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    // Advance state & run/commit a rollout trace
    await fetch(`${baseUrl}/api/world/act`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'tick' }) });
    const sim = await (await fetch(`${baseUrl}/api/world/simulate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ goal: '분석 테스트' }) })).json();
    await fetch(`${baseUrl}/api/world/commit-plan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ traceId: sim.simulation.traceId }) });

    // Register a peer so we can prove token/hash is never leaked in backup
    const reg = await (await fetch(`${baseUrl}/api/world/peers/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ botId: 'bk_bot', name: 'Backup Test' }) })).json();

    const rep = await (await fetch(`${baseUrl}/api/world/replay?seq=0`)).json();
    assert.equal(rep.ok, true);
    assert.equal(rep.snapshot.tickSeq, 0);

    const ana = await (await fetch(`${baseUrl}/api/world/rollouts/analytics`)).json();
    assert.equal(ana.ok, true);
    assert.ok(ana.totalTraces >= 1);
    assert.equal(ana.committedCount, 1);
    assert.ok(typeof ana.avgPredictionError === 'number');

    const bk = await (await fetch(`${baseUrl}/api/world/backup`)).json();
    assert.equal(bk.ok, true);
    assert.equal(bk.backup.schema, 'yongyeon.backup.v1');
    const serialized = JSON.stringify(bk.backup);
    assert.ok(!serialized.includes(reg.token), 'Backup must NEVER leak peer tokens');
    assert.ok(!serialized.includes('PRIVATE KEY'), 'Backup must NEVER leak Ed25519 private keys');
    assert.ok(!serialized.includes('tokenHash'), 'Backup must NEVER leak token hashes');
  } finally {
    await srv.close();
  }
});

test('Cycle 7 shared Whiteboard masks secrets and Hideout supports custom local bot recruit/dismiss', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const pinned = await (await fetch(`${baseUrl}/api/world/whiteboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: '키 노출 금지 sk-1234567890abcdef', zoneId: 'archive', color: 'jade' }),
    })).json();
    assert.equal(pinned.ok, true);
    assert.ok(!pinned.note.text.includes('sk-1234567890abcdef'));
    assert.ok(pinned.note.text.includes('[REDACTED]'));

    const del = await fetch(`${baseUrl}/api/world/whiteboard/${encodeURIComponent(pinned.note.id)}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(del.status, 200);

    const bot = await (await fetch(`${baseUrl}/api/world/hideout/bots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId: 'luna_custom', name: '루나', role: 'reviewer', zoneId: 'observatory' }),
    })).json();
    assert.equal(bot.ok, true);
    assert.equal(bot.bot.provenance, 'world-local');

    const bye = await fetch(`${baseUrl}/api/world/hideout/bots/luna_custom`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
    });
    assert.equal(bye.status, 200);
    assert.equal(srv.kernel.getState().entities.some((e) => e.id === 'luna_custom'), false);
  } finally {
    await srv.close();
  }
});

test('Cycle 8 Power CLI supports quests --add, replay --seq, passport-issue, and secret-free backup', async () => {
  const { spawnSync } = await import('node:child_process');
  const cliPath = path.resolve(import.meta.dirname, '../src/cli.js');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-cli-c8-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  const backupPath = path.join(tmpDir, 'backup.json');
  try {
    const qAdd = spawnSync(process.execPath, [cliPath, 'quests', '--db', dbPath, '--add', 'CLI 퀘스트', '--zone', 'craft', '--reward', '청옥 도장'], { encoding: 'utf8' });
    assert.equal(qAdd.status, 0, qAdd.stderr);
    assert.match(qAdd.stdout, /CREATED:/);

    const rep = spawnSync(process.execPath, [cliPath, 'replay', '--db', dbPath, '--seq', '0'], { encoding: 'utf8' });
    assert.equal(rep.status, 0, rep.stderr);
    assert.match(rep.stdout, /Replayed tick=0/);

    const pp = spawnSync(process.execPath, [cliPath, 'passport-issue', '--db', dbPath, '--guest', 'CLI 손님', '--ttl', '30'], { encoding: 'utf8' });
    assert.equal(pp.status, 0, pp.stderr);
    const capsule = JSON.parse(pp.stdout);
    assert.equal(capsule.alg, 'Ed25519');
    assert.equal(capsule.payload.guestName, 'CLI 손님');

    const bk = spawnSync(process.execPath, [cliPath, 'backup', '--db', dbPath, '--out', backupPath], { encoding: 'utf8' });
    assert.equal(bk.status, 0, bk.stderr);
    const bkText = fs.readFileSync(backupPath, 'utf8');
    const bkJson = JSON.parse(bkText);
    assert.equal(bkJson.schema, 'yongyeon.backup.v1');
    assert.equal(bkJson.quests.length, 1);
    assert.ok(!bkText.includes('PRIVATE KEY'));
    assert.ok(!bkText.includes('tokenHash'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('2D office renders complete localized frames and keeps hit testing without sticker assets', async () => {
  const { createCanvasStage } = await import('../src/renderers/web-play/canvas-stage.js');
  const { t } = await import('../src/renderers/web-play/i18n.js');
  const labels = [];
  const frames = new Map();
  const handlers = new Map();
  let sequence = 0;
  let saves = 0;
  let clickedZone = null;
  const gradient = { addColorStop() {} };
  const ctx = {
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    measureText: (text) => ({ width: String(text).length * 6 }),
    fillText: (text) => labels.push(text),
    save: () => { saves += 1; },
    restore: () => { saves -= 1; },
  };
  for (const method of ['clearRect', 'fillRect', 'setTransform', 'translate', 'scale', 'beginPath', 'closePath',
    'moveTo', 'lineTo', 'arc', 'arcTo', 'quadraticCurveTo', 'stroke', 'fill', 'setLineDash', 'clip', 'drawImage']) {
    ctx[method] = () => {};
  }
  const rect = { left: 0, top: 0, width: 1000, height: 640 };
  const canvas = {
    width: 1000, height: 640, style: {},
    parentElement: { getBoundingClientRect: () => rect },
    getBoundingClientRect: () => rect,
    getContext: () => ctx,
    addEventListener: (name, fn) => handlers.set(name, fn),
    removeEventListener: (name) => handlers.delete(name),
  };
  const globals = {
    window: { devicePixelRatio: 1, matchMedia: () => ({ matches: true }) },
    document: { hidden: false, addEventListener() {}, removeEventListener() {} },
    Image: class { complete = true; naturalWidth = 0; },
    requestAnimationFrame: (fn) => { const id = ++sequence; frames.set(id, fn); return id; },
    cancelAnimationFrame: (id) => frames.delete(id),
  };
  const original = new Map();
  for (const [name, value] of Object.entries(globals)) {
    original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  let stage;
  try {
    stage = createCanvasStage(canvas, { onZoneClick: (zoneId) => { clickedZone = zoneId; } });
    const world = createInitialWorldState();
    world.pendingApprovals.push({ status: 'needs_input' });
    stage.update(world);
    for (const theme of ['light', 'night']) {
      stage.setTheme(theme);
      labels.length = 0;
      assert.equal(frames.size, 1, 'exactly one animation frame must be scheduled');
      const [id, frame] = frames.entries().next().value;
      frames.delete(id);
      frame(sequence * 1000);
      for (const zone of world.zones) {
        assert.ok(labels.includes(t(`office.room.${zone.id}`)), `missing room label: ${zone.id}`);
      }
      assert.ok(labels.includes(t('office.tickerEmpty')));
      assert.ok(labels.includes(`${t('office.metricTeam')} 1`));
      assert.ok(labels.includes(`${t('office.metricPending')} 1`));
      assert.equal(saves, 0, 'canvas save/restore must balance across complete frames');
    }
    handlers.get('click')({ clientX: 70, clientY: 110 });
    assert.equal(clickedZone, 'nest');
  } finally {
    stage?.destroy();
    for (const [name, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
  assert.equal(frames.size, 0);
  assert.equal(handlers.size, 0);
});
