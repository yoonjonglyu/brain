// src/modules/desktop/types.ts
// App-Agnostic Desktop Computer Use Data Contracts

export type CoordinateSpace = 'normalized' | 'physical';

export interface DesktopPoint {
  x: number;
  y: number;
}

export interface DesktopRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenInfo {
  virtualLeft: number;
  virtualTop: number;
  virtualWidth: number;
  virtualHeight: number;
  primaryWidth: number;
  primaryHeight: number;
  dpiScale: number;
}

export interface WindowInfo {
  handle: string;
  pid: number;
  processName: string;
  title: string;
  bounds: DesktopRect;
  isActive: boolean;
  isMinimized: boolean;
  isMaximized: boolean;
}

export interface UiElementMark {
  id: number;
  name: string;
  controlType: string;
  automationId?: string;
  isEnabled: boolean;
  isOffscreen: boolean;
  centerNorm: DesktopPoint;
  boundsNorm: DesktopRect;
  boundsPhysical: DesktopRect;
}

export interface CaptureOptions {
  format?: 'jpeg' | 'png';
  quality?: number;
  maxWidth?: number;
  drawGrid?: boolean;
  drawSoM?: boolean;
  includeUiTree?: boolean;
  includeBase64?: boolean;
  windowQuery?: string;
  hwnd?: string;
  savePath?: string;
  cursorNorm?: DesktopPoint | null;
}

export interface CaptureResult {
  success: boolean;
  code?: GuardDenyCode;
  remediation?: string;
  format: 'jpeg' | 'png';
  mimeType: 'image/jpeg' | 'image/png';
  base64?: string;
  filePath?: string;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  screen: ScreenInfo;
  activeWindow?: WindowInfo | null;
  uiElements?: UiElementMark[];
  sizeBytes?: number;
  error?: string;
}

export interface DesktopPolicyConfig {
  killSwitchEngaged: boolean;
  killSwitchReason?: string;
  killSwitchUpdatedAt?: string;
  allowApps: string[];
  blockedApps: string[];
  blockedTitlePatterns: string[];
  humanTakeoverThresholdPx: number;
  humanTakeoverCooldownMs: number;
  maxFrameWidth: number;
  jpegQuality: number;
}

export type GuardDenyCode =
  | 'KILL_SWITCH_ENGAGED'
  | 'SCOPE_LOCK_VIOLATION'
  | 'SENSITIVE_APP_BLOCKED'
  | 'RISKY_HOTKEY_BLOCKED'
  | 'HUMAN_TAKEOVER_DETECTED'
  | 'SESSION_NOT_INTERACTIVE'
  | 'DESKTOP_LOCKED'
  | 'WINDOW_DRIFT_DETECTED'
  | 'STALE_SOM_CACHE'
  | 'LIVE_HIGH_RISK_TOOL_BLOCKED'
  | 'LIVE_SENSITIVE_TEXT_BLOCKED';

export interface GuardDecision {
  allowed: boolean;
  reason?: string;
  code?: GuardDenyCode;
}

export interface FrameDiffResult {
  changed: boolean;
  exactMatch: boolean;
  changeRatio: number;
  beforeHash: string;
  afterHash: string;
  sizeDeltaBytes: number;
}

export interface ActionVerificationWindowRef {
  handle: string;
  processName: string;
  title: string;
}

export interface ActionVerificationResult {
  verified: boolean;
  changed: boolean;
  changeRatio: number;
  beforeHash: string;
  afterHash: string;
  sizeDeltaBytes: number;
  settleMs: number;
  windowChanged?: boolean;
  beforeWindow?: ActionVerificationWindowRef | null;
  afterWindow?: ActionVerificationWindowRef | null;
  driftWarning?: string;
  error?: string;
}

export interface DesktopActionResult {
  success: boolean;
  blocked?: boolean;
  code?: GuardDenyCode;
  error?: string;
  verification?: ActionVerificationResult;
  afterFrame?: {
    mimeType: string;
    base64: string;
    width: number;
    height: number;
  };
  [key: string]: any;
}

export interface RawCapturePayload {
  base64?: string;
  format: 'jpeg' | 'png';
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  captureBounds?: DesktopRect;
  screen: ScreenInfo;
  activeWindow?: WindowInfo | null;
  uiElements?: Array<{
    id?: number;
    name: string;
    controlType: string;
    automationId?: string;
    isEnabled: boolean;
    isOffscreen: boolean;
    boundsPhysical: DesktopRect;
  }>;
  sizeBytes?: number;
}

export interface DesktopExecutor {
  getScreenInfo(): Promise<ScreenInfo>;
  getCursorPosition(): Promise<DesktopPoint>;
  listWindows(filter?: string): Promise<WindowInfo[]>;
  getActiveWindow(): Promise<WindowInfo | null>;
  focusWindow(target: string): Promise<{ success: boolean; window?: WindowInfo | null; error?: string }>;
  capture(options: {
    format: 'jpeg' | 'png';
    quality: number;
    maxWidth: number;
    drawGrid: boolean;
    drawSoM: boolean;
    includeUiTree: boolean;
    includeBase64: boolean;
    hwnd?: string;
    savePath?: string;
  }): Promise<RawCapturePayload>;
  move(pxX: number, pxY: number): Promise<void>;
  click(pxX: number, pxY: number, button: 'left' | 'right' | 'middle', doubleClick: boolean): Promise<void>;
  drag(fromPxX: number, fromPxY: number, toPxX: number, toPxY: number, button: 'left' | 'right' | 'middle'): Promise<void>;
  scroll(pxX: number, pxY: number, deltaX: number, deltaY: number): Promise<void>;
  typeText(text: string): Promise<void>;
  sendHotkey(keys: string): Promise<void>;
  getUiTree(hwnd?: string, maxElements?: number): Promise<
    Array<{
      name: string;
      controlType: string;
      automationId?: string;
      isEnabled: boolean;
      isOffscreen: boolean;
      boundsPhysical: DesktopRect;
    }>
  >;
  dispose?(): Promise<void> | void;
}
