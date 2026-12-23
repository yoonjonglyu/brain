// tests/core/backup-and-uninstall.test.ts
// Hermetic tests for single .tar.gz Backup, SHA-256/SQLite Verify, Migration Restore, Reset & Uninstall

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import {
  createBackupArchive,
  listArchiveEntries,
  listBackupArchives,
  resetBrainScope,
  restoreBackupArchive,
  uninstallBrain,
  verifyBackupArchive,
} from '../../src/infra/backup/index.js';
import { backupHandler } from '../../src/commands/backup.js';

process.env.BRAIN_TEST_RUN = '1';

async function runTests() {
  console.log('🧪 [Backup, Migration & Uninstall Suite] Verifying single .tar.gz lifecycle...\n');
  const rootTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-backup-test-'));
  const srcHome = path.join(rootTmp, 'src-home');
  const srcData = path.join(srcHome, 'data');
  const dstHome = path.join(rootTmp, 'dst-home');
  const dstData = path.join(dstHome, 'data');

  try {
    // Seed realistic isolated Brain home (config, secrets that MUST be excluded, WAL SQLite DB, Doll notes)
    fs.mkdirSync(path.join(srcHome, 'config'), { recursive: true });
    fs.mkdirSync(path.join(srcHome, 'skills', 'custom-skill'), { recursive: true });
    fs.mkdirSync(path.join(srcHome, 'dolls', 'aria', 'workspace'), { recursive: true });
    fs.mkdirSync(path.join(srcData, 'dolls'), { recursive: true });
    fs.mkdirSync(path.join(srcData, 'sessions'), { recursive: true });
    fs.mkdirSync(path.join(srcData, 'logs', '2026-12-21'), { recursive: true });

    fs.writeFileSync(path.join(srcHome, '.env'), 'GEMINI_API_KEY=SHOULD_NEVER_BE_BACKED_UP\n', 'utf8');
    fs.writeFileSync(path.join(srcHome, 'server.token'), 'secret-token\n', 'utf8');
    fs.writeFileSync(
      path.join(srcHome, 'config', 'models.json'),
      JSON.stringify({ default: 'gemini-flash-lite', refHome: srcHome }, null, 2),
      'utf8'
    );
    fs.writeFileSync(path.join(srcHome, 'skills', 'custom-skill', 'SKILL.md'), '# Custom\n', 'utf8');
    fs.writeFileSync(path.join(srcHome, 'dolls', 'aria', 'workspace', 'note.md'), 'Aria note\n', 'utf8');
    fs.writeFileSync(path.join(srcData, 'logs', '2026-12-21', 'app_01.ndjson'), '{"msg":"ephemeral"}\n', 'utf8');

    // Create a live WAL SQLite DB
    const dollsDbPath = path.join(srcData, 'dolls', 'dolls.db');
    const dollsDb = new Database(dollsDbPath);
    dollsDb.pragma('journal_mode = WAL');
    dollsDb.exec('CREATE TABLE test_kv (k TEXT PRIMARY KEY, v TEXT);');
    dollsDb.prepare('INSERT INTO test_kv (k, v) VALUES (?, ?)').run('aria', 'azure-dragon');
    // Keep handle open while snapshotting to prove online WAL safety!

    // 1. Create single .tar.gz archive (must exclude .env, server.token, logs, -wal/-shm)
    const created = await createBackupArchive({
      brainHome: srcHome,
      dataDir: srcData,
      label: 'unit-test',
    });
    dollsDb.close();

    assert.strictEqual(created.success, true);
    assert.ok(created.archivePath.endsWith('.tar.gz'), 'Archive must be a single .tar.gz file');
    assert.strictEqual(created.manifest.includesSecrets, false);
    const entries = listArchiveEntries(created.archivePath);
    assert.ok(!entries.some((e) => /(?:^|\/)\.env(?:\.|$)/i.test(e)), '.env MUST NEVER be included in archive');
    assert.ok(!entries.some((e) => e.includes('server.token')), 'server.token MUST NOT be included');
    assert.ok(!entries.some((e) => e.includes('app_01.ndjson')), 'Ephemeral logs MUST NOT be included');
    assert.ok(!entries.some((e) => /-wal$|-shm$/i.test(e)), 'SQLite WAL/SHM companions MUST NOT be included');
    console.log('  ✅ 1. Single .tar.gz backup created safely (WAL online snapshot, .env/tokens/logs excluded)');

    // 2. List & Verify archive integrity (SHA-256 + SQLite PRAGMA integrity_check)
    const listed = listBackupArchives(srcHome);
    assert.strictEqual(listed.length, 1);
    const verified = verifyBackupArchive(created.archivePath);
    assert.strictEqual(verified.valid, true, `Expected valid archive, got errors: ${verified.errors.join(', ')}`);
    assert.ok(verified.checkedFiles >= 3);
    console.log('  ✅ 2. Archive listing, SHA-256 checksum & SQLite integrity verification passed');

    // 3. Migration restore into fresh empty dstHome with path remapping
    const dryRes = await restoreBackupArchive({
      archivePath: created.archivePath,
      brainHome: dstHome,
      dataDir: dstData,
      dryRun: true,
    });
    assert.strictEqual(dryRes.success, true);
    assert.strictEqual(fs.existsSync(path.join(dstHome, 'config', 'models.json')), false, 'dryRun must not write files');

    const restored = await restoreBackupArchive({
      archivePath: created.archivePath,
      brainHome: dstHome,
      dataDir: dstData,
      remapPaths: true,
    });
    assert.strictEqual(restored.success, true, `Restore failed: ${restored.errors.join(', ')}`);
    assert.strictEqual(fs.existsSync(path.join(dstHome, '.env')), false, 'Restore must never recreate .env');
    assert.strictEqual(
      fs.readFileSync(path.join(dstHome, 'dolls', 'aria', 'workspace', 'note.md'), 'utf8'),
      'Aria note\n'
    );
    const remappedCfg = JSON.parse(fs.readFileSync(path.join(dstHome, 'config', 'models.json'), 'utf8'));
    assert.strictEqual(remappedCfg.refHome, dstHome, 'remapPaths should rewrite sourceBrainHome to dstHome');

    const restoredDb = new Database(path.join(dstData, 'dolls', 'dolls.db'), { readonly: true });
    const kvRow = restoredDb.prepare('SELECT v FROM test_kv WHERE k = ?').get('aria') as any;
    restoredDb.close();
    assert.strictEqual(kvRow?.v, 'azure-dragon', 'Restored SQLite DB data must match snapshot');
    console.log('  ✅ 3. Cross-PC migration restore, dryRun isolation, SQLite data & path remapping verified');

    // 4. Pre-restore safety backup when overwriting existing data
    const overwriteRes = await restoreBackupArchive({
      archivePath: created.archivePath,
      brainHome: dstHome,
      dataDir: dstData,
      preBackup: true,
    });
    assert.strictEqual(overwriteRes.success, true);
    assert.ok(overwriteRes.preBackupPath && fs.existsSync(overwriteRes.preBackupPath), 'pre-restore safety backup must be created');
    console.log('  ✅ 4. Automatic pre-restore safety backup verified');

    // 5. Reset scope dry-run & backup-before-reset
    const resetDry = await resetBrainScope({
      scope: 'dolls',
      brainHome: dstHome,
      dataDir: dstData,
      dryRun: true,
    });
    assert.strictEqual(resetDry.success, true);
    assert.ok(fs.existsSync(path.join(dstData, 'dolls', 'dolls.db')), 'reset dryRun must not delete DB');

    const resetDone = await resetBrainScope({
      scope: 'dolls',
      brainHome: dstHome,
      dataDir: dstData,
      backup: true,
    });
    assert.strictEqual(resetDone.success, true);
    assert.ok(resetDone.backupPath && fs.existsSync(resetDone.backupPath));
    assert.strictEqual(fs.existsSync(path.join(dstData, 'dolls', 'dolls.db')), false, 'reset must delete targeted scope');
    assert.ok(fs.existsSync(path.join(dstHome, 'config', 'models.json')), 'reset must not touch unrelated scopes');
    console.log('  ✅ 5. Scoped reset (dryRun, backup-before-reset, isolation) verified');

    // 6. Uninstall preserves data by default, deletes only with --purge-data
    const sourceRoot = path.resolve(import.meta.dirname, '..', '..');
    const guardedPurge = await uninstallBrain({ brainHome: sourceRoot, purgeData: true, stopGateway: false, dryRun: true });
    assert.strictEqual(guardedPurge.success, false, 'Uninstall must not purge the source checkout');
    assert.ok(fs.existsSync(path.join(sourceRoot, 'package.json')));
    const dryLifecycle = await uninstallBrain({ dryRun: true });
    assert.ok(dryLifecycle.steps.some(s => s.step === 'unregister-startup' && s.status === 'skipped' && s.detail.includes('systemd')));
    assert.strictEqual(dryLifecycle.purgedData, false);
    const uninstKeep = await uninstallBrain({
      brainHome: dstHome,
      purgeData: false,
      stopGateway: false,
    });
    assert.strictEqual(uninstKeep.success, true);
    assert.strictEqual(uninstKeep.purgedData, false);
    assert.ok(fs.existsSync(dstHome), 'Default uninstall must preserve user data');

    const uninstPurge = await uninstallBrain({
      brainHome: dstHome,
      purgeData: true,
      stopGateway: false,
    });
    assert.strictEqual(uninstPurge.success, true);
    assert.strictEqual(uninstPurge.purgedData, true);
    assert.strictEqual(fs.existsSync(dstHome), false, 'purgeData uninstall must delete brainHome');
    console.log('  ✅ 6. Uninstall (preserve by default vs --purge-data) verified');

    // 7. Slash command blocks destructive restore/reset/uninstall
    for (const blocked of ['restore', 'reset', 'uninstall']) {
      const res = await backupHandler.execute([blocked], {} as any);
      assert.ok(res && res.output.includes('local CLI'), `/${blocked} via slash command must defer to local CLI`);
    }
    console.log('  ✅ 7. Slash command /backup CLI-only guard verified');

    console.log('\n🎉 All Backup, Migration & Uninstall checks PASSED!\n');
  } finally {
    try {
      fs.rmSync(rootTmp, { recursive: true, force: true });
    } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ [Backup Suite] Failed:', err);
  process.exit(1);
});
