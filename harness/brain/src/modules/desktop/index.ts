// src/modules/desktop/index.ts
export * from './types.js';
export { ComputerUseGuard, computerUseGuard, normalizeHotkeyCombo } from './computer-use-guard.js';
export {
  DesktopDriver,
  desktopDriver,
  clampNorm,
  normToPhysical,
  physicalToNorm,
  rectPhysicalToNorm,
} from './desktop-driver.js';
export { RemoteTunnelInspector, remoteTunnel, getLocalLanAddresses, type RemoteAccessReport } from './remote-tunnel.js';
export {
  DesktopSessionProbe,
  desktopSessionProbe,
  evaluateWindowsSessionState,
  type DesktopSessionHealth,
  type WindowsSessionSnapshot,
} from './session-probe.js';
export {
  AppCatalog,
  appCatalog,
  normalizeAppQuery,
  compactAppKey,
  scoreAppMatch,
  type AppCatalogSource,
  type InstalledAppEntry,
  type AppMatchResult,
} from './app-catalog.js';
export { computeBufferSha256, compareFrameBuffers, compareBase64Frames } from './frame-diff.js';
