// apps/yongyeon/src/mods/errors.js
// [Zone B] Structured Mod Platform error codes and ModError class (RFC v0.3 §6.1).

export const MOD_ERROR_CODES = Object.freeze({
  ERR_MOD_SCHEMA: 'ERR_MOD_SCHEMA',
  ERR_MOD_ZIP_SLIP: 'ERR_MOD_ZIP_SLIP',
  ERR_MOD_BUDGET_EXCEEDED: 'ERR_MOD_BUDGET_EXCEEDED',
  ERR_MOD_FORBIDDEN_EXT: 'ERR_MOD_FORBIDDEN_EXT',
  ERR_MOD_ASSET_INVALID: 'ERR_MOD_ASSET_INVALID',
  ERR_MOD_DIGEST_MISMATCH: 'ERR_MOD_DIGEST_MISMATCH',
  ERR_MOD_CAPABILITY_DENIED: 'ERR_MOD_CAPABILITY_DENIED',
  ERR_MOD_CORE_OVERRIDE: 'ERR_MOD_CORE_OVERRIDE',
  ERR_MOD_DEP_INVALID: 'ERR_MOD_DEP_INVALID',
  ERR_MOD_QUEST_FSM: 'ERR_MOD_QUEST_FSM',
  ERR_MOD_SEQ_CONFLICT: 'ERR_MOD_SEQ_CONFLICT',
  ERR_MOD_ENTITLEMENT_LOCKED: 'ERR_MOD_ENTITLEMENT_LOCKED',
  ERR_MOD_TICKET_EXPIRED: 'ERR_MOD_TICKET_EXPIRED',
  ERR_MOD_TICKET_INVALID: 'ERR_MOD_TICKET_INVALID',
  ERR_MOD_OFFLINE_UNAVAILABLE: 'ERR_MOD_OFFLINE_UNAVAILABLE',
});

export class ModError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = 'ModError';
    this.code = code || MOD_ERROR_CODES.ERR_MOD_SCHEMA;
    this.details = details;
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

export function createModError(code, message, details = null) {
  return new ModError(code, message, details);
}
