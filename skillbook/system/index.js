// skillbook/system/index.js
// Antigravity-grade System Diagnostics, Environment, & OS Computer Use skill

'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { execSync, spawn } = require('child_process');
const logger = require('../../log');

const WORKSPACE_ROOT = path.resolve(__dirname, '../..');

/**
 * Execute PowerShell script with clean output and error handling
 */
function runPowershell(script, options = {}) {
  const fullScript = `$ProgressPreference = 'SilentlyContinue';\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;\n` + script;
  const b64 = Buffer.from(fullScript, 'utf16le').toString('base64');
  return execSync(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${b64}`, {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
    ...options,
  });
}

/**
 * 1. 시스템 및 런타임 환경 진단
 */
async function getDiagnosticsAsync() {
  logger.info('[SystemSkill] Gathering system diagnostics...');

  let pythonVersion = 'Not installed / not in PATH';
  try {
    const py = execSync('python --version', { windowsHide: true, encoding: 'utf8' });
    pythonVersion = py.trim();
  } catch (_) {}

  let gitVersion = 'Not installed';
  try {
    const g = execSync('git --version', { windowsHide: true, encoding: 'utf8' });
    gitVersion = g.trim();
  } catch (_) {}

  const memTotalMB = Math.round(os.totalmem() / (1024 * 1024));
  const memFreeMB = Math.round(os.freemem() / (1024 * 1024));
  const memUsedMB = memTotalMB - memFreeMB;

  return {
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
    hostname: os.hostname(),
    cpus: os.cpus().length,
    nodeVersion: process.version,
    pythonVersion,
    gitVersion,
    memory: {
      totalMB: memTotalMB,
      freeMB: memFreeMB,
      usedMB: memUsedMB,
      usagePercent: Math.round((memUsedMB / memTotalMB) * 100),
    },
    uptimeSeconds: Math.round(os.uptime()),
    workingDirectory: WORKSPACE_ROOT,
  };
}

/**
 * 2. 특정 TCP 포트 사용 여부 진단
 */
async function checkPortAsync(port) {
  logger.info(`[SystemSkill] Checking port ${port}...`);

  return new Promise((resolve) => {
    const server = net.createServer();

    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        resolve({
          port,
          inUse: true,
          status: 'OCCUPIED',
          message: `Port ${port} is currently in use by an active process.`,
        });
      } else {
        resolve({
          port,
          inUse: false,
          status: 'ERROR',
          error: err.message,
        });
      }
    });

    server.once('listening', () => {
      server.close(() => {
        resolve({
          port,
          inUse: false,
          status: 'AVAILABLE',
          message: `Port ${port} is free to bind.`,
        });
      });
    });

    server.listen(port, '127.0.0.1');
  });
}

/**
 * 3. package.json 의존성 무결성 진단
 */
async function checkDependenciesAsync() {
  logger.info('[SystemSkill] Checking package.json dependencies...');
  const pkgPath = path.join(WORKSPACE_ROOT, 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return { success: false, error: 'package.json not found' };
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const deps = pkg.dependencies || {};
  const devDeps = pkg.devDependencies || {};
  const allDeps = { ...deps, ...devDeps };

  const missing = [];
  const installed = [];

  for (const dep of Object.keys(allDeps)) {
    const modPath = path.join(WORKSPACE_ROOT, 'node_modules', dep);
    if (fs.existsSync(modPath)) {
      installed.push({ name: dep, versionSpec: allDeps[dep] });
    } else {
      missing.push({ name: dep, versionSpec: allDeps[dep] });
    }
  }

  return {
    packageName: pkg.name,
    packageVersion: pkg.version,
    totalDependencies: Object.keys(allDeps).length,
    installedCount: installed.length,
    missingCount: missing.length,
    allSatisfied: missing.length === 0,
    missing,
  };
}

/**
 * 4. 화면 캡처 (Screen Capture / Desktop Screenshot)
 * Zero-dependency native screen capture via GDI BitBlt
 */
async function captureScreenAsync(targetPath) {
  let dest = typeof targetPath === 'string' && targetPath.trim() ? targetPath.trim() : null;
  if (!dest) {
    const scratchDir = path.join(WORKSPACE_ROOT, '.brain', 'scratch');
    fs.mkdirSync(scratchDir, { recursive: true });
    dest = path.join(scratchDir, `screenshot_${Date.now()}.png`);
  } else if (!path.isAbsolute(dest)) {
    dest = path.resolve(WORKSPACE_ROOT, dest);
  }

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const normalizedDest = dest.replace(/\\/g, '/');

  if (process.platform === 'win32') {
    const psScript = `
$csharp = @"
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public class ScreenGrabber {
    [DllImport("user32.dll")]
    public static extern IntPtr GetDesktopWindow();
    [DllImport("user32.dll")]
    public static extern IntPtr GetWindowDC(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern IntPtr ReleaseDC(IntPtr hWnd, IntPtr hDC);
    [DllImport("gdi32.dll")]
    public static extern bool BitBlt(IntPtr hObject, int nXDest, int nYDest, int nWidth, int nHeight, IntPtr hObjectSource, int nXSrc, int nYSrc, int dwRop);
    [DllImport("user32.dll")]
    public static extern int GetSystemMetrics(int nIndex);

    public static string Capture(string filePath) {
        int width = GetSystemMetrics(0);
        int height = GetSystemMetrics(1);
        if (width <= 0) width = 1920;
        if (height <= 0) height = 1080;
        IntPtr hDesk = GetDesktopWindow();
        IntPtr hSrcDC = GetWindowDC(hDesk);

        using (Bitmap bmp = new Bitmap(width, height)) {
            using (Graphics g = Graphics.FromImage(bmp)) {
                IntPtr hDestDC = g.GetHdc();
                BitBlt(hDestDC, 0, 0, width, height, hSrcDC, 0, 0, 0x00CC0020);
                g.ReleaseHdc(hDestDC);
            }
            bmp.Save(filePath, ImageFormat.Png);
        }
        if (hSrcDC != IntPtr.Zero) ReleaseDC(hDesk, hSrcDC);
        return width + "x" + height;
    }
}
"@
Add-Type -TypeDefinition $csharp -ReferencedAssemblies System.Drawing
[ScreenGrabber]::Capture('${normalizedDest}')
`;
    const res = runPowershell(psScript).trim();
    const parts = res.split('x');
    const width = parseInt(parts[0], 10) || 1920;
    const height = parseInt(parts[1], 10) || 1080;
    const sizeBytes = fs.existsSync(dest) ? fs.statSync(dest).size : 0;

    return {
      success: true,
      filePath: dest,
      width,
      height,
      sizeBytes,
    };
  } else if (process.platform === 'darwin') {
    execSync(`screencapture -x "${dest}"`);
    return {
      success: true,
      filePath: dest,
      sizeBytes: fs.existsSync(dest) ? fs.statSync(dest).size : 0,
    };
  } else {
    // Linux fallback
    execSync(`import -window root "${dest}"`);
    return {
      success: true,
      filePath: dest,
      sizeBytes: fs.existsSync(dest) ? fs.statSync(dest).size : 0,
    };
  }
}

/**
 * 5. 마우스 커서 이동 (Mouse Move)
 */
async function mouseMoveAsync(x, y) {
  const targetX = Math.round(Number(x) || 0);
  const targetY = Math.round(Number(y) || 0);

  if (process.platform === 'win32') {
    runPowershell(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${targetX}, ${targetY})
`);
  }
  return { success: true, x: targetX, y: targetY };
}

