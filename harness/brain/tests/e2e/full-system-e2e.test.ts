// tests/e2e/full-system-e2e.test.ts
// Comprehensive Full-System E2E Scenario Suite (hermetic temp BRAIN_HOME & BRAIN_WORKSPACE)
// Covers:
//   1. CLI lifecycle (--version, doctor), backup archive create/verify, self-config apply/revert
//   2. Runner initialization, multi-session persistence & slash commands
//   3. Live BrainServer (ephemeral port), auth enforcement (401/200), split sub-routers & SSE snapshot stream
//   4. Autonomous Task queue + TaskWorker start/stop & Doll sanctuary interact endpoint
//   5. Plugin scaffold/load/inspect/unload + PathGuard, ShellGuard & SelfBoundaryGuard Tier-0 invariants
//   6. Layer-5 BrainRuntime services & Layer-0 RunnerFacade wiring invariants

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { PACKAGE_VERSION } from '../../src/infra/version.js';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..', '..');

function httpRequest(
  port: number,
  reqPath: string,
  opts: { method?: string; headers?: Record<string, string>; body?: any } = {}
): Promise<{ status: number; headers: http.IncomingHttpHeaders; raw: string; json: any }> {
  return new Promise((resolve, reject) => {
    const payload = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    const headers: Record<string, string> = { ...(opts.headers || {}) };
    if (payload !== undefined && !headers['content-type'] && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(payload));
    }
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method: opts.method || 'GET',
        headers,
        timeout: 10_000,
      },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let json: any = null;
          try { json = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode || 0, headers: res.headers, raw, json });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error(`HTTP timeout: ${reqPath}`)));
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function readSseSnapshot(port: number, token: string, timeoutMs: number = 6000): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let buf = '';
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        req.destroy();
        reject(new Error(`SSE snapshot timed out after ${timeoutMs}ms (buf=${buf.slice(0, 120)})`));
      }
    }, timeoutMs);

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/v1/events/stream',
        method: 'GET',
        headers: { 'x-brain-token': token },
      },
      (res) => {
        if (res.statusCode !== 200) {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            req.destroy();
            reject(new Error(`SSE returned HTTP ${res.statusCode}`));
          }
          return;
        }
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buf += chunk;
          if (!settled && buf.includes('event: snapshot') && buf.includes('data:')) {
            settled = true;
            clearTimeout(timer);
            req.destroy();
            resolve(buf);
          }
        });
      }
    );
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    req.end();
  });
}

