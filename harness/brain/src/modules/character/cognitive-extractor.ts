// src/modules/character/cognitive-extractor.ts
// Post-Turn Cognitive Memory Extractor v2 (Phase A)
// Extracts durable facts, preferences, natural-language ISO commitments, resolves completed commitments,
// updates emotional mood, honors writeScope, and triggers async vector indexing.

import profileMemory, { type MemoryAtomKind } from '../../core/memory/profile-memory.js';
import { CHARACTER_FLEETING_TOKENS } from '../../core/seeds/index.js';
import { isTestEnvironment } from '../../infra/paths.js';
import { extractJsonArray, extractJsonObject, runWithAbortTimeout } from '../../infra/async-utils.js';
import type { CharacterMood, TurnEvaluationContext } from './types.js';

export interface CognitiveExtractionResult {
  atomsUpserted: number;
  commitmentsResolved: string[];
  moodUpdated?: CharacterMood;
}

export interface CognitiveExtractorOptions {
  scopeId?: string;
  now?: Date;
  timeoutMs?: number;
  generateFn?: (prompt: string, system: string) => Promise<string>;
}

const VALID_KINDS = new Set<MemoryAtomKind>([
  'fact',
  'preference',
  'commitment',
  'episode',
  'emotion',
  'person',
]);

const VALID_MOODS = new Set<string>([
  'neutral',
  'pleasant',
  'shy',
  'concerned',
  'comforting',
  'playful',
  'thoughtful',
  'touched',
  'romantic',
  'excited',
  'calm',
]);

