// src/models/routing-profiles.ts
// Capability-Driven Dynamic Routing Profiles & 4-Role Model Assignment (Zero Hardcoded Model Presets)

import type { ModelCapabilities } from './capabilities.js';
import type { ModelPreset } from './presets.js';

export type RoutingStrategyId = 'balanced' | 'economy' | 'flagship' | 'local';

export interface RoutingConfig {
  strategy?: RoutingStrategyId | 'custom';
  autoSpecialized?: boolean;
}

export interface DynamicRoutingProfile {
  id: RoutingStrategyId;
  aliases: string[];
  name: string;
  desc: string;
  defaultModel: string;
  stages: {
    planner: string;
    worker: string;
    verifier: string;
  };
  specialized: {
    image: string;
    coding: string;
    reasoning: string;
    fast: string;
    blender: string;
  };
  rationale: Record<'strong' | 'work' | 'fast' | 'vision', string>;
  poolSize: number;
  configuredPool: boolean;
}

export interface RoutingResolverInput {
  modelSettings: Record<string, Record<string, any>>;
  endpoints: Record<string, any>;
  defaultModelId: string;
  isEndpointConfigured: (modelId: string, includeLocal: boolean) => boolean;
  isLocalInstalled: (modelName?: string) => boolean;
  getCapabilities: (modelId: string) => ModelCapabilities;
  getCombinedCost: (modelId: string) => number;
  isModelEligible?: (modelId: string) => boolean;
  getTrustTier?: (modelId: string) => number;
}

interface CandidateEntry {
  id: string;
  settings: Record<string, any>;
  endpoint: string;
  isLocal: boolean;
  tier: number;
  contextWindow: number;
  cost: number;
  caps: ModelCapabilities;
}

function resolveEndpointKeyHint(
  epLower: string,
  epMeta?: Record<string, any>
): { apiKeyProvider: string | null; apiKeyEnv: string } {
  if (epLower === 'ollama' || epMeta?.type === 'ollama') {
    return { apiKeyProvider: null, apiKeyEnv: 'None (Local)' };
  }
  if (epLower === 'google' || epLower === 'gemini') {
    return { apiKeyProvider: 'gemini', apiKeyEnv: String(epMeta?.apiKeyConfig || 'GEMINI_API_KEY') };
  }
  if (epMeta?.apiKeyConfig) {
    return { apiKeyProvider: epLower, apiKeyEnv: String(epMeta.apiKeyConfig) };
  }
  return { apiKeyProvider: epLower || null, apiKeyEnv: epLower ? `${epLower.toUpperCase()}_API_KEY` : 'None' };
}

const STRATEGY_ALIASES: Record<string, RoutingStrategyId> = {
  balanced: 'balanced',
  balance: 'balanced',
  default: 'balanced',
  recommended: 'balanced',
  '1': 'balanced',
  economy: 'economy',
  eco: 'economy',
  speed: 'economy',
  fast: 'economy',
  budget: 'economy',
  cheap: 'economy',
  '2': 'economy',
  flagship: 'flagship',
  premium: 'flagship',
  pro: 'flagship',
  strong: 'flagship',
  best: 'flagship',
  '3': 'flagship',
  local: 'local',
  offline: 'local',
  ollama: 'local',
  '4': 'local',
};

export function normalizeRoutingStrategy(input: string | number): RoutingStrategyId | null {
  const key = String(input ?? '').trim().toLowerCase();
  return STRATEGY_ALIASES[key] || null;
}

function buildCandidates(input: RoutingResolverInput): CandidateEntry[] {
  const entries: CandidateEntry[] = [];
  for (const [id, settings] of Object.entries(input.modelSettings || {})) {
    if (!settings || typeof settings !== 'object') continue;
    if (settings.vendorStatus === 'deprecated') continue;
    const ep = String(settings.endpoint || settings.provider || '').trim();
    if (!ep) continue;
    const isLocal = ep.toLowerCase() === 'ollama' || settings.isLocal === true;
    const caps = input.getCapabilities(id);
    const tier = typeof settings.tier === 'number' ? settings.tier : 2;
    const contextWindow = typeof settings.contextWindow === 'number' && settings.contextWindow > 0
      ? settings.contextWindow
      : 128000;
    const cost = input.getCombinedCost(id);
    if (caps.kind && caps.kind !== 'chat') continue;
    if (input.isModelEligible && !input.isModelEligible(id)) continue;

    entries.push({
      id,
      settings,
      endpoint: ep,
      isLocal,
      tier,
      contextWindow,
      cost: Number.isFinite(cost) && cost >= 0 ? cost : Number.POSITIVE_INFINITY,
      caps,
    });
  }
  return entries;
}