async function run() {
  console.log('🚀 [Full-System E2E] Starting isolated 6-scenario end-to-end verification...\n');

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-full-e2e-'));
  const brainHome = path.join(tmpRoot, 'brain-home');
  const brainWorkspace = path.join(tmpRoot, 'workspace');
  fs.mkdirSync(brainHome, { recursive: true });
  fs.mkdirSync(brainWorkspace, { recursive: true });

  const prevHome = process.env.BRAIN_HOME;
  const prevWs = process.env.BRAIN_WORKSPACE;
  const prevData = process.env.BRAIN_DATA_DIR;
  const prevAuth = process.env.BRAIN_SERVER_AUTH;
  const prevForceAuth = process.env.BRAIN_FORCE_AUTH;
  const prevToken = process.env.BRAIN_SERVER_TOKEN;
  const prevDisableWorker = process.env.BRAIN_DISABLE_WORKER;
  const testToken = 'e2e-test-token-2026';

  process.env.BRAIN_HOME = brainHome;
  process.env.BRAIN_WORKSPACE = brainWorkspace;
  process.env.BRAIN_DATA_DIR = path.join(brainHome, 'data');
  process.env.BRAIN_SERVER_AUTH = 'true';
  process.env.BRAIN_FORCE_AUTH = 'true';
  process.env.BRAIN_SERVER_TOKEN = testToken;
  process.env.BRAIN_DISABLE_WORKER = 'true';

  const { default: runner } = await import('../../src/core/engine/runner.js');
  const { default: stateManager } = await import('../../src/infra/state/index.js');
  const { default: pathGuard } = await import('../../src/guards/path-guard.js');
  const { isReadOnlyShellCommand } = await import('../../src/guards/shell-guard.js');
  const { default: selfBoundaryGuard } = await import('../../src/guards/rsi-boundary.js');
  const { createBackupArchive, verifyBackupArchive } = await import('../../src/infra/backup/index.js');
  const { applySelfSetting, revertSelfSetting } = await import('../../src/infra/config/self-registry.js');
  const { default: assistant } = await import('../../src/modules/tasks/index.js');
  const { default: pluginLoader } = await import('../../src/plugins/index.js');
  const { default: BrainServer } = await import('../../src/server/server.js');
  const { defaultBrainRuntime } = await import('../../src/composition/brain-runtime.js');
  const { getRunnerFacade } = await import('../../src/kernel/contracts/runner.js');
  const { closeAllSqliteDatabases } = await import('../../src/infra/sqlite.js');

  let server: any = null;

  try {
    // ── Scenario 1: CLI Lifecycle, Backup/Verify & Self-Config Apply/Revert ──
    const binPath = path.join(PROJECT_ROOT, 'bin', 'brain.js');
    if (fs.existsSync(path.join(PROJECT_ROOT, 'dist', 'src', 'cli', 'main.js'))) {
      const cliEnv = {
        ...process.env,
        BRAIN_HOME: brainHome,
        BRAIN_WORKSPACE: brainWorkspace,
        NODE_ENV: 'production',
      };
      const verOut = execFileSync(process.execPath, [binPath, '--version'], { encoding: 'utf8', env: cliEnv, windowsHide: true });
      assert.ok(verOut.includes(PACKAGE_VERSION), `Unexpected CLI --version output: ${verOut} (expected ${PACKAGE_VERSION})`);
      const doctorOut = execFileSync(process.execPath, [binPath, 'doctor'], { encoding: 'utf8', env: cliEnv, windowsHide: true });
      assert.ok(doctorOut.length > 0, 'brain doctor must return diagnostic output');
    }

    pathGuard.setWorkspaceRoot(brainWorkspace);
    const session = await runner.initialize();
    assert.ok(session && session.sessionId, 'runner.initialize() must return valid session');

    const backupRes = await createBackupArchive({
      brainHome,
      scopes: ['config', 'memory'],
      label: 'e2e-check',
    });
    assert.ok(fs.existsSync(backupRes.archivePath), 'Backup archive must exist on disk');
    const verifyRes = verifyBackupArchive(backupRes.archivePath);
    assert.strictEqual(verifyRes.valid, true, `Backup verification failed: ${verifyRes.errors?.join('; ')}`);

    const applied = await applySelfSetting({
      key: 'approval.mode',
      value: 'auto',
      reason: 'E2E scenario 1 check',
      actor: 'e2e',
    });
    assert.strictEqual(applied.success, true, `applySelfSetting failed: ${applied.message}`);
    const reverted = await revertSelfSetting(applied.changeId!);
    assert.strictEqual(reverted.success, true, `revertSelfSetting failed: ${reverted.message}`);
    console.log('  ✅ Scenario 1: CLI lifecycle, backup create/verify & self-config apply/revert');

    // ── Scenario 2: Multi-session persistence & Slash Commands ──
    const s2 = stateManager.loadSession('e2e-session-2');
    s2.history = [{ turn: 1, timestamp: new Date().toISOString(), input: 'ping', output: 'pong' }];
    stateManager.saveSession(s2);
    const reloaded = stateManager.loadSession('e2e-session-2');
    assert.strictEqual(reloaded.history?.length, 1);

    for (const cmd of [
      '/status',
      '/model',
      '/profile',
      '/budget',
      '/chronicle add E2E Milestone | Verified full-system E2E run',
      '/chronicle',
      '/skills',
      '/plugins',
      '/rsi status',
      '/doll status',
      '/approve status',
    ]) {
      const cmdRes = await runner.handleSlashCommand(session, cmd);
      assert.ok(cmdRes && typeof cmdRes.output === 'string' && cmdRes.output.length > 0, `Slash command '${cmd}' returned empty output`);
    }
    console.log('  ✅ Scenario 2: Multi-session persistence & 11 slash commands');

    // ── Scenario 3: Live BrainServer + Auth + Split Sub-Routers + SSE ──
    server = new BrainServer(0, '127.0.0.1', { skipRuntimeInit: true });
    await server.start();
    const addr = server.server.address() as { port: number };
    const port = addr.port;
    const authHeaders = { 'x-brain-token': testToken };

    // Health is public; /v1/models requires token
    const healthRes = await httpRequest(port, '/v1/health');
    assert.strictEqual(healthRes.status, 200);
    assert.strictEqual(healthRes.json?.status, 'healthy');

    const unauthRes = await httpRequest(port, '/v1/models');
    assert.strictEqual(unauthRes.status, 401, 'Unauthenticated /v1/models must return 401 when auth is enabled');

    for (const ep of [
      '/v1/models',
      '/v1/models/routing',
      '/v1/models/decision/metrics',
      '/v1/skills',
      '/v1/plugins',
      '/v1/plugins/catalog',
      '/v1/profiles',
      '/v1/dashboard/overview',
      '/v1/rsi/status',
      '/v1/rsi/diagnoses',
      '/v1/dolls/status',
    ]) {
      const r = await httpRequest(port, ep, { headers: authHeaders });
      assert.strictEqual(r.status, 200, `GET ${ep} expected 200, got ${r.status}: ${r.raw.slice(0, 180)}`);
    }

    const dryRunRes = await httpRequest(port, '/v1/world-model/dry-run', {
      method: 'POST',
      headers: authHeaders,
      body: { actions: ['ls -la'] },
    });
    assert.strictEqual(dryRunRes.status, 200, `POST /v1/world-model/dry-run failed: ${dryRunRes.raw}`);

    const ssePayload = await readSseSnapshot(port, testToken);
    assert.ok(ssePayload.includes('event: snapshot'), 'SSE stream must emit snapshot event');
    console.log(`  ✅ Scenario 3: Live BrainServer (: ${port}), auth 401/200, 12 routes & SSE snapshot`);

    // ── Scenario 4: Autonomous Task Queue, Worker & Doll Sanctuary Contract ──
    const task = assistant.enqueueTask({
      title: 'E2E Queued Task',
      prompt: 'noop verification',
      priority: 'normal',
      scheduledAt: new Date(Date.now() + 60_000).toISOString(),
    });
    assert.ok(task?.id);
    const listed = assistant.listTasks();
    assert.ok(listed.some((t: any) => t.id === task.id));
    assistant.cancelTask(task.id, 'E2E cleanup');
    assistant.startWorker(runner);
    assistant.stopWorker();

    const interactRes = await httpRequest(port, '/v1/dolls/interact', {
      method: 'POST',
      headers: authHeaders,
      body: { eventId: 'e2e-evt-1', type: 'pet', source: 'yongyeon' },
    });
    assert.ok([200, 400, 404, 409].includes(interactRes.status), `Unexpected /v1/dolls/interact status: ${interactRes.status}`);
    console.log('  ✅ Scenario 4: Task queue, worker lifecycle & Doll sanctuary endpoint');

    // ── Scenario 5: Plugin Scaffold/Load/Unload & Security Guardrails ──
    const scaffold = pluginLoader.scaffoldPlugin('e2e-temp-plugin', {
      description: 'Temporary E2E plugin',
      overwrite: true,
    });
    assert.strictEqual(scaffold.success, true, `scaffoldPlugin failed: ${scaffold.error}`);
    const loaded = await pluginLoader.loadFromDirectory(scaffold.pluginDir!);
    assert.ok(loaded && loaded.name === 'e2e-temp-plugin', 'Scaffolded plugin must load cleanly');
    assert.ok(pluginLoader.getPluginDetails().some((p: any) => p.name === 'e2e-temp-plugin'));
    const unloaded = await pluginLoader.unloadPlugin('e2e-temp-plugin');
    assert.strictEqual(unloaded, true, 'Loaded plugin must unload cleanly');

    assert.strictEqual(pathGuard.isPathSafe('C:\\Windows\\System32\\cmd.exe').isSafe, false, 'PathGuard must block Windows System32');
    assert.strictEqual(pathGuard.isPathSafe(path.join(brainWorkspace, '.env')).isSafe, false, 'PathGuard must block .env secret file');
    assert.strictEqual(isReadOnlyShellCommand('rm -rf /'), false, 'ShellGuard must reject destructive rm -rf /');
    assert.strictEqual(selfBoundaryGuard.classifyPath(path.join(PROJECT_ROOT, 'src', 'guards', 'rsi-boundary.ts')).tier, 0, 'SelfBoundaryGuard must classify itself as Tier 0');
    console.log('  ✅ Scenario 5: Plugin scaffold/load/unload & Path/Shell/RSI Tier-0 guardrails');

    // ── Scenario 6: Architecture Runtime Invariants ──
    const serviceNames = defaultBrainRuntime.healthSnapshot().services.map((s) => s.name);
    for (const required of ['mcp-client', 'plugin-loader', 'desktop-driver']) {
      assert.ok(serviceNames.includes(required), `Missing BrainRuntime service: ${required}`);
    }
    assert.ok(getRunnerFacade(), 'Layer-0 RunnerFacade must be registered');
    console.log(`  ✅ Scenario 6: BrainRuntime (${serviceNames.join(', ')}) & RunnerFacade invariants`);

    console.log('\n🎉 ALL 6 FULL-SYSTEM E2E SCENARIOS PASSED!\n');
  } finally {
    if (server) {
      await server.stopAsync().catch(() => {});
    }
    assistant.stopWorker();
    assistant.close?.();
    closeAllSqliteDatabases();
    if (prevHome === undefined) delete process.env.BRAIN_HOME; else process.env.BRAIN_HOME = prevHome;
    if (prevWs === undefined) delete process.env.BRAIN_WORKSPACE; else process.env.BRAIN_WORKSPACE = prevWs;
    if (prevData === undefined) delete process.env.BRAIN_DATA_DIR; else process.env.BRAIN_DATA_DIR = prevData;
    if (prevAuth === undefined) delete process.env.BRAIN_SERVER_AUTH; else process.env.BRAIN_SERVER_AUTH = prevAuth;
    if (prevForceAuth === undefined) delete process.env.BRAIN_FORCE_AUTH; else process.env.BRAIN_FORCE_AUTH = prevForceAuth;
    if (prevToken === undefined) delete process.env.BRAIN_SERVER_TOKEN; else process.env.BRAIN_SERVER_TOKEN = prevToken;
    if (prevDisableWorker === undefined) delete process.env.BRAIN_DISABLE_WORKER; else process.env.BRAIN_DISABLE_WORKER = prevDisableWorker;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('❌ Full-System E2E failed:', err);
  process.exit(1);
});
