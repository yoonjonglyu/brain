// src/core/self-awareness/capability-projector.ts
// Live, secret-free JIT self-capability projection and conservative voice-claim detection.
// Uses existing config, registries, and introspection hooks only (zero direct modules/ imports).

import os from 'os';
import config from '../../infra/config/index.js';
import { PACKAGE_VERSION } from '../../infra/version.js';
import { getSelfIntrospectionHooks } from '../../kernel/introspection-hooks.js';
import approvalGrantManager from '../../guards/approval-grants.js';
import { sandboxManager } from '../sandbox/index.js';
import modelManager from '../../models/index.js';
import type {
  SelfCapabilityAuthority,
  SelfCapabilityAvailability,
  SelfCapabilitySnapshot,
} from '../../kernel/contracts/self-awareness.js';

const MESSENGER_CHANNELS = new Set(['telegram', 'slack', 'discord']);

export const VOICE_REQUEST_REGEX =
  /(음성\s*으로|목소리\s*로|보이스\s*로|음성\s*(메시지|메세지|답장|답변|응답)|보이스\s*(메시지|메세지|답장)|말로\s*(대답|답변|답장|해\s*줘)|voice\s*(reply|message|note)|reply\s*(with|by|in)\s*voice|send\s*(a\s*)?voice)/i;