function sortByLowestCost(a: CandidateEntry, b: CandidateEntry): number {
  if (a.cost !== b.cost) return a.cost - b.cost;
  if (b.contextWindow !== a.contextWindow) return b.contextWindow - a.contextWindow;
  if (a.tier !== b.tier) return a.tier - b.tier;
  return a.id.localeCompare(b.id);
}

function sortByHighestCapability(a: CandidateEntry, b: CandidateEntry): number {
  const classRank = (c: CandidateEntry) =>
    c.caps.capacityClass === 'flagship' ? 3 : c.caps.capacityClass === 'standard' ? 2 : 1;
  const rankDiff = classRank(b) - classRank(a);
  if (rankDiff !== 0) return rankDiff;
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (b.contextWindow !== a.contextWindow) return b.contextWindow - a.contextWindow;
  if (b.cost !== a.cost) return b.cost - a.cost;
  return a.id.localeCompare(b.id);
}

function sortTierOneCostEffective(a: CandidateEntry, b: CandidateEntry): number {
  if (a.tier !== b.tier) return a.tier - b.tier;
  if (a.cost !== b.cost) return a.cost - b.cost;
  if (b.contextWindow !== a.contextWindow) return b.contextWindow - a.contextWindow;
  return a.id.localeCompare(b.id);
}

function isSeverelyConstrainedRemote(c: CandidateEntry): boolean {
  return (
    !c.isLocal &&
    ((c.caps.tpmLimit !== null && c.caps.tpmLimit <= 32000) ||
      c.caps.supportsSystemInstruction === false)
  );
}

function resolveVisionFromPool(pool: CandidateEntry[], preferred: CandidateEntry, preferStrong: boolean): CandidateEntry {
  if (preferred.caps.supportsVision !== false) return preferred;
  const visionCapable = pool.filter((m) => m.caps.supportsVision !== false);
  if (visionCapable.length === 0) return preferred;
  const sorted = [...visionCapable].sort(preferStrong ? sortByHighestCapability : sortByLowestCost);
  return sorted[0] || preferred;
}

function resolveStrategyPool(
  strategy: RoutingStrategyId,
  allCandidates: CandidateEntry[],
  input: RoutingResolverInput
): { pool: CandidateEntry[]; configuredPool: boolean } {
  if (strategy === 'local') {
    const localAll = allCandidates.filter((m) => m.isLocal);
    const localVerified = localAll.filter((m) => input.isLocalInstalled(m.settings.modelName));
    if (localVerified.length > 0) return { pool: localVerified, configuredPool: true };
    if (localAll.length > 0) return { pool: localAll, configuredPool: false };
    return { pool: allCandidates, configuredPool: false };
  }

  const remoteAll = allCandidates.filter((m) => !m.isLocal);
  const remoteConfigured = remoteAll.filter((m) => input.isEndpointConfigured(m.id, false));
  if (remoteConfigured.length > 0) return { pool: remoteConfigured, configuredPool: true };
  if (remoteAll.length > 0) return { pool: remoteAll, configuredPool: false };
  return { pool: allCandidates, configuredPool: false };
}

