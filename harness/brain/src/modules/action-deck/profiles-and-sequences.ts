// src/modules/action-deck/profiles-and-sequences.ts
// Profile/tile layout CRUD and multi-step sequence CRUD + execution helpers for ActionDeckService.

import crypto from 'node:crypto';
import type { ActionDeckStore } from '../../infra/action-deck/store.js';
import type {
  DeckErrorCode,
  DeckEventPayload,
  DeckInvocationRecord,
  DeckInvokeRequest,
  DeckPrincipal,
  DeckProfile,
  DeckRole,
  DeckSequenceDefinition,
  DeckSequenceRunResult,
  DeckSequenceStep,
  DeckSequenceStepResult,
  SaveDeckProfileInput,
  SaveDeckSequenceInput,
} from '../../kernel/contracts/action-deck.js';
import { SLUG_REGEX, type DeckOpResult } from './ticket-helpers.js';

export interface ProfileSequenceDeps {
  store: ActionDeckStore;
  resolveEffectiveRole: (
    principal: DeckPrincipal,
    actionId?: string
  ) =>
    | { ok: true; role: DeckRole; ownerId: string; bindingId?: string }
    | { ok: false; errorCode: DeckErrorCode; message: string };
  requireAdminPrincipal: (
    principal: DeckPrincipal
  ) => { ok: true; ownerId: string } | { ok: false; errorCode: DeckErrorCode; message: string };
  safeAudit: (principal: DeckPrincipal, action: string, decision: 'allow' | 'deny', reason: string) => void;
  emitEvent: (event: DeckEventPayload) => void;
  invoke: (principal: DeckPrincipal, request: DeckInvokeRequest) => Promise<DeckOpResult<DeckInvocationRecord>>;
}

export function listProfilesOp(deps: ProfileSequenceDeps, principal: DeckPrincipal): DeckOpResult<DeckProfile[]> {
  const auth = deps.resolveEffectiveRole(principal);
  if (!auth.ok) return auth;
  const profiles = deps.store.listProfiles(
    auth.role === 'owner' || auth.role === 'admin' ? undefined : auth.ownerId
  );
  return { ok: true, data: profiles };
}

