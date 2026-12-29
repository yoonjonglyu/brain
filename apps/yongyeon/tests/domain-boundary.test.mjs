// apps/yongyeon/tests/domain-boundary.test.mjs
// Architecture guards & E2E verification for Yongyeon v2 Phase 0A-0B:
// Core contracts, Play/Work domain separation, Work->Play projector, and scoped SSE.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createDomainEventBus } from '../src/core/event-bus.js';
import { createAvatarPresetProvider } from '../src/core/avatar-preset-provider.js';
import { createYongyeonServer } from '../src/server/http-server.js';
import { SHELL_STORAGE_KEY, normalizeShellId, loadSavedShell, saveShell } from '../src/renderers/web-play/shells/shell-router.js';

const TESTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(TESTS_DIR, '..', 'src');

function walkJsFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(SRC_ROOT, full).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (rel === 'renderers/web-play/vendor' || entry.name === 'node_modules') continue;
      out.push(...walkJsFiles(full));
    } else if (entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

function extractRelativeImports(code) {
  const out = [];
  const staticRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  const dynamicRe = /import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;
  for (const m of code.matchAll(staticRe)) out.push(m[1]);
  for (const m of code.matchAll(dynamicRe)) out.push(m[1]);
  return out;
}

function resolveRelImport(fromFile, spec, fileSet) {
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [base, `${base}.js`, path.join(base, 'index.js')];
  return candidates.find((c) => fileSet.has(c)) || null;
}

function toRel(absPath) {
  return path.relative(SRC_ROOT, absPath).replace(/\\/g, '/');
}

test('static architecture guard: zero Play<->Work cross-imports, Core leaks, cycles, or >=1000-line files', () => {
  const files = walkJsFiles(SRC_ROOT).map((f) => path.resolve(f));
  const fileSet = new Set(files);
  const violations = [];
  const over1000 = [];
  const adj = new Map();

  for (const abs of files) {
    const rel = toRel(abs);
    const code = fs.readFileSync(abs, 'utf8');
    const lines = code.split(/\r?\n/).length;
    if (lines >= 1000 && !rel.endsWith('.generated.js')) over1000.push(`${rel} (${lines})`);

    const specs = extractRelativeImports(code);
    const deps = [];
    for (const spec of specs) {
      const target = resolveRelImport(abs, spec, fileSet);
      if (!target) continue;
      if (target !== abs) deps.push(target);
      const tRel = toRel(target);

      const isPlay = rel.startsWith('domains/play/') || rel.startsWith('server/routes/play/');
      const isWork = rel.startsWith('domains/work/') || rel.startsWith('server/routes/work/');
      const isCore = rel.startsWith('core/');

      if (isPlay && (tRel.startsWith('domains/work/') || tRel.startsWith('server/routes/work/') || tRel.startsWith('peers/') || tRel.startsWith('company/'))) {
        violations.push(`play->work forbidden import: ${rel} -> ${tRel}`);
      }
      if (isWork && (tRel.startsWith('domains/play/') || tRel.startsWith('server/routes/play/') || tRel.startsWith('mods/') || tRel.startsWith('games/'))) {
        violations.push(`work->play forbidden import: ${rel} -> ${tRel}`);
      }
      if (isCore && (tRel.startsWith('domains/') || tRel.startsWith('adapters/'))) {
        violations.push(`core->domain/adapter forbidden import: ${rel} -> ${tRel}`);
      }
      const isUiPlay = rel.startsWith('renderers/web-play/play/');
      const isUiWork = rel.startsWith('renderers/web-play/work/');
      if (isUiPlay && tRel.startsWith('renderers/web-play/work/')) {
        violations.push(`ui play->work forbidden import: ${rel} -> ${tRel}`);
      }
      if (isUiWork && tRel.startsWith('renderers/web-play/play/')) {
        violations.push(`ui work->play forbidden import: ${rel} -> ${tRel}`);
      }
    }
    adj.set(abs, deps);
  }

  // Cycle detection (DFS 3-color)
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color = new Map();
  const stack = [];
  const cycles = [];
  function dfs(u) {
    color.set(u, GRAY);
    stack.push(u);
    for (const v of adj.get(u) || []) {
      const c = color.get(v) || WHITE;
      if (c === GRAY) {
        const idx = stack.indexOf(v);
        cycles.push(stack.slice(idx).concat(v).map(toRel).join(' -> '));
      } else if (c === WHITE) {
        dfs(v);
      }
    }
    stack.pop();
    color.set(u, BLACK);
  }
  for (const abs of files) {
    if ((color.get(abs) || WHITE) === WHITE) dfs(abs);
  }

  assert.deepEqual(violations, [], `Domain boundary violations:\n${violations.join('\n')}`);
  assert.deepEqual(cycles, [], `Circular imports detected:\n${cycles.join('\n')}`);
  assert.deepEqual(over1000, [], `Files >=1000 lines detected:\n${over1000.join('\n')}`);
});

test('DomainEventBus validates namespaces, isolates errors, supports wildcards, unsubscribe, and bounded history', () => {
  const errors = [];
  const bus = createDomainEventBus({ maxHistory: 3, onError: (err, env) => errors.push({ err, type: env.type }) });

  assert.throws(() => bus.publish('invalid.event', {}), /Invalid domain event type/);
  assert.throws(() => bus.on('bad.*', () => {}), /Invalid event subscription pattern/);

  const seenExact = [];
  const seenWork = [];
  const seenAll = [];

  const offExact = bus.on('work.task.started', (e) => seenExact.push(e.id));
  bus.on('work.*', (e) => seenWork.push(e.type));
  bus.on('work.task.started', () => { throw new Error('boom'); });
  bus.on('*', (e) => seenAll.push(e.type));

  const e1 = bus.publish('work.task.started', { taskId: 't1' });
  bus.publish('play.game.started', { game: 'orb_hunt' });
  offExact();
  bus.publish('work.task.started', { taskId: 't2' });
  bus.publish('core.projection.toggled', { enabled: false });

  assert.deepEqual(seenExact, [e1.id]);
  assert.deepEqual(seenWork, ['work.task.started', 'work.task.started']);
  assert.deepEqual(seenAll, ['work.task.started', 'play.game.started', 'work.task.started', 'core.projection.toggled']);
  assert.equal(errors.length, 2);
  assert.equal(errors[0].err.message, 'boom');
  assert.equal(bus.getRecentEvents().length, 3, 'history must be capped at maxHistory');
  assert.equal(bus.getRecentEvents({ domain: 'play' }).length, 1);

  bus.clear();
  assert.equal(bus.listenerCount(), 0);
  assert.equal(bus.getRecentEvents().length, 0);
});

test('AvatarPresetProvider resolves read-only visual metadata in priority order', () => {
  const provider = createAvatarPresetProvider({
    listAgentAvatars: () => ({
      bot_custom: { url: '/api/assets/avatar/agent/bot_custom?t=1' },
    }),
    getMetaverseAvatars: () => ({
      bot_custom: { icon: '🐉', color: '#ff8800', presetId: 'grok' },
      bot_mod: { icon: '🦊', color: '#11aaee', presetId: 'moon:spirit' },
      bot_plain: { icon: '⚡', color: '#a78bfa' },
    }),
    listModAvatarPresets: () => [
      { id: 'moon:spirit', label: 'Moon Spirit', portraitUrl: '/api/mods/assets/abc' },
    ],
    listBuiltinArchetypes: () => ['claude', 'grok'],
  });

  const vCustom = provider.getCardVisual('bot_custom', { name: 'Custom', role: 'architect' });
  assert.equal(Object.isFrozen(vCustom), true);
  assert.equal(vCustom.source, 'custom-vrm');
  assert.equal(vCustom.portraitUrl, '/api/assets/avatar/agent/bot_custom?t=1');
  assert.equal(vCustom.icon, '🐉');

  const vMod = provider.getCardVisual('bot_mod', { name: 'ModBot', role: 'scout' });
  assert.equal(vMod.source, 'mod-preset');
  assert.equal(vMod.portraitUrl, '/api/mods/assets/abc');

  const vFallback = provider.getCardVisual('bot_unknown', { name: 'Unknown', role: 'helper', accentColor: '#22cc88' });
  assert.equal(vFallback.source, 'default');
  assert.equal(vFallback.icon, '🤖');
  assert.equal(vFallback.accentColor, '#22cc88');
  assert.equal(vFallback.portraitUrl, null);

  const presets = provider.listPresets();
  assert.equal(Object.isFrozen(presets), true);
  assert.deepEqual(presets.map((p) => p.id), ['claude', 'grok', 'moon:spirit']);
});

test('shell-router normalizes legacy/domain tab IDs and persists active shell', () => {
  assert.deepEqual(normalizeShellId('sanctuary'), { shell: 'play', subview: null });
  assert.deepEqual(normalizeShellId('play'), { shell: 'play', subview: null });
  assert.deepEqual(normalizeShellId('office'), { shell: 'work', subview: 'office' });
  assert.deepEqual(normalizeShellId('work'), { shell: 'work', subview: 'office' });
  assert.deepEqual(normalizeShellId('feed'), { shell: 'work', subview: 'feed' });
  assert.deepEqual(normalizeShellId('live'), { shell: 'live', subview: null });
  assert.deepEqual(normalizeShellId('make'), { shell: 'lab', subview: 'lab' });
  assert.deepEqual(normalizeShellId('mods'), { shell: 'lab', subview: 'mods' });
  assert.deepEqual(normalizeShellId('unknown-tab'), { shell: 'play', subview: null });

  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
  };
  assert.equal(loadSavedShell(storage), 'play');
  for (const s of ['work', 'live', 'lab', 'play']) {
    assert.equal(saveShell(s, storage), s);
    assert.equal(mem.get(SHELL_STORAGE_KEY), s);
    assert.equal(loadSavedShell(storage), s);
  }
});

