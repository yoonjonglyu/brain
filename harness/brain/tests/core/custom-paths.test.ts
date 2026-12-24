import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

function runProbe(envOverrides: Record<string, string | undefined>, code: string): any {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_ENV;
  delete env.BRAIN_TEST_RUN;
  delete env.BRAIN_HOME;
  delete env.BRAIN_DATA_DIR;
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }

  const tsxBin = path.resolve('node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  const scriptPath = path.join(os.tmpdir(), `brain-path-probe-${Date.now()}-${Math.random().toString(16).slice(2)}.ts`);
  fs.writeFileSync(scriptPath, code, 'utf8');
  try {
    const res = spawnSync(tsxBin, [scriptPath], {
      cwd: process.cwd(),
      env,
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    assert.strictEqual(res.status, 0, `Probe failed (status=${res.status}):\nSTDOUT: ${res.stdout}\nSTDERR: ${res.stderr}`);
    const lastLine = String(res.stdout || '').trim().split(/\r?\n/).pop() || '';
    return JSON.parse(lastLine);
  } finally {
    try { fs.rmSync(scriptPath, { force: true }); } catch {}
  }
}

async function run(): Promise<void> {
  const rootTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-custom-paths-'));
  const customHome = path.join(rootTmp, 'home');
  const customData = path.join(rootTmp, 'data');

  try {
    const pathsModuleUrl = pathToFileURL(path.resolve('src/infra/paths.ts')).href;
    const bootstrapModuleUrl = pathToFileURL(path.resolve('src/infra/bootstrap.ts')).href;

    // 1. Production mode with separate BRAIN_HOME and BRAIN_DATA_DIR must NOT be treated as test mode
    const prodResult = runProbe(
      {
        NODE_ENV: 'production',
        BRAIN_HOME: customHome,
        BRAIN_DATA_DIR: customData,
      },
      `
      import PATHS, { isTestEnvironment, isBrainHomeOverridden, isDataDirOverridden } from '${pathsModuleUrl}';
      import { ensureBrainHomeInitialized } from '${bootstrapModuleUrl}';
      ensureBrainHomeInitialized();
      console.log(JSON.stringify({
        isTest: isTestEnvironment(),
        homeOverridden: isBrainHomeOverridden(),
        dataOverridden: isDataDirOverridden(),
        userHome: PATHS.userHome,
        brain: PATHS.brain,
        data: PATHS.data,
        env: PATHS.env,
        sessions: PATHS.sessions,
        gateway: PATHS.gateway,
      }));
      `
    );

    assert.strictEqual(prodResult.isTest, false, 'BRAIN_DATA_DIR alone must NOT trigger test mode');
    assert.strictEqual(prodResult.homeOverridden, true);
    assert.strictEqual(prodResult.dataOverridden, true);
    assert.strictEqual(prodResult.userHome, path.resolve(customHome));
    assert.strictEqual(prodResult.brain, path.resolve(customHome));
    assert.strictEqual(prodResult.data, path.resolve(customData));
    assert.strictEqual(prodResult.env, path.join(path.resolve(customHome), '.env'));
    assert.strictEqual(prodResult.sessions, path.join(path.resolve(customData), 'sessions'));
    assert.strictEqual(prodResult.gateway, path.join(path.resolve(customData), 'gateway'));

    // Bootstrap created home dirs under customHome and data dirs under customData (not customHome/data)
    assert.ok(fs.existsSync(path.join(customHome, '.env')), 'Expected .env under BRAIN_HOME');
    assert.ok(fs.existsSync(path.join(customHome, 'config', 'models.json')), 'Expected models.json under BRAIN_HOME/config');
    assert.ok(fs.existsSync(path.join(customHome, 'backups')), 'Expected backups under BRAIN_HOME');
    assert.ok(fs.existsSync(path.join(customData, 'sessions')), 'Expected sessions under BRAIN_DATA_DIR');
    assert.ok(fs.existsSync(path.join(customData, 'gateway')), 'Expected gateway under BRAIN_DATA_DIR');
    assert.ok(fs.existsSync(path.join(customData, 'dolls')), 'Expected dolls under BRAIN_DATA_DIR');
    assert.strictEqual(fs.existsSync(path.join(customHome, 'data')), false, 'Should not create BRAIN_HOME/data when BRAIN_DATA_DIR overrides it');

    // The real production bootstrap seeds current profile manifests in a fresh installation.
    const profilesDir = path.join(customHome, 'profiles');
    for (const id of ['developer', 'chat', 'character-seorin', 'character-iris', 'character-mira', 'character-taego-cheonga', 'character-taego-unhyeon', 'character-taego-namyeon', 'character-taego-hyewol']) {
      const seed = fs.readFileSync(path.resolve('config', 'profiles', id + '.json'), 'utf8');
      assert.strictEqual(fs.readFileSync(path.join(profilesDir, id + '.json'), 'utf8'), seed);
    }
    // Repeated first-run initialization must not overwrite custom edits or add a duplicate.
    const customized = JSON.parse(fs.readFileSync(path.join(profilesDir, 'chat.json'), 'utf8'));
    customized.isUserCustom = true;
    customized.instruction = 'My custom chat';
    const customText = JSON.stringify(customized);
    fs.writeFileSync(path.join(profilesDir, 'chat.json'), customText, 'utf8');
    const originalList = fs.readdirSync(profilesDir).sort();
    runProbe({ NODE_ENV: 'production', BRAIN_HOME: customHome, BRAIN_DATA_DIR: customData }, `
      import { ensureBrainHomeInitialized } from '${bootstrapModuleUrl}';
      ensureBrainHomeInitialized();
      console.log(JSON.stringify({ ok: true }));
    `);
    assert.strictEqual(fs.readFileSync(path.join(profilesDir, 'chat.json'), 'utf8'), customText);
    assert.deepStrictEqual(fs.readdirSync(profilesDir).sort(), originalList);
    // 2. Test mode still isolates PATHS.brain under BRAIN_DATA_DIR/brain
    const testData = path.join(rootTmp, 'test-data');
    const testResult = runProbe(
      {
        NODE_ENV: 'test',
        BRAIN_TEST_RUN: 'true',
        BRAIN_DATA_DIR: testData,
      },
      `
      import PATHS, { isTestEnvironment } from '${pathsModuleUrl}';
      console.log(JSON.stringify({
        isTest: isTestEnvironment(),
        brain: PATHS.brain,
        data: PATHS.data,
      }));
      `
    );

    assert.strictEqual(testResult.isTest, true);
    assert.strictEqual(testResult.data, path.resolve(testData));
    assert.strictEqual(testResult.brain, path.join(path.resolve(testData), 'brain'));

    console.log('✅ custom-paths.test.ts passed (production BRAIN_HOME/BRAIN_DATA_DIR decoupling + test isolation)');
  } finally {
    try { fs.rmSync(rootTmp, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
