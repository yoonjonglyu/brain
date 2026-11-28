// src/modules/desktop/posix-executor.ts
// macOS / Linux Desktop Control Executor (osascript, screencapture, xdotool, wmctrl, scrot)

import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import type {
  DesktopExecutor,
  DesktopPoint,
  RawCapturePayload,
  ScreenInfo,
  WindowInfo,
} from './types.js';

function execAsync(cmd: string, args: string[], timeoutMs: number = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) return reject(err);
      resolve(String(stdout || ''));
    });
  });
}

export class PosixFallbackExecutor implements DesktopExecutor {
  async getScreenInfo(): Promise<ScreenInfo> {
    if (process.platform === 'linux') {
      try {
        const out = await execAsync('xrandr', ['--current'], 2000);
        const cur = out.match(/current\s+(\d+)\s*x\s*(\d+)/i);
        if (cur) {
          const w = parseInt(cur[1], 10);
          const h = parseInt(cur[2], 10);
          if (w > 0 && h > 0) {
            return { virtualLeft: 0, virtualTop: 0, virtualWidth: w, virtualHeight: h, primaryWidth: w, primaryHeight: h, dpiScale: 1 };
          }
        }
      } catch {}
      try {
        const out = await execAsync('xdpyinfo', [], 2000);
        const dim = out.match(/dimensions:\s+(\d+)x(\d+)\s+pixels/i);
        if (dim) {
          const w = parseInt(dim[1], 10);
          const h = parseInt(dim[2], 10);
          if (w > 0 && h > 0) {
            return { virtualLeft: 0, virtualTop: 0, virtualWidth: w, virtualHeight: h, primaryWidth: w, primaryHeight: h, dpiScale: 1 };
          }
        }
      } catch {}
    } else if (process.platform === 'darwin') {
      try {
        const out = await execAsync('osascript', ['-e', 'tell application "Finder" to get bounds of window of desktop'], 2000);
        const nums = out.split(',').map((s) => parseInt(s.trim(), 10));
        if (nums.length === 4 && nums[2] > 0 && nums[3] > 0) {
          return {
            virtualLeft: nums[0] || 0,
            virtualTop: nums[1] || 0,
            virtualWidth: nums[2],
            virtualHeight: nums[3],
            primaryWidth: nums[2],
            primaryHeight: nums[3],
            dpiScale: 1,
          };
        }
      } catch {}
    }
    return {
      virtualLeft: 0,
      virtualTop: 0,
      virtualWidth: 1920,
      virtualHeight: 1080,
      primaryWidth: 1920,
      primaryHeight: 1080,
      dpiScale: 1,
    };
  }

  async getCursorPosition(): Promise<DesktopPoint> {
    if (process.platform === 'linux') {
      try {
        const out = await execAsync('xdotool', ['getmouselocation', '--shell']);
        const x = Number(out.match(/X=(\d+)/)?.[1] || 0);
        const y = Number(out.match(/Y=(\d+)/)?.[1] || 0);
        return { x, y };
      } catch {}
    }
    return { x: 0, y: 0 };
  }

  async listWindows(filter?: string): Promise<WindowInfo[]> {
    if (process.platform === 'linux') {
      try {
        const out = await execAsync('wmctrl', ['-lpG']);
        const rows = out.split(/\r?\n/).filter(Boolean);
        return rows
          .map((line) => {
            const parts = line.trim().split(/\s+/);
            const handle = parts[0] || '';
            const pid = Number(parts[2] || 0);
            const x = Number(parts[3] || 0);
            const y = Number(parts[4] || 0);
            const width = Number(parts[5] || 0);
            const height = Number(parts[6] || 0);
            const title = parts.slice(8).join(' ');
            return {
              handle,
              pid,
              processName: title.split(' ').pop() || 'window',
              title,
              bounds: { x, y, width, height },
              isActive: false,
              isMinimized: false,
              isMaximized: false,
            };
          })
          .filter((w) => !filter || w.title.toLowerCase().includes(filter.toLowerCase()));
      } catch {}
    }
    return [];
  }

  async getActiveWindow(): Promise<WindowInfo | null> {
    if (process.platform === 'darwin') {
      try {
        const title = (await execAsync('osascript', ['-e', 'tell application "System Events" to get name of first application process whose frontmost is true'])).trim();
        return { handle: 'frontmost', pid: 0, processName: title, title, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isActive: true, isMinimized: false, isMaximized: false };
      } catch {}
    }
    if (process.platform === 'linux') {
      try {
        const title = (await execAsync('xdotool', ['getactivewindow', 'getwindowname'])).trim();
        return { handle: 'active', pid: 0, processName: title, title, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, isActive: true, isMinimized: false, isMaximized: false };
      } catch {}
    }
    return null;
  }

