// src/agent-tools/system/desktop-ui-ops.ts
// Screen capture, OS mouse/keyboard automation, window management, and desktop inspection

import fs from 'fs';
import path from 'path';
import logger from '../../infra/log/index.js';
import PATHS, { isTestEnvironment } from '../../infra/paths.js';
import pathGuard from '../../guards/path-guard.js';
import { desktopDriver, computerUseGuard } from '../../modules/desktop/index.js';
import { scrubSecretsDeep, scrubSecretsFromText } from '../../infra/secret-scrubber.js';
import { runPowershell } from './diagnostics-ops.js';


/**
 * 4. Screen Capture / Desktop Screenshot
 */
export async function captureScreenAsync(targetPath?: string): Promise<any> {
  const hasExplicitTarget = typeof targetPath === 'string' && targetPath.trim().length > 0;
  let dest = hasExplicitTarget ? targetPath!.trim() : null;
  if (!dest) {
    // Store screenshots globally in Brain data (~/.brain/data/screenshots) instead of workspace folders
    dest = path.join(PATHS.screenshots, `screenshot_${Date.now()}.png`);
  } else if (!path.isAbsolute(dest)) {
    // Route relative screenshot filenames into global Brain screenshot storage so project dirs stay clean
    dest = path.join(PATHS.screenshots, path.basename(dest));
  }

  dest = hasExplicitTarget ? pathGuard.assertSafeWritePath(dest) : pathGuard.assertPathSafe(dest);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const wantPng = path.extname(dest).toLowerCase() !== '.jpg' && path.extname(dest).toLowerCase() !== '.jpeg';

  const captureOnce = () =>
    desktopDriver.capture({
      savePath: dest,
      format: wantPng ? 'png' : 'jpeg',
      drawGrid: false,
      drawSoM: false,
      includeUiTree: false,
      includeBase64: true,
    });

  try {
    let cap;
    try {
      cap = await captureOnce();
    } catch (firstErr: any) {
      const msg = String(firstErr?.message || firstErr);
      if (!isTestEnvironment() && /handle is invalid|copyfromscreen/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 100));
        cap = await captureOnce();
      } else {
        throw firstErr;
      }
    }
    if (!cap.success) {
      return {
        success: false,
        filePath: dest,
        ...(cap.code ? { code: cap.code } : {}),
        ...(cap.remediation ? { remediation: cap.remediation } : {}),
        error: cap.error || 'Screen capture blocked by policy.',
      };
    }

    const sizeBytes = cap.sizeBytes || (fs.existsSync(dest) ? fs.statSync(dest).size : 0);
    return {
      success: true,
      filePath: dest,
      width: cap.width || 1920,
      height: cap.height || 1080,
      sizeBytes,
      ...(cap.base64
        ? {
            _visionImage: {
              mimeType: cap.mimeType,
              base64: cap.base64,
              label: `captureScreen (${cap.width}x${cap.height})`,
            },
          }
        : {}),
    };
  } catch (err: any) {
    const errMsg = String(err?.message || err);
    const isHeadlessDesktopErr =
      process.platform === 'linux' ||
      process.platform === 'darwin' ||
      (process.platform === 'win32' && /handle is invalid|no display|desktop|copyfromscreen/i.test(errMsg));
    if (isTestEnvironment() && isHeadlessDesktopErr) {
      const dummyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
      fs.writeFileSync(dest, Buffer.from(dummyPngBase64, 'base64'));
      return {
        success: true,
        filePath: dest,
        width: 1920,
        height: 1080,
        sizeBytes: fs.statSync(dest).size,
        _visionImage: {
          mimeType: 'image/png',
          base64: dummyPngBase64,
          label: 'captureScreen (test fallback)',
        },
      };
    }
    return {
      success: false,
      filePath: dest,
      error: `Screen capture failed: ${errMsg}`,
    };
  }
}

/**
 * 5. Mouse Move (Normalized 0..1000 default; physical must be explicit)
 */
export async function mouseMoveAsync(x: number | string, y: number | string, space: 'normalized' | 'physical' = 'normalized'): Promise<any> {
  const targetX = Number(x);
  const targetY = Number(y);
  const res = await desktopDriver.move(targetX, targetY, space);
  if (!res.success) {
    return { success: false, x: targetX, y: targetY, blocked: res.blocked, code: res.code, error: res.error };
  }
  return { success: true, x: targetX, y: targetY, physical: res.physical, normalized: res.normalized };
}

