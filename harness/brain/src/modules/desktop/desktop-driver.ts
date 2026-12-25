// src/modules/desktop/desktop-driver.ts
// Cross-Platform App-Agnostic Desktop Driver Orchestrator
// Coordinates default to normalized 0..1000 space (independent of physical DPI/resolution).

import path from 'path';
import { randomUUID } from 'node:crypto';
import pathGuard from '../../guards/path-guard.js';
import computerUseGuard from './computer-use-guard.js';
import desktopSessionProbe, { type DesktopSessionHealth } from './session-probe.js';
import { WindowsBridgeExecutor, toArray } from './windows-bridge-executor.js';
import { PosixFallbackExecutor } from './posix-executor.js';
import { compareBase64Frames, comparePixelSamples } from './frame-diff.js';
import { currentDesktopOwner } from './operation-context.js';
import type {
  CaptureOptions,
  CaptureResult,
  DesktopActionResult,
  DesktopExecutor,
  DesktopPoint,
  DesktopRect,
  ScreenInfo,
  UiElementMark,
  WindowInfo,
} from './types.js';
export function clampNorm(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(0, Math.min(1000, val));
}

export function normToPhysical(normX: number, normY: number, screen: ScreenInfo): DesktopPoint {
  const nx = clampNorm(normX) / 1000;
  const ny = clampNorm(normY) / 1000;
  const w = Math.max(1, screen.virtualWidth - 1);
  const h = Math.max(1, screen.virtualHeight - 1);
  return {
    x: Math.round(screen.virtualLeft + nx * w),
    y: Math.round(screen.virtualTop + ny * h),
  };
}

export function physicalToNorm(pxX: number, pxY: number, screen: ScreenInfo): DesktopPoint {
  const w = Math.max(1, screen.virtualWidth - 1);
  const h = Math.max(1, screen.virtualHeight - 1);
  return {
    x: Math.round(clampNorm(((pxX - screen.virtualLeft) / w) * 1000)),
    y: Math.round(clampNorm(((pxY - screen.virtualTop) / h) * 1000)),
  };
}

export function rectPhysicalToNorm(rect: DesktopRect, screen: ScreenInfo): DesktopRect {
  const tl = physicalToNorm(rect.x, rect.y, screen);
  const br = physicalToNorm(rect.x + rect.width, rect.y + rect.height, screen);
  return {
    x: tl.x,
    y: tl.y,
    width: Math.max(1, br.x - tl.x),
    height: Math.max(1, br.y - tl.y),
  };
}

const SOM_CACHE_TTL_MS = 20_000;
const CAPTURE_BOUNDS_TTL_MS = 60_000;

export class DesktopDriver {
  private static instance: DesktopDriver | null = null;
  private defaultExecutor: DesktopExecutor;
  private customExecutor: DesktopExecutor | null = null;
  private cachedScreen: { info: ScreenInfo; at: number } | null = null;
  private lastUiElements: UiElementMark[] = [];
  private lastCaptureBounds: DesktopRect | null = null;
  private lastCaptureAt: number = 0;
  private uiElementsStale: boolean = false;
  private lastCaptureOwner: string | null = null;
  private observationId: string | null = null;
  private lastCaptureWindow: WindowInfo | null = null;

  private constructor() {
    this.defaultExecutor = process.platform === 'win32'
      ? new WindowsBridgeExecutor()
      : new PosixFallbackExecutor();
  }

  public static getInstance(): DesktopDriver {
    if (!DesktopDriver.instance) {
      DesktopDriver.instance = new DesktopDriver();
    }
    return DesktopDriver.instance;
  }

  private get exec(): DesktopExecutor {
    return this.customExecutor || this.defaultExecutor;
  }

  public setCustomExecutor(executor: DesktopExecutor | null): void {
    this.customExecutor = executor;
    this.cachedScreen = null;
    this.lastUiElements = [];
    this.lastCaptureBounds = null;
    this.lastCaptureAt = 0;
    this.uiElementsStale = false;
    this.lastCaptureOwner = null;
    this.observationId = null;
    this.lastCaptureWindow = null;
  }

  public getLastUiElements(): UiElementMark[] {
    return this.lastCaptureOwner === currentDesktopOwner() && !this.uiElementsStale ? [...this.lastUiElements] : [];
  }

