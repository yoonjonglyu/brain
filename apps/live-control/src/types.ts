// apps/live-control/src/types.ts
// Shared type contracts for real-time voice + screen desktop control

export type LiveSessionState = 'idle' | 'connecting' | 'active' | 'paused' | 'stopped';

export interface LiveOverlayAnnotation {
  id: string;
  kind: 'circle' | 'banner' | 'cursor';
  label: string;
  x?: number;
  y?: number;
  radius?: number;
  color?: string;
  createdAt: string;
}

export interface LiveControlConfig {
  /** Base screen capture interval in ms (default: 1000ms = 1fps). */
  frameIntervalMs?: number;
  /** Minimum frame-diff ratio before streaming a new frame (default: 0.015). */
  frameChangeThreshold?: number;
  /** Auto-pause live streaming after this many ms of inactivity (default: 120_000ms = 2 min). */
  idlePauseMs?: number;
  /** Require push-to-talk or explicit confirmation before executing voice-triggered tool calls. */
  pushToTalkDefault?: boolean;
  /** Model ID for Gemini Live API. */
  model?: string;
  /** Optional native Windows click-through overlay (prototype opt-in, default: false). */
  enableNativeOverlay?: boolean;
  /** Optional custom system instruction (e.g. bound Doll companion persona). */
  systemInstruction?: string;
}

export interface LiveControlStats {
  state: LiveSessionState;
  startedAt: string | null;
  lastActivityAt: string | null;
  framesCaptured: number;
  framesSent: number;
  framesSkipped: number;
  audioChunksSent: number;
  toolCallsExecuted: number;
  toolCallsBlocked: number;
  bargeInCount: number;
  activeAnnotations: number;
}
