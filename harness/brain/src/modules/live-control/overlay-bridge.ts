// src/modules/live-control/overlay-bridge.ts
// Phase 2 Prototype: On-screen annotation & HUD state bridge (click-through overlay contract)

import type { LiveOverlayAnnotation } from './types.js';

export class OverlayBridge {
  private _annotations: LiveOverlayAnnotation[] = [];
  private _maxAnnotations = 12;

  public showBanner(label: string, color: string = '#2563EB'): LiveOverlayAnnotation {
    const ann: LiveOverlayAnnotation = {
      id: `banner-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'banner',
      label: String(label || '').slice(0, 140),
      color,
      createdAt: new Date().toISOString(),
    };
    this._push(ann);
    return ann;
  }

  public highlightTarget(x: number, y: number, label: string, radius: number = 28): LiveOverlayAnnotation {
    const ann: LiveOverlayAnnotation = {
      id: `circle-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: 'circle',
      label: String(label || '').slice(0, 80),
      x: Math.round(x),
      y: Math.round(y),
      radius,
      color: '#10B981',
      createdAt: new Date().toISOString(),
    };
    this._push(ann);
    return ann;
  }

  public clear(): void {
    this._annotations = [];
  }

  public getAnnotations(): LiveOverlayAnnotation[] {
    return [...this._annotations];
  }

  private _push(ann: LiveOverlayAnnotation): void {
    this._annotations.push(ann);
    if (this._annotations.length > this._maxAnnotations) {
      this._annotations = this._annotations.slice(-this._maxAnnotations);
    }
  }
}
