import { createHash } from 'node:crypto';
import path from 'node:path';
import { createSqliteDatabase, resolveBackendDataDir, safeCloseDatabase } from '../saas/infra/storage.js';
import type { SaasSessionBinding } from './saas-session-binding.js';

type Operation = 'chat' | 'stream' | 'approve';
type Reservation = { replay: object } | { settle(result: object): object };
type Receipt = {
  session_id: string;
  generation: number;
  fingerprint: string;
  result: string | null;
};

function withReceipts<T>(work: (db: ReturnType<typeof createSqliteDatabase>) => T): T {
  const db = createSqliteDatabase(path.join(resolveBackendDataDir(), 'remote_receipts.db'));
  try {
    db.pragma('synchronous = FULL');
    db.exec(`CREATE TABLE IF NOT EXISTS remote_receipts (
      job_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, generation INTEGER NOT NULL,
      fingerprint TEXT NOT NULL, result TEXT
    )`);
    return work(db);
  } finally {
    safeCloseDatabase(db);
  }
}

/**
 * Only an authenticated, owner-bound request may enter here. A null result is
 * an in-flight or abandoned reservation. Never replay it after a process crash.
 * Keep only the latest generation; a newer one must answer its exact interrupt.
 */
export function reserveSaasTurn(binding: SaasSessionBinding, sessionId: string, op: Operation, body: { interruptId?: unknown }): Reservation | null {
  const { jobId, claimGeneration: generation } = binding;
  const fingerprint = createHash('sha256').update(JSON.stringify([op, body])).digest('hex');
  return withReceipts(db => db.transaction(() => {
    const row = db.prepare('SELECT * FROM remote_receipts WHERE job_id=?').get(jobId) as Receipt | undefined;
    if (row) {
      if (row.session_id !== sessionId || generation < row.generation || !row.result) return null;
      const prior = JSON.parse(row.result);
      if (generation === row.generation) {
        return row.fingerprint === fingerprint ? { replay: prior } : null;
      }
      if (generation !== row.generation + 1 || op !== 'approve' ||
          !prior.success || !prior.interrupted || !prior.interruptId || prior.interruptId !== body.interruptId) return null;
      db.prepare('UPDATE remote_receipts SET generation=?,fingerprint=?,result=NULL WHERE job_id=?')
        .run(generation, fingerprint, jobId);
    } else {
      // A legacy pending approval without a corresponding receipt needs reconciliation.
      if (op === 'approve' || generation !== 1) return null;
      db.prepare('INSERT INTO remote_receipts(job_id,session_id,generation,fingerprint) VALUES(?,?,?,?)')
        .run(jobId, sessionId, generation, fingerprint);
    }
    return {
      settle(result: object) {
        const changed = withReceipts(store => store.prepare(`UPDATE remote_receipts SET result=?
          WHERE job_id=? AND session_id=? AND generation=? AND fingerprint=? AND result IS NULL`)
          .run(JSON.stringify(result), jobId, sessionId, generation, fingerprint).changes);
        if (changed !== 1) throw new Error('Remote turn ownership lost before outcome persistence');
        return result;
      },
    };
  }).immediate());
}
