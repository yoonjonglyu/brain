// src/modules/dolls/event-classifier.ts
// Pure event source classifier for Doll turn:completed ingestion (D-05, T08).

import type { TurnCompletedPayload } from '../../kernel/events.js';

export type TurnEventSourceClass =
  | 'owner_interaction'
  | 'autonomous_doll'
  | 'background_task'
  | 'non_owner'
  | 'ignored';

const BACKGROUND_SESSION_RE = /^(assistant-|cron-|heartbeat-|doll-heartbeat-|bg-|subagent-)/i;

export function classifyTurnCompletedEvent(payload: TurnCompletedPayload | null | undefined): TurnEventSourceClass {
  if (!payload || payload.interrupted || payload.isAborted) {
    return 'ignored';
  }
  const ctx = payload.session?.context || {};
  if (ctx.unattendedDoll === true) {
    return 'autonomous_doll';
  }
  const sessionId = String(payload.sessionId || payload.session?.sessionId || '').trim();
  if (
    sessionId.startsWith('saas_') ||
    ctx.isBotEcho === true ||
    (ctx.audience && ctx.audience !== 'owner') ||
    (ctx.botRole && ctx.botRole !== 'owner')
  ) {
    return 'non_owner';
  }
  if (
    ctx.unattended === true ||
    ctx.isBackgroundTask === true ||
    BACKGROUND_SESSION_RE.test(sessionId)
  ) {
    return 'background_task';
  }
  return 'owner_interaction';
}
