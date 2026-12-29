// tests/core/self-config-control.test.ts
// Hermetic verification suite for Harness Self-Awareness, SelfConfigRegistry,
// dynamic riskTier/HITL enforcement, live docs reader, and self-knowledge parity.

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-self-cfg-test-'));
process.env.NODE_ENV = 'test';
process.env.BRAIN_TEST_RUN = 'true';
process.env.BRAIN_DATA_DIR = testDir;
process.env.GEMINI_API_KEY = 'AIzaSyTESTSECRETKEYVALUE1234567890';

async function run() {
  console.log('🧪 [Self-Awareness & Config Control Suite] Verifying live introspection, registry, parity & security...\n');

  const { default: PATHS } = await import('../../src/infra/paths.js');
  const { PACKAGE_VERSION, PROTOCOL_VERSION } = await import('../../src/infra/version.js');
  const { default: config } = await import('../../src/infra/config/index.js');
  const {
    VALID_INSPECT_SCOPES,
    inspectSelfAsync,
    describeCapabilitiesAsync,
    readHarnessDocAsync,
    getSettingAsync,
    applySettingAsync,
    revertSettingAsync,
  } = await import('../../src/agent-tools/self/index.js');
  const { bootstrapBrainComposition } = await import('../../src/composition/bootstrap.js');
  bootstrapBrainComposition();
  const { resolveSelfConfigRiskTier, checkBlockedSelfConfigKey } = await import('../../src/infra/config/self-registry.js');
  const { default: promptBook } = await import('../../src/prompts/index.js');
  const { configHandler } = await import('../../src/commands/system.js');

  // 1. skill.json enum <-> VALID_INSPECT_SCOPES exact 1:1 parity
  const skillJson = JSON.parse(fs.readFileSync(path.join(PATHS.packageRoot, 'src/agent-tools/self/skill.json'), 'utf8'));
  const inspectFn = skillJson.functions.find((f: any) => f.name === 'inspectSelfAsync');
  const enumScopes = [...inspectFn.parameters.properties.scope.enum].sort();
  const codeScopes = [...VALID_INSPECT_SCOPES].sort();
  assert.deepStrictEqual(enumScopes, codeScopes, 'inspectSelfAsync scope enum must match VALID_INSPECT_SCOPES 1:1');
  console.log(`  ✅ 1. self/skill.json scope enum matches VALID_INSPECT_SCOPES (${codeScopes.length} scopes)`);

  // 2. All operational profiles include `self` and `brain-self-guide`
  for (const prof of ['developer', 'architect', 'chat', 'reviewer', 'game-developer']) {
    const raw = JSON.parse(fs.readFileSync(path.join(PATHS.packageRoot, 'config/profiles', `${prof}.json`), 'utf8'));
    assert.ok(raw.tools.includes('self'), `${prof}.json missing 'self' in tools`);
    assert.ok(raw.skills.includes('self'), `${prof}.json missing 'self' in skills`);
    assert.ok(raw.standardSkills.includes('brain-self-guide'), `${prof}.json missing 'brain-self-guide' in standardSkills`);
  }
  console.log('  ✅ 2. All 5 operational profiles expose `self` tool and `brain-self-guide` skill');

  // 3. inspectSelfAsync('all') returns all live sections & NEVER leaks raw secrets
  const snap = await inspectSelfAsync('all', 24);
  for (const sec of ['cron', 'gateway', 'eval', 'incidents', 'boundary', 'architecture', 'models', 'config', 'security', 'capabilities', 'doll', 'storage', 'methodology']) {
    assert.ok(snap.sections[sec] !== undefined, `Missing inspectSelfAsync section '${sec}'`);
  }
  assert.ok(Array.isArray(snap.sections.architecture.coreSubmodules), 'architecture scope must include coreSubmodules');
  assert.ok(snap.sections.architecture.coreSubmodules.includes('methodology'), 'coreSubmodules must include methodology');
  assert.ok(snap.sections.methodology.dynamicSignals?.methodology_archetype?.totalEntries >= 10, 'methodology scope must expose dynamic KV archetype stats');
  const snapStr = JSON.stringify(snap);
  assert.ok(!snapStr.includes('AIzaSyTESTSECRETKEYVALUE1234567890'), 'Raw API key MUST NOT leak in inspectSelfAsync output!');
  console.log('  ✅ 3. inspectSelfAsync("all") returned all 13 live sections with zero secret leakage');

  // 4. describeCapabilitiesAsync returns live version/protocol/tools/skills/commands/docs
  const caps = await describeCapabilitiesAsync('all');
  assert.strictEqual(caps.version, PACKAGE_VERSION);
  assert.strictEqual(caps.protocolVersion, PROTOCOL_VERSION);
  assert.ok(Array.isArray(caps.commands) && caps.commands.length >= 15, 'Should list live slash commands');
  assert.ok(Array.isArray(caps.settings) && caps.settings.length >= 10, 'Should list controllable settings');
  assert.ok(Array.isArray(caps.docs) && caps.docs.length >= 5, 'Should list allowlisted harness docs');
  console.log(`  ✅ 4. describeCapabilitiesAsync() live parity verified (v${caps.version}, ${caps.commands.length} cmds, ${caps.settings.length} settings)`);

  // 5. readHarnessDocAsync safely reads bundled docs & blocks path traversal
  const docList = await readHarnessDocAsync('list');
  assert.strictEqual(docList.success, true);
  assert.ok((docList.availableDocs || []).includes('CHANGELOG.md'));
  const clDoc = await readHarnessDocAsync('changelog', 'Unreleased', 2000);
  assert.strictEqual(clDoc.success, true);
  assert.ok((clDoc.content || '').includes('Unreleased'));
  const trav1 = await readHarnessDocAsync('../.env');
  assert.strictEqual(trav1.success, false, 'Path traversal MUST be blocked');
  const trav2 = await readHarnessDocAsync(path.join(os.homedir(), '.env'));
  assert.strictEqual(trav2.success, false, 'Absolute path MUST be blocked');
  console.log('  ✅ 5. readHarnessDocAsync() reads bundled docs & blocks traversal/absolute paths');

  // 6. SelfConfigRegistry: Zod rejection, dryRun, persist + reload, and revertSettingAsync
  const bad = await applySettingAsync('system.locale', 'jp');
  assert.strictEqual(bad.success, false);
  assert.strictEqual(bad.code, 'ERR_SELF_CONFIG_INVALID_VALUE');

  const dry = await applySettingAsync('system.locale', 'ko', true, true, 'test dryRun');
  assert.strictEqual(dry.success, true);
  assert.strictEqual(dry.dryRun, true);
  assert.notStrictEqual(config.get('system.locale'), 'ko', 'dryRun must not mutate config');

  const applied = await applySettingAsync('system.locale', 'ko', false, true, 'test persist');
  assert.strictEqual(applied.success, true);
  assert.ok(applied.changeId, 'Should return rollback changeId');
  assert.ok(fs.existsSync(config.getSettingsFilePath()), 'settings.json overlay should exist');
  config.unsetRuntime('system.locale');
  config.reloadSettings();
  assert.strictEqual(config.get('system.locale'), 'ko', 'Persisted setting must survive reload');

  const fetched = await getSettingAsync('system.locale');
  assert.strictEqual(fetched.found, true);
  assert.strictEqual((fetched as any).setting.source, 'settings.json');

  const reverted = await revertSettingAsync(applied.changeId);
  assert.strictEqual(reverted.success, true);
  assert.strictEqual(config.get('system.locale'), dry.oldValue, 'Revert must restore original value');

  const methOff = await applySettingAsync('harness.methodology.enabled', false, false, true, 'test methodology toggle');
  assert.strictEqual(methOff.success, true);
  assert.strictEqual(config.get('harness.methodology.enabled'), false);
  const methRev = await revertSettingAsync(methOff.changeId);
  assert.strictEqual(methRev.success, true);
  assert.strictEqual(config.get('harness.methodology.enabled'), true);
  console.log('  ✅ 6. applySettingAsync (Zod/dryRun/persist/reload/methodology toggle) + revertSettingAsync passed');

  // 7. Blocked keys & dynamic riskTier enforcement
  for (const blockedKey of ['.env', 'GEMINI_API_KEY', 'keys.gemini', 'gateway.telegram.botToken', 'rsi.tier0', 'paths.data']) {
    const chk = checkBlockedSelfConfigKey(blockedKey);
    assert.strictEqual(chk.blocked, true, `Key '${blockedKey}' MUST be blocked`);
    const res = await applySettingAsync(blockedKey, 'x');
    assert.strictEqual(res.success, false);
    assert.strictEqual(res.code, 'ERR_SELF_CONFIG_FORBIDDEN');
  }
  assert.strictEqual(resolveSelfConfigRiskTier('system.locale', 'ko'), 2);
  assert.strictEqual(resolveSelfConfigRiskTier('budget.dailyUsd', 5), 3);
  assert.strictEqual(resolveSelfConfigRiskTier('approval.mode', 'manual'), 2);
  assert.strictEqual(resolveSelfConfigRiskTier('approval.mode', 'turbo'), 4);
  assert.strictEqual(resolveSelfConfigRiskTier('approval.mode', 'auto'), 4);
  console.log('  ✅ 7. Blocked keys rejected & dynamic riskTier escalation verified');

  // 8. /config command persistence vs --temp, schema, history, revert
  const schemaOut = await configHandler.execute(['schema', 'system'], {} as any);
  assert.ok(schemaOut?.output.includes('system.locale'));
  const setTemp = await configHandler.execute(['set', 'system.logLevel', 'debug', '--temp'], {} as any);
  assert.ok(setTemp?.output.includes('✅'));
  assert.strictEqual(config.get('system.logLevel'), 'debug');
  assert.strictEqual(config.getValueSource('system.logLevel'), 'runtime');
  const setPersist = await configHandler.execute(['set', 'system.logLevel', 'warn'], {} as any);
  assert.ok(setPersist?.output.includes('settings.json'));
  assert.strictEqual(config.get('system.logLevel'), 'warn');
  assert.strictEqual(config.getValueSource('system.logLevel'), 'settings.json');
  const histOut = await configHandler.execute(['history', '5'], {} as any);
  assert.ok(histOut?.output.includes('system.logLevel'));
  const revOut = await configHandler.execute(['revert'], {} as any);
  assert.ok(revOut?.output.includes('Reverted'));
  console.log('  ✅ 8. /config schema|set (--temp vs persistent)|history|revert passed');

  // 9. PromptBook <runtime_environment> exposes live self-awareness for operational profiles, NOT pure personas
  const opComposed = promptBook.compose('developer', 'code-edit', ['agent'], 'inspect project files and config', {
    session: { sessionId: 'cli-test', context: { model: 'gemma-4-26b' } },
    iteration: 0,
  });
  assert.ok(opComposed.user.includes(`version="${PACKAGE_VERSION}"`), 'Should expose PACKAGE_VERSION');
  assert.ok(opComposed.user.includes(`protocol="${PROTOCOL_VERSION}"`), 'Should expose PROTOCOL_VERSION');
  assert.ok(opComposed.user.includes('profile="developer"'), 'Should expose active profile');
  assert.ok(opComposed.user.includes('approval_mode='), 'Should expose active approval_mode');
  assert.ok(opComposed.user.includes('sandbox='), 'Should expose sandbox driver');
  assert.ok(opComposed.user.includes('doll='), 'Should expose doll mount state');

  const charComposed = promptBook.compose('character-bori', 'general-chat', ['agent'], 'hi', {
    session: { sessionId: 'char-test', context: {} },
    iteration: 0,
  });
  assert.ok(!charComposed.user.includes('<runtime_environment'), 'Pure persona must not receive runtime_environment');
  console.log('  ✅ 9. PromptBook <runtime_environment> live metadata & persona isolation verified');

  // 10. Self-knowledge skills freshness check
  for (const sk of ['brain-self-guide', 'system-diagnostics', 'xml-native-agent-loop']) {
    const md = fs.readFileSync(path.join(PATHS.packageRoot, 'skills', sk, 'SKILL.md'), 'utf8');
    assert.ok(md.includes(`version: ${PACKAGE_VERSION}`), `${sk}/SKILL.md should match current version ${PACKAGE_VERSION}`);
    assert.ok(md.includes('self.'), `${sk}/SKILL.md should reference live self.* introspection`);
  }
  console.log(`  ✅ 10. Self-knowledge skills aligned with v${PACKAGE_VERSION} & live introspection`);

  console.log('\n🎉 All Self-Awareness & Config Control checks PASSED!');
}

run()
  .catch((err) => {
    console.error('❌ Test failed:', err);
    process.exitCode = 1;
  })
  .finally(() => {
    try {
      fs.rmSync(testDir, { recursive: true, force: true });
    } catch {}
  });
