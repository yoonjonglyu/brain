// src/agent-tools/system/index.ts
// Antigravity-grade System Diagnostics, Environment, & OS Computer Use skill

import {
  runPowershell,
  getDiagnosticsAsync,
  checkPortAsync,
  checkDependenciesAsync,
  getStorageUsageAsync,
  queryLogsAsync,
  cleanupLogsAsync,
  generateImageAsync,
  getHostResourcesAsync,
} from './diagnostics-ops.js';
import {
  listProcessesAsync,
  killProcessAsync,
  getClipboardAsync,
  setClipboardAsync,
  findAppsAsync,
  openAppAsync,
} from './process-app-ops.js';
import {
  captureScreenAsync,
  mouseMoveAsync,
  mouseClickAsync,
  typeKeysAsync,
  sendHotkeyAsync,
  getActiveWindowAsync,
  inspectDesktopAsync,
  listWindowsAsync,
  focusWindowAsync,
  clickElementAsync,
  mouseDragAsync,
  mouseScrollAsync,
} from './desktop-ui-ops.js';

export * from './diagnostics-ops.js';
export * from './process-app-ops.js';
export * from './desktop-ui-ops.js';

const systemSkill = {
  runPowershell,
  getDiagnosticsAsync,
  checkPortAsync,
  checkDependenciesAsync,
  captureScreenAsync,
  mouseMoveAsync,
  mouseClickAsync,
  typeKeysAsync,
  sendHotkeyAsync,
  getActiveWindowAsync,
  listProcessesAsync,
  killProcessAsync,
  getClipboardAsync,
  setClipboardAsync,
  findAppsAsync,
  openAppAsync,
  getStorageUsageAsync,
  queryLogsAsync,
  cleanupLogsAsync,
  inspectDesktopAsync,
  listWindowsAsync,
  focusWindowAsync,
  clickElementAsync,
  mouseDragAsync,
  mouseScrollAsync,
  generateImageAsync,
  getHostResourcesAsync,
};

export default systemSkill;
