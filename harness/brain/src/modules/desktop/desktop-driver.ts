// src/modules/desktop/desktop-driver.ts
// Cross-Platform App-Agnostic Desktop Driver Orchestrator
// Coordinates default to normalized 0..1000 space (independent of physical DPI/resolution).

import path from 'path';
import pathGuard from '../../guards/path-guard.js';
import computerUseGuard from './computer-use-guard.js';
import desktopSessionProbe, { type DesktopSessionHealth } from './session-probe.js';
import { WindowsBridgeExecutor, toArray } from './windows-bridge-executor.js';
import { PosixFallbackExecutor } from './posix-executor.js';
import { compareBase64Frames } from './frame-diff.js';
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

export class DesktopDriver {
  private static instance: DesktopDriver | null = null;
  private defaultExecutor: DesktopExecutor;
  private customExecutor: DesktopExecutor | null = null;
  private cachedScreen: { info: ScreenInfo; at: number } | null = null;
  private lastUiElements: UiElementMark[] = [];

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
  }

  public getLastUiElements(): UiElementMark[] {
    return [...this.lastUiElements];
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
    if (res.success && res.window) {
      const postCheck = computerUseGuard.checkWindowAllowed(res.window);
      if (!postCheck.allowed) {
        return { success: false, blocked: true, code: postCheck.code, error: postCheck.reason };
      }
    }
    return res;
  }

  public async capture(options: CaptureOptions = {}): Promise<CaptureResult> {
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
    const sensitiveDecision = computerUseGuard.checkSensitiveWindow(activeWin);
    if (!sensitiveDecision.allowed) {
      return {
        success: false,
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
    if (targetWin) {
      const targetCheck = computerUseGuard.checkWindowAllowed(targetWin);
      if (!targetCheck.allowed) {
        return {
          success: false,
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

    const uiMarks: UiElementMark[] = [];
    const rawUiElements = toArray<any>(raw.uiElements);
    if (rawUiElements.length > 0) {
      rawUiElements.forEach((el, idx) => {
        const bPhys = el.boundsPhysical;
        const bNorm = rectPhysicalToNorm(bPhys, raw.screen);
        const centerNorm = {
          x: Math.round(clampNorm(bNorm.x + bNorm.width / 2)),
          y: Math.round(clampNorm(bNorm.y + bNorm.height / 2)),
        };
        uiMarks.push({
          id: el.id ?? idx + 1,
          name: el.name || '',
          controlType: el.controlType || 'Control',
          automationId: el.automationId || undefined,
          isEnabled: Boolean(el.isEnabled),
          isOffscreen: Boolean(el.isOffscreen),
          centerNorm,
          boundsNorm: bNorm,
          boundsPhysical: bPhys,
        });
      });
      this.lastUiElements = uiMarks;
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
      activeWindow: raw.activeWindow ?? activeWin,
      uiElements: uiMarks,
      sizeBytes: raw.sizeBytes,
    };
  }

  private async ensureSafeToMutate(mode: 'pointer' | 'keyboard' = 'pointer'): Promise<DesktopActionResult | null> {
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

    const activeWin = await this.exec.getActiveWindow();
    const winCheck = computerUseGuard.checkWindowAllowed(activeWin);
    if (!winCheck.allowed) {
      return { success: false, blocked: true, code: winCheck.code, error: winCheck.reason };
    }

    const cursor = mode === 'keyboard' ? null : await this.exec.getCursorPosition();
    const takeover = computerUseGuard.checkHumanTakeover(cursor, { mode });
    if (!takeover.allowed) {
      return { success: false, blocked: true, code: takeover.code, error: takeover.reason };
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
    const px = normToPhysical(x, y, screen);
    return { px, norm: { x: clampNorm(x), y: clampNorm(y) }, screen };
  }

  public async move(x: number, y: number, space: 'normalized' | 'physical' = 'normalized'): Promise<DesktopActionResult> {
    const blocked = await this.ensureSafeToMutate();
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
    const blocked = await this.ensureSafeToMutate();
    if (blocked) return blocked;
    const target = await this.resolveTargetPoint(x, y, space);
    await this.exec.click(target.px.x, target.px.y, button, doubleClick);
    computerUseGuard.recordAgentCursorMove(target.px.x, target.px.y);
    return { success: true, x, y, button, doubleClick, physical: target.px, normalized: target.norm };
  }

  public async clickElement(
    markId: number,
    button: 'left' | 'right' | 'middle' = 'left',
    doubleClick: boolean = false
  ): Promise<DesktopActionResult> {
    const mark = this.lastUiElements.find((el) => el.id === markId);
    if (!mark) {
      return {
        success: false,
        error: `SoM element [${markId}] not found in last inspection cache. Run inspectDesktop first.`,
      };
    }
    const hasPhysical =
      mark.boundsPhysical &&
      mark.boundsPhysical.width > 0 &&
      mark.boundsPhysical.height > 0;
    const res = hasPhysical
      ? await this.click(
          Math.round(mark.boundsPhysical.x + mark.boundsPhysical.width / 2),
          Math.round(mark.boundsPhysical.y + mark.boundsPhysical.height / 2),
          button,
          doubleClick,
          'physical'
        )
      : await this.click(mark.centerNorm.x, mark.centerNorm.y, button, doubleClick, 'normalized');
    if (!res.success) return res;
    return { ...res, markId, elementName: mark.name, controlType: mark.controlType };
  }

  public async drag(
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    button: 'left' | 'right' | 'middle' = 'left',
    space: 'normalized' | 'physical' = 'normalized'
  ): Promise<DesktopActionResult> {
    const blocked = await this.ensureSafeToMutate();
    if (blocked) return blocked;
    const fromTarget = await this.resolveTargetPoint(fromX, fromY, space);
    const toTarget = await this.resolveTargetPoint(toX, toY, space);
    await this.exec.drag(fromTarget.px.x, fromTarget.px.y, toTarget.px.x, toTarget.px.y, button);
    computerUseGuard.recordAgentCursorMove(toTarget.px.x, toTarget.px.y);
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
    const blocked = await this.ensureSafeToMutate();
    if (blocked) return blocked;
    const target = await this.resolveTargetPoint(x, y, space);
    await this.exec.scroll(target.px.x, target.px.y, deltaX, deltaY);
    computerUseGuard.recordAgentCursorMove(target.px.x, target.px.y);
    return { success: true, deltaX, deltaY, normalized: target.norm, physical: target.px };
  }

  public async typeText(text: string): Promise<DesktopActionResult> {
    const blocked = await this.ensureSafeToMutate('keyboard');
    if (blocked) return blocked;
    if (!text) return { success: false, error: 'Text cannot be empty.' };
    await this.exec.typeText(String(text));
    return { success: true, typedLength: text.length };
  }

  public async sendHotkey(keys: string, allowRisky: boolean = false): Promise<DesktopActionResult> {
    const hkDecision = computerUseGuard.checkHotkeyAllowed(keys, allowRisky);
    if (!hkDecision.allowed) {
      return { success: false, blocked: true, code: hkDecision.code, error: hkDecision.reason };
    }
    const blocked = await this.ensureSafeToMutate('keyboard');
    if (blocked) return blocked;
    await this.exec.sendHotkey(keys);
    return { success: true, keys };
  }

  /**
   * Capture a lightweight before/after frame around an input action and compute binary visual change verification.
   */
  public async executeVerifiedAction(
    actionFn: () => Promise<DesktopActionResult>,
    opts: { settleMs?: number; includeAfterFrame?: boolean; changeThreshold?: number } = {}
  ): Promise<DesktopActionResult> {
    const settleMs = Math.max(0, Math.min(3000, Number(opts.settleMs ?? 250)));
    const changeThreshold = Number.isFinite(Number(opts.changeThreshold)) ? Number(opts.changeThreshold) : 0.005;

    const beforeCap = await this.capture({
      format: 'jpeg',
      quality: 55,
      maxWidth: 640,
      drawGrid: false,
      drawSoM: false,
      includeUiTree: false,
      includeBase64: true,
    }).catch(() => null);

    const res = await actionFn();
    if (!res?.success || res?.blocked) {
      return res;
    }

    if (settleMs > 0) {
      await new Promise((r) => setTimeout(r, settleMs));
    }

    const afterCap = await this.capture({
      format: 'jpeg',
      quality: 55,
      maxWidth: 640,
      drawGrid: false,
      drawSoM: false,
      includeUiTree: false,
      includeBase64: true,
    }).catch(() => null);

    if (!beforeCap?.success || !beforeCap?.base64 || !afterCap?.success || !afterCap?.base64) {
      return {
        ...res,
        verification: {
          verified: false,
          changed: false,
          changeRatio: 0,
          beforeHash: '',
          afterHash: '',
          sizeDeltaBytes: 0,
          settleMs,
          error: beforeCap?.error || afterCap?.error || 'Could not capture before/after verification frames.',
        },
      };
    }

    const diff = compareBase64Frames(beforeCap.base64, afterCap.base64, changeThreshold);
    return {
      ...res,
      verification: {
        verified: true,
        changed: diff.changed,
        changeRatio: diff.changeRatio,
        beforeHash: diff.beforeHash,
        afterHash: diff.afterHash,
        sizeDeltaBytes: diff.sizeDeltaBytes,
        settleMs,
      },
      ...(opts.includeAfterFrame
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

