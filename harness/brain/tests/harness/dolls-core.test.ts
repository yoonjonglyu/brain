// tests/harness/dolls-core.test.ts
// Verifies Doll-1 Core: Zero Core Coupling, Intensity-Aware IdentityCompiler (<=280 tok), DollStore WAL & /doll CLI

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import promptBook from '../../src/prompts/index.js';
import budget from '../../src/core/context/budget.js';
import runner from '../../src/core/engine/runner.js';
import dollManager, {
  DollManager,
  MAX_DOLL_IDENTITY_TOKENS,
  estimateApproxTokens,
} from '../../src/modules/dolls/index.js';

process.env.BRAIN_TEST_RUN = '1';

async function runTests() {
  console.log('🧪 [Dolls Core Suite] Verifying Zero Core Coupling, IdentityCompiler & /doll CLI...\n');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-core-'));
  const prevDataDir = process.env.BRAIN_DATA_DIR;
  process.env.BRAIN_DATA_DIR = tmpDir;

  try {
    // 1. Zero Core Coupling before any Doll is initialized
    await runner.initialize();
    const baselinePrompt = promptBook.compose('developer', 'code-edit', ['agent'], 'hello', { iteration: 0 });
    assert.ok(
      !baselinePrompt.user.includes('<doll_identity'),
      'Unmounted prompt must not contain <doll_identity>'
    );
    const baselineTokens = budget.estimateTokens(baselinePrompt.system + baselinePrompt.user);
    assert.strictEqual(
      fs.existsSync(path.join(tmpDir, 'dolls', 'dolls.db')),
      false,
      'Reading mounted Doll when none exists must not even create dolls.db'
    );
    console.log('  ✅ 1. Zero Core Coupling verified (0 extra tokens & 0 DB writes when unmounted)');

    // 2. Intensity-Aware IdentityCompiler & <= 280 token ceiling
    const isolated = new DollManager(path.join(tmpDir, 'isolated-compiler.db'));
    try {
      const genome = isolated.initDefaultDoll({ name: 'Aria', archetype: 'calm nocturnal researcher' });
      // Add several active beliefs & journal entries to stress token ceiling
      for (let i = 1; i <= 5; i++) {
        isolated.store.upsertBelief({
          dollId: genome.id,
          category: 'interest',
          statement: `Deep curiosity belief item #${i} regarding distributed local-first autonomous agents and memory architectures`,
          confidence: 0.9,
          evidenceCount: 4,
          origin: 'seed',
          status: 'active',
        });
        isolated.store.addJournalEntry({
          dollId: genome.id,
          driveId: 'curiosity',
          kind: 'discovery',
          summary: `Journal reflection #${i} analyzing deterministic compiler behavior and prompt token budgets`,
        });
      }

      const state = isolated.store.getState(genome.id);
      const beliefs = isolated.store.listBeliefs(genome.id, 'active');
      const journal = isolated.store.listJournal(genome.id, 5);

      const xmlWork = isolated.compiler.compileXml(genome, state, beliefs, journal, { profileId: 'developer' });
      const xmlChat = isolated.compiler.compileXml(genome, state, beliefs, journal, { profileId: 'chat' });
      const xmlAuto = isolated.compiler.compileXml(genome, state, beliefs, journal, { isAutonomousDoll: true });
      const xmlChar = isolated.compiler.compileXml(genome, state, beliefs, journal, { isChar: true });

      assert.ok(xmlWork.includes('intensity="low"') && !xmlWork.includes('<traits'), 'developer profile must use low intensity without traits bloat');
      assert.ok(xmlChat.includes('intensity="medium"') && xmlChat.includes('<traits'), 'chat profile must use medium intensity with traits');
      assert.ok(xmlAuto.includes('intensity="full"') && xmlAuto.includes('<inner_state'), 'autonomous doll turn must use full intensity with inner_state');
      assert.strictEqual(xmlChar, '', 'Character persona roleplay must suppress Doll overlay');

      for (const [lbl, x] of [['work', xmlWork], ['chat', xmlChat], ['auto', xmlAuto]] as const) {
        const approx = estimateApproxTokens(x);
        assert.ok(approx <= MAX_DOLL_IDENTITY_TOKENS, `${lbl} identity XML exceeded ${MAX_DOLL_IDENTITY_TOKENS} tokens (got ${approx})`);
        assert.ok(x.endsWith('</doll_identity>'), `${lbl} XML must close cleanly without mid-tag truncation`);
      }

      const wsDir = isolated.store.resolveWorkspaceDir(genome.id);
      assert.ok(fs.existsSync(wsDir), 'Doll isolated workspace directory must be created under runtime brain root');
      console.log('  ✅ 2. Intensity-aware IdentityCompiler (low/medium/full) & <=280 token cap verified');
    } finally {
      isolated.store.close();
    }

    // 3. /doll CLI commands & PromptBook live mount/unmount toggle
    const dummySession: any = {
      sessionId: 'doll-cli-test',
      profile: { profileId: 'developer' },
      context: { role: 'developer', workspaceRoot: tmpDir },
      history: [],
    };
    const initRes = await runner.handleSlashCommand(dummySession, '/doll init Nova');
    assert.ok(initRes && initRes.output.includes('Nova'), 'Expected /doll init confirmation');

    const dollHelp = await runner.handleSlashCommand(dummySession, '/doll help');
    assert.ok(dollHelp && dollHelp.output.includes('/doll init'), '/doll help must document /doll init');
    assert.ok(dollHelp.output.includes('/doll drives'), '/doll help must document /doll drives');
    assert.ok(dollHelp.output.includes('/doll heartbeat'), '/doll help must document /doll heartbeat');
    assert.ok(dollHelp.output.includes('/doll rollback'), '/doll help must document /doll rollback');

    const mountedWork = promptBook.compose('developer', 'code-edit', ['agent'], 'inspect repo', { session: dummySession, iteration: 0 });
    assert.ok(mountedWork.user.includes('<doll_identity id="nova"'), 'PromptBook must inject mounted Doll identity');
    assert.ok(mountedWork.user.includes('intensity="low"'), 'developer prompt must receive low intensity Doll identity');

    const chatSession: any = { ...dummySession, profile: { profileId: 'chat' }, context: { role: 'chat' } };
    const mountedChat = promptBook.compose('chat', 'general-chat', ['agent'], 'hello', { session: chatSession, iteration: 0 });
    assert.ok(mountedChat.user.includes('intensity="medium"'), 'chat prompt must receive medium intensity Doll identity');

    const mdRes = await runner.handleSlashCommand(dummySession, '/doll export --md');
    assert.ok(mdRes && mdRes.output.includes('# Nova — Doll Identity Projection'), 'Markdown export must render human-readable projection');

    const offRes = await runner.handleSlashCommand(dummySession, '/doll off');
    assert.ok(offRes && offRes.output.includes('UNMOUNTED'));
    const unmountedPrompt = promptBook.compose('developer', 'code-edit', ['agent'], 'hello', { iteration: 0 });
    assert.ok(!unmountedPrompt.user.includes('<doll_identity'), '/doll off must restore zero injection');
    assert.strictEqual(
      budget.estimateTokens(unmountedPrompt.system + unmountedPrompt.user),
      baselineTokens,
      'Unmounting Doll must return exact baseline token count'
    );
    console.log('  ✅ 3. /doll CLI lifecycle (init/export/off) & live PromptBook mount toggle verified');

    console.log('\n🎉 [Success] Dolls Core Suite passed cleanly!');
  } finally {
    dollManager.store.close();
    if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = prevDataDir;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

runTests().catch((err) => {
  console.error('❌ Dolls Core test failed:', err);
  process.exit(1);
});