  private invalidateUiCache(): void {
    this.uiElementsStale = true;
  }

  public async getSessionHealth(refresh: boolean = false): Promise<DesktopSessionHealth> {
    if (this.customExecutor !== null) {
      return {
        interactive: true,
        platform: process.platform,
        sessionId: 1,
        userName: 'custom-executor',
        isSystemAccount: false,
        checkedAt: Date.now(),
      };
    }
    return desktopSessionProbe.probe(refresh);
  }

  private async ensureInteractiveSession(): Promise<
    { ok: true } | { ok: false; error: string; health: DesktopSessionHealth }
  > {
    const health = await this.getSessionHealth();
    if (health.interactive) {
      return { ok: true };
    }
    const baseReason = health.reason || 'Desktop GUI session is not interactive.';
    const remediation = health.remediation ? ` Remediation: ${health.remediation}` : '';
    return { ok: false, error: `${baseReason}${remediation}`, health };
  }

  public async getScreenInfo(refresh: boolean = false): Promise<ScreenInfo> {
    if (!refresh && this.cachedScreen && Date.now() - this.cachedScreen.at < 2000) {
      return this.cachedScreen.info;
    }
    const info = await this.exec.getScreenInfo();
    this.cachedScreen = { info, at: Date.now() };
    return info;
  }

  public async listWindows(filter?: string): Promise<WindowInfo[]> {
    return this.exec.listWindows(filter);
  }

  public async getActiveWindow(): Promise<WindowInfo | null> {
    return this.exec.getActiveWindow();
  }

  public async focusWindow(target: string): Promise<DesktopActionResult> {
    if (!target || typeof target !== 'string') {
      return { success: false, error: 'Target window title, process name, or handle is required.' };
    }
    const sessCheck = await this.ensureInteractiveSession();
    if (!sessCheck.ok) {
      return {
        success: false,
        blocked: true,
        code: 'SESSION_NOT_INTERACTIVE',
        error: sessCheck.error,
        remediation: sessCheck.health.remediation,
      };
    }
    let guardTarget: { processName?: string; title?: string } = { processName: target, title: target };
    if (/^\d+$/.test(String(target || '').trim())) {
      const wins = await this.exec.listWindows();
      const matchedWin = wins.find((w) => String(w.handle) === String(target).trim());
      if (matchedWin) {
        guardTarget = matchedWin;
      }
    }
    const checkPre = computerUseGuard.checkWindowAllowed(guardTarget);
    if (!checkPre.allowed) {
      return { success: false, blocked: true, code: checkPre.code, error: checkPre.reason };
    }

    const res = await this.exec.focusWindow(target);
    if (res.success) {
      this.invalidateUiCache();
    }
    if (res.success && res.window) {
      const postCheck = computerUseGuard.checkWindowAllowed(res.window);
      if (!postCheck.allowed) {
        return {
          success: false,
          blocked: true,
          doNotRetry: true,
          code: postCheck.code,
          error: postCheck.reason,
          remediation: 'Do not retry desktop actions on a blocked window. Inform the user or switch to an allowed window.',
        };
      }
    }
    return res;
  }

