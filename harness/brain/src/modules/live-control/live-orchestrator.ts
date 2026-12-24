// src/modules/live-control/live-orchestrator.ts
// Phase 2 Prototype: Orchestrates Gemini Live WebSocket session, change-triggered screen streaming,
// audio chunks, safety-gated tool execution, overlay annotations, idle auto-pause, and kill-switch.

import logger from '../../infra/log/index.js';
import { LiveSessionClient, type LiveFunctionCallEvent, type LiveToolDeclaration } from '../../models/live-session-client.js';
import { registerLiveKillSwitchHook } from '../../agent-tools/voice/index.js';
import { ScreenStreamer, type FrameCaptureFn } from './screen-streamer.js';
import { LiveSafetyGate } from './live-safety-gate.js';
import { OverlayBridge } from './overlay-bridge.js';
import type { LiveControlConfig, LiveControlStats, LiveSessionState } from './types.js';

export type LiveToolExecutor = (call: LiveFunctionCallEvent) => Promise<Record<string, any>>;
export type ActiveWindowProvider = () => Promise<{ processName?: string; title?: string } | null>;

export const DEFAULT_LIVE_DESKTOP_TOOLS: LiveToolDeclaration[] = [
  {
    name: 'desktop_click',
    description: 'Click at normalized or pixel coordinates on the active screen.',
    parameters: {
      type: 'object',
      properties: {
        x: { type: 'number' },
        y: { type: 'number' },
        label: { type: 'string' },
      },
      required: ['x', 'y'],
    },
  },
  {
    name: 'desktop_type',
    description: 'Type plain text into the focused window.',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
    },
  },
  {
    name: 'desktop_hotkey',
    description: 'Send a keyboard shortcut such as ctrl+c or alt+tab.',
    parameters: {
      type: 'object',
      properties: { keys: { type: 'string' } },
      required: ['keys'],
    },
  },
  {
    name: 'overlay_annotate',
    description: 'Draw an on-screen highlight circle or status banner to guide the user.',
    parameters: {
      type: 'object',
      properties: {
        label: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
      required: ['label'],
    },
  },
];

export interface LiveOrchestratorDeps {
  client?: LiveSessionClient;
  captureFrame?: FrameCaptureFn;
  executeTool?: LiveToolExecutor;
  getActiveWindow?: ActiveWindowProvider;
  safetyGate?: LiveSafetyGate;
  overlay?: OverlayBridge;
}

export class LiveControlOrchestrator {
  private _config: Required<LiveControlConfig>;
  private _client: LiveSessionClient | null;
  private _captureFrame?: FrameCaptureFn;
  private _executeTool?: LiveToolExecutor;
  private _getActiveWindow?: ActiveWindowProvider;
  private _safetyGate: LiveSafetyGate;
  private _overlay: OverlayBridge;
  private _streamer: ScreenStreamer | null = null;
  private _unregisterKillSwitch: (() => void) | null = null;
  private _idleTimer: NodeJS.Timeout | null = null;

  private _state: LiveSessionState = 'idle';
  private _startedAt: string | null = null;
  private _lastActivityAtMs = 0;
  private _audioChunksSent = 0;
  private _toolCallsExecuted = 0;
  private _toolCallsBlocked = 0;
  private _bargeInCount = 0;

  constructor(config: LiveControlConfig = {}, deps: LiveOrchestratorDeps = {}) {
    this._config = {
      frameIntervalMs: config.frameIntervalMs ?? 1000,
      frameChangeThreshold: config.frameChangeThreshold ?? 0.015,
      idlePauseMs: config.idlePauseMs ?? 120_000,
      pushToTalkDefault: config.pushToTalkDefault ?? true,
      model: config.model ?? 'models/gemini-2.5-flash-native-audio-preview',
      enableNativeOverlay: config.enableNativeOverlay ?? false,
    };
    this._client = deps.client ?? null;
    this._captureFrame = deps.captureFrame;
    this._executeTool = deps.executeTool;
    this._getActiveWindow = deps.getActiveWindow;
    this._safetyGate = deps.safetyGate ?? new LiveSafetyGate();
    this._overlay = deps.overlay ?? new OverlayBridge();
  }

  public get overlay(): OverlayBridge {
    return this._overlay;
  }

  public get state(): LiveSessionState {
    return this._state;
  }

  public async start(): Promise<void> {
    if (this._state === 'active' || this._state === 'connecting') return;
    this._state = 'connecting';

    const client =
      this._client ||
      new LiveSessionClient({
        model: this._config.model,
        systemInstruction:
          'You are a real-time desktop assistant. Observe screen frames and voice instructions, keep responses concise, and confirm before any risky action.',
        tools: DEFAULT_LIVE_DESKTOP_TOOLS,
      });
    this._client = client;

    client.removeAllListeners('toolCall');
    client.on('toolCall', (call: LiveFunctionCallEvent) => {
      void this._handleToolCall(call);
    });

    this._unregisterKillSwitch = registerLiveKillSwitchHook((reason) => this.stop(`kill-switch:${reason}`));
    try {
      await client.connect();
      if (this._state !== 'connecting') throw new Error('Live session cancelled');
    } catch (err) {
      this.stop('connection-failed');
      throw err;
    }
    this._state = 'active';
    this._startedAt = new Date().toISOString();
    this._touchActivity();
    this._overlay.showBanner('Live Control active (Press Esc x2 to stop)');

    if (this._captureFrame) {
      this._streamer = new ScreenStreamer({
        intervalMs: this._config.frameIntervalMs,
        changeThreshold: this._config.frameChangeThreshold,
        captureFrame: this._captureFrame,
        onFrame: (b64, mimeType) => {
          if (this._state === 'active') {
            client.sendVideoFrame(b64, mimeType);
            this._touchActivity();
          }
        },
      });
      this._streamer.start();
    }

    if (this._config.idlePauseMs > 0) {
      this._idleTimer = setInterval(() => {
        if (this._state === 'active' && Date.now() - this._lastActivityAtMs >= this._config.idlePauseMs) {
          this.pause('idle-timeout');
        }
      }, Math.min(15_000, Math.max(1000, Math.floor(this._config.idlePauseMs / 2))));
      this._idleTimer.unref?.();
    }

    logger.info(`[LiveControl] Prototype session started (model=${this._config.model}, interval=${this._config.frameIntervalMs}ms).`);
  }

