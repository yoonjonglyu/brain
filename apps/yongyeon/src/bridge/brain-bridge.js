// apps/yongyeon/src/bridge/brain-bridge.js
// Orchestrator for Brain HTTP API, SSE stream, read-only local mirror fallback, and Aria dialogue bridges.
// Preserves all original public exports via re-exports from focused sibling modules.

import { projectBrainSnapshotToActions, reconcileOfflineBotRoles } from '../embodiment/mapper.js';
import { SANCTUARY_ACTION_GUIDE, parseAriaChoreography } from '../embodiment/choreography.js';
import {
  buildLiveStudioPrompt,
  buildLocalLiveReply,
  buildIdleMonologue,
  parseLiveStudioReply,
} from '../embodiment/live-studio.js';
import { resolveBrainDataDir } from '../store/paths.js';
import { projectBrainRoutineCards } from '../embodiment/brief-and-routines.js';
import { sanitizePublicText } from '../kernel/rules.js';

import {
  resolveAriaStickerPath,
  normalizeDollEnergy,
  normalizeDollSnapshot,
} from './doll-normalizer.js';
import {
  normalizeBotRoles,
  normalizeBotBindings,
  normalizeBotConnectionsHealth,
  normalizeBotBudgets,
  normalizeProactiveOutbox,
  normalizeCompanionConfig,
} from './bot-role-normalizer.js';
import {
  resolveBrainHome,
  readServerToken,
  readLocalSetupMetadata,
  readLocalBrainMirror,
} from './local-mirror.js';
import {
  inferSanctuaryAction,
  buildLocalAriaReply,
} from './local-dialogue.js';
import { runLocalDryRunSimulation } from './dry-run-fallback.js';

export {
  resolveAriaStickerPath,
  normalizeDollEnergy,
  normalizeDollSnapshot,
  normalizeBotRoles,
  normalizeBotBindings,
  normalizeBotConnectionsHealth,
  normalizeBotBudgets,
  normalizeProactiveOutbox,
  normalizeCompanionConfig,
  readLocalBrainMirror,
  inferSanctuaryAction,
  projectBrainRoutineCards,
};

export class BrainBridgeClient {
  constructor({
    apiUrl = process.env.BRAIN_API_URL || 'http://127.0.0.1:3199',
    dataDir = resolveBrainDataDir(),
    token,
    enableLocalMirror = true,
    enableApi = true,
    interactCooldownMs = 10_000,
  } = {}) {
    this.apiUrl = apiUrl.replace(/\/+$/, '');
    this.dataDir = dataDir;
    this.enableApi = enableApi;
    this.token = enableApi ? (token ?? readServerToken()) : null;
    this.enableLocalMirror = enableLocalMirror;
    this.interactCooldownMs = interactCooldownMs;
    this._lastInteractAt = new Map();
    this.mode = 'standalone'; // 'brain-api' | 'local-db-mirror' | 'standalone'
    this.lastSyncedAt = null;
    this.lastError = null;
    this.lastDollProfile = null;
    this.lastOverview = null;
    this.lastBotRoles = [];
    this.lastBotBindings = [];
    this.lastConnectionsHealth = [];
    this.lastBotBudgets = null;
    this.lastProactiveOutbox = [];
    this.lastCompanion = null;
  }

  setLastOverview(overview) {
    if (overview && typeof overview === 'object') {
      this.lastOverview = overview;
    }
  }

  getLastOverview() {
    return this.lastOverview;
  }

