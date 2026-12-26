// src/core/context/fact-ledger.ts
// Schema-driven, tool-agnostic Deterministic Working Fact Ledger (Plane 1 SSOT)
// Extracts durable entities and verified tool outcomes without hardcoding specific skills.

import { escapeXml } from '../../protocol/parser.js';
import {
  LEDGER_ID_FIELD_CANDIDATES as ID_FIELD_CANDIDATES,
  LEDGER_LABEL_FIELD_CANDIDATES as LABEL_FIELD_CANDIDATES,
  LEDGER_STATUS_FIELD_CANDIDATES as STATUS_FIELD_CANDIDATES,
  LEDGER_COLLECTION_FIELD_CANDIDATES as COLLECTION_FIELD_CANDIDATES,
  LEDGER_EXCLUDED_ATTR_FIELDS as EXCLUDED_ATTR_FIELDS,
  LEDGER_LIMITS,
} from '../seeds/index.js';
import type { Session, SessionLedger, LedgerEntity, LedgerAction } from 'types';

const { MAX_ENTITIES, MAX_ACTIONS, MAX_ENTITY_ATTRS } = LEDGER_LIMITS;

export interface RecordToolLedgerOptions {
  skill: string;
  skillName: string;
  args?: Record<string, any>;
  output?: string;
  summary?: string;
  success: boolean;
  iteration?: number;
  mutationHint?: 'upsert' | 'remove' | 'read';
}

function tryParseJsonPayload(raw?: string): any | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function firstScalar(record: Record<string, any>, candidates: string[]): string | undefined {
  for (const key of candidates) {
    const val = record[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number') return String(val);
  }
  return undefined;
}

function collectCompactAttributes(record: Record<string, any>): Record<string, string | number | boolean> {
  const attrs: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(record)) {
    if (count >= MAX_ENTITY_ATTRS) break;
    if (EXCLUDED_ATTR_FIELDS.has(k) || v === null || v === undefined) continue;
    if (typeof v === 'boolean' || typeof v === 'number') {
      attrs[k] = v;
      count++;
    } else if (typeof v === 'string') {
      const trimmed = v.trim();
      if (trimmed && trimmed.length <= 48) {
        attrs[k] = trimmed;
        count++;
      }
    }
  }
  return attrs;
}

function inferMutationKind(skillName: string, record: Record<string, any> | null, hint?: string): 'upsert' | 'remove' | 'read' {
  if (hint === 'remove' || hint === 'upsert' || hint === 'read') return hint;
  if (record && (record.cancelled === true || record.deleted === true || record.removed === true)) return 'remove';
  const statusVal = record ? firstScalar(record, STATUS_FIELD_CANDIDATES)?.toLowerCase() : '';
  if (statusVal === 'cancelled' || statusVal === 'deleted' || statusVal === 'removed') return 'remove';
  if (/^(?:remove|delete|cancel|unregister|clear|kill)/i.test(skillName)) return 'remove';
  if (/^(?:list|get|read|search|inspect|grep|fetch|check|status)/i.test(skillName)) return 'read';
  return 'upsert';
}

export class FactLedgerManager {
  ensureLedger(session: Session): SessionLedger {
    if (!session.context) session.context = {};
    const ctx = session.context as any;
    if (!ctx.ledger || typeof ctx.ledger !== 'object') {
      ctx.ledger = {
        entities: {},
        recentActions: [],
        pinnedFacts: [],
      };
    }
    if (!ctx.ledger.entities || typeof ctx.ledger.entities !== 'object') ctx.ledger.entities = {};
    if (!Array.isArray(ctx.ledger.recentActions)) ctx.ledger.recentActions = [];
    if (!Array.isArray(ctx.ledger.pinnedFacts)) ctx.ledger.pinnedFacts = [];
    return ctx.ledger as SessionLedger;
  }

  private _findExistingKey(ledger: SessionLedger, namespace: string, id?: string, label?: string, args?: Record<string, any>): string | null {
    const argLookup = args ? firstScalar(args, ['idOrName', ...ID_FIELD_CANDIDATES, ...LABEL_FIELD_CANDIDATES]) : undefined;
    const candidates = [id, label, argLookup].filter((v): v is string => Boolean(v));
    if (candidates.length === 0) return null;

    for (const [k, ent] of Object.entries(ledger.entities)) {
      if (ent.namespace !== namespace) continue;
      if (candidates.some((c) => c === ent.id || c === ent.label || k === `${namespace}:${c}`)) {
        return k;
      }
    }
    return null;
  }

