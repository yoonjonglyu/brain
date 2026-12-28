import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-voice-test-'));
process.env.BRAIN_HOME = home;
const { runLocalVoice, stopLocalVoice } = await import('../../src/infra/local-voice.js');

async function waitUntil(ok: () => boolean) {
  for (let n = 0; n < 100; n++) {
    if (ok()) return;
    await delay(50);
  }
  assert.fail('Timed out waiting for local voice fixture');
}

try {
  const result = await runLocalVoice(process.execPath, ['-e', 'process.stdout.write(process.argv[1]);process.stderr.write("notice")', 'a & b'], 10000);
  assert.deepEqual(result, { stdout: 'a & b', stderr: 'notice' });
  await assert.rejects(runLocalVoice(process.execPath, ['-e', 'process.exit(7)'], 10000), { code: 7 });
  await assert.rejects(runLocalVoice(process.execPath, ['-e', 'setInterval(()=>{}, 5000)'], 250), { name: 'TimeoutError' });
  const ctrl = new AbortController();
  const pidFile = path.join(home, 'pid');
  const job = runLocalVoice(process.execPath, ['-e', 'require("fs").writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},5000)', pidFile], 15000, ctrl.signal);
  await waitUntil(() => fs.existsSync(pidFile) && !!fs.statSync(pidFile).size);
  const pid = Number(fs.readFileSync(pidFile, 'utf8'));
  ctrl.abort();
  await assert.rejects(job, { name: 'AbortError' });
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  await assert.rejects(runLocalVoice(process.execPath, [], 1000, ctrl.signal), { name: 'AbortError' });

  if (process.platform === 'win32') {
    const dir = path.join(home, 'tools', 'stt');
    const bin = path.join(dir, '.venv', 'Scripts');
    fs.mkdirSync(bin, { recursive: true });
    // Node stands in for pythonw. No models, microphone or installed Python are involved.
    const gui = path.join(bin, 'pythonw.exe');
    try { fs.linkSync(process.execPath, gui); } catch { fs.copyFileSync(process.execPath, gui); }
    const command = path.join(bin, 'python.exe');
    const cli = path.join(dir, 'stt_cli.py');
    const launches = path.join(dir, 'launches');
    fs.writeFileSync(cli, 'process.stdout.write("transcript");process.stderr.write("fixture")');
    fs.writeFileSync(path.join(dir, 'stt_server.py'), [
      'require("fs").appendFileSync("launches",process.pid+"\\n");',
      'require("http").createServer((req,res)=>res.end(JSON.stringify({ok:true,engine:"sherpa-onnx-sense-voice-int8"}))).listen(Number(process.env.BRAIN_STT_PORT),"127.0.0.1");',
    ].join('\n'));
    const other = createServer((_, res) => res.end(JSON.stringify({ok:true,engine:'sherpa-onnx-sense-voice-int8'})));
    other.listen(0, '127.0.0.1');
    await once(other, 'listening');
    const address = other.address();
    assert.ok(address && typeof address !== 'string');
    process.env.BRAIN_STT_PORT = String(address.port);
    const transcribe = (signal?: AbortSignal) => runLocalVoice(command, [cli, '--file', 'fixture.wav'], 10000, signal);
    try {
      assert.equal((await transcribe()).stdout, 'transcript');
      stopLocalVoice();
      assert.ok(other.listening && !fs.existsSync(launches), 'Never take ownership of an existing server');
    } finally {
      other.close();
      await once(other, 'close');
    }
    const calls = await Promise.all([transcribe(), transcribe()]);
    assert.ok(calls.every(r => r.stdout === 'transcript' && r.stderr === 'fixture'));
    const pids = fs.readFileSync(launches, 'utf8').trim().split('\n');
    assert.equal(pids.length, 1);
    stopLocalVoice();
    await waitUntil(() => {
      try { process.kill(Number(pids[0]), 0); return false; } catch { return true; }
    });
  }
  console.log('Local voice process lifecycle passed on ' + process.platform);
} finally {
  stopLocalVoice();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
}
