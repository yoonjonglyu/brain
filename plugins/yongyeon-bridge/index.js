// plugins/yongyeon-bridge/index.js
// Optional Brain plugin exposing Yongyeon (龍淵) World Model lifecycle, observation, action, and What-if rollout tools.
// Gracefully reports offline when apps/yongyeon server is not running.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const { definePlugin } = await import('@ryuislabs/brain-plugin-sdk').catch(() => import('../sdk/index.js'));

// A process we just spawned is identified by its ChildProcess handle, not by a
// potentially slow or unavailable shell/CIM lookup of a numeric PID.
const managedChildren = new Map();

function resolveBaseUrl() {
  const url = new URL(process.env.YONGYEON_URL || 'http://127.0.0.1:3299');
  // Only the operator's configuration may choose a local endpoint. No model-provided routing.
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('YONGYEON_URL must be a loopback HTTP origin');
  }
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  const port = url.port ? Number(url.port) : 80;
  return { origin: url.origin, hostname: url.hostname, port };
}

function getManagedPidPath() {
  const brainHome = (process.env.BRAIN_HOME || '').trim() || path.join(os.homedir(), '.brain');
  const dataDir = (process.env.BRAIN_DATA_DIR || '').trim() || path.join(brainHome, 'data');
  return path.join(dataDir, 'yongyeon', 'yongyeon.pid');
}

