// src/kernel/constants.ts
// Pure Layer-0 constants shared by infra, guards, and core (zero upward imports)

export const RBAC_ADMIN_ONLY_COMMANDS = new Set([
  '/env',
  '/setup',
  '/key',
  '/mcp',
  '/budget',
  '/sandbox',
  '/approve',
  '/rewind',
  '/undo',
  '/rollback',
  '/yolo',
  '/workspace',
  '/cd',
  '/desktop',
  '/cu',
  '/remote',
  '/skill-install',
  '/plugin',
  '/plugins',
  '/config',
  '/model',
  '/update',
]);

export const CRON_ALIASES: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
};

export const CRON_WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};
