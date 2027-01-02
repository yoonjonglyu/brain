// src/models/model-scoring.ts
// Zone B (Atomic Functional): Provider-agnostic generation parsing, preview detection,
// data-driven tier inference, sync freshness ordering, and catalog display sorting.

import type { ModelKind } from './taxonomy.js';
import type { RuntimeModelStatus } from './model-health.js';

export const MODEL_KIND_DISPLAY_ORDER: readonly ModelKind[] = [
  'chat',
  'realtime',
  'tts',
  'stt',
  'image-gen',
  'video-gen',
  'embedding',
  'rerank',
  'decision',
  'world-model',
  'moderation',
  'other',
] as const;

const PREVIEW_RE =
  /(?:^|[-_/.:])(preview|exp|experimental|beta|alpha|rc\d*|nightly|dev|canary|test|customtools)(?:$|[-_/.:\d])/i;

const LATEST_ALIAS_RE = /(?:^|[-_/.:])latest$/i;

const LIGHT_CUE_RE =
  /(?:^|[-_/.:])(lite|mini|nano|haiku|small|tiny|micro|8b|7b|4b|3b|2b|1b)(?:$|[-_/.:\d])/i;

const STRONG_CUE_RE =
  /(?:^|[-_/.:])(pro|opus|ultra|max|flagship|reasoner|thinking|large|heavy|o1|o3|o4|r1|405b|235b|120b|70b)(?:$|[-_/.:\d])/i;

const FLASH_CUE_RE = /(?:^|[-_/.:])flash(?:$|[-_/.:\d])/i;

const DATE_YYYY_MM_RE = /(?:^|[-_/.:])(20[2-3]\d)[-_](0[1-9]|1[0-2])(?:$|[-_/.:])/;
const DATE_MM_YYYY_RE = /(?:^|[-_/.:])(0[1-9]|1[0-2])[-_](20[2-3]\d)(?:$|[-_/.:])/;
const DATE_YYYYMMDD_RE = /(?:^|[-_/.:])(20[2-3]\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:$|[-_/.:])/;

const HYPHEN_MINOR_RE = /(?:claude|sonnet|opus|haiku)[a-z-]*-(\d{1,2})-(\d{1,2})(?:$|[-_/.:])/i;
const OPENAI_REASONING_GEN_RE = /(?:^|[-_/.:])o(\d{1,2})(?:$|[-_/.:])/i;