/**
 * 6. 마우스 클릭 (Mouse Click: left / right / double)
 */
async function mouseClickAsync(x, y, button = 'left', doubleClick = false) {
  const targetX = Math.round(Number(x) || 0);
  const targetY = Math.round(Number(y) || 0);
  const isRight = String(button).toLowerCase() === 'right';
  const isDouble = Boolean(doubleClick);

  if (process.platform === 'win32') {
    const psScript = `
$csharp = @"
using System;
using System.Runtime.InteropServices;
using System.Threading;

public class WinMouse {
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int X, int Y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);

    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x000C;

    public static void Click(int x, int y, bool isRight, bool isDouble) {
        SetCursorPos(x, y);
        uint down = isRight ? MOUSEEVENTF_RIGHTDOWN : MOUSEEVENTF_LEFTDOWN;
        uint up = isRight ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP;
        mouse_event(down, (uint)x, (uint)y, 0, 0);
        mouse_event(up, (uint)x, (uint)y, 0, 0);
        if (isDouble) {
            Thread.Sleep(50);
            mouse_event(down, (uint)x, (uint)y, 0, 0);
            mouse_event(up, (uint)x, (uint)y, 0, 0);
        }
    }
}
"@
Add-Type -TypeDefinition $csharp
[WinMouse]::Click(${targetX}, ${targetY}, $${isRight ? 'true' : 'false'}, $${isDouble ? 'true' : 'false'})
`;
    runPowershell(psScript);
  }

  return { success: true, x: targetX, y: targetY, button: isRight ? 'right' : 'left', doubleClick: isDouble };
}

/**
 * 7. 텍스트 입력 (Type Keys)
 */
