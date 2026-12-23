// src/core/seeds/runtime-constants.ts
// Single Source of Truth for operational defaults, limits, lookup tables, and security constants
// Side-effect free: contains only pure constants & types to avoid circular dependencies.

export interface BudgetConfigConstants {
  defaultContextWindow: number;
  hardwareBudgetRatio: number;
  tierSoftBudgets: {
    tier1: number;
    tier2: number;
    tier3: number;
    default: number;
    local: number;
  };
  compactionThresholds: {
    level1: number;
    level2: number;
    level3: number;
    level4: number;
  };
  limits: {
    l1MinObservationLength: number;
    l2PreserveTurns: number;
    l3FindingsMin: number;
    l3ProcessedAssetsMax: number;
    autoDecayMinLength: number;
    tokenDivisors: {
      cjk: number;
      nonCjk: number;
    };
  };
  slotRatios: {
    static: number;
    anchor: number;
    memory: number;
    knowledge: number;
    history: number;
  };
}

// ── 1. Context Budget & Compaction Constants ─────────────────────────────────
export const DEFAULT_BUDGET_CONFIG: BudgetConfigConstants = {
  defaultContextWindow: 32768,
  hardwareBudgetRatio: 0.8,
  tierSoftBudgets: {
    tier1: 8000,
    tier2: 3500,
    tier3: 2000,
    default: 4000,
    local: 3500,
  },
  compactionThresholds: {
    level1: 100,
    level2: 115,
    level3: 130,
    level4: 150,
  },
  limits: {
    l1MinObservationLength: 200,
    l2PreserveTurns: 3,
    l3FindingsMin: 2,
    l3ProcessedAssetsMax: 10,
    autoDecayMinLength: 250,
    tokenDivisors: {
      cjk: 1.5,
      nonCjk: 4,
    },
  },
  slotRatios: {
    static: 0.25,
    anchor: 0.10,
    memory: 0.15,
    knowledge: 0.20,
    history: 0.30,
  },
};

export const EMERGENCY_NOTICE_MARKER =
  'Context window exceeded; earlier detailed turns were purged in emergency compaction';
export const EMERGENCY_NOTICE =
  '[Notice: Context window exceeded; earlier detailed turns were purged in emergency compaction. Continuing core objective.]';

// ── 2. FactLedger Schema Extraction Constants ────────────────────────────────
export const LEDGER_ID_FIELD_CANDIDATES = [
  'id', 'cronId', 'taskId', 'jobId', 'sessionId', 'interruptId', 'request_id',
];
export const LEDGER_LABEL_FIELD_CANDIDATES = [
  'name', 'cronName', 'title', 'filePath', 'dirPath', 'path', 'target', 'url', 'branch', 'query',
];
export const LEDGER_STATUS_FIELD_CANDIDATES = ['status', 'state'];
export const LEDGER_COLLECTION_FIELD_CANDIDATES = [
  'jobs', 'tasks', 'items', 'records', 'entries', 'results', 'files',
];
export const LEDGER_EXCLUDED_ATTR_FIELDS = new Set([
  ...LEDGER_ID_FIELD_CANDIDATES,
  ...LEDGER_LABEL_FIELD_CANDIDATES,
  ...LEDGER_STATUS_FIELD_CANDIDATES,
  'success', 'ok', 'error', 'message', 'output', 'summary', 'logs', 'metadata', 'prompt', 'raw',
]);
export const LEDGER_LIMITS = {
  MAX_ENTITIES: 12,
  MAX_ACTIONS: 6,
  MAX_ENTITY_ATTRS: 5,
} as const;

// ── 3. Engine Loop Guardrail Constants ───────────────────────────────────────
export const ENGINE_LOOP_DEFAULTS = {
  DEFAULT_MAX_ITERATIONS: 20,
  DEFAULT_MAX_SECURITY_BREACHES: 2,
  DEFAULT_MAX_XML_RETRIES: 5,
} as const;

// ── 4. Model & Pricing Defaults ──────────────────────────────────────────────
export const DEFAULT_MODEL_ID = 'gemma-4-26b';

export const DEFAULT_MODEL_STAGES = {
  planner: 'gemma-4-31b',
  worker: 'gemma-4-26b',
  verifier: 'gemma-4-31b',
};

