import { createHash } from 'node:crypto';
import path from 'node:path';
import { canonicalJson } from 'ryuis-brain/runtime';
import { createSqliteDatabase, resolveBackendDataDir, safeCloseDatabase } from '../saas/infra/storage.js';
import type { SaasSessionBinding } from './saas-session-binding.js';

type Operation = 'chat' | 'stream' | 'approve';
type Reservation = { replay: object } | { settle(result: object): object };
type Receipt = {
  session_id: string;
  generation: number;
  fingerprint: string;
  fingerprint_version: number;
  result: string | null;
};
export interface PreExecutionRejection {
  success: false;
  acceptance: 'rejected_before_execution';
  protocolVersion: 1;
  jobId: string;
  sessionId: string;
  claimGeneration: number;
  operation: Operation;
  httpStatus: 400 | 401 | 403 | 404;
  error: string;
  pendingInterruptId?: string;
}

type Database = ReturnType<typeof createSqliteDatabase>;
const receipts = new Map<string, Database>();
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const FINGERPRINT_VERSION = 2;

function receiptDatabase(dbPath: string): Database {
  for (const [key, db] of receipts) if (!db.open) receipts.delete(key);
  const cached = receipts.get(dbPath);
  if (cached?.open) return cached;
  const db = createSqliteDatabase(dbPath);
  try {
    db.pragma('synchronous = FULL');
    // Serialize initialization and migration across processes; legacy times
    // are intentionally unknown rather than fabricated. No receipt is deleted.
    db.transaction(() => {
      db.exec(`CREATE TABLE IF NOT EXISTS remote_receipts (
        job_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, generation INTEGER NOT NULL,
        fingerprint TEXT NOT NULL, result TEXT, fingerprint_version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT, settled_at TEXT
      )`);
      const fields = new Set((db.pragma('table_info(remote_receipts)') as {name: string}[]).map(x => x.name));
      if (!fields.has('fingerprint_version')) db.exec('ALTER TABLE remote_receipts ADD COLUMN fingerprint_version INTEGER NOT NULL DEFAULT 1');
      if (!fields.has('created_at')) db.exec('ALTER TABLE remote_receipts ADD COLUMN created_at TEXT');
      if (!fields.has('settled_at')) db.exec('ALTER TABLE remote_receipts ADD COLUMN settled_at TEXT');
    }).immediate();
    receipts.set(dbPath, db);
    return db;
  } catch (error) {
    safeCloseDatabase(db);
    throw error;
  }
}

function isRejection(value: any): value is PreExecutionRejection {
  return value?.success === false && value.acceptance === 'rejected_before_execution' && value.protocolVersion === 1 &&
    [400, 401, 403, 404].includes(value.httpStatus) && typeof value.error === 'string';
}
export function receiptHttpStatus(value: object): number {
  return isRejection(value) ? value.httpStatus : 200;
}

/**
 * Only an authenticated, owner-bound request may enter here. A null result is
 * an in-flight or abandoned reservation. Never replay it after a process crash.
 * Keep only the latest generation; a newer one must answer its exact interrupt.
 */
export function reserveSaasTurn(binding: SaasSessionBinding, sessionId: string, op: Operation, body: Record<string, unknown>): Reservation | null {
  const { jobId, claimGeneration: generation } = binding;
  const fingerprint = sha(canonicalJson([op, body]));
  const dbPath = path.join(resolveBackendDataDir(), 'remote_receipts.db');
  const db = receiptDatabase(dbPath);
  return db.transaction(() => {
    const row = db.prepare('SELECT * FROM remote_receipts WHERE job_id=?').get(jobId) as Receipt | undefined;
    const now = new Date().toISOString();
    if (row) {
      if (row.session_id !== sessionId || generation < row.generation || !row.result) return null;
      const prior = JSON.parse(row.result);
      if (generation === row.generation) {
        const expected = row.fingerprint_version === 1 ? sha(JSON.stringify([op, body]))
          : row.fingerprint_version === FINGERPRINT_VERSION ? fingerprint : null;
        return expected !== null && row.fingerprint === expected ? { replay: prior } : null;
      }
      // A durably refused approval consumed this claim generation, not the
      // pending interrupt. Preserve the exact interrupt for a new owner decision.
      const pendingInterrupt = isRejection(prior) && prior.operation === 'approve' ? prior.pendingInterruptId
        : prior.success && prior.interrupted ? prior.interruptId : null;
      if (generation !== row.generation + 1 || op !== 'approve' ||
          typeof pendingInterrupt !== 'string' || !pendingInterrupt || pendingInterrupt !== body.interruptId) return null;
      db.prepare('UPDATE remote_receipts SET generation=?,fingerprint=?,fingerprint_version=?,result=NULL,created_at=?,settled_at=NULL WHERE job_id=?')
        .run(generation, fingerprint, FINGERPRINT_VERSION, now, jobId);
    } else {
      // A legacy pending approval without a corresponding receipt needs reconciliation.
      if (op === 'approve' || generation !== 1) return null;
      db.prepare('INSERT INTO remote_receipts(job_id,session_id,generation,fingerprint,fingerprint_version,created_at) VALUES(?,?,?,?,?,?)')
        .run(jobId, sessionId, generation, fingerprint, FINGERPRINT_VERSION, now);
    }
    return {
      settle(result: object) {
        // Bind the original DB path, not the process's current environment.
        const changed = receiptDatabase(dbPath).prepare(`UPDATE remote_receipts SET result=?,settled_at=?
          WHERE job_id=? AND session_id=? AND generation=? AND fingerprint=? AND fingerprint_version=? AND result IS NULL`)
          .run(JSON.stringify(result), new Date().toISOString(), jobId, sessionId, generation, fingerprint, FINGERPRINT_VERSION).changes;
        if (changed !== 1) throw new Error('Remote turn ownership lost before outcome persistence');
        return result;
      },
    };
  }).immediate();
}

/** Record a definitive refused attempt before runner entry. An in-flight or
 * conflicting previous request must remain uncertain, and a prior accepted
 * outcome wins over a new validation error. A refusal is itself a receipt. */
export function rejectSaasTurnBeforeExecution(binding: SaasSessionBinding, sessionId: string, op: Operation,
  body: Record<string, unknown>, httpStatus: PreExecutionRejection['httpStatus'], error: string): {status: number; body: object} {
  const reservation = reserveSaasTurn(binding, sessionId, op, body);
  if (!reservation) return { status: 409, body: { success: false, error: 'Remote turn conflict or unknown outcome' } };
  if ('replay' in reservation) return { status: receiptHttpStatus(reservation.replay), body: reservation.replay };
  const refusal: PreExecutionRejection = {
    success: false, acceptance: 'rejected_before_execution', protocolVersion: 1, httpStatus, error,
    jobId: binding.jobId, sessionId, claimGeneration: binding.claimGeneration, operation: op,
    ...(op === 'approve' && typeof body.interruptId === 'string' ? {pendingInterruptId: body.interruptId} : {}),
  };
  return { status: httpStatus, body: reservation.settle(refusal) };
}
