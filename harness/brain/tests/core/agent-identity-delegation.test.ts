// tests/core/agent-identity-delegation.test.ts
// RedMonk 2027 Stage 4 Verification: Short-lived, Scoped, Individually Revocable Agent Identity

import '../../src/composition/bootstrap.js';
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Database from 'better-sqlite3';
import runner from '../../src/core/engine/runner.js';
import responseDispatcher from '../../src/core/engine/response-dispatcher.js';
import agentIdentityStore, { AgentIdentityStore } from '../../src/infra/agent-identity.js';
import toolExecutionJournal from '../../src/infra/tool-execution-journal.js';

async function runTests() {
  console.log('🧪 [Stage 4 Agent Identity Delegation Suite] Starting verification...\n');

  // 1. Standalone store: hashed tokens, scopes, TTL expiry, revocation isolation
  {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-agent-id-'));
    const dbPath = path.join(tmpDir, 'agent_identities.db');
    const store = new AgentIdentityStore(dbPath);
    try {
      const allowedRoot = path.join(tmpDir, 'repo');
      const a = store.issueIdentity({
        label: 'worker-a',
        ttlMinutes: 30,
        maxRiskTier: 2,
        allowedSkills: ['file', 'web.fetchUrlContentAsync'],
        allowedPaths: [allowedRoot],
        allowedDomains: ['github.com', '*.npmjs.org'],
      });
      const b = store.issueIdentity({
        label: 'worker-b',
        ttlMinutes: 30,
        maxRiskTier: 1,
      });

      assert.ok(a.token.startsWith('bid_'));
      assert.strictEqual(store.verifyToken(a.token).valid, true);
      assert.strictEqual(store.verifyToken('bid_invalid_token').valid, false);

      // Raw token must never be stored in SQLite
      const rawDb = new Database(dbPath, { readonly: true });
      const row = rawDb.prepare('SELECT token_hash FROM agent_identities WHERE identity_id = ?').get(a.identity.identityId) as any;
      rawDb.close();
      assert.notStrictEqual(row.token_hash, a.token);
      assert.strictEqual(row.token_hash.length, 64);

      // Skill, tier, path, domain enforcement
      assert.strictEqual(
        store.checkAuthorization(a.identity.identityId, {
          skill: 'file',
          skillName: 'readFileAsync',
          riskTier: 1,
          args: { filePath: path.join(allowedRoot, 'src', 'a.ts') },
        }).allowed,
        true
      );
      assert.strictEqual(
        store.checkAuthorization(a.identity.identityId, {
          skill: 'file',
          skillName: 'readFileAsync',
          riskTier: 1,
          args: { filePath: path.join(tmpDir, 'outside', 'secret.txt') },
        }).allowed,
        false
      );
      assert.strictEqual(
        store.checkAuthorization(a.identity.identityId, {
          skill: 'shell',
          skillName: 'executeCommandAsync',
          riskTier: 2,
        }).allowed,
        false
      );
      assert.strictEqual(
        store.checkAuthorization(a.identity.identityId, {
          skill: 'file',
          skillName: 'writeFileAsync',
          riskTier: 3,
          args: { filePath: path.join(allowedRoot, 'x.ts') },
        }).allowed,
        false
      );
      assert.strictEqual(
        store.checkAuthorization(a.identity.identityId, {
          skill: 'web',
          skillName: 'fetchUrlContentAsync',
          riskTier: 1,
          args: { url: 'https://registry.npmjs.org/zod' },
        }).allowed,
        true
      );
      assert.strictEqual(
        store.checkAuthorization(a.identity.identityId, {
          skill: 'web',
          skillName: 'fetchUrlContentAsync',
          riskTier: 1,
          args: { url: 'https://evil.example/leak' },
        }).allowed,
        false
      );

      // Revoking A must NOT affect B
      assert.strictEqual(store.revokeIdentity(a.identity.identityId, 'compromised'), true);
      assert.strictEqual(store.verifyToken(a.token).valid, false);
      assert.strictEqual(store.checkAuthorization(a.identity.identityId, { skill: 'file', skillName: 'readFileAsync', riskTier: 1 }).allowed, false);
      assert.strictEqual(store.verifyToken(b.token).valid, true);

      // TTL expiry check
      const expDb = new Database(dbPath);
      expDb.prepare('UPDATE agent_identities SET expires_at = ? WHERE identity_id = ?').run(
        new Date(Date.now() - 60_000).toISOString(),
        b.identity.identityId
      );
      expDb.close();
      const expCheck = store.verifyToken(b.token);
      assert.strictEqual(expCheck.valid, false);
      assert.strictEqual(expCheck.reason, 'identity_expired');

      console.log('  ✅ 1. AgentIdentityStore hashing, scopes, revocation isolation & TTL expiry verified');
    } finally {
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }

  // 2. ResponseDispatcher enforcement + journal actorId/policyDecision='identity_denied'
  {
    const issued = agentIdentityStore.issueIdentity({
      label: 'dispatcher-scoped',
      ttlMinutes: 10,
      maxRiskTier: 1,
      allowedSkills: ['file'],
    });
    const session: any = {
      sessionId: `sess-id-disp-${Date.now()}`,
      context: { role: 'developer', agentIdentityId: issued.identity.identityId },
      history: [],
    };
    const callId = `id-deny-${Date.now()}`;
    const res = await responseDispatcher.handleToolCall(
      {
        tool_calls: [{ request_id: callId, skill: 'web', skillName: 'fetchUrlContentAsync', args: { url: 'https://example.com' } }],
      },
      '',
      {
        session,
        iteration: 0,
        currentInput: 'fetch',
        originalGoal: 'fetch',
        modelOverride: null,
        currentHistory: [],
        stats: { apiCalls: 0, tokens: 0 },
        onProgress: null,
        toolGuardrailTracker: {
          lastSignature: '',
          failureCount: 0,
          successCount: 0,
          lastToolName: '',
          pollingStreak: 0,
          lastPollingTaskId: '',
        },
      } as any,
      async () => {
        throw new Error('Unauthorized tool must not execute');
      },
      () => false,
      (t) => t
    );

    assert.strictEqual(res.action, 'continue');
    const rec = toolExecutionJournal.getByCallId(callId);
    assert.ok(rec);
    assert.strictEqual(rec!.status, 'blocked');
    assert.strictEqual(rec!.policyDecision, 'identity_denied');
    assert.strictEqual(rec!.actorId, issued.identity.identityId);
    agentIdentityStore.revokeIdentity(issued.identity.identityId, 'cleanup');
    console.log('  ✅ 2. ResponseDispatcher identity_denied enforcement & journal actorId verified');
  }

  // 3. /identity slash command lifecycle (issue, list, bind, unbind, revoke)
  {
    const session: any = {
      sessionId: `sess-id-cmd-${Date.now()}`,
      context: { role: 'developer' },
      history: [],
    };
    const issueRes = await runner.handleSlashCommand(
      session,
      '/identity issue --label bot-x --ttl 15 --max-tier 2 --skills file,git'
    );
    assert.ok(issueRes?.output.includes('Issued Agent Identity:'));
    const m = issueRes!.output.match(/Issued Agent Identity:\s+(id_[a-f0-9]+)/);
    assert.ok(m, 'Must print issued identity ID');
    const id = m![1];

    const bindRes = await runner.handleSlashCommand(session, `/identity bind ${id}`);
    assert.ok(bindRes?.output.includes('Session bound'));
    assert.strictEqual(session.context.agentIdentityId, id);

    const listRes = await runner.handleSlashCommand(session, '/identity list');
    assert.ok(listRes?.output.includes(id));
    assert.ok(listRes?.output.includes('[BOUND]'));

    const revokeRes = await runner.handleSlashCommand(session, `/identity revoke ${id} --reason done`);
    assert.ok(revokeRes?.output.includes('Revoked Agent Identity'));
    assert.strictEqual(session.context.agentIdentityId, undefined);

    const unbindRes = await runner.handleSlashCommand(session, '/identity unbind');
    assert.ok(unbindRes?.output.includes('No Agent Identity'));
    console.log('  ✅ 3. /identity issue/list/bind/unbind/revoke lifecycle verified');
  }

  console.log('\n🎉 ALL Stage 4 Agent Identity Delegation tests PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