  public async capture(options: CaptureOptions = {}): Promise<CaptureResult> {
    const recordObservation = options.recordObservation !== false;
    // Empty or failed observations invalidate previous marks and geometry immediately.
    if (recordObservation) {
      this.lastUiElements = []; this.uiElementsStale = true; this.lastCaptureAt = 0;
      this.lastCaptureBounds = null;
      this.lastCaptureWindow = null; this.lastCaptureOwner = currentDesktopOwner(); this.observationId = null;
    }
    const policy = computerUseGuard.getPolicy();
    let format: 'jpeg' | 'png' = options.format || 'jpeg';
    let resolvedSavePath: string | undefined;

    if (options.savePath) {
      resolvedSavePath = pathGuard.assertPathSafe(options.savePath);
      if (!options.format && path.extname(resolvedSavePath).toLowerCase() === '.png') {
        format = 'png';
      }
    }

    const sessCheck = await this.ensureInteractiveSession();
    if (!sessCheck.ok) {
      const zeroScreen: ScreenInfo = {
        virtualLeft: 0,
        virtualTop: 0,
        virtualWidth: 0,
        virtualHeight: 0,
        primaryWidth: 0,
        primaryHeight: 0,
        dpiScale: 1,
      };
      return {
        success: false,
        code: 'SESSION_NOT_INTERACTIVE',
        remediation: sessCheck.health.remediation,
        format,
        mimeType: format === 'png' ? 'image/png' : 'image/jpeg',
        width: 0,
        height: 0,
        originalWidth: 0,
        originalHeight: 0,
        screen: this.cachedScreen?.info || zeroScreen,
        activeWindow: null,
        error: sessCheck.error,
      };
    }

    const activeWin = await this.exec.getActiveWindow();

    let targetHwnd = options.hwnd;
    let targetWin: WindowInfo | null = null;
    if (targetHwnd) {
      const allWins = await this.exec.listWindows();
      targetWin = allWins.find((w) => String(w.handle) === String(targetHwnd)) || null;
    } else if (options.windowQuery) {
      const wins = await this.exec.listWindows(options.windowQuery);
      if (wins.length > 0) {
        targetHwnd = wins[0].handle;
        targetWin = wins[0];
      }
    }

    if ((options.hwnd || options.windowQuery) && !targetWin) {
      return { success: false, code: 'WINDOW_DRIFT_DETECTED', format,
        mimeType: format === 'png' ? 'image/png' : 'image/jpeg',
        width: 0, height: 0, originalWidth: 0, originalHeight: 0,
        screen: await this.getScreenInfo(), activeWindow: activeWin,
        error: 'Requested window was not found; no fallback capture was taken.',
        remediation: 'List windows or refocus the target before inspecting again.' };
    }
    if (targetWin) {
      const targetCheck = computerUseGuard.checkWindowAllowed(targetWin);
      if (!targetCheck.allowed) {
        return {
          success: false,
          code: targetCheck.code,
          remediation: 'Do not retry capturing a blocked sensitive window. Switch to an allowed window or ask the user.',
          format,
          mimeType: format === 'png' ? 'image/png' : 'image/jpeg',
          width: 0,
          height: 0,
          originalWidth: 0,
          originalHeight: 0,
          screen: await this.getScreenInfo(),
          activeWindow: targetWin,
          error: targetCheck.reason,
        };
      }
    } else {
      const sensitiveDecision = computerUseGuard.checkSensitiveWindow(activeWin);
      if (!sensitiveDecision.allowed) {
        return {
          success: false,
          code: sensitiveDecision.code,
          remediation: 'Do not retry capturing a blocked sensitive window. Switch to an allowed window or ask the user.',
          format,
          mimeType: format === 'png' ? 'image/png' : 'image/jpeg',
          width: 0,
          height: 0,
          originalWidth: 0,
          originalHeight: 0,
          screen: await this.getScreenInfo(),
          activeWindow: activeWin,
          error: sensitiveDecision.reason,
        };
      }
    }

    const raw = await this.exec.capture({
      format,
      quality: options.quality ?? policy.jpegQuality,
      maxWidth: options.maxWidth ?? policy.maxFrameWidth,
      drawGrid: Boolean(options.drawGrid),
      drawSoM: Boolean(options.drawSoM),
      includeUiTree: Boolean(options.includeUiTree || options.drawSoM),
      includeBase64: options.includeBase64 !== false,
      hwnd: targetHwnd,
      savePath: resolvedSavePath,
    });

    this.cachedScreen = { info: raw.screen, at: Date.now() };
    const effectiveWin = targetWin ?? raw.activeWindow ?? activeWin;
    if (recordObservation && !targetWin && activeWin && raw.activeWindow &&
        (String(activeWin.handle) !== String(raw.activeWindow.handle) || activeWin.title !== raw.activeWindow.title || activeWin.pid !== raw.activeWindow.pid)) {
      return { success: false, code: 'WINDOW_DRIFT_DETECTED', format, mimeType: format === 'png' ? 'image/png' : 'image/jpeg', width: 0, height: 0, originalWidth: 0, originalHeight: 0, screen: raw.screen, activeWindow: raw.activeWindow, error: 'Foreground changed while observing. Inspect again before using coordinates or marks.' };
    }
    const captureRect: DesktopRect | null =
      raw.captureBounds && raw.captureBounds.width > 0 && raw.captureBounds.height > 0
        ? raw.captureBounds
        : targetWin && targetWin.bounds.width > 0 && targetWin.bounds.height > 0
          ? targetWin.bounds
          : null;
    const normRefScreen: ScreenInfo = captureRect
      ? {
          ...raw.screen,
          virtualLeft: captureRect.x,
          virtualTop: captureRect.y,
          virtualWidth: captureRect.width,
          virtualHeight: captureRect.height,
        }
      : raw.screen;

    if (recordObservation) {
      this.observationId = randomUUID();
      this.lastCaptureBounds = captureRect;
      this.lastCaptureWindow = effectiveWin ? { ...effectiveWin, bounds: { ...effectiveWin.bounds } } : null;
      this.lastCaptureAt = Date.now();
    }

    const uiMarks: UiElementMark[] = [];
    const rawUiElements = toArray<any>(raw.uiElements);
    if (rawUiElements.length > 0) {
      rawUiElements.forEach((el, idx) => {
        const bPhys = el.boundsPhysical;
        const bNorm = rectPhysicalToNorm(bPhys, normRefScreen);
        const centerNorm = {
          x: Math.round(clampNorm(bNorm.x + bNorm.width / 2)),
          y: Math.round(clampNorm(bNorm.y + bNorm.height / 2)),
        };
        uiMarks.push({
          id: el.id ?? idx + 1,
          name: el.name || '',
          controlType: el.controlType || 'Control',
          automationId: el.automationId || undefined,
          runtimeId: el.runtimeId || undefined,
          isEnabled: Boolean(el.isEnabled),
          isOffscreen: Boolean(el.isOffscreen),
          centerNorm,
          boundsNorm: bNorm,
          boundsPhysical: bPhys,
        });
      });
    }
    if (recordObservation) {
      this.lastUiElements = uiMarks;
      this.uiElementsStale = false;
    }

    return {
      success: true,
      format: raw.format,
      mimeType: raw.format === 'png' ? 'image/png' : 'image/jpeg',
      ...(raw.base64 ? { base64: raw.base64 } : {}),
      ...(resolvedSavePath ? { filePath: resolvedSavePath } : {}),
      width: raw.width,
      height: raw.height,
      originalWidth: raw.originalWidth,
      originalHeight: raw.originalHeight,
      screen: raw.screen,
      activeWindow: effectiveWin,
      ...(recordObservation && this.observationId ? { observationId: this.observationId } : {}),
      uiElements: uiMarks,
      ...(options.recordObservation === false && raw.pixelSample ? { pixelSample: raw.pixelSample } : {}),
      sizeBytes: raw.sizeBytes,
    };
  }

