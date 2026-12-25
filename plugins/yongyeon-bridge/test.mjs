import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from './index.js';
import { createYongyeonServer } from '../../apps/yongyeon/src/server/http-server.js';

async function withUrl(url, fn) {
  const previous = process.env.YONGYEON_URL;
  process.env.YONGYEON_URL = url;
  try { return await fn(); } finally {
    if (previous === undefined) delete process.env.YONGYEON_URL;
    else process.env.YONGYEON_URL = previous;
  }
}

test('bridge rejects model-provided and non-loopback operator origins before fetch', async () => {
  const tool = plugin.tools[0];
  assert.ok(tool.functions.every((f) => !('baseUrl' in f.parameters.properties)));
  for (const args of [{ baseUrl: 'http://127.0.0.1:1' }, { baseUrl: 'https://example.invalid' }]) {
    const obs = await tool.execute.observeAsync(args);
    assert.equal(obs.success, false);
    assert.match(obs.error, /baseUrl/);
  }
  await withUrl('https://example.invalid', async () => {
    const obs = await tool.execute.observeAsync();
    assert.equal(obs.success, false);
    assert.match(obs.error, /loopback/);
  });
});

test('bridge handles offline server without throwing', async () => {
  await withUrl('http://127.0.0.1:1', async () => {
    const tool = plugin.tools[0];
    const obs = await tool.execute.observeAsync();
    assert.equal(obs.success, true);
    assert.equal(obs.online, false);
    assert.match(obs.hint, /yongyeon:serve/);
    const act = await tool.execute.actAsync({ action: { type: 'tick' } });
    assert.equal(act.success, false);
    assert.equal(act.online, false);
  });
});

test('bridge observes, simulates without persistence, and acts as Aria only', async () => {
  const srv = createYongyeonServer({ dbPath: ':memory:', port: 0, enableBrainBridge: false });
  const { port } = await srv.start();
  try {
    await withUrl(`http://127.0.0.1:${port}`, async () => {
      const tool = plugin.tools[0];
      const obs = await tool.execute.observeAsync({ includeState: true });
      assert.equal(obs.success, true);
      assert.equal(obs.online, true);
      assert.match(obs.digest, /^<world_observation /);
      assert.equal(obs.world.entities[0].id, 'aria');
      const before = srv.kernel.listRolloutTraces();
      const sim = await tool.execute.simulateRolloutAsync({ goal: 'rest vs craft' });
      assert.equal(sim.success, true);
      assert.ok(sim.simulation.evaluations.length >= 2);
      assert.deepEqual(srv.kernel.listRolloutTraces(), before);
      assert.equal((await tool.execute.actAsync({ action: { type: 'resolve_approval' } })).success, false);
      assert.equal((await tool.execute.actAsync({ action: { type: 'tick', actorId: 'user' } })).success, false);
      const act = await tool.execute.actAsync({ action: { type: 'move', toZoneId: 'craft', direct: true } });
      assert.equal(act.success, true);
      assert.equal(act.world.entities.find((e) => e.id === 'aria').zoneId, 'craft');
    });
  } finally { await srv.close(); }
});