  private _upsertEntityRecord(
    ledger: SessionLedger,
    namespace: string,
    skillName: string,
    record: Record<string, any>,
    args: Record<string, any>,
    turn: number,
    mutation: 'upsert' | 'remove' | 'read'
  ): string | undefined {
    const mergedSource = mutation === 'read' ? record : { ...args, ...record };
    const id = firstScalar(mergedSource, ID_FIELD_CANDIDATES);
    const label = firstScalar(mergedSource, LABEL_FIELD_CANDIDATES);
    const status = firstScalar(mergedSource, STATUS_FIELD_CANDIDATES);

    if (!id && !label) return undefined;

    const existingKey = this._findExistingKey(ledger, namespace, id, label, args);
    const canonicalKey = existingKey || `${namespace}:${id || label}`;
    const prev = ledger.entities[canonicalKey];
    const now = new Date().toISOString();

    const nextAttrs = collectCompactAttributes(record);
    const nextStatus = mutation === 'remove' ? 'removed' : (status || prev?.status || (mutation === 'upsert' ? 'active' : undefined));

    const updated: LedgerEntity = {
      key: canonicalKey,
      namespace,
      ...(id || prev?.id ? { id: id || prev?.id } : {}),
      ...(label || prev?.label ? { label: label || prev?.label } : {}),
      ...(nextStatus ? { status: nextStatus } : {}),
      attributes: { ...(prev?.attributes || {}), ...nextAttrs },
      lastTool: `${namespace}.${skillName}`,
      updatedTurn: turn,
      updatedAt: now,
    };

    ledger.entities[canonicalKey] = updated;
    this._pruneEntities(ledger);
    return updated.label || updated.id || canonicalKey;
  }

  private _pruneEntities(ledger: SessionLedger): void {
    const entries = Object.entries(ledger.entities);
    if (entries.length <= MAX_ENTITIES) return;
    entries.sort((a, b) => (a[1].updatedTurn || 0) - (b[1].updatedTurn || 0));
    const removeCount = entries.length - MAX_ENTITIES;
    for (let i = 0; i < removeCount; i++) {
      delete ledger.entities[entries[i][0]];
    }
  }

  recordToolExecution(session: Session, opts: RecordToolLedgerOptions): void {
    const ledger = this.ensureLedger(session);
    const turn = (session.history?.length || 0) + (opts.iteration ?? 0) + 1;
    const args = opts.args && typeof opts.args === 'object' ? opts.args : {};
    const parsed = tryParseJsonPayload(opts.output);

    let targetLabel: string | undefined;

    if (opts.success) {
      if (parsed && typeof parsed === 'object') {
        const listField = COLLECTION_FIELD_CANDIDATES.find((k) => Array.isArray(parsed[k]));
        const records: any[] = Array.isArray(parsed)
          ? parsed
          : listField
            ? parsed[listField]
            : [parsed];

        if (listField && records.length === 0 && typeof parsed.total === 'number' && parsed.total === 0) {
          // Verified empty collection state supersedes stale entity entries in this namespace? Keep history, record action.
        } else {
          for (const rec of records.slice(0, 5)) {
            if (!rec || typeof rec !== 'object') continue;
            const mutation = inferMutationKind(opts.skillName, rec, opts.mutationHint);
            const label = this._upsertEntityRecord(ledger, opts.skill, opts.skillName, rec, args, turn, mutation);
            if (label && !targetLabel) targetLabel = label;
          }
        }
      } else {
        const argEntity = firstScalar(args, [
          'idOrName',
          ...ID_FIELD_CANDIDATES,
          ...LABEL_FIELD_CANDIDATES,
          'command',
          'target',
          'url',
          'query',
          'filePath',
        ]);
        if (argEntity) {
          const mutation = inferMutationKind(opts.skillName, null, opts.mutationHint);
          targetLabel = this._upsertEntityRecord(
            ledger,
            opts.skill,
            opts.skillName,
            { [LABEL_FIELD_CANDIDATES[0]]: argEntity.slice(0, 80) },
            args,
            turn,
            mutation
          );
        }
      }
    }

    const rawSummary = (opts.summary || opts.output || '').replace(/\s+/g, ' ').trim();
    const action: LedgerAction = {
      turn,
      tool: `${opts.skill}.${opts.skillName}`,
      ok: opts.success,
      ...(targetLabel ? { target: targetLabel } : {}),
      summary: rawSummary.slice(0, 110) || (opts.success ? 'OK' : 'FAIL'),
    };
    ledger.recentActions.push(action);
    if (ledger.recentActions.length > MAX_ACTIONS) {
      ledger.recentActions = ledger.recentActions.slice(-MAX_ACTIONS);
    }
  }

