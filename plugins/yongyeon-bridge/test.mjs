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

test('bridge manages background start, status, idempotent restart, observe, and stop lifecycle', async () => {
  const fs = await import('node:fs');
  const net = await import('node:net');
  const os = await import('node:os');
  const path = await import('node:path');

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-yy-life-'));
  const prevHome = process.env.BRAIN_HOME;
  const prevData = process.env.BRAIN_DATA_DIR;
  const prevCli = process.env.YONGYEON_CLI_PATH;
  const prevBrainUrl = process.env.BRAIN_API_URL;
  const startedPids = [];

  const freePort = await new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address();
      s.close(() => resolve(addr.port));
    });
    s.on('error', reject);
  });

  process.env.BRAIN_HOME = tmpHome;
  delete process.env.BRAIN_DATA_DIR;
  // Never connect the synthetic sanctuary to an operator's live gateway.
  process.env.BRAIN_API_URL = 'http://127.0.0.1:1';
  process.env.YONGYEON_CLI_PATH = path.resolve(import.meta.dirname, '../../apps/yongyeon/src/cli.js');

  const tool = plugin.tools[0];
  try {
    await withUrl(`http://127.0.0.1:${freePort}`, async () => {
      const st0 = await tool.execute.statusAsync();
      assert.equal(st0.success, true);
      assert.equal(st0.online, false);

      const started = await tool.execute.startAsync({ openBrowser: false });
      assert.equal(started.success, true);
      assert.equal(started.online, true);
      assert.equal(started.started, true);
      assert.ok(started.pid > 0);
      startedPids.push(started.pid);

      const pidFile = path.join(tmpHome, 'data', 'yongyeon', 'yongyeon.pid');
      assert.equal(fs.existsSync(pidFile), true);

      const again = await tool.execute.startAsync({ openBrowser: false });
      assert.equal(again.success, true);
      assert.equal(again.alreadyRunning, true);

      const obs = await tool.execute.observeAsync();
      assert.equal(obs.success, true);
      assert.equal(obs.online, true);

      // The plugin owns this child handle, so stopping must not depend on
      // PowerShell/CIM or ps being accessible in PATH (e.g. slow CI startup).
      const prevPath = process.env.PATH;
      let stopped;
      try {
        process.env.PATH = tmpHome;
        stopped = await tool.execute.stopAsync();
      } finally {
        if (prevPath === undefined) delete process.env.PATH;
        else process.env.PATH = prevPath;
      }
      assert.equal(stopped.success, true, stopped.error);
      assert.equal(stopped.stopped, true);
      assert.equal(stopped.online, false);
      assert.throws(() => process.kill(started.pid, 0), { code: 'ESRCH' });
      assert.equal(fs.existsSync(pidFile), false);

      const stAfter = await tool.execute.statusAsync();
      assert.equal(stAfter.online, false);

      // Verify BRAIN_INSTALL_DIR fallback discovery works without explicit YONGYEON_CLI_PATH
      delete process.env.YONGYEON_CLI_PATH;
      const prevInstallDir = process.env.BRAIN_INSTALL_DIR;
      process.env.BRAIN_INSTALL_DIR = path.resolve(import.meta.dirname, '../..');
      try {
        const startedFallback = await tool.execute.startAsync({ openBrowser: false });
        assert.equal(startedFallback.success, true);
        assert.equal(startedFallback.online, true);
        assert.ok(startedFallback.pid > 0);
        startedPids.push(startedFallback.pid);
        const stoppedFallback = await tool.execute.stopAsync();
        assert.equal(stoppedFallback.success, true, stoppedFallback.error);
        assert.equal(stoppedFallback.stopped, true);
        assert.equal(stoppedFallback.online, false);
        assert.throws(() => process.kill(startedFallback.pid, 0), { code: 'ESRCH' });
        assert.equal(fs.existsSync(pidFile), false);
      } finally {
        if (prevInstallDir === undefined) delete process.env.BRAIN_INSTALL_DIR;
        else process.env.BRAIN_INSTALL_DIR = prevInstallDir;
      }
    });
  } finally {
    try {
      const cleanup = await withUrl(`http://127.0.0.1:${freePort}`, () => tool.execute.stopAsync());
      assert.equal(cleanup.success, true, cleanup.error);
      for (const pid of startedPids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
      // Only remove our isolated directory after managed children have exited.
      fs.rmSync(tmpHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } finally {
      if (prevHome === undefined) delete process.env.BRAIN_HOME;
      else process.env.BRAIN_HOME = prevHome;
      if (prevData === undefined) delete process.env.BRAIN_DATA_DIR;
      else process.env.BRAIN_DATA_DIR = prevData;
      if (prevCli === undefined) delete process.env.YONGYEON_CLI_PATH;
      else process.env.YONGYEON_CLI_PATH = prevCli;
      if (prevBrainUrl === undefined) delete process.env.BRAIN_API_URL;
      else process.env.BRAIN_API_URL = prevBrainUrl;
    }
  }
});
