// src/models/routing-advisor.ts
// Zone B (Atomic Functional): Opt-in Multi-Vendor + Local Agentic Routing Advisor.
// Collects deterministic catalog metadata + live local telemetry (+ optional --web evidence),
// invokes a verified Judge model to recommend cross-vendor/hybrid role assignments,
// and validates every single recommendation deterministically before optional apply.

import type { ModelCapabilities } from './capabilities.js';
import type { ModelHealthRecord, RuntimeModelStatus } from './model-health.js';
import {
  compareCatalogModels,
  extractModelGenerationScore,
  isPreviewOrExperimentalModel,
} from './model-scoring.js';
import { OFFICIAL_MODEL_DOC_DOMAINS } from './metadata-enricher.js';
import type { DynamicRoutingProfile, RoutingConfig } from './routing-profiles.js';
import { getWebEnrichHooks } from './runtime-hooks.js';

export type AdvisorScope = 'multi' | 'hybrid' | 'single';
export type AdvisorGoal = 'balanced' | 'coding' | 'economy' | 'flagship' | 'privacy';

export interface AdvisorCandidateDossier {
  id: string;
  endpoint: string;
  modelName: string;
  isLocal: boolean;
  tier: number;
  generationScore: number;
  isPreview: boolean;
  contextWindow: number;
  maxOutputTokens: number | null;
  pricing: { inputPer1M: number; outputPer1M: number } | null;
  capacityClass: 'compact' | 'standard' | 'flagship';
  supportsVision: boolean;
  supportsTools: boolean;
  supportsReasoning: boolean;
  supportsSystemInstruction: boolean;
  tpmLimit: number | null;
  runtimeStatus: RuntimeModelStatus;
  telemetry: {
    breakerState: string;
    avgLatencyMs: number | null;
    failureCount: number;
    okCount: number;
    schemaBreachStreak: number;
  };
}

export interface RoutingAdvisorOptions {
  scope?: AdvisorScope | string;
  goal?: AdvisorGoal | string;
  endpoint?: string;
  judgeModel?: string;
  useWeb?: boolean;
  apply?: boolean;
  timeoutMs?: number;
  searchWeb?: (query: string, limit?: number) => Promise<{ results?: Array<{ title?: string; url?: string; snippet?: string }> }>;
  invokeJudge?: (judgeModelId: string, prompt: string, opts: { system: string; timeoutMs: number }) => Promise<string>;
}

export interface RoutingAdvisorSlotDiff {
  slot: string;
  current: string;
  recommended: string;
  changed: boolean;
  reason: string;
}

export interface RoutingAdvisorRecommendation {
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
  rationale: Record<string, string>;
  summary: string;
  crossProviderRolesUsed: boolean;
}

export interface RoutingAdvisorResult {
  applied: boolean;
  dryRun: boolean;
  scope: AdvisorScope;
  goal: AdvisorGoal;
  judgeModel: string | null;
  usedWebEvidence: boolean;
  webEvidenceCount: number;
  candidateCount: number;
  endpointsEvaluated: string[];
  recommendation: RoutingAdvisorRecommendation;
  diff: RoutingAdvisorSlotDiff[];
  warnings: string[];
  fallbackUsed: boolean;
}

export interface RoutingAdvisorContext {
  modelSettings: Record<string, any>;
  endpoints: Record<string, any>;
  defaultModelId: string;
  stages: Record<string, string>;
  specialized: Record<string, string>;
  routing: RoutingConfig;
  isEndpointConfigured: (modelId: string, includeLocal: boolean) => boolean;
  isLocalInstalled: (modelName?: string) => boolean;
  isModelEligible: (modelId: string) => boolean;
  isCrossProviderFallbackAllowed: () => boolean;
  getCapabilities: (modelId: string) => ModelCapabilities;
  getCombinedCost: (modelId: string) => number;
  getHealthRecord: (modelId: string) => ModelHealthRecord | null;
  getRuntimeStatus: (modelId: string) => RuntimeModelStatus;
  getCircuitState: (modelId: string) => string;
  getDynamicRoutingProfiles: () => DynamicRoutingProfile[];
  invokeModelForJudge: (judgeModelId: string, prompt: string, opts: { system: string; timeoutMs: number }) => Promise<string>;
  applyAdvisorSelection: (rec: RoutingAdvisorRecommendation, meta: NonNullable<RoutingConfig['advisorMeta']>) => void;
}