function cleanModelToken(modelName: string): string {
  return String(modelName || '')
    .trim()
    .toLowerCase()
    .replace(/^models\//i, '')
    .replace(/:latest$/i, '');
}

function extractDateTieBreaker(clean: string, createdAt?: number): number {
  let year = 0;
  let month = 0;

  const ymd = clean.match(DATE_YYYYMMDD_RE);
  if (ymd) {
    year = Number(ymd[1]);
    month = Number(ymd[2]);
  } else {
    const ym = clean.match(DATE_YYYY_MM_RE);
    if (ym) {
      year = Number(ym[1]);
      month = Number(ym[2]);
    } else {
      const my = clean.match(DATE_MM_YYYY_RE);
      if (my) {
        month = Number(my[1]);
        year = Number(my[2]);
      }
    }
  }

  if (year >= 2020 && year <= 2039 && month >= 1 && month <= 12) {
    return 0.00001 * ((year - 2020) * 12 + month);
  }

  if (typeof createdAt === 'number' && Number.isFinite(createdAt) && createdAt > 0) {
    const d = new Date(createdAt > 1e11 ? createdAt : createdAt * 1000);
    if (!Number.isNaN(d.getUTCFullYear())) {
      const m = (d.getUTCFullYear() - 2020) * 12 + (d.getUTCMonth() + 1);
      if (m > 0) return 0.00001 * m;
    }
  }

  return 0;
}

export function isPreviewOrExperimentalModel(modelName: string): boolean {
  const clean = cleanModelToken(modelName);
  if (!clean) return false;
  return PREVIEW_RE.test(clean);
}

export function isLightTierModel(modelName: string): boolean {
  const clean = cleanModelToken(modelName);
  if (!clean) return false;
  return LIGHT_CUE_RE.test(clean);
}

export function isLatestAliasModel(modelName: string): boolean {
  const clean = cleanModelToken(modelName);
  if (!clean) return false;
  return LATEST_ALIAS_RE.test(clean);
}

/**
 * Extracts a comparable numeric generation score from common vendor model IDs.
 * Examples: gemini-4-neon -> 4.0, gemini-3.8-flash -> 3.8, claude-sonnet-4-6 -> 4.6,
 * gpt-5.4 -> 5.4, deepseek-v4.1 -> 4.1, llama-3.3-70b -> 3.3, gemini-pro-latest -> 3.95.
 */
export function extractModelGenerationScore(modelName: string, createdAt?: number): number {
  const clean = cleanModelToken(modelName);
  if (!clean) return 0;

  const bare = clean.includes('/') ? clean.slice(clean.lastIndexOf('/') + 1) : clean;
  const dateBonus = extractDateTieBreaker(bare, createdAt);

  // Strip explicit date fragments before scanning for semantic version tokens
  const stripped = bare
    .replace(/(?:^|[-_/.:])(20[2-3]\d)(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])(?=$|[-_/.:])/g, '-')
    .replace(/(?:^|[-_/.:])(20[2-3]\d)[-_](?:0[1-9]|1[0-2])(?=$|[-_/.:])/g, '-')
    .replace(/(?:^|[-_/.:])(?:0[1-9]|1[0-2])[-_](20[2-3]\d)(?=$|[-_/.:])/g, '-')
    .replace(/(?:^|[-_/.:])20[2-3]\d(?=$|[-_/.:])/g, '-');

  const hyphenMatch = stripped.match(HYPHEN_MINOR_RE);
  if (hyphenMatch) {
    const major = Number(hyphenMatch[1]);
    const minor = Number(hyphenMatch[2]);
    if (Number.isFinite(major) && Number.isFinite(minor) && major > 0 && major <= 30 && minor >= 0 && minor < 100) {
      return major + minor / 100 + dateBonus;
    }
  }

  const oSeries = stripped.match(OPENAI_REASONING_GEN_RE);
  if (oSeries) {
    const major = Number(oSeries[1]);
    if (Number.isFinite(major) && major >= 1 && major <= 20) {
      return major + dateBonus;
    }
  }

  // Scan segments for v?<major>(.<minor>)? while ignoring leading decimal fragments (e.g., ".8" in "qwen3.8"),
  // parameter sizes (70b, 31b, 26b, 8b), context tokens (128k, 1m), and word suffixes like "tier1".
  const versionRe =
    /(?:^|[-_/:])v?(\d{1,2})(?:\.(\d{1,2}))?(?=$|[-_/.:a-z])|[a-z]{3,}(\d{1,2})\.(\d{1,2})(?=$|[-_/.:a-z])/gi;
  let match: RegExpExecArray | null;
  let foundScore = 0;

  while ((match = versionRe.exec(stripped)) !== null) {
    const fullEnd = match.index + match[0].length;
    const trailing = stripped.slice(fullEnd);
    const majStr = match[1] ?? match[3];
    const minStr = match[2] ?? match[4];
    const numStr = minStr !== undefined ? `${majStr}.${minStr}` : majStr;
    // Skip parameter/size/context suffixes like 70b, 31b, 32k, 128k, 1m, 4bit, 8x22b, a4b
    if (/^(?:b|k|m|t|bit|gb|mb|x\d)/i.test(trailing)) continue;
    const major = Number(majStr);
    const minor = minStr !== undefined ? Number(minStr) : 0;
    if (!Number.isFinite(major) || major <= 0 || major > 30) continue;
    // Ignore trailing revision/epoch numbers like 001, 002
    if (numStr.startsWith('0')) continue;
    // Skip quantization/precision/active-param markers like q4, fp8, int4, ctx32, rc1, v0
    const leadChar = match[0][0];
    const beforeToken = stripped.slice(0, match.index + (/[-_/:]/.test(leadChar) ? 1 : 0));
    if (/(?:^|[-_/.:])(?:fp|int|q|ctx|rc|v0)$/i.test(beforeToken)) continue;

    foundScore = major + minor / 100;
    break;
  }

  if (foundScore > 0) {
    return foundScore + dateBonus;
  }

  if (isLatestAliasModel(bare)) {
    return 3.05 + dateBonus;
  }

  return dateBonus;
}

