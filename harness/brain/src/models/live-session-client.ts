// src/models/live-session-client.ts
// Phase 2 Prototype: Bidirectional Gemini Live API (WebSocket) streaming client
// Supports audio PCM chunks, JPEG video frames, text barge-in, and real-time function calling.

import { EventEmitter } from 'events';
import config from '../infra/config/index.js';
import logger from '../infra/log/index.js';

export interface LiveTransport {
  connect(url: string): Promise<void>;
  send(payload: string): void;
  close(code?: number, reason?: string): void;
  onMessage(handler: (raw: string) => void): void;
  onClose(handler: (code?: number, reason?: string) => void): void;
  onError(handler: (err: Error) => void): void;
}

export interface LiveToolDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, any>;
}

export interface LiveSessionClientConfig {
  model?: string;
  apiKey?: string;
  endpointUrl?: string;
  systemInstruction?: string;
  responseModalities?: Array<'TEXT' | 'AUDIO'>;
  tools?: LiveToolDeclaration[];
  transport?: LiveTransport;
}

export interface LiveFunctionCallEvent {
  id: string;
  name: string;
  args: Record<string, any>;
}

/**
 * Default Node.js global WebSocket transport (Node >= 22 provides global WebSocket).
 */
class NativeWebSocketTransport implements LiveTransport {
  private _ws: any = null;
  private _onMessage?: (raw: string) => void;
  private _onClose?: (code?: number, reason?: string) => void;
  private _onError?: (err: Error) => void;

  async connect(url: string): Promise<void> {
    const WsCtor = (globalThis as any).WebSocket;
    if (typeof WsCtor !== 'function') {
      throw new Error('Global WebSocket is unavailable in this Node runtime (Node >= 22 required).');
    }
    await new Promise<void>((resolve, reject) => {
      const ws = new WsCtor(url);
      this._ws = ws;
      ws.binaryType = 'arraybuffer';
      const timer = setTimeout(() => {
        reject(new Error('Live WebSocket connection timed out'));
        if (this._ws === ws) this.close();
      }, 15_000);
      ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });
      ws.addEventListener('error', (ev: any) => {
        const err = new Error(ev?.message || 'Live WebSocket connection error');
        clearTimeout(timer);
        reject(err);
        if (this._ws === ws && this._onError) this._onError(err);
      });
      ws.addEventListener('message', (ev: any) => {
        if (this._ws !== ws) return;
        const raw = typeof ev?.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8');
        if (this._onMessage) this._onMessage(raw);
      });
      ws.addEventListener('close', (ev: any) => {
        clearTimeout(timer);
        reject(new Error('Live WebSocket closed before connection completed'));
        if (this._ws === ws && this._onClose) this._onClose(ev?.code, ev?.reason);
      });
    });
  }

  send(payload: string): void {
    if (!this._ws || this._ws.readyState !== 1) {
      throw new Error('Live WebSocket is not open.');
    }
    this._ws.send(payload);
  }

  close(code: number = 1000, reason: string = 'normal'): void {
    try {
      this._ws?.close(code, reason);
    } catch {}
    this._ws = null;
  }

  onMessage(handler: (raw: string) => void): void {
    this._onMessage = handler;
  }
  onClose(handler: (code?: number, reason?: string) => void): void {
    this._onClose = handler;
  }
  onError(handler: (err: Error) => void): void {
    this._onError = handler;
  }
}

export class LiveSessionClient extends EventEmitter {
  private _config: LiveSessionClientConfig;
  private _transport: LiveTransport;
  private _connected = false;
  private _connecting = false;
  private _cancelled = false;
  private _sentChunks = 0;

  constructor(config: LiveSessionClientConfig = {}) {
    super();
    this._config = config;
    this._transport = config.transport || new NativeWebSocketTransport();
  }

  public get isConnected(): boolean {
    return this._connected;
  }

  public get sentChunks(): number {
    return this._sentChunks;
  }

  private _resolveUrl(): string {
    if (this._config.endpointUrl) return this._config.endpointUrl;
    const cfgKey = config.get('keys.gemini');
    const apiKey =
      this._config.apiKey ||
      (typeof cfgKey === 'string' && cfgKey.trim() && cfgKey.trim() !== 'EMPTY' ? cfgKey.trim() : '') ||
      process.env.GEMINI_API_KEY ||
      '';
    const base = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
    return apiKey ? `${base}?key=${encodeURIComponent(apiKey)}` : base;
  }

