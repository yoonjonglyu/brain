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
