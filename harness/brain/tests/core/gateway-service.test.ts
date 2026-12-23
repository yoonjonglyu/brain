import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { buildServicePlan, isCurrentServiceCommand } from '../../scripts/gateway-service-config.js';
import HarnessGateway from '../../src/gateway/index.js';

async function run() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-service-plan-'));
  const pkg = path.resolve(import.meta.dirname, '..', '..');
  const socket = process.platform === 'win32' ? '\\\\.\\pipe\\brain-service-test-' + process.pid + '-' + Date.now() : path.join(temp, 'gateway.sock');
  let gateway: HarnessGateway | undefined;
  let duplicate: HarnessGateway | undefined;
  try {
    const win = buildServicePlan({
      platform: 'win32', mode: 'nssm', packageRoot: 'C:\\Source Space\\harness\\brain', sourceRoot: 'C:\\Source Space',
      nodePath: 'C:\\Program Files\\nodejs\\node.exe', home: 'D:\\Brain Home', dataDir: 'E:\\Data Store', workspace: 'D:\\Brain Work',
      user: 'test', logFile: 'E:\\Data Store\\gateway\\gateway.log', errorLogFile: 'E:\\Data Store\\gateway\\gateway-error.log',
    });
    assert.deepEqual(win.args, ['C:\\Source Space\\scripts\\run_gateway.js', 'foreground']);
    assert.equal(win.appParameters, '"C:\\Source Space\\scripts\\run_gateway.js" foreground');
    assert.ok(win.environmentEntries?.includes('BRAIN_DATA_DIR=E:\\Data Store'));
    assert.ok(isCurrentServiceCommand(win.appParameters, win.args[0], '', 'win32'));
    assert.equal(isCurrentServiceCommand('"C:\\Source Space\\dist\\src\\gateway.js"', win.args[0], '', 'win32'), false);

    const linux = buildServicePlan({
      platform: 'linux', mode: 'systemd', packageRoot: '/opt/Brain Source/harness/brain', sourceRoot: '/opt/Brain Source',
      nodePath: '/usr/bin/node', home: '/home/brain/.brain', dataDir: '/srv/Brain Data', workspace: '/srv/Work % $',
      user: 'brain', logFile: '/srv/Brain Data/gateway/gateway.log', errorLogFile: '/srv/Brain Data/gateway/gateway-error.log',
    });
    assert.ok(linux.unit?.includes('ExecStart="/usr/bin/node" "/opt/Brain Source/scripts/run_gateway.js" "foreground" "--log-file"'));
    assert.ok(linux.unit?.includes('Environment="BRAIN_DATA_DIR=/srv/Brain Data"'));
    assert.ok(linux.unit?.includes('WorkingDirectory="/srv/Work %% $"'));
    assert.throws(() => buildServicePlan({
      platform: 'linux', mode: 'systemd', packageRoot: '/opt/brain', sourceRoot: '/opt/brain', nodePath: '/usr/bin/node',
      home: '/tmp/brain\nUser=root', dataDir: '', workspace: '/tmp/work', user: 'brain', logFile: '/tmp/log', errorLogFile: '/tmp/err',
    }));
    const standalone = buildServicePlan({
      platform: 'linux', mode: 'systemd', packageRoot: '/usr/local/lib/node_modules/ryuis-brain', sourceRoot: '/usr/local/lib/node_modules/ryuis-brain',
      nodePath: '/usr/bin/node', home: '/home/brain/.brain', dataDir: '', workspace: '/home/brain/.brain/workspace', user: 'brain',
      logFile: '/tmp/log', errorLogFile: '/tmp/err',
    });
    assert.equal(standalone.args[0], '/usr/local/lib/node_modules/ryuis-brain/scripts/run_gateway.js');

    const home = path.join(temp, 'no-runtime-writes');
    const env = { ...process.env, BRAIN_HOME: home, BRAIN_DATA_DIR: path.join(home, 'data'), BRAIN_WORKSPACE: path.join(home, 'workspace') };
    const res = spawnSync(process.execPath, [path.join(pkg, 'bin/brain.js'), 'gateway', 'plan', '--service'], { env, encoding: 'utf8', timeout: 15000 });
    assert.equal(res.status, 0, res.stderr);
    const plan = JSON.parse(res.stdout);
    assert.equal(plan.environment.BRAIN_HOME, home);
    assert.equal(plan.args[1], 'foreground');
    assert.equal(fs.existsSync(home), false, 'Gateway plan must not initialize a home or register services.');

    gateway = new HarnessGateway({ dataDir: path.join(temp, 'gw-one'), ipcSocket: socket });
    await gateway.startIpcServer();
    const ping = await gateway.sendIpcCommand('ping');
    assert.equal(ping.pid, process.pid);
    assert.equal(ping.ipcAddress, socket);
    duplicate = new HarnessGateway({ dataDir: path.join(temp, 'gw-two'), ipcSocket: socket });
    await assert.rejects(duplicate.startIpcServer());
    assert.equal((await gateway.sendIpcCommand('ping')).pid, process.pid, 'Duplicate cannot steal or unlink the live socket');
    console.log('Gateway registration plans, read-only CLI plan, IPC readiness and duplicate protection passed.');
  } finally {
    await duplicate?.close();
    await gateway?.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