  public async connect(): Promise<void> {
    if (this._connected) return;
    if (this._connecting) throw new Error('Live connection already pending');
    this._connecting = true;
    this._cancelled = false;
    const url = this._resolveUrl();

    this._transport.onMessage((raw) => { if (!this._cancelled) this._handleIncomingMessage(raw); });
    this._transport.onClose((code, reason) => {
      this._connected = false;
      this.emit('close', { code, reason });
    });
    this._transport.onError((err) => {
      if (this.listenerCount('error') > 0) this.emit('error', err);
    });

    try {
      await this._transport.connect(url);
      if (this._cancelled) throw new Error('Live connection cancelled');
      this._connected = true;

      const model = this._config.model || 'models/gemini-2.5-flash-native-audio-preview';
      const modalities =
        Array.isArray(this._config.responseModalities) && this._config.responseModalities.length > 0
          ? this._config.responseModalities
          : ['TEXT'];
      const setupPayload: Record<string, any> = {
        setup: {
          model,
          generationConfig: {
            responseModalities: modalities,
          },
          ...(this._config.systemInstruction
            ? { systemInstruction: { parts: [{ text: this._config.systemInstruction }] } }
            : {}),
          ...(Array.isArray(this._config.tools) && this._config.tools.length > 0
            ? { tools: [{ functionDeclarations: this._config.tools }] }
            : {}),
        },
      };
      this._transport.send(JSON.stringify(setupPayload));
      this.emit('connected', { model, modalities });
    } catch (err) {
      this._connected = false;
      this._transport.close();
      throw err;
    } finally {
      this._connecting = false;
    }
  }

  /**
   * Stream a raw PCM16 16kHz mono audio chunk (zero disk retention).
   */
  public sendAudioChunk(pcmBase64: string, mimeType: string = 'audio/pcm;rate=16000'): void {
    if (!this._connected) return;
    this._transport.send(
      JSON.stringify({
        realtimeInput: {
          mediaChunks: [{ mimeType, data: pcmBase64 }],
        },
      })
    );
    this._sentChunks++;
  }

  /**
   * Stream a JPEG/PNG desktop frame (zero disk retention).
   */
  public sendVideoFrame(frameBase64: string, mimeType: string = 'image/jpeg'): void {
    if (!this._connected) return;
    this._transport.send(
      JSON.stringify({
        realtimeInput: {
          mediaChunks: [{ mimeType, data: frameBase64 }],
        },
      })
    );
    this._sentChunks++;
  }

  /**
   * Send an immediate text turn or barge-in steering prompt.
   */
  public sendTextTurn(text: string, turnComplete: boolean = true): void {
    if (!this._connected) return;
    this._transport.send(
      JSON.stringify({
        clientContent: {
          turns: [{ role: 'user', parts: [{ text }] }],
          turnComplete,
        },
      })
    );
  }

  /**
   * Return function call execution results back to the Live session.
   */
  public sendToolResponse(callId: string, name: string, response: Record<string, any>): void {
    if (!this._connected) return;
    this._transport.send(
      JSON.stringify({
        toolResponse: {
          functionResponses: [{ id: callId, name, response }],
        },
      })
    );
  }

  public disconnect(reason: string = 'client-stop'): void {
    if (!this._connected && !this._connecting) return;
    this._cancelled = true;
    this._connected = false;
    this._transport.close(1000, reason);
  }

  private _handleIncomingMessage(raw: string): void {
    try {
      const msg = JSON.parse(raw);
      if (msg.setupComplete) {
        this.emit('ready');
      }
      if (msg.serverContent?.interrupted) {
        this.emit('interrupted');
      }
      if (typeof msg.serverContent?.inputTranscription?.text === 'string' && msg.serverContent.inputTranscription.text) {
        this.emit('transcript', { role: 'user', text: msg.serverContent.inputTranscription.text });
      }
      if (typeof msg.serverContent?.outputTranscription?.text === 'string' && msg.serverContent.outputTranscription.text) {
        this.emit('transcript', { role: 'model', text: msg.serverContent.outputTranscription.text });
      }
      const parts = msg.serverContent?.modelTurn?.parts;
      if (Array.isArray(parts)) {
        for (const p of parts) {
          if (typeof p?.text === 'string' && p.text.length > 0) {
            this.emit('text', p.text);
          }
          if (p?.inlineData?.data && typeof p.inlineData.mimeType === 'string' && p.inlineData.mimeType.startsWith('audio/')) {
            this.emit('audio', {
              data: p.inlineData.data,
              mimeType: p.inlineData.mimeType,
            });
          }
        }
      }
      if (msg.serverContent?.turnComplete) this.emit('turnComplete');
      const calls = msg.toolCall?.functionCalls;
      if (Array.isArray(calls)) {
        for (const call of calls) {
          const event: LiveFunctionCallEvent = {
            id: String(call.id || `call-${Date.now()}`),
            name: String(call.name || ''),
            args: call.args && typeof call.args === 'object' ? call.args : {},
          };
          this.emit('toolCall', event);
        }
      }
    } catch (err: any) {
      logger.debug(`[LiveSessionClient] Ignored unparseable live payload: ${err?.message || err}`);
    }
  }
}

export default LiveSessionClient;
