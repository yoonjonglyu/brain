import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import plugin from './index.js';

test('env-doctor audits .env without leaking secrets and checks runtime health', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-env-doctor-'));
  try {
    fs.writeFileSync(path.join(tmp, '.env.example'), 'API_KEY=your_api_key\nPORT=3199\nDB_URL=\n');
    fs.writeFileSync(path.join(tmp, '.env'), 'API_KEY=super-secret-value-123\nPORT=CHANGE_ME\nEXTRA_FLAG=1\n');
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'demo', engines: { node: '>=22.0.0' } }));
    fs.writeFileSync(path.join(tmp, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');

    const exec = plugin.tools[0].execute;
    const audit = await exec.auditEnvFilesAsync({ rootDir: tmp });
    assert.deepEqual(audit.missingKeys, ['DB_URL']);
    assert.deepEqual(audit.placeholderKeys, ['PORT']);
    assert.deepEqual(audit.extraKeys, ['EXTRA_FLAG']);
    assert.equal(audit.healthy, false);
    assert.ok(!JSON.stringify(audit).includes('super-secret-value-123'), 'Raw secret values must never appear in output');

    const runtime = await exec.inspectProjectRuntimeAsync({ rootDir: tmp });
    assert.equal(runtime.packageName, 'demo');
    assert.equal(runtime.healthy, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