function buildOneProfile(
  strategy: RoutingStrategyId,
  allCandidates: CandidateEntry[],
  input: RoutingResolverInput
): DynamicRoutingProfile {
  const { pool, configuredPool } = resolveStrategyPool(strategy, allCandidates, input);
  const fallbackId = pool[0]?.id || input.defaultModelId;
  const findById = (id?: string) => pool.find((m) => m.id === id);

  if (pool.length === 0) {
    return {
      id: strategy,
      aliases: strategy === 'economy' ? ['speed'] : strategy === 'flagship' ? ['premium'] : [],
      name: strategy,
      desc: 'No active non-deprecated models available',
      defaultModel: fallbackId,
      stages: { planner: fallbackId, worker: fallbackId, verifier: fallbackId },
      specialized: {
        image: fallbackId,
        coding: fallbackId,
        reasoning: fallbackId,
        fast: fallbackId,
        blender: fallbackId,
      },
      rationale: {
        strong: 'fallback default',
        work: 'fallback default',
        fast: 'fallback default',
        vision: 'fallback default',
      },
      poolSize: 0,
      configuredPool: false,
    };
  }

  const unconstrainedPool =
    strategy !== 'local' ? pool.filter((m) => !isSeverelyConstrainedRemote(m)) : pool;
  const effectivePool = unconstrainedPool.length > 0 ? unconstrainedPool : pool;

  const lowestCostAll = [...effectivePool].sort(sortByLowestCost);
  const tier2Pool = [...effectivePool.filter((m) => m.tier >= 2)].sort(sortByLowestCost);
  const tier1Pool = [...effectivePool.filter((m) => m.tier === 1)].sort(sortTierOneCostEffective);
  const highestCapPool = [...effectivePool].sort(sortByHighestCapability);

  const resolveVision = (preferred: CandidateEntry, preferStrong: boolean) => {
    if (preferred.caps.supportsVision !== false) return preferred;
    const fromEffective = effectivePool.filter((m) => m.caps.supportsVision !== false);
    if (fromEffective.length > 0) {
      return [...fromEffective].sort(preferStrong ? sortByHighestCapability : sortByLowestCost)[0] || preferred;
    }
    return resolveVisionFromPool(pool, preferred, preferStrong);
  };

  let strong: CandidateEntry;
  let work: CandidateEntry;
  let fast: CandidateEntry;
  let vision: CandidateEntry;
  let name: string;
  let desc: string;
  let aliases: string[] = [];

  if (strategy === 'economy') {
    aliases = ['speed', 'eco'];
    fast = tier2Pool[0] || lowestCostAll[0];
    work = fast;
    strong = fast;
    vision = resolveVision(fast, false);
    name = `Economy / Speed (${work.id})`;
    desc = `Lowest-cost high-speed active model across all stages (${work.id})`;
  } else if (strategy === 'flagship') {
    aliases = ['premium', 'pro'];
    strong = highestCapPool[0];
    const workCandidates = effectivePool.filter((m) => m.id !== strong.id && m.caps.capacityClass !== 'compact');
    work = workCandidates.sort(sortByHighestCapability)[0] || tier2Pool[0] || strong;
    fast = tier2Pool[0] || lowestCostAll[0];
    vision = resolveVision(strong, true);
    name = `Flagship / High-Capability (${strong.id})`;
    desc = `Strongest reasoning (${strong.id}) + capable worker (${work.id})`;
  } else if (strategy === 'local') {
    aliases = ['offline'];
    strong = tier1Pool[0] || highestCapPool[0];
    const localDefault = findById(input.defaultModelId);
    work = (localDefault && localDefault.tier >= 2 ? localDefault : tier2Pool[0]) || lowestCostAll[0];
    fast = tier2Pool[0] || work;
    vision = resolveVision(strong, true);
    name = `Local Offline (${work.id})`;
    desc = `Zero-key local models (${strong.id} / ${work.id})`;
  } else {
    // balanced
    const curDefault = effectivePool.find((m) => m.id === input.defaultModelId);
    const preferredEp = curDefault?.endpoint;
    const sameEpTier2 = preferredEp ? tier2Pool.filter((m) => m.endpoint === preferredEp) : [];
    work = (curDefault && curDefault.tier >= 2 ? curDefault : sameEpTier2[0] || tier2Pool[0] || curDefault || lowestCostAll[0]);

    const workEpTier1 = tier1Pool.filter((m) => m.endpoint === work.endpoint);
    const workEpLargest = [...effectivePool.filter((m) => m.endpoint === work.endpoint && m.id !== work.id)].sort(sortByHighestCapability);
    strong = workEpTier1[0] || tier1Pool[0] || workEpLargest[0] || highestCapPool[0] || work;

    const workEpFast = tier2Pool.filter((m) => m.endpoint === work.endpoint);
    fast = workEpFast[0] || tier2Pool[0] || work;
    vision = resolveVision(strong, true);
    name = `Balanced (${strong.id} / ${work.id})`;
    desc = `Dynamic 4-role balance: ${strong.id} (Plan/Verify) + ${work.id} (Work)`;
  }

  return {
    id: strategy,
    aliases,
    name,
    desc,
    defaultModel: strategy === 'flagship' ? strong.id : work.id,
    stages: {
      planner: strong.id,
      worker: work.id,
      verifier: strong.id,
    },
    specialized: {
      image: vision.id,
      coding: strong.id,
      reasoning: strong.id,
      fast: fast.id,
      blender: work.id,
    },
    rationale: {
      strong: `tier=${strong.tier}, class=${strong.caps.capacityClass}, ctx=${strong.contextWindow}, cost=$${strong.cost.toFixed(2)}`,
      work: `tier=${work.tier}, class=${work.caps.capacityClass}, ctx=${work.contextWindow}, cost=$${work.cost.toFixed(2)}`,
      fast: `tier=${fast.tier}, class=${fast.caps.capacityClass}, ctx=${fast.contextWindow}, cost=$${fast.cost.toFixed(2)}`,
      vision: `vision=${vision.caps.supportsVision}, endpoint=${vision.endpoint}`,
    },
    poolSize: pool.length,
    configuredPool,
  };
}

