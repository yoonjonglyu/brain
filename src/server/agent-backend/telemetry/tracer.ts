// src/server/agent-backend/telemetry/tracer.ts
// Observability, Distributed Tracing & Langfuse/OTel Telemetry Engine

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import Database from 'better-sqlite3';
import { PATHS } from '../../../infra/paths';
import type { Trace, Span, SpanType } from '../types';

export class AgentTracer {
  private static instance: AgentTracer | null = null;

  public static getInstance(dbDir?: string): AgentTracer {
    if (!AgentTracer.instance) {
      AgentTracer.instance = new AgentTracer(dbDir);
    }
    return AgentTracer.instance;
  }

  private _dbDir: string;
  private _db: Database.Database | null = null;
  private activeTraces: Map<string, Trace> = new Map();

  constructor(dbDir?: string) {
    this._dbDir = dbDir || path.join(PATHS.data, 'backend');
  }

  public get db(): Database.Database {
    if (!this._db) {
      this._initDb();
    }
    return this._db!;
  }

  private _initDb(): void {
    if (!fs.existsSync(this._dbDir)) {
      fs.mkdirSync(this._dbDir, { recursive: true });
    }
    const dbPath = path.join(this._dbDir, 'traces.db');
    this._db = new Database(dbPath);
    this._db.pragma('journal_mode = WAL');
    this._db.pragma('busy_timeout = 5000');
    this._db.pragma('synchronous = NORMAL');

    this._db.exec(`
      CREATE TABLE IF NOT EXISTS traces (
        trace_id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        job_id TEXT,
        root_span_name TEXT NOT NULL,
        start_time INTEGER NOT NULL,
        end_time INTEGER,
        duration_ms INTEGER,
        spans TEXT NOT NULL,
        total_tokens INTEGER NOT NULL,
        estimated_cost_usd REAL NOT NULL,
        status TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_traces_tenant ON traces(tenant_id);
      CREATE INDEX IF NOT EXISTS idx_traces_session ON traces(session_id);
      CREATE INDEX IF NOT EXISTS idx_traces_start ON traces(start_time DESC);
    `);
  }

  public startTrace(options: {
    tenantId: string;
    sessionId: string;
    jobId?: string;
    rootSpanName?: string;
  }): Trace {
    const traceId = `trace_${crypto.randomBytes(8).toString('hex')}`;
    const startTime = Date.now();

    const trace: Trace = {
      traceId,
      tenantId: options.tenantId,
      sessionId: options.sessionId,
      jobId: options.jobId,
      rootSpanName: options.rootSpanName || 'agent_turn',
      startTime,
      spans: [],
      totalTokens: 0,
      estimatedCostUsd: 0.0,
      status: 'running',
    };

    this.activeTraces.set(traceId, trace);
    return trace;
  }

  public startSpan(
    traceId: string,
    name: string,
    type: SpanType,
    parentSpanId?: string,
    attributes: Record<string, any> = {}
  ): Span {
    const spanId = `span_${crypto.randomBytes(6).toString('hex')}`;
    const span: Span = {
      spanId,
      parentSpanId,
      name,
      type,
      startTime: Date.now(),
      attributes,
      status: 'ok',
    };

    const trace = this.activeTraces.get(traceId);
    if (trace) {
      trace.spans.push(span);
    }

    return span;
  }

  public endSpan(
    traceId: string,
    spanId: string,
    attributes?: Record<string, any>,
    error?: Error
  ): Span | null {
    const trace = this.activeTraces.get(traceId);
    if (!trace) return null;

    const span = trace.spans.find((s) => s.spanId === spanId);
    if (!span) return null;

    span.endTime = Date.now();
    span.durationMs = span.endTime - span.startTime;
    if (attributes) {
      span.attributes = { ...span.attributes, ...attributes };
    }

    if (error) {
      span.status = 'error';
      span.errorMessage = error.message;
    }

    return span;
  }