const MAX_DOSSIER_CANDIDATES = 28;
const MAX_WEB_EVIDENCE = 6;

export function normalizeAdvisorScope(raw?: string): AdvisorScope {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'hybrid' || s === 'mixed' || s === 'cloud+local') return 'hybrid';
  if (s === 'single' || s === 'one' || s === 'provider') return 'single';
  return 'multi';
}

export function normalizeAdvisorGoal(raw?: string): AdvisorGoal {
  const g = String(raw || '').trim().toLowerCase();
  if (g === 'coding' || g === 'code' || g === 'dev') return 'coding';
  if (g === 'economy' || g === 'eco' || g === 'cheap' || g === 'fast' || g === 'budget') return 'economy';
  if (g === 'flagship' || g === 'premium' || g === 'best' || g === 'quality' || g === 'pro') return 'flagship';
  if (g === 'privacy' || g === 'local' || g === 'offline' || g === 'private') return 'privacy';
  return 'balanced';
}

function isOfficialDocUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return OFFICIAL_MODEL_DOC_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

export function buildAdvisorCandidateDossier(
  ctx: RoutingAdvisorContext,
  opts: { scope: AdvisorScope; endpoint?: string }
): AdvisorCandidateDossier[] {
  const onlyEp =
    opts.scope === 'single'
      ? String(opts.endpoint || ctx.modelSettings[ctx.defaultModelId]?.endpoint || '').trim().toLowerCase()
      : '';

  const byEndpoint = new Map<string, AdvisorCandidateDossier[]>();
  const verifiedCountByEp = new Map<string, number>();

  for (const [id, settings] of Object.entries(ctx.modelSettings || {})) {
    if (!settings || typeof settings !== 'object') continue;
    if (settings.vendorStatus === 'deprecated' || settings.vendorStatus === 'removed') continue;
    const ep = String(settings.endpoint || settings.provider || '').trim();
    if (!ep) continue;
    if (onlyEp && ep.toLowerCase() !== onlyEp) continue;

    const caps = ctx.getCapabilities(id);
    if (caps.kind && caps.kind !== 'chat') continue;

    const isLocal = ep.toLowerCase() === 'ollama' || settings.isLocal === true;
    if (isLocal) {
      if (!ctx.isLocalInstalled(settings.modelName)) continue;
    } else if (!ctx.isEndpointConfigured(id, false)) {
      continue;
    }

    const rt = ctx.getRuntimeStatus(id);
    if (rt === 'account_unavailable' || rt === 'non_chat' || rt === 'incompatible') continue;

    const health = ctx.getHealthRecord(id);
    const pricing =
      settings.pricing &&
      Number.isFinite(Number(settings.pricing.inputPer1M)) &&
      Number.isFinite(Number(settings.pricing.outputPer1M))
        ? { inputPer1M: Number(settings.pricing.inputPer1M), outputPer1M: Number(settings.pricing.outputPer1M) }
        : null;
    const modelName = String(settings.modelName || id);
    const createdAt = typeof settings.createdAt === 'number' && Number.isFinite(settings.createdAt) ? settings.createdAt : 0;

    const entry: AdvisorCandidateDossier = {
      id,
      endpoint: ep,
      modelName,
      isLocal,
      tier: typeof settings.tier === 'number' ? settings.tier : 2,
      generationScore: Number(extractModelGenerationScore(modelName, createdAt).toFixed(2)),
      isPreview: isPreviewOrExperimentalModel(modelName),
      contextWindow: caps.contextWindow,
      maxOutputTokens: caps.maxOutputTokens,
      pricing,
      capacityClass: caps.capacityClass,
      supportsVision: caps.supportsVision,
      supportsTools: caps.supportsTools,
      supportsReasoning: caps.supportsReasoning,
      supportsSystemInstruction: caps.supportsSystemInstruction,
      tpmLimit: caps.tpmLimit,
      runtimeStatus: rt,
      telemetry: {
        breakerState: ctx.getCircuitState(id),
        avgLatencyMs: typeof health?.breaker?.avgLatencyMs === 'number' ? Math.round(health.breaker.avgLatencyMs) : null,
        failureCount: health?.breaker?.failureCount ?? 0,
        okCount: health?.toolCompliance?.okCount ?? 0,
        schemaBreachStreak: health?.toolCompliance?.schemaBreachStreak ?? 0,
      },
    };

    const bucket = byEndpoint.get(ep) || [];
    bucket.push(entry);
    byEndpoint.set(ep, bucket);
    if (rt === 'verified') {
      verifiedCountByEp.set(ep, (verifiedCountByEp.get(ep) || 0) + 1);
    }
  }

  // Prefer verified models per endpoint; fall back to unverified chat models only if an endpoint has zero verified.
  for (const [ep, bucket] of byEndpoint.entries()) {
    const filtered = (verifiedCountByEp.get(ep) || 0) > 0
      ? bucket.filter((c) => c.runtimeStatus === 'verified')
      : bucket;
    filtered.sort((a, b) =>
      compareCatalogModels(
        { id: a.id, modelName: a.modelName, kind: 'chat', runtimeStatus: a.runtimeStatus, tier: a.tier, contextWindow: a.contextWindow },
        { id: b.id, modelName: b.modelName, kind: 'chat', runtimeStatus: b.runtimeStatus, tier: b.tier, contextWindow: b.contextWindow }
      )
    );
    byEndpoint.set(ep, filtered);
  }

  // Round-robin across endpoints so multi-vendor & local candidates are all represented.
  const epKeys = Array.from(byEndpoint.keys());
  const selected: AdvisorCandidateDossier[] = [];
  let round = 0;
  while (selected.length < MAX_DOSSIER_CANDIDATES) {
    let added = false;
    for (const ep of epKeys) {
      const bucket = byEndpoint.get(ep)!;
      if (round < bucket.length) {
        selected.push(bucket[round]);
        added = true;
        if (selected.length >= MAX_DOSSIER_CANDIDATES) break;
      }
    }
    if (!added) break;
    round++;
  }
  return selected;
}