function readManagedPid() {
  try {
    const pidFile = getManagedPidPath();
    if (!fs.existsSync(pidFile)) return null;
    const raw = fs.readFileSync(pidFile, 'utf8').trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function writeManagedPid(pid) {
  const pidFile = getManagedPidPath();
  fs.mkdirSync(path.dirname(pidFile), { recursive: true });
  fs.writeFileSync(pidFile, `${pid}\n`, 'utf8');
}

function removeManagedPid(expectedPid) {
  try {
    const pidFile = getManagedPidPath();
    if (expectedPid !== undefined && readManagedPid() !== expectedPid) return;
    if (fs.existsSync(pidFile)) fs.rmSync(pidFile, { force: true });
  } catch {}
}

function trackManagedChild(child) {
  const pidFile = getManagedPidPath();
  managedChildren.set(pidFile, child);
  const forget = () => {
    if (managedChildren.get(pidFile) === child) managedChildren.delete(pidFile);
  };
  child.once('exit', forget);
  child.once('error', forget);
}

function managedChildFor(pid) {
  const child = managedChildren.get(getManagedPidPath());
  return child?.pid === pid ? child : null;
}

function managedProcessAlive(pid, child) {
  return child
    ? child.exitCode === null && child.signalCode === null
    : isProcessAlive(pid);
}

async function waitForManagedExit(pid, child, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (managedProcessAlive(pid, child) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return !managedProcessAlive(pid, child);
}

function isProcessAlive(pid) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function isYongyeonProcess(pid) {
  if (!pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    if (process.platform === 'win32') {
      const out = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`],
        { encoding: 'utf8', windowsHide: true, timeout: 3000 }
      );
      return /yongyeon/i.test(String(out || ''));
    }
    const out = execFileSync('ps', ['-p', String(pid), '-o', 'args='], { encoding: 'utf8', timeout: 3000 });
    return /yongyeon/i.test(String(out || ''));
  } catch {
    return false;
  }
}

function resolveYongyeonCliPath() {
  const explicit = (process.env.YONGYEON_CLI_PATH || '').trim();
  if (explicit && fs.existsSync(explicit)) return path.resolve(explicit);

  const candidates = new Set([
    // Monorepo dev checkout (plugins/yongyeon-bridge -> apps/yongyeon)
    path.resolve(import.meta.dirname, '../../apps/yongyeon/src/cli.js'),
    // Bundled inside harness/brain/dist/bundled-plugins/yongyeon-bridge
    path.resolve(import.meta.dirname, '../../bundled-apps/yongyeon/src/cli.js'),
    // Installed inside <BRAIN_HOME>/plugins/yongyeon-bridge with global workspace sibling
    path.resolve(import.meta.dirname, '../../../apps/yongyeon/src/cli.js'),
  ]);

  for (const envRoot of [process.env.BRAIN_REPO_ROOT, process.env.BRAIN_INSTALL_DIR]) {
    const trimmed = String(envRoot || '').trim();
    if (!trimmed) continue;
    const base = path.resolve(trimmed);
    candidates.add(path.join(base, 'apps', 'yongyeon', 'src', 'cli.js'));
    candidates.add(path.join(base, 'dist', 'bundled-apps', 'yongyeon', 'src', 'cli.js'));
    candidates.add(path.join(base, 'bundled-apps', 'yongyeon', 'src', 'cli.js'));
  }

  if (process.argv[1]) {
    const argvDir = path.dirname(path.resolve(process.argv[1]));
    candidates.add(path.resolve(argvDir, '../apps/yongyeon/src/cli.js'));
    candidates.add(path.resolve(argvDir, '../../apps/yongyeon/src/cli.js'));
    candidates.add(path.resolve(argvDir, '../../../apps/yongyeon/src/cli.js'));
    candidates.add(path.resolve(argvDir, '../../../../apps/yongyeon/src/cli.js'));
    candidates.add(path.resolve(argvDir, '../bundled-apps/yongyeon/src/cli.js'));
    candidates.add(path.resolve(argvDir, '../../bundled-apps/yongyeon/src/cli.js'));
  }

  candidates.add(path.resolve(process.cwd(), 'apps/yongyeon/src/cli.js'));
  candidates.add(path.resolve(process.cwd(), '../../apps/yongyeon/src/cli.js'));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function openLoopbackInBrowser(originUrl) {
  const parsed = new URL(originUrl);
  if (parsed.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(parsed.hostname)) {
    throw new Error('Refusing to open non-loopback URL');
  }
  if (process.platform === 'win32') {
    const child = spawn('cmd.exe', ['/c', 'start', '', originUrl], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.unref();
    return true;
  }
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(opener, [originUrl], { detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

async function callYongyeon(baseUrl, pathname, { method = 'GET', body, timeoutMs = 4000 } = {}) {
  try {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    return { online: true, ok: res.ok, status: res.status, data };
  } catch (err) {
    return {
      online: false,
      ok: false,
      status: 0,
      error: err?.message || 'Yongyeon server unreachable',
      hint: 'Start Yongyeon via `yongyeon_world.startAsync()` or `brain yongyeon` (or `npm run yongyeon:serve` in the monorepo, default http://127.0.0.1:3299).',
    };
  }
}

export default definePlugin({
  name: 'yongyeon-bridge',
  version: '0.2.0',
  description: 'Bridge toolset allowing Brain agents/DOLL to start, stop, inspect, observe, act inside, and run What-if rollouts in Yongyeon.',
  tools: [
    {
      name: 'yongyeon_world',
      description: 'Manage lifecycle and interact with the Yongyeon (龍淵) 3D sanctuary & headless world model.',
      version: '0.2.0',
      category: 'world',
      invocationMode: 'object',
      functions: [
        {
          name: 'statusAsync',
          description: 'Check whether the local Yongyeon server is running, including its loopback URL, managed PID, and current world tick.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {},
          },
        },
        {
          name: 'startAsync',
          description: 'Start the local Yongyeon 3D sanctuary server in the background if not already running and wait until it responds.',
          riskTier: 2,
          parameters: {
            type: 'object',
            properties: {
              openBrowser: { type: 'boolean', description: 'Optionally open the local Yongyeon URL in the default browser.' },
            },
          },
        },
        {
          name: 'stopAsync',
          description: 'Stop the managed Yongyeon background server process started by Brain and clean up its PID file.',
          riskTier: 2,
          parameters: {
            type: 'object',
            properties: {},
          },
        },
        {
          name: 'observeAsync',
          description: 'Read the bounded <world_observation> digest (and optional full state) from Yongyeon.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              actorId: { type: 'string' },
              includeState: { type: 'boolean' },
            },
          },
        },
        {
          name: 'actAsync',
          description: 'Commit a deterministic world action (move, interact, speak, spawn_spirit, despawn_spirit, tick).',
          riskTier: 2,
          parameters: {
            type: 'object',
            properties: {
              action: { type: 'object' },
            },
            required: ['action'],
          },
        },
        {
          name: 'simulateRolloutAsync',
          description: 'Run a zero-side-effect k-step What-if rollout comparing candidate plans against drive utilities.',
          riskTier: 1,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              goal: { type: 'string' },
              actorId: { type: 'string' },
              candidatePlans: { type: 'array' },
              maxSteps: { type: 'number' },
            },
          },
        },
      ],
      execute: {
        async statusAsync({ baseUrl } = {}) {
          if (baseUrl !== undefined) return { success: false, online: false, error: 'Model-provided baseUrl is not allowed; configure YONGYEON_URL.' };
          let endpoint;
          try { endpoint = resolveBaseUrl(); } catch (err) { return { success: false, online: false, error: err.message }; }
          const managedPid = readManagedPid();
          const pidAlive = isProcessAlive(managedPid);
          if (managedPid && !pidAlive) removeManagedPid();

          const st = await callYongyeon(endpoint.origin, '/api/world/state', { timeoutMs: 2500 });
          if (!st.online) {
            return {
              success: true,
              online: false,
              url: endpoint.origin,
              pid: pidAlive ? managedPid : null,
              tickSeq: null,
              zones: [],
              hint: st.hint,
            };
          }
          const world = st.data?.world || {};
          return {
            success: true,
            online: true,
            url: endpoint.origin,
            pid: pidAlive ? managedPid : null,
            tickSeq: typeof world.tickSeq === 'number' ? world.tickSeq : null,
            zones: Array.isArray(world.zones) ? world.zones.map((z) => z.id || z) : [],
          };
        },

        async startAsync({ openBrowser = false, baseUrl } = {}) {
          if (baseUrl !== undefined) return { success: false, online: false, error: 'Model-provided baseUrl is not allowed; configure YONGYEON_URL.' };
          let endpoint;
          try { endpoint = resolveBaseUrl(); } catch (err) { return { success: false, online: false, error: err.message }; }

          const existing = await callYongyeon(endpoint.origin, '/api/world/state', { timeoutMs: 1500 });
          if (existing.online) {
            const managedPid = readManagedPid();
            let browserOpened = false;
            if (openBrowser) {
              try { browserOpened = openLoopbackInBrowser(endpoint.origin); } catch {}
            }
            return {
              success: true,
              online: true,
              alreadyRunning: true,
              started: false,
              url: endpoint.origin,
              pid: isProcessAlive(managedPid) ? managedPid : null,
              browserOpened,
            };
          }

          const cliPath = resolveYongyeonCliPath();
          if (!cliPath) {
            return {
              success: false,
              online: false,
              error: 'Yongyeon CLI entry (apps/yongyeon/src/cli.js) not found.',
              hint: 'Run `npm run build` in harness/brain or install from the repository checkout.',
            };
          }

          const child = spawn(
            process.execPath,
            [cliPath, 'serve', '--port', String(endpoint.port)],
            {
              detached: true,
              windowsHide: true,
              stdio: 'ignore',
              env: { ...process.env },
            }
          );
          if (!child.pid) {
            child.once('error', () => {});
            return { success: false, online: false, error: 'Failed to spawn Yongyeon background process.' };
          }
          trackManagedChild(child);
          child.unref();
          writeManagedPid(child.pid);

          const deadline = Date.now() + 6000;
          let ready = false;
          while (Date.now() < deadline) {
            const probe = await callYongyeon(endpoint.origin, '/api/world/state', { timeoutMs: 600 });
            if (probe.online && probe.ok) {
              ready = true;
              break;
            }
            if (!isProcessAlive(child.pid)) break;
            await new Promise((r) => setTimeout(r, 250));
          }

          if (!ready) {
            return {
              success: false,
              online: false,
              started: false,
              pid: isProcessAlive(child.pid) ? child.pid : null,
              url: endpoint.origin,
              error: `Yongyeon did not respond at ${endpoint.origin} within 6s.`,
            };
          }

          let browserOpened = false;
          if (openBrowser) {
            try { browserOpened = openLoopbackInBrowser(endpoint.origin); } catch {}
          }
          return {
            success: true,
            online: true,
            alreadyRunning: false,
            started: true,
            pid: child.pid,
            url: endpoint.origin,
            browserOpened,
          };
        },

        async stopAsync({ baseUrl } = {}) {
          if (baseUrl !== undefined) return { success: false, online: false, error: 'Model-provided baseUrl is not allowed; configure YONGYEON_URL.' };
          let endpoint;
          try { endpoint = resolveBaseUrl(); } catch (err) { return { success: false, online: false, error: err.message }; }

          const managedPid = readManagedPid();
          const child = managedChildFor(managedPid);
          if (!managedPid || !managedProcessAlive(managedPid, child)) {
            removeManagedPid(managedPid);
            const probe = await callYongyeon(endpoint.origin, '/api/world/state', { timeoutMs: 1000 });
            return {
              success: true,
              stopped: false,
              online: probe.online,
              pid: null,
              reason: probe.online
                ? 'Yongyeon is running externally (no managed PID file). Stop it from its launching terminal.'
                : 'not running',
            };
          }

          // For a process started in an earlier plugin instance, fail closed if
          // its identity cannot be verified. Keep the PID file for a safe retry.
          if (!child && !isYongyeonProcess(managedPid)) {
            return { success: false, stopped: false, pid: managedPid, error: 'Unable to verify the managed Yongyeon process; PID retained.' };
          }

          const signal = (name) => child ? child.kill(name) : process.kill(managedPid, name);
          try {
            signal('SIGTERM');
          } catch (err) {
            if (managedProcessAlive(managedPid, child)) {
              return { success: false, stopped: false, pid: managedPid, error: err?.message || String(err) };
            }
          }

          if (!await waitForManagedExit(managedPid, child, 4000)) {
            // A persisted numeric PID must still match before escalation.
            if (!child && !isYongyeonProcess(managedPid)) {
              return { success: false, stopped: false, pid: managedPid, error: 'Unable to re-verify Yongyeon before forced stop; PID retained.' };
            }
            try { signal('SIGKILL'); } catch {}
            if (!await waitForManagedExit(managedPid, child, 4000)) {
              return { success: false, stopped: false, pid: managedPid, error: 'Yongyeon did not exit after stop; PID retained.' };
            }
          }
          removeManagedPid(managedPid);

          const probe = await callYongyeon(endpoint.origin, '/api/world/state', { timeoutMs: 800 });
          return {
            success: true,
            stopped: true,
            online: probe.online,
            pid: managedPid,
          };
        },

        async observeAsync({ actorId = 'aria', includeState = false, baseUrl } = {}) {
          if (baseUrl !== undefined) return { success: false, online: false, error: 'Model-provided baseUrl is not allowed; configure YONGYEON_URL.' };
          let endpoint;
          try { endpoint = resolveBaseUrl(); } catch (err) { return { success: false, online: false, error: err.message }; }
          const obs = await callYongyeon(endpoint.origin, `/api/world/observation?actorId=${encodeURIComponent(actorId)}`);
          if (!obs.online) {
            return { success: true, online: false, error: obs.error, hint: obs.hint };
          }
          if (!includeState) {
            return { success: obs.ok, online: true, ...obs.data };
          }
          const st = await callYongyeon(endpoint.origin, '/api/world/state');
          return { success: obs.ok && st.ok, online: true, ...obs.data, world: st.data?.world || null };
        },

        async actAsync({ action, baseUrl } = {}) {
          if (baseUrl !== undefined) return { success: false, online: false, error: 'Model-provided baseUrl is not allowed; configure YONGYEON_URL.' };
          let endpoint;
          try { endpoint = resolveBaseUrl(); } catch (err) { return { success: false, online: false, error: err.message }; }
          const allowed = ['move', 'interact', 'speak', 'spawn_spirit', 'despawn_spirit', 'tick'];
          if (!action || !allowed.includes(action.type) || (action.actorId && action.actorId !== 'aria')) {
            return { success: false, online: false, error: 'Agent actions must use an allowed world action as Aria; approval decisions are user-only.' };
          }
          const res = await callYongyeon(endpoint.origin, '/api/world/act', { method: 'POST', body: { action: { ...action, actorId: 'aria' } } });
          if (!res.online) {
            return { success: false, online: false, error: res.error, hint: res.hint };
          }
          return { success: res.ok, online: true, ...res.data };
        },

        async simulateRolloutAsync({ goal, actorId = 'aria', candidatePlans, maxSteps = 8, baseUrl } = {}) {
          if (baseUrl !== undefined) return { success: false, online: false, error: 'Model-provided baseUrl is not allowed; configure YONGYEON_URL.' };
          let endpoint;
          try { endpoint = resolveBaseUrl(); } catch (err) { return { success: false, online: false, error: err.message }; }
          const res = await callYongyeon(endpoint.origin, '/api/world/simulate', {
            method: 'POST',
            body: { goal, actorId, candidatePlans, maxSteps, saveTrace: false },
          });
          if (!res.online) {
            return { success: false, online: false, error: res.error, hint: res.hint };
          }
          return { success: res.ok, online: true, ...res.data };
        },
      },
    },
  ],
});
