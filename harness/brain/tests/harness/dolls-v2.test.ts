import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DollManager, intersectDollAllowedTools, resolveIdentityTokenBudget } from '../../src/modules/dolls/index.js';
import harness from '../../src/harness/index.js';
import budget from '../../src/core/context/budget.js';
import models from '../../src/models/index.js';
import stateManager from '../../src/infra/state/index.js';
import promptBook from '../../src/prompts/index.js';
import profileMemory from '../../src/core/memory/profile-memory.js';

process.env.BRAIN_TEST_RUN = '1';
async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-doll-v2-'));
  const prior = process.env.BRAIN_DATA_DIR;
  process.env.BRAIN_DATA_DIR = dir;
  const db = path.join(dir, 'dolls.db');
  let m = new DollManager(db);
  const t = (mins: number) => new Date(Date.UTC(2026, 11, 24, 12, mins));
  try {
    assert.deepEqual(intersectDollAllowedTools(['file.readFileAsync'], ['file.*']), ['file.readFileAsync']);
    assert.deepEqual(intersectDollAllowedTools(['file.*'], ['file.readFileAsync']), ['file.readFileAsync']);
    assert.deepEqual(intersectDollAllowedTools([], ['file.writeFileAsync']), []);
    const g = m.initDefaultDoll({ id: 'v2-' + path.basename(dir) });
    g.autonomy.timezone = 'UTC';
    g.autonomy.heartbeatIntervalMinutes = 30;
    g.autonomy.dailyTokenBudget = 5000;
    g.autonomy.maxDailyAutonomousRuns = 10;
    g.autonomy.allowedTools = ['file.readFileAsync'];
    for (const id of Object.keys(g.drives) as (keyof typeof g.drives)[]) {
      g.drives[id].enabled = id === 'craft';
      g.drives[id].cooldownMinutes = 0;
    }
    m.store.saveDoll(g);
    const dry = await m.tickHeartbeatIfDueAsync({ force: true, dryRun: true, now: t(0) });
    assert.equal(dry.dryRun, true);
    assert.equal(m.store.listIntentions(g.id).length, 0);
    assert.equal(fs.existsSync(dry.workspaceDir!), false, 'dry-run does not create workspace');
    let runs = 0;
    const first = await m.tickHeartbeatIfDueAsync({ force: true, now: t(0), runner: { run: async (session) => {
      runs++;
      assert.deepEqual(session.context.dollAllowedTools, ['file.readFileAsync']);
      assert.equal(session.context.dollRunTokenBudget, 5000);
      return { output: JSON.stringify({ outcome: 'continue', summary: 'Verified first source', nextAction: 'Compare second source', shareWithUser: false }), stats: { tokens: 100 }};
    }}});
    assert.equal(first.intention?.status, 'active');
    assert.equal(first.intention?.nextAction, 'Compare second source');
    const goalId = first.intention!.id;
    m.store.close();
    m = new DollManager(db);
    const tooEarly = await m.tickHeartbeatIfDueAsync({ now: t(4), runner: { run: async () => { throw Error('unexpected'); }}});
    assert.equal(tooEarly.skippedReason, 'interval_not_due');
    m.store.signal(g.id, 'task_completed', t(5));
    const temporaryFailure = await m.tickHeartbeatIfDueAsync({ now: t(6), runner: { run: async () => ({
      error: new Error('503 high demand'), stats: { tokens: 23 },
    }) }});
    assert.equal(temporaryFailure.failed, true);
    assert.equal(temporaryFailure.intention?.id, goalId);
    assert.equal(temporaryFailure.intention?.checkpoint, 'Verified first source');
    assert.equal(temporaryFailure.intention?.nextAction, 'Compare second source');
    assert.match(temporaryFailure.intention?.lastAttemptSummary || '', /temporarily unavailable/);
    const blocked = await m.tickHeartbeatIfDueAsync({ force: true, now: t(7) });
    assert.equal(blocked.skippedReason, 'no_eligible_drive');
    m.store.signal(g.id, 'task_completed', t(66));
    const second = await m.tickHeartbeatIfDueAsync({ now: t(67), runner: { run: async (_sess, prompt) => {
      runs++;
      assert.ok(prompt.includes('Compare second source'));
      assert.ok(prompt.includes('task_completed'));
      return { output: JSON.stringify({ outcome: 'complete', summary: 'Compared sources', shareWithUser: false }), stats: { tokens: 100 }};
    }}});
    assert.equal(second.intention?.id, goalId);
    assert.equal(second.intention?.status, 'completed');
    assert.equal(runs, 2);
    assert.equal(m.store.getSignal(g.id), null);
    const repeated = await m.tickHeartbeatIfDueAsync({ now: t(97), runner: { run: async () => { throw Error('unnecessary repeat'); }}});
    assert.equal(repeated.skippedReason, 'no_eligible_drive');
    assert.equal(resolveIdentityTokenBudget('compact'), 160);
    assert.equal(resolveIdentityTokenBudget('standard'), 220);
    assert.equal(resolveIdentityTokenBudget('flagship'), 280);
    assert.equal(resolveIdentityTokenBudget('compact', 100), 100);
    const lease = m.store.claimHeartbeat(g.id);
    assert.ok(lease);
    const competing = new DollManager(db);
    try { assert.equal((await competing.tickHeartbeatIfDueAsync({ force: true, now: t(101) })).skippedReason, 'heartbeat_already_running'); }
    finally { competing.store.close(); m.store.releaseHeartbeat(g.id, lease!); }
    const fail = await m.tickHeartbeatIfDueAsync({ force: true, now: t(101), runner: { run: async () => ({
      error: new Error('provider failure'), output: JSON.stringify({ shareWithUser: true, shareMessage: 'fake success' }), stats: { tokens: 23 }
    })}, dispatcher: async () => { throw Error('must not dispatch'); } });
    assert.equal(fail.failed, true);
    assert.equal(fail.sharedWithUser, false);
    assert.equal(fail.intention?.status, 'blocked');
    assert.equal(m.store.getState(g.id, t(101)).dailyTokensUsed, 246);
    assert.equal((await m.tickHeartbeatIfDueAsync({ force: true, now: t(102) })).skippedReason, 'no_eligible_drive');
    const atom = m.recordBeliefEvidence('interest', 'Distinct feedback', g.id, 'msg-1');
    assert.equal(m.recordBeliefEvidence('interest', 'Distinct feedback', g.id, 'msg-1').evidenceCount, 1);
    assert.equal(m.recordBeliefEvidence('interest', 'Distinct feedback', g.id, 'msg-2').evidenceCount, 2);
    assert.equal(m.store.listEvidenceSources(g.id, atom.id).length, 2);
    const xml = m.compiler.compileXml(g, null, [], [], { profileId: 'developer', identityTokenBudget: 64 });
    for (const a of g.anchor.nonNegotiablePrinciples) assert.ok(xml.includes(a.statement));
    const s = m.store.getState(g.id, t(101));
    const a = m.stateMachine.applyCircadianDecay(s, t(106));
    const b = m.stateMachine.applyCircadianDecay(a, t(106));
    assert.equal(a.energy, b.energy, 'same timestamp cannot repeatedly recover energy');
    const oldBudget = budget.enforceBudget;
    const oldGenerate = models.generate;
    let calls = 0;
    try {
      budget.enforceBudget = (() => ({ prompt: { system: '', user: 'test' }, totalTokens: 1000, targetBudget: 1000, compacted: false, level: 0 })) as any;
      let capturedCap: number | undefined;
      models.generate = (async (_p: string, opts: any) => {
        capturedCap = opts?.dollOutputCap;
        calls++;
        return '<agent_response><final_response>ok</final_response></agent_response>';
      }) as any;
      await assert.rejects(() => harness.execute('chat', '', 'test', { session: { context: { unattendedDoll: true } }, dollRemainingTokens: 100 }), /Doll token budget/);
      assert.equal(calls, 0);
      await harness.execute('chat', '', 'test', { session: { context: { unattendedDoll: true } }, dollRemainingTokens: 10000 });
      assert.equal(capturedCap, 4096, 'dollOutputCap must allow up to 4096 tokens for thinking models');
    } finally { budget.enforceBudget = oldBudget; models.generate = oldGenerate; }

    // Pre-flight reserve check skips real-runner ticks when remaining daily budget < 1800
    g.autonomy.dailyTokenBudget = 25000;
    m.store.saveDoll(g);
    const reserveState = m.store.getState(g.id, t(105));
    reserveState.dailyTokensUsed = 23619;
    m.store.saveState(reserveState);
    const lowReserve = await m.tickHeartbeatIfDueAsync({ force: true, now: t(105) });
    assert.equal(lowReserve.executed, false);
    assert.equal(lowReserve.skippedReason, 'daily_token_budget_exhausted');

    // Unattended doll prompt composition must not leak user chat profile episodic context
    const chatRec = profileMemory.load('chat');
    const prevLastTask = chatRec.lastCompletedTask;
    chatRec.lastCompletedTask = 'SECRET_USER_CHAT_TASK_LEAK_SENTINEL';
    profileMemory.save('chat', chatRec);
    try {
      const dollPrompt = promptBook.compose('chat', '', [], 'Autonomous reflection', {
        session: { context: { unattendedDoll: true, dollAllowedTools: ['memory.recallAsync'] } },
      });
      assert.equal(dollPrompt.user.includes('SECRET_USER_CHAT_TASK_LEAK_SENTINEL'), false, 'Doll heartbeat must not leak chat profile lastCompletedTask');
    } finally {
      chatRec.lastCompletedTask = prevLastTask;
      profileMemory.save('chat', chatRec);
      profileMemory.close?.();
    }

    console.log('Doll v2: persistent goal, event wake, least privilege, lease, failure backoff, dry run, evidence, identity and budget admission passed.');
  } finally {
    m.store.close();
    stateManager.close();
    if (prior === undefined) delete process.env.BRAIN_DATA_DIR; else process.env.BRAIN_DATA_DIR = prior;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