export function pickAdvisorJudgeModel(
  candidates: AdvisorCandidateDossier[],
  preferredJudgeId?: string,
  extraEligibleCheck?: (id: string) => boolean
): string | null {
  if (preferredJudgeId) {
    const clean = preferredJudgeId.trim();
    if (candidates.some((c) => c.id === clean) || (extraEligibleCheck && extraEligibleCheck(clean))) {
      return clean;
    }
  }
  const classRank = (c: AdvisorCandidateDossier) =>
    c.capacityClass === 'flagship' ? 3 : c.capacityClass === 'standard' ? 2 : 1;

  const pool = candidates.filter(
    (c) => c.runtimeStatus === 'verified' && c.telemetry.breakerState === 'CLOSED' && c.supportsSystemInstruction
  );
  const fallbackPool = candidates.filter((c) => c.telemetry.breakerState === 'CLOSED');
  const usable = pool.length > 0 ? pool : fallbackPool.length > 0 ? fallbackPool : candidates;
  if (usable.length === 0) return null;

  const sorted = [...usable].sort((a, b) => {
    if (a.isLocal !== b.isLocal) return a.isLocal ? 1 : -1;
    const rankDiff = classRank(b) - classRank(a);
    if (rankDiff !== 0) return rankDiff;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.generationScore !== a.generationScore) return b.generationScore - a.generationScore;
    if (a.telemetry.failureCount !== b.telemetry.failureCount) return a.telemetry.failureCount - b.telemetry.failureCount;
    return b.contextWindow - a.contextWindow;
  });
  return sorted[0]?.id || null;
}