export function getProfileOp(
  deps: ProfileSequenceDeps,
  principal: DeckPrincipal,
  profileId: string
): DeckOpResult<DeckProfile> {
  const auth = deps.resolveEffectiveRole(principal);
  if (!auth.ok) return auth;
  const profile = deps.store.getProfile(String(profileId || '').trim());
  if (!profile) {
    return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Profile not found: ${profileId}` };
  }
  if (auth.role !== 'owner' && auth.role !== 'admin' && profile.ownerId !== auth.ownerId) {
    return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Not permitted to access this profile.' };
  }
  return { ok: true, data: profile };
}

export function saveProfileOp(
  deps: ProfileSequenceDeps,
  principal: DeckPrincipal,
  input: SaveDeckProfileInput
): DeckOpResult<DeckProfile> {
  const admin = deps.requireAdminPrincipal(principal);
  if (!admin.ok) {
    deps.safeAudit(principal, 'profile:save', 'deny', admin.message);
    return admin;
  }

  const id = String(input?.id || '').trim().toLowerCase();
  if (!SLUG_REGEX.test(id)) {
    return {
      ok: false,
      errorCode: 'INVALID_INPUT',
      message: 'Profile id must be 2–64 chars of lowercase alphanumeric, dot, underscore, or hyphen.',
    };
  }

  const label = String(input?.label || '').trim().slice(0, 80);
  if (!label) {
    return { ok: false, errorCode: 'INVALID_INPUT', message: 'Profile label is required.' };
  }

  if (!Array.isArray(input?.tiles) || input.tiles.length > 64) {
    return { ok: false, errorCode: 'INVALID_INPUT', message: 'Profile tiles must be an array of at most 64 items.' };
  }

  const occupiedCells = new Set<string>();
  const normalizedTiles: Array<{ id: string; actionId: string; actionRevision: number; row: number; col: number }> = [];
  for (let i = 0; i < input.tiles.length; i += 1) {
    const rawTile = input.tiles[i];
    const action = deps.store.getActionByIdOrSlug(String(rawTile?.actionId || '').trim());
    if (!action) {
      return {
        ok: false,
        errorCode: 'ACTION_NOT_FOUND',
        message: `Tile #${i + 1} references unknown action '${rawTile?.actionId}'.`,
      };
    }
    if (action.state === 'revoked') {
      return {
        ok: false,
        errorCode: 'ACTION_REVOKED',
        message: `Tile #${i + 1} references revoked action '${action.slug}'.`,
      };
    }
    const row = Number(rawTile?.row);
    const col = Number(rawTile?.col);
    if (!Number.isInteger(row) || row < 0 || row > 32 || !Number.isInteger(col) || col < 0 || col > 12) {
      return {
        ok: false,
        errorCode: 'INVALID_INPUT',
        message: `Tile #${i + 1} has invalid grid coordinates (row=${rawTile?.row}, col=${rawTile?.col}).`,
      };
    }
    const cellKey = `${row}:${col}`;
    if (occupiedCells.has(cellKey)) {
      return {
        ok: false,
        errorCode: 'INVALID_INPUT',
        message: `Duplicate tile coordinates (${row}, ${col}) in profile '${id}'.`,
      };
    }
    occupiedCells.add(cellKey);
    normalizedTiles.push({
      id: String(rawTile?.id || `tile_${crypto.randomBytes(4).toString('hex')}`).trim(),
      actionId: action.id,
      actionRevision: rawTile?.actionRevision !== undefined ? Number(rawTile.actionRevision) : action.revision,
      row,
      col,
    });
  }

  try {
    const saved = deps.store.upsertProfile({
      id,
      ownerId: admin.ownerId,
      label,
      expectedRevision: input.expectedRevision,
      tiles: normalizedTiles,
    });
    deps.safeAudit(principal, `profile:save:${saved.id}`, 'allow', `Saved profile ${saved.id} rev=${saved.revision} tiles=${saved.tiles.length}`);
    deps.emitEvent({ type: 'profile_updated', timestamp: new Date().toISOString(), profile: saved });
    return { ok: true, data: saved };
  } catch (err: any) {
    const code: DeckErrorCode = err?.code || 'INVALID_INPUT';
    return { ok: false, errorCode: code, message: err?.message || 'Failed to save profile.' };
  }
}

export function deleteProfileOp(
  deps: ProfileSequenceDeps,
  principal: DeckPrincipal,
  profileId: string
): DeckOpResult<{ deleted: boolean }> {
  const admin = deps.requireAdminPrincipal(principal);
  if (!admin.ok) return admin;
  const id = String(profileId || '').trim();
  const deleted = deps.store.deleteProfile(id);
  if (deleted) {
    deps.safeAudit(principal, `profile:delete:${id}`, 'allow', `Deleted profile ${id}`);
    deps.emitEvent({ type: 'profile_deleted', timestamp: new Date().toISOString(), profileId: id });
  }
  return { ok: true, data: { deleted } };
}

export function listSequencesOp(
  deps: ProfileSequenceDeps,
  principal: DeckPrincipal
): DeckOpResult<DeckSequenceDefinition[]> {
  const auth = deps.resolveEffectiveRole(principal);
  if (!auth.ok) return auth;
  const sequences = deps.store.listSequences(
    auth.role === 'owner' || auth.role === 'admin' ? undefined : auth.ownerId
  );
  return { ok: true, data: sequences };
}

