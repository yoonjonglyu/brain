import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import plugin from './index.js';

const SIDECAR_SCRIPT = path.resolve(import.meta.dirname, 'sidecar', 'server.py');

async function withUrl(url, fn) {
  const previous = process.env.GNM_SIDECAR_URL;
  process.env.GNM_SIDECAR_URL = url;
  try {
    return await fn();
  } finally {
    if (previous === undefined) delete process.env.GNM_SIDECAR_URL;
    else process.env.GNM_SIDECAR_URL = previous;
  }
}

async function startMockSidecar() {
  const pyBin = process.platform === 'win32' ? 'python' : 'python3';
  const child = spawn(pyBin, [SIDECAR_SCRIPT, '--backend', 'mock', '--port', '0'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk.toString('utf8');
  });
  const url = await new Promise((resolve, reject) => {
    let stdout = '';
    const timer = setTimeout(() => reject(new Error(`Sidecar timeout. stderr=${stderr}`)), 8000);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      const m = stdout.match(/READY\s+(http:\/\/127\.0\.0\.1:\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!stdout.includes('READY')) {
        reject(new Error(`Sidecar exited early (${code}). stderr=${stderr}`));
      }
    });
  });
  return {
    url,
    async close() {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    },
  };
}

test('gnm-perception rejects model-provided URLs and non-loopback operator origins', async () => {
  const tool = plugin.tools[0];
  assert.equal(tool.name, 'gnm_perception');
  assert.ok(tool.functions.every((f) => !('baseUrl' in (f.parameters?.properties || {}))));
  assert.ok(tool.functions.every((f) => !('url' in (f.parameters?.properties || {}))));

  for (const args of [{ baseUrl: 'http://127.0.0.1:3399' }, { url: 'https://example.invalid' }]) {
    const res = await tool.execute.statusAsync(args);
    assert.equal(res.success, false);
    assert.match(res.error, /baseUrl|url/i);
  }

  await withUrl('https://example.invalid', async () => {
    const res = await tool.execute.statusAsync();
    assert.equal(res.success, false);
    assert.match(res.error, /loopback/i);
  });
});

test('gnm-perception handles offline sidecar gracefully without throwing', async () => {
  await withUrl('http://127.0.0.1:1', async () => {
    const tool = plugin.tools[0];
    const st = await tool.execute.statusAsync();
    assert.equal(st.success, true);
    assert.equal(st.online, false);
    assert.match(st.hint, /server\.py/);

    const aff = await tool.execute.getAffectSummaryAsync();
    assert.equal(aff.success, true);
    assert.equal(aff.online, false);

    const start = await tool.execute.startCaptureAsync({ mode: 'mock', fps: 12 });
    assert.equal(start.success, false);
    assert.equal(start.online, false);
  });
});

test('gnm-perception sidecar supports opt-in mock capture, OpenXR frames, affect summary & clean stop', async () => {
  const sidecar = await startMockSidecar();
  try {
    await withUrl(sidecar.url, async () => {
      const tool = plugin.tools[0];

      // Capture starts OFF by default
      const st0 = await tool.execute.statusAsync();
      assert.equal(st0.success, true);
      assert.equal(st0.online, true);
      assert.equal(st0.capturing, false);

      // Start opt-in mock capture
      const started = await tool.execute.startCaptureAsync({ mode: 'mock', fps: 12 });
      assert.equal(started.success, true);
      assert.equal(started.capturing, true);
      assert.equal(started.backend, 'mock');

      await new Promise((r) => setTimeout(r, 320));

      // Verify raw numeric OpenXR frame & privacy (no pixel/image payload)
      const frameRes = await (await fetch(`${sidecar.url}/api/frame/latest`)).json();
      assert.equal(frameRes.ok, true);
      assert.ok(frameRes.frame);
      assert.equal(typeof frameRes.frame.blendshapes.lipCornerPullerL, 'number');
      assert.equal(typeof frameRes.frame.headPose.yaw, 'number');
      assert.equal('image' in frameRes.frame, false);
      assert.equal('pixels' in frameRes.frame, false);

      // Verify aggregated affect summary via plugin tool
      const aff = await tool.execute.getAffectSummaryAsync();
      assert.equal(aff.success, true);
      assert.equal(aff.online, true);
      assert.ok(aff.sampleCount >= 1);
      assert.ok(aff.valence >= -1 && aff.valence <= 1);
      assert.ok(aff.arousal >= 0 && aff.arousal <= 1);
      assert.ok(aff.attention >= 0 && aff.attention <= 1);
      assert.ok(aff.fatigue >= 0 && aff.fatigue <= 1);
      assert.ok(['happy', 'calm', 'focused', 'surprised', 'tired', 'tense'].includes(aff.dominantEmotion));

      // Verify loopback CORS allowlist on SSE endpoint preflight
      const optRes = await fetch(`${sidecar.url}/api/stream`, {
        method: 'OPTIONS',
        headers: { Origin: 'http://127.0.0.1:3299' },
      });
      assert.equal(optRes.status, 204);
      assert.equal(optRes.headers.get('access-control-allow-origin'), 'http://127.0.0.1:3299');

      // Stop capture
      const stopped = await tool.execute.stopCaptureAsync();
      assert.equal(stopped.success, true);
      assert.equal(stopped.capturing, false);
    });
  } finally {
    await sidecar.close();
  }
});