export async function collectAdvisorWebEvidence(
  candidates: AdvisorCandidateDossier[],
  searchWebFn?: RoutingAdvisorOptions['searchWeb']
): Promise<string[]> {
  const fn = searchWebFn || getWebEnrichHooks()?.searchWeb;
  if (!fn || candidates.length === 0) return [];

  // Pick up to 3 top candidates from distinct endpoints first
  const picked: AdvisorCandidateDossier[] = [];
  const seenEp = new Set<string>();
  const ranked = [...candidates].sort((a, b) => {
    if (b.generationScore !== a.generationScore) return b.generationScore - a.generationScore;
    return a.tier - b.tier;
  });
  for (const c of ranked) {
    if (picked.length >= 3) break;
    if (!seenEp.has(c.endpoint)) {
      picked.push(c);
      seenEp.add(c.endpoint);
    }
  }
  for (const c of ranked) {
    if (picked.length >= 3) break;
    if (!picked.includes(c)) picked.push(c);
  }

  const snippets: string[] = [];
  for (const c of picked) {
    try {
      const res = await fn(`"${c.modelName}" benchmark pricing token efficiency`, 3);
      const items = Array.isArray(res?.results) ? res.results : [];
      const sortedItems = [...items].sort(
        (a, b) => (isOfficialDocUrl(b.url) ? 1 : 0) - (isOfficialDocUrl(a.url) ? 1 : 0)
      );
      for (const item of sortedItems.slice(0, 2)) {
        const text = String(item.snippet || item.title || '').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        snippets.push(`[${c.id}] ${text.slice(0, 180)}`);
        if (snippets.length >= MAX_WEB_EVIDENCE) return snippets;
      }
    } catch {
      // Web evidence is strictly best-effort
    }
  }
  return snippets;
}

export function buildAdvisorPrompt(params: {
  scope: AdvisorScope;
  goal: AdvisorGoal;
  current: {
    defaultModel: string;
    stages: Record<string, string>;
    specialized: Record<string, string>;
  };
  candidates: AdvisorCandidateDossier[];
  webEvidence: string[];
}): { system: string; prompt: string } {
  const scopeInstruction =
    params.scope === 'single'
      ? 'Keep ALL roles on the single endpoint represented in the candidate list.'
      : params.scope === 'hybrid'
      ? 'Combine cloud providers for high-reasoning/planner/verifier/coding with local Ollama models for fast/privacy/routine tasks when capable local models exist.'
      : 'Freely choose the best model across ALL configured cloud providers and installed local Ollama models for each role.';

  const system = [
    'You are the Brain Model Routing Advisor.',
    'Recommend an optimal model assignment using ONLY the exact candidate IDs provided.',
    'Never invent model IDs. Consider per-task token efficiency, context window, vision/tool support, local latency/failure telemetry, TPM limits, and breaker state.',
    'For specialized.image, choose a model with supportsVision=true.',
    'Return ONLY valid JSON matching the exact schema requested (no prose outside JSON).',
  ].join(' ');

  const compactCandidates = params.candidates.map((c) => ({
    id: c.id,
    ep: c.endpoint,
    local: c.isLocal,
    tier: c.tier,
    gen: c.generationScore,
    preview: c.isPreview,
    ctx: c.contextWindow,
    maxOut: c.maxOutputTokens,
    pricePer1M: c.pricing ? `${c.pricing.inputPer1M}/${c.pricing.outputPer1M}` : 'unpriced',
    class: c.capacityClass,
    vision: c.supportsVision,
    tools: c.supportsTools,
    reasoning: c.supportsReasoning,
    sysInstr: c.supportsSystemInstruction,
    tpm: c.tpmLimit,
    rt: c.runtimeStatus,
    tel: c.telemetry,
  }));

  const sections = [
    `Scope: ${params.scope} (${scopeInstruction})`,
    `Goal: ${params.goal}`,
    `Current assignment: ${JSON.stringify(params.current)}`,
    `Candidates (${compactCandidates.length}): ${JSON.stringify(compactCandidates)}`,
  ];
  if (params.webEvidence.length > 0) {
    sections.push(`Web evidence:\n${params.webEvidence.map((s) => `- ${s}`).join('\n')}`);
  }
  sections.push(
    `Respond with strict JSON:\n{\n  "defaultModel": "<id>",\n  "stages": { "planner": "<id>", "worker": "<id>", "verifier": "<id>" },\n  "specialized": { "image": "<id>", "coding": "<id>", "reasoning": "<id>", "fast": "<id>", "blender": "<id>" },\n  "rationale": { "default": "...", "stages.planner": "...", "stages.worker": "...", "stages.verifier": "...", "specialized.image": "...", "specialized.coding": "...", "specialized.reasoning": "...", "specialized.fast": "...", "specialized.blender": "..." },\n  "summary": "1-2 sentence overall explanation"\n}`
  );
  return { system, prompt: sections.join('\n\n') };
}

