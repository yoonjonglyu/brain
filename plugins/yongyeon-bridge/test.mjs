// plugins/yongyeon-bridge/test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import plugin from './index.js';
import { createYongyeonServer } from '../../apps/yongyeon/src/server/http-server.js';

test('yongyeon-bridge handles offline server gracefully without throwing', async () => {
  const tool = plugin.tools[0];
  const obs = await tool.execute.observeAsync({ baseUrl: 'http://127.0.0.1:1' });
  assert.equal(obs.success, true);
  assert.equal(obs.online, false);
  assert.match(obs.hint, /yongyeon:serve/);

  const act = await tool.execute.actAsync({
    action: { type: 'tick' },
    baseUrl: 'http://127.0.0.1:1',
  });
  assert.equal(act.success, false);
  assert.equal(act.online, false);
});

test('yongyeon-bridge round-trips observe, simulate, and act against live Yongyeon server', async () => {
  const srv = createYongyeonServer({
    dbPath: ':memory:',
    port: 0,
    enableBrainBridge: false,
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tool = plugin.tools[0];

  try {
    const obs = await tool.execute.observeAsync({ baseUrl, includeState: true });
    assert.equal(obs.success, true);
    assert.equal(obs.online, true);
    assert.match(obs.digest, /^<world_observation /);
    assert.equal(obs.world.entities[0].id, 'aria');

    const sim = await tool.execute.simulateRolloutAsync({
      baseUrl,
      goal: '휴식 vs 정화 비교',
    });
    assert.equal(sim.success, true);
    assert.ok(sim.simulation.evaluations.length >= 2);

    const act = await tool.execute.actAsync({
      baseUrl,
      action: { type: 'move', actorId: 'aria', toZoneId: 'craft', direct: true },
    });
    assert.equal(act.success, true);
    assert.equal(act.world.entities.find((e) => e.id === 'aria').zoneId, 'craft');
  } finally {
    await srv.close();
  }
});
