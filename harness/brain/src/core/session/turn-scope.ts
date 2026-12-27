// src/core/session/turn-scope.ts
// Strongly-typed ephemeral per-turn state backed by WeakMap<Session, TurnEphemeralState>.
// Provides transition-safe compatibility accessors so external callers setting legacy
// session.context._* fields keep working while core engine paths use TurnScope as SSOT.

import type { EngineMediaAttachment } from 'types';

export interface TurnVisionImage {
  mimeType: string;
  base64: string;
  label?: string;
  desktopObservation?: boolean;
}

export type TurnOutboundAttachment = EngineMediaAttachment;

export interface TurnInterruptSnapshot {
  desktopActive: boolean;
  visionImagesCount: number;
}

export interface TurnEphemeralState {
  abortSignal?: AbortSignal;
  visionImages: TurnVisionImage[];
  outboundAttachments: TurnOutboundAttachment[];
  desktopActive: boolean;
  memoryRecall?: any[];
  crossChannelLines?: any[];
  lastTurnFailed: boolean;
  lastApprovedToolSig?: string;
  userTurnIndex: number;
  role?: string;
}

export const EPHEMERAL_CONTEXT_KEYS = [
  '_pendingVisionImages',
  '_turnOutboundAttachments',
  '_turnMemoryRecall',
  '_turnCrossChannelLines',
  '_desktopActive',
  '_lastApprovedToolSig',
  '_activeAbortSignal',
  '_turnSystem',
  '_turnRole',
  'context_layer',
  'taskContext',
] as const;

const _scopes = new WeakMap<object, TurnEphemeralState>();

function createEmptyScope(): TurnEphemeralState {
  return {
    visionImages: [],
    outboundAttachments: [],
    desktopActive: false,
    lastTurnFailed: false,
    userTurnIndex: 0,
  };
}

function ensureContext(session: any): Record<string, any> | null {
  if (!session || typeof session !== 'object') return null;
  if (!session.context || typeof session.context !== 'object') {
    session.context = {};
  }
  return session.context;
}

export function getTurnScope(session: any): TurnEphemeralState {
  if (!session || typeof session !== 'object') return createEmptyScope();
  let scope = _scopes.get(session);
  if (!scope) {
    scope = createEmptyScope();
    _scopes.set(session, scope);
  }
  return scope;
}

export function setActiveAbortSignal(session: any, signal: AbortSignal | undefined): void {
  const scope = getTurnScope(session);
  scope.abortSignal = signal;
  const ctx = ensureContext(session);
  if (!ctx) return;
  if (signal) ctx._activeAbortSignal = signal;
  else delete ctx._activeAbortSignal;
}

export function getActiveAbortSignal(session: any): AbortSignal | undefined {
  const scope = getTurnScope(session);
  return scope.abortSignal ?? (session?.context as any)?._activeAbortSignal;
}

export function setDesktopActive(session: any, active: boolean): void {
  const scope = getTurnScope(session);
  scope.desktopActive = Boolean(active);
  const ctx = ensureContext(session);
  if (!ctx) return;
  if (active) ctx._desktopActive = true;
  else delete ctx._desktopActive;
}

export function isDesktopActive(session: any): boolean {
  const scope = getTurnScope(session);
  return Boolean(scope.desktopActive || session?.context?._desktopActive);
}

export function getPendingVisionImages(session: any): TurnVisionImage[] {
  const ctxImgs = session?.context?._pendingVisionImages;
  if (Array.isArray(ctxImgs)) {
    const scope = getTurnScope(session);
    scope.visionImages = ctxImgs;
    return ctxImgs;
  }
  return getTurnScope(session).visionImages;
}

export function setPendingVisionImages(session: any, images: TurnVisionImage[]): void {
  const capped = Array.isArray(images) ? images.slice(-2) : [];
  const scope = getTurnScope(session);
  scope.visionImages = capped;
  const ctx = ensureContext(session);
  if (!ctx) return;
  if (capped.length > 0) ctx._pendingVisionImages = capped;
  else delete ctx._pendingVisionImages;
}

export function getOutboundAttachments(session: any): TurnOutboundAttachment[] {
  const ctxAtts = session?.context?._turnOutboundAttachments;
  if (Array.isArray(ctxAtts)) {
    const scope = getTurnScope(session);
    scope.outboundAttachments = ctxAtts;
    return ctxAtts;
  }
  return getTurnScope(session).outboundAttachments;
}