async function openSseStream(url) {
  const controller = new AbortController();
  const res = await fetch(url, { signal: controller.signal });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buffer = '';

  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let idx;
        while ((idx = buffer.indexOf('\n\n')) >= 0) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          let eventName = 'message';
          let dataLine = '';
          for (const line of chunk.split(/\r?\n/)) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (dataLine) {
            try { events.push({ event: eventName, data: JSON.parse(dataLine) }); } catch {}
          }
        }
      }
    } catch {
      // Aborted during teardown
    }
  })();

  return {
    events,
    async waitFor(predicate, timeoutMs = 1500) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (predicate(events)) return true;
        await new Promise((r) => setTimeout(r, 20));
      }
      return false;
    },
    async close() {
      try { controller.abort(); } catch {}
      try { await reader.cancel(); } catch {}
      await pump.catch(() => {});
    },
  };
}

test('E2E: /api/play/*, /api/work/*, Work->Play projector ON/OFF persistence, and scoped SSE', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yongyeon-domain-boundary-'));
  const dbPath = path.join(tmpDir, 'yongyeon.db');
  let srv = await createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
  let info = await srv.start();
  let baseUrl = `http://127.0.0.1:${info.port}`;

  const postJson = (p, body = {}, method = 'POST') =>
    fetch(`${baseUrl}${p}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

  let playStream = null;
  let workStream = null;
  try {
    // 1. Verify Phase 0C 4-Shell HTML hooks and modular shell/play/work assets
    const indexHtml = await (await fetch(`${baseUrl}/`)).text();
    for (const marker of [
      'data-shell="play"',
      'data-shell="work"',
      'data-shell="live"',
      'data-shell="lab"',
      'id="work-subnav-bar"',
      'id="lab-subnav-bar"',
      'id="projection-settings-card"',
      'id="btn-toggle-work-projection"',
    ]) {
      assert.ok(indexHtml.includes(marker), `Missing Phase 0C HTML marker: ${marker}`);
    }
    for (const asset of [
      '/shells/shell-router.js',
      '/shells/projection-toggle.js',
      '/play/progression-hud.js',
      '/work/focus-whiteboard.js',
    ]) {
      const assetRes = await fetch(`${baseUrl}${asset}`);
      assert.equal(assetRes.status, 200, `${asset} should return 200`);
      assert.match(assetRes.headers.get('content-type') || '', /text\/javascript/);
    }

    // 2. Seed hideout bots via new /api/work/hideout/seed
    const seedRes = await postJson('/api/work/hideout/seed', {});
    assert.equal(seedRes.status, 200);

    // 2. Verify /api/play/state, /api/work/state, /api/work/agents, /api/world/agents/unified
    const playStateRes = await (await fetch(`${baseUrl}/api/play/state`)).json();
    assert.equal(playStateRes.ok, true);
    assert.equal(playStateRes.play.projectionEnabled, true);
    assert.ok(playStateRes.play.atmosphere);

    const workStateRes = await (await fetch(`${baseUrl}/api/work/state`)).json();
    assert.equal(workStateRes.ok, true);
    assert.ok(Array.isArray(workStateRes.work.agents) && workStateRes.work.agents.length > 0);
    assert.ok(workStateRes.work.agents[0].visual && workStateRes.work.agents[0].visual.source);

    const workAgentsRes = await (await fetch(`${baseUrl}/api/work/agents`)).json();
    assert.equal(workAgentsRes.ok, true);
    assert.ok(workAgentsRes.agents[0].visual);

    const legacyAgentsRes = await (await fetch(`${baseUrl}/api/world/agents/unified`)).json();
    assert.equal(legacyAgentsRes.ok, true);
    assert.ok(legacyAgentsRes.agents[0].visual);

    // 3. New Play routes work cleanly
    const orbRes = await (await postJson('/api/play/games/orb-hunt/start', {})).json();
    assert.equal(orbRes.ok, true);
    assert.equal(orbRes.miniGame.active, true);

    const atmoRes = await (await postJson('/api/play/atmosphere', { weather: 'rain' })).json();
    assert.equal(atmoRes.ok, true);
    assert.equal(atmoRes.atmosphere.weather, 'rain');

    // 4. Projection default ON
    const projInit = await (await fetch(`${baseUrl}/api/play/settings/projection`)).json();
    assert.equal(projInit.ok, true);
    assert.equal(projInit.enabled, true);

    const botId = workAgentsRes.agents[0].id;
    const seenBusEvents = [];
    const offAll = srv.eventBus.on('*', (env) => seenBusEvents.push(env.type));

    // Trigger DAG task start + complete + handover with projection ON
    const dagCreate = await (await postJson('/api/world/dag/tasks', {
      title: '도메인 경계 점검',
      assigneeId: botId,
    })).json();
    assert.equal(dagCreate.ok, true);
    const taskId = dagCreate.task.id;

    assert.equal((await postJson(`/api/world/dag/tasks/${encodeURIComponent(taskId)}/start`, { actorId: botId })).status, 200);
    assert.equal((await postJson(`/api/world/dag/tasks/${encodeURIComponent(taskId)}/complete`, {})).status, 200);
    assert.equal((await postJson('/api/world/company/handovers', {
      botId,
      reason: 'login',
      summary: '테스트 인계',
    })).status, 201);

    assert.ok(seenBusEvents.includes('work.task.started'));
    assert.ok(seenBusEvents.includes('work.task.completed'));
    assert.ok(seenBusEvents.includes('work.handover.requested'));
    assert.ok(seenBusEvents.includes('play.reward.granted'));
    assert.ok(seenBusEvents.includes('play.handover.alert'));
    assert.ok(srv.workToPlayProjector.getStatus().projectedCount >= 3);
    offAll();

    // 5. Invalid SSE scope returns 400
    const badScope = await fetch(`${baseUrl}/api/events?scope=bogus`);
    assert.equal(badScope.status, 400);

    // 6. Scoped SSE isolation
    playStream = await openSseStream(`${baseUrl}/api/events?scope=play`);
    workStream = await openSseStream(`${baseUrl}/api/events?scope=work`);
    assert.equal(await playStream.waitFor((evts) => evts.some((e) => e.event === 'state')), true);
    assert.equal(await workStream.waitFor((evts) => evts.some((e) => e.event === 'state')), true);

    await postJson('/api/play/games/coop/relay/start', { partnerId: 'aria' });
    await postJson('/api/world/company/handovers', { botId, reason: 'captcha', summary: 'SSE 격리 확인' });

    assert.equal(await playStream.waitFor((evts) => evts.some((e) => e.event === 'coop_game')), true);
    assert.equal(await workStream.waitFor((evts) => evts.some((e) => e.event === 'company')), true);
    assert.equal(await workStream.waitFor((evts) => evts.some((e) => e.event === 'work.event')), true);
    assert.equal(await playStream.waitFor((evts) => evts.some((e) => e.event === 'play.event')), true);

    assert.equal(playStream.events.some((e) => e.event === 'company' || e.event === 'dag_task' || e.event === 'work.event'), false);
    assert.equal(workStream.events.some((e) => e.event === 'coop_game' || e.event === 'play.event'), false);

    await playStream.close(); playStream = null;
    await workStream.close(); workStream = null;

    // 7. Toggle projection OFF and verify persistence across restart
    const toggleRes = await (await postJson('/api/play/settings/projection', { enabled: false }, 'PUT')).json();
    assert.equal(toggleRes.ok, true);
    assert.equal(toggleRes.enabled, false);

    await srv.close();
    srv = await createYongyeonServer({ dbPath, port: 0, enableBrainBridge: false, syncIntervalMs: 0 });
    info = await srv.start();
    baseUrl = `http://127.0.0.1:${info.port}`;

    const projAfterRestart = await (await fetch(`${baseUrl}/api/play/settings/projection`)).json();
    assert.equal(projAfterRestart.enabled, false);

    const playEventsWhileOff = [];
    const offPlay = srv.eventBus.on('play.*', (env) => playEventsWhileOff.push(env.type));

    const dagCreate2 = await (await postJson('/api/world/dag/tasks', {
      title: 'OFF 상태 독립 작업',
      assigneeId: botId,
    })).json();
    assert.equal(dagCreate2.ok, true);
    assert.equal((await postJson(`/api/world/dag/tasks/${encodeURIComponent(dagCreate2.task.id)}/start`, { actorId: botId })).status, 200);
    assert.equal((await postJson('/api/world/company/handovers', { botId, reason: 'login', summary: 'OFF 검증' })).status, 201);

    const stOff = srv.workToPlayProjector.getStatus();
    assert.equal(stOff.projectedCount, 0);
    assert.ok(stOff.skippedCount >= 2);
    assert.deepEqual(playEventsWhileOff, []);
    offPlay();
  } finally {
    if (playStream) await playStream.close();
    if (workStream) await workStream.close();
    await srv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
