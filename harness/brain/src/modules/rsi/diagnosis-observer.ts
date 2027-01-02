// src/modules/rsi/diagnosis-observer.ts
// Autonomous Failure-Cluster Diagnosis Observer for RSI.
// Observes repeated failed turns on globalEventBus and queues structured diagnosis items
// for human/agent review. Never modifies code or auto-runs patch proposals.

import { createHash } from 'crypto';
import { globalEventBus } from '../../kernel/event-bus.js';
import type { EffectClaimMismatchPayload, TurnCompletedPayload } from '../../kernel/events.js';
import logger from '../../infra/log/index.js';
import { RsiProposalStore } from './proposal-store.js';

export const DEFAULT_DIAGNOSIS_THRESHOLD = 3;
const MAX_SEEN_MISMATCH_OPS = 500;

let _activeUnsubscribe: (() => void) | null = null;
let _defaultStore: RsiProposalStore | null = null;

function extractToolName(call: any): string {
  if (!call) return '';
  if (typeof call === 'string') return call;
  return String(call.name || call.tool || call.function?.name || call.skill || '').trim();
}

export function inferDiagnosisDomain(toolCalls: any[] = [], output: string = ''): string {
  const names = (Array.isArray(toolCalls) ? toolCalls : [])
    .map(extractToolName)
    .filter(Boolean)
    .map((n) => n.toLowerCase());

  if (names.some((n) => n.includes('shell') || n.includes('exec') || n.includes('cmd'))) return 'shell';
  if (names.some((n) => n.includes('git'))) return 'git';
  if (names.some((n) => n.includes('desktop') || n.includes('click') || n.includes('screen') || n.includes('window'))) return 'desktop';
  if (names.some((n) => n.includes('browser') || n.includes('web') || n.includes('http') || n.includes('fetch'))) return 'web';
  if (names.some((n) => n.includes('mcp'))) return 'mcp';
  if (names.some((n) => n.includes('doll'))) return 'dolls';
  if (names.some((n) => n.includes('file') || n.includes('read') || n.includes('write') || n.includes('edit') || n.includes('fs'))) return 'filesystem';

  const lowerOut = String(output || '').toLowerCase();
  if (lowerOut.includes('sqlite') || lowerOut.includes('database is locked')) return 'sqlite';
  if (lowerOut.includes('timeout') || lowerOut.includes('etimedout')) return 'timeout';
  if (lowerOut.includes('enoent') || lowerOut.includes('eacces')) return 'filesystem';

  return 'general';
}

export function normalizeErrorFingerprint(output: string): string {
  const text = String(output || '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<uuid>')
    .replace(/\b\d{4}-\d{2}-\d{2}[tT ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<ts>')
    .replace(/[A-Za-z]:\\[^\s'"]+/g, '<winpath>')
    .replace(/\/(?:[\w.-]+\/)+[\w.-]+/g, '<path>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<hex>')
    .replace(/\d+/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  return text.slice(0, 220) || 'unknown-failure';
}

export function buildFailureSignature(
  domain: string,
  toolCalls: any[] = [],
  output: string = ''
): string {
  const safeDomain = String(domain || 'general').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'general';
  const toolSet = Array.from(
    new Set(
      (Array.isArray(toolCalls) ? toolCalls : [])
        .map(extractToolName)
        .filter(Boolean)
        .map((n) => n.toLowerCase())
    )
  ).sort();
  const fingerprint = normalizeErrorFingerprint(output);
  const hash = createHash('sha256')
    .update(`${safeDomain}|${toolSet.join(',')}|${fingerprint}`)
    .digest('hex')
    .slice(0, 12);
  return `${safeDomain}:${hash}`;
}

export function startRsiDiagnosisObserver(
  store?: RsiProposalStore,
  options: { threshold?: number } = {}
): () => void {
  if (!store && _activeUnsubscribe) {
    return _activeUnsubscribe;
  }

  const targetStore = store || (_defaultStore ||= new RsiProposalStore());
  const threshold = Math.max(1, Number(options.threshold || DEFAULT_DIAGNOSIS_THRESHOLD));
  const seenMismatchOps = new Set<string>();

  const unsubscribeTurn = globalEventBus.on<TurnCompletedPayload>('turn:completed', (payload) => {
    try {
      if (!payload) return;
      if (
        payload.isSuccess ||
        payload.interrupted ||
        payload.isAborted ||
        payload.isSafetyRefusal ||
        payload.isConversational
      ) {
        return;
      }

      const toolCalls = Array.isArray(payload.toolCalls) ? payload.toolCalls : [];
      const output = String(payload.output || '').trim();
      const domain = inferDiagnosisDomain(toolCalls, output);
      const signature = buildFailureSignature(domain, toolCalls, output);
      const hit = targetStore.recordDiagnosisHit({
        signature,
        domain,
        samplePrompt: String(payload.taskPrompt || ''),
        sampleError: output || 'Turn completed without success flag',
        threshold,
      });

      if (hit.promotedToOpen) {
        logger.info(
          `[RSI Diagnosis] Failure cluster '${signature}' (${domain}) reached ${hit.record.occurrences} hits and moved to open queue.`
        );
      }
    } catch (err: any) {
      logger.debug(`[RSI Diagnosis] Observer error (ignored): ${err?.message || err}`);
    }
  });

  const unsubscribeMismatch = globalEventBus.on<EffectClaimMismatchPayload>('effect:claim_mismatch', (payload) => {
    try {
      if (!payload || !payload.operationId || !payload.capabilityId) return;
      if (seenMismatchOps.has(payload.operationId)) return;
      seenMismatchOps.add(payload.operationId);
      if (seenMismatchOps.size > MAX_SEEN_MISMATCH_OPS) {
        const oldest = seenMismatchOps.values().next().value;
        if (oldest) seenMismatchOps.delete(oldest);
      }

      const rawKey = `${payload.capabilityId}|${payload.effectState}|${payload.reasonCode || 'none'}`;
      const hash = createHash('sha256').update(rawKey).digest('hex').slice(0, 12);
      const signature = `self-awareness:${hash}`;
      const hit = targetStore.recordDiagnosisHit({
        signature,
        domain: 'self-awareness',
        samplePrompt: `capability=${payload.capabilityId} scope=${payload.scopeRef}`,
        sampleError: String(payload.summary || rawKey).slice(0, 260),
        threshold,
      });
      if (hit.promotedToOpen) {
        logger.info(
          `[RSI Diagnosis] Claim-mismatch cluster '${signature}' reached ${hit.record.occurrences} hits and moved to open queue.`
        );
      }
    } catch (err: any) {
      logger.debug(`[RSI Diagnosis] Claim-mismatch observer error (ignored): ${err?.message || err}`);
    }
  });

  const unsubscribe = () => {
    unsubscribeTurn();
    unsubscribeMismatch();
  };

  if (!store) {
    _activeUnsubscribe = unsubscribe;
  }

  return unsubscribe;
}

export function stopRsiDiagnosisObserver(): void {
  if (_activeUnsubscribe) {
    _activeUnsubscribe();
    _activeUnsubscribe = null;
  }
}