function isFleetingInput(prompt: string): boolean {
  const trimmed = (prompt || '').trim();
  if (!trimmed || trimmed.startsWith('/') || trimmed.length < 12) return true;
  const tokens = trimmed
    .replace(/[!?,.~^_\-#`*]/g, '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => CHARACTER_FLEETING_TOKENS.has(t));
}

function parseIsoDateSafe(raw: any): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const ms = Date.parse(raw.trim());
  if (!Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

export async function runCognitiveExtractionAsync(
  ctx: TurnEvaluationContext,
  opts: CognitiveExtractorOptions = {}
): Promise<CognitiveExtractionResult> {
  const empty: CognitiveExtractionResult = { atomsUpserted: 0, commitmentsResolved: [] };
  const prompt = (ctx.taskPrompt || '').trim();
  if (ctx.isSafetyRefusal || isFleetingInput(prompt)) return empty;
  if (!opts.generateFn && isTestEnvironment()) return empty;

  const targetScope = (opts.scopeId || ctx.profileId || 'developer').trim();
  const now = opts.now || new Date();
  const openCommitments = profileMemory.listOpenCommitments(targetScope).slice(0, 5);
  const openCommitmentIds = new Set(openCommitments.map((c) => c.id));

  const commitmentLines = openCommitments.length > 0
    ? openCommitments
        .map((c) => `- ${c.id}: ${c.content}${c.dueAt ? ` (due: ${c.dueAt})` : ''}`)
        .join('\n')
    : '(none)';

  const systemPrompt =
    'You are a cognitive memory distiller. Extract durable personal facts, preferences, explicit user corrections, app/project aliases, environment facts, people, emotions, ' +
    'and future commitments (resolving natural language dates into ISO-8601 using the provided current local time), ' +
    'and mark any completed open commitments as resolved. Respond strictly with valid JSON.';

  const userPrompt =
    `Current Local Time: ${now.toISOString()} (${now.toLocaleDateString('en-US', { weekday: 'long' })})\n` +
    `Active Open Commitments:\n${commitmentLines}\n\n` +
    `Conversation Turn:\nUser: ${prompt.slice(0, 500)}\n` +
    `Assistant: ${(ctx.output || '').slice(0, 350)}\n\n` +
    `Return ONLY a JSON object:\n` +
    `{\n` +
    `  "atoms": [{"kind":"fact|preference|commitment|person|emotion","slotKey":"optional.dot.key","content":"concise statement","importance":3,"dueAt":"optional ISO-8601","emotionTag":"optional"}],\n` +
    `  "resolveCommitmentIds": ["id if user clearly completed/cancelled it"],\n` +
    `  "mood": "optional neutral|pleasant|concerned|playful|thoughtful|touched|excited|calm"\n` +
    `}\n` +
    `If nothing durable happened, return {"atoms":[],"resolveCommitmentIds":[]}.`;

  try {
    let rawOutput: any = null;
    if (opts.generateFn) {
      rawOutput = await opts.generateFn(userPrompt, systemPrompt);
    } else {
      const { default: modelManager } = await import('../../models/index.js');
      if (!modelManager || typeof modelManager.generate !== 'function') return empty;
      const fastModel = modelManager.getSpecializedModel
        ? modelManager.getSpecializedModel('fast')
        : modelManager.getActiveModelId?.();
      const tpmLimit = fastModel ? modelManager.getModelCapabilities?.(fastModel)?.tpmLimit || 0 : 0;
      const availTpm = tpmLimit > 0 ? modelManager.tpmPacer?.getAvailableTpm?.(fastModel, tpmLimit) ?? tpmLimit : Number.POSITIVE_INFINITY;
      const minHeadroom = Math.max(2000, Math.floor(tpmLimit * 0.3));
      if (fastModel && (modelManager.isCircuitOpen?.(fastModel) || availTpm < minHeadroom)) {
        return empty;
      }
      const res = await runWithAbortTimeout(
        (signal) =>
          modelManager.generate(userPrompt, {
            modelOverride: fastModel,
            system: systemPrompt,
            sessionId: `cognitive-extractor:${opts.scopeId || 'default'}`,
            signal,
          }),
        opts.timeoutMs ?? 6000,
        'Cognitive extraction v2 timed out'
      );
      rawOutput = (res as any)?.text || res;
    }

    const rawText = typeof rawOutput === 'string' ? rawOutput : JSON.stringify(rawOutput || '');
    let parsed = extractJsonObject<any>(rawText);
    if (!parsed) {
      const arr = extractJsonArray<any>(rawText);
      if (arr) parsed = { atoms: arr, resolveCommitmentIds: [] };
    }
    if (!parsed || typeof parsed !== 'object') return empty;

    let atomsUpserted = 0;
    const rawAtoms = Array.isArray(parsed.atoms) ? parsed.atoms.slice(0, 4) : [];
    for (const item of rawAtoms) {
      if (!item || typeof item.content !== 'string' || !item.content.trim()) continue;
      const kind = VALID_KINDS.has(item.kind) ? (item.kind as MemoryAtomKind) : 'fact';
      const dueAt = parseIsoDateSafe(item.dueAt);
      const saved = profileMemory.upsertAtom({
        scopeId: targetScope,
        kind,
        slotKey: typeof item.slotKey === 'string' && item.slotKey.trim() ? item.slotKey.trim() : undefined,
        content: item.content.trim().slice(0, 240),
        importance: typeof item.importance === 'number' ? item.importance : 3,
        emotionTag: typeof item.emotionTag === 'string' && item.emotionTag.trim() ? item.emotionTag.trim() : undefined,
        dueAt,
      });
      atomsUpserted++;
      void profileMemory.indexAtomEmbeddingAsync(saved.id).catch(() => {});
    }

    const commitmentsResolved: string[] = [];
    const rawResolveIds = Array.isArray(parsed.resolveCommitmentIds) ? parsed.resolveCommitmentIds : [];
    for (const rid of rawResolveIds) {
      if (typeof rid !== 'string') continue;
      const cleanId = rid.trim();
      if (!openCommitmentIds.has(cleanId)) continue;
      const resolved = profileMemory.resolveAtom(cleanId, 'resolved');
      if (resolved) commitmentsResolved.push(cleanId);
    }

    let moodUpdated: CharacterMood | undefined;
    if (typeof parsed.mood === 'string') {
      const candidateMood = parsed.mood.trim().toLowerCase();
      if (VALID_MOODS.has(candidateMood)) {
        profileMemory.updateRelational(ctx.profileId, { mood: candidateMood });
        moodUpdated = candidateMood;
      }
    }

    return { atomsUpserted, commitmentsResolved, moodUpdated };
  } catch {
    return empty;
  }
}

export default {
  runCognitiveExtractionAsync,
};