  async focusWindow(target: string): Promise<{ success: boolean; window?: WindowInfo | null; error?: string }> {
    if (process.platform === 'darwin') {
      await execAsync('osascript', [
        '-e', 'on run argv',
        '-e', 'tell application (item 1 of argv) to activate',
        '-e', 'end run',
        '--',
        String(target || ''),
      ]);
      return { success: true, window: await this.getActiveWindow() };
    }
    if (process.platform === 'linux') {
      await execAsync('wmctrl', ['-a', target]);
      return { success: true, window: await this.getActiveWindow() };
    }
    return { success: false, error: 'Unsupported platform' };
  }

  async capture(options: {
    format: 'jpeg' | 'png';
    quality: number;
    maxWidth: number;
    drawGrid: boolean;
    drawSoM: boolean;
    includeUiTree: boolean;
    includeBase64: boolean;
    hwnd?: string;
    savePath?: string;
  }): Promise<RawCapturePayload> {
    const outFile = options.savePath || path.join('/tmp', `brain_cap_${Date.now()}.${options.format}`);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    try {
      if (process.platform === 'darwin') {
        await execAsync('screencapture', ['-x', '-t', options.format === 'png' ? 'png' : 'jpg', outFile]);
      } else {
        try {
          await execAsync('import', ['-window', 'root', outFile]);
        } catch {
          await execAsync('scrot', [outFile]);
        }
      }
      const buf = fs.readFileSync(outFile);
      const screen = await this.getScreenInfo();
      return {
        format: options.format,
        width: screen.virtualWidth,
        height: screen.virtualHeight,
        originalWidth: screen.virtualWidth,
        originalHeight: screen.virtualHeight,
        screen,
        activeWindow: await this.getActiveWindow(),
        sizeBytes: buf.length,
        base64: options.includeBase64 ? buf.toString('base64') : undefined,
      };
    } finally {
      if (!options.savePath) {
        try { if (fs.existsSync(outFile)) fs.unlinkSync(outFile); } catch {}
      }
    }
  }

  async move(pxX: number, pxY: number): Promise<void> {
    if (process.platform === 'linux') await execAsync('xdotool', ['mousemove', String(pxX), String(pxY)]);
  }

  async click(pxX: number, pxY: number, button: 'left' | 'right' | 'middle', doubleClick: boolean): Promise<void> {
    if (process.platform === 'linux') {
      const btn = button === 'right' ? '3' : button === 'middle' ? '2' : '1';
      await execAsync('xdotool', ['mousemove', String(pxX), String(pxY), 'click', ...(doubleClick ? ['--repeat', '2'] : []), btn]);
    }
  }

  async drag(fromPxX: number, fromPxY: number, toPxX: number, toPxY: number, button: 'left' | 'right' | 'middle'): Promise<void> {
    if (process.platform === 'linux') {
      const btn = button === 'right' ? '3' : button === 'middle' ? '2' : '1';
      await execAsync('xdotool', ['mousemove', String(fromPxX), String(fromPxY), 'mousedown', btn, 'mousemove', String(toPxX), String(toPxY), 'mouseup', btn]);
    }
  }

  async scroll(pxX: number, pxY: number, _deltaX: number, deltaY: number): Promise<void> {
    if (process.platform === 'linux') {
      await execAsync('xdotool', ['mousemove', String(pxX), String(pxY), 'click', deltaY >= 0 ? '4' : '5']);
    }
  }

  async typeText(text: string): Promise<void> {
    if (process.platform === 'linux') await execAsync('xdotool', ['type', '--clearmodifiers', text]);
    else if (process.platform === 'darwin') {
      await execAsync('osascript', [
        '-e', 'on run argv',
        '-e', 'tell application "System Events" to keystroke (item 1 of argv)',
        '-e', 'end run',
        '--',
        String(text || ''),
      ]);
    }
  }

  async sendHotkey(keys: string): Promise<void> {
    if (process.platform === 'linux') await execAsync('xdotool', ['key', keys]);
  }

  async getUiTree(): Promise<any[]> {
    return [];
  }
}
