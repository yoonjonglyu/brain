// tests/harness/dolls-cli-bot-roles.test.ts
// Verifies /doll R3–R7 CLI subcommands (roles, bindings, budget, proactive, experience, help).

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dollManager from '../../src/modules/dolls/index.js';
import { dollHandler } from '../../src/commands/doll.js';

process.env.BRAIN_TEST_RUN = '1';

const dummyCtx: any = { session: { sessionId: 'cli-test', context: {} }, flags: {} };
async function exec(args: string[]) {
  const res = await dollHandler.execute(args, dummyCtx);
  assert.ok(res, `Expected non-null command result for /doll ${args.join(' ')}`);
  return res;
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dolls-cli-bot-'));
  const prevDataDir = process.env.BRAIN_DATA_DIR;
  process.env.BRAIN_DATA_DIR = tmpDir;
  dollManager.store.close();

  try {
    const help = await exec(['help']);
    assert.ok(help.output.includes('/doll roles'));
    assert.ok(help.output.includes('/doll bindings'));
    assert.ok(help.output.includes('/doll budget'));
    assert.ok(help.output.includes('/doll proactive'));
    assert.ok(help.output.includes('/doll experience'));

    await exec(['init', 'Aria']);

    // 1. Roles CRUD & preview
    const rc = await exec(['roles', 'create', 'aria-comm', 'public_community', 'AriaComm', 'Public', 'FAQ']);
    assert.ok(rc.output.includes('aria-comm'), rc.output);
    const rs = await exec(['roles', 'status', 'aria-comm', 'active']);
    assert.ok(rs.output.includes('active'), rs.output);
    const rp = await exec(['roles', 'preview', 'aria-comm']);
    assert.ok(rp.output.includes('Owner Private Memory: NO'), rp.output);
    const rl = await exec(['roles', 'list']);
    assert.ok(rl.output.includes('aria-comm'), rl.output);
    console.log('  ✅ 1. /doll roles create|status|preview|list verified');

    // 2. Bindings add|verify|list|disable
    const ba = await exec(['bindings', 'add', 'tg-comm', 'aria-comm', 'telegram', 'inst-1', 'ENV_TG_COMM_TOKEN', 'chat-1,chat-2']);
    assert.ok(ba.output.includes('tg-comm'), ba.output);
    const bv = await exec(['bindings', 'verify', 'tg-comm', 'inst-1']);
    assert.ok(bv.output.includes('verified'), bv.output);
    const bl = await exec(['bindings', 'list', 'aria-comm']);
    assert.ok(bl.output.includes('inst-1'), bl.output);
    const bd = await exec(['bindings', 'disable', 'tg-comm']);
    assert.ok(bd.output.includes('disabled'), bd.output);
    console.log('  ✅ 2. /doll bindings add|verify|list|disable verified');

    // 3. Budget set|show
    const bs = await exec(['budget', 'set', 'aria-comm', 'runs:15', 'tokens:40000', 'usd:0.75']);
    assert.ok(bs.output.includes('runs=15'), bs.output);
    const bshow = await exec(['budget', 'show']);
    assert.ok(bshow.output.includes('aria-comm'), bshow.output);
    console.log('  ✅ 3. /doll budget set|show verified');

    // 4. Proactive policy|outbox|audit
    const pp = await exec(['proactive', 'policy', 'aria-comm', 'on', 'targets:chat-1', 'cooldown:5000', 'max:4']);
    assert.ok(pp.output.includes('enabled=true'), pp.output);
    const po = await exec(['proactive', 'outbox']);
    assert.ok(po.output.includes('empty'), po.output);
    const pa = await exec(['proactive', 'audit']);
    assert.ok(pa.output.includes('empty'), pa.output);
    console.log('  ✅ 4. /doll proactive policy|outbox|audit verified');

    // 5. Experience evidence|list|approve|correct|revoke
    const e1 = await exec(['experience', 'evidence', 'habit', 'src-1', 'ind-1', 'Concise bullets preferred']);
    const candMatch = e1.output.match(/candidate=([a-zA-Z0-9_-]+)/);
    assert.ok(candMatch, e1.output);
    const candId = candMatch![1];
    await exec(['experience', 'evidence', 'habit', 'src-2', 'ind-2', 'Concise bullets preferred']);
    const el = await exec(['experience', 'list']);
    assert.ok(el.output.includes(candId), el.output);
    const ea = await exec(['experience', 'approve', candId, 'Verified']);
    assert.ok(ea.output.includes('Approved'), ea.output);
    const er = await exec(['experience', 'revoke', candId, 'Changed']);
    assert.ok(er.output.includes('Revoked'), er.output);
    const ec = await exec(['experience', 'correct', candId, 'Detailed tables preferred']);
    assert.ok(ec.output.includes('Corrected'), ec.output);
    console.log('  ✅ 5. /doll experience evidence|list|approve|revoke|correct verified');

    console.log('\n🎉 All /doll R3–R7 CLI subcommand tests passed!');
  } finally {
    dollManager.store.close();
    if (prevDataDir === undefined) delete process.env.BRAIN_DATA_DIR;
    else process.env.BRAIN_DATA_DIR = prevDataDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('❌ dolls-cli-bot-roles.test.ts failed:', err);
  process.exit(1);
});