export const DEFAULT_SPECIALIZED_MODELS = {
  image: 'gemma-4-31b',
  coding: 'gemma-4-31b',
  reasoning: 'gemma-4-31b',
  fast: 'gemma-4-26b',
  blender: 'gemma-4-26b',
};

export const DEFAULT_SAFETY_FALLBACK_CHAIN = ['gemini-3.8-flash', 'gemma-4-31b'];

export const FALLBACK_PRICING_PER_1M: Array<{ match: RegExp; input: number; output: number }> = [
  { match: /^(ollama|local)\/|^(ollama|local)-|gemma.*local/i, input: 0, output: 0 },
  { match: /:free$/i, input: 0, output: 0 },
  { match: /claude-3-5-haiku|claude-haiku/i, input: 0.8, output: 4.0 },
  { match: /claude-3-7-sonnet|claude-sonnet-4|claude-3-5-sonnet/i, input: 3.0, output: 15.0 },
  { match: /claude-opus-4|claude-3-opus/i, input: 15.0, output: 75.0 },
  { match: /gemini-2\.5-flash|gemini-2\.0-flash|gemini-flash/i, input: 0.15, output: 0.6 },
  { match: /gemini-2\.5-pro|gemini-pro/i, input: 1.25, output: 10.0 },
  { match: /gemma/i, input: 0.05, output: 0.1 },
  { match: /gpt-4o-mini|o4-mini|o3-mini/i, input: 0.15, output: 0.6 },
  { match: /gpt-4o|gpt-4\.1/i, input: 2.5, output: 10.0 },
  { match: /o3|o1/i, input: 10.0, output: 40.0 },
  { match: /deepseek/i, input: 0.27, output: 1.1 },
];

// ── 5. Tooling, Middleware, RBAC & Sandbox Constants ─────────────────────────
export const GLOBAL_TOOL_FALLBACK_ALIASES: Record<string, string[]> = {
  url: ['targetUrl', 'link', 'href'],
  targetUrl: ['url', 'link', 'href'],
  filePath: ['path', 'file', 'targetPath'],
  dirPath: ['path', 'dir', 'targetDir'],
  query: ['q', 'keyword', 'searchQuery'],
  command: ['cmd'],
  message: ['msg', 'text'],
};

export const RESERVED_FACADE_KEYS = new Set([
  'run', 'register', 'unregister', 'getFunctionMetadata', 'listSkills',
]);

export const HYDRATED_TOOL_TTL_TURNS = 2;

export const READONLY_PULL_TOOLS = new Set([
  'skill.getSkillAsync',
  'skill.listSkillsAsync',
  'skill.hydrateToolsAsync',
  'skill.readSkillReferenceAsync',
  'skill.validateSkillAsync',
  'memory.recallAsync',
  'memory.recallDomainGuidanceAsync',
  'memory.searchHistoryAsync',
  'memory.recallChronicleAsync',
  'memory.listAsync',
]);

export const ALLOWED_SKILL_SCRIPT_EXTS = new Set(['.py', '.js', '.ts', '.sh', '.ps1']);

export const MUTATING_TOOL_OPERATIONS = new Set([
  'file.writeFileAsync',
  'file.appendFileAsync',
  'file.deleteFileAsync',
  'file.deleteDirAsync',
  'file.copyFileAsync',
  'file.moveFileAsync',
  'editor.replaceInFileAsync',
  'editor.replaceLinesAsync',
  'editor.writeScratchAsync',
  'web.downloadFileAsync',
  'skill.updateSkillAsync',
  'skill.patchSkillAsync',
]);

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

export const SANDBOX_DEFAULT_PASSTHROUGH = [
  'PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'OS', 'TEMP', 'TMP',
  'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH',
  'LOCALAPPDATA', 'APPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'ProgramFiles', 'ProgramFiles(x86)', 'PROGRAMDATA', 'ProgramData',
  'HOME', 'USER', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'DISPLAY', 'WAYLAND_DISPLAY',
  'LANG', 'LC_ALL', 'NODE_ENV', 'SHELL', 'COMSPEC', 'PATHEXT',
];

export const SANDBOX_DEFAULT_BLOCKED_PATTERNS = [
  '*KEY*', '*TOKEN*', '*SECRET*', '*PASSWORD*', '*AUTH*', '*CREDENTIAL*', '*PRIVATE*', '*CERT*',
];

// ── 6. Scheduling & Gateway Constants ────────────────────────────────────────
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
