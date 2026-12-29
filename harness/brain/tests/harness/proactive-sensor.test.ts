// tests/test_data_and_proactive_sensor.ts
// Data & Log Management, Safe Proactive Sensor & CLI Integration Test

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import path from 'path';
import fs from 'fs';
import { DataManager, formatBytes } from '../../src/infra/data-manager.js';
import { ProactiveSensorHub } from '../../src/modules/tasks/proactive-sensor.js';
import runner from '../../src/core/engine/runner.js';
import systemSkill from '../../src/agent-tools/system/index.js';
import stateManager from '../../src/infra/state/index.js';

async function runTests() {
  console.log('🧪 [Test Suite] Starting Data & Log Management & Proactive Sensor Verification...\n');

  const tempDir = path.join(import.meta.dirname, '../..', '.brain', 'scratch', 'test_data_sensor');
  if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
  fs.mkdirSync(tempDir, { recursive: true });

  const logsDir = path.join(tempDir, 'logs');
  const sessionsDir = path.join(tempDir, 'sessions');
  const tasksDir = path.join(tempDir, 'tasks');
  fs.mkdirSync(logsDir, { recursive: true });
  fs.mkdirSync(sessionsDir, { recursive: true });
  fs.mkdirSync(tasksDir, { recursive: true });

  const dataMgr = new DataManager(tempDir);

  // ── 1. Testing DataManager Storage Stats & Byte Formatting ────────────────
  console.log('▶ 1. Testing Storage Stats & Byte Formatting...');
  assert.strictEqual(formatBytes(0), '0 B');
  assert.strictEqual(formatBytes(1024), '1 KB');
  assert.strictEqual(formatBytes(1024 * 1024), '1 MB');

  // Create mock log and session files (based on today's dynamic date)
  const todayStr = new Date().toISOString().split('T')[0];
  const todayDir = path.join(logsDir, todayStr);
  fs.mkdirSync(todayDir, { recursive: true });
  const sampleLogPath = path.join(todayDir, 'app_12.ndjson');
  fs.writeFileSync(
    sampleLogPath,
    JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'error',
      traceId: 'tr-1',
      spanId: 'sp-1',
      category: 'TEST',
      message: 'Simulated database deadlock error',
    }) + '\n'
  );

  const stats = dataMgr.getStorageStats();
  assert.strictEqual(stats.root, tempDir);
  assert(stats.totalBytes > 0);
  assert(stats.categories.logs.fileCount >= 1);
  console.log(`  ✅ Storage stats computed: Total=${stats.totalFormatted}, Logs=${stats.categories.logs.formatted}`);

  // ── 2. Testing Log Querying & Recent Error Rate ───────────────────────────
  console.log('\n▶ 2. Testing Log Querying & Error Rate Analyzer...');
  const logs = dataMgr.queryLogs({ level: 'error', limit: 10 });
  assert.strictEqual(logs.length, 1);
  assert.strictEqual(logs[0].level, 'error');
  assert.strictEqual(logs[0].message, 'Simulated database deadlock error');

  const errorRate = dataMgr.getRecentErrorRate(60);
  assert.strictEqual(errorRate.errorCount, 1);
  assert.strictEqual(errorRate.errors[0].category, 'TEST');
  console.log('  ✅ Log query and error rate analysis verified.');

  // ── 3. Testing Log Rotation & Session Purging ────────────────────────────
  console.log('\n▶ 3. Testing Log Rotation & Session Cleanup...');
  // Create old log directory from 15 days ago (dynamic baseline)
  const oldDateStr = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const oldDateDir = path.join(logsDir, oldDateStr);
  fs.mkdirSync(oldDateDir, { recursive: true });
  fs.writeFileSync(path.join(oldDateDir, 'app_00.ndjson'), 'old log content\n');

  // Create old session file from 20 days ago
  const oldSessionFile = path.join(sessionsDir, 'session-old.json');
  fs.writeFileSync(oldSessionFile, JSON.stringify({ id: 'old-session' }));
  const oldTime = new Date(Date.now() - 25 * 24 * 60 * 60 * 1000);
  fs.utimesSync(oldSessionFile, oldTime, oldTime);

  const cleanResult = dataMgr.cleanOldLogs(7);
  assert.strictEqual(cleanResult.deletedFiles, 1);
  assert(!fs.existsSync(oldDateDir), 'Old date dir should have been removed');
  assert(fs.existsSync(todayDir), 'Today date dir must be preserved');

  const sessCleanResult = dataMgr.cleanOldSessions(14);
  assert.strictEqual(sessCleanResult.deletedFiles, 1);
  assert(!fs.existsSync(oldSessionFile), 'Old session should be purged');
  console.log('  ✅ Log rotation and session retention purging verified.');

  // ── 4. Testing Safe Proactive Sensor (Lock-free & Cooldown) ───────────────
  console.log('\n▶ 4. Testing Proactive Situation Awareness Sensor...');
  const sensor = new ProactiveSensorHub();
  sensor.cooldownFile = path.join(tempDir, 'cooldown.json');

  // Cooldown test
  const testHash = 'test_hash_alert_1';
  assert.strictEqual(sensor.isCoolingDown(testHash), false);
  sensor.markCooldown(testHash, 10000); // 10-second cooldown
  assert.strictEqual(sensor.isCoolingDown(testHash), true);

  // Lock-free test
  assert.strictEqual(typeof sensor.isGitLocked(), 'boolean');

  // Anomaly probe (error spike detection)
  const anomalies = await sensor.probeAnomalies({
    errorThreshold: 1, // Set threshold to 1 for testing
  });
  assert(Array.isArray(anomalies));
  console.log(`  ✅ Proactive Sensor probed ${anomalies.length} anomaly reports with cooldown protection.`);

  // ── 5. Testing Runner CLI /logs Commands ─────────────────────────────────
  console.log('\n▶ 5. Testing Runner CLI /logs Slash Commands...');
  const session = stateManager.loadSession('test-logs-runner');

  // /logs stats
  const statsRes = await runner.handleSlashCommand(session, '/logs stats');
  assert(statsRes !== null);
  assert(statsRes.output.includes('Brain Data Directory'));

  // /logs tail
  const tailRes = await runner.handleSlashCommand(session, '/logs tail 5');
  assert(tailRes !== null);

  // /logs errors
  const errRes = await runner.handleSlashCommand(session, '/logs errors 60');
  assert(errRes !== null);

  // /logs sensor
  const sensorRes = await runner.handleSlashCommand(session, '/logs sensor');
  assert(sensorRes !== null);
  assert(sensorRes.output.includes('Proactive Sensor'));

  // ── 6. Testing Agent Tool: system (Storage & Log Management) ─────────────
  console.log('\n▶ 6. Testing Agent Tool "system" storage & log methods...');
  const toolStorageRes = await systemSkill.getStorageUsageAsync();
  assert.strictEqual(toolStorageRes.success, true);
  assert(toolStorageRes.totalFormatted);

  const toolQueryRes = await systemSkill.queryLogsAsync('error', 5, 120);
  assert.strictEqual(toolQueryRes.success, true);
  assert(Array.isArray(toolQueryRes.logs));

  // Clean temp
  fs.rmSync(tempDir, { recursive: true, force: true });

  console.log('\n🎉 [Success] All Data Management, Log Rotation & Proactive Sensor tests passed 100% cleanly!');
}

runTests().catch((err) => {
  console.error('❌ Test failed with error:', err);
  process.exit(1);
});