export function parseAdvisorJsonResponse(rawText: string): Record<string, any> | null {
  const clean = String(rawText || '').trim();
  if (!clean) return null;
  const fenced = clean.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : clean;
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        return parsed && typeof parsed === 'object' ? parsed : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function pickBaselineProfile(profiles: DynamicRoutingProfile[], goal: AdvisorGoal): DynamicRoutingProfile | undefined {
  const targetId =
    goal === 'economy' ? 'economy' : goal === 'flagship' ? 'flagship' : goal === 'privacy' ? 'local' : 'balanced';
  return profiles.find((p) => p.id === targetId) || profiles[0];
}

export function validateAndBuildAdvisorRecommendation(
  ctx: RoutingAdvisorContext,
  candidates: AdvisorCandidateDossier[],
  parsed: Record<string, any> | null,
  opts: { scope: AdvisorScope; goal: AdvisorGoal; fallbackUsed: boolean }
): { recommendation: RoutingAdvisorRecommendation; warnings: string[]; diff: RoutingAdvisorSlotDiff[] } {
  const warnings: string[] = [];
  const candidateMap = new Map(candidates.map((c) => [c.id, c]));
  const baseline = pickBaselineProfile(ctx.getDynamicRoutingProfiles(), opts.goal);
  const fallbackId = candidates[0]?.id || ctx.defaultModelId;
  const rawRationale = parsed?.rationale && typeof parsed.rationale === 'object' ? parsed.rationale : {};

  const baselineForSlot = (slot: string): string => {
    if (!baseline) return fallbackId;
    if (slot === 'default') return baseline.defaultModel;
    if (slot === 'stages.planner') return baseline.stages.planner;
    if (slot === 'stages.worker') return baseline.stages.worker;
    if (slot === 'stages.verifier') return baseline.stages.verifier;
    if (slot === 'specialized.image') return baseline.specialized.image;
    if (slot === 'specialized.coding') return baseline.specialized.coding;
    if (slot === 'specialized.reasoning') return baseline.specialized.reasoning;
    if (slot === 'specialized.fast') return baseline.specialized.fast;
    if (slot === 'specialized.blender') return baseline.specialized.blender;
    return fallbackId;
  };

  const singleEp =
    opts.scope === 'single' && candidates[0] ? candidates[0].endpoint.toLowerCase() : '';

  const pickValid = (slot: string, proposed: unknown, requireVision: boolean = false): string => {
    const baseRaw = baselineForSlot(slot);
    const baseId = candidateMap.has(baseRaw) ? baseRaw : fallbackId;
    const id = typeof proposed === 'string' ? proposed.trim() : '';
    const cand = id ? candidateMap.get(id) : undefined;
    if (!cand) {
      if (!opts.fallbackUsed && id) {
        warnings.push(`Rejected invalid/unavailable candidate '${id}' for ${slot}; kept '${baseId}'.`);
      }
      return baseId;
    }
    if (singleEp && cand.endpoint.toLowerCase() !== singleEp) {
      warnings.push(`Rejected cross-endpoint model '${id}' for single-scope ${slot}; kept '${baseId}'.`);
      return baseId;
    }
    if (requireVision && !cand.supportsVision) {
      const visionAlt = candidates.find((c) => c.supportsVision);
      const safe = visionAlt?.id || baseId;
      warnings.push(`Rejected non-vision model '${id}' for specialized.image; using '${safe}'.`);
      return safe;
    }
    return cand.id;
  };

  const defaultModel = pickValid('default', parsed?.defaultModel);
  const stages = {
    planner: pickValid('stages.planner', parsed?.stages?.planner),
    worker: pickValid('stages.worker', parsed?.stages?.worker),
    verifier: pickValid('stages.verifier', parsed?.stages?.verifier),
  };
  const specialized = {
    image: pickValid('specialized.image', parsed?.specialized?.image, true),
    coding: pickValid('specialized.coding', parsed?.specialized?.coding),
    reasoning: pickValid('specialized.reasoning', parsed?.specialized?.reasoning),
    fast: pickValid('specialized.fast', parsed?.specialized?.fast),
    blender: pickValid('specialized.blender', parsed?.specialized?.blender),
  };

  const usedEndpoints = new Set<string>();
  for (const id of [defaultModel, ...Object.values(stages), ...Object.values(specialized)]) {
    const ep = candidateMap.get(id)?.endpoint || ctx.modelSettings[id]?.endpoint;
    if (ep) usedEndpoints.add(String(ep).toLowerCase());
  }
  const crossProviderRolesUsed = usedEndpoints.size > 1;
  if (crossProviderRolesUsed && !ctx.isCrossProviderFallbackAllowed()) {
    warnings.push(
      `Multi-provider roles active (${Array.from(usedEndpoints).join(', ')}). Runtime cross-provider fallback remains OFF (fail-closed) by default; enable models.allowCrossProviderFallback=true only if cross-vendor failover is desired.`
    );
  }

  const slotPairs: Array<[string, string, string]> = [
    ['default', ctx.defaultModelId, defaultModel],
    ['stages.planner', ctx.stages.planner || ctx.defaultModelId, stages.planner],
    ['stages.worker', ctx.stages.worker || ctx.defaultModelId, stages.worker],
    ['stages.verifier', ctx.stages.verifier || ctx.defaultModelId, stages.verifier],
    ['specialized.image', ctx.specialized.image || ctx.defaultModelId, specialized.image],
    ['specialized.coding', ctx.specialized.coding || ctx.defaultModelId, specialized.coding],
    ['specialized.reasoning', ctx.specialized.reasoning || ctx.defaultModelId, specialized.reasoning],
    ['specialized.fast', ctx.specialized.fast || ctx.defaultModelId, specialized.fast],
    ['specialized.blender', ctx.specialized.blender || ctx.defaultModelId, specialized.blender],
  ];

  const rationale: Record<string, string> = {};
  const diff: RoutingAdvisorSlotDiff[] = slotPairs.map(([slot, current, recommended]) => {
    const cand = candidateMap.get(recommended);
    const reason =
      typeof rawRationale[slot] === 'string' && rawRationale[slot].trim()
        ? rawRationale[slot].trim()
        : cand
        ? `${cand.endpoint} · T${cand.tier} · gen=${cand.generationScore.toFixed(2)}${cand.isLocal ? ' · local' : ''}`
        : 'deterministic baseline';
    rationale[slot] = reason;
    return { slot, current, recommended, changed: current !== recommended, reason };
  });

  const summary =
    typeof parsed?.summary === 'string' && parsed.summary.trim()
      ? parsed.summary.trim()
      : opts.fallbackUsed
      ? `Deterministic ${opts.goal} baseline selected across ${Array.from(usedEndpoints).join(', ') || 'configured'} endpoint(s).`
      : `Advisor (${opts.scope}/${opts.goal}) mapped roles across ${Array.from(usedEndpoints).join(', ')}.`;

  return {
    recommendation: { defaultModel, stages, specialized, rationale, summary, crossProviderRolesUsed },
    warnings,
    diff,
  };
}

export async function runRoutingAdvisor(
  ctx: RoutingAdvisorContext,
  options: RoutingAdvisorOptions = {}
): Promise<RoutingAdvisorResult> {
  const scope = normalizeAdvisorScope(options.scope);
  const goal = normalizeAdvisorGoal(options.goal);
  const apply = Boolean(options.apply);
  const warnings: string[] = [];

  const candidates = buildAdvisorCandidateDossier(ctx, { scope, endpoint: options.endpoint });
  const endpointsEvaluated = Array.from(new Set(candidates.map((c) => c.endpoint)));
  const judgeModel = pickAdvisorJudgeModel(candidates, options.judgeModel, (id) => Boolean(ctx.modelSettings[id]));

  const webEvidence = options.useWeb ? await collectAdvisorWebEvidence(candidates, options.searchWeb) : [];
  if (options.useWeb && webEvidence.length === 0) {
    warnings.push('No web evidence snippets available; judged using catalog metadata and local telemetry only.');
  }

  let parsed: Record<string, any> | null = null;
  let fallbackUsed = false;

  if (!judgeModel || candidates.length === 0) {
    fallbackUsed = true;
    warnings.push('No healthy Judge model available; fell back to deterministic routing baseline.');
  } else {
    const { system, prompt } = buildAdvisorPrompt({
      scope,
      goal,
      current: {
        defaultModel: ctx.defaultModelId,
        stages: { ...ctx.stages },
        specialized: { ...ctx.specialized },
      },
      candidates,
      webEvidence,
    });
    const invoke = options.invokeJudge || ctx.invokeModelForJudge;
    try {
      const raw = await invoke(judgeModel, prompt, { system, timeoutMs: options.timeoutMs ?? 30000 });
      parsed = parseAdvisorJsonResponse(raw);
      if (!parsed) {
        fallbackUsed = true;
        warnings.push(`Judge model '${judgeModel}' returned non-JSON output; fell back to deterministic baseline.`);
      }
    } catch (err: any) {
      fallbackUsed = true;
      warnings.push(`Judge model '${judgeModel}' call failed (${String(err?.message || err).slice(0, 120)}); fell back to deterministic baseline.`);
    }
  }

  const built = validateAndBuildAdvisorRecommendation(ctx, candidates, parsed, { scope, goal, fallbackUsed });
  const allWarnings = [...warnings, ...built.warnings];

  let applied = false;
  if (apply && candidates.length > 0) {
    ctx.applyAdvisorSelection(built.recommendation, {
      judgeModel: judgeModel || 'deterministic-fallback',
      scope,
      goal,
      updatedAt: new Date().toISOString(),
      summary: built.recommendation.summary,
    });
    applied = true;
  }

  return {
    applied,
    dryRun: !applied,
    scope,
    goal,
    judgeModel,
    usedWebEvidence: webEvidence.length > 0,
    webEvidenceCount: webEvidence.length,
    candidateCount: candidates.length,
    endpointsEvaluated,
    recommendation: built.recommendation,
    diff: built.diff,
    warnings: allWarnings,
    fallbackUsed,
  };
}

export function buildManagerAdvisorContext(mgr: {
  modelSettings: Record<string, any>;
  endpoints: Record<string, any>;
  defaultModelId: string;
  stages: Record<string, string>;
  specialized: Record<string, string>;
  routing: RoutingConfig;
  models: Map<string, any>;
  isEndpointConfigured(id: string, includeLocal: boolean): boolean;
  isLocalInstalled(modelName?: string): boolean;
  isModelEligible(id: string): boolean;
  isCrossProviderFallbackAllowed(): boolean;
  getCapabilities(id: string): ModelCapabilities;
  getCombinedCost(id: string): number;
  getHealthRecord(id: string): ModelHealthRecord | null;
  getRuntimeStatus(id: string): RuntimeModelStatus;
  getCircuitState(id: string): string;
  getDynamicRoutingProfiles(): DynamicRoutingProfile[];
  applySelection(rec: RoutingAdvisorRecommendation, meta: NonNullable<RoutingConfig['advisorMeta']>): void;
}): RoutingAdvisorContext {
  return {
    modelSettings: mgr.modelSettings,
    endpoints: mgr.endpoints || {},
    defaultModelId: mgr.defaultModelId,
    stages: mgr.stages,
    specialized: mgr.specialized,
    routing: mgr.routing,
    isEndpointConfigured: mgr.isEndpointConfigured,
    isLocalInstalled: mgr.isLocalInstalled,
    isModelEligible: mgr.isModelEligible,
    isCrossProviderFallbackAllowed: mgr.isCrossProviderFallbackAllowed,
    getCapabilities: mgr.getCapabilities,
    getCombinedCost: mgr.getCombinedCost,
    getHealthRecord: mgr.getHealthRecord,
    getRuntimeStatus: mgr.getRuntimeStatus,
    getCircuitState: mgr.getCircuitState,
    getDynamicRoutingProfiles: mgr.getDynamicRoutingProfiles,
    invokeModelForJudge: async (judgeId, prompt, opts) => {
      const provider = mgr.models.get(judgeId);
      if (!provider) throw new Error(`Judge model '${judgeId}' is not registered.`);
      const res = await provider.generate(prompt, {
        system: opts.system,
        config: { temperature: 0.1, maxOutputTokens: 1200, maxTokens: 1200, reasoningEffort: 'low' },
        timeoutMs: opts.timeoutMs,
      });
      return typeof res === 'string' ? res : String(res?.text || '');
    },
    applyAdvisorSelection: mgr.applySelection,
  };
}

export function formatRoutingAdvisorResult(res: RoutingAdvisorResult): string {
  const badge = res.applied ? ' [APPLIED]' : ' [PREVIEW / DRY-RUN]';
  const lines: string[] = [
    `=== 🧠 AI Routing Advisor${badge} ===`,
    `• Scope / Goal : ${res.scope} / ${res.goal}`,
    `• Judge Model  : ${res.judgeModel || 'none (deterministic fallback)'}${res.fallbackUsed ? ' [fallback]' : ''}`,
    `• Candidates   : ${res.candidateCount} across [${res.endpointsEvaluated.join(', ') || 'none'}]`,
    `• Web Evidence : ${res.usedWebEvidence ? `ON (${res.webEvidenceCount} snippet(s))` : 'OFF (catalog + local telemetry)'}`,
    `• Summary      : ${res.recommendation.summary}`,
    '',
    '[Recommended Assignments]',
  ];

  for (const row of res.diff) {
    const marker = row.changed ? '→' : '=';
    const changeText = row.changed ? `${row.current} ${marker} ${row.recommended}` : `${row.recommended} (unchanged)`;
    lines.push(`• ${row.slot.padEnd(22)} ${changeText}`);
    lines.push(`    └ ${row.reason}`);
  }

  if (res.warnings.length > 0) {
    lines.push('', '[Notes & Guardrails]');
    for (const w of res.warnings) {
      lines.push(`• ⚠️ ${w}`);
    }
  }

  if (res.dryRun) {
    lines.push(
      '',
      `👉 Apply this recommendation: /model advise --scope ${res.scope} --goal ${res.goal}${res.usedWebEvidence ? ' --web' : ''} --apply`
    );
  }
  return lines.join('\n');
}