  public sendAudioChunk(pcmBase64: string): boolean {
    if (this._state !== 'active' || !this._client?.isConnected) return false;
    this._client.sendAudioChunk(pcmBase64);
    this._audioChunksSent++;
    this._touchActivity();
    return true;
  }

  public async pushFrameNow(forceSend: boolean = true): Promise<{ sent: boolean; changeRatio: number }> {
    if (this._state !== 'active' || !this._streamer) return { sent: false, changeRatio: 0 };
    return this._streamer.tick(forceSend);
  }

  /**
   * Barge-in: clear current overlay highlights and steer the active live session immediately.
   */
  public bargeIn(steeringText: string): boolean {
    if (this._state !== 'active' || !this._client?.isConnected) return false;
    this._bargeInCount++;
    this._overlay.clear();
    this._overlay.showBanner(`Redirecting: ${steeringText.slice(0, 60)}`, '#F59E0B');
    this._client.sendTextTurn(steeringText, true);
    this._touchActivity();
    return true;
  }

  public pause(reason: string = 'user-pause'): void {
    if (this._state !== 'active') return;
    this._state = 'paused';
    this._streamer?.stop();
    this._overlay.showBanner(`Live Control paused (${reason})`, '#6B7280');
    logger.info(`[LiveControl] Session paused (${reason}).`);
  }

  public stop(reason: string = 'user-stop'): void {
    if (this._state === 'stopped' || this._state === 'idle') return;
    this._state = 'stopped';
    this._streamer?.stop();
    this._streamer = null;
    if (this._idleTimer) {
      clearInterval(this._idleTimer);
      this._idleTimer = null;
    }
    this._unregisterKillSwitch?.();
    this._unregisterKillSwitch = null;
    this._overlay.clear();
    this._client?.disconnect(reason);
    logger.info(`[LiveControl] Session stopped (${reason}).`);
  }

  public getStats(): LiveControlStats {
    return {
      state: this._state,
      startedAt: this._startedAt,
      lastActivityAt: this._lastActivityAtMs ? new Date(this._lastActivityAtMs).toISOString() : null,
      framesCaptured: this._streamer?.framesCaptured ?? 0,
      framesSent: this._streamer?.framesSent ?? 0,
      framesSkipped: this._streamer?.framesSkipped ?? 0,
      audioChunksSent: this._audioChunksSent,
      toolCallsExecuted: this._toolCallsExecuted,
      toolCallsBlocked: this._toolCallsBlocked,
      bargeInCount: this._bargeInCount,
      activeAnnotations: this._overlay.getAnnotations().length,
    };
  }

  private _touchActivity(): void {
    this._lastActivityAtMs = Date.now();
  }

  private async _handleToolCall(call: LiveFunctionCallEvent): Promise<void> {
    if (this._state !== 'active' || !this._client) return;
    this._touchActivity();

    const activeWindow = this._getActiveWindow ? await this._getActiveWindow().catch(() => null) : null;
    const decision = this._safetyGate.evaluateToolCall(call, activeWindow);
    if (!decision.allowed) {
      this._toolCallsBlocked++;
      this._overlay.showBanner(`Blocked: ${decision.code || 'SAFETY_GUARD'}`, '#EF4444');
      this._client.sendToolResponse(call.id, call.name, {
        ok: false,
        blocked: true,
        code: decision.code,
        reason: decision.reason,
      });
      return;
    }

    if (call.name === 'overlay_annotate') {
      const label = String(call.args?.label || '');
      if (typeof call.args?.x === 'number' && typeof call.args?.y === 'number') {
        this._overlay.highlightTarget(call.args.x, call.args.y, label);
      } else {
        this._overlay.showBanner(label);
      }
      this._toolCallsExecuted++;
      this._client.sendToolResponse(call.id, call.name, { ok: true, annotated: true });
      return;
    }

    if (call.name === 'desktop_click' && typeof call.args?.x === 'number' && typeof call.args?.y === 'number') {
      this._overlay.highlightTarget(call.args.x, call.args.y, String(call.args?.label || 'Click'));
    }

    try {
      const result = this._executeTool
        ? await this._executeTool(call)
        : { ok: false, error: 'Prototype executor not attached.' };
      this._toolCallsExecuted++;
      this._client.sendToolResponse(call.id, call.name, result);
      // Force one post-action frame capture so the model sees immediate feedback
      await this.pushFrameNow(true);
    } catch (err: any) {
      this._client.sendToolResponse(call.id, call.name, {
        ok: false,
        error: err?.message || String(err),
      });
    }
  }
}