  public endTrace(
    traceId: string,
    stats?: { totalTokens?: number; estimatedCostUsd?: number; status?: 'completed' | 'error' }
  ): Trace | null {
    const trace = this.activeTraces.get(traceId);
    if (!trace) return null;

    trace.endTime = Date.now();
    trace.durationMs = trace.endTime - trace.startTime;
    trace.status = stats?.status || 'completed';
    trace.totalTokens = stats?.totalTokens || 0;
    trace.estimatedCostUsd = stats?.estimatedCostUsd || (trace.totalTokens / 1_000_000) * 0.15; // default estimation

    // Persist to SQLite
    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO traces (
        trace_id, tenant_id, session_id, job_id, root_span_name, start_time, end_time, duration_ms, spans, total_tokens, estimated_cost_usd, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      trace.traceId,
      trace.tenantId,
      trace.sessionId,
      trace.jobId || null,
      trace.rootSpanName,
      trace.startTime,
      trace.endTime,
      trace.durationMs,
      JSON.stringify(trace.spans),
      trace.totalTokens,
      trace.estimatedCostUsd,
      trace.status
    );

    this.activeTraces.delete(traceId);
    return trace;
  }

  public getTrace(traceId: string): Trace | null {
    // Check in-memory active traces first
    if (this.activeTraces.has(traceId)) {
      return this.activeTraces.get(traceId)!;
    }

    const row = this.db.prepare('SELECT * FROM traces WHERE trace_id = ?').get(traceId) as any;
    if (!row) return null;
    return this._mapRowToTrace(row);
  }

  public listTraces(filter?: {
    tenantId?: string;
    sessionId?: string;
    limit?: number;
  }): Trace[] {
    let sql = 'SELECT * FROM traces WHERE 1=1';
    const params: any[] = [];

    if (filter?.tenantId) {
      sql += ' AND tenant_id = ?';
      params.push(filter.tenantId);
    }
    if (filter?.sessionId) {
      sql += ' AND session_id = ?';
      params.push(filter.sessionId);
    }

    sql += ' ORDER BY start_time DESC';
    if (filter?.limit) {
      sql += ' LIMIT ?';
      params.push(filter.limit);
    }

    const rows = this.db.prepare(sql).all(...params) as any[];
    return rows.map((r) => this._mapRowToTrace(r));
  }

  /**
   * Export trace in Langfuse ingestion format
   */
  public exportLangfuse(traceId: string): Record<string, any> | null {
    const trace = this.getTrace(traceId);
    if (!trace) return null;

    return {
      id: trace.traceId,
      name: trace.rootSpanName,
      userId: trace.tenantId,
      sessionId: trace.sessionId,
      timestamp: new Date(trace.startTime).toISOString(),
      metadata: {
        jobId: trace.jobId,
        totalTokens: trace.totalTokens,
        estimatedCost: trace.estimatedCostUsd,
      },
      observations: trace.spans.map((span) => ({
        id: span.spanId,
        traceId: trace.traceId,
        parentObservationId: span.parentSpanId,
        type: span.type === 'llm' ? 'GENERATION' : 'SPAN',
        name: span.name,
        startTime: new Date(span.startTime).toISOString(),
        endTime: span.endTime ? new Date(span.endTime).toISOString() : undefined,
        metadata: span.attributes,
        statusMessage: span.errorMessage,
        level: span.status === 'error' ? 'ERROR' : 'DEFAULT',
      })),
    };
  }

  private _mapRowToTrace(row: any): Trace {
    return {
      traceId: row.trace_id,
      tenantId: row.tenant_id,
      sessionId: row.session_id,
      jobId: row.job_id || undefined,
      rootSpanName: row.root_span_name,
      startTime: row.start_time,
      endTime: row.end_time || undefined,
      durationMs: row.duration_ms || undefined,
      spans: JSON.parse(row.spans),
      totalTokens: row.total_tokens,
      estimatedCostUsd: row.estimated_cost_usd,
      status: row.status as 'running' | 'completed' | 'error',
    };
  }

  public close(): void {
    if (this._db) {
      try {
        this._db.close();
      } catch (_) {}
      this._db = null;
    }
  }
}

export default AgentTracer;