export function getSequenceOp(
  deps: ProfileSequenceDeps,
  principal: DeckPrincipal,
  sequenceId: string
): DeckOpResult<DeckSequenceDefinition> {
  const auth = deps.resolveEffectiveRole(principal);
  if (!auth.ok) return auth;
  const seq = deps.store.getSequence(String(sequenceId || '').trim());
  if (!seq) {
    return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Sequence not found: ${sequenceId}` };
  }
  if (auth.role !== 'owner' && auth.role !== 'admin' && seq.ownerId !== auth.ownerId) {
    return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Not permitted to access this sequence.' };
  }
  return { ok: true, data: seq };
}

export function saveSequenceOp(
  deps: ProfileSequenceDeps,
  principal: DeckPrincipal,
  input: SaveDeckSequenceInput
): DeckOpResult<DeckSequenceDefinition> {
  const admin = deps.requireAdminPrincipal(principal);
  if (!admin.ok) {
    deps.safeAudit(principal, 'sequence:save', 'deny', admin.message);
    return admin;
  }

  const id = String(input?.id || '').trim().toLowerCase();
  if (!SLUG_REGEX.test(id)) {
    return {
      ok: false,
      errorCode: 'INVALID_INPUT',
      message: 'Sequence id must be 2–64 chars of lowercase alphanumeric, dot, underscore, or hyphen.',
    };
  }

  const label = String(input?.label || '').trim().slice(0, 80);
  if (!label) {
    return { ok: false, errorCode: 'INVALID_INPUT', message: 'Sequence label is required.' };
  }

  if (!Array.isArray(input?.steps) || input.steps.length === 0 || input.steps.length > 20) {
    return { ok: false, errorCode: 'INVALID_INPUT', message: 'Sequence steps must be a non-empty array of at most 20 items.' };
  }

  const normalizedSteps: DeckSequenceStep[] = [];
  for (let i = 0; i < input.steps.length; i += 1) {
    const rawStep = input.steps[i];
    const action = deps.store.getActionByIdOrSlug(String(rawStep?.actionId || '').trim());
    if (!action) {
      return {
        ok: false,
        errorCode: 'ACTION_NOT_FOUND',
        message: `Step #${i + 1} references unknown action '${rawStep?.actionId}'.`,
      };
    }
    if (action.state === 'revoked') {
      return {
        ok: false,
        errorCode: 'ACTION_REVOKED',
        message: `Step #${i + 1} references revoked action '${action.slug}'.`,
      };
    }
    normalizedSteps.push({
      actionId: action.id,
      ...(rawStep?.actionRevision !== undefined ? { actionRevision: Number(rawStep.actionRevision) } : {}),
      ...(typeof rawStep?.label === 'string' && rawStep.label.trim() ? { label: rawStep.label.trim().slice(0, 80) } : {}),
      ...(rawStep?.continueOnError === true ? { continueOnError: true } : {}),
    });
  }

  const description = typeof input?.description === 'string' && input.description.trim()
    ? input.description.trim().slice(0, 240)
    : undefined;

  try {
    const saved = deps.store.upsertSequence({
      id,
      ownerId: admin.ownerId,
      label,
      description,
      expectedRevision: input.expectedRevision,
      steps: normalizedSteps,
    });
    deps.safeAudit(principal, `sequence:save:${saved.id}`, 'allow', `Saved sequence ${saved.id} rev=${saved.revision} steps=${saved.steps.length}`);
    deps.emitEvent({ type: 'sequence_updated', timestamp: new Date().toISOString(), sequence: saved });
    return { ok: true, data: saved };
  } catch (err: any) {
    const code: DeckErrorCode = err?.code || 'INVALID_INPUT';
    return { ok: false, errorCode: code, message: err?.message || 'Failed to save sequence.' };
  }
}

export function deleteSequenceOp(
  deps: ProfileSequenceDeps,
  principal: DeckPrincipal,
  sequenceId: string
): DeckOpResult<{ deleted: boolean }> {
  const admin = deps.requireAdminPrincipal(principal);
  if (!admin.ok) return admin;
  const id = String(sequenceId || '').trim();
  const deleted = deps.store.deleteSequence(id);
  if (deleted) {
    deps.safeAudit(principal, `sequence:delete:${id}`, 'allow', `Deleted sequence ${id}`);
    deps.emitEvent({ type: 'sequence_deleted', timestamp: new Date().toISOString(), sequenceId: id });
  }
  return { ok: true, data: { deleted } };
}