  /**
   * Returns recently active skill namespaces ranked by recency for entity-continuity routing.
   */
  getActiveNamespaces(session?: Partial<Session>, maxAgeTurns: number = 6): Array<{ namespace: string; weight: number }> {
    const ledger = (session?.context as any)?.ledger as SessionLedger | undefined;
    if (!ledger) return [];

    const currentTurn = (session?.history?.length || 0) + 1;
    const weights = new Map<string, number>();

    for (const ent of Object.values(ledger.entities || {})) {
      if (ent.status === 'removed') continue;
      const age = Math.max(0, currentTurn - (ent.updatedTurn || currentTurn));
      if (age <= maxAgeTurns) {
        const score = Math.max(0.5, 2.5 - age * 0.35);
        weights.set(ent.namespace, Math.max(weights.get(ent.namespace) || 0, score));
      }
    }

    const lastAction = ledger.recentActions?.[ledger.recentActions.length - 1];
    if (lastAction?.tool?.includes('.')) {
      const actionAge = Math.max(0, currentTurn - (lastAction.turn || currentTurn));
      if (actionAge <= Math.min(maxAgeTurns, 2)) {
        const ns = lastAction.tool.split('.')[0];
        weights.set(ns, Math.max(weights.get(ns) || 0, Math.max(0.5, 2.0 - actionAge * 0.6)));
      }
    }

    return Array.from(weights.entries())
      .map(([namespace, weight]) => ({ namespace, weight }))
      .sort((a, b) => b.weight - a.weight);
  }

  /**
   * Formats verified entities and recent actions into compact XML capped by maxChars.
   */
  buildXmlContext(
    session?: Partial<Session>,
    maxChars: number = 900,
    options: { omitLastAction?: boolean } = {}
  ): string {
    const ledger = (session?.context as any)?.ledger as SessionLedger | undefined;
    if (!ledger) return '';

    const entities = Object.values(ledger.entities || {})
      .filter((e) => e.status !== 'removed')
      .sort((a, b) => (b.updatedTurn || 0) - (a.updatedTurn || 0))
      .slice(0, 6);
    const rawActions = (ledger.recentActions || []).slice(-3);
    const actions = options.omitLastAction && rawActions.length > 0 ? rawActions.slice(0, -1) : rawActions;

    if (entities.length === 0 && actions.length === 0 && (!ledger.pinnedFacts || ledger.pinnedFacts.length === 0)) {
      return '';
    }

    const lines = ['  <verified_state>'];
    for (const ent of entities) {
      const attrStr = Object.entries(ent.attributes || {})
        .map(([k, v]) => `${escapeXml(k)}="${escapeXml(String(v))}"`)
        .join(' ');
      const line = `    <entity ns="${escapeXml(ent.namespace)}"${ent.id ? ` id="${escapeXml(ent.id)}"` : ''}${ent.label ? ` name="${escapeXml(ent.label)}"` : ''}${ent.status ? ` status="${escapeXml(ent.status)}"` : ''}${attrStr ? ` ${attrStr}` : ''} />`;
      if (lines.join('\n').length + line.length + 25 > maxChars) break;
      lines.push(line);
    }

    for (const act of actions) {
      const line = `    <action tool="${escapeXml(act.tool)}" ok="${act.ok}"${act.target ? ` target="${escapeXml(act.target)}"` : ''}>${escapeXml(act.summary)}</action>`;
      if (lines.join('\n').length + line.length + 25 > maxChars) break;
      lines.push(line);
    }

    lines.push('  </verified_state>');
    return lines.length > 2 ? lines.join('\n') : '';
  }
}

export const factLedger = new FactLedgerManager();
export default factLedger;
