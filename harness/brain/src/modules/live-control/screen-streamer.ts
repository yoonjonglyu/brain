// src/modules/live-control/screen-streamer.ts
// Phase 2 Prototype: Change-triggered 1-2fps desktop frame streamer reusing desktop/frame-diff.ts
// Zero disk retention: frame buffers stay strictly in memory and are dropped after diff comparison.

import { compareFrameBuffers } from '../desktop/frame-diff.js';

export type FrameCaptureFn = () => Promise<{ buffer: Buffer; mimeType?: string } | null>;

export interface ScreenStreamerOptions {
  intervalMs?: number;
  changeThreshold?: number;
  captureFrame: FrameCaptureFn;
  onFrame: (frameBase64: string, mimeType: string) => void;
}

export class ScreenStreamer {
  private _intervalMs: number;
  private _changeThreshold: number;
  private _captureFrame: FrameCaptureFn;
  private _onFrame: (frameBase64: string, mimeType: string) => void;
  private _timer: NodeJS.Timeout | null = null;
  private _lastBuffer: Buffer | null = null;
  private _running = false;
  private _inFlight = false;

  public framesCaptured = 0;
  public framesSent = 0;
  public framesSkipped = 0;

  constructor(options: ScreenStreamerOptions) {
    this._intervalMs = Math.max(250, options.intervalMs ?? 1000);
    this._changeThreshold = options.changeThreshold ?? 0.015;
    this._captureFrame = options.captureFrame;
    this._onFrame = options.onFrame;
  }

  public get isRunning(): boolean {
    return this._running;
  }

  public start(): void {
    if (this._running) return;
    this._running = true;
    this._timer = setInterval(() => {
      void this.tick(false);
    }, this._intervalMs);
    this._timer.unref?.();
  }

  public stop(): void {
    this._running = false;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    // Zero retention: drop last frame buffer immediately on stop
    this._lastBuffer = null;
  }

  /**
   * Capture a single frame and stream it only if content changed (or forceSend=true after an action).
   */
  public async tick(forceSend: boolean = false): Promise<{ sent: boolean; changeRatio: number }> {
    if (this._inFlight) return { sent: false, changeRatio: 0 };
    this._inFlight = true;
    try {
      const captured = await this._captureFrame();
      if (!captured || !captured.buffer || captured.buffer.length === 0) {
        return { sent: false, changeRatio: 0 };
      }

      this.framesCaptured++;
      const mimeType = captured.mimeType || 'image/jpeg';

      if (!this._lastBuffer || forceSend) {
        this._lastBuffer = captured.buffer;
        this.framesSent++;
        this._onFrame(captured.buffer.toString('base64'), mimeType);
        return { sent: true, changeRatio: 1 };
      }

      const diff = compareFrameBuffers(this._lastBuffer, captured.buffer, this._changeThreshold);
      if (diff.changed) {
        this._lastBuffer = captured.buffer;
        this.framesSent++;
        this._onFrame(captured.buffer.toString('base64'), mimeType);
        return { sent: true, changeRatio: diff.changeRatio };
      }

      this.framesSkipped++;
      return { sent: false, changeRatio: diff.changeRatio };
    } finally {
      this._inFlight = false;
    }
  }
}
