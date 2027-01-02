// apps/live-control/src/live-bridge.ts
// Gemini Live Bidirectional Audio + Video/Screen Streaming Bridge (SSE downstream + HTTP upstream)

import { randomUUID } from 'crypto';
import type http from 'http';
import { LiveSessionClient, type LiveSessionClientConfig } from './live-session-client.js';
import { registerLiveKillSwitchHook } from './kill-switch.js';

export type LiveSystemInstructionResolver = (requested?: string) => string | undefined;

export interface LiveBridgeSessionOptions {
  model?: string;
  modalities?: Array<'TEXT' | 'AUDIO'>;
  systemInstruction?: string;
  bindCompanion?: boolean;
  resolveSystemInstruction?: LiveSystemInstructionResolver;
  apiKey?: string;
  signal?: AbortSignal;
  clientFactory?: (cfg: LiveSessionClientConfig) => LiveSessionClient;
}

export interface LiveBridgeSessionSummary {
  sessionId: string;
  model: string;
  modalities: Array<'TEXT' | 'AUDIO'>;
  state: 'connecting' | 'ready' | 'closed';
  startedAt: string;
  audioChunksIn: number;
  videoFramesIn: number;
  audioChunksOut: number;
  textChunksOut: number;
  listeners: number;
}

interface ManagedLiveSession {
  sessionId: string;
  model: string;
  modalities: Array<'TEXT' | 'AUDIO'>;
  state: 'connecting' | 'ready' | 'closed';
  startedAt: string;
  client: LiveSessionClient;
  listeners: Set<http.ServerResponse>;
  audioChunksIn: number;
  videoFramesIn: number;
  audioChunksOut: number;
  textChunksOut: number;
  unregisterKillSwitch: () => void;
}

const DEFAULT_LIVE_MODEL = 'models/gemini-2.5-flash-native-audio-preview';

export class LiveStreamBridge {
  private static instance: LiveStreamBridge | null = null;
  private sessions = new Map<string, ManagedLiveSession>();
  private systemInstructionResolver: LiveSystemInstructionResolver | null = null;

  public setSystemInstructionResolver(resolver: LiveSystemInstructionResolver | null): void {
    this.systemInstructionResolver = resolver;
  }

  public static getInstance(): LiveStreamBridge {
    if (!LiveStreamBridge.instance) {
      LiveStreamBridge.instance = new LiveStreamBridge();
    }
    return LiveStreamBridge.instance;
  }

  public isGeminiConfigured(): boolean {
    const key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
    return Boolean(key.trim() && key.trim() !== 'EMPTY');
  }

  public getDefaultModel(): string {
    return (process.env.BRAIN_LIVE_MODEL || DEFAULT_LIVE_MODEL).trim();
  }