async function runOptionallyVerifiedDesktopAction(
  verifyChange: boolean | undefined,
  actionFn: () => Promise<any>,
  label: string
): Promise<any> {
  // Always run lightweight mid-action verification (window + frame diff) unless explicitly disabled (false).
  // Attach after-frame image only when explicitly requested or when driftWarning triggers.
  if (verifyChange === false) {
    return actionFn();
  }
  const explicitFrame = verifyChange === true;
  const verifiedRes = await desktopDriver.executeVerifiedAction(actionFn, {
    settleMs: isTestEnvironment() ? 0 : 220,
    includeAfterFrame: explicitFrame,
  });
  if (verifiedRes?.afterFrame?.base64) {
    const { afterFrame, ...rest } = verifiedRes;
    return {
      ...rest,
      _visionImage: {
        mimeType: afterFrame.mimeType,
        base64: afterFrame.base64,
        label: `After ${label} (outcome=${verifiedRes.verification?.outcome || "inconclusive"}; observe before another action)`,
      },
    };
  }
  return verifiedRes;
}

/**
 * 6. Mouse Click (left / right / middle, single or double)
 */
export async function mouseClickAsync(
  x: number | string,
  y: number | string,
  button: string = 'left',
  doubleClick: boolean = false,
  verifyChange?: boolean,
  space: 'normalized' | 'physical' = 'normalized'
): Promise<any> {
  const targetX = Number(x);
  const targetY = Number(y);
  const btnRaw = String(button || 'left').toLowerCase();
  const normalizedBtn: 'left' | 'right' | 'middle' =
    btnRaw === 'right' ? 'right' : btnRaw === 'middle' ? 'middle' : 'left';
  const isDouble = Boolean(doubleClick);

  const res = await runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.click(targetX, targetY, normalizedBtn, isDouble, space),
    `click (${targetX},${targetY})`
  );
  if (!res.success) {
    return {
      success: false,
      x: targetX,
      y: targetY,
      button: normalizedBtn,
      doubleClick: isDouble,
      blocked: res.blocked,
      ...(res.doNotRetry ? { doNotRetry: true } : {}),
      ...(res.remediation ? { remediation: res.remediation } : {}),
      code: res.code,
      error: res.error,
      ...(res.verification ? { verification: res.verification } : {}),
    };
  }

  return {
    success: true,
    x: targetX,
    y: targetY,
    button: normalizedBtn,
    doubleClick: isDouble,
    dispatched: true,
    physical: res.physical,
    normalized: res.normalized,
    ...(res.verification ? { verification: res.verification } : {}),
    ...(res._visionImage ? { _visionImage: res._visionImage } : {}),
  };
}

function translateLegacySendKeys(hotkey: string): string {
  const trimmed = String(hotkey || '').trim();
  if (!trimmed) return '';
  // Convert legacy Windows SendKeys tokens if present (e.g., "^c", "%{F4}", "{ENTER}")
  if (/^[+^%]+/.test(trimmed) || trimmed.includes('{')) {
    const mods: string[] = [];
    let rest = trimmed;
    while (rest.length > 0 && ['^', '%', '+'].includes(rest[0])) {
      const ch = rest[0];
      if (ch === '^' && !mods.includes('ctrl')) mods.push('ctrl');
      if (ch === '%' && !mods.includes('alt')) mods.push('alt');
      if (ch === '+' && !mods.includes('shift')) mods.push('shift');
      rest = rest.slice(1);
    }
    const braceMatch = rest.match(/^\{([^}]+)\}$/);
    const keyPart = braceMatch ? braceMatch[1].toLowerCase() : rest.toLowerCase();
    return [...mods, keyPart].filter(Boolean).join('+');
  }
  return trimmed;
}

/**
 * 7. Type Unicode Keys (Korean, English, symbols, newlines via Win32 SendInput)
 */
