// tests/harness/doctor-passport-check.test.ts
// Verifies Phase 4 Yongyeon Ed25519 passport key isolation check and --fix migration in /doctor.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-doctor-passport-'));
const prevDataDir = process.env.BRAIN_DATA_DIR;
process.env.BRAIN_DATA_DIR = tmpDir;
process.env.BRAIN_TEST_RUN = '1';

const DUMMY_PEM = '-----BEGIN PRIVATE KEY-----\nDUMMY_LEGACY_KEY_FOR_TEST\n-----END PRIVATE KEY-----\n';

try {
  const { doctorHandler } = await import('../../src/commands/doctor.js');
  const yyDir = path.join(tmpDir, 'yongyeon');
  fs.mkdirSync(yyDir, { recursive: true });
  const yyDbPath = path.join(yyDir, 'yongyeon.db');
  const keyPath = path.join(yyDir, 'passport.key');

  const db = new Database(yyDbPath);
  db.exec('CREATE TABLE world_meta (key TEXT PRIMARY KEY, value TEXT)');
  db.prepare('INSERT INTO world_meta (key, value) VALUES (?, ?)').run('passport_privkey_pem', DUMMY_PEM);
  db.close();

  const mockCtx = { rawInput: '/doctor', flags: {} } as any;

  // 1. Default diagnostic warns on plaintext key
  const warnRes = await doctorHandler.execute([], mockCtx);
  assert.ok(warnRes);
  assert.ok(
    warnRes.output.includes('passport_privkey_pem'),
    `Expected doctor output to warn about plaintext passport_privkey_pem, got:\n${warnRes.output}`
  );
  assert.equal(fs.existsSync(keyPath), false);

  // 2. --fix migrates key into passport.key and deletes plaintext row
  const fixRes = await doctorHandler.execute(['--fix'], { rawInput: '/doctor --fix', flags: { fix: true } } as any);
  assert.ok(fixRes);
  assert.equal(fs.existsSync(keyPath), true, 'Expected passport.key sidecar to be created by --fix');
  assert.equal(fs.readFileSync(keyPath, 'utf8'), DUMMY_PEM);
  assert.ok(fixRes.output.includes('passport.key'));

  const dbCheck = new Database(yyDbPath, { readonly: true });
  const remaining = dbCheck.prepare("SELECT value FROM world_meta WHERE key = 'passport_privkey_pem'").get();
  dbCheck.close();
  assert.equal(remaining, undefined, 'Expected plaintext passport_privkey_pem to be scrubbed from yongyeon.db');

  // 3. Subsequent diagnostic reports isolated sidecar OK
  const cleanRes = await doctorHandler.execute([], mockCtx);
  assert.ok(cleanRes);
  assert.ok(cleanRes.output.includes('passport.key'));
  assert.ok(!cleanRes.output.includes('⚠️') || !cleanRes.output.includes('passport_privkey_pem'));

  console.log('✅ doctor-passport-check.test.ts passed!');
} finally {
  if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
  else process.env.BRAIN_DATA_DIR = prevDataDir;
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
}