export function setOutboundAttachments(session: any, attachments: TurnOutboundAttachment[]): void {
  const list = Array.isArray(attachments) ? attachments : [];
  const scope = getTurnScope(session);
  scope.outboundAttachments = list;
  const ctx = ensureContext(session);
  if (!ctx) return;
  if (list.length > 0) ctx._turnOutboundAttachments = list;
  else delete ctx._turnOutboundAttachments;
}

export function setLastTurnFailed(session: any, failed: boolean): void {
  const scope = getTurnScope(session);
  scope.lastTurnFailed = Boolean(failed);
  const ctx = ensureContext(session);
  if (ctx) ctx._lastTurnFailed = Boolean(failed);
}

export function wasLastTurnFailed(session: any): boolean {
  const scope = getTurnScope(session);
  return Boolean(scope.lastTurnFailed || session?.context?._lastTurnFailed);
}

export function consumeLastApprovedToolSig(session: any): string {
  const scope = getTurnScope(session);
  const sig =
    typeof scope.lastApprovedToolSig === 'string' && scope.lastApprovedToolSig
      ? scope.lastApprovedToolSig
      : typeof session?.context?._lastApprovedToolSig === 'string'
        ? session.context._lastApprovedToolSig
        : '';
  scope.lastApprovedToolSig = undefined;
  if (session?.context && '_lastApprovedToolSig' in session.context) {
    delete session.context._lastApprovedToolSig;
  }
  return sig;
}

export function setLastApprovedToolSig(session: any, sig: string | undefined): void {
  const scope = getTurnScope(session);
  scope.lastApprovedToolSig = sig;
  const ctx = ensureContext(session);
  if (!ctx) return;
  if (sig) ctx._lastApprovedToolSig = sig;
  else delete ctx._lastApprovedToolSig;
}

export function setTurnMemoryContext(
  session: any,
  atoms: any[] | undefined,
  crossChannelLines: any[] | undefined
): void {
  const scope = getTurnScope(session);
  scope.memoryRecall = atoms;
  scope.crossChannelLines = crossChannelLines;
  const ctx = ensureContext(session);
  if (!ctx) return;
  if (atoms !== undefined) ctx._turnMemoryRecall = atoms;
  else delete ctx._turnMemoryRecall;
  if (crossChannelLines !== undefined) ctx._turnCrossChannelLines = crossChannelLines;
  else delete ctx._turnCrossChannelLines;
}

export function clearTurnMemoryContext(session: any): void {
  setTurnMemoryContext(session, undefined, undefined);
}

export function setTurnRole(session: any, role: string | undefined): void {
  const scope = getTurnScope(session);
  scope.role = role;
  const ctx = ensureContext(session);
  if (!ctx) return;
  if (role) ctx._turnRole = role;
  else delete ctx._turnRole;
}

export function getTurnRole(session: any): string | undefined {
  const scope = getTurnScope(session);
  return scope.role ?? (session?.context as any)?._turnRole;
}

export function snapshotInterruptState(session: any): TurnInterruptSnapshot {
  return {
    desktopActive: isDesktopActive(session),
    visionImagesCount: getPendingVisionImages(session).length,
  };
}

export function restoreInterruptState(session: any, snapshot?: Partial<TurnInterruptSnapshot> | null): void {
  if (!snapshot) return;
  if (snapshot.desktopActive) {
    setDesktopActive(session, true);
  }
}

export function resetTurnEphemeral(
  session: any,
  opts: { preserveForInterrupt?: boolean; preserveLastTurnFailed?: boolean } = {}
): void {
  const scope = getTurnScope(session);
  scope.visionImages = [];
  scope.outboundAttachments = [];
  scope.lastApprovedToolSig = undefined;
  scope.memoryRecall = undefined;
  scope.crossChannelLines = undefined;
  scope.role = undefined;
  if (!opts.preserveForInterrupt) {
    scope.desktopActive = false;
  }
  if (!opts.preserveLastTurnFailed) {
    scope.lastTurnFailed = false;
  }

  const ctx = session?.context;
  if (ctx && typeof ctx === 'object') {
    delete ctx._pendingVisionImages;
    delete ctx._turnOutboundAttachments;
    delete ctx._lastApprovedToolSig;
    delete ctx._turnMemoryRecall;
    delete ctx._turnCrossChannelLines;
    delete ctx._turnRole;
    if (!opts.preserveForInterrupt) {
      delete ctx._desktopActive;
    }
    if (!opts.preserveLastTurnFailed) {
      delete ctx._lastTurnFailed;
    }
  }
}

export function stripEphemeralContextKeys<T extends Record<string, any>>(context: T): Record<string, any> {
  const cleaned: Record<string, any> = { ...context };
  for (const key of EPHEMERAL_CONTEXT_KEYS) {
    delete cleaned[key];
  }
  return cleaned;
}