  public checkObservationId(observationId: string): DesktopActionResult | null {
    if (!observationId || this.uiElementsStale || observationId !== this.observationId || this.lastCaptureOwner !== currentDesktopOwner() || !this.lastCaptureAt || Date.now() - this.lastCaptureAt > CAPTURE_BOUNDS_TTL_MS) {
      return { success: false, blocked: true, code: 'STALE_SOM_CACHE', error: 'The displayed observation is no longer current. Refresh the screen before interacting.' };
    }
    return null;
  }

  private observationBlocked(activeWin: WindowInfo | null, mark = false): DesktopActionResult | null {
    if (this.lastCaptureOwner === null && !mark) return null; // legacy raw coordinates without a prior observation
    if (this.lastCaptureOwner !== currentDesktopOwner()) {
      return { success: false, blocked: true, code: 'STALE_SOM_CACHE', error: 'Desktop observation belongs to another operation/session. Re-inspect in this session before interacting.' };
    }
    if (!this.lastCaptureAt || Date.now() - this.lastCaptureAt > (mark ? SOM_CACHE_TTL_MS : CAPTURE_BOUNDS_TTL_MS) || (mark && this.uiElementsStale)) {
      return { success: false, blocked: true, code: 'STALE_SOM_CACHE', error: 'Desktop observation is stale or unavailable. Run inspectDesktopAsync again.' };
    }
    const prior = this.lastCaptureWindow;
    const sameBounds = prior && activeWin && ['x', 'y', 'width', 'height'].every(k =>
      prior.bounds[k as keyof DesktopRect] === activeWin.bounds[k as keyof DesktopRect]);
    if (!prior || !activeWin || !prior.handle || String(activeWin.handle) !== String(prior.handle) ||
        prior.pid !== activeWin.pid || prior.processName !== activeWin.processName || prior.title !== activeWin.title ||
        !sameBounds || activeWin.isMinimized) {
      return { success: false, blocked: true, code: 'WINDOW_DRIFT_DETECTED', error: 'Foreground window identity, geometry, or title changed or is unknown. Refocus and re-inspect before interacting.' };
    }
    return null;
  }