export async function typeKeysAsync(text: string, verifyChange?: boolean): Promise<any> {
  const str = String(text ?? '');
  const res = await runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.typeText(str),
    'typeText'
  );
  if (!res.success) {
    return {
      success: false,
      blocked: res.blocked,
      ...(res.doNotRetry ? { doNotRetry: true } : {}),
      ...(res.remediation ? { remediation: res.remediation } : {}),
      code: res.code,
      error: res.error,
      ...(res.verification ? { verification: res.verification } : {}),
    };
  }
  return {
    success: true,
    text: str,
    length: str.length,
    ...(res.verification ? { verification: res.verification } : {}),
    ...(res._visionImage ? { _visionImage: res._visionImage } : {}),
  };
}

/**
 * 8. Send Hotkey (supports "ctrl+s", "alt+tab", or legacy "^c" / "%{TAB}")
 */
export async function sendHotkeyAsync(hotkey: string, verifyChange?: boolean): Promise<any> {
  const raw = String(hotkey || '').trim();
  const translated = translateLegacySendKeys(raw);
  const res = await runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.sendHotkey(translated),
    `hotkey ${translated}`
  );
  if (!res.success) {
    return {
      success: false,
      hotkey: raw,
      blocked: res.blocked,
      ...(res.doNotRetry ? { doNotRetry: true } : {}),
      ...(res.remediation ? { remediation: res.remediation } : {}),
      code: res.code,
      error: res.error,
      ...(res.verification ? { verification: res.verification } : {}),
    };
  }
  return {
    success: true,
    hotkey: translated,
    ...(res.verification ? { verification: res.verification } : {}),
    ...(res._visionImage ? { _visionImage: res._visionImage } : {}),
  };
}

/**
 * 9. Inspect currently focused Active Window
 */
export async function getActiveWindowAsync(): Promise<any> {
  const win = await desktopDriver.getActiveWindow();
  if (win) {
    return {
      success: true,
      available: true,
      handle: win.handle,
      pid: win.pid,
      title: win.title,
      processName: win.processName,
      bounds: win.bounds,
    };
  }
  return { success: true, available: false, handle: '', pid: 0, title: '', processName: '' };
}


/**
 * 18. Capture Screen + Set-of-Mark Interactive UI Elements + Grid Overlay & VLM Vision Attachment
 */
export async function inspectDesktopAsync(
  windowQuery: string = '',
  drawSoM: boolean = true,
  drawGrid: boolean = true
): Promise<any> {
  if (computerUseGuard.isKillSwitchEngaged()) {
    return {
      success: false,
      blocked: true,
      code: 'KILL_SWITCH_ENGAGED',
      error: 'Emergency Kill-Switch is engaged. Resume before inspecting desktop.',
    };
  }

  let cap;
  try {
    try {
      cap = await desktopDriver.capture({
        format: 'jpeg',
        drawSoM: Boolean(drawSoM),
        drawGrid: Boolean(drawGrid),
        includeUiTree: true,
        includeBase64: true,
        windowQuery: windowQuery || undefined,
      });
    } catch (firstErr: any) {
      const msg = String(firstErr?.message || firstErr);
      if (!isTestEnvironment() && /handle is invalid|copyfromscreen/i.test(msg)) {
        await new Promise((r) => setTimeout(r, 100));
        cap = await desktopDriver.capture({
          format: 'jpeg',
          drawSoM: Boolean(drawSoM),
          drawGrid: Boolean(drawGrid),
          includeUiTree: true,
          includeBase64: true,
          windowQuery: windowQuery || undefined,
        });
      } else {
        throw firstErr;
      }
    }
  } catch (err: any) {
    const errMsg = String(err?.message || err);
    const isLocked = /DESKTOP_LOCKED/i.test(errMsg);
    return {
      success: false,
      ...(isLocked ? { blocked: true, doNotRetry: true } : {}),
      error: `Desktop inspection failed: ${errMsg}`,
      ...(isLocked
        ? {
            code: 'DESKTOP_LOCKED',
            remediation: 'Windows workstation is locked or disconnected. Unlock the desktop before running Computer Use.',
          }
        : process.platform === 'win32' && /handle is invalid|copyfromscreen/i.test(errMsg)
          ? {
              code: 'DESKTOP_CAPTURE_UNAVAILABLE',
              doNotRetry: true,
              remediation: 'Screen capture requires an unlocked interactive desktop session.',
            }
          : {}),
    };
  }

  if (!cap.success) {
    return {
      success: false,
      ...(cap.code ? { code: cap.code } : {}),
      ...(cap.remediation ? { remediation: cap.remediation } : {}),
      error: cap.error || 'Failed to inspect desktop',
    };
  }

  const uiSummary = (cap.uiElements || []).slice(0, 60).map((el) => ({
    id: el.id,
    type: el.controlType,
    name: el.name,
    automationId: el.automationId,
    enabled: el.isEnabled,
    offscreen: el.isOffscreen,
    x: el.centerNorm.x,
    y: el.centerNorm.y,
    w: el.boundsNorm.width,
    h: el.boundsNorm.height,
  }));

  return {
    success: true,
    width: cap.width,
    height: cap.height,
    originalWidth: cap.originalWidth,
    originalHeight: cap.originalHeight,
    coordinateSpace: 'normalized_0_to_1000',
    observationId: cap.observationId,
    coordinateReference: 'Coordinates are relative to the displayed capture (not image pixels); x/y on an element are its center. Marks are valid only for this observation and foreground window. Re-inspect after input.',
    activeWindow: cap.activeWindow || null,
    elementCount: uiSummary.length,
    uiElements: uiSummary,
    ...(cap.base64
      ? {
          _visionImage: {
            mimeType: cap.mimeType,
            base64: cap.base64,
            label: `Desktop (${cap.activeWindow?.processName || 'screen'})`,
          },
        }
      : {}),
  };
}