async function typeKeysAsync(text) {
  const str = String(text ?? '');
  if (process.platform === 'win32') {
    // SendKeys 특수 문자 이스케이프: +, ^, %, ~, (, ), [, ]
    const escaped = str
      .replace(/{/g, '{{}')
      .replace(/}/g, '{}}')
      .replace(/\+/g, '{+}')
      .replace(/\^/g, '{^}')
      .replace(/%/g, '{%}')
      .replace(/~/g, '{~}')
      .replace(/\(/g, '{(}')
      .replace(/\)/g, '{)}')
      .replace(/\[/g, '{[}')
      .replace(/\]/g, '{]}')
      .replace(/'/g, "''");

    runPowershell(`
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('${escaped}')
`);
  }
  return { success: true, text: str, length: str.length };
}

/**
 * 8. 단축키 전송 (Send Hotkey: e.g., "^c", "^v", "%{F4}", "{ENTER}")
 */
async function sendHotkeyAsync(hotkey) {
  const key = String(hotkey || '').trim();
  if (process.platform === 'win32') {
    const escapedKey = key.replace(/'/g, "''");
    runPowershell(`
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('${escapedKey}')
`);
  }
  return { success: true, hotkey: key };
}

/**
 * 9. 현재 포커스된 활성 창 정보 조회 (Active Window)
 */
async function getActiveWindowAsync() {
  if (process.platform === 'win32') {
    const psScript = `
$csharp = @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public class WinInspector {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", SetLastError=true, CharSet=CharSet.Auto)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    public static string Inspect() {
        IntPtr hwnd = GetForegroundWindow();
        StringBuilder sb = new StringBuilder(512);
        GetWindowText(hwnd, sb, 512);
        uint pid = 0;
        GetWindowThreadProcessId(hwnd, out pid);
        return pid + "|||" + sb.ToString();
    }
}
"@
Add-Type -TypeDefinition $csharp
[WinInspector]::Inspect()
`;
    const out = runPowershell(psScript).trim();
    const parts = out.split('|||');
    const pid = parseInt(parts[0], 10) || 0;
    const title = parts[1] || '';

    let processName = '';
    if (pid > 0) {
      try {
        processName = runPowershell(`(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).ProcessName`).trim();
      } catch (_) {}
    }

    return {
      success: true,
      pid,
      title,
      processName,
    };
  }
  return { success: true, title: 'Active Window', pid: process.pid, processName: 'node' };
}

/**
 * 10. 실행 중인 프로세스 목록 조회
 */
async function listProcessesAsync(filter = '') {
  const query = String(filter || '').trim().toLowerCase();
  if (process.platform === 'win32') {
    const psScript = `
Get-Process | Select-Object -Property Id, ProcessName, @{Name="MemoryMB"; Expression={[math]::Round($_.WorkingSet64 / 1MB, 2)}} | ConvertTo-Json -Compress
`;
    const raw = runPowershell(psScript).trim();
    let list = [];
    try {
      const parsed = JSON.parse(raw);
      list = Array.isArray(parsed) ? parsed : [parsed];
    } catch (_) {}

    const mapped = list
      .map((p) => ({
        pid: p.Id,
        name: p.ProcessName,
        memoryMB: p.MemoryMB || 0,
      }))
      .filter((p) => !query || p.name.toLowerCase().includes(query));

    return {
      success: true,
      count: mapped.length,
      processes: mapped.slice(0, 100),
    };
  } else {
    return {
      success: true,
      count: 1,
      processes: [{ pid: process.pid, name: 'node', memoryMB: 0 }],
    };
  }
}

/**
 * 11. 프로세스 강제 종료 (Kill Process)
 */
async function killProcessAsync(pidOrName) {
  const target = String(pidOrName).trim();
  if (!target) throw new Error('pidOrName is required');

  if (process.platform === 'win32') {
    if (/^\d+$/.test(target)) {
      execSync(`taskkill /F /PID ${target}`, { stdio: 'ignore', windowsHide: true });
    } else {
      const imName = target.endsWith('.exe') ? target : `${target}.exe`;
      execSync(`taskkill /F /IM ${imName}`, { stdio: 'ignore', windowsHide: true });
    }
  } else {
    if (/^\d+$/.test(target)) {
      execSync(`kill -9 ${target}`, { stdio: 'ignore' });
    } else {
      execSync(`pkill -9 -f "${target}"`, { stdio: 'ignore' });
    }
  }

  return { success: true, target, message: `Terminated process ${target}` };
}

/**
 * 12. 클립보드 읽기 (Get Clipboard)
 */
async function getClipboardAsync() {
  let content = '';
  if (process.platform === 'win32') {
    content = runPowershell(`Get-Clipboard`).trim();
  }
  return { success: true, content };
}

/**
 * 13. 클립보드 쓰기 (Set Clipboard)
 */
async function setClipboardAsync(text) {
  const content = String(text ?? '');
  if (process.platform === 'win32') {
    const escaped = content.replace(/'/g, "''");
    runPowershell(`Set-Clipboard -Value '${escaped}'`);
  }
  return { success: true, length: content.length };
}

/**
 * 14. 애플리케이션 또는 URL 열기 (Open App / URL)
 */
async function openAppAsync(target) {
  const item = String(target || '').trim();
  if (!item) throw new Error('Target is required');

  if (process.platform === 'win32') {
    spawn('cmd.exe', ['/c', 'start', '""', item], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [item], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [item], { detached: true, stdio: 'ignore' }).unref();
  }

  return { success: true, target: item, message: `Dispatched open request for ${item}` };
}

module.exports = {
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
  openAppAsync,
};