const NEGATED_VOICE_CLAIM_REGEX =
  /(보내지\s*못|보내지\s*않|보낼\s*수\s*없|전송하지\s*못|전송하지\s*않|전송할\s*수\s*없|꺼져\s*있|비활성|미지원|사용할\s*수\s*없|실패했|실패하|확인하지\s*못|not\s+sent|wasn't\s+sent|couldn't\s+send|cannot\s+send|can't\s+send|unable\s+to\s+send|disabled|turned\s+off|failed\s+to\s+send|unconfirmed)/i;

const POSITIVE_VOICE_CLAIM_REGEX =
  /(음성\s*(메시지|메세지|답장|답변|응답)?(를|을|로)?\s*(보냈|전송했|보내\s*드렸|전달했)|목소리로\s*(보냈|전송했|답변했|전달했)|sent\s+(you\s+)?(a\s+)?voice\s+(message|reply|note)|voice\s+(message|reply|note)\s+(has\s+been\s+|was\s+)sent)/i;

export function isVoiceReplyRequested(text: string): boolean {
  return VOICE_REQUEST_REGEX.test(String(text || ''));
}

/**
 * Conservatively detect explicit natural-language claims that a voice reply was already sent.
 * Rejects negated/explanatory statements (e.g. "음성 설정이 꺼져 있어 보낼 수 없습니다").
 */
export function detectVoiceDeliveryClaim(text: string): boolean {
  const raw = String(text || '').trim();
  if (!raw) return false;
  const clauses = raw
    .split(/[\r\n]+|(?<=[.!?。])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const clause of clauses) {
    if (POSITIVE_VOICE_CLAIM_REGEX.test(clause) && !NEGATED_VOICE_CLAIM_REGEX.test(clause)) {
      return true;
    }
  }
  return false;
}

function getConfigRevision(): string {
  try {
    const src = config.getValueSource?.('voice.tts.provider') || 'default';
    return `${PACKAGE_VERSION}:${src}`;
  } catch {
    return `${PACKAGE_VERSION}:unknown`;
  }
}

export function resolveVoiceChannelName(channel?: string, session?: any): string {
  const raw = String(channel || session?.context?.gateway?.platform || '').trim().toLowerCase();
  if (raw === 'telegram' || raw === 'slack' || raw === 'discord' || raw === 'desktop' || raw === 'cockpit' || raw === 'yongyeon') {
    return raw;
  }
  const sid = String(session?.sessionId || session?.id || '');
  const m = sid.match(/^(telegram|slack|discord)-/i);
  if (m?.[1]) return m[1].toLowerCase();
  return 'desktop';
}

function hasTtsProviderCredentials(provider: string): boolean {
  if (provider === 'openai') {
    return Boolean((process.env.OPENAI_API_KEY || String(config.get('OPENAI_API_KEY', '') || '')).trim());
  }
  if (provider === 'gemini') {
    return Boolean((process.env.GEMINI_API_KEY || String(config.get('GEMINI_API_KEY', '') || '')).trim());
  }
  if (provider === 'custom' || provider === 'custom-url' || provider === 'custom-cmd') {
    const hasUrl = Boolean(String(config.get('voice.tts.url', '') || config.get('voice.tts.customUrl', '') || '').trim());
    const hasCmd = Boolean(String(config.get('voice.tts.cmd', '') || config.get('voice.tts.customCmd', '') || '').trim());
    if (provider === 'custom-url') return hasUrl;
    if (provider === 'custom-cmd') return hasCmd;
    return hasUrl || hasCmd;
  }
  return true;
}

export function projectVoiceCapability(opts: { channel?: string; session?: any } = {}): SelfCapabilitySnapshot {
  const ch = resolveVoiceChannelName(opts.channel, opts.session);
  const now = new Date().toISOString();
  const ttsProvider = String(config.get('voice.tts.provider', 'browser:local') || 'browser:local').trim().toLowerCase();
  const ttsProtocol = String(config.get('voice.tts.protocol', 'generic') || 'generic').trim().toLowerCase();
  const sttProvider = String(config.get('voice.stt.provider', 'auto') || 'auto').trim().toLowerCase();
  const allowSilentCloudFallback = Boolean(config.get('voice.safety.allowSilentCloudFallback', false));
  const allowLocalSpeak = config.get('voice.channels.desktop.allowLocalSpeak', true) !== false;
  const credsReady = hasTtsProviderCredentials(ttsProvider);

  const evidenceRefs: string[] = ['config:voice.tts.provider', 'config:voice.stt.provider'];
  const effectiveConfig: Record<string, string | number | boolean | null> = {
    ttsProvider,
    ttsProtocol,
    sttProvider,
    allowSilentCloudFallback,
    ttsReady: credsReady,
  };

  let availability: SelfCapabilityAvailability = 'unknown';
  let authority: SelfCapabilityAuthority = 'allowed';
  let changePolicyRef = 'config:voice.tts.provider';

  if (MESSENGER_CHANNELS.has(ch)) {
    const outboundMode = String(config.get(`voice.channels.${ch}.outboundVoiceReply`, 'disabled') || 'disabled').trim().toLowerCase();
    const inboundStt = config.get(`voice.channels.${ch}.inboundStt`, true) !== false;
    effectiveConfig.outboundVoiceReply = outboundMode;
    effectiveConfig.inboundStt = inboundStt;
    evidenceRefs.push(`config:voice.channels.${ch}.outboundVoiceReply`, `config:voice.channels.${ch}.inboundStt`);
    changePolicyRef = `config:voice.channels.${ch}.outboundVoiceReply`;

    if (outboundMode === 'disabled') {
      availability = 'disabled';
      authority = 'denied';
    } else if (ttsProvider === 'disabled' || !credsReady) {
      availability = 'unavailable';
      authority = 'allowed';
    } else {
      availability = 'ready';
      authority = 'allowed';
    }
  } else if (ch === 'yongyeon') {
    const yongyeonVoice = Boolean(config.get('voice.channels.yongyeon.voiceEnabled', false));
    effectiveConfig.voiceEnabled = yongyeonVoice;
    evidenceRefs.push('config:voice.channels.yongyeon.voiceEnabled');
    changePolicyRef = 'config:voice.channels.yongyeon.voiceEnabled';
    availability = !yongyeonVoice || ttsProvider === 'disabled' ? 'disabled' : credsReady ? 'ready' : 'unavailable';
    authority = yongyeonVoice ? 'allowed' : 'denied';
  } else if (ch === 'cockpit') {
    const liveStudioEnabled = Boolean(config.get('voice.channels.webCockpit.liveStudioEnabled', false));
    effectiveConfig.liveStudioEnabled = liveStudioEnabled;
    effectiveConfig.mode = String(config.get('voice.channels.webCockpit.mode', 'ptt'));
    evidenceRefs.push('config:voice.channels.webCockpit.liveStudioEnabled');
    changePolicyRef = 'config:voice.channels.webCockpit.liveStudioEnabled';
    availability = ttsProvider === 'disabled' ? 'disabled' : credsReady ? 'ready' : 'unavailable';
    authority = 'allowed';
  } else {
    effectiveConfig.allowLocalSpeak = allowLocalSpeak;
    effectiveConfig.platform = os.platform();
    evidenceRefs.push('config:voice.channels.desktop.allowLocalSpeak');
    changePolicyRef = 'config:voice.channels.desktop.allowLocalSpeak';
    if (!allowLocalSpeak || ttsProvider === 'disabled') {
      availability = 'disabled';
      authority = 'denied';
    } else {
      availability = credsReady ? 'ready' : 'unavailable';
      authority = 'allowed';
    }
  }

  return {
    capabilityId: MESSENGER_CHANNELS.has(ch) ? `voice.outbound.${ch}` : `voice.${ch}`,
    runtimeRevision: PACKAGE_VERSION,
    configRevision: getConfigRevision(),
    scopeRef: `channel:${ch}`,
    observedAt: now,
    availability,
    authority,
    effectiveConfig,
    evidenceRefs,
    changePolicyRef,
  };
}

export function projectDeckCapability(opts: {
  transport?: string;
  actorId?: string;
  channelId?: string;
} = {}): SelfCapabilitySnapshot {
  const now = new Date().toISOString();
  const deck = getSelfIntrospectionHooks().getActionDeck?.();
  const transport = String(opts.transport || 'cli').trim().toLowerCase() || 'cli';
  const scopeRef = opts.channelId ? `${transport}:${opts.channelId}` : `transport:${transport}`;

  if (!deck || typeof deck.listHandlers !== 'function' || typeof deck.listActions !== 'function') {
    return {
      capabilityId: 'action_deck',
      runtimeRevision: PACKAGE_VERSION,
      configRevision: PACKAGE_VERSION,
      scopeRef,
      observedAt: now,
      availability: 'unavailable',
      authority: 'denied',
      effectiveConfig: { initialized: false, handlerCount: 0, enabledActionCount: 0 },
      evidenceRefs: ['hook:actionDeck:missing'],
      changePolicyRef: 'cli:brain deck setup',
    };
  }

  const handlers = deck.listHandlers();
  const observerPrincipal = { actorId: 'agent-observer', role: 'viewer' as const, transport: 'cli' as const };
  const actionsRes = deck.listActions(observerPrincipal, { includeRevoked: false });
  const actions: any[] = actionsRes?.ok && Array.isArray(actionsRes.data) ? actionsRes.data : [];
  const enabledCount = actions.filter((a) => a.state === 'enabled').length;
  const draftCount = actions.filter((a) => a.state === 'draft').length;

  return {
    capabilityId: 'action_deck',
    runtimeRevision: PACKAGE_VERSION,
    configRevision: PACKAGE_VERSION,
    scopeRef,
    observedAt: now,
    availability: enabledCount > 0 ? 'ready' : 'disabled',
    authority: transport === 'cli' || transport === 'local-api' ? 'approval_required' : 'denied',
    effectiveConfig: {
      initialized: true,
      handlerCount: Array.isArray(handlers) ? handlers.length : 0,
      actionCount: actions.length,
      enabledActionCount: enabledCount,
      draftActionCount: draftCount,
      agentAccess: 'read_only',
    },
    evidenceRefs: ['store:action_deck.db', 'registry:action_deck_handlers'],
    changePolicyRef: 'cli:brain deck setup',
  };
}

export function projectSelfCapabilities(opts: { channel?: string; session?: any } = {}): SelfCapabilitySnapshot[] {
  const now = new Date().toISOString();
  const ch = resolveVoiceChannelName(opts.channel, opts.session);
  const voiceSnap = projectVoiceCapability({ channel: ch, session: opts.session });
  const deckSnap = projectDeckCapability({ transport: MESSENGER_CHANNELS.has(ch) ? ch : 'cli' });

  let approvalMode = 'manual';
  let grantCount = 0;
  try {
    approvalMode = approvalGrantManager.getMode(opts.session);
    const grants = approvalGrantManager.listGrants?.();
    grantCount = Array.isArray(grants) ? grants.length : 0;
  } catch {}

  let sandboxDriver = 'host-jail';
  try {
    sandboxDriver = sandboxManager.getActiveDriverName();
  } catch {}

  let activeModel = 'unknown';
  try {
    activeModel = String(opts.session?.context?.activeModel || opts.session?.context?.model || modelManager.getActiveModelId?.() || 'unknown');
  } catch {}

  return [
    voiceSnap,
    deckSnap,
    {
      capabilityId: 'hitl.approval',
      runtimeRevision: PACKAGE_VERSION,
      configRevision: getConfigRevision(),
      scopeRef: `session:${String(opts.session?.sessionId || opts.session?.id || 'default')}`,
      observedAt: now,
      availability: 'ready',
      authority: approvalMode === 'manual' ? 'approval_required' : 'allowed',
      effectiveConfig: { approvalMode, persistentGrantCount: grantCount },
      evidenceRefs: ['guard:approval_grants'],
      changePolicyRef: 'config:approval.mode',
    },
    {
      capabilityId: 'sandbox.execution',
      runtimeRevision: PACKAGE_VERSION,
      configRevision: getConfigRevision(),
      scopeRef: `driver:${sandboxDriver}`,
      observedAt: now,
      availability: 'ready',
      authority: 'allowed',
      effectiveConfig: { activeDriver: sandboxDriver },
      evidenceRefs: ['core:sandbox_manager'],
      changePolicyRef: 'config:sandbox.driver',
    },
    {
      capabilityId: 'models.active',
      runtimeRevision: PACKAGE_VERSION,
      configRevision: getConfigRevision(),
      scopeRef: `model:${activeModel}`,
      observedAt: now,
      availability: activeModel && activeModel !== 'unknown' ? 'ready' : 'unavailable',
      authority: 'allowed',
      effectiveConfig: { activeModel },
      evidenceRefs: ['core:model_manager'],
      changePolicyRef: 'config:models.active',
    },
  ];
}
