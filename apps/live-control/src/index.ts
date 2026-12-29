// apps/live-control/src/index.ts
// Export facade for @ryuis-brain/live-control

export * from './types.js';
export * from './kill-switch.js';
export * from './frame-diff.js';
export * from './safety-rules.js';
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
} from './live-session-client.js';
export {
  LiveStreamBridge,
  liveStreamBridge,
  type LiveBridgeSessionOptions,
  type LiveBridgeSessionSummary,
} from './live-bridge.js';
export { handleLiveRoutes } from './live-routes.js';

import { LiveControlOrchestrator } from './live-orchestrator.js';
export const liveControl = new LiveControlOrchestrator();
export default liveControl;