  private async ensureSafeToMutate(mode: 'pointer' | 'keyboard' = 'pointer', bindObservation = false): Promise<DesktopActionResult | null> {
    const sessCheck = await this.ensureInteractiveSession();
    if (!sessCheck.ok) {
      return {
        success: false,
        blocked: true,
        code: 'SESSION_NOT_INTERACTIVE',
        error: sessCheck.error,
        remediation: sessCheck.health.remediation,
      };
    }

    if (computerUseGuard.isKillSwitchEngaged()) {
      const dec = computerUseGuard.checkWindowAllowed(null);
      return { success: false, blocked: true, code: dec.code, error: dec.reason };
    }

    const activeWin = await this.exec.getActiveWindow().catch(() => null);
    if (!activeWin || !activeWin.handle || activeWin.isMinimized) {
      return { success: false, blocked: true, code: 'WINDOW_DRIFT_DETECTED', error: 'Active window could not be verified. No input was dispatched.', remediation: 'Refocus and inspect the desktop.' };
    }
    if (bindObservation) {
      const drift = this.observationBlocked(activeWin);
      if (drift) return drift;
    }
    const winCheck = computerUseGuard.checkWindowAllowed(activeWin);
    if (!winCheck.allowed) {
      return {
        success: false,
        blocked: true,
        doNotRetry: winCheck.code === 'SENSITIVE_APP_BLOCKED' || winCheck.code === 'KILL_SWITCH_ENGAGED',
        code: winCheck.code,
        error: winCheck.reason,
        remediation:
          winCheck.code === 'SENSITIVE_APP_BLOCKED'
            ? 'Stop retrying clicks on this blocked window. Switch to an allowed window or ask the user.'
            : undefined,
      };
    }

    const cursor = mode === 'keyboard' ? null : await this.exec.getCursorPosition();
    const takeover = computerUseGuard.checkHumanTakeover(cursor, { mode });
    if (!takeover.allowed) {
      return {
        success: false,
        blocked: true,
        doNotRetry: true,
        code: takeover.code,
        error: takeover.reason,
        remediation:
          'The user is actively controlling the mouse. Do not retry immediately; wait for the cooldown to finish or confirm with the user before resuming.',
      };
    }

    return null;
  }

  private validateCoordinates(space: 'normalized' | 'physical', ...values: number[]): DesktopActionResult | null {
    if (!values.every(v => Number.isFinite(v) && (space === 'physical' || (v >= 0 && v <= 1000)))) {
      return { success: false, blocked: true, code: 'INVALID_COORDINATES', error: 'Invalid coordinates for selected space. Normalized input must be within 0..1000; do not substitute image pixels.' };
    }
    return null;
  }

  private async resolveTargetPoint(
    x: number,
    y: number,
    space: 'normalized' | 'physical' = 'normalized'
  ): Promise<{ px: DesktopPoint; norm: DesktopPoint; screen: ScreenInfo }> {
    const screen = await this.getScreenInfo();
    if (space === 'physical') {
      const px = { x: Math.round(x), y: Math.round(y) };
      return { px, norm: physicalToNorm(px.x, px.y, screen), screen };
    }

    let effectiveScreen = screen;
    if (
      this.lastCaptureBounds &&
      this.lastCaptureBounds.width > 0 &&
      this.lastCaptureBounds.height > 0 &&
      Date.now() - this.lastCaptureAt < CAPTURE_BOUNDS_TTL_MS
    ) {
      if (this.lastCaptureOwner === currentDesktopOwner()) {
        effectiveScreen = {
          ...screen,
          virtualLeft: this.lastCaptureBounds.x,
          virtualTop: this.lastCaptureBounds.y,
          virtualWidth: this.lastCaptureBounds.width,
          virtualHeight: this.lastCaptureBounds.height,
        };
      }
    }

    const px = normToPhysical(x, y, effectiveScreen);
    return { px, norm: { x: clampNorm(x), y: clampNorm(y) }, screen: effectiveScreen };
  }

