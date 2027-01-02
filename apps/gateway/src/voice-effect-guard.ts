// apps/gateway/src/voice-effect-guard.ts
// Post-turn voice EffectOutcome alignment and claim-vs-effect mismatch reporter.
// Keeps daemon.ts concise while ensuring disabled/failed/uncertain voice sends are
// reported deterministically and never silently retried or falsely claimed as sent.

import {
  detectVoiceDeliveryClaim,
  globalEventBus,
  logger,
  type EffectOutcome,
  type GatewayPlatform,
  type SupportedLocale,
} from 'ryuis-brain/runtime';
import { gt } from './locale.js';

export interface PostTurnVoiceCheckResult {
  notice: string | null;
  mismatchDetected: boolean;
}

export function handlePostTurnVoiceEffect(params: {
  platform: GatewayPlatform;
  sessionId: string;
  turnId: string;
  locale: SupportedLocale;
  runOutput: string;
  requested: boolean;
  incomingVoice: boolean;
  outcome: EffectOutcome;
  turnFailedOrAborted?: boolean;
}): PostTurnVoiceCheckResult {
  const { platform, sessionId, turnId, locale, runOutput, requested, incomingVoice, outcome, turnFailedOrAborted } = params;

  if (outcome.state === 'accepted' || outcome.state === 'confirmed' || outcome.state === 'cancelled') {
    return { notice: null, mismatchDetected: false };
  }

  const mismatchDetected = !turnFailedOrAborted && detectVoiceDeliveryClaim(runOutput);
  let notice: string | null = null;
  if (!turnFailedOrAborted && (requested || incomingVoice || mismatchDetected)) {
    if (outcome.reasonCode === 'policy_disabled') {
      notice = gt(locale, 'gw.voice.policyDisabled', { channel: platform });
    } else if (outcome.reasonCode === 'tts_disabled' || outcome.reasonCode === 'synthesis_failed') {
      notice = gt(locale, 'gw.voice.synthesisFailed', { channel: platform });
    } else if (outcome.state === 'uncertain') {
      notice = gt(locale, 'gw.voice.unconfirmed', { channel: platform });
    } else if (mismatchDetected) {
      notice = gt(locale, 'gw.voice.synthesisFailed', { channel: platform });
    }
  }

  if (mismatchDetected) {
    const summary = `Model claimed voice delivery on ${platform} while actual outcome was ${outcome.state}${outcome.reasonCode ? ` (${outcome.reasonCode})` : ''}.`;
    logger.warn(`[Gateway Voice Guard] Claim mismatch detected: ${summary}`);
    globalEventBus.emit('effect:claim_mismatch', {
      operationId: outcome.operationId,
      turnId,
      sessionId,
      capabilityId: outcome.capabilityId,
      scopeRef: outcome.scopeRef,
      effectState: outcome.state,
      ...(outcome.reasonCode ? { reasonCode: outcome.reasonCode } : {}),
      summary,
      observedAt: new Date().toISOString(),
    });
  } else if (outcome.state === 'uncertain') {
    logger.warn(`[Gateway] Voice delivery unconfirmed (${platform}, incomingVoice=${incomingVoice}). No automatic retry.`);
  }

  return { notice, mismatchDetected };
}