export function parseParameterSizeString(raw?: string | number | null): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    if (raw >= 1e6) return Math.round((raw / 1e9) * 100) / 100;
    return raw;
  }
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d+(?:\.\d+)?)\s*([bm])$/i);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  return m[2].toLowerCase() === 'm' ? Math.round((num / 1000) * 1000) / 1000 : num;
}

export function extractParameterCountBillions(
  modelName?: string,
  explicitParamB?: number | null
): number | null {
  const fromExplicit = parseParameterSizeString(explicitParamB);
  if (fromExplicit !== null) return fromExplicit;
  const clean = cleanModelToken(modelName || '');
  if (!clean) return null;

  const moeMatch = clean.match(/(?:^|[-_/.:])(\d{1,3})x(\d+(?:\.\d+)?)b(?=$|[-_/.:])/i);
  if (moeMatch) {
    const experts = Number(moeMatch[1]);
    const size = Number(moeMatch[2]);
    if (Number.isFinite(experts) && Number.isFinite(size) && experts > 0 && size > 0) {
      return Math.round(experts * size * 100) / 100;
    }
  }

  const stdMatch = clean.match(/(?:^|[-_/.:])e?(\d+(?:\.\d+)?)b(?=$|[-_/.:])/i);
  if (stdMatch) {
    const size = Number(stdMatch[1]);
    if (Number.isFinite(size) && size > 0) return size;
  }

  return null;
}

export interface InferModelTierInput {
  modelName: string;
  pricing?: { inputPer1M?: number; outputPer1M?: number } | null;
  supportsReasoning?: boolean;
  contextWindow?: number;
  maxOutputTokens?: number;
  parameterCountB?: number | null;
}

/**
 * Data-driven, provider-agnostic tier inference:
 * 1 = flagship/strong reasoning, 2 = standard workhorse, 3 = light/economy.
 */
export function inferModelTier(params: InferModelTierInput): 1 | 2 | 3 {
  const name = cleanModelToken(params.modelName);
  const paramB = extractParameterCountBillions(params.modelName, params.parameterCountB);
  const isLight = LIGHT_CUE_RE.test(name) || (paramB !== null && paramB <= 9);
  const isStrong = STRONG_CUE_RE.test(name);

  const pIn = Number(params.pricing?.inputPer1M);
  const pOut = Number(params.pricing?.outputPer1M);
  const hasPrice =
    params.pricing != null &&
    ((Number.isFinite(pIn) && pIn >= 0) || (Number.isFinite(pOut) && pOut >= 0));

  if (hasPrice) {
    const safeIn = Number.isFinite(pIn) && pIn >= 0 ? pIn : 0;
    const safeOut = Number.isFinite(pOut) && pOut >= 0 ? pOut : 0;
    if (!isLight && (safeOut >= 10.0 || safeIn >= 2.0)) {
      return 1;
    }
    if (isLight && safeIn <= 0.35 && safeOut <= 2.5) {
      return 3;
    }
  }

  if (isLight) return 3;
  if (isStrong) return 1;
  if (params.supportsReasoning === true && !FLASH_CUE_RE.test(name)) {
    return 1;
  }
  return 2;
}