  _headers() {
    const h = { 'Content-Type': 'application/json' };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  async _fetchJson(pathname, timeoutMs = 2500, options = {}) {
    const res = await fetch(`${this.apiUrl}${pathname}`, {
      ...options,
      headers: { ...this._headers(), ...(options.headers || {}) },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  async fetchSnapshot() {
    try {
      if (!this.enableApi) throw new Error('Brain API bridge disabled');
      const [overviewRes, dollRes, rolesRes, bindingsRes, healthRes, budgetsRes, outboxRes, companionRes] = await Promise.all([
        this._fetchJson('/v1/dashboard/overview'),
        this._fetchJson('/v1/dolls/status').catch(() => null),
        this._fetchJson('/v1/dolls/roles').catch(() => null),
        this._fetchJson('/v1/dolls/bindings').catch(() => null),
        this._fetchJson('/v1/dolls/connections/health').catch(() => null),
        this._fetchJson('/v1/dolls/budgets').catch(() => null),
        this._fetchJson('/v1/dolls/proactive/outbox?limit=25').catch(() => null),
        this._fetchJson('/v1/dolls/companion').catch(() => null),
      ]);
      this.mode = 'brain-api';
      this.lastSyncedAt = new Date().toISOString();
      this.lastError = null;
      this.lastOverview = overviewRes;
      this.lastDollProfile = normalizeDollSnapshot(dollRes);
      if (rolesRes) this.lastBotRoles = normalizeBotRoles(rolesRes);
      if (bindingsRes) this.lastBotBindings = normalizeBotBindings(bindingsRes);
      if (healthRes) this.lastConnectionsHealth = normalizeBotConnectionsHealth(healthRes);
      if (budgetsRes) this.lastBotBudgets = normalizeBotBudgets(budgetsRes);
      if (outboxRes) this.lastProactiveOutbox = normalizeProactiveOutbox(outboxRes);
      if (companionRes) this.lastCompanion = normalizeCompanionConfig(companionRes);
      return {
        mode: this.mode,
        overview: overviewRes,
        dollStatus: dollRes,
        dollProfile: this.lastDollProfile,
        botRoles: this.lastBotRoles,
        botBindings: this.lastBotBindings,
        connectionsHealth: this.lastConnectionsHealth,
        botBudgets: this.lastBotBudgets,
        proactiveOutbox: this.lastProactiveOutbox,
        companion: this.lastCompanion,
      };
    } catch (err) {
      this.lastError = err?.message || 'Brain HTTP API unreachable';
    }

    if (this.enableLocalMirror) {
      const mirror = readLocalBrainMirror(this.dataDir);
      if (mirror.foundAny) {
        this.mode = 'local-db-mirror';
        this.lastSyncedAt = new Date().toISOString();
        this.lastOverview = mirror.overview;
        this.lastDollProfile = normalizeDollSnapshot(mirror.dollStatus);
        return {
          mode: this.mode,
          overview: mirror.overview,
          dollStatus: mirror.dollStatus,
          dollProfile: this.lastDollProfile,
        };
      }
    }

    this.mode = 'standalone';
    return { mode: this.mode, overview: null, dollStatus: null, dollProfile: null };
  }

  async syncIntoKernel(kernel) {
    const snap = await this.fetchSnapshot();
    if (snap.mode === 'standalone') {
      const offlineActions = reconcileOfflineBotRoles(kernel.getState());
      let applied = 0;
      for (const act of offlineActions) {
        const res = kernel.act(act);
        if (res.ok) applied++;
      }
      return { mode: snap.mode, applied, lastError: this.lastError };
    }
    const actions = projectBrainSnapshotToActions(kernel.getState(), snap);
    let applied = 0;
    for (const act of actions) {
      const res = kernel.act(act);
      if (res.ok) applied++;
    }
    return { mode: snap.mode, applied, syncedAt: this.lastSyncedAt, dollProfile: this.lastDollProfile };
  }

  async triggerDollHeartbeat({ dryRun = false } = {}) {
    if (!this.enableApi || this.mode !== 'brain-api') {
      return { ok: false, mode: this.mode, reason: 'read-only-mirror' };
    }
    try {
      const data = await this._fetchJson('/v1/dolls/heartbeat', 25_000, {
        method: 'POST',
        body: JSON.stringify({ dryRun: Boolean(dryRun) }),
      });
      return { ok: true, mode: 'brain-api', result: data };
    } catch (err) {
      return { ok: false, mode: this.mode, reason: err?.message || 'heartbeat-failed' };
    }
  }

  async runDryRunSimulation(actions = [], baseState = {}) {
    const safeActions = Array.isArray(actions) ? actions.slice(0, 12) : [];
    if (this.enableApi && this.mode === 'brain-api') {
      try {
        const data = await this._fetchJson('/v1/world-model/dry-run', 4000, {
          method: 'POST',
          body: JSON.stringify({ actions: safeActions, baseState }),
        });
        return { ok: true, source: 'brain-api', ...data };
      } catch (err) {
        this.lastError = err?.message || 'dry-run-api-failed';
      }
    }
    return runLocalDryRunSimulation(safeActions);
  }

  getDollProfile() {
    return this.lastDollProfile;
  }

  async reportSanctuaryInteraction({ event, sourceId, summary, metadata } = {}) {
    if (!this.enableApi || this.mode !== 'brain-api') {
      return { ok: false, skippedReason: 'bridge_not_live' };
    }
    const cleanEvent = String(event || '').trim();
    const cleanSourceId = String(sourceId || '').trim().slice(0, 120);
    if (!cleanEvent || !cleanSourceId) {
      return { ok: false, skippedReason: 'invalid_payload' };
    }
    const nowMs = Date.now();
    const prevMs = this._lastInteractAt.get(cleanEvent) || 0;
    if (this.interactCooldownMs > 0 && nowMs - prevMs < this.interactCooldownMs) {
      return { ok: false, skippedReason: 'cooldown' };
    }
    this._lastInteractAt.set(cleanEvent, nowMs);
    try {
      const payload = {
        event: cleanEvent,
        sourceId: cleanSourceId,
        ...(summary ? { summary: sanitizePublicText(summary, 220) } : {}),
        ...(metadata && typeof metadata === 'object' ? { metadata } : {}),
      };
      const result = await this._fetchJson('/v1/dolls/interact', 2000, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return { ok: true, result };
    } catch (err) {
      return { ok: false, skippedReason: err?.message || 'interact-failed' };
    }
  }

  async chatWithAria(message, { sessionId = 'yongyeon-sanctuary', worldObservation, worldState } = {}) {
    const cleanMsg = sanitizePublicText(message, 400);
    if (this.enableApi && (this.mode === 'brain-api' || !this.lastError)) {
      try {
        const prompt = `${worldObservation || ''}\n${SANCTUARY_ACTION_GUIDE}\n\n[용연 성역 대화]\n${cleanMsg}`.trim();
        const res = await fetch(`${this.apiUrl}/v1/sessions/${encodeURIComponent(sessionId)}/chat`, {
          method: 'POST',
          headers: this._headers(),
          body: JSON.stringify({ message: prompt, input: prompt }),
          redirect: 'error',
          signal: AbortSignal.timeout(45_000),
        });
        if (res.ok) {
          const data = await res.json();
          const rawReply = sanitizePublicText(data?.output || data?.response || data?.reply || '', 720);
          if (rawReply) {
            this.mode = 'brain-api';
            const parsed = parseAriaChoreography(rawReply, cleanMsg, inferSanctuaryAction);
            return {
              source: 'brain-api',
              reply: parsed.cleanReply || rawReply,
              expression: parsed.expression,
              suggestedAction: parsed.actions[0] || null,
              actions: parsed.actions,
              motionClip: parsed.motionClip,
              choreography: parsed,
            };
          }
        }
      } catch {
        // Fall through to grounded local sanctuary dialogue
      }
    }

    const local = buildLocalAriaReply(cleanMsg, worldState, this.lastDollProfile);
    const parsed = parseAriaChoreography(local.reply, cleanMsg, () => local);
    return {
      ...local,
      brainUnavailable: this.enableApi,
      reply: parsed.cleanReply,
      motionClip: parsed.motionClip,
      actions: local.suggestedAction ? [local.suggestedAction] : [],
      choreography: parsed,
    };
  }

  async chatInLiveStudio(message, { sessionId = 'aria-live-studio-r1', studioState = {}, worldState = null, isIdleMonologue = false, signal } = {}) {
    if (isIdleMonologue) {
      return buildIdleMonologue({ studioState });
    }
    const cleanMsg = sanitizePublicText(message, 400);
    if (this.enableApi && (this.mode === 'brain-api' || !this.lastError)) {
      try {
        const prompt = buildLiveStudioPrompt(cleanMsg, studioState, worldState);
        const res = await fetch(`${this.apiUrl}/v1/sessions/${encodeURIComponent(sessionId)}/broadcast`, {
          method: 'POST',
          headers: this._headers(),
          body: JSON.stringify({ message: prompt, input: prompt }),
          redirect: 'error',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
        });
        if (res.ok) {
          const data = await res.json();
          const rawReply = sanitizePublicText(data?.output || data?.response || data?.reply || '', 900);
          if (rawReply) {
            this.mode = 'brain-api';
            const parsed = parseLiveStudioReply(rawReply, {
              mode: studioState?.mode || 'broadcast',
              message: cleanMsg,
            });
            return {
              source: 'brain-api',
              reply: parsed.cleanReply,
              emotion: parsed.emotion,
              expression: parsed.expression,
              motionClip: parsed.motionClip,
              choices: parsed.choices,
              moodDelta: parsed.emotion === 'happy' || parsed.emotion === 'shy' ? 2 : 1,
            };
          }
        }
      } catch {
        // Fall through to grounded local live studio dialogue
      }
    }
    return buildLocalLiveReply(cleanMsg, {
      studioState,
      worldState,
      dollProfile: this.lastDollProfile,
    });
  }

  startEventStream(onEvent) {
    if (!this.enableApi || this.mode !== 'brain-api' || typeof onEvent !== 'function') return false;
    if (this._sseAbort) return true;
    const ac = new AbortController();
    this._sseAbort = ac;

    (async () => {
      try {
        const res = await fetch(`${this.apiUrl}/v1/events/stream`, {
          headers: { ...this._headers(), Accept: 'text/event-stream' },
          redirect: 'error',
          signal: ac.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let currentEvent = 'message';
        while (!ac.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line) {
              currentEvent = 'message';
              continue;
            }
            if (line.startsWith('event:')) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              const raw = line.slice(5).trim();
              if (!raw) continue;
              try {
                onEvent(currentEvent, JSON.parse(raw));
              } catch {}
            }
          }
        }
      } catch {
        // The next successful snapshot sync will reconnect this stream.
      } finally {
        if (this._sseAbort === ac) this._sseAbort = null;
      }
    })();

    return true;
  }

  stopEventStream() {
    if (this._sseAbort) {
      try { this._sseAbort.abort(); } catch {}
      this._sseAbort = null;
    }
  }

  getSetupSnapshot() {
    const meta = this.enableApi || this.enableLocalMirror ? readLocalSetupMetadata(this.dataDir, resolveBrainHome()) : {};
    return {
      mode: this.mode,
      ...meta,
    };
  }

  getStatus() {
    return {
      mode: this.mode,
      apiUrl: this.apiUrl,
      hasToken: Boolean(this.token),
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
      dollMounted: Boolean(this.lastDollProfile?.mounted),
      botRoleCount: this.lastBotRoles.length,
      companionEnabled: Boolean(this.lastCompanion?.enabled),
    };
  }

  getBotOperationsSnapshot() {
    return {
      mode: this.mode,
      lastSyncedAt: this.lastSyncedAt,
      dollProfile: this.lastDollProfile,
      botRoles: this.lastBotRoles,
      botBindings: this.lastBotBindings,
      connectionsHealth: this.lastConnectionsHealth,
      botBudgets: this.lastBotBudgets,
      proactiveOutbox: this.lastProactiveOutbox,
      companion: this.lastCompanion,
    };
  }

  async getCompanionConfig() {
    if (!this.enableApi || this.mode !== 'brain-api') {
      return { ok: true, available: false, offline: true, companion: this.lastCompanion };
    }
    try {
      const data = await this._fetchJson('/v1/dolls/companion', 3000);
      this.lastCompanion = normalizeCompanionConfig(data);
      return { ok: true, available: true, companion: this.lastCompanion };
    } catch {
      return { ok: true, available: false, offline: true, companion: this.lastCompanion };
    }
  }

  async updateCompanionConfig(patch = {}) {
    if (!this.enableApi) {
      return { ok: false, statusCode: 503, error: 'Brain API bridge disabled' };
    }
    try {
      const res = await fetch(`${this.apiUrl}/v1/dolls/companion`, {
        method: 'PUT',
        headers: this._headers(),
        body: JSON.stringify(patch && typeof patch === 'object' ? patch : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, statusCode: res.status, error: data?.error || `HTTP ${res.status}` };
      }
      this.mode = 'brain-api';
      this.lastCompanion = normalizeCompanionConfig(data);
      return { ok: true, available: true, companion: this.lastCompanion };
    } catch (err) {
      return { ok: false, statusCode: 502, error: err?.message || 'companion-update-failed' };
    }
  }

  async getVoiceStatus() {
    if (!this.enableApi || this.mode !== 'brain-api') {
      return { ok: false, reason: 'bridge_not_live' };
    }
    try {
      const status = await this._fetchJson('/v1/voice/status', 3000);
      return { ok: true, status };
    } catch (err) {
      return { ok: false, reason: err?.message || 'voice-status-failed' };
    }
  }

  async synthesizeVoice({ text, language, allowOsLocalFallback = false, signal } = {}) {
    if (!this.enableApi || this.mode !== 'brain-api') {
      return { ok: false, fallback: 'local', reason: 'bridge_not_live', source: 'brain-api' };
    }
    try {
      const timeoutSig = AbortSignal.timeout(20_000);
      const res = await fetch(`${this.apiUrl}/v1/voice/tts`, {
        method: 'POST',
        headers: this._headers(),
        body: JSON.stringify({
          text: String(text || '').trim(),
          ...(language ? { language: String(language) } : {}),
          allowOsLocalFallback: Boolean(allowOsLocalFallback),
        }),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig,
      });
      const ct = String(res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ct.startsWith('audio/')) {
        const arr = await res.arrayBuffer();
        const buffer = Buffer.from(arr);
        return {
          ok: true,
          buffer,
          contentType: ct.split(';')[0] || 'audio/wav',
          provider: res.headers.get('x-tts-provider') || 'brain',
          source: 'brain-api',
        };
      }
      const data = await res.json().catch(() => ({}));
      return {
        ok: false,
        fallback: data?.fallback,
        reason: data?.error || `HTTP ${res.status}`,
        source: 'brain-api',
      };
    } catch (err) {
      return { ok: false, reason: err?.message || 'brain-tts-failed', source: 'brain-api' };
    }
  }

  async dispatchBrainSession({ sessionId, message, incognito = false, signal } = {}) {
    if (!this.enableApi) {
      return { ok: false, source: 'brain-api', sessionId, error: 'Brain API bridge disabled' };
    }
    const cleanSession = String(sessionId || 'mobile-dispatch').trim().slice(0, 96);
    const cleanMsg = sanitizePublicText(message, 2000);
    if (!cleanMsg) {
      return { ok: false, source: 'brain-api', sessionId: cleanSession, error: 'message is required' };
    }
    try {
      const timeoutSig = AbortSignal.timeout(60_000);
      const res = await fetch(`${this.apiUrl}/v1/sessions/${encodeURIComponent(cleanSession)}/chat`, {
        method: 'POST',
        headers: this._headers(),
        body: JSON.stringify({
          message: cleanMsg,
          input: cleanMsg,
          ...(incognito ? { incognito: true } : {}),
        }),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeoutSig]) : timeoutSig,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          source: 'brain-api',
          sessionId: cleanSession,
          error: data?.error || `HTTP ${res.status}`,
          isAborted: Boolean(data?.isAborted),
        };
      }
      this.mode = 'brain-api';
      return {
        ok: true,
        source: 'brain-api',
        sessionId: cleanSession,
        reply: sanitizePublicText(data?.output || data?.response || data?.reply || '', 2000),
        isAborted: Boolean(data?.isAborted),
      };
    } catch (err) {
      const aborted = Boolean(signal?.aborted || err?.name === 'AbortError');
      return {
        ok: false,
        source: 'brain-api',
        sessionId: cleanSession,
        error: aborted ? 'Cancelled' : (err?.message || 'brain-dispatch-failed'),
        isAborted: aborted,
      };
    }
  }

  getRoutineCards() {
    return projectBrainRoutineCards({
      overview: this.lastOverview,
      bridgeStatus: this.getStatus(),
    });
  }

  async listWorkDeck() {
    if (!this.enableApi) {
      return { available: false, reason: 'bridge_disabled', actions: [], sequences: [] };
    }
    try {
      const [actionsRes, sequencesRes] = await Promise.all([
        this._fetchJson('/v1/deck/actions', 3000),
        this._fetchJson('/v1/deck/sequences', 3000).catch(() => ({ sequences: [] })),
      ]);
      this.mode = 'brain-api';
      return {
        available: true,
        actions: Array.isArray(actionsRes?.actions) ? actionsRes.actions : [],
        sequences: Array.isArray(sequencesRes?.sequences) ? sequencesRes.sequences : [],
      };
    } catch (err) {
      return {
        available: false,
        reason: err?.message || 'brain-api-unreachable',
        actions: [],
        sequences: [],
      };
    }
  }

  async invokeWorkDeckAction(actionId, { expectedRevision, clientIdempotencyKey } = {}) {
    if (!this.enableApi) {
      return { ok: false, statusCode: 503, error: 'Brain API bridge disabled' };
    }
    const cleanId = String(actionId || '').trim();
    if (!cleanId) {
      return { ok: false, statusCode: 400, error: 'actionId is required' };
    }
    try {
      const payload = {
        ...(typeof expectedRevision === 'number' ? { expectedRevision } : {}),
        ...(typeof clientIdempotencyKey === 'string' && clientIdempotencyKey.trim()
          ? { clientIdempotencyKey: clientIdempotencyKey.trim() }
          : {}),
      };
      const res = await fetch(`${this.apiUrl}/v1/deck/actions/${encodeURIComponent(cleanId)}/invocations`, {
        method: 'POST',
        headers: this._headers(),
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          statusCode: res.status,
          error: data?.message || data?.error || `HTTP ${res.status}`,
          errorCode: data?.errorCode,
        };
      }
      this.mode = 'brain-api';
      return { ok: true, statusCode: res.status, invocation: data?.invocation || null };
    } catch (err) {
      return { ok: false, statusCode: 502, error: err?.message || 'deck-invoke-failed' };
    }
  }

  async runWorkDeckSequence(sequenceId, { expectedRevision, clientIdempotencyKey } = {}) {
    if (!this.enableApi) {
      return { ok: false, statusCode: 503, error: 'Brain API bridge disabled' };
    }
    const cleanId = String(sequenceId || '').trim();
    if (!cleanId) {
      return { ok: false, statusCode: 400, error: 'sequenceId is required' };
    }
    try {
      const payload = {
        ...(typeof expectedRevision === 'number' ? { expectedRevision } : {}),
        ...(typeof clientIdempotencyKey === 'string' && clientIdempotencyKey.trim()
          ? { clientIdempotencyKey: clientIdempotencyKey.trim() }
          : {}),
      };
      const res = await fetch(`${this.apiUrl}/v1/deck/sequences/${encodeURIComponent(cleanId)}/runs`, {
        method: 'POST',
        headers: this._headers(),
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          statusCode: res.status,
          error: data?.message || data?.error || `HTTP ${res.status}`,
          errorCode: data?.errorCode,
        };
      }
      this.mode = 'brain-api';
      return { ok: true, statusCode: res.status, run: data?.run || null };
    } catch (err) {
      return { ok: false, statusCode: 502, error: err?.message || 'deck-sequence-failed' };
    }
  }
}