  public async move(x: number, y: number, space: 'normalized' | 'physical' = 'normalized'): Promise<DesktopActionResult> {
    const invalid = this.validateCoordinates(space, x, y);
    if (invalid) return invalid;
    const blocked = await this.ensureSafeToMutate('pointer', space === 'normalized');
    if (blocked) return blocked;
    const target = await this.resolveTargetPoint(x, y, space);
    await this.exec.move(target.px.x, target.px.y);
    computerUseGuard.recordAgentCursorMove(target.px.x, target.px.y);
    return { success: true, x, y, physical: target.px, normalized: target.norm };
  }

  public async click(
    x: number,
    y: number,
    button: 'left' | 'right' | 'middle' = 'left',
    doubleClick: boolean = false,
    space: 'normalized' | 'physical' = 'normalized'
  ): Promise<DesktopActionResult> {
    const invalid = this.validateCoordinates(space, x, y);
    if (invalid) return invalid;
    const blocked = await this.ensureSafeToMutate('pointer', space === 'normalized');
    if (blocked) return blocked;
    const target = await this.resolveTargetPoint(x, y, space);
    await this.exec.click(target.px.x, target.px.y, button, doubleClick);
    computerUseGuard.recordAgentCursorMove(target.px.x, target.px.y);
    this.invalidateUiCache();
    return { success: true, x, y, button, doubleClick, physical: target.px, normalized: target.norm };
  }

  public async clickElement(
    markId: number,
    button: 'left' | 'right' | 'middle' = 'left',
    doubleClick: boolean = false,
    expectedName?: string,
    observationId?: string
  ): Promise<DesktopActionResult> {
    const currentWin = await this.exec.getActiveWindow().catch(() => null);
    const drift = this.observationBlocked(currentWin, true);
    if (drift) return drift;
    if (observationId !== undefined && observationId !== this.observationId) {
      return { success: false, blocked: true, code: 'STALE_SOM_CACHE', error: 'Observation ID no longer matches the latest capture. Re-inspect before using a mark.' };
    }
    const mark = this.lastUiElements.find((el) => el.id === markId);
    if (!mark || !mark.isEnabled || mark.isOffscreen || !mark.boundsPhysical || mark.boundsPhysical.width <= 0 || mark.boundsPhysical.height <= 0) {
      return { success: false, blocked: true, code: 'STALE_SOM_CACHE', error: 'The requested mark is missing, disabled, offscreen, or lacks reliable geometry. Re-inspect before clicking.' };
    }
    if (expectedName !== undefined && expectedName !== mark.name) {
      return { success: false, blocked: true, code: 'MARK_TARGET_MISMATCH', error: 'Requested element name does not match the mark in the current observation. Re-inspect and select the intended target.' };
    }
    const centerX = mark.boundsPhysical.x + mark.boundsPhysical.width / 2;
    const centerY = mark.boundsPhysical.y + mark.boundsPhysical.height / 2;
    const winBounds = currentWin!.bounds;
    if (centerX < winBounds.x || centerY < winBounds.y || centerX >= winBounds.x + winBounds.width || centerY >= winBounds.y + winBounds.height) {
      return { success: false, blocked: true, code: 'MARK_TARGET_MISMATCH', error: 'Element center lies outside its foreground window. Re-inspect the intended window.' };
    }
    const blocked = await this.ensureSafeToMutate('pointer', true);
    if (blocked) return blocked;
    if (button === 'left' && !doubleClick && mark.runtimeId && this.exec.invokeElement) {
      const native = await this.exec.invokeElement(String(currentWin!.handle), mark).catch(() => ({ status: 'failed' as const }));
      if (native.status === 'invoked') {
        this.invalidateUiCache();
        return { success: true, dispatched: true, dispatchMethod: 'uia_invoke', markId, elementName: mark.name, controlType: mark.controlType };
      }
      if (native.status !== 'unsupported') {
        this.invalidateUiCache();
        return { success: false, blocked: native.status === 'stale', doNotRetry: true, code: 'STALE_SOM_CACHE', error: 'UI Automation target changed or invocation failed; do not retry the same action automatically. Re-inspect the result.' };
      }
    }
    const bound = this.observationBlocked(await this.exec.getActiveWindow().catch(() => null), true);
    if (bound) return bound;
    const res = await this.click(
      Math.round(mark.boundsPhysical.x + mark.boundsPhysical.width / 2),
      Math.round(mark.boundsPhysical.y + mark.boundsPhysical.height / 2),
      button, doubleClick, 'physical'
    );
    if (!res.success) return res;
    return { ...res, dispatchMethod: 'coordinate', markId, elementName: mark.name, controlType: mark.controlType };
  }

