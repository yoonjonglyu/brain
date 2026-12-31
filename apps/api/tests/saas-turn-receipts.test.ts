import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import { reserveSaasTurn, rejectSaasTurnBeforeExecution, receiptHttpStatus } from '../src/middleware/saas-turn-receipts.js';
import { closeAllBackendDatabases } from '../src/saas/infra/storage.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-receipt-migration-'));
const a = path.join(root, 'a'), b = path.join(root, 'b');
fs.mkdirSync(a); fs.mkdirSync(b);
const before = process.env.BRAIN_AGENT_BACKEND_DATA_DIR;
const file = path.join(a, 'remote_receipts.db');
const binding = (jobId: string, claimGeneration = 1) => ({ jobId, claimGeneration, tenantId: 'tenant', logicalSessionId: 'logical' });
const session = 'saas_tenant_fixture';
const accepted = { success: true, output: 'ok', interrupted: false };
const prior = { success: true, output: 'approval', interrupted: true, interruptId: 'exact' };
try {
  const old = new Database(file);
  old.exec('CREATE TABLE remote_receipts(job_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, generation INTEGER NOT NULL, fingerprint TEXT NOT NULL, result TEXT)');
  const legacyBody = { message: 'legacy', other: { x: 1, y: 2 } };
  old.prepare('INSERT INTO remote_receipts VALUES(?,?,?,?,?)').run('legacy', session, 1,
    createHash('sha256').update(JSON.stringify(['chat', legacyBody])).digest('hex'), JSON.stringify(accepted));
  old.close();
  process.env.BRAIN_AGENT_BACKEND_DATA_DIR = a;
  assert.deepEqual(reserveSaasTurn(binding('legacy'), session, 'chat', legacyBody), {replay: accepted});
  assert.equal(reserveSaasTurn(binding('legacy'), session, 'chat', { other: { y: 2, x: 1 }, message: 'legacy' }), null);
  const initial = { message: 'new', data: { x: 1, y: [1, { b: 2, a: 1 }] } };
  const r = reserveSaasTurn(binding('new'), session, 'chat', initial);
  assert(r && 'settle' in r);
  // Settle must not follow a changed process-wide directory.
  process.env.BRAIN_AGENT_BACKEND_DATA_DIR = b;
  r.settle(accepted);
  process.env.BRAIN_AGENT_BACKEND_DATA_DIR = a;
  const reordered = { data: { y: [1, { a: 1, b: 2 }], x: 1 }, message: 'new' };
  assert.deepEqual(reserveSaasTurn(binding('new'), session, 'chat', reordered), {replay: accepted});
  assert.equal(reserveSaasTurn(binding('new'), session, 'chat', { ...initial, data: {x: 1, y: [{a: 1,b: 2}, 1]} }), null);
  assert.equal(rejectSaasTurnBeforeExecution(binding('new'), session, 'chat', initial, 400, 'later refusal').status, 200);
  assert.equal(rejectSaasTurnBeforeExecution(binding('new'), session, 'chat', {message:'different'}, 400, 'later refusal').status, 409);
  const rejected = rejectSaasTurnBeforeExecution(binding('reject'), session, 'chat', {message: ''}, 400, 'empty');
  assert.equal(rejected.status, 400);
  assert.equal((rejected.body as any).acceptance, 'rejected_before_execution');
  const repeat = reserveSaasTurn(binding('reject'), session, 'chat', {message: ''});
  assert(repeat && 'replay' in repeat);
  assert.equal(receiptHttpStatus(repeat.replay), 400);
  const first = reserveSaasTurn(binding('approval'), session, 'chat', {message:'ask'});
  assert(first && 'settle' in first);first.settle(prior);
  const denied = rejectSaasTurnBeforeExecution(binding('approval',2), session, 'approve', {interruptId:'exact',scope:'always'},400,'invalid scope');
  assert.equal(denied.status,400);assert.equal((denied.body as any).pendingInterruptId,'exact');
  assert.equal(reserveSaasTurn(binding('approval',3),session,'approve',{interruptId:'wrong'}),null);
  const resume=reserveSaasTurn(binding('approval',3),session,'approve',{interruptId:'exact',scope:'once'});
  assert(resume && 'settle' in resume);resume.settle(accepted);
  const inFlight = reserveSaasTurn(binding('inflight'),session,'chat',{message:'pending'});assert(inFlight && 'settle' in inFlight);
  assert.equal(rejectSaasTurnBeforeExecution(binding('inflight'),session,'chat',{message:'pending'},400,'late rejection').status,409);
  // Shared shutdown closes cached handles; reopen must reuse persisted evidence.
  closeAllBackendDatabases();
  assert.deepEqual(reserveSaasTurn(binding('new'),session,'chat',reordered),{replay:accepted});
  const inspect = new Database(file, {readonly: true});
  const legacy:any=inspect.prepare('SELECT * FROM remote_receipts WHERE job_id=?').get('legacy');
  const fresh:any=inspect.prepare('SELECT * FROM remote_receipts WHERE job_id=?').get('new');
  const pending:any=inspect.prepare('SELECT * FROM remote_receipts WHERE job_id=?').get('inflight');
  assert.equal(legacy.fingerprint_version,1);assert.equal(legacy.created_at,null);assert.equal(legacy.settled_at,null);
  assert.equal(fresh.fingerprint_version,2);assert.ok(Number.isFinite(Date.parse(fresh.created_at)));assert.ok(Number.isFinite(Date.parse(fresh.settled_at)));
  assert.ok(pending.created_at);assert.equal(pending.settled_at,null);assert.equal(pending.result,null);
  inspect.close();
  assert.equal(fs.existsSync(path.join(b,'remote_receipts.db')),false);
  console.log('PASS receipt version migration, canonical nested replay, path-bound settlement, durable refusals and shutdown/reopen');
} finally {
  closeAllBackendDatabases();
  if (before === undefined) delete process.env.BRAIN_AGENT_BACKEND_DATA_DIR;
  else process.env.BRAIN_AGENT_BACKEND_DATA_DIR = before;
  fs.rmSync(root, {recursive:true,force:true});
}