export interface SyncCandidateComparable {
  modelName: string;
  createdAt?: number;
  contextWindow?: number;
}

export function compareSyncCandidateFreshness(
  a: SyncCandidateComparable,
  b: SyncCandidateComparable
): number {
  const aPrev = isPreviewOrExperimentalModel(a.modelName) ? 1 : 0;
  const bPrev = isPreviewOrExperimentalModel(b.modelName) ? 1 : 0;
  if (aPrev !== bPrev) return aPrev - bPrev;

  const aGen = extractModelGenerationScore(a.modelName, a.createdAt);
  const bGen = extractModelGenerationScore(b.modelName, b.createdAt);
  if (bGen !== aGen) return bGen - aGen;

  const aCreated = a.createdAt || 0;
  const bCreated = b.createdAt || 0;
  if (bCreated !== aCreated) return bCreated - aCreated;

  const aCtx = a.contextWindow || 0;
  const bCtx = b.contextWindow || 0;
  if (bCtx !== aCtx) return bCtx - aCtx;

  return a.modelName.localeCompare(b.modelName);
}

export interface CatalogModelComparable {
  id: string;
  modelName?: string;
  kind?: ModelKind | string;
  vendorStatus?: string;
  runtimeStatus?: RuntimeModelStatus;
  tier?: number;
  createdAt?: number;
  contextWindow?: number;
}

function kindOrderIndex(kind?: string): number {
  const k = String(kind || 'chat') as ModelKind;
  const idx = MODEL_KIND_DISPLAY_ORDER.indexOf(k);
  return idx >= 0 ? idx : MODEL_KIND_DISPLAY_ORDER.length;
}

function vendorStatusBucket(vendorStatus?: string): number {
  if (vendorStatus === 'deprecated' || vendorStatus === 'removed') return 2;
  return 0;
}

function runtimeStatusBucket(runtimeStatus?: RuntimeModelStatus): number {
  if (!runtimeStatus || runtimeStatus === 'verified') return 0;
  if (runtimeStatus === 'unverified') return 1;
  return 2;
}

/**
 * Deterministic display/persistence sort order for model catalogs:
 * kind -> vendor active -> runtime verified -> stable before preview ->
 * newest generation -> createdAt desc -> tier asc -> id asc.
 */
export function compareCatalogModels(
  a: CatalogModelComparable,
  b: CatalogModelComparable
): number {
  const kindDiff = kindOrderIndex(a.kind) - kindOrderIndex(b.kind);
  if (kindDiff !== 0) return kindDiff;

  const vsDiff = vendorStatusBucket(a.vendorStatus) - vendorStatusBucket(b.vendorStatus);
  if (vsDiff !== 0) return vsDiff;

  const rtDiff = runtimeStatusBucket(a.runtimeStatus) - runtimeStatusBucket(b.runtimeStatus);
  if (rtDiff !== 0) return rtDiff;

  const aName = a.modelName || a.id;
  const bName = b.modelName || b.id;

  const aPrev = isPreviewOrExperimentalModel(aName) ? 1 : 0;
  const bPrev = isPreviewOrExperimentalModel(bName) ? 1 : 0;
  if (aPrev !== bPrev) return aPrev - bPrev;

  const aGen = extractModelGenerationScore(aName, a.createdAt);
  const bGen = extractModelGenerationScore(bName, b.createdAt);
  if (bGen !== aGen) return bGen - aGen;

  const aCreated = a.createdAt || 0;
  const bCreated = b.createdAt || 0;
  if (bCreated !== aCreated) return bCreated - aCreated;

  const aTier = typeof a.tier === 'number' ? a.tier : 2;
  const bTier = typeof b.tier === 'number' ? b.tier : 2;
  if (aTier !== bTier) return aTier - bTier;

  return a.id.localeCompare(b.id);
}