  private emitSse(session: ManagedLiveSession, event: string, payload: Record<string, any>): void {
    const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of Array.from(session.listeners)) {
      try {
        if (!res.writableEnded) {
          res.write(data);
        } else {
          session.listeners.delete(res);
        }
      } catch {
        session.listeners.delete(res);
      }
    }
  }

  public async createSession(options: LiveBridgeSessionOptions = {}): Promise<LiveBridgeSessionSummary> {
    options.signal?.throwIfAborted();
    const sessionId = `live-${randomUUID()}`;
    const model = (options.model || this.getDefaultModel()).trim();
    const modalities: Array<'TEXT' | 'AUDIO'> =
      Array.isArray(options.modalities) && options.modalities.length > 0
        ? options.modalities
        : ['AUDIO'];

    const requestedInstruction = typeof options.systemInstruction === 'string' && options.systemInstruction.trim()
      ? options.systemInstruction.trim()
      : undefined;
    let resolvedInstruction = requestedInstruction;
    const resolver = options.resolveSystemInstruction ?? (options.bindCompanion !== false ? this.systemInstructionResolver : null);
    if (resolver) {
      try {
        const candidate = resolver(requestedInstruction);
        if (typeof candidate === 'string' && candidate.trim()) {
          resolvedInstruction = candidate.trim();
        }
      } catch {
        // Keep fallback instruction if companion resolver fails.
      }
    }

    const clientCfg: LiveSessionClientConfig = {
      model,
      apiKey: options.apiKey,
      responseModalities: modalities,
      systemInstruction:
        resolvedInstruction ||
        'You are Brain Live, a concise, helpful real-time multimodal assistant. Respond naturally to spoken audio and visual screen/camera frames.',
    };
    const client = options.clientFactory ? options.clientFactory(clientCfg) : new LiveSessionClient(clientCfg);

    const managed: ManagedLiveSession = {
      sessionId,
      model,
      modalities,
      state: 'connecting',
      startedAt: new Date().toISOString(),
      client,
      listeners: new Set<http.ServerResponse>(),
      audioChunksIn: 0,
      videoFramesIn: 0,
      audioChunksOut: 0,
      textChunksOut: 0,
      unregisterKillSwitch: () => {},
    };

    const current = () => this.sessions.get(sessionId) === managed && managed.state !== 'closed';
    client.on('ready', () => {
      if (!current() || managed.state !== 'connecting') return;
      managed.state = 'ready';
      this.emitSse(managed, 'ready', { sessionId, model, modalities });
    });
    client.on('text', (text: string) => {
      if (!current() || managed.state !== 'ready') return;
      managed.textChunksOut++;
      this.emitSse(managed, 'text', { text });
    });
    client.on('audio', (chunk: { data: string; mimeType: string }) => {
      if (!current() || managed.state !== 'ready') return;
      managed.audioChunksOut++;
      this.emitSse(managed, 'audio', chunk);
    });
    client.on('transcript', (tr: { role: string; text: string }) => {
      if (!current() || managed.state !== 'ready') return;
      this.emitSse(managed, 'transcript', tr);
    });
    client.on('interrupted', () => {
      if (!current() || managed.state !== 'ready') return;
      this.emitSse(managed, 'interrupted', { sessionId });
    });
    client.on('turnComplete', () => {
      if (!current() || managed.state !== 'ready') return;
      this.emitSse(managed, 'turnComplete', { sessionId });
    });
    client.on('error', () => {
      if (!current()) return;
      this.emitSse(managed, 'error', { sessionId, message: 'Live transport failed' });
      this.stopSession(sessionId, 'transport-error');
    });
    client.on('close', () => {
      if (!current()) return;
      managed.state = 'closed';
      this.emitSse(managed, 'closed', { sessionId });
      this.cleanupSession(sessionId);
    });

    managed.unregisterKillSwitch = registerLiveKillSwitchHook((reason: string) => {
      this.stopSession(sessionId, `kill-switch:${reason}`);
    });

    this.sessions.set(sessionId, managed);
    const abort = () => this.stopSession(sessionId, 'request-aborted');
    options.signal?.addEventListener('abort', abort, { once: true });
    try {
      await client.connect();
      if (!this.sessions.has(sessionId)) throw new Error('Live session cancelled');
    } catch (err) {
      this.cleanupSession(sessionId);
      throw err;
    } finally {
      options.signal?.removeEventListener('abort', abort);
    }

    return this.toSummary(managed);
  }

  public attachSseListener(sessionId: string, req: http.IncomingMessage, res: http.ServerResponse): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(`event: connected\ndata: ${JSON.stringify(this.toSummary(session))}\n\n`);
    session.listeners.add(res);

    const keepAlive = setInterval(() => {
      if (res.writableEnded) {
        detach();
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        detach();
      }
    }, 15_000);
    if (typeof keepAlive.unref === 'function') keepAlive.unref();

    // IncomingMessage.close can mean the GET request was fully read.
    // Only a lost response stream or an aborted request ends the listener.
    const detach = () => {
      clearInterval(keepAlive);
      session.listeners.delete(res);
      if (session.state !== 'closed' && session.listeners.size === 0) {
        this.stopSession(sessionId, 'stream-detached');
      }
    };
    req.once('aborted', detach);
    res.once?.('close', detach);
    return true;
  }

  public pushMedia(
    sessionId: string,
    payload: { kind: 'audio' | 'video' | 'text'; data: string; mimeType?: string; turnComplete?: boolean }
  ): { ok: boolean; error?: string } {
    const session = this.sessions.get(sessionId);
    if (!session || session.state === 'closed') {
      return { ok: false, error: `Live session not found or closed: ${sessionId}` };
    }
    if (session.state !== 'ready') return { ok: false, error: 'Live session is not ready.' };
    if (!payload || typeof payload.data !== 'string' || !payload.data) {
      return { ok: false, error: 'Missing media data payload.' };
    }
    if (payload.kind === 'audio') {
      session.client.sendAudioChunk(payload.data, payload.mimeType || 'audio/pcm;rate=16000');
      session.audioChunksIn++;
      return { ok: true };
    }
    if (payload.kind === 'video') {
      session.client.sendVideoFrame(payload.data, payload.mimeType || 'image/jpeg');
      session.videoFramesIn++;
      return { ok: true };
    }
    if (payload.kind === 'text') {
      session.client.sendTextTurn(payload.data, payload.turnComplete !== false);
      return { ok: true };
    }
    return { ok: false, error: `Unsupported media kind: ${String((payload as any).kind)}` };
  }

  public stopSession(sessionId: string, reason: string = 'user-stop'): boolean {
    const session = this.sessions.get(sessionId);
    if (!session || session.state === 'closed') return false;
    session.state = 'closed';
    try {
      session.client.disconnect(reason);
    } catch {}
    this.emitSse(session, 'closed', { sessionId });
    this.cleanupSession(sessionId);
    return true;
  }

  public stopAll(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.stopSession(id, 'server-shutdown');
    }
  }

  public listSessions(): LiveBridgeSessionSummary[] {
    return Array.from(this.sessions.values()).map((s) => this.toSummary(s));
  }

  private cleanupSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.unregisterKillSwitch();
    for (const res of Array.from(session.listeners)) {
      try {
        if (!res.writableEnded) res.end();
      } catch {}
    }
    session.listeners.clear();
    this.sessions.delete(sessionId);
  }

  private toSummary(s: ManagedLiveSession): LiveBridgeSessionSummary {
    return {
      sessionId: s.sessionId,
      model: s.model,
      modalities: s.modalities,
      state: s.state,
      startedAt: s.startedAt,
      audioChunksIn: s.audioChunksIn,
      videoFramesIn: s.videoFramesIn,
      audioChunksOut: s.audioChunksOut,
      textChunksOut: s.textChunksOut,
      listeners: s.listeners.size,
    };
  }
}

export const liveStreamBridge = LiveStreamBridge.getInstance();
export default liveStreamBridge;