export function buildDynamicRoutingProfiles(input: RoutingResolverInput): DynamicRoutingProfile[] {
  const allCandidates = buildCandidates(input);
  const strategies: RoutingStrategyId[] = ['balanced', 'economy', 'flagship', 'local'];
  return strategies.map((s) => buildOneProfile(s, allCandidates, input));
}

export function formatModelDisplayName(id: string, settings: Record<string, any>): string {
  const ep = String(settings?.endpoint || settings?.provider || 'custom').toLowerCase();
  const escapedEp = ep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rawId = String(id || '');
  const stripped = escapedEp
    ? rawId.replace(new RegExp(`^${escapedEp}[/-]`, 'i'), '')
    : rawId;
  const cleaned = stripped
    .replace(/^(openrouter|nvidia|ollama|google|openai|anthropic|groq|deepseek|xai|mistral|together|fireworks|cerebras|perplexity)[/-]/i, '')
    .split(/[-_/]/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (lower === 'gpt') return 'GPT';
      if (lower === 'glm') return 'GLM';
      if (/^\d+(?:\.\d+)?b$/i.test(part)) return part.toUpperCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(' ');
  return `${cleaned || id} [${ep}]`;
}

export function buildDynamicModelPresets(input: RoutingResolverInput, maxPresets: number = 6): ModelPreset[] {
  const allCandidates = buildCandidates(input);
  if (allCandidates.length === 0) return [];

  const balanced = buildOneProfile('balanced', allCandidates, input);
  const economy = buildOneProfile('economy', allCandidates, input);
  const flagship = buildOneProfile('flagship', allCandidates, input);
  const local = buildOneProfile('local', allCandidates, input);

  const prioritizedIds = [
    balanced.stages.worker,
    balanced.stages.planner,
    flagship.stages.planner,
    economy.specialized.fast,
    local.stages.worker,
  ];

  // Add top distinct-endpoint candidates so multi-vendor setups are represented cleanly
  const seenEndpoints = new Set<string>();
  const pickedIds: string[] = [];
  const pushIfValid = (id?: string) => {
    if (!id || pickedIds.includes(id)) return;
    if (!allCandidates.some((c) => c.id === id)) return;
    pickedIds.push(id);
    const ep = String(allCandidates.find((c) => c.id === id)?.endpoint || '');
    if (ep) seenEndpoints.add(ep);
  };

  for (const id of prioritizedIds) {
    pushIfValid(id);
  }

  for (const cand of [...allCandidates].sort(sortByHighestCapability)) {
    if (pickedIds.length >= maxPresets) break;
    if (!seenEndpoints.has(cand.endpoint)) {
      pushIfValid(cand.id);
    }
  }

  for (const cand of [...allCandidates].sort(sortByLowestCost)) {
    if (pickedIds.length >= maxPresets) break;
    pushIfValid(cand.id);
  }

  return pickedIds.slice(0, maxPresets).map((id) => {
    const cand = allCandidates.find((c) => c.id === id)!;
    const epLower = cand.endpoint.toLowerCase();
    const epMeta = input.endpoints?.[cand.endpoint];
    const hint = resolveEndpointKeyHint(epLower, epMeta);
    const apiKeyEnv = hint.apiKeyEnv;
    const apiKeyProvider = hint.apiKeyProvider;

    return {
      id: cand.id,
      name: formatModelDisplayName(cand.id, cand.settings),
      desc: `Tier ${cand.tier} | Ctx ${cand.contextWindow.toLocaleString()} | $${cand.cost.toFixed(2)}/1M combined`,
      endpoint: cand.endpoint,
      modelName: String(cand.settings.modelName || cand.id),
      tier: cand.tier,
      contextWindow: cand.contextWindow,
      apiKeyProvider,
      apiKeyEnv,
      ...(cand.isLocal ? { isLocal: true } : {}),
      capabilities: {
        capacityClass: cand.caps.capacityClass,
        supportsSystemInstruction: cand.caps.supportsSystemInstruction,
        ...(cand.caps.tpmLimit ? { tpmLimit: cand.caps.tpmLimit } : {}),
        timeoutMs: cand.caps.timeoutMs,
        maxRetries: cand.caps.maxRetries,
      },
      ...(cand.settings.pricing ? { pricing: cand.settings.pricing } : {}),
    };
  });
}

export function formatRoutingOverview(summary: {
  strategy: string;
  autoSpecialized: boolean;
  defaultModel: string;
  activeModel: string;
  stages: Record<string, string>;
  specialized: Record<string, string>;
  fallbackPreview: string[];
  profiles: DynamicRoutingProfile[];
  criteria: Array<{ slot: string; label: string; tags: string[]; autoRuleSummary: string }>;
}): string {
  const lines: string[] = [
    `=== 🧭 Model Routing & Dynamic Profiles ===`,
    `• Strategy        : ${summary.strategy}`,
    `• Auto Specialized: ${summary.autoSpecialized ? 'ON (tags + intent/keyword cues)' : 'OFF (explicit [tag] & image attachment only)'}`,
    `• Default / Active: ${summary.defaultModel} / ${summary.activeModel}`,
    `• Fallback Mesh   : ${summary.fallbackPreview.join(' -> ')}`,
    '',
    `[3-Stage Pipeline Roles]`,
    `• 📋 Planner  (plan/design)  : ${summary.stages.planner}`,
    `• 🔨 Worker   (default/exec) : ${summary.stages.worker}`,
    `• 🔍 Verifier (review/retry) : ${summary.stages.verifier}`,
    '',
    `[Specialized Task Slots & Selection Criteria]`,
  ];

  for (const c of summary.criteria) {
    const model = summary.specialized[c.slot] || summary.defaultModel;
    lines.push(`• ${c.label.padEnd(18)} -> ${String(model).padEnd(24)} | ${c.autoRuleSummary}`);
  }

  lines.push('');
  lines.push(`[Dynamic Strategy Profiles (/model auto <strategy>)]`);
  summary.profiles.forEach((p, idx) => {
    const poolNote = p.configuredPool ? `${p.poolSize} configured` : `${p.poolSize} catalog`;
    lines.push(
      `  [${idx + 1}] ${p.id.padEnd(9)} -> Plan: ${p.stages.planner}, Work: ${p.stages.worker}, Fast: ${p.specialized.fast} (${poolNote})`
    );
  });

  lines.push('');
  lines.push(`👉 Auto-assign all roles: /model auto [balanced|economy|flagship|local] [--dry-run]`);
  lines.push(`👉 Toggle auto task detection: /model routing auto <on|off>`);
  return lines.join('\n');
}

export function formatAutoAssignResult(res: {
  dryRun: boolean;
  profile: DynamicRoutingProfile;
}): string {
  const { profile, dryRun } = res;
  const badge = dryRun ? ' [DRY RUN]' : '';
  return [
    `✅ [Dynamic Model Auto-Assignment${badge}] Strategy: '${profile.id}'`,
    `• Default / Work : ${profile.stages.worker} (${profile.rationale.work})`,
    `• Planner/Verify : ${profile.stages.planner} (${profile.rationale.strong})`,
    `• Fast Summary   : ${profile.specialized.fast} (${profile.rationale.fast})`,
    `• Vision / Image : ${profile.specialized.image} (${profile.rationale.vision})`,
    `• Coding / Math  : ${profile.specialized.coding} / ${profile.specialized.reasoning}`,
  ].join('\n');
}
