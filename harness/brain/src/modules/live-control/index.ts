// src/modules/live-control/index.ts
// Phase 2 Prototype Export Facade for Real-Time Voice & Desktop Control

export * from './types.js';
export { ScreenStreamer, type FrameCaptureFn, type ScreenStreamerOptions } from './screen-streamer.js';
export { LiveSafetyGate } from './live-safety-gate.js';
export { OverlayBridge } from './overlay-bridge.js';
export {
  LiveControlOrchestrator,
  DEFAULT_LIVE_DESKTOP_TOOLS,
  type LiveOrchestratorDeps,
  type LiveToolExecutor,
  type ActiveWindowProvider,
} from './live-orchestrator.js';
export {
  LiveSessionClient,
  type LiveTransport,
  type LiveToolDeclaration,
  type LiveSessionClientConfig,
  type LiveFunctionCallEvent,
} from '../../models/live-session-client.js';

import { LiveControlOrchestrator } from './live-orchestrator.js';
export const liveControl = new LiveControlOrchestrator();
export default liveControl;