  public async drag(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    button: 'left' | 'right' | 'middle' = 'left',
    space: 'normalized' | 'physical' = 'normalized'
  ): Promise<DesktopActionResult> {
    const invalid = this.validateCoordinates(space, fromX, fromY, toX, toY);
    if (invalid) return invalid;
    const blocked = await this.ensureSafeToMutate('pointer', space === 'normalized');
    if (blocked) return blocked;
    const fromTarget = await this.resolveTargetPoint(fromX, fromY, space);
    const toTarget = await this.resolveTargetPoint(toX, toY, space);
    await this.exec.drag(fromTarget.px.x, fromTarget.px.y, toTarget.px.x, toTarget.px.y, button);
    computerUseGuard.recordAgentCursorMove(toTarget.px.x, toTarget.px.y);
    this.invalidateUiCache();
    return {
      success: true,
      from: fromTarget.norm,
      to: toTarget.norm,
      fromPhysical: fromTarget.px,
      toPhysical: toTarget.px,
      button,
    };
  }

  public async scroll(
    x: number,
    y: number,
    deltaY: number,
    deltaX: number = 0,
    space: 'normalized' | 'physical' = 'normalized'
  ): Promise<DesktopActionResult> {
    const invalid = this.validateCoordinates(space, x, y);
    if (invalid) return invalid;
    const blocked = await this.ensureSafeToMutate('pointer', space === 'normalized');
    if (blocked) return blocked;
    const target = await this.resolveTargetPoint(x, y, space);
    await this.exec.scroll(target.px.x, target.px.y, deltaX, deltaY);
    computerUseGuard.recordAgentCursorMove(target.px.x, target.px.y);
    this.invalidateUiCache();
    return { success: true, deltaX, deltaY, normalized: target.norm, physical: target.px };
  }

  public async typeText(text: string): Promise<DesktopActionResult> {
    const blocked = await this.ensureSafeToMutate('keyboard');
    if (blocked) return blocked;
    if (!text) return { success: false, error: 'Text cannot be empty.' };
    await this.exec.typeText(String(text));
    this.invalidateUiCache();
    return { success: true, typedLength: text.length };
  }

  public async sendHotkey(keys: string, allowRisky: boolean = false): Promise<DesktopActionResult> {
    const hkDecision = computerUseGuard.checkHotkeyAllowed(keys, allowRisky);
    if (!hkDecision.allowed) {
      return { success: false, blocked: true, doNotRetry: true, code: hkDecision.code, error: hkDecision.reason };
    }
    const blocked = await this.ensureSafeToMutate('keyboard');
    if (blocked) return blocked;
    await this.exec.sendHotkey(keys);
    this.invalidateUiCache();
    return { success: true, keys };
  }