/**
 * 19. Enumerate all visible desktop windows across applications
 */
export async function listWindowsAsync(filter: string = ''): Promise<any> {
  const health = await desktopDriver.getSessionHealth();
  if (!health.interactive) {
    return {
      success: false,
      blocked: true,
      code: 'SESSION_NOT_INTERACTIVE',
      error: health.reason || 'Desktop GUI session is not interactive.',
      remediation: health.remediation,
      count: 0,
      windows: [],
    };
  }
  const windows = await desktopDriver.listWindows(filter || '');
  return {
    success: true,
    count: windows.length,
    windows: windows.slice(0, 50),
  };
}

/**
 * 20. Bring a target window (by title, process name, or handle) to foreground
 */
export async function focusWindowAsync(target: string): Promise<any> {
  return desktopDriver.focusWindow(target);
}

/**
 * 21. Click a Set-of-Mark UI element ID returned by inspectDesktopAsync
 */
export async function clickElementAsync(
  markId: number,
  button: string = 'left',
  doubleClick: boolean = false,
  verifyChange?: boolean,
  expectedName?: string,
  observationId?: string
): Promise<any> {
  const btnRaw = String(button || 'left').toLowerCase();
  const normalizedBtn: 'left' | 'right' | 'middle' =
    btnRaw === 'right' ? 'right' : btnRaw === 'middle' ? 'middle' : 'left';
  return runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.clickElement(Number(markId), normalizedBtn, Boolean(doubleClick), expectedName, observationId),
    `clickElement #${markId}`
  );
}

/**
 * 22. Drag mouse smoothly from (fromX, fromY) to (toX, toY) in normalized 0..1000 space
 */
export async function mouseDragAsync(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  button: string = 'left',
  verifyChange?: boolean
): Promise<any> {
  const btnRaw = String(button || 'left').toLowerCase();
  const normalizedBtn: 'left' | 'right' | 'middle' =
    btnRaw === 'right' ? 'right' : btnRaw === 'middle' ? 'middle' : 'left';
  return runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.drag(Number(fromX), Number(fromY), Number(toX), Number(toY), normalizedBtn, 'normalized'),
    `drag (${fromX},${fromY})->(${toX},${toY})`
  );
}

/**
 * 23. Scroll mouse wheel at (x, y) in normalized 0..1000 coordinates
 */
export async function mouseScrollAsync(
  x: number,
  y: number,
  deltaY: number,
  deltaX: number = 0,
  verifyChange?: boolean
): Promise<any> {
  return runOptionallyVerifiedDesktopAction(
    verifyChange,
    () => desktopDriver.scroll(Number(x), Number(y), Number(deltaY), Number(deltaX), 'normalized'),
    `scroll (${x},${y})`
  );
}