export async function runSequenceOp(
  deps: ProfileSequenceDeps,
  principal: DeckPrincipal,
  sequenceId: string,
  options?: {
    clientIdempotencyKey?: string;
    eventKey?: string;
    expectedRevision?: number;
  }
): Promise<DeckOpResult<DeckSequenceRunResult>> {
  const auth = deps.resolveEffectiveRole(principal);
  if (!auth.ok) {
    deps.safeAudit(principal, `sequence:run:${sequenceId}`, 'deny', auth.message);
    return auth;
  }
  const seq = deps.store.getSequence(String(sequenceId || '').trim());
  if (!seq) {
    return { ok: false, errorCode: 'ACTION_NOT_FOUND', message: `Sequence not found: ${sequenceId}` };
  }
  if (auth.role !== 'owner' && auth.role !== 'admin' && seq.ownerId !== auth.ownerId) {
    return { ok: false, errorCode: 'PERMISSION_DENIED', message: 'Not permitted to run this sequence.' };
  }
  if (options?.expectedRevision !== undefined && seq.revision !== options.expectedRevision) {
    return {
      ok: false,
      errorCode: 'REVISION_CONFLICT',
      message: `Sequence '${seq.id}' revision mismatch (expected ${options.expectedRevision}, current ${seq.revision}).`,
    };
  }

  const startedMs = Date.now();
  const stepResults: DeckSequenceStepResult[] = [];
  let finalStatus: DeckSequenceRunResult['status'] = 'succeeded';
  let pausedAtStepIndex: number | undefined;

  for (let i = 0; i < seq.steps.length; i += 1) {
    const step = seq.steps[i];
    const invRes = await deps.invoke(principal, {
      actionId: step.actionId,
      revision: step.actionRevision,
      clientIdempotencyKey: options?.clientIdempotencyKey ? `${options.clientIdempotencyKey}:step:${i}` : undefined,
      eventKey: options?.eventKey ? `${options.eventKey}:step:${i}` : undefined,
    });

    if (!invRes.ok) {
      stepResults.push({
        stepIndex: i,
        actionId: step.actionId,
        status: 'error',
        errorCode: invRes.errorCode,
        summary: invRes.message,
      });
      if (!step.continueOnError) {
        finalStatus = 'failed';
        break;
      }
      continue;
    }

    const rec = invRes.data;
    if (rec.status === 'awaiting_approval') {
      stepResults.push({
        stepIndex: i,
        actionId: step.actionId,
        status: 'awaiting_approval',
        invocationId: rec.invocationId,
        summary: rec.summary,
      });
      finalStatus = 'paused_for_approval';
      pausedAtStepIndex = i;
      break;
    }

    if (rec.status === 'uncertain') {
      stepResults.push({
        stepIndex: i,
        actionId: step.actionId,
        status: 'uncertain',
        invocationId: rec.invocationId,
        errorCode: rec.errorCode,
        summary: rec.summary,
      });
      finalStatus = 'uncertain';
      break;
    }

    if (rec.status === 'failed' || rec.status === 'rejected' || rec.status === 'cancelled') {
      stepResults.push({
        stepIndex: i,
        actionId: step.actionId,
        status: rec.status,
        invocationId: rec.invocationId,
        errorCode: rec.errorCode,
        summary: rec.summary,
      });
      if (!step.continueOnError) {
        finalStatus = 'failed';
        break;
      }
      continue;
    }

    stepResults.push({
      stepIndex: i,
      actionId: step.actionId,
      status: 'succeeded',
      invocationId: rec.invocationId,
      summary: rec.summary,
    });
  }

  const durationMs = Math.max(0, Date.now() - startedMs);
  deps.safeAudit(
    principal,
    `sequence:run:${seq.id}`,
    finalStatus === 'succeeded' || finalStatus === 'paused_for_approval' ? 'allow' : 'deny',
    `Sequence ${seq.id} rev=${seq.revision} -> ${finalStatus} (${stepResults.length}/${seq.steps.length} steps, ${durationMs}ms)`
  );

  return {
    ok: true,
    data: {
      sequenceId: seq.id,
      sequenceRevision: seq.revision,
      status: finalStatus,
      ...(pausedAtStepIndex !== undefined ? { pausedAtStepIndex } : {}),
      steps: stepResults,
      durationMs,
    },
  };
}