  /**
   * Capture a lightweight before/after frame and active-window snapshot around an input action
   * to detect missed clicks, silent no-ops, or unexpected foreground window drift.
   */
  public async executeVerifiedAction(
    actionFn: () => Promise<DesktopActionResult>,
    opts: { settleMs?: number; includeAfterFrame?: boolean; changeThreshold?: number } = {}
  ): Promise<DesktopActionResult> {
    const settleMs = Math.max(0, Math.min(3000, Number(opts.settleMs ?? 250)));
    const changeThreshold = Number.isFinite(Number(opts.changeThreshold)) ? Number(opts.changeThreshold) : 0.005;
    const toWinRef = (w: WindowInfo | null | undefined) =>
      w ? { handle: String(w.handle || ''), processName: w.processName || '', title: w.title || '' } : null;

    const beforeWin = toWinRef(await this.exec.getActiveWindow().catch(() => null));
    const beforeCap = await this.capture({
      format: 'jpeg',
      quality: 55,
      maxWidth: 640,
      drawGrid: false,
      drawSoM: false,
      includeUiTree: false,
      includeBase64: true,
      recordObservation: false,
    }).catch(() => null);

    const res = await actionFn();
    if (!res?.success || res?.blocked) {
      return res;
    }

    if (settleMs > 0) {
      await new Promise((r) => setTimeout(r, settleMs));
    }

    const readAfter = async () => ({
      win: toWinRef(await this.exec.getActiveWindow().catch(() => null)),
      cap: await this.capture({ format: 'jpeg', quality: 55, maxWidth: 640, drawGrid: false, drawSoM: false, includeUiTree: false, includeBase64: true, recordObservation: false }).catch(() => null),
    });
    const hasWindowChange = (win: ReturnType<typeof toWinRef>) => Boolean(beforeWin && win) && (beforeWin!.handle !== win!.handle || beforeWin!.title !== win!.title);
    let after = await readAfter();
    let totalSettleMs = settleMs;
    // For slow-rendering apps, take one bounded additional observation, never repeat the input.
    if (settleMs > 0 && settleMs < 3000 && beforeCap?.success && after.cap?.success && beforeWin && after.win &&
        !hasWindowChange(after.win) && !comparePixelSamples(beforeCap.pixelSample, after.cap.pixelSample, changeThreshold)?.changed) {
      const extra = Math.min(350, 3000 - settleMs);
      await new Promise(r => setTimeout(r, extra));
      totalSettleMs += extra;
      after = await readAfter();
    }
    const afterWin = after.win;
    const afterCap = after.cap;
    const windowChanged = hasWindowChange(afterWin);
    const processSwitched = Boolean(beforeWin && afterWin) && beforeWin!.processName.toLowerCase() !== afterWin!.processName.toLowerCase();

    if (!beforeCap?.success || !beforeCap?.base64 || !afterCap?.success || !afterCap?.base64) {
      return {
        ...res,
        dispatched: true,
        verification: {
          verified: false,
          outcome: 'inconclusive', method: 'unavailable',
          changed: windowChanged,
          changeRatio: 0,
          beforeHash: '',
          afterHash: '',
          sizeDeltaBytes: 0,
          settleMs: totalSettleMs,
          windowChanged,
          beforeWindow: beforeWin,
          afterWindow: afterWin,
          error: beforeCap?.error || afterCap?.error || 'Could not capture before/after verification frames.',
        },
      };
    }

    const binaryDiff = compareBase64Frames(beforeCap.base64, afterCap.base64, changeThreshold);
    const pixelDiff = comparePixelSamples(beforeCap.pixelSample, afterCap.pixelSample, changeThreshold);
    const diff = pixelDiff || binaryDiff;
    const observed = Boolean(windowChanged || pixelDiff?.changed);
    const outcome = observed ? 'change_observed' : pixelDiff || !binaryDiff.changed ? 'no_change_observed' : 'inconclusive';
    let driftWarning: string | undefined;
    if (!observed) {
      driftWarning =
        outcome === 'inconclusive' ? 'Input dispatched, but encoded-frame change alone does not verify the outcome. Re-inspect before continuing.' : 'Input dispatched, but no screen or active-window change was observed. Re-inspect before continuing; do not blindly repeat the input.';
    } else if (processSwitched && beforeWin && afterWin) {
      driftWarning = `Foreground app switched from "${beforeWin.processName}" to "${afterWin.processName}" ("${afterWin.title}"). Verify target before the next action.`;
    }

    const attachAfterFrame = Boolean(opts.includeAfterFrame || driftWarning);
    return {
      ...res,
      dispatched: true,
      verification: {
        verified: observed,
        outcome,
        method: pixelDiff ? 'sampled_pixels' : windowChanged ? 'window' : 'encoded_frame_hint',
        changed: diff.changed || windowChanged,
        changeRatio: diff.changeRatio,
        beforeHash: diff.beforeHash,
        afterHash: diff.afterHash,
        sizeDeltaBytes: diff.sizeDeltaBytes,
        settleMs: totalSettleMs,
        windowChanged,
        beforeWindow: beforeWin,
        afterWindow: afterWin,
        ...(driftWarning ? { driftWarning } : {}),
      },
      ...(attachAfterFrame
        ? {
            afterFrame: {
              mimeType: afterCap.mimeType,
              base64: afterCap.base64,
              width: afterCap.width,
              height: afterCap.height,
            },
          }
        : {}),
    };
  }

  public async dispose(): Promise<void> {
    await this.exec.dispose?.();
  }
}

export const desktopDriver = DesktopDriver.getInstance();
export default desktopDriver;

